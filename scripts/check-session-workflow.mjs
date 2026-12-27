import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { setImmediate as tick } from 'node:timers/promises';

// 使用真实通讯 Hook，仅替换 React 调度、定时器和 Tauri 宿主。无串口、网络或实机访问。
const { outputFiles } = await build({
  stdin: {resolveDir: process.cwd(), contents: ['useInstrumentSessions', 'workflow', 'physicalWorkflow', 'workflowRunner']
    .map(file => "export * from './src/" + file + ".ts';").join('\n')}, platform: 'node', bundle: true, write: false,
  jsx: 'automatic', external: ['react', '@tauri-apps/api/core'], loader: { '.css': 'empty', '.png': 'dataurl' },
});
const require = createRequire(import.meta.url);
const meter = { id: 'dmm', kind: 'dmm', vendor: 'Keithley', model: 'DMM6500', transport: 'RS-232', address: 'COM5' };
const power = { id: 'psu', kind: 'supply', vendor: 'Keithley', model: '2231A-30-3', transport: 'RS-232', address: 'COM6' };
const mapped = { id: 'map', kind: 'dmm', vendor: 'Agilent', model: '34401A', transport: 'RS-232', address: 'COM7' };
const devices = [meter, power, mapped];
const ids = { dmm:'KEITHLEY INSTRUMENTS,MODEL DMM6500,S,F', psu:'KEITHLEY,MODEL 2231A-30-3,S,F', map:'HEWLETT-PACKARD,34401A,S,F' };

function fixture(override, panel, configured = devices, storage = new Map()) {
  const slots = [], calls = [], timers = new Map();
  let count = 0, cursor = 0, sequence = 0, clock = 0;
  const react = {
    ...require('react'), useContext: () => 'zh-CN', useCallback: fn => fn, useMemo: fn => fn(),
    useRef(initial) { return slots[cursor++] ??= { current: initial }; },
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
    },
    useEffect() {}, useLayoutEffect: effect => effect(),
  };
  const host = {
    isTauri: () => true,
    async invoke(name, { request }) {
      assert.equal(name, 'instrument_session');
      calls.push(request);
      const result = override?.(request);
      if (result !== undefined) return result;
      if (request.operation === 'connectInstrument') return { identity: ids[request.deviceId] };
      if (request.operation === 'disconnectInstrument') return {};
      if (request.operation === 'exchangeInstrument') return { response: '1' };
      assert.equal(request.operation, 'readInstrument');
      if (request.deviceId === 'psu') return { channels: { CH1: { voltage: ++sequence, current: 0 } } };
      return { function: 'VOLT:DC', unit: 'V', value: ++sequence, quality: 'ok' };
    },
  };
  const m = {};
  const win = { setTimeout(fn, delay) { timers.set(++count, { fn: () => { clock += delay; fn(); }, delay }); return count; }, clearTimeout: id => timers.delete(id) };
  const load = name => name === 'react' ? react : name === '@tauri-apps/api/core' ? host : require(name);
  Function('module', 'require', 'window', 'navigator', 'localStorage', 'performance', outputFiles[0].text)(
    m, load, win, { userAgent: 'Windows' }, { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) }, {now: () => clock});
  function render(list = configured) {
    cursor = 0;
    return m.exports.useInstrumentSessions(list, false, true, undefined, undefined, panel);
  }
  function connect(...list) {
    const api = render();
    for (const d of list) api.connectionFor(d).connect();
  }
  return { render, connect, calls, timers, api: m.exports };
}

