import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { build } from 'esbuild';

// 仅使用真实解析器和离线应答。不启动桌面程序或访问硬件。
const compiled = await build({
  stdin: {
    contents: "export * from './src/adapterCore'; export * from './src/adapterSession';",
    resolveDir: process.cwd(), loader: 'ts',
  },
  platform: 'node', bundle: true, format: 'esm', write: false,
});
const { parseAdapter, matchAdapter, readField, writeField, readChannel, fieldUnit, makeAdapterSession, mappedReading } =
  await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].contents).toString('base64'));
const load = file => JSON.parse(readFileSync(new URL('../src/' + file + '.json', import.meta.url), 'utf8'));
const meters = load('adapters/dmm').map(parseAdapter);
const supplies = load('adapters/supply').map(parseAdapter);
const profile = model => [...meters, ...supplies].find(a => a.models.includes(model));

function instrument(responses = {}) {
  const trace = [];
  return {
    trace,
    send: async (command, query) => {
      trace.push(command);
      assert.equal(query, command.includes('?'));
      if (!query) return '';
      assert.ok(Object.hasOwn(responses, command), 'Unexpected query ' + command);
      return responses[command];
    },
  };
}

test('所有内置电源、万用表映射均可用正确身份识别，拒绝错型号、错品牌、错类别和同系列其他档案', () => {
  const catalog = load('benchmesh.commands');
  const seen = new Set();
  for (const adapter of [...meters, ...supplies]) {
    const { kind, vendor, manufacturers } = adapter;
    for (const model of adapter.models) {
      const device = { kind, vendor, model };
      const id = manufacturers[0] + ',' + model + ',offline,1.0';
      assert.ok(!seen.has(model), model);
      seen.add(model);
      assert.ok(catalog.some(p => p.vendor === vendor && p.kind === kind && p.model === model), model);
      assert.equal(matchAdapter(adapter, device, id), 'exact');
      assert.equal(matchAdapter(adapter, device, id.replace(model, model + '-S')), undefined);
      assert.equal(matchAdapter(adapter, device, id.replace(manufacturers[0], 'OTHER')), undefined);
      assert.equal(matchAdapter(adapter, { ...device, kind: 'scope' }, id), undefined);
      for (const other of adapter.models.filter(m => m !== model))
        assert.equal(matchAdapter(adapter, device, id.replace(model, other)), undefined);
    }
  }
  assert.equal(matchAdapter(profile('34461A'), { kind: 'dmm', vendor: '是德', model: '34461A' },
    'Agilent Technologies,34461A,TEST,1'), 'exact');
});

test('电源查询显式选择通道，区分实测、设置和输出，未开启输出', async () => {
  const catalog = load('benchmesh.commands');
  for (const a of supplies) {
    for (let ch = 1; ch <= a.channels; ch++) {
      const io = instrument(a.vendor === 'RIGOL' ? {
        [':MEAS? CH' + ch]: '2.0000', [':MEAS:CURR? CH' + ch]: '0.0500', [':MEAS:POWE? CH' + ch]: '0.100',
        [':OUTP:CVCC? CH' + ch]: 'CV', [':OUTP? CH' + ch]: 'ON',
        [':SOUR' + ch + ':VOLT?']: '2.001', [':SOUR' + ch + ':CURR?']: '0.2',
      } : {
        ['MEASure:VOLTage? CH' + ch]: '2.000000', ['MEASure:CURRent? CH' + ch]: '0.050000',
        ['MEASure:POWER? CH' + ch]: '0.100000', ['MEASure:RUN:MODE? CH' + ch]: 'CV',
        ['OUTPut? CH' + ch]: '1', [':SOURce:VOLTage:SET? CH' + ch]: '2.001000',
        [':SOURce:CURRent:SET? CH' + ch]: '0.200000',
      });
      const snapshot = await readChannel(a, ch, io.send);
      assert.deepEqual(snapshot.errors, {});
      assert.deepEqual(snapshot.data, {
        voltage: 2, current: 0.05, power: 0.1, output: 'ON', regulation: 'CV', setVoltage: 2.001, currentLimit: 0.2,
      });
      assert.equal(io.trace.length, 7);
      assert.ok(io.trace.every(s => s.includes('?')));
      for (const model of a.models) {
        const commands = catalog.find(p => p.model === model && p.vendor === a.vendor).commands;
        assert.ok(io.trace.every(s => commands.some(([command]) => command === s)), model + ' CH' + ch);
      }
    }
  }
});

