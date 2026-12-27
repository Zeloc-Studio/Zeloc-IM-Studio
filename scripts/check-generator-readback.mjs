import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['src/physicalSignals.ts'], bundle: true, write: false, platform: 'node', format: 'esm',
});
const { generatorReadback } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
);

test('SDG1062X Plus 实机双通道应答区分正弦峰峰值、直流偏置、最大幅值和开机状态', () => {
  const sine = generatorReadback(1,
    'C1:BSWV WVTP,SINE,FRQ,1000HZ,PERI,0.001S,AMP,3.3V,AMPVRMS,1.16655Vrms,AMPDBM,0dBm,MAX_OUTPUT_AMP,20V,OFST,1.65V,HLEV,3.3V,LLEV,0V,PHSE,0,DLY,0S',
    'C1:OUTP OFF,LOAD,HZ,POWERON_STATE,OFF,PLRT,NOR');
  assert.deepEqual(sine, {
    maxOutputAmplitude: 20, wave: 'SINE', frequency: 1000, period: 0.001, amplitude: 3.3, offset: 1.65, phase: 0,
    high: 3.3, low: 0, output: false, load: 'HZ', polarity: 'NOR', duty: undefined, symmetry: undefined, width: undefined,
  });
  const dc = generatorReadback(2, 'C2:BSWV WVTP,DC,MAX_OUTPUT_AMP,20V,OFST,3.3V',
    'C2:OUTP OFF,LOAD,HZ,POWERON_STATE,OFF,PLRT,NOR');
  assert.equal(dc.wave, 'DC');
  assert.equal(dc.offset, 3.3);
  assert.equal(dc.frequency, undefined);
  assert.equal(dc.amplitude, undefined);
  assert.equal(dc.output, false);
  assert.equal(dc.load, 'HZ');
});

test('SDG 方波、斜坡与脉冲的单位、字段顺序和极性互不混淆', () => {
  const square = generatorReadback(2,
    'c2:bswv WVTP, Square, AMP, 850mVpp, OFST,-1.2e2mV, DUTY, 32.5%, PHSE, -90 DEG, FRQ,1.5MHz\r\n',
    'C2:OUTP on ,PLRT,INVT,POWERON_STATE,OFF,LOAD, 50 Ohm\n');
  assert.equal(square.wave, 'SQUARE');
  assert.equal(square.output, true);
  assert.equal(square.load, 50);
  assert.equal(square.polarity, 'INVT');
  assert.equal(square.amplitude, 0.85);
  assert.equal(square.offset, -0.12);
  assert.equal(square.phase, -90);
  assert.equal(square.duty, 32.5);
  assert.equal(square.frequency, 1.5e6);
  const ramp = generatorReadback(1, 'C1:BSWV FRQ,2mHz,SYM,80,WVTP,RAMP', 'C1:OUTP OFF,LOAD,1000');
  assert.equal(ramp.frequency, 0.002);
  assert.equal(ramp.symmetry, 80);
  assert.equal(ramp.load, 1000);
  const pulse = generatorReadback(1, 'C1:BSWV WVTP,PULSE,PERI,.5ms,WIDTH,25us', 'C1:OUTP OFF');
  assert.equal(pulse.period, 0.0005);
  assert.ok(Math.abs(pulse.width - 25e-6) < 1e-16);
});

test('SDG 缺失与非法字段留空，不用有效值或功率替代幅值', () => {
  const frame = generatorReadback(1,
    'C1:BSWV WVTP,NOISE,AMPVRMS,2Vrms,AMPDBM,5dBm,AMP,2Vrms,FRQ,1e999HZ,OFST,0x20,DUTY,125,WIDTH,-1S,PHSE,1rad',
    'C1:OUTP OFF,POWERON_STATE,ON,LOAD,1.2V,PLRT,UNKNOWN');
  assert.equal(frame.output, false);
  for (const key of ['amplitude', 'frequency', 'offset', 'duty', 'width', 'phase', 'load', 'polarity']) {
    assert.equal(frame[key], undefined, key);
  }
});

test('SDG 两条回复必须来自所选通道，头部和输出状态必须有效', () => {
  const basic = 'C2:BSWV WVTP,DC,OFST,0V';
  assert.throws(() => generatorReadback(1, basic, 'C1:OUTP ON'));
  assert.throws(() => generatorReadback(2, basic, 'C1:OUTP ON'));
  assert.throws(() => generatorReadback(2, basic, 'C2:OUTP UNKNOWN,LOAD,HZ'));
  assert.throws(() => generatorReadback(2, 'C2:BSWV AMP,2V', 'C2:OUTP OFF'));
  assert.throws(() => generatorReadback(2, basic + '\nC1:BSWV WVTP,DC', 'C2:OUTP OFF'));
});
