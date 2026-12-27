import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: ['nativeInstrumentService', 'generatorProfiles', 'scopeProfiles']
    .map(file => "export * from './src/" + file + ".ts';").join('\n') },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { makeGeneratorService, makeScopeSettingsService, identifyGenerator, identifyScope } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

const plus = 'SDG1062X Plus';
const usb = { mode: 'visa', backend: 'system', resource: 'USB0::0x1234::0x5678::SIM::INSTR' };
const tcp = { mode: 'tcp', host: 'example.invalid', port: 5025 };
function generator(model = plus, endpoint = usb, reported = model) {
  const f = { calls: [], writes: [], count: 0, load: 'HZ', arb: '', freq: 1000 };
  const send = async (cmd, query, upload) => {
    f.calls.push(cmd);
    if (!query) {
      f.writes.push({ cmd, upload });
      if (upload) f.arb = upload.name;
      else if (cmd === 'C2:OUTP LOAD,50') f.load = 50;
      else assert.fail(cmd);
      return '';
    }
    const result = {
      'C2:BSWV?': 'C2:BSWV WVTP,' + (f.arb ? 'ARB' : 'SINE') + ',FRQ,' + f.freq + 'HZ,AMP,2V,OFST,1V,PHSE,0',
      'C2:OUTP?': 'C2:OUTP OFF,LOAD,' + f.load + ',PLRT,NOR',
      'STL? USER': 'STL WVNM,' + (f.arb || 'EMPTY'), 'STL? BUILDIN': 'STL M0,Sine,M1,Step',
      'C2:ARWV?': 'C2:ARWV NAME,' + f.arb, '*OPC?': '1',
    }[cmd];
    assert.ok(result, cmd);
    return result;
  };
  const profile = identifyGenerator(model, 'SIGLENT TECHNOLOGIES,' + reported + ',SN,F');
  f.service = makeGeneratorService(profile, endpoint, async run => { f.count++; return run(send); });
  return f;
}

test('信号源身份与型号控制表共同限定操作，同系列错选和兼容档案只能读取', async () => {
  const unknown = generator(plus, usb, 'Other');
  assert.deepEqual(unknown.service, {});
  assert.equal(unknown.count, 0);
  for (const f of [generator(plus, usb, 'SDG1022X Plus'), generator('SDG1024X Plus')]) {
    assert.equal(f.service.writeGenerator, undefined);
    assert.equal(f.service.generatorLibrary, undefined);
    assert.equal((await f.service.readGenerator(2)).frequency, 1000);
    assert.deepEqual(f.calls, ['C2:BSWV?', 'C2:OUTP?']);
  }
});

test('信号源写前复核和回读位于同一事务，参数变化不写入', async () => {
  const f = generator();
  const expected = await f.service.readGenerator(2);
  const actual = await f.service.writeGenerator(2, expected, { kind: 'output', load: 50 });
  assert.equal(f.count, 2);
  assert.equal(actual.load, 50);
  assert.deepEqual(f.calls.slice(2), ['C2:BSWV?', 'C2:OUTP?', 'C2:OUTP LOAD,50', 'C2:BSWV?', 'C2:OUTP?']);
  f.freq++;
  await assert.rejects(f.service.writeGenerator(2, actual, true), /GENERATOR_STALE/);
  assert.equal(f.writes.length, 1);
});

test('仅适配 USB 连接允许任意波上传，日志文字与二进制数据分离', async () => {
  const choice = { name: 'MyWave', samples: Array(64).fill(0.1) };
  for (const f of [generator(plus, tcp), generator('SDG2042X'), generator(plus, { ...usb, resource: 'TCPIP0::host::INSTR' })]) {
    const expected = await f.service.readGenerator(2);
    assert.equal(f.service.generatorLibrary.canUpload, false);
    await assert.rejects(f.service.generatorLibrary.apply(2, expected, choice), /GENERATOR_UNSUPPORTED/);
    assert.equal(f.calls.length, 2);
  }
  for (const endpoint of [usb, { mode: 'usb', resource: usb.resource }]) {
    const f = generator(plus, endpoint);
    const expected = await f.service.readGenerator(2);
    await f.service.generatorLibrary.apply(2, expected, choice);
    assert.equal(f.count, 2);
    assert.equal(f.writes.length, 1);
    const { cmd, upload } = f.writes[0];
    assert.equal(cmd, 'C2:WVDT WVNM,MyWave,WAVEDATA,…');
    assert.equal(upload.channel, 2);
    assert.equal(upload.name, choice.name);
    assert.equal(atob(upload.data).length, choice.samples.length * 2);
  }
});

