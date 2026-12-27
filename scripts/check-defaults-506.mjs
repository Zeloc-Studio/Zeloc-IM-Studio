import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const result = await build({
  stdin: { resolveDir: process.cwd(), contents: [
    'defaultDevices', 'defaultWorkspace', 'connection', 'workflow', 'workflowRunner', 'instrumentSettings', 'workbench', 'widgetData', 'catalog',
  ].map(module => "export * from './src/" + module + "';").join('\n') },
  platform: 'node', format: 'esm', bundle: true, write: false,
  loader: { '.png': 'dataurl' },
});
const api = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));
const { defaultDevices: devices, createDefaultWorkbench, createDefaultFlows, createDefaultChannels, createDefaultScopes } = api;

test('首次启动预设四类仪器，模拟身份和连接参数彼此一致，34401A 仍可从库里添加', () => {
  assert.deepEqual(devices.map(d => [d.model, d.transport]), [
    ['DMM6500', 'USB'], ['2231A-30-3', 'RS-232'], ['SDG1062X Plus', 'USB'], ['SDS1204X HD', 'LAN'],
  ]);
  assert.equal(new Set(devices.map(d => d.id)).size, 4);
  for (const d of devices) {
    assert.equal(d.connection.transport, d.transport);
    assert.equal(d.address, api.connectionAddress(d.connection));
    assert.ok(api.instrumentTarget(d.connection, true), d.model);
    assert.match(d.identity, /,SIM-/);
    assert.ok(d.identity.includes(d.model));
    if (d.transport === 'USB') assert.match(d.address, /::SIM-/);
  }
  assert.equal(api.catalog.find(d => d.id === 'builtin:agilent').model, '34401A');
  assert.equal(api.catalog.find(d => d.id === 'builtin:generator').model, 'SDG1024X Plus');
  assert.equal(devices[3].connection.protocol, 'vxi11');
  assert.equal(devices[1].connection.baudRate, 9600);
  assert.deepEqual(api.createDefaultSelection(devices), { supply: 'CH1', generator: 'CH1' });
  const channels = createDefaultChannels(devices);
  assert.equal(channels.keithley.CH1.nplc, 0.01);
  assert.equal(channels.generator.CH1.frequency, 10);
  assert.equal(channels.generator.CH1.output, false);
  const scope = createDefaultScopes(devices).scope;
  assert.deepEqual(scope.channels, [true, true, true, true]);
  assert.ok(scope.inputs.every(input => input.coupling === 'DC' && input.impedance === 'ONEMEG'));
  scope.channels[0] = false;
  assert.equal(createDefaultScopes(devices).scope.channels[0], true);
  assert.deepEqual(createDefaultScopes([]), {});
  assert.deepEqual(createDefaultChannels([]), {});
});

test('默认工作台精确还原三张数值卡和全通道波形，重启不会追加旧曲线', () => {
  const bench = createDefaultWorkbench(devices);
  assert.deepEqual(api.restoreBuiltInWidgets([bench], []), [bench]);
  assert.deepEqual(bench.widgets.map(w => [w.source.deviceId, w.source.field, w.source.channel,
    w.rect.x, w.rect.y, w.rect.width, w.rect.height]), [
    ['keithley', 'measurement', undefined, 0, 0, 4, 3],
    ['supply', 'voltage', 'CH1', 4, 0, 4, 3],
    ['generator', 'frequency', 'CH1', 8, 0, 4, 3],
    ['scope', 'waveform', 'all', 0, 3, 12, 7],
  ]);
  for (const widget of bench.widgets) {
    const d = devices.find(d => d.id === widget.source.deviceId);
    assert.ok(api.resolveField(widget.type, d, widget.source), d.model);
  }
  assert.deepEqual(createDefaultWorkbench(devices, ['reference']).metrics, ['reference']);
  assert.deepEqual(createDefaultWorkbench([], []).metrics, []);
  assert.deepEqual(createDefaultWorkbench([]).widgets, []);
});

test('首次启动的 IV 和波特图通过预检，复用既有设备绑定和保存的自定义流程', () => {
  const flows = createDefaultFlows(devices);
  assert.deepEqual(flows.map(w => [w.nodes.length, w.edges.length]), [[10, 10], [12, 14]]);
  for (const flow of flows) assert.equal(api.workflowIssue(flow, devices), undefined);
  const step = (i, id) => flows[i].nodes.find(node => node.id === id).data;
  assert.equal(step(0, 'current').device, 'keithley');
  assert.equal(step(0, 'current').source, 'supply');
  assert.equal(step(1, 'step-sweep-capture').device, 'scope');
  assert.equal(step(1, 'step-sweep-capture').generator, 'generator');
  assert.equal(step(1, 'step-sweep-off').enabled, false);
  assert.equal(step(0, 'disable').enabled, false);
  flows[0].name = '自定义';
  assert.equal(api.initialWorkflows(devices, flows, {}), flows);
  const custom = devices.map(d => ({ ...d, id: 'custom-' + d.id }));
  for (const flow of createDefaultFlows(custom)) assert.equal(api.workflowIssue(flow, custom), undefined);
});

test('两套模板能在四台默认设备的同一模拟会话里完成并关闭对应输出', async () => {
  const channels = createDefaultChannels(devices);
  const scopes = createDefaultScopes(devices);
  const shared = {
    getSetting: (device, ch) => api.channelSetting(channels, device.id, ch),
    getScope: device => scopes[device.id],
    changeSetting: (device, value) => { (channels[device.id] ??= {})[value.channel] = value; },
    changeScope: (device, value) => { scopes[device.id] = value; },
  };
  for (const [i, flow] of createDefaultFlows(devices).entries()) {
    let result;
    await api.executeWorkflow(flow, devices, new AbortController().signal,
      snapshot => { result = snapshot; }, undefined, undefined, [], shared);
    assert.equal(result.status, 'completed');
    assert.equal(result.physical, false);
    assert.equal(result.points.filter(p => p.kind === (i ? 'bode' : 'iv')).length, 21);
    assert.equal(channels[i ? 'generator' : 'supply'].CH1.output, false);
  }
});
