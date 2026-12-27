import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const { outputFiles } = await build({
  stdin: { contents: ['workflow','workflowRunner','workflowProcessing','configTransfer','records','recordDatasets']
    .map(name => "export * from './src/" + name + "';").join('\n') + "export {devices} from './src/model';", resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false,
});
const bundle = {};
Function('module','require',outputFiles[0].text)(bundle, createRequire(import.meta.url));
const { createWorkflow, workflowRunIssue, devices, appendWorkflowNode, createStabilityWorkflow, executeWorkflow,
  workflowConfigSchema, encodeRecords, decodeRecords, runRecord, workflowDatasets, filtered, replaceWorkflowEdge,
  summarySources, dataOutput } = bundle.exports;

const param = (value,unit='V') => ({kind:'parameter',name:'input',value,unit,min:-100,max:100});
const check = (min,max,conditionOnly=false) => ({kind:'check',explicit:true,min,max,conditionOnly});
const trace = (mode='number') => ({kind:'publish',mode,name:'result'});
const replay = {kind:'replay',recordId:'table',column:0};

function chain(steps,links) {
  const nodes = Object.entries({start:{kind:'start'}, ...steps, end:{kind:'end'}})
    .map(([id,data],i)=>({id,data,position:{x:i*200,y:0}}));
  const edges = nodes.slice(1).map(({id},i)=>({id:'step-'+id,source:nodes[i].id,target:id,
    sourceHandle:['check','branch'].includes(nodes[i].data.kind)?'next':undefined}));
  for(const [source,target,b] of links){
    const port=dataOutput(steps[source]);
    edges.push({id:source+'-'+target+(b||''),source,target,sourceHandle:port,targetHandle:port+(b||'')});
  }
  return {id:'analysis',version:1,nodes,edges};
}

async function run(flow,tables=[],watch=()=>{}) {
  const restored=workflowConfigSchema.parse(JSON.parse(JSON.stringify(flow)));
  assert.equal(workflowRunIssue(restored,devices),undefined);
  return executeWorkflow(restored,devices,new AbortController().signal,watch,undefined,undefined,tables);
}

test('双输入保留 A、独立替换 B，校验缺线、单位和除零',async()=>{
  const steps={a:param(7),b:param(3),c:param(1),sum:{kind:'combine',operation:'subtract'},result:trace()};
  const flow=chain(steps,[['a','sum'],['b','sum','B'],['sum','result']]);
  assert.deepEqual((await run(flow)).published.result.y,[4]);
  const edge={id:'new-b',source:'c',target:'sum',sourceHandle:'number',targetHandle:'numberB'};
  flow.edges=[...replaceWorkflowEdge(flow,edge),edge];
  assert.deepEqual((await run(flow)).published.result.y,[6]);
  steps.c.unit='A';
  assert.equal(workflowRunIssue(flow,devices).node,'sum');
  steps.sum.operation='divide';steps.c.value=0;
  assert.equal((await run(flow)).status,'failed');
  flow.edges=flow.edges.filter(e=>e.targetHandle!=='numberB');
  assert.equal(workflowRunIssue(flow,devices).node,'sum');
});

test('多个条件用或、与组合后只在指定分支判定，原有越限判定不变',async()=>{
  const steps={a:param(5),low:check(0,1,true),ok:{...check(5,0.1,true),test:'tolerance'},
    both:{kind:'combine',operation:'or'},judge:{kind:'branch',verdict:true}};
  const flow=chain(steps,[['a','low'],['a','ok'],['low','both'],['ok','both','B'],['both','judge']]);
  assert.equal((await run(flow)).status,'completed');
  steps.both.operation='and';
  assert.deepEqual((await run(flow)).failedChecks,['judge']);
  steps.low.conditionOnly=false;
  assert.deepEqual((await run(flow)).failedChecks,['low','judge']);
});

test('回放、滤波、FFT 特征、判定与发布能归档重读，缺少时间轴时拒绝 FFT',async()=>{
  const table={id:'table',columns:['I'],units:['A'],rows:Array.from({length:64},(_,i)=>[Math.sin(Math.PI*i/4)]),
    offsetsSeconds:Array.from({length:64},(_,i)=>i/64)};
  const flow=chain({raw:replay,smooth:{kind:'filter',operation:'mean',size:3},
    fft:{kind:'fft',mode:'samples',channel:'response',explicit:true},peak:trace(),limit:check(7.9,8.1)},
    [['raw','smooth'],['smooth','fft'],['fft','peak'],['fft','limit']]);
  const result=await run(flow,[table]);
  assert.equal(result.status,'completed');
  const [record]=decodeRecords(encodeRecords([runRecord(flow.id,'FFT',result)]));
  assert.deepEqual(record.run.published.peak.y,[8]);
  const sets=workflowDatasets(record.run,x=>x);
  assert.deepEqual(sets.find(d=>d.id==='fft:fft').read().units,['Hz','A']);
  assert.deepEqual(sets.find(d=>d.id==='published:peak').read().rows,[[8]]);
  assert.equal((await run(flow)).status,'failed');
  delete table.offsetsSeconds;
  const noTime=await run(flow,[table]);
  assert.equal(noTime.status,'failed');
  assert.equal(workflowDatasets(noTime,x=>x)[0].read().offsetsSeconds,undefined);
  assert.deepEqual(filtered({size:3,operation:'median'},{values:[0,8,1,2]}).values,[0,4,1,2]);
});

test('波特图扫描关闭输出后从幅相数据求低通带宽，循环外不可接末轮值',async()=>{
  const base=createWorkflow(devices,'bode');
  const find=kind=>base.nodes.find(n=>n.data.kind===kind);
  find('wait').data.ms=0;
  const sourceId=find('response').id;
  const data={kind:'summary',operation:'bandwidth',sourceId};
  const off=base.nodes.find(n=>n.data.kind==='switchOutput'&&!n.data.enabled);
  const {id,flow}=appendWorkflowNode(base,data,undefined,off.id);
  assert.deepEqual(summarySources(flow.nodes,flow.edges,data).map(n=>n.id),[sourceId]);
  const result=await run(flow);
  assert.equal(result.status,'completed');
  assert.equal(result.points.filter(p=>p.kind==='bode').length,21);
  assert.ok(Math.abs(result.points.find(p=>p.node===id).value-1000)<30);
  data.sourceId=id;
  assert.equal(workflowRunIssue(flow,devices).node,id);
});

test('稳定性模板采样中更新工作台，结束后保存原始值、均值与最大偏差',async()=>{
  const flow=createStabilityWorkflow(devices);
  Object.assign(flow.nodes.find(n=>n.id==='samples').data,{seconds:0.3,interval:100});
  const sizes=[];
  const result=await run(flow,[],r=>sizes.push(r.published?.trace?.y.length));
  assert.equal(result.status,'completed');
  assert.ok(result.saved && sizes.includes(1) && sizes.includes(3));
  assert.equal(result.points.length,5);
  assert.notEqual(result.points[3].device,result.points[4].device);
  assert.equal(decodeRecords(encodeRecords([runRecord(flow.id,'V',result)]))[0].run.published.trace.y.length,3);
});

test('流程时限不会跳过实机收尾，超时前的采样仍可归档',async()=>{
  const flow=createStabilityWorkflow(devices);
  flow.timeoutSeconds=1;
  let closed=0;
  const hardware={instruments:['fixture'],prepare:async()=>{},measure:async()=>5,close:async()=>{closed++;}};
  const result=await executeWorkflow(workflowConfigSchema.parse(flow),devices,new AbortController().signal,()=>{},undefined,hardware);
  assert.equal(closed,1);
  assert.equal(result.status,'failed');
  assert.equal(result.nodeDetails.samples.failure.key,'已达到工作流运行时限。');
  assert.ok(result.points.length>=1 && result.points.length<20);
  assert.equal(result.points.length,result.published.trace.y.length);
  assert.ok(!result.completed.includes('save'));
  assert.ok(workflowRunIssue({...flow,timeoutSeconds:-1},devices));
});

test('主动提前结束与保留失败分支分别执行，不把提前结束记为通过',async()=>{
  const flow=chain({a:param(3),limit:check(4,6),save:{kind:'save'}},[['a','limit']]);
  const normal=await run(flow);
  assert.ok(normal.saved && normal.status==='failed');
  const stopped=await run({...flow,stopOnFailure:true});
  assert.ok(!stopped.saved && stopped.status==='failed');
  assert.deepEqual(stopped.failedChecks,['limit']);
});

test('扫描序列自身可汇总，跨循环引用仍指向原循环',async()=>{
  const flow=chain({first:{kind:'iterate',sequence:'linear',unit:'V',points:3,start:1,stop:3,list:''},
    second:{kind:'iterate',sequence:'linear',unit:'A',points:2,start:7,stop:9,list:''},
    total:{kind:'summary',operation:'mean',sourceId:'first'},result:trace()},[['total','result']]);
  for(const source of ['first','second']){
    const target=source+'-end';
    flow.edges.find(e=>e.source===source).sourceHandle='done';
    flow.nodes.push({id:target,data:{kind:'nextPoint'},position:{x:0,y:200}});
    flow.edges.push({id:source+'-each',source,sourceHandle:'each',target});
  }
  const result=await run(flow);
  assert.equal(result.published.result.unit,'V');
  assert.deepEqual(result.published.result.y,[2]);
});
