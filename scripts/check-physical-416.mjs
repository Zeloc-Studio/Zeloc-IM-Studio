import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const { outputFiles } = await build({
  stdin: { resolveDir:process.cwd(), contents:['model','workflow','workflowBindings','workflowDebug','workflowRunner','physicalWorkflow','records','i18n']
    .map(file => "export * from './src/" + file + ".ts';").join('\n') },
  bundle:true, platform:'node', format:'cjs', write:false,
});
const m = {};
Function('module', 'require', outputFiles[0].text)(m, createRequire(import.meta.url));
const { devices, createWorkflow, reviewWorkflow, openWorkflow, executeWorkflow, encodeRecords, decodeRecords, runRecord } = m.exports;

// 替换驱动通讯层，执行产品中的预检、预约、回读、收尾和归档。模拟断线时替身也不能继续访问。
function fixture(suffix = 'a') {
  const meter = { ...devices.find(d => d.model === '34401A'), id:'meter-' + suffix };
  const supply = { ...devices.find(d => d.model === '2231A-30-3'), id:'psu-' + suffix };
  const pair = [meter, supply];
  const flow = createWorkflow(pair, 'iv');
  flow.nodes.find(n => n.id === 'settle').data.ms = 1;
  flow.nodes.find(n => n.id === 'sweep').data.points = 3;
  const state = { output:false, currentLimit:0.1, setVoltage:0 };
  const calls = { writes:[], reads:0, released:0 };
  const common = { status:'connected', simulation:false };
  const dmm = { ...common, connectionId:1, identity:meter.identity, resource:'COM15',
    meterSettings:{read:async()=>({mode:'直流电流'})},
    readOnce:async()=>{
      calls.reads++;
      calls.onRead?.();
      return {function:'CURR:DC', quality:'ok', value:0.012, unit:'A'};
    } };
  const power = { ...common, connectionId:2, identity:supply.identity, resource:'COM16',
    readOnce:async()=>({channels:{CH1:{...state,voltage:state.setVoltage * 0.98}}}),
    supplyControl:{ channels:['CH1'], valid:()=>true, readTracking:async()=>false,
      write:async({field,value})=>{
        calls.writes.push([field,value]);
        if (field==='output' && !value && calls.failOff) throw Error('SUPPLY_VERIFY');
        state[field]=value;
      } } };
  const connectionFor=d=>d.id===meter.id ? dmm : power;
  const sessions={connectionFor,reserveWorkflow:()=>({connectionFor,release(){calls.released++}})};
  const t=k=>k;
  async function run(){
    const review=reviewWorkflow(flow,pair,sessions,t);
    assert.ok(review.plan,review.error);
    const hardware=openWorkflow(flow,pair,sessions,review.plan.ticket,t);
    const result=await executeWorkflow(flow,pair,new AbortController().signal,()=>{},undefined,hardware);
    assert.equal(calls.released,1);
    return result;
  }
  return {run,calls,state,supply,dmm,power};
}

test('两组不同档案独立回读，关断确认可随运行记录恢复',async()=>{
  for(const suffix of ['a','b']){
    const {run,supply}=fixture(suffix);
    const result=await run();
    assert.equal(result.status,'completed',JSON.stringify(result.diagnostics));
    assert.equal(result.points.at(-1).voltage,4.9);
    const [row]=result.outputStates;
    assert.equal(row.device,supply.id);
    assert.equal(row.state,'off');
    assert.equal(row.attempted,true);
    assert.ok(row.confirmedAt>=result.started);
    assert.deepEqual(decodeRecords(encodeRecords([runRecord('test','iv',result)]))[0].run.outputStates,result.outputStates);
  }
});

test('已开启通道不接管，定位到准备失败的节点',async()=>{
  const {run,calls,state}=fixture();
  state.output=true;
  const result=await run();
  assert.equal(result.status,'failed');
  assert.equal(result.diagnostics[0].stage,'prepare');
  assert.equal(result.diagnostics[0].node,'supply');
  assert.equal(result.outputStates[0].state,'on');
  assert.equal(result.outputStates[0].attempted,false);
  assert.equal(calls.writes.length,0);
});

test('读取中电源重连，旧数据作废且不向新会话发送关断命令',async()=>{
  const {run,calls,power}=fixture();
  calls.onRead=()=>power.connectionId++;
  const result=await run();
  assert.equal(result.points.length,0);
  assert.equal(result.status,'failed');
  assert.equal(result.cleanupFailed,true);
  assert.deepEqual(calls.writes,[['output',true]]);
  assert.equal(result.outputStates[0].state,'unknown');
  assert.equal(result.outputStates[0].confirmed,'on');
  assert.deepEqual(result.diagnostics.map(d=>[d.stage,d.node]),[['execute','current'],['cleanup','enable']]);
});

test('表端超时和关断失败独立归档，其他设备断线不阻止本机收尾',async()=>{
  for (const failOff of [false,true]) {
    const {run,calls,dmm}=fixture();
    calls.onRead=()=>{dmm.status='offline';throw Error('Serial response timed out')};
    calls.failOff=failOff;
    const result=await run();
    assert.equal(result.status,'failed');
    assert.equal(calls.reads,1);
    assert.deepEqual(calls.writes.at(-1),['output',false]);
    assert.equal(result.outputStates[0].state,failOff?'unknown':'off');
    assert.equal(result.diagnostics.length,failOff?2:1);
    assert.match(result.diagnostics[0].hint.key,/响应时间/);
    assert.equal(result.diagnostics[0].node,'current');
    assert.deepEqual(decodeRecords(encodeRecords([runRecord('test','iv',result)]))[0].run.diagnostics,
      JSON.parse(JSON.stringify(result.diagnostics)));
  }
});
