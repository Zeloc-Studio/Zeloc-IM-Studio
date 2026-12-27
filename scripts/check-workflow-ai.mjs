import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * from './src/aiWorkflowDraft';
    export * from './src/aiWorkspaceProtocol';
    export * from './src/aiWorkspaceAdapter';
    export * from './src/aiWorkspaceState';
    export * from './src/extensions';
    export { devices } from './src/model';
    export { executeWorkflow } from './src/workflowRunner';
    export { workflowPalette } from './src/workflowPalette';
  ` },
  bundle: true, platform: 'node', format: 'cjs', write: false, loader: { '.png': 'dataurl', '.css': 'empty' },
});
const m = {};
Function('module', 'require', outputFiles[0].text)(m, createRequire(import.meta.url));
const { prepareWorkflow, draftSchema, devices, workflowCatalog, workflowPalette, readExtension, nodeFromExtension,
  createAiWorkspaceAdapter, appReadSchema, appActionSchema, createAppRevisions, executeWorkflow, appRunData } = m.exports;

const example = {
  schema: 'labdeck.extension/v3', id: 'example.filter', version: '1.0.0', name: '平滑', description: '',
  contributions: [{ id: 'median', name: '中值平滑', contribution: {
    type: 'workflow', node: { kind: 'preset', preset: 'filter', parameters: { size: 3, operation: 'median' },
      inputs: ['samples'], outputs: ['samples'], scope: 'local' },
  } }],
};

test('AI 目录与节点库同源，插件声明输入输出及执行范围，禁用插件不会生成节点', () => {
  const manifest = readExtension(example).manifest;
  assert.ok(manifest);
  const extensions = [{ enabled: true, manifest }];
  const catalog = workflowCatalog(devices, extensions, 'zh-CN');
  assert.deepEqual(catalog.presets.slice(0, -1).map(p => p.id), workflowPalette.map(p => p.id));
  assert.equal(catalog.presets.find(p => p.id === 'scpi').scope, 'simulation');
  assert.equal(catalog.presets.find(p => p.id === 'replay').scope, 'simulation');
  assert.equal(catalog.presets.find(p => p.id === 'generator').pluginAllowed, false);
  const preset = catalog.presets.at(-1).id;
  const draft = { steps: [{preset:'measure-timed'}, { preset }, {preset:'statistics'}] };
  assert.throws(() => prepareWorkflow(draft, devices, [], 'en'));
  const result = prepareWorkflow(draft, devices, extensions, 'zh-CN');
  assert.ok(result.valid);
  assert.equal(result.workflow.nodes.find(node => node.id === result.added[1]).data.operation, 'median');
  assert.deepEqual(nodeFromExtension(manifest.contributions[0].contribution, devices), { kind:'filter', size:3, operation:'median' });
});

test('插件不能覆盖预设安全边界、声明错误端口或向参数注入未知字段', () => {
  for (const patch of [
    { inputs: [] }, { outputs: ['waveform'] }, { scope:'simulation' }, { parameters:{ size: 102 } },
    { parameters:{ size: '8' } }, { parameters:{ unknown: 1 } }, { parameters:{ device:'supply' } },
    { parameters:{ script:'alert(1)' } }, { parameters:{ kind:'measure' } }, { parameters:{ enabled:true } },
    { preset:'enable-output', parameters:{}, inputs:[], outputs:[] },
    { preset:'scpi', parameters:{ command:'*RST' }, inputs:[], outputs:[], scope:'simulation' },
  ]) {
    const input = structuredClone(example);
    Object.assign(input.contributions[0].contribution.node, patch);
    assert.equal(readExtension(input).manifest, undefined);
  }
});

test('AI 离线生成、编辑、检查并模拟运行，返回节点结果与错误定位', async () => {
  const base = prepareWorkflow(draftSchema.parse({ template: 'stability' }), devices, [], 'en');
  assert.equal(base.valid, true);
  const edited = prepareWorkflow(draftSchema.parse({ workflow: base.workflow,
    edits:[{ nodeId:'samples', parameters:{ seconds:0.2, interval:100 } }] }), devices, [], 'en');
  assert.equal(edited.valid, true);
  assert.notEqual(base.workflow.nodes.find(n=>n.id==='samples').data.seconds,0.2);
  const run = await executeWorkflow(edited.workflow, devices, new AbortController().signal, () => {});
  assert.equal(run.status, 'completed');
  const read = appRunData(run, { offset:0, limit:50 }, x => x);
  assert.ok(read.data.nodes.find(n => n.id === 'mean').output);
  const bad = prepareWorkflow({ steps:[{ preset:'statistics' }] }, devices, [], 'en');
  assert.equal(bad.valid, false);
  assert.equal(bad.issues[0].node,bad.added[0]);
  assert.throws(() => prepareWorkflow({steps:[{preset:'wait', parameters:{kind:'switchOutput'}}]},devices,[],'en'));
});

test('共享工作区的草稿不保存，另存分配新 ID，修改检查版本，实机禁止 AI 运行', async () => {
  const existing = prepareWorkflow({template:'iv'}, devices, [], 'en').workflow;
  const state = { simulationEnabled:true, language:'en', workflowSession:{}, workflows:[existing],
    workflowDevices:devices, extensions:[], chartStyles:{}, appearanceSettings:{}, revisionFor:createAppRevisions() };
  const saved = [];
  const controls = { saveWorkflow:flow => saved.push(flow), t:x=>x };
  const adapter = createAiWorkspaceAdapter(state, controls);
  const preview = adapter.read(appReadSchema.parse({scope:'workflowDraft',id:existing.id,
    draft:{edits:[{ nodeId:'settle',parameters:{ms:120} }]}}));
  assert.equal(preview.data.valid,true);
  assert.equal(preview.data.saved,false);
  assert.equal(saved.length,0);
  const workflow = preview.data.workflow;
  const add = await adapter.apply(appActionSchema.parse({type:'workflow.add',workflow}),false);
  assert.ok(add.ok);
  assert.notEqual(add.data.id,existing.id);
  const update = appActionSchema.parse({type:'workflow.update',id:existing.id,revision:preview.data.revision,workflow});
  assert.equal((await adapter.apply({...update,revision:'older'},false)).code,'stale');
  assert.equal((await adapter.apply(update,false)).ok,true);
  assert.equal(saved.length,2);
  const hardware = createAiWorkspaceAdapter({...state, simulationEnabled:false},controls);
  assert.equal((await hardware.apply({type:'workflow.start',id:existing.id},false)).code,'simulation_off');
  assert.equal(saved.length,2);
});

test('步骤别名和双输入与编辑器共享端口，后续步骤可发布结果，拒绝错误来源及重复别名', async () => {
  const steps = [
    {preset:'parameter',key:'x',parameters:{name:'X',value:5,unit:'V'}},
    {preset:'parameter',key:'y',parameters:{name:'Y',value:2,unit:'V'}},
    {preset:'combine',inputs:['x','y'],parameters:{operation:'subtract'}},
    {preset:'publish',parameters:{name:'X−Y'}},
  ];
  const draft = prepareWorkflow(draftSchema.parse({steps}), devices, [], 'en');
  assert.ok(draft.valid);
  const run = await executeWorkflow(draft.workflow,devices,new AbortController().signal,()=>{});
  assert.equal(run.status,'completed');
  assert.equal(run.published[draft.added.at(-1)].y.at(-1),3);
  assert.throws(()=>prepareWorkflow({steps:[...steps,{preset:'save',key:'x'}]},devices,[],'en'));
  assert.throws(()=>prepareWorkflow({steps:[...steps,{preset:'check',inputs:['missing']}]},devices,[],'en'));
});

test('仪器预设断开、重名和跨类别时保持用途，不能隐式切到其他测量', () => {
  const input = structuredClone(example);
  input.contributions[0].contribution.node = {kind:'preset',preset:'sample',inputs:[],outputs:['number'],scope:'local',
    parameters:{feature:'voltage'}};
  const contribution = readExtension(input).manifest.contributions[0].contribution;
  const supply = devices.find(d => d.kind === 'supply');
  const meters = devices.filter(d => d.kind === 'dmm');
  assert.equal(nodeFromExtension(contribution,meters).device,'');
  assert.equal(nodeFromExtension(contribution,[supply,{...supply,id:'other'}]).device,'');
  assert.equal(nodeFromExtension(contribution,[...meters,supply]).device,supply.id);
});

test('文档的双输入分析草稿与预设插件可直接使用', async () => {
  const guide = await readFile(new URL('../docs/0.4.7-AI与插件.md', import.meta.url),'utf8');
  const [draft, manifest] = [...guide.replaceAll('\r\n','\n').matchAll(/```json\n([\s\S]+?)\n```/g)].map(match => JSON.parse(match[1]));
  assert.equal(prepareWorkflow(draftSchema.parse(draft),devices,[],'zh-CN').valid,true);
  assert.ok(readExtension(manifest).manifest);
});
