import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: [
      'widgetData', 'deviceChannels', 'instrumentSettings', 'workbench', 'workbenchBindings',
      'records', 'analysis', 'mathData', 'mathOverlay',
    ].map((name) => "export * from './src/" + name + ".ts';").join('\n'),
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
  },
  bundle: true, platform: 'node', format: 'esm', write: false, loader: { '.png': 'dataurl' },
});
const {
  sourceFields, waveformChannels, workspaceDevices, supportsLiveSource, resolveField, analysisSources, analysisTable, legacyAnalysisSources,
  scopeSignal, simulatedGeneratorId, scopeFrame, defaultSetting, scopeForDevice, workbenchLayout,
  restoreBuiltInWidgets, newWidget, workbenchDeviceUsage, waveformTable, tableCsv, readSampleCsv,
  physicalWaveSeries, overlayData, pairMathSeries,
} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

const scope = { id: 'lab-42', kind: 'scope', vendor: 'SIGLENT', model: 'SDS1102X HD' };
const generator = { id: 'source-xyz', kind: 'generator', vendor: 'SIGLENT', model: 'SDG1062X Plus' };
const meter = { id: 'usb-7', kind: 'dmm', vendor: 'Acme', model: 'A1' };
const all = { deviceId: scope.id, field: 'waveform', channel: 'all' };

test('两路示波器的波形、FFT、数学和标量来源一致，旧 CH3 绑定失效且不会退回 CH1', () => {
  const names = ['CH1', 'CH2'];
  assert.deepEqual(sourceFields('waveform', scope)[0].channels, ['all', ...names]);
  for (const type of ['spectrum', 'analysis', 'indicator', 'number']) {
    assert.deepEqual(sourceFields(type, scope)[0].channels, names);
  }
  assert.deepEqual(waveformChannels(scope, all), names);
  const removed = { ...all, channel: 'CH3' };
  assert.equal(resolveField('waveform', scope, removed), undefined);
  assert.deepEqual(waveformChannels(scope, removed), []);
  const four = { ...scope, model: 'SDS1204X HD' };
  assert.equal(waveformChannels(four, all).length, 4);
  const [active] = workspaceDevices([four], () => ({ connected: true, scope: { scopeProfile: { channels: 2 } } }));
  assert.deepEqual(waveformChannels(active, all), names);
  assert.equal(resolveField('waveform', active, removed), undefined);
  assert.equal(four.channelCount, undefined);
  assert.equal(workspaceDevices([four], () => ({ connected: false }))[0], four);
  assert.equal(sourceFields('number', meter)[0].channels, undefined);
  assert.equal(sourceFields('number', { ...meter, kind: 'generic' }).length, 0);
});

test('非默认仪器 ID 的单通道、四通道电源按实际通道生成记录', () => {
  const supply = { id: 'bench-psu', kind: 'supply', model: 'GPD-4303S', vendor: 'GW Instek' };
  assert.deepEqual(sourceFields('indicator', { ...supply, model: 'GPP-1326' })[0].channels, ['CH1']);
  assert.equal(analysisSources([supply]).length, 12);
  const psu = { ...supply, vendor: 'Keithley', model: '2231A-30-3', channelCount: 1 };
  const [live] = workspaceDevices([psu], () => ({ connected: true, supply: true }));
  assert.equal(analysisSources([live]).length, 9);
  assert.equal(psu.channelCount, 1);
  const sample = { reading: { time: 50 }, settings: {}, scopes: {},
    physical: { [supply.id]: { channels: { CH4: { voltage: 2, current: 3 } } } } };
  const table = analysisTable('test', [supply], [sample], (label) => label, true);
  assert.deepEqual(table.rows, [[2, 3, 6]]);
  assert.ok(table.columns.every((column) => column.includes('CH4')));
});

