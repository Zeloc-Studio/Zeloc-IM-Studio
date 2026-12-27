import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: ['workflowOutputs', 'generatorControl', 'generatorPanel', 'supplyControl', 'adapterCore', 'adapterSession']
    .map(file => "export * from './src/" + file + ".ts';").join('\n') },
  bundle:true, platform:'node', format:'esm', write:false,
});
const { createWorkflowOutput, checkOutput, makeSupplyControl, controlGenerator, queryGenerator, parseAdapter, makeAdapterSession } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

const signal = new AbortController().signal;
const supply = { id:'ps', kind:'supply' };
const gen = { id:'gen', kind:'generator' };
const output = { kind:'output', device:'ps', channel:'CH1', voltage:1.5, limit:0.1, enabled:true, configureOnly:true };
const generator = { kind:'generator', device:'gen', channel:'CH1', wave:'正弦波', frequency:100, amplitude:2, enabled:true, configureOnly:true };
const on = { kind:'switchOutput', device:'ps', channel:'CH1', enabled:true };
const online = { simulation:false, status:'connected' };

function native() {
  const state = { setVoltage:1, currentLimit:0.2, voltage:0.95, current:0.02, output:false };
  const f = { state, writes:[], tracking:false, loseReply:false, ignoreOff:false };
  const keys = { VOLT:'setVoltage', CURR:'currentLimit', 'CHAN:OUTP':'output' };
  const send = async (cmd, query) => {
    if (cmd === 'INST:NSEL?') return 'CH1';
    if (cmd === 'OUTP:TRAC?') return f.tracking ? '1' : '0';
    const [key, value] = cmd.replace('?', '').split(' ');
    assert.ok(Object.hasOwn(keys, key));
    if (query && cmd === 'CHAN:OUTP?') f.beforeToggle?.();
    if (query) return String(Number(state[keys[key]]));
    f.writes.push(cmd);
    if (key === 'CHAN:OUTP') {
      if (value === '1' || !f.ignoreOff) state.output = value === '1';
      if (state.output && f.loseReply) throw Error('lost');
    } else state[keys[key]] = Number(value);
    return '';
  };
  const c = { ...online, supplyControl:makeSupplyControl(task => task(send)),
    readOnce:async () => ({channels:{CH1:{...state}}}) };
  return { f, c, run:createWorkflowOutput(supply, c, 'CH1') };
}

test('2231A 先限流再设压，单路输出，连续扫描，采用端口实测值并关闭', async () => {
  const { f, run } = native();
  await run.prepare();
  await assert.rejects(run.apply(on, signal), /先在流程内配置/);
  await run.apply(output, signal);
  assert.equal(f.state.output, false);
  await run.apply(on, signal);
  await run.apply({...output, voltage:2}, signal);
  await run.apply(on, signal);
  assert.equal(await run.voltage(), 0.95);
  await run.apply({...on, enabled:false}, signal);
  await run.close();
  assert.deepEqual(f.writes, ['CURR 0.100', 'VOLT 1.500', 'CHAN:OUTP 1', 'VOLT 2.000', 'CHAN:OUTP 0']);
});

test('2231A 禁止超限、跟踪、已有带电和外部改动，取消不发送新参数', async () => {
  const { f, c, run } = native();
  assert.throws(() => checkOutput(supply, c, {...on, enabled:'false'}), /驱动/);
  assert.throws(() => checkOutput(supply, c, {...output, voltage:0.0001}), /超出/);
  checkOutput(supply, c, {...output, voltage:0.1 + 0.2});
  assert.throws(() => checkOutput(supply, c, {...output, channel:'CH3', voltage:6}), /超出/);
  assert.throws(() => checkOutput(supply, c, {...output, limit:0.0001}), /超出/);
  f.tracking = true;
  await assert.rejects(run.prepare(), /跟踪/);
  f.tracking = false;
  f.state.output = true;
  await assert.rejects(run.prepare(), /关闭/);
  f.state.output = false;
  await run.prepare();
  await assert.rejects(run.apply(output, AbortSignal.abort()), { name:'AbortError' });
  f.state.currentLimit = 3;
  await assert.rejects(run.apply(output, signal), /SUPPLY_CHANGED/);
  await run.close();
  assert.deepEqual(f.writes, []);
});

test('不论开启应答是否丢失都会尝试关闭，关闭回读不符向上报告', async () => {
  const { f, run } = native();
  await run.prepare();
  await run.apply(output, signal);
  f.loseReply = true;
  await assert.rejects(run.apply(on, signal), /SUPPLY_VERIFY/);
  f.loseReply = false;
  f.ignoreOff = true;
  await assert.rejects(run.close(), /SUPPLY_VERIFY/);
  f.ignoreOff = false;
  await run.close();
  assert.equal(f.state.output, false);
});

