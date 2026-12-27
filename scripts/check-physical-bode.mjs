import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

// 只替换驱动最下层的文本交换及二进制帧传输。其余预检、确认、执行和收尾全部走正式入口。
const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: ['physicalWorkflow','workflow','workflowRunner','generatorPanel',
    'generatorControl','scopeProfiles'].map(file => "export * from './src/" + file + ".ts';").join('\n') },
  bundle:true, platform:'node', format:'cjs', write:false, loader:{ '.png':'dataurl', '.css':'empty' },
});
const m = {};
Function('module','require',outputFiles[0].text)(m, createRequire(import.meta.url));
const { createWorkflow, reviewWorkflow, openWorkflow, executeWorkflow, scopeProfileForModel,
  scopeDialect, queryGenerator, controlGenerator } = m.exports;

function fixture() {
  const model = 'SDG1062X Plus';
  const devices = [
    {id:'gen', model, kind:'generator', vendor:'SIGLENT', transport:'USB', commands:[]},
    {id:'scope', model:'SDS1204X HD', kind:'scope', vendor:'SIGLENT', transport:'LAN', commands:[]},
  ];
  const state = { running:true, source:'C2', timebase:0.01, enabled:false, writes:[], frames:0, locked:false };
  const params = { WVTP:'SINE', FRQ:1000, AMP:2, OFST:0, PHSE:0 };
  const online = { status:'connected', transport:'visa', simulation:false };
  async function sendGenerator(cmd) {
    assert.ok(state.locked);
    if (cmd === 'C1:BSWV?') return 'C1:BSWV ' + Object.entries(params).flat().join(',');
    if (cmd === 'C1:OUTP?') return 'C1:OUTP ' + (state.enabled ? 'ON' : 'OFF') + ',LOAD,HZ,PLRT,NOR';
    state.writes.push(cmd);
    if (cmd.startsWith('C1:OUTP ')) state.enabled = cmd.endsWith(' ON');
    else if (cmd.startsWith('C1:BSWV FRQ,')) params.FRQ = Number(cmd.split(',')[1]);
    else assert.fail(cmd);
    return '';
  }
  const profile = scopeProfileForModel(devices[1].model);
  const d = scopeDialect(profile);
  const wave = ':WAVeform:SOURce';
  async function sendScope(cmd, query) {
    assert.ok(state.locked);
    if (query) {
      if (cmd === d.timebase + '?') return String(state.timebase);
      if (cmd === wave + '?') return state.source;
      if (cmd === d.status + '?') return state.running ? 'RUN' : 'STOP';
      if (cmd === d.mode + '?') return 'AUTO';
      for (let i=1; i<=4; i++) if (cmd === d.channel(i).on + '?') return i <= 2 ? 'ON' : 'OFF';
      assert.fail(cmd);
    }
    if (cmd.startsWith(wave + ' ')) state.source = cmd.split(' ')[1];
    else if (cmd.startsWith(d.timebase + ' ')) {
      if (!state.refuseTimebase) state.timebase = Number(cmd.split(' ')[1]);
    }
    else if (cmd === d.stop) state.running = false;
    else if (cmd === d.run) state.running = true;
    else assert.fail(cmd);
    return '';
  }
  async function readFrame() {
    assert.ok(state.locked && state.enabled && !state.running);
    state.frames++;
    state.beforeFrame?.();
    const channel = Number(state.source[1]);
    const interval = state.timebase * 10.83 / 1501;
    const frequency = params.FRQ;
    const samples = Array.from({length:1501}, (_,i) => {
      const angle = 2*Math.PI*i*interval*frequency + 0.67;
      return channel === 1 ? 0.72 + Math.sin(angle) : -0.38 + 0.5*Math.sin(angle-Math.PI/6);
    });
    return { channel, interval, rate:1/interval, scale:1, offset:0, points:samples.length, samples,
      secondsPerDiv:state.timebase, trigger:'STOP', stats:{frequency, peakToPeak:channel === 1 ? 2 : 1} };
  }
  const views = {
    gen:{...online, connectionId:1, identity:'Siglent Technologies,' + model, resource:'USB0',
      generatorProfile:{model, mismatch:false}, readGenerator: ch => queryGenerator(ch,sendGenerator),
      writeGenerator:(ch,prev,patch) => controlGenerator(model,ch,prev,patch,sendGenerator) },
    scope:{...online, connectionId:2, identity:'Siglent Technologies,SDS1204X HD', resource:'TCPIP0',
      scopeProfile:profile, scopeSession: task => task(sendScope,readFrame,sendScope) },
  };
  const sessions = {
    connectionFor: device => views[device.id],
    reserveWorkflow(targets) {
      assert.deepEqual(targets.map(t => t.id).sort(), ['gen','scope']);
      state.locked = true;
      return { connectionFor:sessions.connectionFor, release() { state.locked = false; } };
    },
  };
  const flow = createWorkflow(devices,'bode');
  const t = key => key;
  const controller = new AbortController();
  async function run() {
    const review = reviewWorkflow(flow,devices,sessions,t);
    assert.ok(review.plan,review.error);
    const hardware = openWorkflow(flow,devices,sessions,review.plan.ticket,t);
    return executeWorkflow(flow,devices,controller.signal,() => {},undefined,hardware);
  }
  function restored() {
    assert.equal(state.enabled,false);
    assert.equal(state.locked,false);
    assert.equal(state.timebase,0.01);
    assert.equal(state.source,'C2');
    assert.equal(state.running,true);
    assert.equal(state.writes.at(-1),'C1:OUTP OFF');
  }
  return { run, restored, state, controller };
}

