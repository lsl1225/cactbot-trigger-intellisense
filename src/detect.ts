import { minimatch } from 'minimatch';
import { posix, win32 } from 'node:path';
import type ts from 'typescript';

export function matchesPath(file: string, include: string[] = []) {
  const windows = file.includes('\\') || /^(?:[a-z]:\/|\/\/)/i.test(file);
  const path = windows ? win32.normalize(file).replaceAll('\\', '/') : posix.normalize(file);
  const nocase = windows || process.platform === 'win32';
  // Match the directory itself and its scripts. The host also checks the JS language ID.
  const normalized = nocase ? path.toLowerCase() : path;
  if (/(?:^|\/)cactbot\/user\/raidboss(?:\/|$)/.test(normalized) &&
      ['', '.js', '.mjs', '.cjs'].includes(posix.extname(normalized))) return true;
  return ['**/user/raidboss.js', '**/user/raidboss/**/*.js', ...include].some(glob => {
    try {
      return minimatch(path, glob.replaceAll('\\', '/'), {
        nocase, dot: true, nonegate: true,
      });
    } catch { return false; }
  });
}

export const possibleRegistration = (text: string) =>
  text.includes('Options') && text.includes('Triggers') && text.includes('push');

// Inject the compiler so that the extension host never has to load TypeScript.
export function registrations(t: typeof ts, source: ts.SourceFile, checker: ts.TypeChecker) {
  const sets: ts.ObjectLiteralExpression[] = [];
  let found = false;
  function visit(node: ts.Node) {
    if (t.isCallExpression(node) && t.isPropertyAccessExpression(node.expression)) {
      const { name, expression: obj } = node.expression;
      if (name.text === 'push' && t.isPropertyAccessExpression(obj) && obj.name.text === 'Triggers'
        && t.isIdentifier(obj.expression) && obj.expression.text === 'Options'
        && isGlobal(obj.expression, checker)) {
        found = true;
        for (const arg of node.arguments) if (t.isObjectLiteralExpression(arg)) sets.push(arg);
      }
    }
    t.forEachChild(node, visit);
  }
  if (possibleRegistration(source.text)) visit(source);
  return { found, sets };
}

export function isGlobal(id: ts.Identifier, checker: ts.TypeChecker) {
  const declarations = checker.getSymbolAtLocation(id)?.declarations;
  return !!declarations?.some(d => d.getSourceFile().fileName === '/globals.d.ts');
}

