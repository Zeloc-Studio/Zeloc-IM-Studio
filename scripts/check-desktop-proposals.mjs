import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const {outputFiles}=await build({stdin:{resolveDir:process.cwd(),contents:[
  'desktopProposals','driverPackages','workflowActions','workflowRunner','physicalWorkflow','workflow',
  'adapterRegistry','adapterSession','model','i18n','workflowCapabilities','extensions',
].map(file=>"export * from './src/"+file+"';").join('\n')},bundle:true,platform:'node',format:'cjs',write:false});
const mod={};
Function('module','require',outputFiles[0].text)(mod,createRequire(import.meta.url));
const {desktopRequest,prepareProposal,inspectDesktop,runSummary,utgSweepExample,applyDriverChange,planDriverChange,devices,
  executeWorkflow,reviewWorkflow,openWorkflow,translate,builtinAdapter,makeAdapterSession,workflowCapabilities,extensionExample}=mod.exports;
const t=k=>translate('zh-CN',k);
const utg={...devices.find(d=>d.kind==='generator'),vendor:'UNI-T',model:'UTG1022X',id:'utg',address:'COM25'};
const meter=devices.find(d=>d.kind==='dmm');
const other={...meter,id:'other',address:'COM22'};
const supply=devices.find(d=>d.kind==='supply');
const context={devices:[meter,other,utg,supply],extensions:[],language:'zh-CN',sessions:{connectionFor:()=>undefined},simulation:false};
const propose=(draft,bindings={},ctx=context)=>prepareProposal(desktopRequest.parse({type:'propose',draft,bindings}),ctx);
const runner=(flow,ctx,hardware)=>executeWorkflow(flow,ctx.devices,new AbortController().signal,()=>{},undefined,hardware);

test('桌面目录不发命令，最小读权限与实机授权独立',()=>{
  let calls=0;
  const ctx={...context,sessions:{connectionFor:()=>({identity:'fixture',status:'connected',readOnce:()=>calls++})}};
  const details=inspectDesktop({type:'inspect',deviceId:utg.id,catalog:true},ctx);
  assert.equal(calls,0);
  assert.equal(details.profiles[0].identity,'fixture');
  assert.equal(details.catalog.grantsControl,false);
  assert.equal(details.profiles[0].adaptation.deviceId,utg.id);
  assert.ok(!('commands' in details.profiles[0]));
  assert.throws(()=>inspectDesktop({type:'inspect',deviceId:'missing'},ctx));
  const mismatch=inspectDesktop({type:'inspect',deviceId:utg.id},{...context,sessions:{connectionFor:()=>({status:'connected',mappingMismatch:true,reading:1})}});
  assert.equal(mismatch.profiles[0].status,'identityMismatch');
  assert.equal(mismatch.profiles[0].cached,undefined);
  for(const bad of [{type:'approve'},{type:'stop'},{type:'read',command:'READ?'},{type:'propose',bindings:{},draft:{},ticket:'x'}])
    assert.equal(desktopRequest.safeParse(bad).success,false);
});

test('同型号多档案与双机模板要求显式绑定，草稿分配全新 ID',async()=>{
  assert.throws(()=>propose({template:'stability'}));
  assert.throws(()=>propose({template:'iv'},{meter:meter.id}));
  assert.throws(()=>propose({template:'iv'},{meter:supply.id,supply:meter.id}));
  const iv=propose({template:'iv'},{meter:other.id,supply:supply.id});
  assert.equal(iv.flow.nodes.find(n=>n.data.kind==='measure').data.device,other.id);
  assert.equal(iv.flow.nodes.find(n=>n.data.kind==='output').data.device,supply.id);
  assert.notEqual(propose({workflow:iv.flow}).id,iv.id);
  const preview=propose({template:'stability',edits:[{nodeId:'samples',parameters:{seconds:0.3,interval:100}}]},{meter:meter.id});
  const result=runSummary(await runner(preview.flow,context));
  assert.equal(result.physical,false);
  assert.equal(result.status,'completed');
  assert.equal(result.readings.samples.n,3);
  assert.ok(!('captures' in result));
  assert.throws(()=>propose({steps:[{preset:'scpi',parameters:{device:meter.id}}]}));
  assert.throws(()=>propose({steps:[{preset:'replay',parameters:{recordId:'old'}}]}));
});

