import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * from './src/meterSupplyService';
    export { resolveDriver, builtinAdapter } from './src/adapterRegistry';
  ` },
  bundle: true, platform: 'node', format: 'cjs', write: false,
});
const module = {};
Function('module', 'require', outputFiles[0].text)(module, createRequire(import.meta.url));
const { bindMeterSupply, makeMeterSettingsService, sampleMeterSupply, nextSampleDelay, resolveDriver, builtinAdapter } = module.exports;
const dmm = { kind: 'dmm', vendor: 'Keithley', model: 'DMM6500' };
const supply = { kind: 'supply', vendor: 'Keithley', model: '2231A-30-3' };
const bind = (d, identity) => bindMeterSupply(d, resolveDriver(d), identity);
const meterId = 'KEITHLEY INSTRUMENTS,MODEL DMM6500,S,F';
const supplyId = 'KEITHLEY,MODEL 2231A-30-3,S,F';
const denied = () => assert.fail('不应访问该通信入口');
const noIo = { readInstrument: denied, exchange: denied, active: () => true };

test('身份不符不启用采集或设置，IVI-DMM 仅走类驱动，原生电源只读', async () => {
  assert.deepEqual(bind(dmm, supplyId), {});
  assert.deepEqual(bind(supply, meterId), {});
  assert.deepEqual(bind({ ...dmm, vendor: 'Other' }, meterId), {});
  assert.deepEqual(bind({ ...dmm, iviLogicalName: 'DmmDriver' }, meterId), { polling: { kind: 'native' } });
  assert.deepEqual(bind({ ...supply, iviLogicalName: 'Supply', iviClass: 'IviDCPwr' }, supplyId), {});
  const psu = bind(supply, supplyId);
  assert.deepEqual(psu, { polling: { kind: 'supply' } });
  const frame = { channels: { CH1: { voltage: 2, current: 0.1 }, CH2: { voltage: 4, current: 1 } }, output: false };
  const result = await sampleMeterSupply(psu.polling, false, { ...noIo, readInstrument: async range => {
    assert.equal(range, false);
    return frame;
  } });
  assert.deepEqual(result, frame);
  assert.equal(nextSampleDelay(psu.polling, true, 900), 1000);
  await assert.rejects(sampleMeterSupply(psu.polling, false, { ...noIo, readInstrument: async () => ({ function: 'DCV' }) }), /Unexpected/);
});

test('DMM6500 采集与设置分别走已有测量、面板事务，旧档位不写，单项写后回读', async () => {
  const { profile, polling } = bind(dmm, meterId);
  const sample = { function: 'VOLT:DC', unit: 'V', value: 0.123, quality: 'ok', range: 1 };
  const actual = await sampleMeterSupply(polling, true, { ...noIo, readInstrument: async range => {
    assert.equal(range, true);
    return sample;
  } });
  assert.deepEqual(actual, sample);
  assert.equal(nextSampleDelay(polling, false, 10), 90);
  assert.equal(nextSampleDelay(polling, true, 10), 240);
  let count = 0, nplc = 1;
  const writes = [];
  const settings = makeMeterSettingsService(profile, async run => {
    count++;
    return run(async (cmd, query) => {
      if (query) return ({ ':SENS:FUNC?': '"VOLT:DC"', ':VOLT:DC:RANG:AUTO?': '1',
        ':VOLT:DC:NPLC?': String(nplc), ':SENS:VOLT:DC:INP?': 'MOHM10' })[cmd] ?? '0';
      writes.push(cmd);
      nplc = 5;
      return '';
    });
  });
  const start = await settings.read();
  assert.equal(start.nplc, 1);
  assert.equal(start.inputImpedance, '10M');
  const change = { field: 'nplc', value: 5 };
  await assert.rejects(settings.write(change, '电阻'), /Unsupported/);
  assert.equal(writes.length, 0);
  assert.equal((await settings.write(change, start.mode)).nplc, 5);
  assert.deepEqual(writes, [':VOLT:DC:NPLC 5']);
  assert.equal(count, 3);
  for (const code of ['SESSION_LOST', 'INSTRUMENT_BUSY']) {
    let attempts = 0;
    const lost = makeMeterSettingsService(profile, async () => { attempts++; throw Error(code); });
    await assert.rejects(lost.write(change, start.mode), new RegExp(code));
    assert.equal(attempts, 1);
  }
});

test('旧档案仅设置时不触发测量，配置采样后保留量程、长超时和过载解析', async () => {
  const device = { kind: 'dmm', vendor: 'Lab', model: 'Test', meterControls: {
    identity: { manufacturer: 'Lab', model: 'Test' },
    mode: { query: 'FUNC?', options: [{ mode: '直流电压', response: 'DCV', write: 'FUNC DCV' }] },
    settings: { mode: '直流电压', range: { rangeQuery: 'RANGE?', autoQuery: 'AUTO?', autoWrite: 'AUTO 1',
      manualWrite: 'RANGE {value}', values: [1, 10] } },
  } };
  const id = 'Lab,Test,123,F';
  const controls = bind(device, id);
  assert.ok(controls.profile);
  assert.equal(controls.polling, undefined);
  device.meterControls.mode.options[0].sampling = { query: 'MEAS?', overloadTokens: ['OL'] };
  const { polling } = bind(device, id);
  assert.equal(polling.kind, 'configured');
  const calls = [];
  let reply = '0.25';
  const io = { ...noIo, exchange: async (cmd, query, measurement) => {
    calls.push([cmd, query, measurement]);
    return ({ 'FUNC?': 'DCV', 'MEAS?': reply, 'RANGE?': '10' })[cmd];
  } };
  assert.equal((await sampleMeterSupply(polling, true, io)).range, 10);
  assert.deepEqual(calls, [['FUNC?', true, undefined], ['MEAS?', true, true], ['RANGE?', true, undefined]]);
  reply = 'OL';
  assert.equal((await sampleMeterSupply(polling, false, io)).quality, 'overload');
});

test('映射电源串行采集多通道，取消丢弃整帧，测量失败不会继续发指令', async () => {
  const d = { kind: 'supply', vendor: 'RIGOL', model: 'DP832' };
  assert.deepEqual(bind(d, 'RIGOL TECHNOLOGIES,DP832,S,F'), {});
  const route = { kind: 'mapped', adapter: builtinAdapter(d) };
  const calls = [];
  const exchange = async (cmd, query) => {
    assert.ok(query);
    calls.push(cmd);
    return cmd.startsWith(':OUTP?') ? 'OFF' : cmd.startsWith(':MEAS?') ? cmd.at(-1) : '0.1';
  };
  const result = await sampleMeterSupply(route, false, { ...noIo, exchange });
  assert.deepEqual(Object.values(result.channels).map(r => r.voltage), [1, 2, 3]);
  assert.equal(calls.length, 15);
  calls.length = 0;
  const cancelled = await sampleMeterSupply(route, false, { ...noIo, exchange, active: () => !calls.length });
  assert.equal(cancelled, undefined);
  assert.ok(!calls.some(cmd => cmd.includes('CH2')));
  assert.equal(await sampleMeterSupply(route, false, { ...noIo, active: () => false }), undefined);
  let count = 0;
  await assert.rejects(sampleMeterSupply(route, false, { ...noIo, exchange: async () => { count++; throw Error('TIMEOUT'); } }), /TIMEOUT/);
  assert.equal(count, 1);
});

test('映射万用表只在用户启动后采集，切换档位不再读取旧量程', async () => {
  const d = { kind: 'dmm', vendor: 'Keysight', model: '34461A' };
  assert.deepEqual(bind(d, 'Keysight Technologies,34461A,S,F'), {});
  const route = { kind: 'mapped', adapter: builtinAdapter(d) };
  assert.equal(nextSampleDelay(route, false, 0), 250);
  const calls = [];
  let mode = 'RES';
  const io = { ...noIo, exchange: async (cmd, query) => {
    calls.push(cmd);
    assert.ok(query);
    return cmd === 'FUNC?' ? mode : cmd === 'READ?' ? '1.23' : '10';
  } };
  const resistance = await sampleMeterSupply(route, true, io);
  assert.equal(resistance.range, 10);
  assert.equal(resistance.unit, 'Ω');
  assert.deepEqual(calls, ['FUNC?', 'READ?', 'RES:RANG?']);
  calls.length = 0;
  mode = 'VOLT:DC';
  assert.equal((await sampleMeterSupply(route, false, io)).unit, 'V');
  assert.deepEqual(calls, ['FUNC?', 'READ?']);
});