test('电源写入前复查输出，写后回读，拒绝错通道、额定值越界和回读不符', async () => {
  const rigol = profile('DP832A');
  const io = instrument({ ':OUTP? CH3': 'OFF', ':SOUR3:VOLT?': '5.0000' });
  assert.equal(await writeField(rigol, 'setVoltage', 3, 5, io.send), 5);
  assert.deepEqual(io.trace, [':OUTP? CH3', ':SOUR3:VOLT 5', ':SOUR3:VOLT?']);
  await assert.rejects(writeField(rigol, 'setVoltage', 3, 5.1, io.send), { code: 'range' });
  await assert.rejects(writeField(profile('DP821A'), 'currentLimit', 1, 2, io.send), { code: 'range' });
  await assert.rejects(writeField(profile('DP711'), 'setVoltage', 2, 1, io.send), { code: 'unsupported' });
  await assert.rejects(writeField(profile('DP712'), 'currentLimit', 1, 4, io.send), { code: 'range' });
  assert.equal(io.trace.length, 3);
  const spd = profile('SPD4306X');
  const live = instrument({ 'OUTPut? CH2': '1' });
  await assert.rejects(writeField(spd, 'currentLimit', 2, 3, live.send), { code: 'condition' });
  assert.deepEqual(live.trace, ['OUTPut? CH2']);
  const off = instrument({ 'OUTPut? CH2': '0', ':SOURce:CURRent:SET? CH2': '2.980000' });
  await assert.rejects(writeField(spd, 'currentLimit', 2, 3, off.send), { code: 'verify', actual: 2.98 });
  assert.deepEqual(off.trace, ['OUTPut? CH2', ':SOURce:CURRent:SET CH2,3', ':SOURce:CURRent:SET? CH2']);
  assert.equal(await writeField(spd, 'output', 2, 'OFF', off.send), 'OFF');
  assert.deepEqual(off.trace.slice(-2), ['OUTPut CH2,OFF', 'OUTPut? CH2']);
});

test('电源独立模式下各通道可写上限同时使用时，标称功率之和不超过整机限值', () => {
  const ratings = { DP711: 150, DP712: 150, DP821: 140, DP821A: 140, DP832: 195, DP832A: 195,
    SPD4121X: 285, SPD4306X: 400, SPD4323X: 240 };
  for (const [model, watts] of Object.entries(ratings)) {
    const a = profile(model);
    const limits = k => a.fields.find(f => f.key === k).maxByChannel;
    const current = limits('currentLimit');
    const sum = limits('setVoltage').reduce((w, volts, i) => w + volts * current[i], 0);
    assert.ok(sum <= watts, model + ' ' + sum + ' W');
  }
});

test('万用表按档位读取科学计数法、单位、多值首项、当前量程及 NPLC，跳过无关档位', async () => {
  for (const a of meters) {
    const io = instrument({
      'FUNC?': '"VOLT"', 'READ?': '-1.23450000E-03,3.00E+01', 'VOLT:DC:RANG:AUTO?': '1',
      'VOLT:DC:RANG?': '+1.00000000E+01', 'VOLT:DC:NPLC?': '1.00000000E+00',
    });
    const { data } = await readChannel(a, 1, io.send);
    assert.deepEqual(data, { mode: 'VOLT:DC', reading: -0.0012345, dcVoltageAutoRange: 'ON', dcVoltageRange: 10, dcVoltageNplc: 1 });
    const reading = a.fields.find(f => f.key === 'reading');
    assert.equal(fieldUnit(reading, data), 'V');
    assert.equal(fieldUnit(reading, { mode: 'CONT' }), 'Ω');
    assert.equal(fieldUnit(reading, { mode: 'CURR:AC' }), 'A');
    assert.equal(io.trace.filter(c => c === 'FUNC?').length, 1);
    assert.ok(io.trace.every(c => c.includes('?') && !c.startsWith('RES')));
  }
});

