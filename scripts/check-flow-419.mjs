import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: ['model','workflow','workflowSequence','records','i18n','workflowCommunication']
    .map(file => "export * from './src/" + file + ".ts';").join('\n') },
  bundle: true, platform: 'node', format: 'cjs', write: false,
});
const library = {};
Function('module', 'require', outputFiles[0].text)(library, createRequire(import.meta.url));
const { devices, newCall, planSequence, executeSequence, encodeRecords, decodeRecords, runRecord, restoreSequences } = library.exports;
const t = key => key;
function flow(id, steps, links = []) {
  const nodes = [['start', { kind: 'start' }], ...steps, ['end', { kind: 'end' }]]
    .map(([id, data], index) => ({ id, data, position: { x: index * 200, y: 10 } }));
  const edges = nodes.slice(1).map(({ id }, index) => ({ id: 'exec-' + id, source: nodes[index].id, target: id }));
  for (const [source, target, port] of links)
    edges.push({ id: 'data-' + target, source, target, sourceHandle: port, targetHandle: port });
  return { version: 1, id, nodes, edges, name: id };
}
function valueFlow(id, unit = 'V') {
  return flow(id, [
    ['value', { kind: 'parameter', name: 'Ref', value: 1, min: 0, max: 8, unit }],
    ['out', { kind: 'publish', mode: 'number', name: 'Y' }],
  ], [['value', 'out', 'number']]);
}
const seq = stages => ({ id: 'q', name: 'sample', stages });
function run(program, flows, update = () => {}, signal = new AbortController().signal, fixture) {
  const list = fixture?.devices ?? devices;
  const result = planSequence(program, flows, list, [], t, !!fixture, fixture?.sessions);
  assert.ok(result.plan, result.error);
  return executeSequence(result.plan, list, [], signal, t, update, fixture?.sessions);
}

test('调用参数按实例覆盖，阶段汇合后传递标量，原工作流及记录可独立复用', async () => {
  const f = valueFlow('one');
  const a = newCall(f.id), b = newCall(f.id), c = newCall(f.id);
  a.inputs.value = '3.125'; b.inputs.value = '7';
  c.inputs.value = { branch: a.id, output: 'out' };
  const program = seq([[a, b], [c]]);
  assert.deepEqual(restoreSequences([null, program, 2, { ...program, stages: [] }]), [program]);
  const result = await run(program, [f]);
  assert.equal(result.status, 'completed');
  assert.deepEqual(Object.values(result.published).map(trace => trace.y[0]), [3.125, 7, 3.125]);
  assert.equal(f.nodes[1].data.value, 1);
  assert.deepEqual(Object.keys(result.nodeDetails).length, 12);
  const restored = decodeRecords(encodeRecords([runRecord(program.id, program.name, result)]));
  assert.equal(restored[0].run.published['2.1/out'].y[0], 3.125);
});

test('拒绝无效工作流、循环引用、同阶段数据依赖、参数越界和不同单位', async () => {
  const f = valueFlow('one'), other = valueFlow('two', 'A');
  const a = newCall(f.id), b = newCall(other.id);
  b.inputs.value = { branch: a.id, output: 'out' };
  const check = stages => planSequence(seq(stages), [f, other], devices, [], t, false);
  assert.ok(check([[newCall('q')]]).error);
  assert.ok(check([[a, b]]).error);
  assert.ok(check([[a], [a]]).error);
  assert.ok(check([[{...a, inputs:{value:'9'}}]]).error);
  assert.ok(check([[{...a, inputs:{value:''}}]]).error);
  const result = await run(seq([[a], [newCall(f.id),b]]), [f, other]);
  assert.equal(result.status, 'failed');
  assert.equal(result.nodeDetails['2.1/start'], undefined);
  assert.match(result.log.find(row => row.text.key === '子流程失败').detail, /单位/);
});

test('并行分支确实同时处于运行态，结束并汇合后才执行下一阶段', async () => {
  const f = flow('timer', [['wait', { kind: 'wait', ms: 35 }]]);
  const a = newCall(f.id), b = newCall(f.id), c = newCall(f.id);
  let overlap = false, joined = false;
  const result = await run(seq([[a, b], [c]]), [f], state => {
    const status = branch => state.branches[branch.id]?.run.status;
    overlap ||= status(a) === 'running' && status(b) === 'running';
    joined ||= status(c) === 'running' && status(a) === 'completed' && status(b) === 'completed';
  });
  assert.ok(overlap && joined);
  assert.equal(result.status, 'completed');
});

test('同一采集工作流的双实例分别保留波形、频谱、发布曲线及记录引用', async () => {
  const scope = devices.find(d => d.kind === 'scope');
  const f = flow('capture', [
    ['frame', { kind:'capture', device:scope.id, generator:'', channel:'CH1', input:'CH1', output:'CH2' }],
    ['fft', { kind:'fft', mode:'waveform', channel:'response', explicit:true }],
    ['out', { kind:'publish', mode:'waveform', name:'signal' }],
  ], [['frame','fft','waveform'], ['frame','out','waveform']]);
  const result = await run(seq([[newCall(f.id),newCall(f.id)]]), [f]);
  assert.equal(result.status, 'completed', JSON.stringify(result.log));
  const saved = decodeRecords(encodeRecords([runRecord('seq', 'FFT', result)]))[0].run;
  assert.equal(Object.keys(saved.captures).length, 2);
  assert.equal(Object.keys(saved.spectra).length, 2);
  for (const [key, spectrum] of Object.entries(saved.spectra)) {
    const prefix = key.slice(0, 4);
    assert.equal(saved.captures[spectrum.captureId].node, prefix + 'frame');
    assert.equal(saved.published[prefix + 'out'].source, prefix + 'frame');
    assert.equal(saved.published[prefix + 'out'].x[0], 0);
  }
});

