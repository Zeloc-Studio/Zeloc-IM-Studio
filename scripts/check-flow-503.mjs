import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';

const {outputFiles} = await build({
  stdin:{resolveDir:process.cwd(),contents:['model','workflowRunner','workflowCommunication','workflowVirtual',
    'physicalWorkflow','workflowSequence','desktopProposals','desktopExecution','aiWorkflowDraft']
    .map(f=>"export * from './src/"+f+".ts';").join('\n')},
  bundle:true,platform:'node',format:'cjs',write:false,
});
const mod={};
Function('module','require',outputFiles[0].text)(mod,createRequire(import.meta.url));
const {devices,executeWorkflow,isolatedWorkflowState,linkDefaults,planSequence,newCall,executeSequence,
  reviewWorkflow,openWorkflow,prepareProposal,executeAuthorizedFlow,workflowCatalog}=mod.exports;
const t=k=>k;
const [ag,hp,ps,scope,gen]=devices;
const io=(link,d,command,fields={})=>({...linkDefaults(link,d?.id),command,...fields});
const query=(d,command)=>io('query',d,command,{decode:'number'});
const write=(d,command)=>io('write',d,command);
const flow=(...steps)=>{
  const nodes=[{kind:'start'},...steps,{kind:'end'}].map((data,i)=>({data,id:'n'+i,position:{x:i*220,y:0}}));
  return {id:'trial',version:1,nodes,edges:nodes.slice(1).map((n,i)=>({id:'e'+i,source:nodes[i].id,target:n.id}))};
};
const run=(f,state,profiles=devices,hardware)=>executeWorkflow(f,profiles,new AbortController().signal,()=>{},undefined,hardware,[],state);
const done=r=>assert.equal(r.status,'completed',JSON.stringify(r.log));
const power=(channel,voltage)=>({kind:'output',device:ps.id,channel,voltage,limit:1,enabled:true});
const action=(d,operation,feature,value=1,channel='CH1')=>({kind:'action',device:d.id,feature,operation,
  channel,value,min:0,max:1,interval:200,timeout:1000});

test('2231A 标准输出、旧命令和通用查询共用设置，退出只关断受管通道，拒绝 CH3 过压',async()=>{
  const s=isolatedWorkflowState();
  s.changeSetting(ps,{...s.getSetting(ps,'CH2'),output:true,voltage:2.25});
  const r=await run(flow(power('CH1',2.345),query(ps,'MEAS:VOLT?'),{kind:'scpi',device:ps.id,command:'MEAS:VOLT?'}),s);
  done(r);
  assert.equal(r.physical,false);
  assert.equal(r.points[0].value,2.345);
  assert.equal(Number(r.nodeDetails.n3.reply),2.345);
  assert.equal(s.getSetting(ps).output,false);
  assert.equal(s.getSetting(ps).voltage,2.345);
  assert.equal(s.getSetting(ps,'CH2').output,true);
  assert.equal((await run(flow(power('CH3',8)),s)).status,'failed');
  assert.notEqual(s.getSetting(ps,'CH3').voltage,8);
});

test('通用写入由标准动作回读，不猜测关断操作，未知写入不能用示例代替',async()=>{
  const s=isolatedWorkflowState();
  const f=flow(write(ps,'VOLT 2.345'),write(ps,'CHAN:OUTP ON'),action(ps,'read','setVoltage'),query(ps,'MEAS:VOLT?'));
  const r=await run(f,s);
  done(r);assert.deepEqual(r.points.map(p=>p.value),[2.345,2.345]);assert.equal(s.getSetting(ps).output,true);
  const bad=await run(flow({...write(ps,'BAD:PARAM 5'),mock:'OK'}),s);
  assert.equal(bad.status,'failed');assert.equal(s.getSetting(ps).voltage,2.345);
  const legacy=await run(flow({kind:'scpi',device:ps.id,command:'VOLT 3'},query(ps,'VOLT?')),s);
  done(legacy);assert.equal(legacy.points[0].value,3);
});

test('34401A 与 DMM6500 的 NPLC 受设备档案约束，标准动作和命令互通',async()=>{
  for(const [d,n] of [[ag,0.2],[hp,5]]){
    const s=isolatedWorkflowState();
    const r=await run(flow(action(d,'set','dcVoltageNplc',n),query(d,'VOLT:DC:NPLC?')),s);
    done(r);assert.equal(r.points.at(-1).value,n);
    const bad=await run(flow(action(d,'set','dcVoltageNplc',d===ag?5:0.2)),s);
    assert.equal(bad.status,'failed');assert.equal(s.getSetting(d).nplc,n);
  }
});

test('四类虚拟 IVI 属性读写映射同一状态，未知属性不得伪造',async()=>{
  for(const [d,iviClass,key,value,observe] of [
    [ps,'IviDCPwr','VOLTAGE_LEVEL',3,(s,d)=>s.getSetting(d).voltage],
    [scope,'IviScope','HORZ_TIME_PER_RECORD',0.01,(s,d)=>s.getScope(d).scale/100],
    [gen,'IviFgen','FUNC_FREQUENCY',2000,(s,d)=>s.getSetting(d).frequency*1000],
    [ag,'IviDmm','FUNCTION',2,(s,d)=>s.getSetting(d).mode==='交流电压'?2:0],
  ]){
    const v={...d,iviClass,iviLogicalName:'fixture'};
    const s=isolatedWorkflowState();
    const r=await run(flow(io('ivi-write',v,key,{body:String(value)}),io('ivi-read',v,key,{decode:'number'})),s,[v]);
    done(r);assert.equal(r.points[0].value,value);assert.equal(observe(s,v),value);
    assert.equal((await run(flow(io('ivi-read',v,'MISSING',{mock:'123'})),s,[v])).status,'failed');
  }
});

