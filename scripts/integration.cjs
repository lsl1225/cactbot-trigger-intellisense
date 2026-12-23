const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { runTests, downloadAndUnzipVSCode, resolveCliPathFromVSCodeExecutablePath } = require('@vscode/test-electron');

async function main() {
  const local = path.join(process.env.LOCALAPPDATA || '', 'Programs/Microsoft VS Code/Code.exe');
  const vscodeExecutablePath = process.env.VSCODE_EXECUTABLE_PATH ||
    (fs.existsSync(local) ? local : await downloadAndUnzipVSCode('stable'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'cactbot-test-'));
  const root = path.join(dir, 'workspace');
  fs.mkdirSync(path.join(root, 'user'),{recursive:true});
  fs.writeFileSync(path.join(root, 'user/raidboss.js'),'');
  const profile = ['--user-data-dir='+path.join(dir,'profile'),'--extensions-dir='+path.join(dir,'extensions')];
  let extensionDevelopmentPath = process.cwd();
  if (process.argv.includes('--installed')) {
    const pkg = require('../package.json');
    const vsix = path.resolve(pkg.name+'-'+pkg.version+'.vsix');
    const win = process.platform === 'win32';
    const cli = resolveCliPathFromVSCodeExecutablePath(vscodeExecutablePath);
    const args = [...profile,'--install-extension',vsix];
    execFileSync(win ? '"'+cli+'"' : cli, win ? args.map(a=>'"'+a+'"') : args,
      {stdio:'inherit',shell:win,windowsHide:true});
    // Only the empty test harness is loaded as a development extension.
    extensionDevelopmentPath = path.join(dir,'harness');
    fs.mkdirSync(extensionDevelopmentPath);
    fs.writeFileSync(path.join(extensionDevelopmentPath,'package.json'),JSON.stringify({
      name:'test-harness',publisher:'local',version:'0.0.1',engines:{vscode:'*'},
    }));
  }
  await runTests({
    vscodeExecutablePath, extensionDevelopmentPath,
    extensionTestsPath: path.resolve('test/host.cjs'),
    extensionTestsEnv: { CB_TEST_INSTALLED: String(process.argv.includes('--installed')) },
    launchArgs: [root,...profile,'--disable-telemetry','--disable-updates','--disable-gpu','--skip-welcome',
      '--disable-extension=vscode.github-authentication'],
  });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
