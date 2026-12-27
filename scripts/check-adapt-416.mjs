import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin:{resolveDir:process.cwd(),contents:[
    'desktopAdapt','driverPackages','adapterRegistry','workflowActions',
  ].map(name => "export * from './src/" + name + "';").join('\n')},
  bundle:true,platform:'node',format:'cjs',write:false,
});
const mod = {};
Function('module','require',outputFiles[0].text)(mod,createRequire(import.meta.url));
const { adaptRequest, runAdapt, driverHistory, applyDriverChange, planDriverChange, extraReadings, utgSweepExample } = mod.exports;
const gen = {id:'lab-gen-a',kind:'generator',vendor:'UNI-T',model:'UTG1022X',address:'COM12'};
const twin = {...gen,id:'lab-gen-b',address:'COM13'};
const meter = {id:'lab-meter',kind:'dmm',vendor:'CUSTOM',model:'Fixture-A',address:'COM14'};
const source = i => ({
  manual:'UTG1000X Programming Manual',page:'22–23',field:utgSweepExample.fields[i],
  samples:utgSweepExample.samples.filter(s => s.key === utgSweepExample.fields[i].key)
    .map(({response,expected})=>({response,expected})),
});
const params = patch => ({packageId:patch.id,version:patch.version});
function lab(device=gen) {
  const values = new Map(), sends=[];
  globalThis.localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  let view;
  const ctx={devices:[device,twin],language:'zh-CN',simulation:false,sessions:{connectionFor:()=>view}};
  const actions={
    stillGranted:()=>true,
    directCommand:async(id,command,grant,generation)=>{
      sends.push([id,command,grant(),generation]);
      return {ok:true,data:{operation:'query',reply:{physical:true,response:'1.234e+3'}}};
    },
    apply:(target,adapter)=>{
      assert.equal(target,ctx.devices[0]);
      ctx.devices[0]={...target,adapter};
      return true;
    },
  };
  const job=(action,data={})=>runAdapt(adaptRequest.parse({type:'adapt',action,deviceId:device.id,...data}),ctx,actions);
  const install=patch=>{
    const target=ctx.devices[0], history=driverHistory(target);
    applyDriverChange(target,history,planDriverChange(target,patch,history),actions.apply);
  };
  const connect=(patch={})=>view={identity:'UNI-T,UTG1022X,fixture,1',status:'connected',simulation:false,
    connectionId:109,mapping:{custom:true,match:'exact',adapter:ctx.devices[0].adapter},...patch};
  return {job,install,connect,actions,ctx,sends};
}

test('诊断只读状态，分别解释连接、前置条件和能力缺口',async()=>{
  const {job,connect,sends,ctx}=lab();
  for(const [error,reason] of [
    ['SERIAL_BUSY: com','in_use'],['VI_ERROR_TMO','timeout'],['-410 Query interrupted','incomplete'],
    ['backend not installed','driver'],['PyVISA-py USB no device','pyusb'],['session_lost','lost'],
  ]){
    connect({status:'error',error});
    const r=await job('diagnose',{feature:'sweep'});
    assert.deepEqual(r.hints.map(h=>h.code),[reason,'unmapped']);
    assert.equal(r.sent,false);
  }
  connect({mappingMismatch:true});
  assert.equal((await job('diagnose')).hints[0].code,'identity');
  connect();
  ctx.language='en';
  const report=await job('diagnose',{feature:'frequency',channel:3});
  assert.ok(report.feature.readRequires.waveform.includes('SIN'));
  assert.equal(report.hints[1].code,'conditional');
  assert.match(report.hints[1].advice,/settings/);
  assert.equal((await job('diagnose',{feature:'unknown'})).hints[0].code,'unknown');
  assert.equal(sends.length,0);
});

test('根据手册样例生成增量，覆盖未映射电表与内置信号源，预览不改动档案',async()=>{
  const {job,install,ctx}=lab(meter);
  const evidence={manual:'Offline fixture',page:'2',field:{key:'precision',query:'CONF:PREC?',type:'number'},
    samples:[{response:'0.01',expected:0.01},{response:'1E-3',expected:0.001}]};
  assert.equal((await job('draft',{evidence})).code,'driver_rejected');
  const result=await job('draft',{evidence:{...evidence,channels:1,manufacturers:['CUSTOM']}});
  assert.equal(result.ok,true);
  assert.deepEqual(result.diff.added,['precision']);
  assert.equal(result.replay[1].value,0.001);
  assert.equal(driverHistory(ctx.devices[0]),undefined);
  const check=await job('check',{patch:result.patch});
  assert.deepEqual(check.diff,result.diff);
  install(result.patch);
  const replaced={...result.patch,version:'1.0.1',manufacturers:['unrelated']};
  assert.equal((await job('check',{patch:replaced})).code,'driver_rejected');
  assert.equal(extraReadings(ctx.devices[0])[0].key,'driver.precision');
  assert.equal((await job('diagnose',{deviceId:twin.id})).installed,undefined);
});

