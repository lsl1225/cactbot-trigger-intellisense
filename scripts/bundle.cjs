require('esbuild').buildSync({
  entryPoints: ['src/extension.ts','src/worker.ts'], outdir: 'dist',
  external: ['vscode'], platform: 'node', target: 'node20', bundle: true,
  minify: true, legalComments: 'eof',
});