test('多个设备一起锁定，验证失败不留锁；定时轮询、终端、面板命令和手动断开均不抢占', async () => {
  const { render, connect, timers, calls } = fixture();
  connect(meter, power);
  await tick();
  const app = render();
  assert.throws(() => app.reserveWorkflow([meter, mapped]), /SESSION_LOST/);
  assert.throws(() => app.reserveWorkflow([{ ...meter, address: 'COM40' }]), /SESSION_LOST/);
  const before = app.connectionFor(meter);
  assert.ok(before.readOnce);
  assert.equal(timers.size, 2);
  const lease = app.reserveWorkflow([power, meter, power]);
  assert.equal(timers.size, 0);
  assert.equal(render().connectionFor(power).workflowBusy, true);
  assert.throws(() => app.reserveWorkflow([power]), /INSTRUMENT_BUSY/);
  const start = calls.length;
  before.disconnect();
  await assert.rejects(before.readOnce(), /INSTRUMENT_BUSY/);
  await assert.rejects(app.exchange(meter, 'READ?', true), /INSTRUMENT_BUSY/);
  assert.equal(calls.length, start);
  const once = lease.connectionFor(meter).readOnce;
  const [v, ch] = await Promise.all([once(), lease.connectionFor(power).readOnce()]);
  assert.ok(v.value > before.reading.value);
  assert.equal(v, app.captureReadings().dmm);
  assert.equal(ch, render().connectionFor(power).supplyReading);
  assert.equal(calls.length, start + 2);
  assert.equal(timers.size, 0);
  lease.release();
  lease.release();
  assert.equal(timers.size, 2);
  assert.equal(lease.connectionFor(power), undefined);
  await assert.rejects(once(), /SESSION_LOST/);
  assert.equal(calls.length, start + 2);
  assert.equal(await render().exchange(meter, 'READ?', true), '1');
  await app.close();
  assert.equal(timers.size, 0);
});

test('在途轮询完整结束后再进行新测量，避免同一串口查询交叠', async () => {
  const gate = Promise.withResolvers();
  let n = 0;
  const { render, connect, timers } = fixture(req => {
    if (req.operation === 'readInstrument' && ++n === 1) return gate.promise;
  });
  connect(meter);
  await tick();
  const app = render();
  const lease = app.reserveWorkflow([meter]);
  const next = lease.connectionFor(meter).readOnce();
  await tick();
  assert.equal(n, 1);
  gate.resolve({ function: 'VOLT:DC', value: 12, quality: 'ok' });
  assert.equal((await next).value, 1);
  assert.equal(n, 2);
  assert.equal(timers.size, 0);
  lease.release();
  assert.equal(timers.size, 1);
  const cmd = app.exchange(meter, 'READ?', true);
  assert.throws(() => app.reserveWorkflow([meter]), /INSTRUMENT_BUSY/);
  await cmd;
  await app.close();
});

test('工作流意外失联不自动重连，仍能释放其余设备；统计按连接重置', async () => {
  let disabled = false;
  const { render, connect, timers, calls } = fixture(req => {
    if (disabled && req.deviceId === meter.id && req.operation === 'readInstrument')
      throw new Error('SESSION_LOST: connection lost');
  });
  connect(meter, power);
  await tick();
  const app = render();
  const lease = app.reserveWorkflow([meter, power]);
  const old = lease.connectionFor(meter);
  disabled = true;
  await assert.rejects(old.readOnce(), /connection lost/);
  assert.equal(lease.connectionFor(meter), undefined);
  assert.equal(render().connectionFor(meter).status, 'error');
  assert.equal(old.timing.current().failed, 1);
  const countBefore = calls.length;
  render().connectionFor(meter).connect();
  assert.equal(calls.length, countBefore);
  assert.equal(render().connectionFor(meter).workflowBusy, true);
  assert.ok(old.timing.current().max >= old.timing.current().average);
  assert.equal(timers.size, 0);
  await lease.connectionFor(power).readOnce();
  lease.release();
  assert.equal(timers.size, 1);
  disabled = false;
  connect(meter);
  await tick();
  const fresh = render().connectionFor(meter);
  assert.equal(fresh.timing.current().failed, 0);
  assert.equal(fresh.timing.current().count, 2);
  assert.notEqual(old.connectionId, fresh.connectionId);
  assert.throws(() => app.reserveWorkflow([meter]), /SESSION_LOST/);
  const count = calls.length;
  await assert.rejects(old.readOnce(), /SESSION_LOST/);
  assert.equal(calls.length, count);
  await app.close();
});

