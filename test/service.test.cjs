const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { Analysis } = require('../dist/analysis/service');
const engine = new Analysis();
let version = 0;
const doc = (text, file = '/user/raidboss.js') => engine.open(file, ++version, text);
const fixture = name => fs.readFileSync('examples/' + name + '.js', 'utf8');
test('手写命名组、关闭自动捕获和外部配置输出均无告警', () => {
  const d = doc(fixture('custom'));
  assert.equal(d.triggers.length, 3);
  assert.deepEqual(d.diagnostics(true), []);
});
const { matchesPath } = require('../dist/detect');
const script = (body, state = '') => 'Options.Triggers.push({' + state + 'triggers: [' + body + ']});';
const trig = (body, type = 'StartsUsing') => script("{type:'" + type + "'," + body + '}');
function at(src, method = 'complete') {
  const pos = src.indexOf('|');
  assert.ok(pos >= 0);
  return doc(src.replace('|', ''))[method](pos);
}
function names(src, yes, no = []) {
  const list = at(src).map(c => c.label);
  assert.equal(list.length, new Set(list).size);
  for (const name of yes) assert.ok(list.includes(name), name + ' missing in ' + src);
  for (const name of no) assert.ok(!list.includes(name), name + ' leaked into ' + src);
  return list;
}

test('第 3 节与指定提交的官方个人脚本真正识别并通过校验', () => {
  for (const [text, count] of [[fixture('raidboss'), 1], [fs.readFileSync('test/raidboss-example.js','utf8'), 3]]) {
    const d = doc(text);
    assert.equal(d.registration.sets.length, count);
    assert.equal(d.triggers.length, 2);
    assert.deepEqual(d.diagnostics(true), []);
  }
});

test('全路径、嵌套、额外 glob 与普通文件', () => {
  for (const path of ['C:\\a\\user\\raidboss.js','d:/user/raidboss/sub/a.js','/user/raidboss/file.js'])
    assert.equal(matchesPath(path),true);
  assert.equal(matchesPath('/a/test.js',['**/a/*.js']),true);
  for (const path of ['/user/raidboss.ts','/user2/raidboss.js','/user/raidboss-example.js'])
    assert.equal(matchesPath(path),false);
});
test('cactbot 的 raidboss 目录、Windows 路径与目录边界', () => {
  for (const path of [
    'cactbot\\user\\raidboss', 'cactbot/user/raidboss/',
    'D:\\ACT\\Cactbot\\User\\Raidboss\\', 'D:\\ACT\\cactbot\\user\\raidboss\\测试.js',
    'D:/ACT/cactbot/user/raidboss/零式/一层/自定义.js',
    '\\\\server\\共享\\cactbot\\user\\raidboss\\自定义.js',
    'cactbot/user/raidboss/新脚本', 'cactbot/user/raidboss/sub/a.mjs',
    'cactbot/user/raidboss/sub/a.cjs',
  ]) assert.equal(matchesPath(path),true,path);
  for (const path of [
    'cactbot/user/raidboss-old/foo.js','cactbot/user/raidboss/../other.js',
    'cactbot/user/raidboss/foo.ts','cactbot/user/raidboss/foo.txt',
    'cactbot/user/raidboss/a.js.bak','cactbot/user/other/raidboss/foo.js',
  ]) assert.equal(matchesPath(path),false,path);
});
test('全局注册的 AST 确认及作用域隔离', () => {
  const code = script('{}');
  for (const s of ['// '+code, JSON.stringify(code), 'const Options={};'+code,
    'function f(Options){'+code+'}', 'function f(){let Options;'+code+'}', 'const alias = Options;alias.Triggers.push({})'])
    assert.equal(doc(s).registration.found,false,s);
  assert.ok(doc('Options /*a*/ . Triggers . push({});').registration.found);
  assert.ok(doc('Options.X=2;'+code).registration.found);
  assert.ok(doc('const Options={};'+code,'file:///2.js').registration.found === false);
  assert.ok(doc(code,'file:///3.js').registration.found);
  engine.close('file:///2.js');
});

