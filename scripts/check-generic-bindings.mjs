import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { contents: [
    'model', 'workflow', 'workflowRunner', 'instrumentSettings', 'deviceChannels',
    'simulatedControls', 'engine', 'aiWorkspaceAdapter', 'aiWorkspaceProtocol',
  ].map((name) => "export * from './src/" + name + ".ts';").join('\n'), resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'esm', write: false, loader: { '.png': 'dataurl', '.css': 'empty' },
});
const { devices, createWorkflow, nodeDefaults, workflowIssue, validNode, executeWorkflow, deviceChannels,
  defaultSetting, defaultScope, simulatedReadback, simulatedGeneratorWrite, simulateQuery,
  createAiWorkspaceAdapter, appReadSchema, appActionSchema } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
);

const profile = (kind, model, vendor = 'SIGLENT') => ({
  ...devices.find((item) => item.kind === kind), model, vendor, id: 'custom-' + kind, address: 'test-' + model,
});
const scope = profile('scope', 'SDS1102X HD');
const source = profile('generator', 'SDG1062X Plus');
const supply = profile('supply', 'DP832', 'RIGOL');
const meter = profile('dmm', '34461A', 'Keysight');
const profiles = [scope, source, supply, meter];

test('新建模板优先绑定用户档案，删除设备后保留原绑定并明确报错', () => {
  for (const template of ['iv', 'bode']) {
    const mixed = [...devices, ...profiles];
    const flow = createWorkflow(mixed, template);
    assert.equal(workflowIssue(flow, mixed), undefined);
    const ids = flow.nodes.flatMap(({ data }) => [data.device, data.generator, data.source]).filter(Boolean);
    assert.deepEqual(new Set(ids), new Set(template === 'iv' ? [meter.id, supply.id] : [scope.id, source.id]));
    assert.ok(workflowIssue(flow, devices));
  }
  assert.equal(nodeDefaults('switchOutput', [source]).device, source.id);
  assert.equal(nodeDefaults('scpi', [...devices, source]).device, source.id);
});

test('双通道采集优先用可用的示波器，单路只能提示并阻止执行', () => {
  const single = { ...scope, id: 'only-one', channelCount: 1 };
  assert.equal(nodeDefaults('capture', [single, scope]).device, scope.id);
  const instruments = [single, source];
  assert.match(workflowIssue(createWorkflow(instruments, 'bode'), instruments), /至少两个通道/);
});

test('工作流、模拟查询均按实际档案区分双通道和四通道', () => {
  const capture = nodeDefaults('capture', profiles);
  const four = { ...scope, model: 'SDS1204X HD' };
  assert.deepEqual(deviceChannels(scope), ['CH1', 'CH2']);
  assert.equal(validNode(capture, profiles), true);
  assert.equal(validNode({ ...capture, output: 'CH4' }, profiles), false);
  assert.equal(validNode({ ...capture, output: 'CH4' }, [four]), true);
  const read = (instrument) => simulatedReadback(instrument, 'C4:VDIV?', {}, defaultScope, () => defaultSetting);
  assert.equal(read(scope), undefined);
  assert.equal(read(four), String(defaultScope.verticalScale[3]));
  assert.equal(simulateQuery(scope, 'C1:BSWV?').supported, false);
  assert.equal(simulateQuery(source, 'C2:BSWV?').supported, true);
  assert.equal(simulateQuery(source, 'READ?').supported, false);
  assert.equal(simulateQuery({ ...source, commands: [{ command: 'READ?', response: 'custom' }] }, 'READ?').response, 'custom');
  const setting = (channel) => ({ ...defaultSetting, channel });
  assert.equal(simulatedGeneratorWrite('C2:BSWV FRQ,2500HZ', setting, source).frequency, 2.5);
  assert.equal(simulatedGeneratorWrite('C2:BSWV FRQ,2500HZ', setting, scope), undefined);
});

test('独立采集的时间轴与所生成的信号频率一致', async () => {
  const flow = createWorkflow(profiles);
  const [start, end] = flow.nodes;
  flow.nodes.splice(1, 0, { id: 'capture', position: { x: 0, y: 0 }, data: nodeDefaults('capture', profiles) });
  flow.edges = [{ id: 'a', source: start.id, target: 'capture' }, { id: 'b', source: 'capture', target: end.id }];
  assert.equal(workflowIssue(flow, profiles), undefined);
  const run = await executeWorkflow(flow, profiles, new AbortController().signal, () => {});
  const frame = run.captures[1];
  const duration = frame.intervalSeconds * (frame.reference.length - 1);
  assert.equal(frame.frequency, defaultSetting.frequency * 1000);
  assert.ok(Math.abs(duration - defaultScope.scale * 10 / 1000) < 1e-10);
  assert.ok(Math.abs(duration * frame.frequency - 2) < 1e-10);
});

