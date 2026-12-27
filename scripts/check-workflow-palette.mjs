import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const { outputFiles } = await build({
  stdin: { contents: [
    "export * from './src/workflowPalette';",
    "export * from './src/workflow';",
    "export { devices } from './src/model';",
    "export { paletteMessages } from './src/workflowPaletteMessages';",
  ].join('\n'), resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false,
});
const bundle = {};
Function('module','require',outputFiles[0].text)(bundle, createRequire(import.meta.url));
const { workflowPalette, createPresetNode, appendPresetNode, sourceChoices, matchingPort, devices,
  createWorkflow, workflowRunIssue, dataOutput, isDataEdge, paletteMessages, createStabilityWorkflow } = bundle.exports;

test('七类任务和高级扩展共用双语预设，未知 ID 不生成节点', () => {
  assert.equal(new Set(workflowPalette.map(item => item.group)).size, 8);
  assert.equal(new Set(workflowPalette.map(item => item.id)).size, workflowPalette.length);
  for (const item of workflowPalette) {
    assert.equal(createPresetNode(item.id, devices).kind, item.kind);
    for (const label of [item.label, item.hint, item.group]) assert.ok(paletteMessages[label]);
  }
  assert.throws(() => createPresetNode('not-a-preset', devices));
  assert.equal(createPresetNode('measure-timed',devices).single, false);
  assert.equal(createPresetNode('measure-single',devices).single, true);
  assert.equal(createPresetNode('enable-output',devices).device, '');
});
test('电源和信号源的开关沿用配置目标与通道，实机拒绝错误单位和非扫描值', () => {
  const list = [{id:'ps',kind:'supply',vendor:'RIGOL',model:'DP832',address:'a'},
    {id:'gen',kind:'generator',vendor:'SIGLENT',model:'SDG1062X Plus',address:'b'}];
  const source = createPresetNode('voltage-sweep', list);
  const generator = {...createPresetNode('generator',list), channel:'CH2'};
  const supply = {...createPresetNode('output', list),channel:'CH3'};
  for(const target of [generator,supply]) {
    const on = createPresetNode('enable-output', list, target);
    const off = createPresetNode('disable-output', list, on);
    assert.equal(on.enabled,true);
    assert.equal(off.enabled,false);
    assert.equal(on.device,target.device);
    assert.equal(off.device,target.device);
    assert.equal(off.channel,target.channel);
  }
  assert.equal(matchingPort(source,generator,true),undefined);
  assert.equal(matchingPort(source,supply,true),'number');
  assert.equal(matchingPort(createPresetNode('frequency-sweep', list),generator,true),'number');
  assert.equal(matchingPort({...createPresetNode('parameter', list),unit:'V'},supply,true),undefined);
});
test('从空白画布创建采样、统计和判定，拖线与点击均自动连接兼容数据', () => {
  for (const drag of [true,false]) {
    let flow = createWorkflow(devices);
    let selected;
    for (const id of ['measure-timed','filter','statistics','check','save']) {
      const node = createPresetNode(id,devices,selected?.data);
      const added = appendPresetNode(flow,node,undefined,selected?.id,undefined,
        drag && selected ? matchingPort(selected.data,node) ?? null : undefined);
      flow = added.flow;
      selected = flow.nodes.find(item => item.id === added.id);
    }
    assert.equal(workflowRunIssue(flow,devices),undefined);
    assert.deepEqual(flow.edges.filter(isDataEdge).map(e=>e.sourceHandle),['samples','samples','number']);
  }
  assert.equal(workflowRunIssue(createStabilityWorkflow(devices),devices),undefined);
});
test('新循环自带本轮结束，扫描接入每轮路径，汇总接入完成路径', () => {
  const sweep = appendPresetNode(createWorkflow(devices), createPresetNode('voltage-sweep',devices));
  const body = appendPresetNode(sweep.flow,createPresetNode('output',devices),undefined,sweep.id);
  assert.equal(body.flow.nodes.find(n=>n.id===body.id).data.useInput,true);
  assert.equal(workflowRunIssue(body.flow,devices),undefined);
  const read = appendPresetNode(body.flow,createPresetNode('measure-single',devices),undefined,body.id);
  const summary = appendPresetNode(read.flow,createPresetNode('summary',devices),undefined,sweep.id);
  assert.ok(summary.flow.edges.some(e=>e.source===sweep.id && e.sourceHandle==='done' && e.target===summary.id));
  assert.equal(workflowRunIssue(summary.flow,devices),undefined);
});
test('单通道 FFT 和双通道 FFT 自动匹配数据，双输入只显示上游', () => {
  for (const preset of ['capture','waveform','replay']) {
    const anchor = createPresetNode(preset,devices);
    const fft = createPresetNode('fft',devices,anchor);
    assert.equal(fft.mode, dataOutput(anchor));
    assert.equal(dataOutput(fft),'number');
  }
  const a = appendPresetNode(createWorkflow(devices),createPresetNode('parameter',devices));
  const b = appendPresetNode(a.flow,createPresetNode('parameter',devices),undefined,a.id);
  const both = appendPresetNode(b.flow,createPresetNode('combine',devices),undefined,b.id);
  const target = both.flow.nodes.find(n=>n.id===both.id);
  const later = appendPresetNode(both.flow,createPresetNode('parameter',devices),undefined,both.id);
  assert.deepEqual(sourceChoices(later.flow,target).map(s=>s.source.id),[a.id,b.id]);
});
