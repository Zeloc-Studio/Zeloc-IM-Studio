import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const result = await build({
  stdin: { contents: ['model','instrumentSettings','virtualSession','virtualInstrument','adapterRegistry','widgetData','engine']
    .map(name => "export * from './src/" + name + "';").join('\n'), resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', loader: { '.png': 'dataurl', '.css': 'empty' },
});
const m = {};
Function('module','require',result.outputFiles[0].text)(m,createRequire(import.meta.url));
const { devices, defaultSetting, defaultScope, virtualSession, virtualExchange, virtualSettingProblem,
  virtualSupplyReading, restoreVirtualSetting } = m.exports;
const [agilent,keithley,supply] = devices;

function session(device) {
  const state = new Map();
  const get = (channel='CH1') => state.get(channel) ?? { ...defaultSetting, channel };
  const put = v => state.set(v.channel,v);
  const send = cmd => {
    const r = virtualExchange(device,cmd,get,defaultScope);
    for (const v of r.settings ?? (r.setting ? [r.setting] : [])) put(v);
    return r.reply;
  };
  return {get,put,send,...virtualSession(device,get,put)};
}

test('34401A 的面板、档位限制与终端共享一个会话', async () => {
  const {mapping,get,send} = session(agilent);
  const initial = await mapping.read(1,true);
  assert.equal(initial.data.mode,'VOLT:DC');
  assert.ok(Number.isFinite(initial.data.reading));
  await mapping.write(1,'dcVoltageNplc',10,initial.data);
  assert.equal(get().nplc,10);
  assert.equal(Number(send('VOLT:DC:NPLC?').response),10);
  await mapping.write(1,'mode','VOLT:AC',initial.data);
  assert.equal(get().mode,'交流电压');
  assert.equal(get().nplc,undefined);
  assert.equal(send('CONF:CAP').supported,false);
  assert.equal(get().mode,'交流电压');
  assert.equal(send('CONF:VOLT:DC').supported,true);
  assert.equal((await mapping.read(1)).data.mode,'VOLT:DC');
});

test('DMM6500 原生驱动写入与回读、失效事务回滚', async () => {
  const {meter,get,put} = session(keithley);
  await meter({field:'inputImpedance',value:'10M'});
  assert.equal((await meter()).inputImpedance,'10M');
  assert.equal(get().inputImpedance,'10M');
  const stale = virtualSession(keithley,get,put,()=>false);
  await assert.rejects(stale.meter({field:'inputImpedance',value:'auto'}),/SESSION_LOST/);
  assert.equal(get().inputImpedance,'10M');
});

test('2231A 各通道回读、总输出、超限和旧档案恢复', async () => {
  const {get,send,supply:panel} = session(supply);
  const expected = () => virtualSupplyReading(supply,get,0.1);
  await panel.write({field:'masterOutput',value:false},expected());
  assert.equal(get('CH3').output,false);
  await panel.write({channel:'CH3',field:'setVoltage',value:2.345},expected());
  assert.equal(send('INST:NSEL?').response,'1');
  assert.equal(get('CH3').voltage,2.345);
  assert.ok(send('INST:NSEL 3').supported);
  assert.equal(Number(send('VOLT?').response),2.345);
  assert.equal(send('VOLT 8').supported,false);
  assert.equal(get('CH3').voltage,2.345);
  const invalid = {...get('CH3'),output:true,voltage:8};
  assert.ok(virtualSettingProblem(supply,invalid));
  assert.equal(restoreVirtualSetting(supply,invalid).output,false);
  await panel.write({field:'masterOutput',value:true},expected());
  assert.ok(expected().output);
  assert.equal(send('INST:NSEL?').response,'3');
  assert.equal(send('FAKE 1').supported,false);
});

test('其他厂商电源使用档案中的命令与各通道约束', async () => {
  const {get,send,mapping} = session({...supply,vendor:'RIGOL',model:'DP832'});
  assert.equal(mapping.adapter.id,'rigol-dp832');
  assert.equal(send(':SOUR3:VOLT 3').supported,false);
  const off = await mapping.write(3,'output','OFF',(await mapping.read(3)).data);
  await mapping.write(3,'setVoltage',2.345,off.data);
  assert.equal(get('CH3').voltage,2.345);
  assert.equal(Number(send(':SOUR3:VOLT?').response),2.345);
  assert.equal(send(':SOUR3:VOLT 6').supported,false);
});

test('动态参数优先于固定示例，未建模的自定义查询仍可使用', () => {
  const {send} = session({...supply, commands:[
    {command:'VOLT?',response:'5'}, {command:'DEMO:NOTE?',response:'custom'}
  ]});
  assert.equal(send('VOLT 2.345').supported,true);
  assert.equal(send('VOLT?').response,'2.345');
  assert.equal(send('DEMO:NOTE?').response,'custom');
  assert.equal(send('VOLT 6;OUTP ON').supported,false);
});

test('停止采集只影响目标表，间隔期间不重复计入趋势或长录', () => {
  const {engine,scalarSeries,analysisTable} = m.exports;
  const samples = [1,2,3].map(time=>({reading:engine.read(time),settings:{},scopes:{},
    pausedMeters:new Set(time===2 ? [agilent.id]:[])}));
  const series = deviceId=>scalarSeries({deviceId,field:'measurement'},samples);
  assert.deepEqual(series(agilent.id).points.map(p=>p.value===null),[false,true,false]);
  assert.equal(series(keithley.id).points.every(p=>Number.isFinite(p.value)),true);
  const table = analysisTable('test',[agilent,keithley],samples,x=>x,true);
  assert.equal(table.rows[1][0],null);
  assert.ok(Number.isFinite(table.rows[1][1]));
});
