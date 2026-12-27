import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: ['generatorPanel', 'generatorControl', 'generatorProfiles', 'physicalSignals']
    .map(file => "export * from './src/" + file + ".ts';").join('\n') },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { controlGenerator, generatorPatch, generatorPreview, generatorLimits, generatorReadback,
  validateGenerator, generatorCapabilities, identifyGenerator } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

const model = 'SDG1062X Plus';
function fixture(channel = 1) {
  const prefix = 'C' + channel + ':';
  const params = { WVTP: 'SINE', FRQ: '1000', AMP: '3.3', OFST: '1.65', PHSE: '0', SYM: '75', DUTY: '35',
    WIDTH: '50us', RISE: '10ns', FALL: '10ns', STDEV: '0.1V', MEAN: '0', BANDSTATE: 'OFF', BANDWIDTH: '20MHz' };
  const calls = [];
  const fixture = { params, calls, output: false, load: 'HZ', polarity: 'NOR', arb: { index: 1, name: 'Sinc' },
    basic: () => prefix + 'BSWV ' + (params.WVTP === 'DC' ? 'WVTP,DC,OFST,' + params.OFST :
      Object.entries(params).flat().join(',')),
    status: () => prefix + 'OUTP ' + (fixture.output ? 'ON' : 'OFF') + ',LOAD,' + fixture.load + ',PLRT,' + fixture.polarity,
    read: () => ({ ...generatorReadback(channel, fixture.basic(), fixture.status()),
      ...(params.WVTP === 'ARB' && { arb: { ...fixture.arb } }) }),
    send: async (cmd, query) => {
      calls.push(cmd);
      assert.equal(cmd.startsWith(prefix), true);
      assert.equal(query, cmd.endsWith('?'));
      if (cmd === prefix + 'BSWV?') return fixture.basic();
      if (cmd === prefix + 'OUTP?') return fixture.status();
      if (cmd === prefix + 'ARWV?') return prefix + 'ARWV INDEX,' + fixture.arb.index + ',NAME,' + fixture.arb.name;
      if (cmd.includes('OUTP LOAD,')) fixture.load = cmd.split(',')[1];
      else if (cmd.includes('OUTP PLRT,')) fixture.polarity = cmd.split(',')[1];
      else if (cmd.includes('OUTP ')) fixture.output = cmd.endsWith(' ON');
      else {
        const [key, value] = cmd.slice((prefix + 'BSWV ').length).split(',');
        assert.ok(Object.hasOwn(params, key));
        params[key] = value;
      }
      return '';
    },
    writes: () => calls.filter(cmd => !cmd.endsWith('?')),
  };
  return fixture;
}

test('频率微调只发送单通道 FRQ，先核对再回读，不改幅相或输出', async () => {
  const f = fixture();
  const original = f.read();
  const actual = await controlGenerator(model, 1, original, { ...generatorPatch(original), frequency: 1001 }, f.send);
  assert.equal(actual.frequency, 1001);
  assert.deepEqual(f.calls, ['C1:BSWV?', 'C1:OUTP?', 'C1:BSWV FRQ,1001', 'C1:BSWV?', 'C1:OUTP?']);
  assert.deepEqual(await controlGenerator(model, 1, actual, generatorPatch(original), f.send), original);
});

test('CH2 直流、三角波、方波及应用顺序，开关与参数分离', async () => {
  const f = fixture(2);
  const apply = action => controlGenerator('SDG2042X', 2, f.read(), action, f.send);
  await apply({ wave: 'DC', offset: -1 });
  assert.deepEqual(f.writes(), ['C2:BSWV WVTP,DC', 'C2:BSWV OFST,-1']);
  const ramp = await apply({ wave: 'RAMP', frequency: 500, amplitude: 2, offset: -2, phase: 90 });
  assert.equal(ramp.symmetry, 50);
  const preview = generatorPreview(ramp).traces[0].samples;
  assert.equal(Math.min(...preview), -3);
  assert.equal(Math.max(...preview), -1);
  const square = await apply({ wave: 'SQUARE', frequency: 2000, amplitude: 3, offset: 0, phase: 180 });
  assert.equal(square.duty, 50);
  assert.equal(f.calls.some(cmd => cmd.includes('OUTP ')), false);
  assert.equal((await apply(true)).output, true);
  assert.equal((await apply(false)).output, false);
  assert.deepEqual(f.writes().slice(-2), ['C2:OUTP ON', 'C2:OUTP OFF']);
});

