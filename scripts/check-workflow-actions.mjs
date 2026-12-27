import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: [
    'workflowActions', 'workflowActionDriver', 'workflow', 'workflowRunner', 'physicalWorkflow',
    'adapterSession', 'adapterRegistry', 'model', 'scopeProfiles', 'workflowBindings', 'i18n',
  ].map(file => "export * from './src/" + file + ".ts';").join('\n') },
  bundle: true, platform: 'node', format: 'cjs', write: false,
});
const m = {};
Function('module', 'require', outputFiles[0].text)(m, createRequire(import.meta.url));
const { actionDefaults, validAction, runAction, createActionService, devices, scopeDialect, scopeProfileForModel,
  builtinAdapter, makeAdapterSession, createWorkflow, appendWorkflowNode, executeWorkflow, reviewWorkflow,
  openWorkflow, translate, instrumentSlots, bindInstruments } = m.exports;
const t = key => translate('zh-CN', key);
const signal = new AbortController().signal;
const online = { status:'connected', connectionId:1, identity:'fixture', resource:'test', simulation:false };
const supply = devices.find(d => d.kind === 'supply');
const generator = devices.find(d => d.kind === 'generator');
const scope = devices.find(d => d.kind === 'scope');
const meter = devices.find(d => d.kind === 'dmm');
const action = (device, op, feature) => ({ ...actionDefaults([device], op), ...(feature && { feature }) });

function flowFor(device, actions) {
  let flow = createWorkflow([device]);
  let after = flow.nodes[0].id;
  for (const data of actions) {
    const added = appendWorkflowNode(flow, data, undefined, after);
    flow = added.flow;
    after = added.id;
  }
  return flow;
}

test('通用动作区分设定和实测，同型号多档案不猜选，绑定能统一替换', async () => {
  const pair = [supply, { ...supply, id:'new-id', address:'COM18' }];
  assert.equal(actionDefaults(pair,'read').device, '');
  const data = action(supply,'sample');
  for (const fields of [{channel:'CH4'}, {feature:'setVoltage'}, {feature:'output'}, {operation:'set'},
    {operation:'until',min:4,max:3}, {operation:'until',timeout:0}]) {
    assert.equal(validAction({...data,...fields},pair), false);
  }
  const flow = flowFor(supply,[action(supply,'read'),data]);
  assert.equal(instrumentSlots(flow,pair).get(supply.id),'supply');
  assert.equal(bindInstruments(flow,new Map([[supply.id,pair[1].id]])).nodes.filter(n=>n.data.device === pair[1].id).length,2);
  const run = await executeWorkflow(flow,pair,signal,()=>{});
  assert.equal(run.status,'completed');
  assert.deepEqual(run.points.map(p=>p.value),[5,0]);
});

test('模拟设置只影响本次流程，时基影响单通道采样间隔', async () => {
  const tasks = [{ ...action(scope,'set'),value:0.001 }, action(scope,'read'),action(scope,'waveform')];
  const run = await executeWorkflow(flowFor(scope,tasks),[scope],signal,()=>{});
  assert.equal(run.status,'completed');
  assert.deepEqual(run.points.slice(0,2).map(p=>p.value),[0.001,0.001]);
  assert.equal(run.points.length,682);
  assert.equal(run.points.at(-1).seconds,0.01);
  const again = await executeWorkflow(flowFor(scope,[tasks[1]]),[scope],signal,()=>{});
  assert.equal(again.points[0].value,0.0002);
});

test('条件等待逐次读取新值，超时和取消不再发起采集', async () => {
  const data = { ...action(supply,'until'),min:2,max:3,timeout:2000,interval:100 };
  let count=0;
  const hardware = { action:async () => ({ kind:'number',unit:'V',value:++count }) };
  const call = (d,s) => runAction(d,supply,s,assert.fail,assert.fail,hardware);
  assert.equal((await call(data,signal)).value,2);
  assert.equal(count,2);
  await assert.rejects(call({...data,min:8,max:9,timeout:100},signal),/workflow-action-timeout/);
  assert.equal(count,3);
  const ac = new AbortController();
  const task = call(data,ac.signal);
  setTimeout(()=>ac.abort(),10);
  await assert.rejects(task,/abort/i);
  assert.equal(count,4);
});

test('只读工作流复用已有电源会话，回读失败不替换成 0，不启动输出服务', async () => {
  let voltage=4.89, calls=0, released=0;
  const c = { ...online, supplyControl:{channels:['CH1']},readOnce:async()=>{
    calls++;
    return {channels:{CH1:{voltage,current:0.012,setVoltage:5,currentLimit:0.5}}};
  } };
  const sessions = { connectionFor:()=>c, reserveWorkflow:()=>({connectionFor:()=>c, release:()=>released++}) };
  const flow = flowFor(supply,[action(supply,'read'),action(supply,'sample')]);
  const { plan } = reviewWorkflow(flow,[supply],sessions,t);
  assert.deepEqual([calls,plan.limits.length,plan.changes.length],[0,0,2]);
  const run = () => executeWorkflow(flow,[supply],signal,()=>{},undefined,openWorkflow(flow,[supply],sessions,plan.ticket,t));
  const first = await run();
  assert.equal(first.status,'completed');
  assert.deepEqual(first.points.map(p=>p.value),[5,4.89]);
  voltage = null;
  const second = await run();
  assert.equal(second.status,'failed');
  assert.equal(second.points.length,1);
  assert.deepEqual([calls,released],[4,2]);
});

