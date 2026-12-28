const v = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
async function until(check, label) {
  for (let i=0;i<100;i++) {
    if (await check()) return;
    await wait(100);
  }
  throw Error('Timeout: '+label);
}
const all = d => v.languages.getDiagnostics(d.uri);
const ours = d => all(d).filter(i=>i.source==='cactbot-trigger');
const summary = d => all(d).map(i=>[i.source,i.code?.value ?? i.code]);
const call = (name,d,pos) => v.commands.executeCommand('vscode.execute'+name+'Provider', d.uri,pos);
const fixture = name => fs.readFileSync(path.join(__dirname,'../examples/'+name+'.js'),'utf8');
const wrapped = body => "Options.Triggers.push({ triggers: [{type:'StartsUsing',"+body+"}] });";
const setting = (key,val) => v.workspace.getConfiguration().update(key,val,v.ConfigurationTarget.Workspace);
const label = item => typeof item.label === 'string' ? item.label : item.label.label;
async function replace(d,marked) {
  marked=marked.replace(/\r?\n/g,d.eol===v.EndOfLine.CRLF?'\r\n':'\n');
  const pos=marked.indexOf('|');
  const edit=new v.WorkspaceEdit();
  edit.replace(d.uri,new v.Range(d.positionAt(0),d.positionAt(d.getText().length)),marked.replace('|',''));
  assert.ok(await v.workspace.applyEdit(edit));
  return d.positionAt(pos<0 ? d.getText().length : pos);
}
async function completions(d,pos) {
  return (await call('CompletionItem',d,pos)).items;
}
async function check(d,text,yes,no=[]) {
  const pos=await replace(d,text);
  const start=performance.now();
  const items=await completions(d,pos);
  const time=performance.now()-start;
  for(const name of yes) assert.ok(items.some(i=>label(i)===name), 'Missing '+name+' in '+text);
  for(const name of no) assert.ok(!items.some(i=>label(i)===name && i.detail?.includes('匹配字段')), 'Leak '+name);
  return {pos,items,time};
}
async function commit(editor, result, name) {
  const item=result.items.find(i=>label(i)===name);
  const range=item.range?.replacing ?? item.range ?? new v.Range(result.pos,result.pos);
  const text=item.insertText ?? name;
  if(typeof text==='string') assert.ok(await editor.edit(e=>e.replace(range,text)));
  else assert.ok(await editor.insertSnippet(text,range));
  await v.commands.executeCommand('leaveSnippet');
}

