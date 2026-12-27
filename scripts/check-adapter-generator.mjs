import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// 只运行通用适配器和虚拟应答。测试不访问 VISA、USB 或信号源输出。
const json = file => JSON.parse(readFileSync(new URL('../src/' + file, import.meta.url), 'utf8'));
const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/adapterCore.ts', import.meta.url))],
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { parseAdapter, matchAdapter, readField, readChannel, fieldUnit, writeField } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const byModel = model => parseAdapter(json('adapters/generator.json').find(a => a.models.includes(model)));
const models = ['UTG1022X', 'UTG1042X'];

function instrument(ch, overrides = {}) {
  const state = {
    OUTP: '0', MODE: 'CONTinue', 'BASE:WAV': 'SINe', 'BASE:FREQ': '2e+3',
    'AMPL:UNIT': 'VPP', 'BASE:AMPL': '2e+0', 'BASE:OFFS': '0', 'BASE:PHAS': '20',
    LOAD: '5.000000e+01', 'BASE:DUTY': '50', 'RAMP:SYMM': '2.000000e+01', ...overrides,
  };
  const writes = [];
  const reads = [];
  async function send(command, query) {
    const prefix = ':CHAN' + ch + ':';
    assert.ok(command.startsWith(prefix), command);
    const [key, value] = command.slice(prefix.length).replace(/\?$/, '').split(' ');
    assert.ok(Object.hasOwn(state, key), key);
    assert.equal(command.endsWith('?'), query);
    if (query) {
      reads.push(command);
      return state[key];
    }
    writes.push(command);
    state[key] = value;
    return '';
  }
  return { send, state, writes, reads };
}

test('优利德只匹配选定型号或明确的系列应答，拒绝同系列错选、PA 功放款和其他品牌', () => {
  for (const model of models) {
    const a = byModel(model);
    const device = { kind: 'generator', vendor: '优利德', model };
    const match = idn => matchAdapter(a, device, idn);
    assert.equal(match('UNI-T Technologies, ' + model + ', SN1, 3.07.000'), 'exact');
    assert.equal(match('UNI-T Technologies, UTG1000X, SN2, 3.07.000'), 'series');
    for (const wrong of [models.find(n => n !== model), 'UTG1022X-PA', 'UTG1000A', 'UTG1000X Plus'])
      assert.equal(match('UNI-T Technologies,' + wrong + ',SN1,3.07.000'), undefined);
    assert.equal(match('SIGLENT,' + model + ',SN1,3.07.000'), undefined);
  }
});

test('UTG 两通道读取与内置查询一致，支持科学计数法、长短枚举及仪器当前幅值单位', async () => {
  const profiles = json('benchmesh.commands.json');
  for (const model of models) {
    const a = byModel(model);
    for (const ch of [1, 2]) {
      const { send, state, reads, writes } = instrument(ch);
      const read = key => readField(a, key, ch, send);
      assert.equal(await read('output'), 'OFF');
      assert.equal(await read('mode'), 'CONT');
      assert.equal(await read('waveform'), 'SIN');
      assert.equal(await read('frequency'), 2000);
      assert.equal(await read('load'), 50);
      for (const unit of ['VPP', 'VRMS', 'DBM']) {
        state['AMPL:UNIT'] = unit;
        assert.equal(await read('amplitudeUnit'), unit);
        assert.equal(await read('amplitude'), 2);
      }
      assert.equal(await read('offset'), 0);
      assert.equal(await read('phase'), 20);
      state['BASE:WAV'] = 'RAMP';
      assert.equal(await read('symmetry'), 20);
      state['BASE:WAV'] = 'SQUare';
      assert.equal(await read('duty'), 50);
      const catalog = profiles.find(p => p.vendor === 'UNI-T' && p.model === model);
      for (const [q] of catalog.commands)
        if (q.startsWith(':CHAN' + ch + ':') && q.endsWith('?')) assert.ok(reads.includes(q), q);
      assert.deepEqual(writes, []);
    }
  }
});

test('UTG 单项应答异常不丢弃其他读数，非当前波形参数不下发，设置模式未知时禁止写入', async () => {
  for (const model of models) {
    const a = byModel(model);
    const { send, writes, reads } = instrument(1, { MODE: 'UNKNOWN', 'AMPL:UNIT': 'VRMS' });
    const { data, errors } = await readChannel(a, 1, send);
    assert.equal(data.frequency, 2000);
    assert.equal(data.mode, undefined);
    assert.equal(errors.mode.code, 'invalid');
    assert.equal(fieldUnit(a.fields.find(f => f.key === 'amplitude'), data), 'VRMS');
    assert.ok(!reads.includes(':CHAN1:BASE:DUTY?') && !reads.includes(':CHAN1:RAMP:SYMM?'));
    assert.equal(reads.filter(cmd => cmd === ':CHAN1:BASE:WAV?').length, 1);
    await assert.rejects(writeField(a, 'frequency', 1, 1000, send));
    assert.deepEqual(writes, []);
  }
});