test('并行取消和超时均等待分支退出，不启动后续阶段', async () => {
  const timer = flow('timer', [['wait', { kind: 'wait', ms: 4000 }]]);
  const a = newCall(timer.id), b = newCall(timer.id), c = newCall(timer.id);
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 15);
  const cancelled = await run(seq([[a, b], [c]]), [timer], undefined, stop.signal);
  assert.equal(cancelled.status, 'stopped');
  assert.equal(cancelled.nodeDetails['2.1/start'], undefined);
  const failed = await run(seq([[a, newCall('timeout')], [c]]), [timer, {...timer, id:'timeout', timeoutSeconds:1}]);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.nodeDetails['2.1/start'], undefined);
  assert.ok(failed.log.some(row => row.text.key === '子流程已停止'));
});

function physical() {
  const meter = devices.find(d => d.model === '34401A');
  const pair = [{ ...meter, id: 'u1', address:'COM15' }, { ...meter, id: 'u2', address:'COM16' }];
  let active = 0, maximum = 0;
  const events = [];
  const views = pair.map((d, i) => ({
    status:'connected', simulation:false, connectionId:i + 1, identity:d.identity, resource:d.address,
    meterSettings:{ read:async () => ({mode:'直流电压'}) },
    readOnce:async () => {
      events.push('read:' + d.id);
      await new Promise(resolve => setTimeout(resolve, 15));
      return { function:'VOLT:DC', quality:'ok', value:i+1, unit:'V' };
    },
  }));
  const connectionFor = d => views[pair.findIndex(item => item.id === d.id)];
  const sessions = { connectionFor, reserveWorkflow(targets) {
    active++;
    maximum = Math.max(active, maximum);
    const id = targets[0].id;
    events.push('start:' + id);
    return {connectionFor, release() {active--; events.push('end:' + id);}};
  }};
  const meterFlow = flow('meter', [['read', { kind:'measure', device:'u1', source:'', channel:'CH1',
    mode:'直流电压', seconds:1, interval:250, single:true }]]);
  return { devices:pair, sessions, views, meterFlow, events, metrics:()=>({active,maximum}) };
}

test('虚拟实机预检后两档案并发，同仪器调用按顺序，收尾释放既有会话', async () => {
  const fx = physical(), f = fx.meterFlow;
  const a = newCall(f.id), b = newCall(f.id), c = newCall(f.id);
  b.devices.u1 = 'u2';
  const result = await run(seq([[a,b,c]]), [f], undefined, undefined, fx);
  assert.equal(result.status, 'completed', JSON.stringify(result.log));
  assert.deepEqual(result.points.map(p => p.voltage), [1,2,1]);
  assert.equal(fx.events.filter(s => s === 'start:u1').length, 2);
  assert.ok(fx.events.indexOf('end:u1') < fx.events.lastIndexOf('start:u1'));
  assert.deepEqual(fx.metrics(), {active:0,maximum:2});
});

test('同一档案重连导致后续阶段预检失效，不能继续读新会话', async () => {
  const fx = physical(), f = fx.meterFlow;
  const plan = planSequence(seq([[newCall(f.id)],[newCall(f.id)]]), [f], fx.devices, [], t, true, fx.sessions).plan;
  const result = await executeSequence(plan, fx.devices, [], new AbortController().signal, t, state => {
    if (Object.values(state.branches)[0]?.run.status === 'completed') fx.views[0].connectionId = 99;
  }, fx.sessions);
  assert.equal(result.status, 'failed');
  assert.equal(fx.events.filter(s => s === 'read:u1').length, 1);
  assert.equal(fx.metrics().active, 0);
});

test('文件和 HTTP 子流程不需要虚构仪器，预检完整展示目标与请求正文，不执行操作', () => {
  const { linkDefaults } = library.exports;
  const a = flow('file', [['save', { ...linkDefaults('write-file'), command:'sample.csv', body:'time,value' }]]);
  const b = flow('web', [['post', { ...linkDefaults('post'), command:'https://example.invalid/notify', body:'{"run":3}' }]]);
  const prog = seq([[newCall(a.id),newCall(b.id)]]);
  const sessions = {connectionFor:assert.fail,reserveWorkflow:assert.fail};
  const review = planSequence(prog, [a,b], [], [], t, true, sessions);
  assert.ok(review.plan, review.error);
  assert.deepEqual(review.plan.stages[0].map(job => job.review.targets), [[],[]]);
  for (const { review: details, flow } of review.plan.stages[0]) {
    assert.ok(details.changes.join().includes(flow.nodes[1].data.command));
    assert.ok(details.changes.join().includes(flow.nodes[1].data.body));
  }
  a.nodes[1].data.command = 'another.csv';
  assert.notEqual(planSequence(prog, [a,b], [], [], t, true, sessions).plan.ticket, review.plan.ticket);
});