async function checkPriority(editor) {
  const d=editor.document;
  const text = `const noise = { A: 1, ActorID: 2 };
Options.Triggers.push({
  initData: () => ({ zCount: 0 }),
  triggers: [{type:'StartsUsing', infoText(data, matches, output) {
    data.|
    return 'ok';
  }, outputStrings: { zWarn: 'Go' }}]
});`;
  const {items}=await check(d,text,['me','party','zCount']);
  console.log('Priority data.',items.slice(0,6).map(i=>label(i)+'='+i.sortText).join(', '));
  assert.deepEqual(items.slice(0,3).map(label),['zCount','me','party']);
  for (const [base,field] of [['data.','party'],['data.party.','member'],['matches.','castTime'],
      ['output.','zWarn'],['Responses.','aoe'],['ZoneId.','MatchAll']]) {
    const result=await check(d,text.replace('data.|',base+'|'),[field]);
    const index=result.items.findIndex(i=>label(i)===field);
    for (const word of ['A','ActorID']) {
      const generic=result.items.findIndex(i=>label(i)===word);
      if (generic>=0) assert.ok(index<generic,base+field+' should precede '+word);
    }
  }
  await v.window.showTextDocument(d);
  // API order alone doesn't account for the widget's prefix scoring.
  for (const [source, expected] of [
    [text.replace('data.|','data|'), 'data.zCount'],
    [text.replace('initData: () => ({ zCount: 0 }),',''), 'data.me'],
    [text.replace('data.|','data?.par|'), 'data?.party'],
    [text.replace('data.|','output|'), 'output.zWarn()'],
  ]) {
    const caret=await replace(d,source);
    editor.selection=new v.Selection(caret,caret);
    await wait(150);
    if (source.includes('.|') || source.includes('par|'))
      await v.commands.executeCommand('editor.action.triggerSuggest');
    else
      await v.commands.executeCommand('type',{text:'.'});
    await wait(900);
    await v.commands.executeCommand('acceptSelectedSuggestion');
    await until(()=>d.lineAt(caret.line).text.trim()===expected,'accept '+expected+' as first suggestion');
    await v.commands.executeCommand('leaveSnippet');
  }
  console.log('PASS priority and dot-triggered acceptance');
}
exports.run = async () => {
  const root=v.workspace.workspaceFolders[0].uri;
  const open = async (file,text) => {
    const uri=v.Uri.joinPath(root,file);
    if (text!==undefined) await v.workspace.fs.writeFile(uri,Buffer.from(text));
    return v.workspace.openTextDocument(uri);
  };
  const d=await open('user/raidboss.js');
  const editor=await v.window.showTextDocument(d,{preview:false});
  const ext=v.extensions.getExtension('cactbot-trigger-local.cactbot-trigger-intellisense');
  assert.ok(ext);
  console.log('VS Code',v.version,'extension',ext.extensionPath);
  if(process.env.CB_TEST_INSTALLED==='true') {
    assert.ok(ext.extensionPath.includes('extensions'));
    assert.ok(!fs.existsSync(path.join(ext.extensionPath,'node_modules')));
  }
  await until(()=>ext.isActive,'automatic JS activation');
  let start=performance.now();
  const first=await completions(d,d.positionAt(0));
  console.log('First explicit completion (ms)',Math.round(performance.now()-start));
  assert.ok(first.some(i=>label(i)==='cbset'));
  await commit(editor,{items:first,pos:d.positionAt(0)},'cbset');
  assert.match(d.getText(),/Options.Triggers.push/);
  const array=await check(d,'Options.Triggers.push({triggers: [|]});',['cbtrigger']);
  await commit(editor,array,'cbtrigger');
  assert.match(d.getText(),/output.warn\(\)/);
  const event=await check(d,'Options.Triggers.push({triggers:[{type:"|"}]});',['StartsUsing','GainsEffect']);
  await commit(editor,event,'StartsUsing');
  assert.ok(d.getText().includes('type:"StartsUsing"'));
  const output=await check(d,wrapped("alertText:(d,m,o)=>o.|(),outputStrings:{warn:'X'}"),['warn']);
  await commit(editor,output,'warn');
  assert.ok(d.getText().includes('o.warn(),'));
  console.log('PASS snippet and completion edits');
  const constants=await check(d,wrapped('response: Resp|'),['Responses']);
  assert.ok(constants.items.some(i=>label(i)==='Responses' && i.kind===v.CompletionItemKind.Constant));
  const correction=await check(d,wrapped('outputStrings:{warn: Output.ao|}'),['aoe']);
  await commit(editor,correction,'aoe');
  assert.ok(d.getText().includes('warn: Outputs.aoe}'));
  await checkPriority(editor);
  const times=[];
  for (const type of ['StartsUsing','GainsEffect','StartsUsing']) {
    const [yes,no]=type==='StartsUsing'?['castTime','duration']:['duration','castTime'];
    const result=await check(d,wrapped('infoText:(d,m)=>m.|').replace('StartsUsing',type),[yes],[no]);
    assert.equal(result.items.filter(i=>label(i)===yes).length,1);
    times.push(Math.round(result.time));
  }
  console.log('Incremental completion (ms)',times);
  await check(d,'ZoneId.|',['MatchAll']);
  await check(d,wrapped('netRegex:{ | }'),['capture','castTime']);
  await check(d,wrapped('run(d,m){ d.party.| }'),['member']);
  const hovering=await replace(d,fixture('raidboss').replace('castTime','cast|Time'));
  const h=await call('Hover',d,hovering);
  assert.match(h.flatMap(x=>x.contents.map(c=>c.value)).join(' '),/castTime: string/);
  const sig=await call('SignatureHelp',d,await replace(d,'Responses.aoe(|'));
  assert.match(sig.signatures[0].label,/aoe\(sev/);
  assert.equal(sig.activeParameter,0);
  console.log('PASS member, hover, signature');
  const bad="// 中文😀\r\n"+wrapped("netRegex:{effectId:'A'},delaySeconds:'3'");
  await replace(d,bad);
  await until(()=>ours(d).length===2,'two structural warnings');
  assert.deepEqual(ours(d).map(i=>d.getText(i.range)).sort(),["'3'",'effectId']);
  await replace(d,bad.replace('StartsUsing','StartsUsign'));
  await until(()=>ours(d).length===1&&ours(d)[0].code==='CB201','single primary warning');
  await replace(d,fixture('raidboss'));
  await until(()=>ours(d).length===0,'clear fixed issues');
  await replace(d,fixture('custom'));
  await wait(450);
  assert.deepEqual(ours(d),[]);
  const invalid = wrapped("id:'x' run:()=>{}");
  await replace(d,invalid);
  const syntax=d=>all(d).filter(i=>+i.code===1005||i.code==='TS1005');
  await until(()=>syntax(d).length>0,'built-in syntax');
  await wait(350);
  console.log('Validation on',summary(d));
  assert.equal(ours(d).length,0);
  assert.equal(syntax(d).length,1);
  const config=v.workspace.getConfiguration();
  const validation=config.has('js/ts.validate.enabled')?'js/ts.validate.enabled':'javascript.validate.enable';
  await setting(validation,false);
  await replace(d,invalid+' ');
  await until(()=>ours(d).some(i=>i.code==='TS1005'),'fallback syntax');
  await wait(500);
  console.log('Validation off',summary(d));
  assert.equal(syntax(d).length,1);
  await setting(validation,true);
  await replace(d,'// @ts-check\n'+fixture('custom'));
  const unknown=()=>all(d).some(i=>+i.code===2304 && i.source!=='cactbot-trigger');
  await until(unknown,'@ts-check external globals');
  console.log('@ts-check',summary(d));
  assert.equal(ours(d).length,0);
  await replace(d,fixture('custom'));
  await until(()=>!unknown(),'@ts-check removed');
  await setting('js/ts.implicitProjectConfig.checkJs',true);
  await replace(d,fixture('custom')+'\n');
  await until(unknown,'workspace checkJs');
  console.log('checkJs',summary(d));
  assert.equal(ours(d).length,0);
  await setting('js/ts.implicitProjectConfig.checkJs',false);
  const outside=await open('outside.js',bad);
  const nested=await open('user/raidboss/sub/test.js','');
  for (const name of ['cactbot/user/raidboss/个人.js','cactbot/user/raidboss/零式/一层.js',
    'cactbot/user/raidboss/模板.mjs','cactbot/user/raidboss/模板.cjs']) {
    const script=await open(name,'');
    assert.equal(script.languageId,'javascript');
    assert.ok((await completions(script,script.positionAt(0))).some(i=>label(i)==='cbset'),name);
  }
  for (const name of ['cactbot/user/raidboss-old/空白.js','cactbot/user/raidboss/空白.ts']) {
    const other=await open(name,'');
    assert.ok(!(await completions(other,other.positionAt(0))).some(i=>label(i)==='cbset'),name);
  }
  console.log('PASS cactbot/user/raidboss path detection');
  await until(()=>ours(outside).length===2,'external registration');
  assert.ok((await completions(nested,nested.positionAt(0))).some(i=>label(i)==='cbset'));
  for(const [name,text] of [['plain.js','// '+bad.replace(/\r?\n/g,' ')],['plain.ts',bad],['local.js','const Options={Triggers:[]};'+bad]]) {
    const other=await open(name,text);
    await v.window.showTextDocument(other,{preview:false});
    await wait(260);
    assert.equal(ours(other).length,0);
    assert.ok(!(await completions(other,other.positionAt(0))).some(i=>label(i)==='cbset'));
  }
  await v.window.showTextDocument(outside);
  await v.commands.executeCommand('workbench.action.closeActiveEditor');
  await until(()=>!ours(outside).length,'closed diagnostics');
  console.log('Closed tab, isClosed:',outside.isClosed);
  await v.window.showTextDocument(d);
  await replace(d,bad);
  await until(()=>ours(d).length===2,'before disable');
  await setting('cactbotTrigger.enabled',false);
  await until(()=>!ours(d).length,'disabled diagnostics');
  assert.ok(!(await completions(d,d.positionAt(0))).some(i=>label(i)==='cbset'));
  await setting('cactbotTrigger.enabled',true);
  await until(()=>ours(d).length===2,'re-enable');
  await wait(350);
  assert.equal(ours(outside).length,0);
  const reopened=await open('outside.js');
  await v.window.showTextDocument(reopened);
  await until(()=>ours(reopened).length===2,'reopened tab');
  const custom=await open('personal.js','');
  await v.window.showTextDocument(custom);
  await setting('cactbotTrigger.include',['**/personal.js']);
  await until(async()=>(await completions(custom,custom.positionAt(0))).some(i=>label(i)==='cbset'),'custom glob');
  console.log('PASS diagnostics, scopes, close and disable');
};