test('实机状态过期、通道错误和输出未改变都不能显示为成功', async () => {
  const f = fixture();
  const expected = f.read();
  f.load = '50';
  await assert.rejects(controlGenerator(model, 1, expected, true, f.send), err => err.message === 'GENERATOR_STALE' && err.actual.load === 50);
  await assert.rejects(controlGenerator(model, 2, expected, false, async () => f.basic()), /channel/);
  assert.deepEqual(f.writes(), []);
  await assert.rejects(controlGenerator(model, 1, f.read(), true, (cmd, query) => query ? f.send(cmd, query) : Promise.resolve('')),
    err => err.message === 'GENERATOR_VERIFY' && err.actual.output === false);
});

test('不同型号、波形、频段及负载独立校验，不向未知设备发送控制命令', async () => {
  const f = fixture();
  const state = f.read();
  const patch = generatorPatch(state);
  assert.equal(generatorLimits('SDG1022X Plus', state).maxFrequency.SINE, 25e6);
  assert.equal(generatorLimits(model, state).maxFrequency.SINE, 60e6);
  assert.equal(generatorLimits('SDG6052X-E', state).maxFrequency.SINE, 40e6);
  assert.equal(generatorLimits(model, { ...state, load: 50 }, 30e6).maxAmplitude, 5);
  assert.equal(generatorLimits(model, { ...state, maxOutputAmplitude: 4 }).maxAmplitude, 4);
  assert.equal(generatorCapabilities('SDG1024X Plus'), undefined);
  assert.equal(identifyGenerator('SDG1022X Plus', 'Siglent Technologies,SDG1062X Plus').mismatch, true);
  await assert.rejects(controlGenerator('Unknown', 1, state, true, f.send), /UNSUPPORTED/);
  assert.equal(f.calls.length, 0);
  for (const update of [{ wave: 'SQUARE', frequency: 21e6 }, { wave: 'RAMP', frequency: 3e6 }, { amplitude: 0 },
    { amplitude: 11, frequency: 22e6 }, { offset: -9 }, { phase: 361 }, { frequency: NaN }, { wave: 'DC', offset: Infinity }]) {
    assert.ok(validateGenerator(model, state, { ...patch, ...update }));
    await assert.rejects(controlGenerator(model, 1, state, { ...patch, ...update }, f.send));
  }
  assert.deepEqual(f.writes(), []);
});

test('不支持的输出可单独关闭，写入中断不会继续或重试', async () => {
  const f = fixture();
  f.params.WVTP = 'NOISE';
  f.output = true;
  f.load = 'UNKNOWN';
  assert.equal((await controlGenerator(model, 1, f.read(), false, f.send)).output, false);
  await assert.rejects(controlGenerator(model, 1, f.read(), true, f.send), /UNSUPPORTED/);
  assert.deepEqual(f.writes(), ['C1:OUTP OFF']);
  const g = fixture();
  let writes = 0;
  await assert.rejects(controlGenerator(model, 1, g.read(), { ...generatorPatch(g.read()), amplitude: 1, offset: 0 },
    async (cmd, query) => { if (!query) { writes++; throw Error('SESSION_LOST'); } return g.send(cmd, query); }), /SESSION_LOST/);
  assert.equal(writes, 1);
});