test('AI 切换档案型号时重置旧型号专用配置，保留显式定义的新通道数', async () => {
  const original = { ...scope, channelCount: 4, catalogId: 'legacy', identityQuery: 'OLD?',
    commandSet: { mode: 'catalog', profileId: 'legacy' } };
  const saved = [];
  const adapter = createAiWorkspaceAdapter({
    workflowSession: {}, appearanceSettings: {}, chartStyles: {}, devices: [original], profiles: [], models: [],
    deviceSettings: {}, scopeSettings: {}, selectedChannels: {}, samples: [], simulationEnabled: true, deviceErrors: new Set(),
    revisionFor: () => 'v1',
  }, { saveDevice: next => saved.push(next) });
  for (const count of [undefined, 1]) {
    const result = await adapter.apply(appActionSchema.parse({
      type: 'device.profile', id: original.id, revision: 'v1',
      profile: { ...scope, vendor: 'Lab', model: 'Scope-X', channelCount: count, identity: 'Lab,Scope-X,DEMO' },
    }), false);
    assert.equal(result.ok, true);
    assert.equal(saved.at(-1).catalogId, undefined);
    assert.equal(saved.at(-1).commandSet, undefined);
    assert.equal(saved.at(-1).identityQuery, undefined);
    assert.equal(saved.at(-1).channelCount, count);
  }
});

test('AI 读写沿用同一份通道能力，拒绝失效触发源，万用表阻抗限定直流电压', async () => {
  const updates = [];
  const native = devices.find(d => d.model === 'DMM6500');
  const adapter = createAiWorkspaceAdapter({
    workflowSession: {}, appearanceSettings: {}, chartStyles: {}, devices: [...profiles,native], profiles: [], models: [],
    deviceSettings: {}, scopeSettings: { [scope.id]: { ...defaultScope, triggerSource: 'CH4' } },
    selectedChannels: { [scope.id]: 'CH3' }, samples: [], simulationEnabled: true, deviceErrors: new Set(),
    revisionFor: () => 'v1',
  }, {
    changeScope: (device, next) => updates.push([device, next]),
    changeSetting: (device, next) => updates.push([device, next]),
  });
  const view = adapter.read(appReadSchema.parse({ scope: 'device', id: scope.id }));
  assert.equal(view.ok, true);
  assert.equal(view.data.selectedChannel, 'CH1');
  assert.equal(view.data.channels.length, 2);
  assert.equal(view.data.scope.channels.length, 2);
  assert.equal(view.data.scope.triggerSource, 'CH1');
  const apply = (device, patch) => adapter.apply(appActionSchema.parse({
    id: device.id, revision: 'v1', type: device.kind === 'scope' ? 'device.scope' : 'device.setting', patch,
  }), false);
  assert.equal((await apply(scope, { triggerSource: 'CH3' })).ok, false);
  assert.equal((await apply(scope, { channel: 'CH4', enabled: true })).ok, false);
  assert.equal((await apply(meter, { mode: '电阻', inputImpedance: '10M' })).ok, false);
  assert.equal(updates.length, 0);
  assert.equal((await apply(scope, { triggerSource: 'CH2' })).ok, true);
  // 34461A 当前映射未声明输入阻抗，不允许通过 AI 越过面板能力。
  assert.equal((await apply(meter, { mode: '直流电压', inputImpedance: '10M' })).ok, false);
  assert.equal((await apply(native, { mode: '电阻', inputImpedance: '10M' })).ok, false);
  assert.equal((await apply(native, { mode: '直流电压', inputImpedance: '10M' })).ok, true);
  assert.equal(updates[0][1].triggerSource, 'CH2');
  assert.equal(updates[1][1].inputImpedance, '10M');
});

test('同一仪器档案更改通道数量后，工作流和模拟终端都只接受现有通道', async () => {
  const four = { ...supply, channelCount: 4 };
  const single = { ...source, channelCount: 1 };
  assert.equal(validNode({ ...nodeDefaults('output', profiles), channel: 'CH4' }, [four]), true);
  assert.equal(validNode({ ...nodeDefaults('output', profiles), channel: 'CH4' }, [supply]), false);
  assert.equal(validNode({ ...nodeDefaults('measure', profiles), source: four.id, channel: 'CH4' }, [meter, four]), true);
  assert.equal(validNode({ ...nodeDefaults('measure', profiles), source: four.id, channel: 'CH4' }, [meter, supply]), false);
  assert.equal(simulateQuery(single, 'C2:BSWV?').supported, false);
  assert.equal(simulatedGeneratorWrite('C2:OUTP ON', () => assert.fail('越界通道不得读取设置'), single), undefined);
  const flow = createWorkflow(profiles, 'bode');
  flow.nodes.find(({ data }) => data.kind === 'capture').data.output = 'CH4';
  const run = await executeWorkflow(flow, profiles, new AbortController().signal, () => {});
  assert.equal(run.status, 'failed');
  assert.deepEqual(run.completed, []);
  assert.deepEqual(run.captures, {});
});

