import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles } = await build({ entryPoints: ['src/generatorPanel.ts'], bundle: true,
  format: 'esm', platform: 'node', write: false });
const { queryGenerator, generatorPreview } = await import('data:text/javascript;base64,' +
  Buffer.from(outputFiles[0].contents).toString('base64'));

test('信号源按当前通道只查询波形和输出，直流预览不伪造交流参数', async () => {
  const sent = [];
  const replies = {
    'C1:BSWV?': 'C1:BSWV WVTP,SINE,FRQ,1000HZ,AMP,3.3V,OFST,1.65V,PHSE,0',
    'C2:BSWV?': 'C2:BSWV WVTP,DC,MAX_OUTPUT_AMP,20V,OFST,3.3V',
    'C1:OUTP?': 'C1:OUTP OFF,LOAD,HZ,PLRT,NOR', 'C2:OUTP?': 'C2:OUTP OFF,LOAD,HZ,PLRT,NOR',
  };
  const query = async cmd => { sent.push(cmd); return replies[cmd]; };
  const sine = await queryGenerator(1, query);
  const dc = await queryGenerator(2, query);
  await assert.rejects(queryGenerator(3, query), /channel/);
  assert.deepEqual(sent, ['C1:BSWV?', 'C1:OUTP?', 'C2:BSWV?', 'C2:OUTP?']);
  assert.equal(sine.output, false);
  const trace = generatorPreview(sine).traces[0];
  assert.equal(Math.min(...trace.samples), 0);
  assert.equal(Math.max(...trace.samples), 3.3);
  assert.equal(dc.amplitude, undefined);
  assert.equal(dc.frequency, undefined);
  assert.ok(generatorPreview(dc).traces[0].samples.every(value => value === 3.3));
  assert.equal(generatorPreview({ ...dc, offset: undefined }), undefined);
});

test('通道错误及断线不会拼接出假的有效读数', async () => {
  const sent = [];
  await assert.rejects(queryGenerator(1, async cmd => { sent.push(cmd); throw Error('SESSION_LOST'); }), /SESSION_LOST/);
  assert.deepEqual(sent, ['C1:BSWV?']);
  await assert.rejects(queryGenerator(2, async cmd => cmd.includes('OUTP') ? 'C1:OUTP OFF' : 'C2:BSWV WVTP,DC,OFST,1V'), /channel/);
  assert.equal(generatorPreview({ wave: 'ARB', offset: 0, frequency: 1000, amplitude: 1 }), undefined);
});
