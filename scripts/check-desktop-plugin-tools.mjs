import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: [
    "export * from './src/desktopPluginTools';",
    "export { z } from 'zod';",
    "export { matchesExtensionPanel, nodeFromExtension } from './src/extensions';",
    "export { devices } from './src/model';",
  ].join('\n') },
  bundle: true, platform: 'node', format: 'cjs', write: false,
});
const mod = {};
Function('module','require',outputFiles[0].text)(mod,createRequire(import.meta.url));
const { pluginToolRequest, runPluginTool, z, matchesExtensionPanel, nodeFromExtension, devices } = mod.exports;
const schema = z.discriminatedUnion('type',[pluginToolRequest,z.strictObject({type:z.literal('other')})]);
const req = (params, entries = []) => runPluginTool(schema.parse({type:'pluginTool',...params}),entries);
const create = category => req({action:'create',category}).manifest;
const inspect = manifest => req({action:'check',manifest});

test('内置 SDK 创建五类可提交的模板，支持 V2 和 V3，清单不引用已安装对象',()=>{
  const list = req({action:'list'});
  assert.deepEqual(list.installed,[]);
  assert.deepEqual(list.templates.sort(),['analysis','instrument','panel','widget','workflow']);
  for (const category of list.templates) {
    const manifest = create(category);
    const check = inspect(manifest);
    assert.equal(check.valid,true);
    assert.equal(check.installable,true);
    const first = req({action:'diff',manifest});
    assert.equal(first.mode,'install');
    assert.ok(first.changes.every(c=>c.status==='added'));
    manifest.name = 'changed';
    assert.notEqual(create(category).name,'changed');
  }
  const a=create('analysis'), b=create('instrument');
  const entries=[{manifest:a,enabled:false,previous:{...a,version:'0.9.0'}},{manifest:b,enabled:true}];
  const prev=structuredClone(entries);
  const installed=req({action:'list'},entries).installed;
  assert.equal(installed[0].canRollback,true);
  assert.equal(installed[0].enabled,false);
  assert.ok(!('manifest' in installed[0]));
  const get=req({action:'get',id:a.id},entries);
  assert.deepEqual(get.manifest,a);
  get.manifest.name='new';
  assert.deepEqual(entries,prev);
  assert.equal(req({action:'get',id:'unknown'},entries).code,'not_found');
});

test('权限与差异复用现有规则，旧版本可试算但不能覆盖，控制示例不能切错档案',async()=>{
  const docs=(await readFile('docs/0.4.12-内置插件开发.md','utf8')).replaceAll('\r\n','\n');
  const manifest=JSON.parse(docs.split('~~~json\n')[1].split('\n~~~')[0]);
  const original=structuredClone(manifest);
  original.contributions[0].contribution.actions.pop();
  const entries=[{manifest:original,enabled:true}];
  const prev=structuredClone(entries);
  assert.equal(req({action:'check',manifest},entries).installable,false);
  assert.equal(req({action:'diff',manifest},entries).code,'version_conflict');
  manifest.version='1.0.1';
  const diff=req({action:'diff',manifest},entries);
  assert.equal(diff.mode,'update');
  assert.equal(diff.changes[0].previous.scope,'panelQuery');
  assert.equal(diff.changes[0].next.scope,'panelControl');
  assert.equal(diff.changes[0].next.actions[1].kind,'write');
  assert.equal(diff.changes[1].next.scope,'measurement');
  const panel=manifest.contributions[0].contribution;
  assert.equal(matchesExtensionPanel(panel,{vendor:'Keysight',model:'34461A'}),true);
  assert.equal(matchesExtensionPanel(panel,{vendor:'Keysight',model:'34460A'}),false);
  assert.equal(matchesExtensionPanel(panel,{vendor:'Other',model:'34461A'}),false);
  const node=nodeFromExtension(manifest.contributions[1].contribution, devices);
  assert.equal(node.operation,'read');
  assert.equal(node.feature,'dcVoltageNplc');
  assert.deepEqual(entries,prev);
});

test('试算只读，支持已安装禁用清单、草稿和完整贡献 ID，拒绝非有限结果或非算法项',()=>{
  const manifest=create('analysis');
  const entries=[{manifest,enabled:false}];
  const base={action:'test',algorithm:'ema',samples:[1,2,3]};
  assert.deepEqual(req({...base,id:manifest.id},entries).result,[0.5,1.25,2.125]);
  assert.deepEqual(req({...base,manifest,algorithm:manifest.id+':ema'}).result,[0.5,1.25,2.125]);
  assert.equal(req({...base,manifest,algorithm:'fft'}).code,'not_testable');
  assert.equal(req({...base,manifest,algorithm:'missing'}).code,'not_found');
  manifest.contributions[1].contribution.node.expression='1 / (x - 1)';
  assert.equal(req({...base,manifest}).code,'calculation_failed');
});

test('拒绝未声明的操作、无效组合、越界数据、脚本和嵌入的本机绑定',()=>{
  const manifest=create('analysis');
  const base={action:'test',algorithm:'ema',samples:[1,2,3]};
  for(const payload of [
    {action:'list',id:'p'},{action:'get'},{action:'create',category:'malformed'},
    {action:'check'},{action:'diff',manifest,id:manifest.id},{action:'execute'},{action:'install'},
    {action:'list',command:'READ?'},base,{...base,manifest,id:manifest.id},
    ...[[],[Infinity],['1'],[NaN],Array(1025).fill(1)].map(samples=>({...base,manifest,samples})),
  ]) assert.equal(schema.safeParse({type:'pluginTool',...payload}).success,false);
  assert.equal(inspect({...manifest,script:'extra'}).code,'invalid_manifest');
  manifest.contributions[1].contribution.node.expression='fetch(x)';
  assert.equal(inspect(manifest).valid,false);
  const panel=create('panel');
  panel.contributions[0].contribution.actions[0].command='*IDN?;*IDN?';
  assert.equal(inspect(panel).valid,false);
  const workflow=create('workflow');
  workflow.contribution.node={kind:'preset',preset:'read',scope:'local',inputs:[],outputs:['number'],parameters:{device:'p'}};
  assert.equal(inspect(workflow).valid,false);
});