test('CH2 负载与极性独立写入并逐条校验，切负载时不补写幅值', async () => {
  const f = fixture(2);
  const apply = (action, send = f.send) => controlGenerator(model, 2, f.read(), action, send);
  const next = { kind: 'output', load: 50, polarity: 'INVT' };
  for (const load of [49, 100001, 50.01, Infinity, NaN, 'ON', 'HZ;C2:OUTP ON']) {
    await assert.rejects(apply({ ...next, load }), /GENERATOR_LOAD/);
  }
  await assert.rejects(apply({ ...next, polarity: 'bad' }), /GENERATOR_UNSUPPORTED/);
  f.output = true;
  await assert.rejects(apply(next), /GENERATOR_OUTPUT_ACTIVE/);
  assert.deepEqual(f.writes(), []);
  f.output = false;
  await assert.rejects(apply(next, (cmd, query) => query ? f.send(cmd, query) : Promise.resolve('')), /GENERATOR_VERIFY/);
  const actual = await apply(next);
  assert.equal(actual.load, 50);
  assert.equal(actual.polarity, 'INVT');
  const custom = { kind: 'output', load: 600 };
  assert.equal(generatorLimits(model, f.read()).customLoad, false);
  await assert.rejects(apply(custom), /GENERATOR_LOAD/);
  const other = fixture(2);
  assert.equal(generatorLimits('SDG2042X', other.read()).customLoad, true);
  await controlGenerator('SDG2042X', 2, other.read(), custom, other.send);
  assert.deepEqual(other.writes(), ['C2:OUTP LOAD,600']);
  await apply({ kind: 'output', load: 'HZ', polarity: 'NOR' });
  assert.deepEqual(f.writes(), ['C2:OUTP LOAD,50', 'C2:OUTP PLRT,INVT', 'C2:OUTP LOAD,HZ', 'C2:OUTP PLRT,NOR']);
});

test('非对称斜坡与方波在调整频率时保留先前占比，拒绝越界和过期状态', async () => {
  const f = fixture();
  const apply = action => controlGenerator(model, 1, f.read(), action, f.send);
  const patch = generatorPatch(f.read());
  await assert.rejects(apply({ ...patch, wave: 'RAMP', symmetry: -1 }), /GENERATOR_SYMMETRY/);
  await assert.rejects(apply({ ...patch, wave: 'SQUARE', duty: 100 }), /GENERATOR_DUTY/);
  assert.deepEqual(f.writes(), []);
  for (const symmetry of [0, 100, 73.5]) {
    const state = await apply({ ...patch, wave: 'RAMP', symmetry });
    assert.equal(state.symmetry, symmetry);
    assert.equal((await apply({ ...generatorPatch(state), frequency: 2000 })).symmetry, symmetry);
  }
  const square = await apply({ ...patch, wave: 'SQUARE', duty: 27.5 });
  assert.equal(square.duty, 27.5);
  const stale = f.read();
  f.params.DUTY = '35';
  await assert.rejects(controlGenerator(model, 1, stale, true, f.send), /GENERATOR_STALE/);
  assert.equal(f.output, false);
});

test('脉冲使用秒、独立上升与下降时间，不发送相位，频率变化时重新约束宽度', async () => {
  const f = fixture();
  const apply = action => controlGenerator('SDG2042X', 1, f.read(), action, f.send);
  const patch = { wave: 'PULSE', frequency: 1000, amplitude: 2, offset: 0, width: 0.00025, rise: 1e-6, fall: 2e-6 };
  for (const width of [0, 1e-9, .001, 1, NaN]) await assert.rejects(apply({ ...patch, width }), /GENERATOR_WIDTH/);
  for (const rise of [0, 1e-9, .001, NaN]) await assert.rejects(apply({ ...patch, rise }), /GENERATOR_EDGE/);
  assert.deepEqual(f.writes(), []);
  const pulse = await apply(patch);
  assert.deepEqual(generatorPatch(pulse), patch);
  await apply({ ...patch, frequency: 2000 });
  assert.deepEqual(f.writes().slice(-2), ['C1:BSWV FRQ,2000', 'C1:BSWV WIDTH,0.00025']);
  assert.equal(f.writes().some(cmd => cmd.includes('PHSE')), false);
  const original = f.read();
  f.params.FALL = '8us';
  await assert.rejects(controlGenerator(model, 1, original, true, f.send), /GENERATOR_STALE/);
  const parsed = generatorReadback(1, 'C1:BSWV WVTP,PULSE,WIDTH,1ms,RISE,20ns,FALL,100us', f.status());
  assert.equal(parsed.rise, 20e-9);
  assert.ok(Math.abs(parsed.fall - 1e-4) < 1e-12);
});

