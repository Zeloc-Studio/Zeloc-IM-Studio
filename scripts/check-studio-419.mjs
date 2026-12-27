import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
const {outputFiles}=await build({stdin:{resolveDir:process.cwd(),contents:
  ['workflow','workflowCommunication','workflowRunner','physicalWorkflow','stability','batchScpi','resourceHub','model']
  .map(name=>"export * from './src/"+name+"';").join('\n')},bundle:true,platform:'node',format:'cjs',write:false});
const lib={};
Function('module','require',outputFiles[0].text)(lib,createRequire(import.meta.url));
const {StabilityWindow,stabilityStats,runBatch,newRow,detectedEndpoints,linkDefaults,decodedValues,validLink,
  dataOutput,executeWorkflow,reviewWorkflow,openWorkflow,devices}=lib.exports;
test('相同读数对象去重，稳定性、空档、滚动统计、分段边界',()=>{
  const w=new StabilityWindow(), first={};
  w.add(first,1,0);w.add(first,1,0);w.add({},1.000002,1000);
  assert.equal(w.total.count,2);
  assert.ok(Math.abs(stabilityStats(w.total,1,1e6).offset-1)<1e-8);
  assert.ok(Math.abs(stabilityStats(w.total,1,1e9).spread-1000)<1e-5);
  assert.equal(stabilityStats(w.total,0,1e6),undefined);
  w.add(undefined,undefined,2000);w.add({},2,11000);
  assert.equal(w.missing,1);assert.equal(w.active,1000);assert.equal(w.window(10,11000).count,1);
  assert.equal(w.window(60,11000).count,3);w.finish();assert.equal(w.current.count,0);
  for(let i=0;i<3602;i++){w.add({},i,12000+i*1000);w.finish();}
  assert.equal(w.buckets.length,3600);assert.equal(w.segments.length,100);
});
test('批量调试先整表校验，核对应答列，传递超时，通信失败立即中止',async()=>{
  const out=[],calls=[], ac=new AbortController();
  const row={...newRow('*IDN?'),timeout:700,field:2,expect:'MODEL'};
  const run=rs=>runBatch(rs,2,true,ac.signal,async (cmd,ms)=>{
    calls.push([cmd,ms]); return {supported:calls.length===1,response:'A,MODEL,1'};
  },r=>out.push(r));
  assert.equal(await run([row,newRow('X?;Y?')]),'invalid');assert.equal(calls.length,0);
  assert.equal(await run([row,row]),'failed');assert.equal(out[0].extracted,'MODEL');
  assert.deepEqual(calls,[['*IDN?',700],['*IDN?',700]]);
  ac.abort();assert.equal(await run([row]),'stopped');assert.equal(calls.length,2);
});
test('同一 USB 地址跨提供商归并，串口保留名称',()=>{
  const id='USB0::0x05E6::0x6500::12345678::INSTR';
  const source={available:true,resources:[id]};
  const rows=detectedEndpoints({visa:{system:source,pyvisa:source},usb:[],serial:[{port:'COM15',name:'Instrument'}]});
  assert.equal(rows.length,2);assert.equal(rows[0].label,'Instrument');assert.equal(rows[1].via.length,2);
});
test('二进制大小端、数列、布尔和文件目标预检',()=>{
  const c={...linkDefaults('block'),decode:'i16le'};
  assert.deepEqual(decodedValues(c,'fffe'),[-257]);assert.deepEqual(decodedValues({...c,decode:'i16be'},'fffe'),[-2]);
  assert.throws(()=>decodedValues(c,'aa'));assert.throws(()=>decodedValues({...c,decode:'f32be'},'7f800000'));
  assert.deepEqual(decodedValues({decode:'list'},'true,1.3e2;off'),[1,130,0]);
  assert.throws(()=>decodedValues({decode:'list'},'2,,3'));
  const f={...linkDefaults('write-file'),command:'记录.csv'};
  assert.ok(validLink(f));assert.ok(!validLink({...f,command:'../记录.csv'}));
  assert.ok(!validLink({...f,useValue:true}));assert.ok(validLink({...f,useValue:true,body:'{value}'}));
  assert.equal(dataOutput(c),'samples');
});
const createFlow=data=>({version:1,id:'case',name:'demo',nodes:[{kind:'start'},data,{kind:'end'}].map((data,i)=>({id:String(i),data,position:{x:i*30,y:1}})),
  edges:[{id:'e1',source:'0',target:'1'},{id:'e2',source:'1',target:'2'}]});
const t=k=>k;
const run=(flow,hardware)=>executeWorkflow(flow,devices,new AbortController().signal,()=>{},undefined,hardware);
test('模拟 POST 仅使用示例，解析数值写入结果，无示例时不假报成功',async()=>{
  const c={...linkDefaults('post'),command:'https://example.invalid/',mock:'R,3.5',field:2,decode:'number',unit:'V'};
  const result=await run(createFlow(c));
  assert.equal(result.status,'completed');assert.equal(result.points[0].value,3.5);
  assert.equal((await run(createFlow({...c,mock:''}))).status,'failed');
});
test('通用查询通过预检及真实运行路径，旧版模拟命令仍然拒绝实机执行',async()=>{
  const device=devices[0],calls=[];
  const session={connectionId:2,status:'connected',identity:'Fixture,MODEL,1,v',resource:'demo',
    exchangeText:async(...args)=>{calls.push(args);return '1.23';}};
  const sessions={connectionFor:()=>session,reserveWorkflow:()=>({...sessions,release(){}})};
  const node={...linkDefaults('query',device.id),command:'READ?',decode:'number',unit:'V'};
  assert.ok(reviewWorkflow(createFlow({...node,link:undefined}),devices,sessions,t).error);
  const flow=createFlow(node), check=reviewWorkflow(flow,devices,sessions,t);
  assert.ok(check.plan,check.error);assert.equal(calls.length,0);
  const result=await run(flow,openWorkflow(flow,devices,sessions,check.plan.ticket,t));
  assert.equal(result.status,'completed',JSON.stringify(result.log));assert.equal(result.points[0].value,1.23);
  assert.deepEqual(calls,[['READ?',true,3000,undefined]]);
});