test('映射连续采集不能绕过锁。释放后不可沿用已核准的视图', async () => {
  const { render, connect, timers, calls } = fixture();
  connect(mapped);
  await tick();
  const app = render();
  const old = app.connectionFor(mapped).mapping;
  const lease = app.reserveWorkflow([mapped]);
  const view = lease.connectionFor(mapped);
  old.sampleContinuously(true);
  assert.equal(timers.size, 0);
  await assert.rejects(old.readFeatures(1, ['mode']), /INSTRUMENT_BUSY/);
  await view.mapping.readFeatures(1, ['mode']);
  assert.equal(calls.at(-1).command, 'FUNC?');
  const count = calls.length;
  lease.release();
  await assert.rejects(view.mapping.readFeatures(1, ['mode']), /SESSION_LOST/);
  assert.equal(calls.length, count);
  await app.close();
});

test('开启自动连接后，非工作流意外中断按退避重连，继续核实身份并丢弃上一连接的缓存', async () => {
  let failed = false;
  const { render, connect, timers, calls } = fixture(req => {
    if (req.operation === 'exchangeInstrument' && !failed) {
      failed = true;
      throw new Error('SESSION_LOST: link down');
    }
  });
  render().connectionFor(power).setAutoConnect(true);
  connect(power);
  await tick();
  const previous = render();
  const { connectionId, supplyReading, timing } = previous.connectionFor(power);
  await assert.rejects(previous.exchange(power, '*IDN?', true), /link down/);
  assert.equal(render().connectionFor(power).status, 'reconnecting');
  assert.equal(previous.captureReadings().psu, undefined);
  assert.equal(timers.size, 1);
  const [id, retry] = [...timers][0];
  assert.equal(retry.delay, 4000);
  timers.delete(id);
  retry.fn();
  await tick();
  const fresh = render().connectionFor(power);
  assert.equal(fresh.status, 'connected');
  assert.notEqual(fresh.connectionId, connectionId);
  assert.notEqual(fresh.timing, timing);
  assert.notEqual(fresh.supplyReading, supplyReading);
  assert.deepEqual(calls.slice(-2).map(r => r.operation), ['connectInstrument', 'readInstrument']);
  await previous.close();
});

test('双机会话直接运行 IV，关断收尾、工作台读数和释放均来自同一连接', async () => {
  let setVoltage = 0, currentLimit = 0.05, output = false, reads = 0;
  const { render, connect, api, calls } = fixture(r => {
    if (r.operation === 'readInstrument' && r.deviceId === 'psu')
      return { channels: { CH1: { setVoltage, currentLimit, voltage:setVoltage * 0.95, current:0.01, output } } };
    if (r.operation !== 'exchangeInstrument') return;
    if (r.deviceId === 'map') {
      if (r.command === 'FUNC?') return {response:'"CURR"'};
      assert.equal(r.command, 'READ?');
      assert.equal(r.measurementQuery, true);
      assert.equal(output,true);
      return { response:String(++reads * 0.001) };
    }
    if (r.query) {
      const values = {'INST:NSEL?':'1','OUTP:TRAC?':'0','VOLT?':String(setVoltage),'CURR?':String(currentLimit),'CHAN:OUTP?':output?'1':'0'};
      assert.ok(Object.hasOwn(values, r.command),r.command);
      return {response:values[r.command]};
    }
    const [key, value] = r.command.split(' ');
    if (key === 'VOLT') setVoltage=Number(value);
    else if (key === 'CURR') currentLimit=Number(value);
    else if (key === 'CHAN:OUTP') output=value==='1';
    else assert.fail(r.command);
    return {response:''};
  });
  connect(mapped,power);
  await tick();
  const app=render();
  const pair=[mapped,power];
  const flow=api.createWorkflow(pair,'iv');
  flow.nodes.find(n=>n.data.kind==='wait').data.ms=0;
  const t=k=>k;
  const before=calls.length;
  const review=api.reviewWorkflow(flow,pair,app,t);
  assert.ok(review.plan,review.error);
  assert.equal(calls.length,before);
  const io=api.openWorkflow(flow,pair,app,review.plan.ticket,t);
  const run=await api.executeWorkflow(flow,pair,new AbortController().signal,()=>{},undefined,io);
  assert.equal(run.status,'completed',JSON.stringify(run.log.slice(-5)));
  assert.equal(reads,21);
  assert.equal(output,false);
  assert.equal(app.captureReadings().map.value,0.021);
  assert.equal(run.points.at(-1).voltage,4.75);
  assert.equal(render().connectionFor(power).workflowBusy,false);
  await app.close();
});