function scope(model, vendor) {
  const f = { count: 0, calls: [], writes: [], coupling: 'DC', ignore: false };
  const send = async (cmd, query) => {
    f.calls.push(cmd);
    if (!query) {
      f.writes.push(cmd);
      assert.match(cmd, /^:CHANnel2:COUPling AC$/);
      if (!f.ignore) f.coupling = 'AC';
      return '';
    }
    if (cmd.endsWith('COUPling?')) return cmd.includes('2:') ? f.coupling : 'DC';
    if (cmd.endsWith('IMPedance?')) return 'ONEMEG';
    if (cmd.endsWith('SWEep?') || cmd.endsWith('MODE?')) return 'AUTO';
    if (cmd.endsWith('SLOPe?')) return 'POS';
    if (cmd.endsWith('SOURce?')) return 'C1';
    return '1';
  };
  const profile = identifyScope(model, vendor + ',' + model + ',SN,F');
  f.service = makeScopeSettingsService(profile, async run => {
    f.count++;
    return run(send, assert.fail, assert.fail);
  });
  return f;
}

test('示波器按通道和功能键写入单项，全量回读，不接触二进制和恢复接口', async () => {
  for (const [model, vendor, channels] of [['SDS1204X HD', 'SIGLENT TECHNOLOGIES', 4], ['DS1102Z-E', 'RIGOL TECHNOLOGIES', 2]]) {
    const f = scope(model, vendor);
    const before = await f.service.read();
    assert.equal(before.channels.length, channels);
    const actual = await f.service.writeFeature('coupling', 'AC', before, 2);
    assert.equal(f.count, 2);
    assert.deepEqual(f.writes, [':CHANnel2:COUPling AC']);
    assert.equal(actual.channels[1].coupling, 'AC');
    assert.equal(before.channels[1].coupling, 'DC');
    assert.equal(await f.service.readFeature('triggerSweep'), 'AUTO');
    assert.equal(await f.service.readFeature('coupling', 1), 'DC');
    await assert.rejects(f.service.readFeature('coupling', channels + 1), /UNSUPPORTED_CHANNEL/);
    await assert.rejects(f.service.readFeature('timebase', 1), /UNSUPPORTED/);
    assert.equal(f.count, 4);
  }
});

test('示波器不支持的字段、错误通道和多项改动零收发，忙、断开和回读不符不重复写入', async () => {
  const f = scope('DS1102Z-E', 'RIGOL TECHNOLOGIES');
  const cfg = await f.service.read();
  const next = structuredClone(cfg);
  for (const item of next.channels) item.coupling = 'AC';
  await assert.rejects(f.service.write(cfg, next), /Unexpected scope changes/);
  await assert.rejects(f.service.writeFeature('coupling', 'DC', cfg, 0), /UNSUPPORTED/);
  await assert.rejects(f.service.writeFeature('inputImpedance', 'FIFTY', cfg, 1), /UNSUPPORTED/);
  await assert.rejects(f.service.readFeature('notAField', 1), /UNSUPPORTED/);
  await assert.rejects(f.service.readFeature('waveform', 1), /UNSUPPORTED/);
  assert.equal(f.count, 1);
  f.ignore = true;
  await assert.rejects(f.service.writeFeature('coupling', 'AC', cfg, 2), /SCOPE_VERIFY/);
  assert.equal(f.writes.length, 1);
  for (const error of ['INSTRUMENT_BUSY', 'SESSION_LOST']) {
    let count = 0;
    const service = makeScopeSettingsService(identifyScope('DS1102Z-E', 'RIGOL TECHNOLOGIES,DS1102Z-E'),
      async () => { count++; throw Error(error); });
    await assert.rejects(service.writeFeature('coupling', 'AC', cfg, 2), new RegExp(error));
    assert.equal(count, 1);
  }
});
