import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({entryPoints:['src/supplyControl.ts'], bundle:true, format:'esm', write:false});
const { makeSupplyControl } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));

function fixture() {
  const initial = { output:false, channels:Object.fromEntries([1,2,3].map(i => ['CH'+i,
    { setVoltage:i, currentLimit:0.5, output:false }])) };
  const state = structuredClone(initial);
  const options = { channel:'CH2', tracking:false, refresh:0, writes:[], ignore:false };
  const send = async (command, query) => {
    const [key, value] = command.split(' ');
    const ch = state.channels[options.channel];
    if (query) {
      if (key === 'INST:NSEL?') return options.channel;
      if (key === 'OUTP:STAT?') return String(Number(state.output));
      if (key === 'VOLT?') return String(ch.setVoltage);
      if (key === 'CURR?') return String(ch.currentLimit);
      if (key === 'OUTP:TRAC?') return String(Number(options.tracking));
      if (key === 'CHAN:OUTP?') return ch.output ? 'ON' : 'OFF';
    } else {
      if (key === 'INST:NSEL') { options.channel = 'CH'+value; return ''; }
      options.writes.push(command);
      if (options.ignore) return '';
      if (key === 'VOLT') ch.setVoltage = Number(value);
      else if (key === 'CURR') ch.currentLimit = Number(value);
      else if (key === 'CHAN:OUTP') ch.output = value === '1';
      else if (key === 'OUTP:STAT') {
        state.output = value === '1';
        for (const row of Object.values(state.channels)) row.output = state.output;
      } else throw Error(command);
      return '';
    }
    throw Error(command);
  };
  const service = makeSupplyControl(task => task(send), async cmd => { await send(cmd,false); }, () => { options.refresh++; });
  return { initial, state, options, write: (change, confirmed = true) => service.write(change, initial, confirmed) };
}

test('2231A 单项设置保留其他值、关闭状态和原选通道，安排刷新', async () => {
  const { state, write, options } = fixture();
  await write({channel:'CH3',field:'setVoltage',value:4.5});
  await write({channel:'CH1',field:'currentLimit',value:0.123});
  assert.equal(state.channels.CH3.setVoltage, 4.5);
  assert.equal(state.channels.CH1.currentLimit, 0.123);
  assert.deepEqual(options.writes, ['VOLT 4.500','CURR 0.123']);
  assert.equal(options.channel, 'CH2');
  assert.equal(options.refresh, 2);
});

test('2231A 已关闭通道的数字编辑可直接提交，带电、不明、跟踪和未核实状态不得自动写入', async () => {
  const change = {channel:'CH1',field:'setVoltage',value:2.25};
  const { initial, state, options, write } = fixture();
  state.channels.CH1.output = true;
  await assert.rejects(write(change,false), /SUPPLY_CHANGED/);
  initial.channels.CH1.output = true;
  await assert.rejects(write(change,false), /SUPPLY_CONFIRM/);
  delete initial.channels.CH1.output;
  await assert.rejects(write(change,false), /SUPPLY_CONFIRM/);
  initial.channels.CH1.output = state.channels.CH1.output = false;
  options.tracking = true;
  await assert.rejects(write(change,false), /SUPPLY_TRACKING/);
  options.tracking = false;
  initial.channels.CH1.currentLimit = undefined;
  await assert.rejects(write(change,false), /SUPPLY_UNVERIFIED/);
  assert.deepEqual(options.writes, []);
  initial.channels.CH1.currentLimit = 0.5;
  await write(change,false);
  await write({channel:'CH2',field:'currentLimit',value:0.35},false);
  assert.equal(state.channels.CH1.setVoltage, 2.25);
  assert.equal(state.channels.CH2.currentLimit, 0.35);
  assert.deepEqual(options.writes, ['VOLT 2.250','CURR 0.350']);
  assert.equal(options.channel, 'CH2');
  assert.equal(state.channels.CH1.output, false);
});

test('2231A 切换单路只改变目标通道，总开关独立控制，开启需确认', async () => {
  const { state, write, options } = fixture();
  const change = {channel:'CH1',field:'output',value:true};
  await assert.rejects(write(change,false),/SUPPLY_CONFIRM/);
  await write(change);
  assert.equal(state.channels.CH1.output, true);
  assert.equal(state.channels.CH2.output, false);
  await write({...change,value:false},false);
  await write({field:'masterOutput',value:true});
  assert.ok(Object.values(state.channels).every(c => c.output));
  await write({field:'masterOutput',value:false},false);
  assert.ok(Object.values(state.channels).every(c => !c.output));
  assert.equal(options.channel,'CH2');
  assert.deepEqual(options.writes,['CHAN:OUTP 1','CHAN:OUTP 0','OUTP:STAT 1','OUTP:STAT 0']);
});

test('2231A 越限、跟踪联动或参数已改变时不写入、不丢失选中通道', async () => {
  const { state, write, options } = fixture();
  for (const [channel, field, value] of [['CH3','setVoltage',5.1],['CH1','setVoltage',30.1],
    ['CH2','currentLimit',3.1],['CH4','setVoltage',1],['CH1','setVoltage',NaN],['CH1','setVoltage',1.0001]]) {
    await assert.rejects(write({ channel, field, value }),/SUPPLY_RANGE/);
  }
  options.tracking=true;
  await assert.rejects(write({channel:'CH1',field:'setVoltage',value:1.5}),/SUPPLY_TRACKING/);
  state.channels.CH3.currentLimit=1;
  await assert.rejects(write({field:'masterOutput',value:true}),/SUPPLY_CHANGED/);
  assert.equal(options.channel,'CH2');
  assert.deepEqual(options.writes,[]);
});

test('2231A 回读不符、会话中断或选通道失败时不重复写入', async () => {
  const { write, options } = fixture();
  options.ignore=true;
  await assert.rejects(write({channel:'CH3',field:'currentLimit',value:1}),/SUPPLY_VERIFY/);
  assert.deepEqual(options.writes,['CURR 1.000']);
  assert.equal(options.channel,'CH2');
  for (const failure of [false,true]) {
    const log=[];
    const service=makeSupplyControl(task=>task(async(cmd,query)=>{
      if(query)return '1';
      log.push(cmd);
      if(failure) throw new Error('SESSION_LOST: response timed out');
      return '';
    }),async cmd=>{log.push(cmd);});
    await assert.rejects(service.write({channel:'CH3',field:'output',value:false},{}),failure?/SESSION_LOST/:/SUPPLY_CHANNEL/);
    assert.deepEqual(log,failure ? ['INST:NSEL 3'] : ['INST:NSEL 3','INST:NSEL 1']);
  }
});