async function fireNext(timers) {
  assert.equal(timers.size, 1);
  const [id, task] = [...timers][0];
  timers.delete(id);
  task.fn();
  await tick();
  return task.delay;
}

test('手动连接失联不重试，自动连接遇到串口未完成、无序列号均暂停', async () => {
  for (const [auto, serial, message] of [[false, 'S', 'link down'], [true, '0', 'link down'],
    [true, 'S', 'Serial response timed out.'], [true, 'S', 'Previous serial query did not complete.']]) {
    const {render, connect, timers} = fixture(req => {
      if (req.operation === 'connectInstrument') return {identity: 'HEWLETT-PACKARD,34401A,' + serial + ',F'};
      if (req.operation === 'exchangeInstrument') throw Error(message.includes('serial') || message.includes('Serial')
        ? message : 'SESSION_LOST: ' + message);
    });
    if (auto) render().connectionFor(mapped).setAutoConnect(true);
    connect(mapped);
    await tick();
    await assert.rejects(render().exchange(mapped, 'FUNC?', true));
    assert.equal(render().connectionFor(mapped).status, 'error');
    assert.equal(timers.size, 0);
  }
});

test('拔插退避 4/8/16/20 秒，主动断开和关闭自动连接都立即取消重试', async () => {
  for (const cancel of ['manual', 'toggle']) {
    let count = 0;
    const {render, connect, timers, calls} = fixture(req => {
      if (req.operation === 'connectInstrument' && ++count > 1) throw Error('SERIAL_MISSING: COM5');
      if (req.operation === 'exchangeInstrument') throw Error('SESSION_LOST: unplugged');
    });
    render().connectionFor(meter).setAutoConnect(true);
    connect(meter);
    await tick();
    await assert.rejects(render().exchange(meter, '*IDN?', true));
    for (const expected of [4000, 8000, 16000, 20000, 20000]) assert.equal(await fireNext(timers), expected);
    const view = render().connectionFor(meter);
    const retry = [...timers.values()][0];
    if (cancel === 'manual') view.disconnect();
    else view.setAutoConnect(false);
    await tick();
    assert.equal(timers.size, 0);
    assert.equal(render().connectionFor(meter).status, 'offline');
    const n = calls.length;
    retry.fn();
    await tick();
    assert.equal(calls.length, n);
  }
});

test('重连到同型号异序列号，先断开，不采样、不恢复写入', async () => {
  let n = 0;
  const {render, connect, calls, timers} = fixture(req => {
    if (req.operation === 'connectInstrument' && ++n === 2) return {identity:'KEITHLEY,MODEL 2231A-30-3,S2,F'};
    if (req.operation === 'exchangeInstrument') throw Error('SESSION_LOST: unplugged');
  });
  render().connectionFor(power).setAutoConnect(true);
  connect(power);
  await tick();
  await assert.rejects(render().exchange(power, '*IDN?', true));
  const before = calls.length;
  await fireNext(timers);
  assert.deepEqual(calls.slice(before).map(r => r.operation), ['connectInstrument','disconnectInstrument']);
  assert.equal(timers.size, 0);
  assert.equal(render().connectionFor(power).status, 'error');
  assert.equal(render().captureReadings().psu, undefined);
});

test('34401A 设置轮询只读，工作流和手动操作会等在途应答结束，丢弃中途快照', async () => {
  for (const workflow of [true,false]) {
    const gate = Promise.withResolvers();
    let seen = 0;
    const {render, connect, timers, calls} = fixture(req => {
      if (req.operation === 'exchangeInstrument' && ++seen === 1) return gate.promise;
    }, mapped.id);
    connect(mapped);
    await tick();
    assert.ok(await fireNext(timers) >= 11990);
    const app = render();
    assert.equal(calls.at(-1).command,'FUNC?');
    const lease = workflow ? app.reserveWorkflow([mapped]) : undefined;
    const query = lease ? lease.connectionFor(mapped).exchangeText('*IDN?',true,1000) : app.exchange(mapped,'*IDN?',true);
    await tick();
    assert.equal(seen,1);
    gate.resolve({response:'"VOLT:DC"'});
    await query;
    assert.deepEqual(calls.filter(r => r.command).map(r=>r.command), ['FUNC?','*IDN?']);
    assert.equal(render().connectionFor(mapped).mapping.settings,undefined);
    if (lease) {
      assert.equal(timers.size,0);
      lease.release();
    }
    await fireNext(timers);
    const all = calls.filter(r=>r.command);
    assert.ok(all.every(r=>r.query && r.command!=='READ?'));
    assert.ok(render().connectionFor(mapped).mapping.settings[1]);
    await app.close();
    assert.equal(timers.size,0);
  }
});

