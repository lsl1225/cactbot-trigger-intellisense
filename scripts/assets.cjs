const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// Resolve the declaration graph at build time. Keep its paths inside a read-only virtual FS.
const program = ts.createProgram(['src/globals.d.ts'], {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler, types: [], lib: ['lib.es2022.d.ts'],
});
const files = {};
for (const file of program.getSourceFiles()) {
  const name = path.relative('.', file.fileName).replaceAll('\\', '/');
  if (name === 'src/globals.d.ts') files['/globals.d.ts'] = file.text;
  else if (/^node_modules\/(cactbot|typescript\/lib)\/.*\.d\.ts$/.test(name))
    files[name.replace('node_modules', '')] = file.text;
  else throw Error('Unexpected declaration: ' + name);
}
if (!files['/cactbot/types/net_props.d.ts']) throw Error('Missing cactbot declarations');
fs.writeFileSync('dist/library.json', JSON.stringify(files));
const notices = [
  ['cactbot 0.37.6 — OverlayPlugin/cactbot (declarations and test example)', 'scripts/cactbot-LICENSE.txt'],
  ['TypeScript 5.9.3', 'node_modules/typescript/LICENSE.txt'],
  ['TypeScript Third Party Notices', 'node_modules/typescript/ThirdPartyNoticeText.txt'],
  ['minimatch', 'node_modules/minimatch/LICENSE.md'],
  ['brace-expansion', 'node_modules/brace-expansion/LICENSE'],
  ['balanced-match', 'node_modules/balanced-match/LICENSE.md'],
];
fs.writeFileSync('dist/NOTICE.txt', notices.map(([name, filename]) =>
  name + '\n' + fs.readFileSync(filename,'utf8')).join('\n\n'));
