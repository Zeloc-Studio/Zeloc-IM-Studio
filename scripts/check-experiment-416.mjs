import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {createRequire} from 'node:module';

const {outputFiles}=await build({stdin:{resolveDir:process.cwd(),contents:[
  'desktopExperiment','desktopProposals','workflowRunner','records','model',
].map(file=>"export * from './src/"+file+"';").join('\n')},bundle:true,platform:'node',format:'cjs',write:false});
const mod={};
Function('module','require',outputFiles[0].text)(mod,createRequire(import.meta.url));
const {devices,desktopRequest,experimentPlan,prepareProposal,executeWorkflow,runRecord,reportContents,runSummary,changeConnection}=mod.exports;
const ctx={devices,language:'zh-CN',simulation:true,extensions:[],sessions:{connectionFor(){throw Error('unexpected hardware')}}};
function plan(template,bindings,settings,context=ctx,action='run') {
  return experimentPlan(desktopRequest.parse({type:'experiment',action,template,bindings,settings}),context);
}
test('实机需要明确绑定和扫描参数，模拟时也不猜测同类目标',()=>{
  assert.deepEqual(plan('iv').missing,['bindings.meter']);
  const physical={...ctx,simulation:false,sessions:{connectionFor:()=>({status:'offline'})}};
  const task=plan('bode',undefined,undefined,physical);
  assert.ok(task.missing.includes('bindings.generator') && task.missing.includes('settings.amplitudeVpp'));
  assert.ok(plan('bode',undefined,{start:20000,input:'CH2'},physical,'plan').missing.includes('settings.stop'));
  assert.equal(plan('bode',undefined,undefined,physical,'plan').bindings.scope,'scope');
  assert.equal(plan('iv',{meter:'generator'}).missing[0],'bindings.meter');
  assert.throws(()=>plan('iv',{}, {start:-1}));
  assert.throws(()=>plan('iv',{}, {limitA:0}));
  assert.throws(()=>plan('iv',{}, {amplitudeVpp:1}));
  assert.throws(()=>plan('bode',{}, {input:'CH1',output:'CH1'}));
  assert.throws(()=>plan('bode',{}, {points:201}));
  assert.throws(()=>plan('bode',{}, {start:10,stop:5}));
  assert.throws(()=>desktopRequest.parse({type:'report',recordId:'abc',path:'arbitrary'}));
});
async function execute(template,bindings,settings,context=ctx) {
  const planData=plan(template,bindings,settings,context);
  assert.deepEqual(planData.missing,[]);
  const p=prepareProposal({type:'propose',bindings:planData.bindings,draft:planData.draft},context);
  for(const n of p.flow.nodes.filter(n=>n.data.channel)) assert.equal(n.data.channel,settings.channel);
  const run=await executeWorkflow(p.flow,context.devices,new AbortController().signal,()=>{});
  assert.equal(run.status,'completed',JSON.stringify(run.log.slice(-3)));
  assert.equal(run.points.length,settings.points);
  const record=runRecord(p.id,'Scan <demo>',run);
  const exportRun=(format)=>reportContents({recordId:record.id,format},[record],'zh-CN').contents;
  const html=exportRun('html');
  assert.equal(exportRun('csv').split('\n').length,settings.points+1);
  assert.match(html,/Scan &lt;demo&gt;/);
  assert.match(html,/模拟环境/);
  assert.doesNotMatch(html,/<script|NaN|Infinity/);
  return {run,html,flow:p.flow};
}
test('IV 同一任务换绑定，测量、开关和收尾均指向 CH2，后台生成曲线',async()=>{
  for (const meter of ['agilent','keithley']) {
    const {run,html,flow}=await execute('iv',{meter,supply:'supply'},
      {start:0,stop:0.6,points:4,channel:'CH2',limitA:0.01,settleMs:0});
    assert.equal(flow.nodes.find(n=>n.data.kind==='measure').data.device,meter);
    assert.equal(run.points.at(-1).voltage,0.6);
    assert.equal((html.match(/<svg/g)||[]).length,1);
  }
});
test('2231A 预检拒绝超过毫伏分辨率的扫描序列，不产生部分扫描结果',async()=>{
  const data=plan('iv',{meter:'agilent',supply:'supply'},
    {start:0,stop:0.5,points:4,channel:'CH2',limitA:0.01,settleMs:0},ctx);
  const {flow}=prepareProposal({type:'propose',bindings:data.bindings,draft:data.draft},ctx);
  const run=await executeWorkflow(flow,ctx.devices,new AbortController().signal,()=>{});
  assert.equal(run.status,'failed');
  assert.equal(run.points.length,0);
  assert.match(JSON.stringify(run.log),/分辨率/);
});
test('波特图跨档案，报告分别绘制增益和相位，返回截止频率',async()=>{
  for(const suffix of ['','-other']) {
    const context={...ctx,devices:devices.map(d=>({...d,id:d.id+suffix}))};
    const {run,html}=await execute('bode',{generator:'generator'+suffix,scope:'scope'+suffix},
      {start:100,stop:10000,points:7,amplitudeVpp:1,channel:'CH2',input:'CH1',output:'CH2',settleMs:0},context);
    assert.equal((html.match(/<svg/g)||[]).length,2);
    assert.ok(Math.abs(runSummary(run).cutoffHz-1000)<50);
  }
});
test('报告保留收尾失败与上次读数，外部文本转义，CSV 保护公式',()=>{
  const run={started:5,finished:7,status:'failed',physical:true,cleanupFailed:true,failedChecks:[],log:[],
    diagnostics:[{node:'n',stage:'cleanup',detail:'<script>',hint:{key:'输出状态未知'}}],
    outputStates:[{model:'Demo',channel:'CH2',state:'unknown',confirmed:'on',confirmedAt:5}],
    points:[{kind:'reading',device:'=1+2',unit:'A',value:-1,node:'n',seconds:0}]};
  const r=runRecord('x','Test',run);
  const contents=format=>reportContents({recordId:r.id,format},[r],'zh-CN').contents;
  assert.match(contents('html'),/输出状态未知/);
  assert.match(contents('html'),/上次确认/);
  assert.match(contents('html'),/实机收尾失败/);
  assert.match(contents('html'),/&lt;script&gt;/);
  assert.match(contents('csv'),/"'=1\+2"/);
  assert.match(contents('csv'),/"-1"/);
  assert.throws(()=>reportContents({recordId:r.id,format:'html'},[],'en'));
});
test('连接请求按档案版本执行，不操作模拟、繁忙和已撤销的会话',()=>{
  let calls=0;
  const view={status:'offline',connect:()=>calls++,disconnect:()=>calls++};
  const target={...ctx,simulation:false,sessions:{connectionFor:()=>view}};
  const call=(action='connect',rev='r',live=true,c=target)=>changeConnection({action,deviceId:'scope',revision:'r'},c,rev,()=>live);
  assert.equal(call('connect','r',true,ctx).code,'simulation');
  assert.equal(call('connect','old').code,'stale');
  assert.equal(call('connect','r',false).code,'closed');
  assert.ok(call().requested);
  view.status='connected';
  assert.equal(call().requested,false);
  view.workflowBusy=true;
  assert.equal(call('disconnect').code,'busy');
  view.workflowBusy=false;
  assert.ok(call('disconnect').requested);
  assert.equal(calls,2);
});

test('非单位增益低通按首点计算相对带宽，绝对交点缺失时不外推',()=>{
  const points=[{node:'n',kind:'bode',frequency:10,gain:12},{node:'n',kind:'bode',frequency:100,gain:6}];
  const status=runSummary({status:'completed',points,log:[]});
  assert.equal(status.cutoffHz,null);
  assert.ok(status.bandwidthHz>31 && status.bandwidthHz<33);
  assert.equal(runSummary({status:'completed',points:points.reverse(),log:[]}).bandwidthHz,null);
});
