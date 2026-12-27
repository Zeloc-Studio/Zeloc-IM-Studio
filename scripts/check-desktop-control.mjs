import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
const {outputFiles}=await build({stdin:{resolveDir:process.cwd(),contents:[
  'desktopWorkspace','desktopProposals','desktopPluginControl','desktopPluginTools','model'
].map(k=>"export * from './src/"+k+"';").join('\n')},bundle:true,write:false,platform:'node',format:'cjs'});
const mod={};
Function('module','require',outputFiles[0].text)(mod,createRequire(import.meta.url));
const {workspaceCall,runPluginTool,prepareProposal,desktopRequest,devices,currentPluginControl}=mod.exports;
const parse=data=>desktopRequest.parse(data);
const manifest=runPluginTool({action:'create',category:'panel'},[]).manifest;
manifest.contributions[0].contribution.actions.push({label:'Change to DCV',command:'SENS:FUNC "VOLT:DC"',reply:'SIM'});
const entry={manifest,enabled:true};
const meter=devices.find(d=>d.id==='keithley');
const call={type:'pluginManage',action:'invoke',id:manifest.id,item:manifest.id+':diagnostics',index:1,deviceId:meter.id};
function context(simulation=false){
  const view={connectionId:1,identity:meter.identity,status:'connected',simulation:false,resource:meter.address};
  return {devices,extensions:[entry],language:'zh-CN',simulation,view,sessions:{connectionFor:()=>view}};
}
test('只调用安装清单中已启用的面板动作，模拟应答仅在模拟环境使用',()=>{
  const ctx=context(),p=prepareProposal(parse(call),ctx);
  assert.equal(p.reply,undefined);
  assert.equal(p.command,'SENS:FUNC "VOLT:DC"');
  assert.ok(currentPluginControl(p,ctx));
  const vendorSuffix=context();
  vendorSuffix.view.identity='KEITHLEY INSTRUMENTS, INC.,MODEL DMM6500,000,1.1';
  assert.equal(prepareProposal(parse(call),vendorSuffix).command,p.command);
  vendorSuffix.view.identity='KEITHLEY INSTRUMENTS, INC.,MODEL 2000,000,1.1';
  assert.throws(()=>prepareProposal(parse(call),vendorSuffix));
  const sim=context(true);
  sim.sessions.connectionFor=()=>assert.fail('不应访问实机会话');
  assert.equal(prepareProposal(parse(call),sim).reply,'SIM');
  assert.equal(currentPluginControl(p,sim),false);
  assert.throws(()=>parse({...call,command:'*IDN?'}));
  assert.throws(()=>prepareProposal(parse({...call,index:5}),ctx));
  assert.throws(()=>prepareProposal(parse({...call,deviceId:'agilent'}),ctx));
  ctx.extensions=[{...entry,enabled:false}];
  assert.throws(()=>prepareProposal(parse(call),ctx));
  assert.equal(currentPluginControl(p,ctx),false);
});
test('重连、实物不符、同型号另一份档案和卸载均不会沿用插件批准',()=>{
  const ctx=context(),p=prepareProposal(parse(call),ctx);
  ctx.view.connectionId++;
  assert.equal(currentPluginControl(p,ctx),false);
  ctx.view.identity='KEITHLEY INSTRUMENTS,MODEL DMM6501,s,1';
  assert.throws(()=>prepareProposal(parse(call),ctx));
  ctx.view.identity=meter.identity;
  ctx.devices=[{...meter,id:'second',address:'USB1'}];
  assert.equal(currentPluginControl(p,ctx),false);
  ctx.extensions=[];
  assert.throws(()=>prepareProposal(parse(call),ctx));
});
test('插件控件插入目标需匹配版本且不能作为面板命令，旧版本不存在时禁止回退',()=>{
  const ctx=context();
  ctx.readTarget=()=>({name:'Demo',revision:'r1'});
  const req={type:'pluginManage',action:'add',id:manifest.id,item:manifest.id+':rms',target:'w1',revision:'r1'};
  const p=prepareProposal(parse(req),ctx);
  assert.equal(currentPluginControl(p,ctx),true);
  ctx.readTarget=()=>({name:'Demo',revision:'r2'});
  assert.equal(currentPluginControl(p,ctx),false);
  assert.throws(()=>prepareProposal(parse({...call,item:req.item}),ctx));
  assert.throws(()=>prepareProposal(parse({type:'pluginManage',action:'rollback',id:manifest.id}),ctx));
});
test('工作区授权按环境分开，不用模拟档位代表实机，不操作手动流程',()=>{
  const calls=[], owned={};
  const ctx={simulation:false,editing:false,follow:false,stillGranted:()=>true,
    directCommand:(id,command,valid)=>{calls.push([id,command,valid()]);return {ok:true}},
    startStored:(flow,revision,debug)=>{calls.push([flow.id,revision,debug]);return {ok:true}},
    adapter:{
    apply:(a,follow)=>{calls.push([a.type,follow]);return {ok:true,data:{}}},
    read:()=>({ok:true,data:{online:true,readings:[1],channels:[{setting:1}],workflow:{id:'w'},runRevision:'live',revision:'r'}})}};
  const work=body=>workspaceCall(parse({type:'workspace',...body}),ctx,owned);
  assert.equal(work({read:{scope:'device',id:'k'}}).data.readings,undefined);
  assert.equal(work({read:{scope:'overview'}}).data.followAiActions,false);
  for(const describe of ['read',...work({read:{scope:'overview'}}).data.actions]) assert.ok(work({describe}).data.schema.properties);
  assert.equal(work({describe:'device.command'}).ok,true);
  const action={type:'device.command',id:'k',revision:'r',command:'*IDN?'};
  assert.equal(work({action:{...action,revision:'old'}}).code,'stale');
  assert.equal(work({action}).ok,true);
  const start={type:'workflow.start',id:'w',revision:'r',runRevision:'live'};
  assert.equal(work({action:{...start,runRevision:'old'}}).code,'stale');
  assert.equal(work({action:start}).ok,true);
  assert.equal(work({action:{type:'plugin.enable',id:'k',revision:'r',enabled:true}}).ok,true);
  assert.equal(work({action:{type:'workbench.add',name:'demo'}}).ok,true);
  assert.deepEqual(calls,[['k','*IDN?',true],['w','r',false],['plugin.enable',false],['workbench.add',false]]);
  ctx.simulation=true;
  assert.equal(work({action}).ok,true);
  assert.equal(work({action:{type:'workflow.control',control:'stop',id:'w',revision:'r'}}).code,'not_owner');
  ctx.editing=true;
  assert.equal(work({action}).code,'human_editing');
  ctx.stillGranted=()=>false;
  assert.equal(work({action}).code,'closed');
  assert.throws(()=>work({action,read:{}}));
  assert.throws(()=>work({}));
});
