import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const { outputFiles } = await build({
  stdin: { contents: `
    export * from './src/workflowInputs';
    export { makeAdapterSession } from './src/adapterSession';
    export { builtinAdapter } from './src/adapterRegistry';
    export { scopeProfileForModel, scopeDialect } from './src/scopeProfiles';
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false,
});
const m = {};
Function('module', 'require', outputFiles[0].text)(m, createRequire(import.meta.url));
const { createWorkflowInput, checkInput, builtinAdapter, makeAdapterSession, scopeProfileForModel, scopeDialect } = m.exports;
const online = { status:'connected', connectionId:1, simulation:false, transport:'visa' };
const measure = { kind:'measure', device:'meter', mode:'直流电流' };
const meter = { id:'meter', kind:'dmm', vendor:'Keithley', model:'DMM6500' };
const signal = new AbortController().signal;

for (const [vendor,model] of [['Agilent','34401A'], ['Keysight','34461A']]) {
  test(model + ' 只查档位，采集时每点读一次，绝不切档或沿用缓存', async () => {
    const device = { ...meter, vendor, model };
    const adapter = builtinAdapter(device);
    const modeQuery = adapter.fields.find(f => f.key === 'mode').query;
    const calls = [];
    let mode = '"CURR"', value = '0.0123';
    const view = { ...online, mapping: makeAdapterSession(adapter, 'exact', false, (_,task) =>
      task(async (command, query) => {
        assert.equal(query, true);
        calls.push(command);
        if (command === modeQuery) return mode;
        assert.equal(command, 'READ?');
        return value;
      })) };
    const route = createWorkflowInput(device, view, measure);
    await assert.rejects(route.measure(signal));
    for (const change of [{status:'reconnecting'}, {simulation:true}, {mapping:{ ...view.mapping, match:'series' }},
      {mapping:{ ...view.mapping, custom:true }}]) assert.throws(() => checkInput(device,{ ...view, ...change },measure));
    assert.deepEqual(calls, []);
    await route.prepare();
    assert.deepEqual(calls, [modeQuery]);
    assert.equal(await route.measure(signal), 0.0123);
    assert.deepEqual(calls, [modeQuery, modeQuery, 'READ?']);
    value = '9.99E37';
    await assert.rejects(route.measure(signal), /过量程/);
    mode = '"VOLT"';
    await assert.rejects(route.measure(signal), /档位/);
    await assert.rejects(route.prepare(), /档位/);
    assert.equal(calls.at(-1), modeQuery);
  });
}

test('原生和 IVI DMM 拒绝档位变化、单位不符、无效值与中止后的读数', async () => {
  for (const iviDriver of [false, true]) {
    const reading = { function:'CURR:DC', unit:'A', value:0, quality:'ok' };
    let calls = 0;
    const view = { ...online, iviDriver, meterSettings: iviDriver ? undefined : { read:async () => ({mode:measure.mode}) },
      readOnce:async () => ({ ...reading, value:++calls }) };
    const input = createWorkflowInput(meter, view, measure);
    await input.prepare();
    assert.equal(await input.measure(signal), iviDriver ? 2 : 1);
    reading.unit = 'mA';
    await assert.rejects(input.measure(signal), /单位/);
    reading.function = 'CURR:AC';
    await assert.rejects(input.measure(signal), /档位/);
    reading.function = 'CURR:DC';
    reading.quality = 'unavailable';
    await assert.rejects(input.measure(signal), /无效/);
    const last = calls;
    await assert.rejects(input.measure(AbortSignal.abort()));
    assert.equal(calls, last);
  }
});

const capture = { kind:'capture', device:'scope', input:'CH2', output:'CH1', generator:'gen' };
function fixture(model = 'SDS1204X HD') {
  const scope = { id:'scope', kind:'scope', model };
  const scopeProfile = scopeProfileForModel(model);
  const d = scopeDialect(scopeProfile);
  const state = { timebase:0.01, running:true, mode:'AUTO', source:2, frequency:1000, writes:[], active:2 };
  const source = ':WAVeform:SOURce';
  async function send(command, query) {
    if (query) {
      if (command === d.timebase + '?') return state.timebase.toExponential();
      if (command === source + '?') return d.source(state.source);
      if (command === d.status + '?') return state.running ? 'RUN' : 'STOP';
      if (command === d.mode + '?') return state.mode;
      for (let i=1; i<=scopeProfile.channels; i++) if (command === d.channel(i).on + '?') return i <= state.active ? 'ON' : 'OFF';
    } else {
      state.writes.push(command);
      if (command.startsWith(d.timebase + ' ')) state.timebase = Number(command.split(' ')[1]);
      else if (command.startsWith(source + ' ')) state.source = Number(command.at(-1));
      else if (command === d.run) state.running = true;
      else if (command === d.stop) state.running = false;
      else assert.fail(command);
      return '';
    }
    assert.fail(command);
  }
  async function read() {
    assert.equal(state.running, false);
    if (state.source === 2) state.onSecond?.();
    const channel = state.source;
    const samples = Array.from({length:2000}, (_,i) => channel * Math.cos(2*Math.PI*i/400));
    return { channel, rate:4e5, interval:2.5e-6, scale:1, offset:0, points:2000, secondsPerDiv:state.timebase,
      samples, trigger:'STOP', stats:{frequency:state.frequency, peakToPeak:channel * 2} };
  }
  const view = { ...online, scopeProfile, scopeSession: task => task(send,read,send) };
  const route = createWorkflowInput(scope, view, capture);
  const restored = () => {
    assert.equal(state.running, true);
    assert.equal(state.source, 2);
    assert.equal(state.timebase, 0.01);
  };
  return { view, scope, state, route, restored };
}

for (const model of ['SDS1204X HD','DS1054Z']) {
  test(model + ' 同帧读取，按通道 ID 与真实间隔返回，自动恢复时基和采集', async () => {
    const { route, state, restored } = fixture(model);
    await route.prepare();
    assert.deepEqual(state.writes, []);
    const frame = await route.capture(1000,signal);
    assert.equal(frame.frequency, 1000);
    assert.equal(frame.reference[0], 2);
    assert.equal(frame.response[0], 1);
    assert.equal(frame.intervalSeconds, 5e-6);
    assert.equal(frame.response.length, 1000);
    restored();
    state.frequency = null;
    const raw = await route.capture(undefined,signal);
    assert.equal(raw.frequency, 0);
    assert.equal(raw.intervalSeconds, 2.5e-6);
    assert.equal(raw.reference.length, 2000);
    restored();
  });
}
test('无效档案、已暂停、通道未启用或单次模式不得改动示波器', async () => {
  const { view, scope, route, state } = fixture();
  assert.throws(() => checkInput(scope, {...view, transport:'serial'},capture));
  assert.throws(() => checkInput(scope,view,{...capture,input:'CH1'}));
  state.running = false;
  await assert.rejects(route.prepare(), /运行示波器/);
  state.running = true;
  state.active = 1;
  await assert.rejects(route.prepare(), /运行示波器/);
  state.active = 2;
  state.mode = 'SINGLE';
  await assert.rejects(route.prepare(), /运行示波器/);
  assert.deepEqual(state.writes, []);
});
test('扫频错误、传输失败、用户停止仍恢复时基、运行和波形源', async () => {
  const { route, state, restored } = fixture();
  await route.prepare();
  state.frequency = 100;
  await assert.rejects(route.capture(1000,signal), /频率/);
  restored();
  state.onSecond = () => { throw new Error('FRAME_ERROR'); };
  await assert.rejects(route.capture(1000,signal), /FRAME_ERROR/);
  restored();
  const controller = new AbortController();
  state.onSecond = () => controller.abort();
  await assert.rejects(route.capture(1000,controller.signal), {name:'AbortError'});
  restored();
});

test('只重试完整空帧，重试时重新冻结两路采集', async () => {
  const { route, state, restored } = fixture();
  await route.prepare();
  let attempts = 0;
  state.onSecond = () => {
    if (++attempts === 1) throw new Error('SCOPE_FRAME_NOT_READY');
  };
  const frame = await route.capture(1000, signal);
  assert.equal(attempts,2);
  assert.equal(frame.frequency,1000);
  restored();
});
