import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { api } from './audit-catalog.mjs';

const windows = process.platform === 'win32';
const samples = JSON.parse(execFileSync(windows ? 'py' : 'python3',
  [...(windows ? ['-3'] : []), '-B', fileURLToPath(new URL('replay-catalog-samples.py', import.meta.url))],
  { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));
const stats = { files: samples.length, identity: 0, standard: 0, serial: 0, firmware: 0,
  combined: 0, generator: 0, meter: 0, parsed: 0, outsideScreenLimit: 0 };
const nonstandard = [];
for (const { file, replies, expect, screen, model } of samples) {
  if (screen) stats[screen]++;
  const id = replies['\\*IDN\\?'];
  if (id) {
    stats.identity++;
    const fields = id.split(',').map(s => s.trim());
    const profile = api.bundledReferences.find(p => p.model === model && p.file);
    const info = api.instrumentIdentityDetails(id, profile);
    if (fields.length === 4 && api.sameModel(fields[1].replace(/^MODEL\s+/i, ''), model)) {
      stats.standard++;
      if (info.serial) { assert.equal(info.serial, fields[2]); stats.serial++; }
      if (info.firmware) { assert.equal(info.firmware, fields[3]); stats.firmware++; }
    } else if (fields.length === 3 && info.firmware) {
      assert.equal(info.serial, fields[1]);
      assert.equal(info.firmware, fields[2]);
      stats.combined++;
    } else nonstandard.push(file);
  }
  if (file.startsWith('siglent_sdg')) {
    // 这些模板用同一份 CH1 应答覆盖两个通道，实际解析器必须拒绝把它当作 CH2。
    const wave = replies['C[12]:BSWV\\?'], output = replies['C[12]:OUTP\\?'];
    const result = api.generatorReadback(1, wave, output);
    assert.throws(() => api.generatorReadback(2, wave, output), /channel/i);
    assert.deepEqual([result.frequency, result.amplitude, result.offset, result.phase,
      result.wave === 'SINE' ? 'SIN' : result.wave, result.output ? 'ON' : 'OFF', result.load === 'HZ' ? 'HIGHZ' : result.load],
      ['FREQ', 'AMPL', 'OFFS', 'PHASE', 'SHAPE', 'OUTPUT', 'LOAD'].map(k => expect.AWG[1][k]), file);
    stats.generator++;
  }
  if (model === 'DMM6500') {
    // 独立的测试夹具仅复用样例中的查询拼写，不替换 DMM6500 的实机驱动。
    const profile = { mode: { query: 'FUNC?', options: [
      { mode: '直流电压', response: 'VOLT:DC', sampling: { query: 'READ?' } },
    ] }, settings: [{ mode: '直流电压', range: { rangeQuery: 'VOLT:DC:RANG?' } }] };
    const reading = await api.readConfiguredMeter(profile, async key => replies[key.replace('?', '\\?')], true);
    assert.equal(reading.value, expect.DMM[1].MEAS);
    assert.equal(reading.unit, 'V');
    assert.equal(reading.range, 0.1);
    stats.meter++;
  }
}
console.log(stats, '非标准四字段或型号不符，需复核', nonstandard);
assert.ok(stats.files && stats.combined && stats.generator && stats.meter && stats.parsed);