test('噪声使用均值和标准差，受负载、带宽开关及频段约束', async () => {
  const f = fixture();
  const apply = action => controlGenerator(model, 1, f.read(), action, f.send);
  const noise = { wave: 'NOISE', offset: -1, stdev: 0.2, bandEnabled: true, bandwidth: 25e6 };
  await assert.rejects(apply({ ...noise, stdev: 0 }), /GENERATOR_STDEV/);
  await assert.rejects(apply({ ...noise, offset: 9.9 }), /GENERATOR_OFFSET/);
  await assert.rejects(apply({ ...noise, bandwidth: 61e6 }), /GENERATOR_BANDWIDTH/);
  assert.deepEqual(f.writes(), []);
  const result = await apply(noise);
  assert.deepEqual(generatorPatch(result), noise);
  assert.deepEqual(f.writes(), ['C1:BSWV WVTP,NOISE', 'C1:BSWV MEAN,-1', 'C1:BSWV STDEV,0.2',
    'C1:BSWV BANDSTATE,ON', 'C1:BSWV BANDWIDTH,25000000']);
  await apply({ ...noise, bandEnabled: false });
  assert.equal(f.writes().at(-1), 'C1:BSWV BANDSTATE,OFF');
  const parsed = generatorReadback(1, 'C1:BSWV WVTP,NOISE,MEAN,-20mV,STDEV,200mVrms,OFST,5V,BANDSTATE,ON,BANDWIDTH,30MHz', f.status());
  assert.equal(parsed.stdev, 0.2);
  assert.equal(parsed.offset, -0.02);
  assert.equal(parsed.bandwidth, 30e6);
});

test('任意波进出需要输出关闭，缺失相位时不推送相位，缺失频率时禁用开启', async () => {
  const f = fixture();
  const apply = action => controlGenerator(model, 1, f.read(), action, f.send);
  const sine = generatorPatch(f.read());
  const arb = { ...sine, wave: 'ARB', phase: undefined };
  f.output = true;
  await assert.rejects(apply(arb), /GENERATOR_OUTPUT_ACTIVE/);
  f.output = false;
  await assert.rejects(apply({ ...arb, frequency: 21e6 }), /GENERATOR_FREQUENCY/);
  assert.deepEqual(f.writes(), []);
  await apply(arb);
  assert.deepEqual(f.writes(), ['C1:BSWV WVTP,ARB']);
  f.params.PHSE = '';
  const stale = f.read();
  f.arb.index++;
  await assert.rejects(controlGenerator(model, 1, stale, true, f.send), /GENERATOR_STALE/);
  f.arb.index--;
  f.arb.name = 'Sinc2';
  await assert.rejects(controlGenerator(model, 1, stale, true, f.send), /GENERATOR_STALE/);
  f.arb.name = 'EMPTY';
  await assert.rejects(apply(true), /GENERATOR_UNSUPPORTED/);
  f.arb.name = 'Sinc';
  await apply(true);
  await assert.rejects(apply(sine), /GENERATOR_OUTPUT_ACTIVE/);
  await apply(false);
  f.params.FRQ = '';
  await assert.rejects(apply(true), /GENERATOR_UNSUPPORTED/);
  await apply(sine);
  assert.equal(f.read().wave, 'SINE');
});
