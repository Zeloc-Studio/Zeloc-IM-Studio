import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: "export * from './src/generatorPanel.ts';export * from './src/generatorLibrary.ts';" },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { applyArb, designWave, queryGenerator, generatorPreview } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

const custom = { name: 'Test01', samples: designWave('harmonics', 512, 3, .25) };
async function fixture() {
  const f = { writes: [], output: 'OFF', stored: 'EMPTY', selected: 'Sine', wave: 'SINE', opc: '1' };
  f.send = async (cmd, query) => {
    if (!query) {
      f.writes.push(cmd);
      if (cmd === 'C2:BSWV WVTP,ARB') f.wave = 'ARB';
      else if (cmd === 'C2:ARWV INDEX,2') f.selected = 'INDEX,2,NAME,StairUp';
      else if (cmd.startsWith('C2:ARWV NAME,')) f.selected = 'NAME,' + cmd.slice(13);
      else assert.fail(cmd);
      return '';
    }
    const response = {
      'C2:BSWV?': 'C2:BSWV WVTP,' + f.wave + ',FRQ,1000HZ,AMP,2V,OFST,1V,PHSE,0',
      'C2:OUTP?': 'C2:OUTP ' + f.output + ',LOAD,HZ,PLRT,NOR',
      'C2:ARWV?': 'C2:ARWV ' + f.selected,
      'STL? USER': 'STL WVNM,' + f.stored, 'STL? BUILDIN': 'STL M0,Sine,M2,StairUp', '*OPC?': f.opc,
    }[cmd];
    assert.ok(response);
    return response;
  };
  f.upload = async (ch, name, data) => {
    assert.equal(ch, 2);
    assert.equal(atob(data).length, custom.samples.length * 2);
    f.writes.push(name);
    f.stored = name;
  };
  f.read = () => queryGenerator(2, cmd => f.send(cmd, true));
  f.expected = await f.read();
  f.apply = choice => applyArb(2, f.expected, choice, f.send, f.upload);
  return f;
}

test('模板满足幅度、点数与周期约束', () => {
  for (const shape of ['harmonics', 'stairs', 'chirp', 'burst']) {
    const a = designWave(shape, 256, 5, .5);
    assert.equal(a.length, 256);
    assert.ok(a.every(x => Math.abs(x) <= 1));
  }
  for (const [count, periods, ratio] of [[23, 4, 0], [24, 12, .5], [64, 2, -1], [64, 3, NaN]]) {
    assert.throws(() => designWave('harmonics', count, periods, ratio));
  }
});
test('内置索引按 CH2 选择，切换后不操作输出', async () => {
  const f = await fixture();
  await f.apply({wave:{index:2, name:'StairUp'}});
  assert.deepEqual(f.writes, ['C2:BSWV WVTP,ARB','C2:ARWV INDEX,2']);
});
test('上传后自动选波和需手动选波两种固件行为，预览须匹配名称', async () => {
  for (const auto of [true, false]) {
    const f = await fixture();
    if (auto) f.upload = async (channel, name) => {
      f.writes.push(name); f.stored = name; f.wave = 'ARB'; f.selected = 'NAME,' + name;
    };
    await f.apply(custom);
    assert.deepEqual(f.writes, auto ? ['Test01'] : ['Test01','C2:BSWV WVTP,ARB','C2:ARWV NAME,Test01']);
    const state = await f.read();
    assert.equal(generatorPreview(state, {...custom, name:'Other'}), undefined);
    const samples = generatorPreview(state, custom).traces[0].samples;
    assert.equal(samples[0], 1);
    assert.equal(samples[57], 1 + custom.samples[57]);
    assert.equal(samples[512], 1);
  }
});
test('同名、已开启、状态变化、不支持、写入未确认不继续发送', async () => {
  const f = await fixture();
  await assert.rejects(applyArb(2, f.expected, custom, f.send), /UNSUPPORTED/);
  await assert.rejects(f.apply({...custom, name:'SINE'}), /EXISTS/);
  f.stored = 'test01.bin';
  await assert.rejects(f.apply(custom), /EXISTS/);
  f.stored = 'EMPTY';
  f.output = 'ON';
  await assert.rejects(f.apply(custom), /STALE/);
  await assert.rejects(applyArb(2, await f.read(), custom, f.send, f.upload), /OUTPUT_ACTIVE/);
  assert.deepEqual(f.writes, []);
  f.output = 'OFF';
  f.opc = '0';
  await assert.rejects(f.apply(custom), /VERIFY/);
  assert.deepEqual(f.writes, ['Test01']);
});
test('脉冲预览反映回读的宽度、偏置与极性', () => {
  const state = {wave:'PULSE', frequency:1000, amplitude:2, offset:.5, width:250e-6};
  const a = generatorPreview(state).traces[0].samples;
  const b = generatorPreview({...state, polarity:'INVT'}).traces[0].samples;
  assert.equal(a[40],1.5);
  assert.equal(a[100],-.5);
  assert.equal(b[40],-.5);
  assert.equal(b[100],1.5);
});