test('AI 只能提议映射或插件，样例错误、写入和未知清单被拒绝',()=>{
  const req=patch=>prepareProposal(desktopRequest.parse({type:'driver',deviceId:utg.id,patch}),context);
  assert.equal(req(utgSweepExample).manifest.id,utgSweepExample.id);
  assert.equal(utg.adapter,undefined);
  assert.throws(()=>req({...utgSweepExample,samples:[]}));
  assert.throws(()=>req({...utgSweepExample,fields:[{...utgSweepExample.fields[0],write:'SWEEP {value}'}]}));
  const plugin=manifest=>prepareProposal({type:'plugin',manifest},context);
  assert.throws(()=>plugin({script:'bad'}));
  assert.equal(plugin(JSON.parse(extensionExample('workflow'))).type,'plugin');
  assert.equal(context.extensions.length,0);
});

test('安装后的扩展字段沿用同一会话和单位，模拟使用样例，内置查询独立执行，身份变动使票据失效', async()=>{
  const store=new Map();
  globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
  const d={...utg};
  applyDriverChange(d,undefined,planDriverChange(d,utgSweepExample),(_,adapter)=>{d.adapter=adapter;return true});
  const sent=[];
  const send=async(command,query)=>{sent.push(command);assert.equal(query,true);return command.endsWith(':WAV?')?'SIN':command.includes('SWE')?'321':'1234'};
  const run=(_,fn)=>fn(send);
  const mapping=makeAdapterSession(d.adapter,'exact',true,run);
  mapping.base=makeAdapterSession(builtinAdapter(d),'exact',false,run);
  const c={mapping,identity:'UNI-T,UTG1022X,fixture,1',connectionId:12,resource:d.address,status:'connected',simulation:false};
  let released=0;
  const sessions={connectionFor:()=>c,reserveWorkflow:()=>({connectionFor:()=>c,release:()=>released++})};
  const ctx={...context,devices:[d],sessions};
  const action=feature=>({preset:'read',parameters:{device:d.id,channel:'CH2',feature}});
  const draft=propose({steps:[action('driver.sweepStart'),action('frequency')]},{},ctx);
  assert.equal(workflowCapabilities(draft.flow.nodes,[d])[0].fields[0].status,'declared');
  const preview=await runner(draft.flow,ctx);
  assert.equal(preview.points[0].value,1000);
  const review=reviewWorkflow(draft.flow,[d],sessions,t);
  assert.ok(review.plan,review.error);
  assert.ok(review.plan.changes[0].includes(':CHAN2:SWE:FREQ:STAR?'));
  assert.deepEqual(sent,[]);
  const result=await runner(draft.flow,ctx,openWorkflow(draft.flow,[d],sessions,review.plan.ticket,t));
  assert.equal(result.status,'completed',JSON.stringify(result.log));
  assert.deepEqual(result.points.map(p=>[p.value,p.unit]),[[321,'Hz'],[1234,'Hz']]);
  assert.deepEqual(sent,[':CHAN2:SWE:FREQ:STAR?',':CHAN2:BASE:WAV?',':CHAN2:BASE:FREQ?']);
  assert.equal(released,1);
  c.connectionId++;
  assert.throws(()=>openWorkflow(draft.flow,[d],sessions,review.plan.ticket,t));
  c.identity='UNI-T,OTHER,fixture,1';
  assert.ok(reviewWorkflow(draft.flow,[d],sessions,t).error);
  c.identity='UNI-T,UTG1022X,fixture,1';
  store.clear();
  assert.ok(reviewWorkflow(draft.flow,[d],sessions,t).error);
  assert.equal(sent.length,3);
});

test('换用同型号另一台万用表只改变绑定，断线后不能使用上一台的预检',()=>{
  const bind=d=>propose({template:'stability'},{meter:d.id}).flow;
  const a=bind(meter), b=bind(other);
  const refs=flow=>flow.nodes.flatMap(n=>'device' in n.data?[n.data.device]:[]);
  assert.deepEqual([...new Set(refs(a))],[meter.id]);
  assert.deepEqual([...new Set(refs(b))],[other.id]);
  const view=d=>({identity:d.identity,connectionId:1,status:'connected',simulation:false,
    resource:d.address,readOnce:async()=>{throw new Error('不应发命令')},meterSettings:{read:async()=>{throw new Error('不应发命令')}}});
  const online={connectionFor:view};
  const review=reviewWorkflow(a,context.devices,online,t);
  assert.ok(review.plan,review.error);
  assert.ok(reviewWorkflow(b,context.devices,online,t).plan);
  assert.throws(()=>openWorkflow(b,context.devices,{...online,reserveWorkflow(){assert.fail('不应预约')}},review.plan.ticket,t),/实机参数或连接已变化/);
  assert.ok(reviewWorkflow(a,context.devices,{connectionFor:d=>d.id===other.id?view(d):undefined},t).error);
  assert.deepEqual([...new Set(refs(a))],[meter.id]);
});
