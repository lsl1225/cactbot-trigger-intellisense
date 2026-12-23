import ts from 'typescript';
import path from 'node:path';
import fs from 'node:fs';
import { Context } from './context';
import { diagnose } from '../providers/diagnostics';
import { complete, hover, signature } from '../providers/editor';

export class Document extends Context {
  diagnostics(syntax: boolean) { return diagnose(this, syntax); }
  complete(pos: number) { return complete(this, pos); }
  hover(pos: number) { return hover(this, pos); }
  signature(pos: number) { return signature(this, pos); }
}

type Snapshot = { version: number; snapshot: ts.IScriptSnapshot };
const settings: ts.CompilerOptions = {
  allowJs: true, checkJs: true, strict: true, noEmit: true, skipLibCheck: true,
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler, types: [], baseUrl: '/',
  lib: ['lib.es2022.d.ts'], moduleDetection: ts.ModuleDetectionKind.Force,
};

export class Analysis {
  private readonly library = new Map<string, ts.IScriptSnapshot>();
  private readonly registry = ts.createDocumentRegistry(true, '/');
  private readonly docs = new Map<string, { state: Snapshot; service: ts.LanguageService; doc?: Document }>();
  private serial = 0;
  constructor(directory = path.resolve(__dirname, '..')) {
    const files: Record<string, string> = JSON.parse(fs.readFileSync(path.join(directory, 'library.json'), 'utf8'));
    for (const [key, text] of Object.entries(files)) this.library.set(key, ts.ScriptSnapshot.fromString(text));
  }
  open(uri: string, version: number, text: string) {
    let entry = this.docs.get(uri);
    if (entry?.doc && entry.state.version === version) return entry.doc;
    if (!entry) {
      const file = '/script-' + (++this.serial) + '.js';
      const state = { version, snapshot: ts.ScriptSnapshot.fromString(text) };
      const snapshot = (f: string) => f === file ? state.snapshot : this.library.get(f);
      const host: ts.LanguageServiceHost = {
        getCompilationSettings: () => settings,
        getCurrentDirectory: () => '/',
        getScriptFileNames: () => [file, '/globals.d.ts'],
        getScriptVersion: f => f === file ? String(state.version) : '1',
        getScriptSnapshot: snapshot,
        getDefaultLibFileName: () => '/typescript/lib/lib.es2022.d.ts',
        fileExists: f => snapshot(f) !== undefined,
        readFile: f => { const s = snapshot(f); return s?.getText(0, s.getLength()); },
        useCaseSensitiveFileNames: () => true,
      };
      entry = { state, service: ts.createLanguageService(host, this.registry) };
      this.docs.set(uri, entry);
      entry.doc = new Document(entry.service, file);
    } else {
      entry.state.version = version;
      entry.state.snapshot = ts.ScriptSnapshot.fromString(text);
      entry.doc = new Document(entry.service, entry.doc!.file);
    }
    return entry.doc;
  }
  close(uri: string) {
    this.docs.get(uri)?.service.dispose();
    this.docs.delete(uri);
  }
}
