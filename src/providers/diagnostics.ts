import ts from 'typescript';
import { Context, callback, key, literal, value } from '../analysis/context';

export type Issue = { start: number; length: number; message: string; code: string; error?: boolean };

// A single insertion/deletion/substitution or an adjacent transposition.
function similar(a: string, b: string) {
  a = a.toLowerCase();
  b = b.toLowerCase();
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (a[i] === b[i]) i++;
  if (a.length !== b.length) return a.length > b.length
    ? a.slice(i + 1) === b.slice(i) : b.slice(i + 1) === a.slice(i);
  return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && b[i] === a[i + 1] && a.slice(i + 2) === b.slice(i + 2));
}
function suggest(name: string, keys: string[]) {
  return keys.find(k => k.length >= 4 && similar(name, k));
}

function primitive(n?: ts.Expression): string | undefined {
  if (!n) return;
  if (ts.isParenthesizedExpression(n)) return primitive(n.expression);
  if (ts.isStringLiteralLike(n)) return 'string';
  if (ts.isNumericLiteral(n)) return 'number';
  if (n.kind === ts.SyntaxKind.TrueKeyword || n.kind === ts.SyntaxKind.FalseKeyword) return 'boolean';
}

const expected = new Map([
  ['delaySeconds', 'number'], ['durationSeconds', 'number'], ['suppressSeconds', 'number'],
  ['countdownSeconds', 'number'], ['soundVolume', 'number'], ['condition', 'boolean'],
  ['disabled', 'boolean'], ['sound', 'string'],
]);

function uncertain(obj: ts.ObjectLiteralExpression) {
  const names = obj.properties.map(key);
  return names.includes(undefined) || new Set(names).size !== names.length;
}

export function diagnose(ctx: Context, syntax: boolean): Issue[] {
  const errors = ctx.service.getSyntacticDiagnostics(ctx.file);
  // During parser recovery even the enclosing object can be wrong.
  if (errors.length) return syntax ? errors.map(d => ({
    start: d.start ?? 0, length: d.length ?? 0, code: 'TS' + d.code, error: true,
    message: 'JavaScript 语法错误：' + ts.flattenDiagnosticMessageText(d.messageText, '\n'),
  })) : [];
  const issues: Issue[] = [];
  function warn(n: ts.Node, code: string, message: string) {
    issues.push({ start: n.getStart(), length: n.getWidth(), code, message });
  }
  const events = ctx.fields('Filters');
  const known = ctx.fields('TriggerKeys');
  for (const set of ctx.registration.sets) {
    const zone = value(set, 'zoneId');
    if (zone && ts.isPropertyAccessExpression(zone) && ctx.global(zone.expression)
        && zone.expression.text === 'ZoneId' && zone.name.text) {
      const zones = ctx.fields('Zones');
      const name = zone.name.text;
      if (!zones.includes(name)) {
        const guess = suggest(name, zones);
        warn(zone.name, 'CB202', 'cactbot 0.37.6 未列出区域 ' + name + (guess ? '，是否想写 ' + guess + '？' : '。'));
      }
    }
  }

  for (const { obj, type, filter } of ctx.triggers) {
    if (uncertain(obj)) continue;
    const event = value(obj, 'type');
    if (obj.properties.some(p => key(p) === 'type')) {
      if (!event || !type || !ts.isStringLiteralLike(event)) continue;
      if (!events.includes(type)) {
        const guess = suggest(type, events);
        issues.push({ start: event.getStart() + 1, length: event.getWidth() - 2, code: 'CB201',
          message: 'cactbot 0.37.6 未列出事件 ' + type + (guess ? '，是否想写 ' + guess + '？' : '。') });
        continue;
      }
    }
    for (const p of obj.properties) {
      const name = key(p);
      if (!name || !p.name) continue;
      if (!known.includes(name) && !/^(?:netRegex|regex)[A-Za-z]{2}$/.test(name)) {
        const guess = suggest(name, known);
        if (guess && !obj.properties.some(other => key(other) === guess))
          warn(p.name, 'CB203', '触发器属性 ' + name + ' 可能拼错了，是否想写 ' + guess + '？');
      }
      const want = expected.get(name);
      if (!want) continue;
      const fn = callback(p);
      let expr = ts.isPropertyAssignment(p) ? p.initializer : undefined;
      if (fn?.body) {
        const body = fn.body;
        expr = ts.isBlock(body) ? body.statements.length === 1 && ts.isReturnStatement(body.statements[0])
          ? body.statements[0].expression : undefined : body;
      }
      const actual = primitive(expr);
      if (expr && actual && actual !== want)
        warn(expr, 'CB204', name + (fn ? ' 返回值' : '') + ' 期望 ' + want + '，实际为 ' + actual + '。');
    }
    if (!filter || !type || type === 'None' || uncertain(filter)) continue;
    const allowed = ctx.fields('Filters', type);
    if (!allowed.length) continue;
    for (const p of filter.properties) {
      const field = key(p);
      if (!p.name || !field || allowed.includes(field) || !ts.isPropertyAssignment(p)) continue;
      const guess = suggest(field, allowed);
      if (guess || events.some(e => e !== 'None' && ctx.fields('Filters', e).includes(field)))
        warn(p.name, 'CB205', 'cactbot 0.37.6 的 ' + type + ' 过滤字段中未列出 ' + field +
          (guess ? '，是否想写 ' + guess + '？' : '。'));
    }
  }
  return issues;
}
