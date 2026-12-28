import ts from 'typescript';
import { Context, ancestor, callbacks, deepest, globals, inside, key, value } from '../analysis/context';

export type Item = {
  label: string; insert?: string; snippet?: boolean; detail?: string; method?: boolean;
  priority?: 'local' | 'common';
  start?: number; end?: number; constant?: boolean; filterText?: string;
};
const setSnippet = [
  'Options.Triggers.push({', '\tzoneId: ZoneId.${1:MatchAll},',
  '\ttriggers: [', '\t\t$0', '\t],', '});',
].join('\n');
const triggerSnippet = [
  '{', "\tid: '${1:My Trigger}',", "\ttype: '${2:StartsUsing}',",
  "\tnetRegex: { id: '${3:ABCD}' },", "\tinfoText: (data, matches, output) => output.${4:warn}(),",
  "\toutputStrings: {", "\t\t$4: { en: '${5:Move!}' },", "\t},", '},$0',
].join('\n');
const items = (names: string[], detail?: string): Item[] =>
  [...new Set(names)].map(label => ({ label, detail }));
const display = ts.displayPartsToString;

function completions(ctx: Context, pos: number) {
  return ctx.service.getCompletionsAtPosition(ctx.file, pos, {
    includeCompletionsForModuleExports: false, includeCompletionsWithInsertText: false,
  });
}

function languageItems(ctx: Context, pos: number): Item[] {
  const result = completions(ctx, pos);
  return result?.isMemberCompletion ? result.entries.filter(e => !e.source && !e.hasAction)
    .map(e => ({ label: e.name, method: e.kind === ts.ScriptElementKind.memberFunctionElement })) : [];
}

function constantItems(ctx: Context, pos: number, prefix: string): Item[] {
  const word = /[\w$]+$/.exec(prefix)?.[0].toLowerCase();
  if (word ? ![...globals].some(name => name.toLowerCase().startsWith(word)) : !/:\s*$/.test(prefix))
    return [];
  const result = completions(ctx, pos);
  if (!result || result.isMemberCompletion) return [];
  return result.entries.filter(e => globals.has(e.name) && e.kindModifiers === 'declare' &&
    (!word || e.name.toLowerCase().startsWith(word)))
    .map(e => ({ label: e.name, constant: true, detail: 'cactbot 全局常量' }));
}

