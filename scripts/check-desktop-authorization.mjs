import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const {outputFiles}=await build({stdin:{resolveDir:process.cwd(),contents:[
  'desktopExecution','desktopProposals','driverPackages','workflowActions','workflowRunner','physicalWorkflow','workflow',
  'adapterRegistry','adapterSession','model','i18n','workflowCapabilities','extensions',
].map(file=>"export * from './src/"+file+"';").join('\n')},bundle:true,platform:'node',format:'cjs',write:false});
const mod={};
Function('module','require',outputFiles[0].text)(mod,createRequire(import.meta.url));
const {desktopAccessMs,grantActive,executeAuthorizedFlow,desktopRequest,prepareProposal,devices}=mod.exports;
const supply=devices.find(d=>d.kind==='supply');
const context={devices:[supply],extensions:[],language:'zh-CN',sessions:{connectionFor:()=>undefined},simulation:false};
const draft={steps:[{preset:'read',parameters:{device:supply.id,channel:'CH1',feature:'setVoltage'}}]};
const {flow}=prepareProposal(desktopRequest.parse({type:'propose',draft,bindings:{supply:supply.id}}),context);

test('授权一天固定到期，旧会话及跨环境无效',()=>{
  assert.equal(desktopAccessMs,86400000);
  const now=Date.now;
  try {
    const expires=now()+desktopAccessMs;
    Date.now=()=>expires-1;
    assert.ok(grantActive(7,7,expires,false,false));
    assert.ok(!grantActive(7,8,expires,false,false));
    assert.ok(!grantActive(7,7,expires,true,false));
    Date.now=()=>expires;
    assert.ok(!grantActive(7,7,expires,false,false));
  } finally {Date.now=now}
});

function run(simulation,change=''){
  let live=true, reviews=0;
  const controller=new AbortController(), calls=[];
  const local={
    review:()=>({plan:{ticket:++reviews===2 && change==='reconnect'?'new':'original'}}),
    start:(target,debug,source,ticket,valid)=>{
      assert.ok(valid());
      calls.push([target.id,debug,source,ticket]);
      return true;
    },
  };
  const promise=executeAuthorizedFlow({
    flow,debug:false,signal:controller.signal,context:()=>({...context,simulation,local}),
    active:()=>live,unchanged:()=>change!=='edit',
    onFailure:detail=>calls.push(['failed',detail]),
    onStart:preview=>calls.push(['started',preview?.status]),
  });
  if(change==='revoke') live=false;
  if(change==='stop') controller.abort();
  return promise.then(()=>({reviews,calls}));
}
test('模拟直接执行，实机自动预跑并核对后只启动一次',async()=>{
  assert.deepEqual(await run(true),{reviews:0,calls:[[flow.id,false,'ai',undefined],['started',undefined]]});
  assert.deepEqual(await run(false),{reviews:2,calls:[[flow.id,false,'ai','original'],['started','completed']]});
});
test('预跑时撤销、停止、重连、修改流程均不下发',async()=>{
  assert.deepEqual((await run(false,'revoke')).calls,[]);
  for(const change of ['stop','reconnect','edit']){
    const {calls}=await run(false,change);
    assert.equal(calls.length,1);
    assert.equal(calls[0][0],'failed');
  }
});