test('万用表限制量程与积分周期，切档和修改量程均回读，识别过载及格式错误', async () => {
  const a = profile('34461A');
  const io = instrument({ 'FUNC?': '"RES"', 'RES:RANG?': '1.00000E+03' });
  assert.equal(await writeField(a, 'mode', 1, 'RES', io.send), 'RES');
  assert.equal(await writeField(a, 'resistanceRange', 1, 1000, io.send), 1000);
  assert.deepEqual(io.trace, ['CONF:RES', 'FUNC?', 'FUNC?', 'RES:RANG 1000', 'FUNC?', 'RES:RANG?']);
  await assert.rejects(writeField(a, 'resistanceRange', 1, 300, io.send), { code: 'range' });
  await assert.rejects(writeField(a, 'resistanceNplc', 1, 0.06, io.send), { code: 'range' });
  await assert.rejects(writeField(a, 'dcVoltageRange', 1, 1, io.send), { code: 'condition' });
  assert.deepEqual(io.trace.slice(6), ['FUNC?']);
  const high = profile('34470A');
  const adv = instrument({ 'FUNC?': '"VOLT:DC"', 'VOLT:DC:NPLC?': '+6.00e-2' });
  assert.equal(await writeField(high, 'dcVoltageNplc', 1, 0.06, adv.send), 0.06);
  for (const invalid of ['9.9E37', '-9.9E37', 'N/A', '']) {
    const bad = instrument({ 'FUNC?': '"VOLT:AC"', 'READ?': invalid });
    await assert.rejects(readField(a, 'reading', 1, bad.send), { code: invalid.includes('E37') ? 'overload' : 'invalid' });
  }
  const unsupported = instrument({ 'FUNC?': '"UNKNOWN"' });
  await assert.rejects(readField(a, 'reading', 1, unsupported.send), { code: 'invalid' });
  assert.deepEqual(unsupported.trace, ['FUNC?']);
});

test('万用表刷新、切档、写后核对均不发 READ?，用户请求读数才触发一次测量，区分过载和无数据', async () => {
  for (const a of meters) {
    const replies = { 'FUNC?': '"CONT"', 'READ?': '+2.450000E+00' };
    const io = instrument(replies);
    const session = makeAdapterSession(a, 'exact', false, (_, run) => run(io.send));
    await session.read(1);
    const beforeWrite = io.trace.length;
    await session.write(1, 'mode', 'CONT');
    assert.equal(io.trace.slice(beforeWrite).filter(cmd => cmd === 'FUNC?').length, 1);
    assert.ok(!io.trace.includes('READ?'));
    const sample = mappedReading(a, 1, await session.read(1, true));
    assert.equal(io.trace.filter(command => command === 'READ?').length, 1);
    assert.equal(sample.value, 2.45);
    assert.equal(sample.unit, 'Ω');
    replies['READ?'] = '-9.90000000E+37';
    assert.equal(mappedReading(a, 1, await session.read(1, true)).quality, 'overload');
    // 9.91E37 是 Truevolt 和 SDM3 系列的无数据标志，不按 344 前缀推断老款表。
    if (a.models.some(m => /^(344[67]|SDM3)/.test(m))) {
      replies['READ?'] = '+9.91000000E+37';
      const noData = mappedReading(a, 1, await session.read(1, true));
      assert.equal(noData.quality, 'unavailable');
      assert.equal(noData.value, null);
    }
  }
});

test('34401A 实机记录回放：交流与直流切换后只查询一次档位，回读新档设置', async () => {
  const a = profile('34401A');
  const replies = { 'FUNC?': '"VOLT:AC"', 'VOLT:AC:RANG:AUTO?': '1', 'VOLT:AC:RANG?': '+1.00000000E+00',
    'VOLT:DC:RANG:AUTO?':'1', 'VOLT:DC:RANG?':'+1.00000000E+01', 'VOLT:DC:NPLC?':'+1.00000000E+01' };
  const io = instrument(replies);
  const session = makeAdapterSession(a, 'exact', false, (_, run) => run(io.send));
  const ac = await session.read(1);
  assert.equal(mappedReading(a, 1, ac).range, 1);
  assert.equal(ac.data.acVoltageAutoRange, 'ON');
  assert.deepEqual(io.trace, ['FUNC?', 'VOLT:AC:RANG:AUTO?', 'VOLT:AC:RANG?']);
  io.trace.length = 0;
  replies['FUNC?'] = '"VOLT"';
  const dc = await session.write(1, 'mode', 'VOLT:DC');
  assert.equal(mappedReading(a, 1, dc).range, 10);
  assert.equal(dc.data.dcVoltageNplc, 10);
  assert.deepEqual(io.trace, ['CONF:VOLT:DC', 'FUNC?', 'VOLT:DC:RANG:AUTO?', 'VOLT:DC:RANG?', 'VOLT:DC:NPLC?']);
  io.trace.length = 0;
  replies['FUNC?'] = '"VOLT:AC"';
  await session.write(1, 'mode', 'VOLT:AC');
  assert.deepEqual(io.trace, ['CONF:VOLT:AC', 'FUNC?', 'VOLT:AC:RANG:AUTO?', 'VOLT:AC:RANG?']);
  io.trace.length = 0;
  await assert.rejects(session.write(1, 'mode', 'VOLT:DC'), {code:'verify'});
  assert.deepEqual(io.trace, ['CONF:VOLT:DC', 'FUNC?']);
});