for (const [vendor,model] of [['Agilent','34401A'],['Keysight','34461A']]) {
  test(model + ' 精确映射触发直流读数，禁止切档、非白名单设置和缺少确认',async()=>{
    const d = {...meter,vendor,model};
    const a = builtinAdapter(d);
    const mode = a.fields.find(f=>f.key==='mode').query;
    const calls = [];
    const mapping = makeAdapterSession(a,'exact',false,(_,task)=>task(async (cmd,query)=>{
      calls.push(cmd);
      assert.equal(query,true);
      if (cmd===mode) return '"VOLT"';
      assert.equal(cmd,'READ?');
      return '2.52';
    }));
    const data = action(d,'trigger');
    for (const patch of [{match:'series'},{custom:true}]) {
      assert.throws(()=>createActionService(data,d,{...online,mapping:{...mapping,...patch}}));
    }
    assert.throws(()=>createActionService({...action(d,'set'),feature:'output'},d,{...online,mapping}));
    const service = createActionService(data,d,{...online,mapping});
    await assert.rejects(service.perform(signal));
    assert.deepEqual(calls,[]);
    await service.prepare();
    assert.deepEqual(await service.perform(signal),{kind:'number',value:2.52,unit:'V'});
    assert.deepEqual(calls,[mode,mode,'READ?']);
  });
}

test('原生仪表积分时间先核预期模式，保留回读，取消及回读不符停止', async()=>{
  const data = { ...action(meter,'set'),value:1 };
  let value=1, writes=0;
  const settings = { profile:{settings:[{mode:'直流电压',nplc:{values:[1,10]}}]},
    read:async()=>({mode:'直流电压',nplc:10}),write:async(change,expected)=>{
      writes++;
      assert.deepEqual(change,{field:'nplc',value:1});
      assert.equal(expected,'直流电压');
      return {mode:expected,nplc:value};
    }};
  const c = { ...online,meterSettings:settings };
  assert.throws(()=>createActionService({...data,value:2.3},meter,c));
  const service = createActionService(data,meter,c);
  await service.prepare();
  await assert.rejects(service.perform(AbortSignal.abort()));
  assert.equal(writes,0);
  assert.equal((await service.perform(signal)).value,1);
  value=10;
  await assert.rejects(service.perform(signal),/回读/);
});

for (const model of ['SDS1204X HD','DS1054Z']) {
  test(model+' 仅读指定通道并恢复来源，不冻结或拼接其他通道',async()=>{
    const device = {...scope,model};
    const profile = scopeProfileForModel(model);
    const d = scopeDialect(profile);
    let selected = 2;
    const writes = [];
    async function send(command,query) {
      if (query) {
        if (command===d.channel(1).on+'?') return 'ON';
        if (command===d.status+'?') return 'RUN';
        if (command===d.mode+'?') return 'AUTO';
        if (command===':WAVeform:SOURce?') return d.source(selected);
      } else if (command.startsWith(':WAVeform:SOURce ')) {
        writes.push(command);
        selected=Number(command.at(-1));
        return '';
      }
      assert.fail(command);
    }
    const read = async () => ({ channel:selected,rate:1000,interval:0.001,scale:1,offset:0,points:3,
      secondsPerDiv:0.1,samples:[0,1,0],trigger:'RUN',stats:{peakToPeak:1,frequency:250} });
    const view={...online, scopeProfile:profile,scopeSession:task=>task(send,read,send)};
    const service=createActionService(action(device,'waveform'),device,view);
    await service.prepare();
    const result=await service.perform(signal);
    assert.deepEqual(result,{kind:'samples',values:[0,1,0],seconds:[0,0.001,0.002],unit:'V'});
    assert.deepEqual(writes,[1,2].map(i=>':WAVeform:SOURce '+d.source(i)));
    assert.equal(selected,2);
  });
}

test('信号源回读 Vpp，拒绝无单位或不匹配的映射', async()=>{
  const d = action(generator,'read','amplitude');
  const c = { ...online,generatorProfile:{model:generator.model},readGenerator:async()=>({amplitude:1.25}) };
  const service=createActionService(d,generator,c);
  await service.prepare();
  assert.deepEqual(await service.perform(signal),{kind:'number',value:1.25,unit:'Vpp'});
  const mapping = {match:'exact',adapter:{kind:'generator',channels:2,fields:[{type:'number',key:'amplitude',unit:'Vrms'}]}};
  assert.throws(()=>createActionService(d,generator,{...online,mapping}));
});

test('实机运行拒绝混入历史记录回放，预检不预约设备或执行查询',()=>{
  const flow = flowFor(supply,[action(supply,'sample'),{kind:'replay',recordId:'previous',column:0}]);
  const review = reviewWorkflow(flow,[supply],{connectionFor:assert.fail},t);
  assert.equal(review.error,'请切换到模拟环境回放记录。');
  assert.equal(review.node,flow.nodes.find(n=>n.data.kind==='replay').id);
});

test('精确映射电源实测值按设备与通道查询，超出映射通道数提前拒绝',async()=>{
  const device = { ...supply,vendor:'RIGOL',model:'DP832',id:'rigol-1' };
  const adapter = builtinAdapter(device);
  const data = { ...action(device,'sample','current'),channel:'CH2' };
  const calls = [];
  const mapping = makeAdapterSession(adapter,'exact',false,(_,task)=>task(async (cmd,query)=>{
    calls.push(cmd);
    assert.equal(query,true);
    return '0.123';
  }));
  const service = createActionService(data,device,{...online,mapping});
  await service.prepare();
  assert.deepEqual(await service.perform(signal),{ kind:'number',value:0.123,unit:'A' });
  assert.deepEqual(calls,[':MEAS:CURR? CH2']);
  assert.throws(()=>createActionService({...data,channel:'CH4'},device,{...online,mapping}));
});
