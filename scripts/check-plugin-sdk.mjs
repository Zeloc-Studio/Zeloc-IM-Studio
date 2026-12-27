import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: [
    "export * from './src/extensions';",
    "export * from './src/catalog';",
    "export * from './src/pluginLifecycle';",
    "export { devices } from './src/model';",
    "export { compileMath } from './src/workflowMath';",
  ].join('\n') },
  bundle: true, platform: 'node', format: 'cjs', write: false,
});
const mod = {};
Function('module','require',outputFiles[0].text)(mod,createRequire(import.meta.url));
const { extensionExample, extensionContributions, readExtension, pluginDiff, pluginScope, planPlugin,
  applyPluginReview, restoreExtensions, extensionsFor, nodeFromExtension, devices, tryAlgorithm, compileMath,
  analysisExample, compareVersion } = mod.exports;

test('插件仪器类别复用基础类型并绑定各自的型号和命令，停用后回退且不替换档案',()=>{
  const { extensionProfiles, pluginCategories, catalogModels, profileTemplate, devicePluginProfile,
    commandProfileFor, withProfileReplies } = mod.exports;
  const template = JSON.parse(extensionExample('instrument'));
  const plugin = (id,kind,categoryName,reply,model='M1') => ({ ...template,id,
    contribution:{...template.contribution,kind,categoryName,model,commands:[{command:'OUT?',reply}]} });
  const a = plugin('example.load','generic','电子负载','0');
  const b = plugin('example.relay','generic','继电器','1');
  const c = plugin('example.other','generic','电子负载','2','M2');
  const d = plugin('example.supply','supply','电子负载','3');
  for(const bad of ['', '  ', 'a'.repeat(33),'a\nb','a\u202eb']) {
    assert.ok(readExtension(plugin('test.bad','generic',bad,'0')).path);
  }
  const entries = [a,b,c,d].reduce((list,m) => applyPluginReview(list,planPlugin(list,m)),[]);
  const profiles = extensionProfiles(entries);
  const groups = [...pluginCategories(profiles).values()];
  assert.deepEqual(groups.map(g=>[g.name,g.kind,g.profiles.length]),
    [['电子负载','generic',2],['继电器','generic',1],['电子负载','supply',1]]);
  const device = { ...profileTemplate(profiles[1],0), id:'my-relay', address:'USB0' };
  assert.equal(device.kind,'generic');
  assert.equal(device.transport,'USB');
  const command = (d,p) => commandProfileFor(d,p,catalogModels(p));
  assert.equal(command(device,profiles).id,'extension:example.relay');
  assert.equal(command({...device,commandSet:{mode:'auto'}},profiles),undefined);
  assert.equal(devicePluginProfile(device,profiles).categoryName,'继电器');
  assert.equal(withProfileReplies(device,profiles,catalogModels(profiles)).commands[0].response,'1');
  const disabled = extensionProfiles(entries.map(e => e.manifest.id===b.id ? {...e,enabled:false} : e));
  assert.equal(devicePluginProfile(device,disabled),undefined);
  assert.equal(command(device,disabled),undefined);
  assert.equal(devicePluginProfile({...device,model:'M2'},profiles),undefined);
  assert.equal(command(device,profiles).id,'extension:example.relay');
  assert.equal(device.address,'USB0');
});

test('升级、禁用、持久化及回退保持原配置，不接受过期预览',()=>{
  const a = applyPluginReview([],planPlugin([],analysisExample));
  const entries = [{ ...a[0], enabled:false }];
  const update = planPlugin(entries,{...analysisExample,version:'1.10.0'});
  assert.equal(update.mode,'update');
  assert.equal(applyPluginReview(a,update), undefined);
  assert.equal(applyPluginReview([],update), undefined);
  const installed = applyPluginReview(entries,update);
  const restored = restoreExtensions(JSON.parse(JSON.stringify(installed)));
  assert.equal(restored[0].enabled,false);
  assert.deepEqual(extensionsFor(restored,'workflow'),[]);
  assert.equal(planPlugin(restored,analysisExample,true).mode,'rollback');
  assert.ok(planPlugin(restored,{...analysisExample,name:'伪造'},true).error);
  assert.ok(planPlugin(restored,{...analysisExample,version:'1.9.9'}).error);
  const back = applyPluginReview(restored,planPlugin(restored,restored[0].previous,true));
  assert.equal(back[0].manifest.version,'1.0.0');
  assert.equal(back[0].previous.version,'1.10.0');
  assert.equal(back[0].enabled,false);
  assert.equal(restoreExtensions([{...back[0],previous:{bad:1}}])[0].previous,undefined);
  assert.ok(compareVersion('9007199254740993.0.0','9007199254740992.0.0')>0);
});

test('面板控制命令、删除模块、旧清单与已变更权限可识别',()=>{
  const original=JSON.parse(extensionExample('panel'));
  const next=structuredClone(original);
  next.contributions[0].contribution.actions[0].command='OUTP OFF';
  next.contributions.pop();
  const diff=pluginDiff(readExtension(next).manifest,original);
  assert.deepEqual(diff.map(d=>d.status),['changed','unchanged','removed']);
  assert.equal(pluginScope(diff[0].item),'panelControl');
  assert.equal(pluginScope(diff[0].previous),'panelQuery');
  const legacy = JSON.parse(extensionExample('instrument'));
  assert.equal(pluginScope(extensionContributions(legacy)[0]),'catalog');
  const pkg = applyPluginReview([],planPlugin([],legacy));
  assert.deepEqual(pkg,[{enabled:true,manifest:legacy}]);
  assert.ok(planPlugin(pkg,legacy).error);
});

test('分析插件试算和实际表达式采用相同编译器，参数仅允许算法设置',()=>{
  const parts=extensionContributions(analysisExample);
  assert.deepEqual(tryAlgorithm(parts[1],[1,2,3]),[0.5,1.25,2.125]);
  const node=nodeFromExtension(parts[1].contribution,devices);
  assert.equal(compileMath(node).evaluate({x:2,i:1,n:3,prev:0.5}),1.25);
  assert.throws(()=>tryAlgorithm(parts[1],[NaN]));
  for(const patch of [{size:123},{first:{widgetId:'x'}},{command:'READ?'},{removeDc:0},{width:10}]){
    const copy=structuredClone(analysisExample);
    Object.assign(copy.contributions[0].contribution.parameters,patch);
    assert.ok(planPlugin([],copy).error);
  }
  const copy=structuredClone(analysisExample);
  copy.contributions[1].contribution.node.expression='fetch(x)';
  assert.ok(planPlugin([],copy).error);
});

test('SDK 可生成清单、检查示例并离线试算',async()=>{
  const cli=(...args)=>JSON.parse(execFileSync(process.execPath,['sdk/plugin.mjs',...args],{encoding:'utf8'}));
  const file='sdk/plugin-example/analysis.json';
  assert.deepEqual(JSON.parse(await readFile(file,'utf8')),analysisExample);
  assert.deepEqual(cli('create','analysis'),analysisExample);
  assert.equal(cli('check','sdk/plugin-example/panel.json').valid,true);
  assert.deepEqual(cli('test',file,'ema','[1,2,3]').result,[0.5,1.25,2.125]);
});