test('UTG 校验输出、通道、模式、单位、负载和偏置，拒绝条件不满足的设置', async () => {
  for (const model of models) {
    const a = byModel(model);
    const { send, state, writes } = instrument(2);
    const write = (key, value, ch = 2) => writeField(a, key, ch, value, send);
    await assert.rejects(write('phase', 1, 3));
    await assert.rejects(write('phase', 361));
    await assert.rejects(write('load', 10001));
    await assert.rejects(write('mode', 'MOD'));
    await assert.rejects(write('output', 'ON;*RST'));
    state.OUTP = '1';
    await assert.rejects(write('frequency', 2000));
    state.OUTP = '0';
    state.MODE = 'SWEep';
    await assert.rejects(write('waveform', 'SIN'));
    state.MODE = 'CONTinue';
    state['AMPL:UNIT'] = 'VRMS';
    await assert.rejects(write('amplitude', 1));
    state['AMPL:UNIT'] = 'DBM';
    await assert.rejects(write('offset', 0.1));
    state['AMPL:UNIT'] = 'VPP';
    state.LOAD = '1';
    await assert.rejects(write('amplitude', 1));
    state.LOAD = '50';
    state['BASE:OFFS'] = '-4.7';
    await assert.rejects(write('amplitude', 2));
    state['BASE:OFFS'] = '0';
    await assert.rejects(write('offset', 4.5));
    assert.deepEqual(writes, []);
    assert.equal(await write('amplitude', 1), 1);
    assert.equal(await write('offset', 0.1), 0.1);
    assert.equal(await write('phase', 30), 30);
    assert.equal(await write('load', 10000), 10000);
    assert.equal(await write('waveform', 'RAMP'), 'RAMP');
    assert.equal(await write('symmetry', 25), 25);
    assert.equal(await write('output', 'ON'), 'ON');
    assert.equal(await write('output', 'OFF'), 'OFF');
    assert.equal(writes.length, 8);
    assert.ok(writes.every(command => command.startsWith(':CHAN2:')));
  }
});

test('UTG 按当前波形和型号限制频率并校验写后回读', async () => {
  for (const model of models) {
    const a = byModel(model);
    const { send, writes, state, reads } = instrument(1);
    const write = value => writeField(a, 'frequency', 1, value, send);
    const low = model === 'UTG1022X';
    for (const [wave, max] of [['SIN', 20e6], ['SQU', low ? 10e6 : 20e6],
      ['PULSE', low ? 10e6 : 20e6], ['RAMP', low ? 400e3 : 1e6]]) {
      state['BASE:WAV'] = wave;
      const count = writes.length;
      await assert.rejects(write(max + 1));
      assert.equal(writes.length, count);
      assert.equal(await write(max), max);
      assert.equal(reads.at(-1), ':CHAN1:BASE:FREQ?');
    }
    for (const wave of ['DC', 'ARB', 'NOISe']) {
      state['BASE:WAV'] = wave;
      await assert.rejects(write(100));
    }
    assert.equal(writes.length, 4);
    state['BASE:WAV'] = 'SINe';
    await assert.rejects(writeField(a, 'frequency', 1, 1000, (command, query) =>
      query ? send(command, query) : Promise.resolve('')), { code: 'verify' });
  }
});

test('UTG 使用本次回读预览，不混淆 Vpp、有效值、分贝、电压与毫伏', async () => {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('../src/AdapterWaveform.tsx', import.meta.url))],
    bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic',
  });
  const module = {};
  Function('module', bundle.outputFiles[0].text)(module);
  const { adapterPreview } = module.exports;
  for (const model of models) {
    const a = byModel(model);
    const { data } = await readChannel(a, 2, instrument(2, { 'BASE:PHAS': '0' }).send);
    const preview = changes => adapterPreview(a, { ...data, ...changes });
    const sine = preview({});
    assert.equal(sine.scale, 0.1);
    assert.equal(Math.max(...sine.traces[0].samples), 1);
    assert.equal(Math.min(...sine.traces[0].samples), -1);
    const dc = adapterPreview(a, { mode: 'CONT', output: 'OFF', waveform: 'DC', offset: 3.3 });
    assert.ok(dc.traces[0].samples.every(v => v === 3.3));
    assert.equal(preview({ waveform: 'SQU', duty: 25 }).traces[0].samples[100], -1);
    assert.equal(preview({ waveform: 'RAMP', symmetry: 50 }).traces[0].samples[170], 1);
    for (const changes of [{ waveform: 'PULS' }, { waveform: 'SQU' }, { waveform: 'RAMP', symmetry: 110 },
      { mode: 'MOD' }, { waveform: 'ARB' }, { output: undefined }, { phase: undefined }, { frequency: 0 },
      { amplitude: NaN }, { amplitudeUnit: 'DBM' }, { amplitudeUnit: 'VRMS' }])
      assert.equal(preview(changes), undefined);
    const millivolts = structuredClone(a);
    millivolts.fields.find(f => f.key === 'offset').unit = 'mV';
    assert.equal(adapterPreview(millivolts, data), undefined);
  }
});
