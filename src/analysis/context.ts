import ts from 'typescript';
import { isGlobal, registrations } from '../detect';

type Obj = ts.ObjectLiteralExpression;
export type Trigger = { set: Obj; obj: Obj; type?: string; filter?: Obj; manual: boolean };

export function key(prop: ts.ObjectLiteralElementLike) {
  const n = prop.name;
  return n && (ts.isIdentifier(n) || ts.isStringLiteral(n)) ? n.text : undefined;
}
export function value(obj: Obj, name: string) {
  const p = obj.properties.find(p => key(p) === name);
  return p && ts.isPropertyAssignment(p) ? p.initializer : undefined;
}
export function literal(n?: ts.Node) {
  return n && ts.isStringLiteralLike(n) ? n.text : undefined;
}
export function inside(n: ts.Node, pos: number) {
  return n.getStart() <= pos && pos <= n.end;
}
export function deepest(root: ts.Node, pos: number): ts.Node {
  const child = ts.forEachChild(root, c => inside(c, pos) ? c : undefined);
  return child ? deepest(child, pos) : root;
}

export function ancestor<T extends ts.Node>(node: ts.Node, test: (n: ts.Node) => n is T): T | undefined {
  return ts.findAncestor(node, test);
}

export function callback(p: ts.ObjectLiteralElementLike) {
  if (ts.isMethodDeclaration(p)) return p;
  if (ts.isPropertyAssignment(p) && (ts.isArrowFunction(p.initializer) ||
    ts.isFunctionExpression(p.initializer))) return p.initializer;
}

export const callbacks: Record<string, string> = {
  condition: '判断是否触发，返回布尔值', preRun: '延迟前执行', promise: '等待异步操作完成',
  delaySeconds: '延迟执行时间（秒）', durationSeconds: '提示显示时长（秒）',
  suppressSeconds: '重复触发抑制时间（秒）', countdownSeconds: '倒计时时长（秒）',
  response: '返回一组提示', alertText: '警示文本', infoText: '普通提示文本',
  alarmText: '紧急警报文本', tts: '语音提示', run: '提示处理后执行',
  sound: '提示音', soundVolume: '提示音音量',
};

export const globals = new Set(['Options', 'ZoneId', 'Responses', 'Conditions', 'Regexes',
  'NetRegexes', 'Outputs', 'Util', 'ContentType', 'ZoneInfo']);

export class Context {
  readonly checker: ts.TypeChecker;
  readonly source: ts.SourceFile;
  readonly registration;
  readonly triggers: Trigger[] = [];
  private readonly types = new Map<string, ts.Type>();
  constructor(readonly service: ts.LanguageService, readonly file: string) {
    const program = service.getProgram()!;
    this.source = program.getSourceFile(file)!;
    this.checker = program.getTypeChecker();
    this.registration = registrations(ts, this.source, this.checker);
    for (const set of this.registration.sets) {
      const arr = value(set, 'triggers');
      if (!arr || !ts.isArrayLiteralExpression(arr)) continue;
      for (const obj of arr.elements) {
        if (!ts.isObjectLiteralExpression(obj)) continue;
        const regex = value(obj, 'netRegex');
        const filter = regex && ts.isObjectLiteralExpression(regex) ? regex : undefined;
        this.triggers.push({ set, obj, filter, type: literal(value(obj, 'type')),
          manual: !!filter && value(filter, 'capture')?.kind === ts.SyntaxKind.FalseKeyword });
      }
    }
    for (const n of program.getSourceFile('/globals.d.ts')!.statements)
      if (ts.isTypeAliasDeclaration(n) && /^(Results|Filters|Zones|\w+Keys)$/.test(n.name.text))
        this.types.set(n.name.text, this.checker.getTypeAtLocation(n));
  }

  fields(alias: string, event?: string) {
    let type = this.types.get(alias)!;
    if (event !== undefined) {
      const prop = type.getProperty(event);
      if (!prop) return [];
      type = this.checker.getTypeOfSymbolAtLocation(prop, this.source);
    }
    const variants = type.isUnion() ? type.types : [type];
    return [...new Set(variants.flatMap(t => t.getProperties().map(p => p.name)))];
  }

  global(id: ts.Node): id is ts.Identifier {
    return ts.isIdentifier(id) && globals.has(id.text) && isGlobal(id, this.checker);
  }

  // Compare symbols, not the spelling of a parameter captured by a nested function.
  parameter(id: ts.Node) {
    if (!ts.isIdentifier(id)) return;
    const sym = this.checker.getSymbolAtLocation(id);
    const decl = sym?.valueDeclaration;
    if (!decl || !ts.isParameter(decl) || !ts.isIdentifier(decl.name)) return;
    const t = this.triggers.find(t => inside(t.obj, id.getStart()) && inside(t.obj, decl.getStart()));
    if (!t) return;
    for (const p of t.obj.properties) {
      const fn = callback(p);
      if (!fn || !Object.hasOwn(callbacks, key(p) ?? '') || fn !== decl.parent) continue;
      const index = fn.parameters.findIndex(param => this.checker.getSymbolAtLocation(param.name) === sym);
      if (index >= 0 && index <= 2) return { index, t };
    }
  }

  // Follow only local const references and object spreads, never evaluating JS.
  objectKeys(expr?: ts.Expression, seen = new Set<ts.Node>()): string[] {
    if (!expr || seen.has(expr) || seen.size > 64) return [];
    seen.add(expr);
    if (ts.isParenthesizedExpression(expr)) return this.objectKeys(expr.expression, seen);
    if (ts.isIdentifier(expr)) {
      const d = this.checker.getSymbolAtLocation(expr)?.valueDeclaration;
      if (d && ts.isVariableDeclaration(d) && ts.isVariableDeclarationList(d.parent)
        && d.parent.flags & ts.NodeFlags.Const) return this.objectKeys(d.initializer, seen);
    }
    if (ts.isObjectLiteralExpression(expr)) return expr.properties.flatMap(p =>
      ts.isSpreadAssignment(p) ? this.objectKeys(p.expression, seen) : key(p) ?? []);
    return [];
  }

  stateKeys(set: Obj) {
    const p = set.properties.find(p => key(p) === 'initData');
    const body = p && callback(p)?.body;
    if (!body) return [];
    if (!ts.isBlock(body)) return this.objectKeys(body);
    const returns = body.statements.filter(ts.isReturnStatement);
    return returns.length === 1 ? this.objectKeys(returns[0].expression) : [];
  }
}