test('拒绝副作用命令、缺失证据、混合参数、解析错误与重复字段',async()=>{
  const {job,install}=lab();
  const ev=source(0);
  for (const extra of [{manual:''},{page:''},{samples:[]},{field:{...ev.field,query:'TRIG?'}},
    {field:{...ev.field,query:'FREQ?;OUTP 1'}},{field:{...ev.field,write:'OUTP {value}'}}]){
    assert.throws(()=>job('draft',{evidence:{...ev,...extra}}));
  }
  assert.throws(()=>job('verify',{feature:'sweepStart'}));
  assert.throws(()=>job('remove',{...params(utgSweepExample),patch:{}}));
  assert.equal((await job('draft',{evidence:{...ev,samples:[{response:'123',expected:0}]}})).ok,false);
  install(utgSweepExample);
  assert.equal((await job('draft',{evidence:ev})).ok,false);
});

test('增量升级保留旧字段，回退和卸载检查包 ID、版本、连接及当前映射',async()=>{
  const {job,install,ctx,connect,sends}=lab();
  const first=await job('draft',{evidence:source(0)});
  install(first.patch);
  assert.equal((await job('rollback',params(first.patch))).code,'no_previous_version');
  const second=await job('draft',{evidence:source(1)});
  assert.equal(second.patch.version,'1.0.1');
  assert.equal(second.patch.id,first.patch.id);
  assert.deepEqual(second.diff,{added:['sweepStop'],removed:[],changed:[]});
  install(second.patch);
  assert.equal((await job('diagnose')).installed.rollbackVersion,'1.0.0');
  assert.equal((await job('rollback',params(first.patch))).code,'stale');
  assert.equal((await job('remove',{...params(second.patch),packageId:'other'})).code,'stale');
  connect();
  assert.equal((await job('rollback',params(second.patch))).code,'disconnect_first');
  connect({status:'offline'});
  assert.equal((await job('rollback',params(second.patch))).version,'1.0.0');
  assert.ok((await job('remove',params(first.patch))).ok);
  assert.equal(ctx.devices[0].adapter,undefined);
  assert.equal(driverHistory(ctx.devices[0]),undefined);
  install(first.patch);
  ctx.devices[0]={...ctx.devices[0],adapter:{...ctx.devices[0].adapter,source:'manually edited'}};
  assert.equal((await job('remove',params(first.patch))).code,'profile_changed');
  assert.equal((await job('diagnose')).canExtend,false);
  localStorage.setItem('labdeck.v1.driverPackage:'+gen.id,'invalid');
  assert.equal((await job('diagnose')).hints[1].code,'driver_locked');
  assert.deepEqual(sends,[]);
});

test('单条实机验证按档案、身份、通道和会话发送，拒绝混用模拟应答和重发',async()=>{
  const {job,install,ctx,connect,actions,sends}=lab();
  install(utgSweepExample);
  const request={...params(utgSweepExample),feature:'driver.sweepStart',channel:2};
  assert.equal((await job('verify',request)).code,'session_lost');
  connect();
  ctx.simulation=true;
  assert.equal((await job('verify',request)).code,'wrong_environment');
  ctx.simulation=false;
  assert.equal((await job('verify',{...request,deviceId:twin.id})).code,'not_installed');
  assert.equal((await job('verify',{...request,feature:'frequency'})).code,'missing_field');
  assert.equal((await job('verify',{...request,channel:3})).code,'invalid_channel');
  connect({identity:'UNI-T,UTG1000X,fixture,1'});
  assert.equal((await job('verify',request)).code,'identity_mismatch');
  connect({workflowBusy:true});
  assert.equal((await job('verify',request)).code,'busy');
  connect();
  const answer=await job('verify',request);
  assert.deepEqual(sends,[[gen.id,':CHAN2:SWE:FREQ:STAR?',true,109]]);
  assert.equal(answer.value,1234);
  assert.equal(answer.workflowFeature,request.feature);
  actions.directCommand=async()=>({ok:true,data:{operation:'query',reply:{physical:true,response:'N/A'}}});
  assert.equal((await job('verify',request)).code,'parse_failed');
  actions.directCommand=async()=>{actions.stillGranted=()=>false;return {ok:true}};
  assert.equal((await job('verify',request)).code,'closed');
  assert.equal((await job('diagnose')).code,'closed');
});