test('AI 数学输入只允许读取已绑定波形中的单个有效通道', async () => {
  const group = { deviceId: scope.id, field: 'waveform', channel: 'all' };
  const bench = { id: 'board', widgets: [
    { id: 'wave', type: 'waveform', source: { ...group, channel: 'CH1' } },
    { id: 'math', type: 'math' },
    { id: 'later', type: 'math', math: { operation: 'series' } },
  ] };
  const adapter = createAiWorkspaceAdapter({
    workflowSession: {}, appearanceSettings: {}, chartStyles: {}, devices: profiles, simulationEnabled: true, workbenches: [bench],
    workbenchUsage: new Map([[bench.id, { selected: profiles }]]), revisionFor: () => 'v1',
  }, { updateWidgets: () => {}, labelForWorkbench: () => bench.id });
  const input = (first) => adapter.apply(appActionSchema.parse({
    type: 'widget.update', id: bench.id, revision: 'v1', widgetId: 'math', patch: { math: { operation: 'series', first } },
  }), false);
  assert.equal((await input({ device: group })).ok, false);
  assert.equal((await input({ device: { ...group, channel: 'CH3' } })).ok, false);
  assert.equal((await input({ device: { ...group, channel: 'CH2' } })).ok, true);
  assert.equal((await input({ widgetId: 'wave', channel: 'CH2' })).ok, false);
  assert.equal((await input({ widgetId: 'wave', channel: 'CH1' })).ok, true);
  assert.equal((await input({ widgetId: 'later' })).ok, false);
});

test('电源模拟查询遵循输出状态和限流值，示波器波形源使用首个开启通道', () => {
  const get = (channel = 'CH1') => ({ ...defaultSetting, channel, output: channel === 'CH2', voltage: 12, limit: 0.1 });
  const read = (command) => simulatedReadback(supply, command, { current: 0.2 }, defaultScope, get);
  assert.equal(Number(read('MEAS:VOLT?')), 0);
  assert.equal(Number(read('MEAS:VOLT? CH2')), 12);
  assert.equal(Number(read('MEAS:CURR? CH2')), 0.1);
  assert.equal(read('MEAS:VOLT? CH4'), undefined);
  assert.equal(simulatedReadback(scope, ':WAV:SOUR?', {}, { ...defaultScope, channels: [false, true] }, get), 'C2');
  assert.equal(simulatedReadback(scope, ':WAV:SOUR?', {}, { ...defaultScope, channels: [false, false] }, get), 'OFF');
});

test('AI 工作台在实机模式仅暴露已有采集来源，模拟信号源预览仍可使用', async () => {
  const bench = { id: 'test', widgets: [] };
  for (const simulationEnabled of [false, true]) {
    const adapter = createAiWorkspaceAdapter({
      workflowSession: {}, appearanceSettings: {}, chartStyles: {}, devices: profiles, profiles: [], models: [],
      deviceSettings: {}, scopeSettings: {}, selectedChannels: {}, samples: [], simulationEnabled, deviceErrors: new Set(),
      workbenches: [bench], workbenchUsage: new Map([[bench.id, { selected: profiles }]]), revisionFor: () => 'v1',
    }, { addWidget: () => 'new-widget', labelForWorkbench: () => bench.id });
    const fields = adapter.read(appReadSchema.parse({ scope: 'device', id: source.id })).data.sources;
    assert.equal(!!fields.waveform.length, simulationEnabled);
    assert.equal(!!fields.number.length, simulationEnabled);
    const add = (device, field = 'waveform') => adapter.apply(appActionSchema.parse({
      type: 'widget.add', id: bench.id, revision: 'v1', widgetType: field === 'waveform' ? 'waveform' : 'number',
      source: { deviceId: device.id, field, channel: 'CH1' },
    }), false);
    assert.equal((await add(source)).ok, simulationEnabled);
    assert.equal((await add(scope, 'peakToPeak')).ok, simulationEnabled);
    assert.equal((await add(scope)).ok, true);
    assert.equal((await add(supply, 'voltage')).ok, true);
  }
});