test('每帧模拟采集只取唯一信号源，不会被历史演示 ID 劫持', () => {
  const id = simulatedGeneratorId([scope, generator, meter]);
  assert.equal(id, generator.id);
  assert.equal(simulatedGeneratorId([scope]), undefined);
  assert.equal(simulatedGeneratorId([generator, { ...generator, id: 'generator' }]), undefined);
  const settings = { generator: { CH1: defaultSetting }, [generator.id]: { CH1: { ...defaultSetting, output: false } } };
  const signal = scopeSignal(settings, id);
  const frame = scopeFrame(50, scopeForDevice(scope), signal);
  assert.equal(frame.length, 2);
  assert.ok(frame.every(({ peakToPeak }) => peakToPeak === 0));
  const sample = { reading: { time: 50 }, settings, scopes: {}, generatorId: id };
  assert.deepEqual(analysisTable('test', [scope], [sample], (label) => label).rows, [[0, 0]]);
});

test('旧数学列索引不因示波器减少两路而改绑其他设备', () => {
  const devices = [scope, meter, generator];
  assert.equal(analysisSources(devices)[2].deviceId, meter.id);
  assert.equal(legacyAnalysisSources(devices)[4].deviceId, meter.id);
  const curve = { id: 'curve', type: 'analysis', source: { deviceId: scope.id, field: 'peakToPeak', channel: 'CH1' } };
  const usage = (column) => workbenchDeviceUsage({ widgets: [curve,
    { type: 'math', math: { operation: 'mean', first: { widgetId: 'curve', channel: 'column:' + column } } },
  ] }, devices, []).used;
  assert.deepEqual([...usage(2)], [scope.id]);
  assert.deepEqual([...usage(4)], [scope.id, meter.id]);
});

test('旧布局迁移不强制选择演示仪器，已有明确绑定优先', () => {
  assert.ok(workbenchLayout({ deviceIds: [scope.id] }).every(({ source }) => !source));
  const wave = newWidget('trace', 'waveform', [], { ...all, channel: 'CH2' });
  const fft = newWidget('fft', 'spectrum', [wave]);
  const migrate = (widgets) => restoreBuiltInWidgets([{ widgets }], [])[0].widgets.find(({ id }) => id === 'fft').math.first;
  assert.deepEqual(migrate([wave, fft]), { widgetId: 'trace', channel: 'CH2' });
  assert.equal(migrate([fft]), undefined);
  assert.equal(migrate([wave, { ...wave, id: 'other' }, fft]), undefined);
  assert.deepEqual(migrate([{ ...fft, source: { ...all, channel: 'CH1' } }]), { device: { ...all, channel: 'CH1' } });
});

test('真实波形的负时间起点在记录、CSV 和数学叠加中保持一致', () => {
  const samples = Float64Array.of(2, 3, 1);
  const table = waveformTable('test', [{ name: 'CH1', samples }], 0.2, -0.001);
  const offsets = [-0.001, 0, 0.001];
  assert.deepEqual(table.offsetsSeconds, offsets);
  assert.deepEqual(waveformTable('demo', [{ name: 'CH1', samples }], 0.2).offsetsSeconds, offsets);
  assert.equal(waveformTable('unknown', [{ name: 'CH1', samples }], 0.2, 0).offsetsSeconds[0], 0);
  assert.deepEqual(readSampleCsv('test', tableCsv(table)).offsetsSeconds, offsets);
  const wave = physicalWaveSeries(samples, 0.001, 100, -0.001);
  assert.deepEqual(overlayData([wave], { operation: 'overlay' }).traces[0].samples.map(({ x }) => x), offsets);
  const unknown = physicalWaveSeries(samples, 0.001, 100);
  assert.equal(unknown.triggerOffset, undefined);
  assert.equal(pairMathSeries(wave, unknown, (a, b) => a - b), undefined);
});

test('实机模式只列出有采集数据的来源，模拟预览不充当实机采样', () => {
  assert.equal(supportsLiveSource('waveform', scope, true), true);
  assert.equal(supportsLiveSource('trend', scope, true), false);
  assert.equal(supportsLiveSource('trend', meter, true), true);
  assert.equal(supportsLiveSource('spectrum', generator, true), false);
  assert.equal(supportsLiveSource('spectrum', generator, false), true);
});