test('空文件、数组模板、纯 JS 与注释', () => {
  assert.match(at('|')[0].insert,/Options.Triggers.push/);
  assert.match(at(script('cbtr|'))[0].insert,/\$\{1:/);
  assert.deepEqual(at('const x={}; x.|'),[]);
  assert.deepEqual(at('// cb|'),[]);
  assert.deepEqual(at('const str = "ZoneId.|"'),[]);
  assert.deepEqual(at('const Responses={};Responses.|'),[]);
});
test('全局对象按上游声明补全', () => {
  for (const [obj, field] of Object.entries({Options:'Triggers',ZoneId:'MatchAll',Responses:'aoe',Conditions:'targetIsYou',NetRegexes:'ability',Regexes:'gainsEffect'}))
    names(obj+'.|',[field]);
});
test('全局常量在表达式位置按前缀补全，尊重局部作用域', () => {
  names('Resp|',['Responses']);
  names(trig('response: |'),['Responses','Conditions','Outputs','ZoneId','Util']);
  names(trig('outputStrings:{warn: Output|}'),['Outputs'],['Output']);
  names(trig('res|'),['response'],['Responses']);
  names('function f(Responses){ return Resp| }',[],['Responses']);
  names('const s="Resp|"',[],['Responses']);
  names('// Output|',[],['Outputs']);
  names('Outputs.|',['aoe','bigAoe']);
  names(trig('response: Responses.|'),['bigAoe']);
  names(trig('outputStrings:{tankSwap: Outputs.|}'),['tankSwap','tankBusters','tankBusterOnYou']);
  names(trig('outputStrings:{tankSwap: Outputs.tankSwap.|}'),[],['en','cn']);
  names(trig('alertText:(data,matches,output)=>output.|,outputStrings:{tankSwap:Outputs.tankSwap}'),
    ['tankSwap'],['en','cn']);
});
test('接受 Output 成员建议时修正为 Outputs，不覆盖用户变量', () => {
  const src = trig('outputStrings:{warn: Output.ao|}');
  const item = at(src).find(i => i.label === 'aoe');
  assert.equal(src.slice(0,item.start)+item.insert+src.replace('|','').slice(item.end),
    trig('outputStrings:{warn: Outputs.aoe}'));
  assert.deepEqual(at('const Output={}; Output.|'),[]);
  assert.deepEqual(at('const Outputs={}; Output.|'),[]);
  names(trig('infoText:(d,m,Output)=>Output.|,outputStrings:{warn:"x"}'),['warn'],['aoe']);
});
test('分组、触发器、过滤条件和未闭合结构', () => {
  names('Options.Triggers.push({zoneId:1, |})',['initData','triggers','zoneRegex'],['zoneId','run']);
  names('Options.Triggers.push({triggers: [{type:"Ability", |',['condition','preRun','run','promise','delaySeconds','alertText','response','netRegexCn'],['type','zoneId']);
  names(trig('netRegex:{ | }'),['capture','id','castTime'],['effectId','duration']);
  names(trig('netRegex:{effectId:"1", | }','GainsEffect'),['duration','capture'],['effectId','castTime']);
});
test('单双引号内替换内容，保留引号', () => {
  for (const quote of ["'",'"']) {
    const src = script('{type:'+quote+'|'+quote+'}');
    names(src,['StartsUsing','GainsEffect','Ability','Tether','HeadMarker'],['None']);
    const item = at(src.replace('|','Sta|t')).find(i=>i.label==='StartsUsing');
    const text = src.replace('|','Stat');
    assert.equal(text.slice(0,item.start)+item.label+text.slice(item.end),src.replace('|','StartsUsing'));
  }
});
test('同一缓冲区切换事件、改名、对象方法、函数和遮蔽', () => {
  for (const type of ['StartsUsing','GainsEffect','StartsUsing']) {
    const [yes,no] = type==='StartsUsing' ? ['castTime','duration'] : ['duration','castTime'];
    for (const body of ['infoText:(d,m)=>m.|','infoText:function(d,m){return m.|}', 'infoText(d,m){return m.|}', 'run(d,m){[1].map(()=>m.|)}'])
      names(trig(body,type),[yes],[no,'capture']);
  }
  names(trig('infoText:(d,m)=>[1].map(m=>m.|)'),[],['castTime']);
  names(trig('netRegex:{capture:false},run:(d,m)=>m.|'),[],['castTime']);
  assert.match(at(trig('netRegex:{capture:false},run:(d,m)=>m.|castTime'),'hover').code,/undefined/);
  assert.match(at(trig('netRegex:{capture:false},run:(d,m)=>|m.castTime'),'hover').text,/关闭自动捕获/);
});
test('初始化状态、同名形参多个组、队伍方法', () => {
  const group = k => script('{run:d=>d.|}', 'initData:()=>({'+k+':0}),');
  names(group('count')+group('other').replace('|','other'),['count','me','party'],['other']);
  names(group('count').replace('|','count')+group('other'),['other','me'],['count']);
  names(trig('run:(d)=>d.party.|'),['member','isTank']);
  for (const [key,type] of [['count','number'],['phase','string'],['ready','boolean']])
    assert.match(at(fixture('raidboss').replace('data.count++','data.|'+key),'hover').code, new RegExp(key+': '+type));
});
test('回调补全优先级仅针对本组状态和常用字段', () => {
  const source = script('{run: data => data.|}', 'initData:()=>({zCount:0}),');
  const fields = new Map(at(source).map(i=>[i.label, i.priority]));
  assert.equal(fields.get('zCount'), 'local');
  assert.equal(fields.get('me'), 'common');
  assert.equal(fields.get('party'), 'common');
  assert.equal(fields.get('job'), undefined);
  assert.equal(at(source.replace('data.|','data.party.|')).find(i=>i.label==='member').priority,'common');
  assert.deepEqual(at('const data = {}; data.|'), []);
});
test('输出模板向后查找、展开、循环与已有括号', () => {
  const src = 'const base={warn:"a",...base};'+trig('infoText:(d,m,o)=>o.|,outputStrings:{...base,extra:"b",[a]:"c"}');
  names(src,['warn','extra'],['a']);
  assert.equal(at(src).find(i=>i.label==='warn').insert,'warn($0)');
  assert.equal(at(src.replace('|','|()')).find(i=>i.label==='warn').insert,'warn');
  names(script('{outputStrings:{warn:"x"}},{run:(d,m,o)=>o.|}'),[],['warn']);
});
test('字符串悬停、回调说明与主动参数', () => {
  const f=fixture('raidboss');
  for(const name of ['duration)','castTime']) {
    const info = at(f.replace(name,'|'+name),'hover');
    assert.match(info.code,/: string/);
    assert.match(info.text,/秒/);
  }
  assert.match(at(f.replace('delaySeconds','delay|Seconds'),'hover').text,/秒.*|matches/);
  assert.match(at('Responses.aoe(|','signature').signatures[0].label,/aoe\(sev\?/);
  assert.equal(at("Responses.tankBuster('alert', |)",'signature').activeParameter,1);
});
test('动态代码、同 ID、禁用、传统写法均不诊断', () => {
  const text = script(`
    {id:'X',disabled:true},{id:'X',netRegex:NetRegexes.ability({id:'A'}),netRegexCn:/a/},
    {regex:Regexes.gainsEffect({}),regexDe:/a/,run(data){data.pokes++}},
    {type:'StartsUsing',netRegex:{capture:false},alertText(d,m={},output) {
      const alias=m; const {effectId}=alias; m.custom=external;
      output.responseOutputStrings = {external:'text'};
      return [output.extra(),output[key](),alias?.effectId,m[0],m.custom,output.external()];
    }},
    {...other,type:name,run:({me})=>me}, {...factory(),netRegex:{...obj}},
    {type:dynamic,netRegex:{effectId:'A'},delaySeconds:'3'}
  `, 'zoneRegex:/a/,');
  assert.deepEqual(doc(text).diagnostics(true),[]);
});
test('拼写和确定类型冲突、最小范围、中文 emoji CRLF 与修复', () => {
  const text = '// 中文😀\r\n' + trig("netRegex:{effectId:'x'},alretText:'x',delaySeconds:'3',condition:()=> 'yes'");
  const issues=doc(text).diagnostics(true);
  assert.deepEqual(issues.map(x=>text.slice(x.start,x.start+x.length)).sort(),["'3'","'yes'",'alretText','effectId'].sort());
  assert.match(issues.find(d=>d.code==='CB204').message,/number.*string/);
  const type = doc(text.replace('StartsUsing','StartsUsign')).diagnostics(true);
  assert.equal(type.length,1);
  assert.match(type[0].message,/StartsUsing/);
  assert.match(doc('Options.Triggers.push({zoneId:ZoneId.MatchAl})').diagnostics(true)[0].message,/MatchAll/);
  assert.deepEqual(doc(fixture('raidboss')).diagnostics(true),[]);
});
test('语法补位只在请求时发布，保留正常 JS 语法错误', () => {
  const d = doc(trig("id:'a' run:()=>{}"));
  assert.deepEqual(d.diagnostics(false),[]);
  assert.ok(d.diagnostics(true).some(x=>x.error));
});