test('信号源两通道每轮只读一次，回读同时给设备与工作台，示波器同步设置不触发采集', async () => {
  for (const kind of ['generator','scope']) {
    const gen = kind === 'generator';
    const d = { id:kind, kind, vendor:'SIGLENT', model:gen ? 'SDG1062X Plus':'SDS1204X HD', transport:'LAN', address:'192.168.1.123:5025' };
    let frequency = 1000;
    const {render, connect, timers, calls} = fixture(req => {
      if (req.operation === 'connectInstrument') return {identity:'Siglent Technologies,' + d.model + ',S,F'};
      if (req.operation !== 'exchangeInstrument') return;
      if (!gen) return {response:'1'};
      const prefix = req.command.slice(0,3);
      return {response:prefix + (req.command.includes('BSWV') ? 'BSWV WVTP,SINE,FRQ,' + frequency +
        ',AMP,3.3,OFST,0,PHSE,0' : 'OUTP OFF,LOAD,HZ,PLRT,NOR')};
    }, d.id, [d]);
    connect(d);
    await tick();
    for (frequency of [1000, 2000]) {
      const start = calls.length;
      await fireNext(timers);
      const view = render().connectionFor(d);
      assert.ok(calls.slice(start).every(r=>r.operation==='exchangeInstrument' && r.query));
      if (gen) {
        assert.equal(calls.length - start,4);
        assert.equal(view.settings.generator[1].frequency,frequency);
        assert.equal(render().captureReadings().generator.generator.CH2.frequency,frequency);
      } else {
        assert.equal(view.settings.scope.channels.length,4);
        assert.equal(view.settings.scope.timebase,1);
      }
    }
    await render().close();
  }
});

test('应用重启保留自动连接的真实身份，串口换机不会发出采样或调整命令', async () => {
  const storage = new Map();
  const first = fixture(undefined, undefined, devices, storage);
  first.render().connectionFor(power).setAutoConnect(true);
  first.connect(power);
  await tick();
  await first.render().close();
  const next = fixture(req => {
    if (req.operation === 'connectInstrument') return {identity:'KEITHLEY,MODEL 2231A-30-3,OTHER,F'};
  }, undefined, devices, storage);
  assert.equal(next.render().connectionFor(power).autoConnect,true);
  next.connect(power);
  await tick();
  assert.equal(next.render().connectionFor(power).status,'error');
  assert.deepEqual(next.calls.map(c=>c.operation), ['connectInstrument','disconnectInstrument']);
  assert.equal(next.timers.size,0);
});

test('慢速串口万用表合并设置与采样定时器，原生电源复用轮询不另发命令', async () => {
  for (const d of [meter,power]) {
    const {render,connect,calls,timers} = fixture(req => {
      if (req.command === ':SENS:FUNC?') return {response:'"VOLT:DC"'};
    }, d.id);
    connect(d);
    await tick();
    for (let i=0; i<50; i++) await fireNext(timers);
    const view = render().connectionFor(d);
    if (d===meter) {
      assert.equal(view.settings.meter.mode,'直流电压');
      assert.equal(view.settings.meter.range,'auto');
      assert.ok(view.reading.value>1);
      assert.equal(calls.filter(r=>r.command === ':SENS:FUNC?').length,1);
      assert.ok(calls.every(r=>!r.command || r.query));
    } else {
      assert.equal(view.supplyReading.channels.CH1.voltage,51);
      assert.ok(calls.every(r=>!r.command));
    }
    await render().close();
  }
});
