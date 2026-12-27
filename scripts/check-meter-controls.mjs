import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const bundle = await build({
  stdin: { contents: "export * from './src/physicalMeterControls.ts'; export * from './src/meterStatisticsData.ts'; export { simulatedReadback } from './src/simulatedControls.ts';", resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { resolvePhysicalMeterControls, meterSettingsFor, readMeterControls, writeMeterControl,
  emptyMeterStatistics, addMeterReading, meterStatisticsSummary, simulatedReadback } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
);
const device = { kind: 'dmm', vendor: 'Keithley', model: 'DMM6500' };
const profile = resolvePhysicalMeterControls(device, 'KEITHLEY INSTRUMENTS,MODEL DMM6500,TEST,1.7');

test('DMM6500 仅直流电压允许输入阻抗设置。写入后显示仪器的实际返回值', async () => {
  for (const { mode } of profile.mode.options) {
    assert.equal(!!meterSettingsFor(profile, mode)?.inputImpedance, mode === '直流电压');
  }
  const writes = [];
  const replies = {
    ':SENS:FUNC?': 'VOLT:DC', ':VOLT:DC:RANG:AUTO?': '1', ':VOLT:DC:NPLC?': '1',
    ':SENS:VOLT:DC:AZERO?': '1', ':SENS:VOLT:DC:INP?': '"auto"\n',
  };
  const exchange = async (command, query) => {
    if (!query) { writes.push(command); return ''; }
    assert.ok(command in replies, command);
    return replies[command];
  };
  const set = (value) => writeMeterControl(profile, { field: 'inputImpedance', value }, exchange, '直流电压');
  assert.equal((await readMeterControls(profile, exchange)).inputImpedance, 'auto');
  replies[':SENS:VOLT:DC:INP?'] = 'MOHM10';
  assert.equal((await set('10M')).inputImpedance, '10M');
  assert.equal((await set('auto')).inputImpedance, '10M');
  replies[':SENS:VOLT:DC:INP?'] = 'UNKNOWN';
  assert.equal((await readMeterControls(profile, exchange)).inputImpedance, undefined);
  await assert.rejects(set('50'), /Unsupported/);
  replies[':SENS:FUNC?'] = 'VOLT:AC';
  await assert.rejects(set('auto'), /Unsupported/);
  assert.deepEqual(writes, [':SENS:VOLT:DC:INP MOHM10', ':SENS:VOLT:DC:INP AUTO']);
});

test('模拟设备的输入阻抗可从终端读回', () => {
  const read = (inputImpedance) => simulatedReadback(device, ':SENS:VOLT:DC:INP?', {}, {}, () => ({ mode: '直流电压', inputImpedance }));
  assert.equal(read(), 'AUTO');
  assert.equal(read('10M'), 'MOHM10');
});

test('实时统计按读数对象去重，排除无效读数，清空后从下条读数开始', () => {
  const first = {};
  const stats = addMeterReading(emptyMeterStatistics(), first, 3);
  assert.equal(addMeterReading(stats, first, 3), stats);
  let current = addMeterReading(stats, {}, 3);
  current = addMeterReading(current, {}, undefined);
  current = addMeterReading(current, {}, NaN);
  current = addMeterReading(current, {}, Infinity);
  const last = {};
  current = addMeterReading(current, last, 6);
  assert.equal(current.count, 3);
  const summary = meterStatisticsSummary(current);
  assert.deepEqual({ ...summary, rms: undefined }, { minimum: 3, maximum: 6, peak: 3, mean: 4, deviation: Math.SQRT2, rms: undefined });
  assert.ok(Math.abs(summary.rms - Math.sqrt(18)) < 1e-12);
  const reset = emptyMeterStatistics(last);
  assert.equal(meterStatisticsSummary(addMeterReading(reset, last, 6)), undefined);
  assert.equal(addMeterReading(reset, {}, 6).count, 1);
});
