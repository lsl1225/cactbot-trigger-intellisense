import * as vscode from 'vscode';
import { Worker } from 'node:worker_threads';
import { matchesPath, possibleRegistration } from './detect';
import type { Operation, Reply, Request, Result } from './protocol';

function syntaxFallback(doc: vscode.TextDocument) {
  const config = vscode.workspace.getConfiguration(undefined, doc);
  const unified = config.inspect<boolean>('js/ts.validate.enabled');
  const enabled = unified?.workspaceFolderLanguageValue ?? unified?.workspaceLanguageValue ??
    unified?.globalLanguageValue ?? unified?.workspaceFolderValue ?? unified?.workspaceValue ?? unified?.globalValue ??
    config.get('javascript.validate.enable', true);
  return !enabled || !vscode.extensions.getExtension('vscode.typescript-language-features');
}

export function activate(context: vscode.ExtensionContext) {
  const { workspace, languages } = vscode;
  const diagnostics = languages.createDiagnosticCollection('cactbot-trigger');
  const timers = new Map<string, NodeJS.Timeout>();
  const active = new Set<string>();
  const closedTabs = new WeakSet<vscode.TextDocument>();
  const pending = new Map<number, { uri: string; resolve: (reply?: Reply) => void }>();
  let worker: Worker | undefined;
  let serial = 0;

  function background() {
    if (worker) return worker;
    const current = new Worker(context.asAbsolutePath('dist/worker.js'));
    current.on('message', (reply: Reply) => {
      if (reply.error) console.error('cactbot-trigger', reply.error);
      pending.get(reply.id)?.resolve(reply);
    });
    current.on('error', error => console.error('cactbot-trigger', error));
    current.on('exit', () => {
      if (worker !== current) return;
      worker = undefined;
      for (const entry of pending.values()) entry.resolve();
    });
    return worker = current;
  }

  function clear(doc: vscode.TextDocument) {
    const uri = doc.uri.toString();
    clearTimeout(timers.get(uri));
    timers.delete(uri);
    diagnostics.delete(doc.uri);
    for (const entry of pending.values()) if (entry.uri === uri) entry.resolve();
    if (active.delete(uri)) worker?.postMessage({ close: uri });
    if (!active.size && worker) {
      void worker.terminate();
      worker = undefined;
    }
  }

  function match(doc: vscode.TextDocument) {
    if (doc.isClosed || doc.languageId !== 'javascript' || closedTabs.has(doc)) return;
    const config = workspace.getConfiguration('cactbotTrigger', doc.uri);
    if (!config.get('enabled', true)) return;
    const byPath = matchesPath(doc.uri.fsPath, config.get<string[]>('include', []));
    const text = doc.getText();
    if (byPath || possibleRegistration(text)) return { byPath, text };
  }

  async function request<K extends Operation>(op: K, doc: vscode.TextDocument,
      position?: vscode.Position, token?: vscode.CancellationToken): Promise<Result<K> | undefined> {
    if (token?.isCancellationRequested) return;
    const input = match(doc);
    if (!input) return;
    const version = doc.version;
    const uri = doc.uri.toString();
    active.add(uri);
    const id = ++serial;
    const message: Request = { id, op, uri, version, ...input, pos: position ? doc.offsetAt(position) : 0,
      syntax: op === 'diagnostics' && syntaxFallback(doc) };
    const thread = background();
    const reply = await new Promise<Reply | undefined>(resolve => {
      const cancel = token?.onCancellationRequested(() => pending.get(id)?.resolve());
      pending.set(id, { uri, resolve: r => { pending.delete(id); cancel?.dispose(); resolve(r); } });
      thread.postMessage(message);
    });
    if (reply && !doc.isClosed && version === doc.version && !token?.isCancellationRequested)
      return reply.result as Result<K>;
  }

  function schedule(doc: vscode.TextDocument) {
    const uri = doc.uri.toString();
    if (!match(doc)) {
      if (active.has(uri) || timers.has(uri)) clear(doc);
      return;
    }
    clearTimeout(timers.get(uri));
    timers.set(uri, setTimeout(async () => {
      timers.delete(uri);
      const issues = await request('diagnostics', doc);
      if (doc.isClosed) return;
      if (!issues) {
        if (!timers.has(uri)) diagnostics.delete(doc.uri);
        return;
      }
      const result = issues.map(issue => {
        const range = new vscode.Range(doc.positionAt(issue.start), doc.positionAt(issue.start + issue.length));
        const diagnostic = new vscode.Diagnostic(range, issue.message,
          issue.error ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning);
        diagnostic.source = 'cactbot-trigger';
        diagnostic.code = issue.code;
        return diagnostic;
      });
      diagnostics.set(doc.uri, result);
    }, 200));
  }

  // VS Code may keep the underlying TextDocument cached after closing its last tab.
  function tabUri(tab: vscode.Tab) {
    return tab.input instanceof vscode.TabInputText ? tab.input.uri.toString() : undefined;
  }

  context.subscriptions.push(diagnostics,
    { dispose() {
      for (const timer of timers.values()) clearTimeout(timer);
      for (const entry of pending.values()) entry.resolve();
      void worker?.terminate();
    } },
    workspace.onDidOpenTextDocument(schedule),
    workspace.onDidCloseTextDocument(clear),
    vscode.window.tabGroups.onDidChangeTabs(event => {
      const closed = new Set(event.closed.map(tabUri));
      if (!closed.size) return;
      for (const group of vscode.window.tabGroups.all)
        for (const tab of group.tabs) closed.delete(tabUri(tab));
      for (const doc of workspace.textDocuments) {
        if (closed.has(doc.uri.toString())) {
          closedTabs.add(doc);
          clear(doc);
        }
      }
    }),
    vscode.window.onDidChangeVisibleTextEditors(editors => {
      for (const { document } of editors) {
        closedTabs.delete(document);
        if (!active.has(document.uri.toString())) schedule(document);
      }
    }),
    workspace.onDidChangeTextDocument(e => { if (e.contentChanges.length) schedule(e.document); }),
    workspace.onDidRenameFiles(() => workspace.textDocuments.forEach(schedule)),
    workspace.onDidChangeConfiguration(e => {
      if (['cactbotTrigger', 'javascript.validate', 'js/ts.validate'].some(k => e.affectsConfiguration(k)))
        for (const doc of workspace.textDocuments) { clear(doc); schedule(doc); }
    }),
    languages.registerCompletionItemProvider('javascript', {
      async provideCompletionItems(doc, pos, token) {
        const entries = await request('complete', doc, pos, token);
        if (!entries?.length) return;
        const kind = vscode.CompletionItemKind;
        // JS suggestions match ".name" (including the operator). A zero-length
        // prefix scores lower than "." in the widget, regardless of sortText.
        const word = doc.getWordRangeAtPosition(pos);
        const before = doc.lineAt(pos).text.slice(0, (word?.start ?? pos).character);
        const operator = before.endsWith('?.') ? '?.' : before.endsWith('.') ? '.' : '';
        const operatorStart = (word?.start ?? pos).translate(0, -operator.length);
        return entries.map(e => {
          const item = new vscode.CompletionItem(e.label, e.constant ? kind.Constant :
            e.method ? kind.Method : e.snippet ? kind.Snippet : kind.Property);
          if (e.filterText) item.filterText = e.filterText;
          // Rank contextual results ahead of JS word suggestions, preserving prefix filtering.
          const group = e.priority === 'local' ? '00' : e.priority === 'common' ? '01' : '02';
          item.sortText = group + ':' + e.label;
          item.detail = e.detail ?? 'cactbot 0.37.6';
          let insert = e.insert ?? e.label;
          if (e.start !== undefined && e.end !== undefined) {
            const start = doc.positionAt(e.start), end = doc.positionAt(e.end);
            if (start.line === end.line) item.range = new vscode.Range(start, end);
          } else if (operator) {
            insert = operator + insert;
            item.filterText = operator + e.label;
            item.range = {
              inserting: new vscode.Range(operatorStart, pos),
              replacing: new vscode.Range(operatorStart, word?.end ?? pos),
            };
          }
          item.insertText = e.snippet ? new vscode.SnippetString(insert) : insert;
          return item;
        });
      },
    }, '.', "'", '"', '{', ','),
    languages.registerHoverProvider('javascript', {
      async provideHover(doc, pos, token) {
        const result = await request('hover', doc, pos, token);
        if (!result) return;
        const md = new vscode.MarkdownString().appendCodeblock(result.code, 'typescript');
        if (result.text) md.appendText(result.text);
        return new vscode.Hover(md);
      },
    }),
    languages.registerSignatureHelpProvider('javascript', {
      async provideSignatureHelp(doc, pos, token) {
        const result = await request('signature', doc, pos, token);
        if (!result) return;
        const help = new vscode.SignatureHelp();
        help.activeParameter = result.activeParameter;
        help.activeSignature = result.activeSignature;
        help.signatures = result.signatures.map(s => {
          const info = new vscode.SignatureInformation(s.label);
          info.parameters = s.parameters.map(p => new vscode.ParameterInformation(p));
          return info;
        });
        return help;
      },
    }, '(', ','));
  workspace.textDocuments.forEach(schedule);
}