test('实机波特图模板贯穿全 21 点，带偏置、非整周期和半幅 −30°，不混入模拟 RC 传函', async () => {
  const {run,restored,state} = fixture();
  const result = await run();
  assert.equal(result.status,'completed',JSON.stringify(result.log.slice(-3)));
  assert.equal(state.frames,42);
  assert.equal(result.outputStates.length,1);
  assert.equal(result.outputStates[0].device,'gen');
  assert.equal(result.outputStates[0].state,'off');
  assert.equal(result.outputStates[0].attempted,true);
  const points = result.points.filter(p => p.kind === 'bode');
  assert.equal(points.length,21);
  for (const [index,point] of points.entries()) {
    assert.ok(Math.abs(point.frequency - Number((100 * 10**(index/10)).toPrecision(6))) < 1e-8);
    assert.ok(Math.abs(point.gain - 20*Math.log10(0.5)) < 1e-5, 'dB = ' + point.gain);
    assert.ok(Math.abs(point.phase + 30) < 1e-5, 'phase = ' + point.phase);
  }
  restored();
});

for (const abort of [true,false]) test('第二路波形' + (abort ? '中止' : '读取失败') + '时停止扫描、恢复示波器并关闭输出', async () => {
  const {run, restored, state, controller} = fixture();
  state.beforeFrame = () => {
    if (state.frames !== 2) return;
    if (abort) controller.abort();
    else throw new Error('FRAME_ERROR');
  };
  const result = await run();
  assert.equal(result.status, abort ? 'stopped' : 'failed', JSON.stringify(result.log.slice(-3)));
  assert.equal(state.frames,2);
  assert.equal(result.outputStates[0].state,'off');
  assert.equal(result.diagnostics[0].stage,'execute');
  assert.ok(result.diagnostics[0].node);
  assert.equal(result.points.length,0);
  restored();
});

test('停止时若时基恢复失败，必须报告收尾异常并继续关闭信号源', async () => {
  const { run, state, controller } = fixture();
  state.beforeFrame = () => {
    state.refuseTimebase = true;
    controller.abort();
  };
  const result = await run();
  assert.equal(result.status, 'failed');
  assert.equal(result.cleanupFailed, true);
  assert.equal(result.outputStates[0].state,'off');
  assert.equal(result.diagnostics.at(-1).stage,'cleanup');
  assert.match(result.diagnostics.at(-1).detail,/RESTORE_TIMEBASE/);
  assert.ok(result.log.some(entry => entry.detail?.includes('RESTORE_TIMEBASE')));
  assert.equal(state.enabled, false);
  assert.equal(state.locked, false);
});
