import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

// 仅替代底层仪器收发和连接预约，模板、映射、驱动、实机预检、执行器及收尾均走产品代码。
const { outputFiles } = await build({
  stdin: { resolveDir:process.cwd(), contents:`
    export { devices } from './src/model';
    export { createWorkflow } from './src/workflow';
    export { executeWorkflow } from './src/workflowRunner';
    export { openWorkflow, reviewWorkflow } from './src/physicalWorkflow';
    export { makeSupplyControl } from './src/supplyControl';
    export { makeAdapterSession } from './src/adapterSession';
    export { builtinAdapter } from './src/adapterRegistry';
  ` },
  bundle:true, platform:'node', format:'cjs', write:false,
});
const m = {};
Function('module', 'require', outputFiles[0].text)(m, createRequire(import.meta.url));
const { devices, createWorkflow, executeWorkflow, openWorkflow, reviewWorkflow, makeSupplyControl, makeAdapterSession, builtinAdapter } = m.exports;
const t = key => key;

function fixture() {
  const pair = devices.filter(d => ['34401A', '2231A-30-3'].includes(d.model));
  assert.equal(pair.length, 2);
  const meter = pair.find(d => d.kind === 'dmm');
  const supply = pair.find(d => d.kind === 'supply');
  const flow = createWorkflow(pair, 'iv');
  const controller = new AbortController();
  const state = { setVoltage:1, currentLimit:0.5, output:false };
  const actions = { reads:0, timeout:0, commands:[], writes:[], released:0, ignoreOff:false, mode:'"CURR"' };
  const adapter = builtinAdapter(meter);
  const mode = adapter.fields.find(f => f.key === 'mode').query;
  const mapping = makeAdapterSession(adapter, 'exact', false, (ch, task) => task(async (command, query) => {
    assert.equal(ch, 1);
    assert.equal(query, true);
    actions.commands.push(command);
    if (command === mode) return actions.mode;
    assert.equal(command, 'READ?');
    assert.equal(state.output, true);
    if (++actions.reads === actions.timeout) throw Error('Serial response timed out');
    return String(actions.reads * 0.0017);
  }));
  const supplyControl = makeSupplyControl(task => task(async (command, query) => {
    actions.commands.push(command);
    if (query) {
      if (command === 'INST:NSEL?') return 'CH1';
      if (command === 'OUTP:TRAC?') return '0';
      if (command === 'VOLT?') return String(state.setVoltage);
      if (command === 'CURR?') return String(state.currentLimit);
      if (command === 'CHAN:OUTP?') return state.output ? 'ON' : 'OFF';
    } else {
      const [name,value] = command.split(' ');
      actions.writes.push(command);
      if (name === 'VOLT') state.setVoltage = Number(value);
      else if (name === 'CURR') state.currentLimit = Number(value);
      else if (name === 'CHAN:OUTP') {
        if (!actions.ignoreOff || value === '1') state.output = value === '1';
      } else throw Error(command);
      return '';
    }
    throw Error(command);
  }));
  const common = { status:'connected', simulation:false, transport:'serial' };
  const views = {
    [meter.id]: { ...common, identity:meter.identity, resource:'COM15', connectionId:1, mapping },
    [supply.id]: { ...common, identity:supply.identity, resource:'COM16', connectionId:2, supplyControl,
      readOnce:async () => ({ channels:{ CH1:{ ...state, voltage:state.setVoltage * 0.97, current:0.02 } } }) },
  };
  const connectionFor = d => views[d.id];
  const sessions = { connectionFor, reserveWorkflow(targets) {
    assert.equal(targets.length, 2);
    return { connectionFor, release:() => { actions.released++; } };
  } };
  const review = () => reviewWorkflow(flow, pair, sessions, t);
  const plan = review();
  assert.ok(plan.plan, plan.error);
  assert.deepEqual(actions.commands, []);
  function open() { return openWorkflow(flow, pair, sessions, plan.plan.ticket, t); }
  async function run(update = () => {}) {
    const result = await executeWorkflow(flow, pair, controller.signal, update, undefined, open());
    assert.equal(actions.released, 1);
    assert.equal(result.physical, true);
    return result;
  }
  return { actions, state, run, controller, open, views, meter, flow, review };
}

test('IV 实机路径按原模板完成 21 点，取万用表实测电流与电源回读电压，不代入模拟负载', async () => {
  const { run, actions, state } = fixture();
  const result = await run();
  assert.equal(result.status, 'completed', JSON.stringify(result.log.slice(-3)));
  assert.equal(actions.reads, 21);
  assert.equal(result.saved, true);
  assert.equal(result.points.length, 21);
  result.points.forEach((p, i) => {
    assert.equal(p.kind, 'iv');
    assert.equal(p.voltage, i * 0.25 * 0.97);
    assert.equal(p.current, (i + 1) * 0.0017);
  });
  assert.equal(state.output, false);
  assert.equal(actions.writes.filter(c => c === 'CHAN:OUTP 1').length, 1);
  assert.equal(actions.writes.at(-1), 'CHAN:OUTP 0');
});

test('手动停止 IV 后不再扫描，保留已完成的点并关断', async () => {
  const { run, actions, state, controller } = fixture();
  const result = await run(r => { if (r.points.length === 2) controller.abort(); });
  assert.equal(result.status, 'stopped');
  assert.equal(actions.reads, 2);
  assert.equal(result.points.length, 2);
  assert.equal(state.output, false);
  assert.equal(actions.writes.at(-1), 'CHAN:OUTP 0');
});

test('34401A 超时后不代入模拟数据，2231A 仍执行关断，关断失败明确上报', async () => {
  for (const ignoreOff of [false, true]) {
    const { run, actions, state } = fixture();
    actions.timeout = 2;
    actions.ignoreOff = ignoreOff;
    const result = await run();
    assert.equal(result.status, 'failed');
    assert.equal(result.points.length, 1);
    assert.equal(actions.reads, 2);
    assert.equal(state.output, ignoreOff);
    assert.equal(Boolean(result.cleanupFailed), ignoreOff);
    assert.equal(actions.writes.at(-1), 'CHAN:OUTP 0');
    assert.ok(result.log.some(item => item.detail?.includes('Serial response timed out')));
  }
});

test('实机身份更换、参数越限和档位不符均不写入电源', async () => {
  const { run, actions, views, meter, open, review, flow } = fixture();
  views[meter.id].connectionId++;
  assert.throws(open, /变化/);
  views[meter.id].connectionId--;
  const loop = flow.nodes.find(n => n.data.kind === 'iterate');
  loop.data.stop = 36;
  assert.ok(review().error);
  loop.data.stop = 5;
  assert.deepEqual(actions.commands, []);
  actions.mode = '"VOLT"';
  const result = await run();
  assert.equal(result.status, 'failed');
  assert.equal(actions.reads, 0);
  assert.deepEqual(actions.writes, []);
});