function accessItems(ctx: Context, access: ts.PropertyAccessExpression, pos: number) {
  const base = access.expression;
  if (ctx.global(base)) return languageItems(ctx, pos);
  // Output is a type. Correct the receiver only when the user accepts a suggestion.
  if (ts.isIdentifier(base) && base.text === 'Output' && !ctx.checker.getSymbolAtLocation(base)
      && ctx.source.text.slice(base.end, access.name.pos) === '.') {
    const outputs = ctx.checker.resolveName('Outputs', base, ts.SymbolFlags.Value, false);
    if (outputs?.valueDeclaration?.getSourceFile().fileName === '/globals.d.ts')
      return ctx.checker.getTypeOfSymbolAtLocation(outputs, base).getProperties().map(p => ({
        label: p.name, detail: 'Outputs.' + p.name, insert: 'Outputs.' + p.name,
        filterText: 'Output.' + p.name, start: base.getStart(), end: access.end,
      }));
  }
  const party = ts.isPropertyAccessExpression(base) && base.name.text === 'party';
  const param = ctx.parameter(party ? base.expression : base);
  if (!param) return [];
  const { t, index } = param;
  if (index === 0) {
    const local = new Set(party ? [] : ctx.stateKeys(t.set));
    const common = party ? ['member'] : ['me', 'party'];
    const names = party ? ctx.fields('PartyKeys').filter(k => k !== 'options')
      : [...ctx.fields('DataKeys'), ...local];
    const typed = languageItems(ctx, pos);
    const byName = new Map(typed.map(item => [item.label, item]));
    return [...new Set(names)].map((label): Item => ({
      ...byName.get(label), label,
      priority: local.has(label) ? 'local' : common.includes(label) ? 'common' : undefined,
    }));
  }
  if (party) return [];
  if (index === 1) {
    if (!t.type || t.manual) return [];
    return items(ctx.fields('Results', t.type).filter(k => k !== 'capture'), t.type + ' 匹配字段');
  }
  const parens = /^\s*\(/.test(ctx.source.text.slice(access.end));
  return [...new Set(ctx.objectKeys(value(t.obj, 'outputStrings')))]
    .filter(k => /^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(k))
    .map(label => ({ label, method: true, detail: '输出模板 · ' + label + '()',
      insert: parens ? label : label + '($0)', snippet: !parens }));
}

function inComment(ctx: Context, pos: number) {
  // Scan trivia only. Strings and regex literals have already been parsed by TypeScript.
  const text = ctx.source.text;
  let node: ts.Node = ctx.source;
  while (true) {
    const child: ts.Node | undefined = ts.forEachChild(node, n => n.pos <= pos && pos <= n.end ? n : undefined);
    if (!child) break;
    node = child;
  }
  const comment = (r: ts.CommentRange) => pos > r.pos && (pos < r.end ||
    (pos === r.end && r.kind === ts.SyntaxKind.SingleLineCommentTrivia));
  return [node.pos, node.end, text.lastIndexOf('\n', pos - 1) + 1].some(offset =>
    ts.getLeadingCommentRanges(text, offset)?.some(comment) ||
    ts.getTrailingCommentRanges(text, offset)?.some(comment));
}

export function complete(ctx: Context, pos: number): Item[] {
  const { source, registration, triggers } = ctx;
  // The parser leaves trailing whitespace outside unfinished objects at EOF.
  const prefix = source.text.slice(0, pos);
  const cursor = /[,{\[]\s+$/.test(prefix) ? prefix.trimEnd().length : pos;
  const node = deepest(source, cursor);
  if (inComment(ctx, pos)) return [];
  const access = ancestor(node, ts.isPropertyAccessExpression);
  if (access && pos > access.expression.end && pos >= access.name.pos)
    return accessItems(ctx, access, pos);

  const t = triggers.find(t => inside(t.obj, cursor));
  const event = t && value(t.obj, 'type');
  if (event && ts.isStringLiteralLike(event) && pos > event.getStart() && pos <= event.end) {
    const end = event.end - (event.isUnterminated ? 0 : 1);
    if (pos <= end) return ctx.fields('Results').filter(k => k !== 'None')
      .map(label => ({ label, start: event.getStart() + 1, end, detail: 'cactbot 事件' }));
  }
  const set = registration.sets.find(s => inside(s, cursor));
  const array = set && value(set, 'triggers');
  if (array && ts.isArrayLiteralExpression(array) && inside(array, cursor) &&
      (node === array || (ts.isIdentifier(node) && node.parent === array)) &&
      /(?:\[|,)\s*\w*$/.test(prefix))
    return [{ label: 'cbtrigger', snippet: true, insert: triggerSnippet, detail: '插入单条触发器' }];

  const constants = constantItems(ctx, pos, prefix);
  if (constants.length) return constants;
  const obj = ancestor(node, ts.isObjectLiteralExpression);
  if (obj && (obj === t?.obj || obj === t?.filter || obj === set)) {
    const current = obj.properties.find(p => p.name && inside(p.name, pos));
    if (!current && (node !== obj || !/[{,]\s*$/.test(prefix))) return [];
    const keys = obj === set ? ctx.fields('SetKeys') : obj === t?.obj ? ctx.fields('TriggerKeys')
      : t?.type ? ctx.fields('Filters', t.type) : [];
    const used = new Set(obj.properties.filter(p => p !== current).map(key));
    const hasColon = current && ts.isPropertyAssignment(current);
    const quoted = current?.name && ts.isStringLiteral(current.name);
    return keys.filter(k => !used.has(k)).map(label => ({
      label, detail: Object.hasOwn(callbacks, label) ? callbacks[label] : undefined,
      insert: hasColon || quoted ? label : label + ': ',
    }));
  }
  if ((node === source || node.kind === ts.SyntaxKind.EndOfFileToken || (ts.isIdentifier(node) && ts.isExpressionStatement(node.parent) &&
      node.parent.parent === source)) && /(?:^|\n)\s*\w*$/.test(prefix))
    return [{ label: 'cbset', snippet: true, insert: setSnippet, detail: '注册个人触发器组' }];
  return [];
}

function relevant(ctx: Context, n: ts.Node): boolean {
  while (ts.isPropertyAccessExpression(n)) n = n.expression;
  return ctx.global(n) || !!ctx.parameter(n);
}

export function hover(ctx: Context, pos: number) {
  const node = deepest(ctx.source, /[\w$]/.test(ctx.source.text.charAt(pos)) ? pos + 1 : pos);
  if ((!ts.isIdentifier(node) && !ts.isStringLiteralLike(node)) || !node.text) return;
  const t = ctx.triggers.find(t => inside(t.obj, pos));
  const prop = t?.obj.properties.find(p => p.name === node);
  const access = ancestor(node, ts.isPropertyAccessExpression);
  const param = ctx.parameter(access?.expression ?? node);
  const name = node.text;
  const explanation: string[] = [];
  if (prop && Object.hasOwn(callbacks, name)) {
    explanation.push(callbacks[name], '回调参数：data（战斗数据）、matches（匹配结果）、output（输出模板）。');
  } else if (!prop && !relevant(ctx, access ?? node)
    && !ctx.registration.sets.some(s => s.properties.some(p => p.name === node))) return;
  if (t?.type) explanation.push('事件：' + t.type);
  if (param?.index === 1 && t?.manual && ts.isIdentifier(node) && ctx.parameter(node))
    return { code: name + ': Matches', text: '已关闭自动捕获，可能保留手写捕获组或数字索引。' };
  if (param?.index === 1 && access && access.name === node) {
    if (t?.manual) return { code: name + ': string | undefined', text: '已关闭自动捕获，实际字段取决于手写捕获组。' };
    if (t?.type && ctx.fields('Results', t.type).includes(name)) {
      if (name === 'castTime') explanation.push('读条时间（秒，字符串）');
      if (name === 'duration') explanation.push('效果持续时间（秒，字符串）');
    } else return { code: name + '?: string', text: '可能来自自定义捕获组，存在性由运行时决定。' };
  }
  const info = ctx.service.getQuickInfoAtPosition(ctx.file, pos);
  let code = info && display(info.displayParts);
  if (!code && !explanation.length) return;
  if (!code || code.length > 260) code = prop && Object.hasOwn(callbacks, name)
    ? name + '(data, matches, output)' : (code?.slice(0, 155) ?? name) + '…';
  return { code, text: explanation.join('\n\n') };
}

export function signature(ctx: Context, pos: number) {
  const call = ancestor(deepest(ctx.source, pos), ts.isCallExpression);
  if (!call || !relevant(ctx, call.expression)) return;
  const result = ctx.service.getSignatureHelpItems(ctx.file, pos, undefined);
  if (!result) return;
  return {
    activeSignature: result.selectedItemIndex, activeParameter: result.argumentIndex,
    signatures: result.items.map(item => {
      const parameters = item.parameters.map(p => display(p.displayParts));
      const suffix = display(item.suffixDisplayParts);
      return { parameters, label: display(item.prefixDisplayParts) +
        parameters.join(display(item.separatorDisplayParts)) + (suffix.length > 140 ? '): …' : suffix) };
    }),
  };
}

