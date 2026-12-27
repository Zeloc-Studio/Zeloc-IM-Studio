import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const result = await build({
  stdin: { resolveDir: process.cwd(), contents: [
    'defaultDevices', 'defaultWorkspace', 'workflow', 'workflowRunner', 'instrumentSettings', 'panel508', 'panelSequence', 'generatorArb',
  ].map(module => "export * from './src/" + module + "';").join('\n') },
  platform: 'node', format: 'esm', bundle: true, write: false, loader: { '.png': 'dataurl' },
});
const api = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));
const devices = api.defaultDevices;
const supply = devices.find(d => d.kind === 'supply');
const generator = devices.find(d => d.kind === 'generator');
const table = (values, start = 0) => ({ rows: values.map(v => [v]), timestamps: values.map((_, i) => i + start) });
const threshold = { low: 0, high: 1, level: 1, before: 2, after: 1, edge: 'rise' };
test('万用表触发跨越滚动窗口、不重复旧样本、不跨空值找边沿、捕获后冻结', () => {
  const capture = api.startCapture(1);
  api.advanceCapture(capture, table([0, 0, 1, 0, null, 1, 0]), threshold);
  assert.equal(capture.trigger, undefined);
  api.advanceCapture(capture, table([1, 0, 1, 2, 3, 4], 5), threshold);
  assert.deepEqual(capture.times, [5, 6, 7, 8]);
  assert.deepEqual(capture.values, [1, 0, 1, 2]);
  assert.equal(capture.trigger, 2);
  assert.ok(capture.done);
  for (const edge of ['immediate', 'fall', 'outside']) {
    const result = api.advanceCapture(api.startCapture(), table([1, 0, 2]), { ...threshold, level: 0.5, edge, before: 0, after: 0 });
    assert.deepEqual(result.values, [{ immediate: 1, fall: 0, outside: 2 }[edge]]);
  }
});

test('万用表限值包含边界，公式与读数分列，异常值不参加统计', () => {
  const result = api.meterCheck([1, 2, null, NaN, -1], -1, 1, 'x*2');
  assert.equal(result.count, 3);
  assert.equal(result.failed, 1);
  assert.deepEqual(result.rows[1], [2, 4, 0]);
  assert.throws(() => api.meterCheck([0], 0, 1, '1/x'));
});

test('电源能量积分使用采样间隔并排除缺测和长间隔', () => {
  const s = api.supplyStatistics({timestamps: [0, 1000, 9000, 9100, 9200, 9150],
    rows: [[1, 1, 1], [3, 2, 6], [2, 1, 2], [null, null, null], [1, 1, 1], [1, 1, 1]]});
  assert.equal(s.wh, 3.5 / 3600);
  assert.equal(s.ah, 1.5 / 3600);
  assert.equal(s.duration, 1000);
  assert.equal(s.gaps, 4);
  assert.equal(s.peakStep, 2);
  assert.equal(s.currentDelta, 1);
  assert.equal(s.excursion, 2);
  const response = api.supplyStatistics({ timestamps: [0, 10, 50, 1100],
    rows: [[5, 0, 0], [4.5, 1, 4.5], [4, 1, 4], [2, 1, 2]] });
  assert.equal(response.excursion, 1);
});

test('公式、调制与门控点列可按任意波格式导入，越界或无效公式被拒绝', () => {
  for (const shape of ['formula', 'am', 'fm', 'gate']) {
    const samples = api.synthesizeWave(shape, 512, 4, 0.5, 'sin(2*pi*x)');
    assert.equal(api.parseArbSamples(samples.join(',')).length, 512);
    assert.ok(samples.every(x => x >= -1 && x <= 1));
    if (shape === 'gate') assert.ok(samples.slice(256).every(v => v === 0));
  }
  for (const formula of ['2*x', '1/0', 'window.close()']) assert.throws(() => api.synthesizeWave('formula', 512, 4, 1, formula));
  assert.throws(() => api.synthesizeWave('gate', 512, 3, 0.1));
  assert.throws(() => api.synthesizeWave('am', 24, 16, 0.5));
});

test('波形运算使用原始点，预览保留窄脉冲，拒绝不同点数的参考帧', () => {
  const a = new Float64Array([0, -1, 1]);
  const b = new Float64Array([1, 0, 2]);
  const r = api.scopeMath(a, b, 'subtract');
  assert.equal(r.peak, 1);
  assert.equal(r.rms, 1);
  assert.equal(api.scopeMath(a, b, 'add').high, 3);
  assert.equal(api.scopeMath(a, b, 'multiply').high, 2);
  assert.equal(api.scopeMath(a, b.slice(1), 'add'), undefined);
  const pulse = new Float64Array(5000);
  pulse[1] = 1;
  assert.match(api.envelopePath(pulse, 1), /M0.00 4.00V80.00/);
});

test('越界、无效通道和空序列不能生成工作流', () => {
  const base = {channels: ['CH1'], delay: 1, values: [1], fixed: 0.1, target: 'V'};
  for (const patch of [{ channels: [] }, { channels: ['CH9'] }, { values: [] }, { values: [1, 31] },
    { target: 'A', values: [1, 4] }, { delay: 0 }, { target: 'Hz' }, { fixed: NaN }])
    assert.throws(() => api.panelSequence(supply, { ...base, ...patch }, 'invalid'));
  assert.deepEqual(api.sequenceValues('1, 2，3 '), [1, 2, 3]);
});

test('定时、电压序列、限流序列和扫频均由原有模拟执行器处理并关断两个通道', async () => {
  const channels = api.createDefaultChannels(devices);
  const shared = {
    getSetting: (device, ch) => api.channelSetting(channels, device.id, ch),
    changeSetting: (device, value) => { (channels[device.id] ??= {})[value.channel] = value; },
  };
  for (const [device, target, values, fixed] of [[supply, 'V', [1], 0.1], [supply, 'V', [1, 2], 0.1],
    [supply, 'A', [0.1, 0.2], 1], [generator, 'Hz', [100, 200, 300], 1]]) {
    const flow = api.panelSequence(device, { channels: ['CH1', 'CH2'], target, delay: 2, values, fixed }, 'test');
    assert.equal(api.workflowIssue(flow, devices), undefined);
    let result;
    await api.executeWorkflow(flow, devices, new AbortController().signal,
      snapshot => { result = snapshot; }, undefined, undefined, [], shared);
    assert.equal(result.status, 'completed', JSON.stringify(result.log));
    for (const ch of ['CH1', 'CH2']) assert.equal(channels[device.id][ch].output, false);
  }
});
