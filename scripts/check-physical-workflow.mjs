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
const { devices,createWorkflow,reviewWorkflow,executeWorkflow,createWorkflowDebugger,encodeRecords,decodeRecords,runRecord,translate } = m.exports;
const pair = devices.filter(d=>['34401A','2231A-30-3'].includes(d.model));
const t = key => translate('en', key);
const offline = {connectionFor:()=>undefined};

test('未连接和未审核的原始 SCPI 均不能启动实机流程', () => {
  const flow = createWorkflow(pair, 'iv');
  assert.match(reviewWorkflow(flow,pair,offline,t).error,/Connect/);
  const simple = createWorkflow(pair);
  simple.nodes.splice(1,0,{ id:'raw',position:{x:0,y:0},data:{kind:'scpi',device:pair[0].id,command:'*IDN?'} });
  const [a,b,c]=simple.nodes;
  simple.edges=[{id:'a',source:a.id,target:b.id},{id:'b',source:b.id,target:c.id}];
  assert.match(reviewWorkflow(simple,pair,offline,t).error,/Raw commands/);
});

function fixture() {
  const flow = createWorkflow(pair,'iv');
  flow.nodes.find(n=>n.data.kind==='wait').data.ms=0;
  const abort = new AbortController();
  const debug = createWorkflowDebugger([],false);
  let closed=0, reads=0;
  const io = {instruments:['Meter A','Supply B'], async prepare(){},async apply(){},
    async measure(){return ++reads / 100;}, async voltage(){return 0.125;}, async close(){closed++;}};
  return { flow,abort,debug,io,run:update=>executeWorkflow(flow,pair,abort.signal,update,debug,io),
    state:()=>[closed,reads] };
}

test('普通运行暂停、单步及继续，归档保留实测身份和数据',async()=>{
  const f=fixture();
  let pauses=0;
  const run=await f.run(snapshot=>{
    if (snapshot.paused) {
      pauses++;
      queueMicrotask(()=>f.debug.resume(pauses===1));
    } else if(snapshot.points.length===1 && !pauses) f.debug.pause();
  });
  assert.equal(run.status,'completed');
  assert.equal(pauses,2);
  assert.deepEqual(f.state(),[1,21]);
  const saved=decodeRecords(encodeRecords([runRecord('run','IV',run)]))[0].run;
  assert.equal(saved.physical,true);
  assert.deepEqual(saved.instruments,f.io.instruments);
  assert.equal(saved.points.length,21);
  assert.equal(saved.points[0].voltage,0.125);
});

test('在暂停点停止，不再执行后续激励且只收尾一次',async()=>{
  const f=fixture();
  f.debug.pause();
  const run=await f.run(snapshot=>{if(snapshot.paused) f.abort.abort();});
  assert.equal(run.status,'stopped');
  assert.deepEqual(f.state(),[1,0]);
});

test('实机预读拒绝时不下发输出，关断失败标志可持久化',async()=>{
  const f=fixture();
  let writes=0;
  f.io.prepare=async()=>{throw Error('mode mismatch');};
  f.io.apply=async()=>{writes++;};
  f.io.close=async()=>{throw Error('restore');};
  const run=await f.run(()=>{});
  assert.equal(run.status,'failed');
  assert.equal(writes,0);
  assert.equal(run.log.at(-1).detail,'Error: restore');
  assert.equal(decodeRecords(encodeRecords([runRecord('id','test',run)]))[0].run.cleanupFailed,true);
});

test('重新绑定只修改相应设备、输出开关和测量来源，保留模板原值',()=>{
  for (const template of ['iv','bode']) {
    const flow=createWorkflow(devices,template);
    const before=JSON.stringify(flow);
    const slots=m.exports.instrumentSlots(flow,devices);
    assert.equal(slots.size,2);
    const changes=new Map([...slots].map(([id,kind])=>[id,'active-'+kind]));
    const updated=m.exports.bindInstruments(flow,changes);
    assert.equal(JSON.stringify(flow),before);
    assert.deepEqual(updated.edges,flow.edges);
    for (const {data} of updated.nodes) {
      if ('device' in data) assert.match(data.device,/^active-/);
      if (data.kind==='capture') assert.equal(data.generator,'active-generator');
      if (data.kind==='measure') assert.equal(data.source,'active-supply');
    }
  }
});