test('SDG1062X Plus 原生信号源按 Hz 扫描，清零偏置，通道被意外关闭后不重启', async () => {
  const model = 'SDG1062X Plus';
  const params = { WVTP:'SINE', FRQ:1000, AMP:3, OFST:1, PHSE:0 };
  let enabled = false;
  const writes = [];
  async function send(command) {
    if (command === 'C1:BSWV?') return 'C1:BSWV ' + Object.entries(params).flat().join(',');
    if (command === 'C1:OUTP?') return 'C1:OUTP ' + (enabled ? 'ON' : 'OFF') + ',LOAD,HZ,PLRT,NOR';
    writes.push(command);
    if (command.startsWith('C1:OUTP ')) enabled = command.endsWith(' ON');
    else {
      const [k,v] = command.slice('C1:BSWV '.length).split(',');
      params[k] = Number(v);
    }
    return '';
  }
  const c = { ...online, generatorProfile:{ model, mismatch:false }, readGenerator:ch => queryGenerator(ch, send),
    writeGenerator:(ch, prev, patch) => controlGenerator(model, ch, prev, patch, send) };
  const run = createWorkflowOutput(gen, c, 'CH1');
  await run.prepare();
  await run.apply(generator, signal);
  assert.deepEqual(params, { WVTP:'SINE', FRQ:100, AMP:2, OFST:0, PHSE:0 });
  await run.apply({...on, device:'gen'}, signal);
  await run.apply({...generator, frequency:10000}, signal);
  assert.equal(enabled, true);
  assert.equal(params.FRQ, 10000);
  await assert.rejects(run.apply({...generator, wave:'方波'}, signal), /先关闭输出/);
  enabled = false;
  await assert.rejects(run.apply({...generator, frequency:3000}, signal), /GENERATOR_STALE/);
  await run.close();
  assert.equal(writes.filter(x => x === 'C1:OUTP ON').length, 1);
});

function mapped(device) {
  const psu = device === supply;
  const raw = JSON.parse(readFileSync('src/adapters/' + device.kind + '.json', 'utf8'));
  const adapter = parseAdapter(raw.find(a => a.models.includes(psu ? 'DP832' : 'UTG1022X')));
  const values = psu ? { voltage:0.93, current:0.01, power:0.0093, regulation:'CV', currentLimit:1, setVoltage:0, output:'OFF' }
    : { output:'OFF', waveform:'SIN', mode:'CONT', amplitudeUnit:'VPP', frequency:500, amplitude:1, load:10000, offset:1, phase:0, duty:50, symmetry:50 };
  const writes = [];
  const send = async (command, query) => {
    for (const field of adapter.fields) {
      const match = (query ? field.query : field.write)?.replaceAll('{ch}', '1');
      if (!match) continue;
      if (query && command === match) return String(values[field.key]);
      if (!query && command.startsWith(match.split('{value}')[0])) {
        const value = command.slice(match.indexOf('{value}'));
        writes.push(command);
        values[field.key] = field.type === 'number' ? Number(value) : value;
        return '';
      }
    }
    throw Error('unexpected: ' + command);
  };
  const mapping = makeAdapterSession(adapter, 'exact', false, (ch, task) => task(send));
  const c = { ...online, mapping };
  return { run:createWorkflowOutput(device, c, 'CH1'), c, writes, values };
}

test('DP832 精确映射单路扫描，按驱动要求先关断再写入，停机后不重启', async () => {
  const { run, c, values, writes } = mapped(supply);
  assert.throws(() => checkOutput(supply, c, {...output, channel:'CH3', voltage:6}), /超出/);
  assert.throws(() => checkOutput(supply, {...c, mapping:{...c.mapping, custom:true}}, output), /驱动/);
  assert.throws(() => checkOutput(supply, {...c, mapping:{...c.mapping, match:'series'}}, output), /驱动/);
  await run.prepare();
  await run.apply(output, signal);
  await run.apply(on, signal);
  assert.equal(await run.voltage(), 0.93);
  await run.apply({...output, voltage:2}, signal);
  assert.deepEqual(writes.slice(-3), [':OUTP CH1,OFF', ':SOUR1:VOLT 2', ':OUTP CH1,ON']);
  values.output = 'OFF';
  await assert.rejects(run.apply(output, signal), /预期/);
  await run.close();
  assert.equal(values.output, 'OFF');
});

test('UTG1022X 映射拒绝调制模式和错误幅度单位，适配完成后输出可收尾', async () => {
  const { run, values, writes } = mapped(gen);
  values.mode = 'MOD';
  await assert.rejects(run.prepare(), /连续/);
  values.mode = 'CONT';
  values.amplitudeUnit = 'VRMS';
  await assert.rejects(run.prepare(), /Vpp/);
  assert.equal(writes.length, 0);
  values.amplitudeUnit = 'VPP';
  await run.prepare();
  await run.apply({...generator, configureOnly:false}, signal);
  assert.equal(values.output, 'ON');
  assert.equal(values.offset, 0);
  assert.equal(values.frequency, 100);
  await run.close();
  assert.equal(values.output, 'OFF');
});

test('在开启前最后一次通道状态复核中停止，不发送开启指令', async () => {
  const {f,run}=native();
  const stop=new AbortController();
  await run.prepare();
  await run.apply(output,stop.signal);
  f.beforeToggle=()=>stop.abort();
  await assert.rejects(run.apply(on,stop.signal));
  await run.close();
  assert.equal(f.state.output,false);
  assert.ok(!f.writes.includes('CHAN:OUTP 1'));
});