test('两台信号源与显式 CH2 绑定共用时基和测频，停用通道不能继续造帧',async()=>{
  const s=isolatedWorkflowState(),other={...gen,id:'second'};
  s.changeSetting(other,{...s.getSetting(other,'CH2'),output:true,frequency:1.5});
  s.changeScope(scope,{...s.getScope(scope),source:{id:other.id,channel:'CH2'}});
  const profiles=[gen,other,scope];
  const r=await run(flow(action(scope,'set','timebase',0.001),action(scope,'sample','scopeFrequency')),s,profiles);
  done(r);assert.equal(s.getScope(scope).scale,1);assert.equal(r.points.at(-1).value,1500);
  s.changeScope(scope,{...s.getScope(scope),channels:[false,true,true,true]});
  assert.equal((await run(flow(action(scope,'waveform','waveform')),s,profiles)).status,'failed');
});

test('模拟文件仅本次可读，列表和二进制块保存完整序列，HTTP 没有示例时失败',async()=>{
  const file='sample.csv';
  const read=io('read',null,file,{decode:'list',intervalMs:10});
  const r=await run(flow(io('write-file',null,file,{body:'1,2,3'}),read,io('block',hp,'TRACE?',{mock:'0100ff',intervalMs:20})));
  done(r);assert.deepEqual(r.points.map(p=>p.value),[1,2,3,1,0,255]);assert.equal(r.points.at(-1).seconds,0.04);
  assert.equal((await run(flow(read))).status,'failed');
  assert.equal((await run(flow(io('get',null,'https://example.invalid/')))).status,'failed');
});

test('子流程同一档案有序复用，跨阶段查询能看见上一阶段命令',async()=>{
  const a=flow(write(ps,'VOLT 2.345')),b={...flow(query(ps,'VOLT?')),id:'read'};
  const program={id:'sequence',name:'fixture',stages:[[newCall(a.id),newCall(b.id)],[newCall(b.id)]]};
  const {plan}=planSequence(program,[a,b],devices,[],t,false);
  assert.equal(plan.stages[0][1].after[0],program.stages[0][0].id);
  const s=isolatedWorkflowState();
  const r=await executeSequence(plan,devices,[],new AbortController().signal,t,()=>{},undefined,s);
  done(r);assert.deepEqual(r.points.map(p=>p.value),[2.345,2.345]);assert.equal(s.getSetting(ps).voltage,2.345);
});

test('实机预检标出直接写入的收尾边界，不能与同设备受管输出混用，实机绝不修改虚拟面板',async()=>{
  const calls=[];
  const view={status:'connected',simulation:false,identity:ps.identity,connectionId:1,resource:'fixture',
    exchangeText:async(cmd,query)=>{calls.push(cmd);return query?'3.25':'';}};
  const sessions={connectionFor:()=>view,reserveWorkflow:()=>({...sessions,release(){}})};
  const f=flow(write(ps,'VOLT 3.25'),query(ps,'VOLT?'));
  const check=reviewWorkflow(f,[ps],sessions,t);
  assert.equal(check.plan.directWrites,true);
  assert.deepEqual(calls,[]);
  assert.ok(reviewWorkflow(flow(write(ps,'VOLT 3.25'),power('CH1',2.5)),[ps],sessions,t).error);
  const state=new Proxy({},{get:assert.fail});
  const r=await run(f,state,[ps],openWorkflow(f,[ps],sessions,check.plan.ticket,t));
  done(r);assert.equal(r.physical,true);assert.equal(r.points[0].value,3.25);
  assert.deepEqual(calls,['VOLT 3.25','VOLT?']);
  assert.ok(r.log.at(-1).text.key.includes('通用写入'));
});

test('桌面 AI 可构建通用通信节点，实机预跑与共享状态隔离，缺失应答阻止正式执行',async()=>{
  const initial=isolatedWorkflowState();
  const ctx={devices:[ps],extensions:[],language:'zh-CN',simulation:false};
  const mock=workflowCatalog([ps],[],'en').presets;
  assert.equal(mock.find(n=>n.id==='io-write').scope,'local');
  const {flow:f}=prepareProposal({type:'propose',bindings:{},draft:{steps:[
    {preset:'io-write',parameters:{device:ps.id,command:'VOLT 3.25'}},
    {preset:'io-query',parameters:{device:ps.id,command:'VOLT?',decode:'number'}},
  ]}},ctx);
  let started=0;
  const local={review:()=>({plan:{ticket:'ok'}}),start:()=>{started++;return true;}};
  const op={flow:f,context:()=>({...ctx,local}),signal:new AbortController().signal,debug:false,active:()=>true,unchanged:()=>true,
    onFailure:assert.fail,onStart:r=>{done(r);assert.equal(r.physical,false);assert.equal(r.points[0].value,3.25);}};
  await executeAuthorizedFlow(op);assert.equal(started,1);assert.equal(initial.getSetting(ps).voltage,5);
  let failed=false;
  await executeAuthorizedFlow({...op,flow:flow(io('get',null,'https://example.invalid/')),onFailure:()=>{failed=true}});
  assert.equal(started,1);assert.ok(failed);
});
