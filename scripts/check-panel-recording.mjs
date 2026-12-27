import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const result = await build({
  stdin: { resolveDir: process.cwd(), contents: [
    'defaultDevices', 'defaultWorkspace', 'workflow', 'workflowRunner', 'instrumentSettings', 'panel508',
    'panelRecording', 'panelSnapshot', 'storage', 'configTransfer',
  ].map(m => "export * from './src/" + m + "';").join('\n') },
  platform: 'node', format: 'esm', bundle: true, write: false, loader: { '.png': 'dataurl' },
});
const api = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));
const devices = api.defaultDevices;
const [meter, supply, generator, scope] = devices;
const yes = () => true;
const saved = (target, state) => ({ name: 'test', time: 1, binding: api.snapshotKey(target), state });
const live = (d, service) => ({ d, sim: false, view: { status: 'connected', identity: 'TEST,model,serial,1', ...service } });
const restore = (target, snapshot, current, fields, guard = yes, done = () => {}) =>
  api.restoreSnapshot(target, snapshot, current, fields, guard, done);

test('四类模拟设置读取与恢复，保存后重启、地址变化和切换环境', async () => {
  for (const d of devices) {
    const channels = api.createDefaultChannels(devices);
    const target = { d, sim: true, scope: api.createDefaultScopes(devices)[d.id], get: ch => api.channelSetting(channels,d.id,ch),
      put(s) { (channels[d.id] ??= {})[s.channel] = s; }, putScope(s) { target.scope = s; } };
    const snapshot = JSON.parse(JSON.stringify(saved(target, await api.capture(target,yes))));
    if (d.kind === 'scope') target.scope.scale *= 10;
    else target.put({ ...target.get('CH1'), ...({ dmm:{nplc:1}, supply:{voltage:3}, generator:{frequency:2} })[d.kind] });
    const current = await api.capture(target,yes);
    const fields = api.differences(target, snapshot, current).map(r => r.key);
    assert.equal(fields.length,1);
    await assert.rejects(restore({ ...target, d: { ...d,address:'changed' } }, snapshot, current, fields));
    await assert.rejects(restore({ ...target, sim:false }, snapshot, current, fields));
    await restore(target, snapshot, current, fields);
    assert.equal(api.differences(target, snapshot, await api.capture(target,yes)).length,0);
  }
});

test('实机路径只读复查，拒绝更改档位和阻抗，切换会话后停止后续写入', async () => {
  const changes = [];
  const actual = { mode:'直流电压', range:10, inputImpedance:'10M', nplc:1, autoZero:false };
  const target = live(meter, { meterSettings:{ read:async()=>({...actual}), write:async c=>{
    changes.push(c); actual[c.field]=c.value; return {...actual};
  }}});
  const snapshot = saved(target,await api.capture(target,yes));
  Object.assign(actual,{range:1, inputImpedance:'auto', nplc:5});
  const current = await api.capture(target,yes);
  const fields = api.differences(target,snapshot,current).filter(row=>row.apply).map(row=>row.key);
  assert.deepEqual(fields,['range','nplc']);
  await assert.rejects(restore(target,snapshot,current,['inputImpedance']));
  actual.mode='电阻';
  await assert.rejects(restore(target,snapshot,current,fields));
  assert.deepEqual(changes,[]);
  actual.mode='直流电压';
  const finished = [];
  await assert.rejects(restore(target,snapshot,current,fields,()=>finished.length===0,k=>finished.push(k)));
  assert.deepEqual(changes,[{field:'range',value:10}]);
  assert.deepEqual(finished,['range']);
  await restore(target,snapshot,await api.capture(target,yes),['nplc']);
  assert.equal(actual.nplc,1);
});

test('实机电源允许测量波动，拒绝带电改动、输出开关及过期预览', async () => {
  const calls = [];
  const values = { output:false, setVoltage:2, currentLimit:0.1, voltage:0, current:0 };
  const target = live(supply, { readOnce:async()=>({channels:{CH1:{...values}}}),
    supplyControl:{ valid:()=>true, write:async (c,expected)=>{
      assert.deepEqual(expected.channels.CH1,values); calls.push(c); values[c.field]=c.value;
    }}});
  const snapshot = saved(target,await api.capture(target,yes));
  Object.assign(values,{setVoltage:3,currentLimit:0.4,output:true});
  const current = await api.capture(target,yes);
  assert.equal(api.differences(target,snapshot,current).some(row=>row.apply),false);
  await assert.rejects(restore(target,snapshot,current,['CH1 setVoltage']));
  values.output=false;
  const preview = await api.capture(target,yes);
  values.currentLimit=0.3;
  await assert.rejects(restore(target,snapshot,preview,['CH1 currentLimit']));
  assert.deepEqual(calls,[]);
  values.currentLimit=0.4; values.voltage=0.00001;
  await restore(target,snapshot,preview,['CH1 setVoltage','CH1 currentLimit']);
  assert.deepEqual(calls.map(c=>c.field),['currentLimit','setVoltage']);
  assert.equal(values.output,false);
});

test('信号源只在关闭输出、同负载同波形时恢复，IVI 和映射不生成写入', async () => {
  const state = { wave:'SINE', load:'HZ', frequency:500, amplitude:1, phase:0, offset:0, output:false };
  let count = 0;
  const target = live(generator, { readGenerator:async ch=>({...state,channel:ch}),writeGenerator:async(ch,_,patch)=>{
    count++;assert.equal(ch,1);assert.equal(patch.frequency,500);return {...state,...patch};
  }});
  const snapshot = saved(target,await api.capture(target,yes));
  state.frequency=1000; state.output=true;
  await assert.rejects(restore(target,snapshot,await api.capture(target,yes),['CH1 wave']));
  state.output=false;state.load=50;
  await assert.rejects(restore(target,snapshot,await api.capture(target,yes),['CH1 wave']));
  state.load='HZ';
  await restore(target,snapshot,await api.capture(target,yes),['CH1 wave']);
  assert.equal(count,1);
  const mapped = live(generator,{mapping:{adapter:{channels:1},read:async()=>({data:{frequency:state.frequency}})}});
  const copy = saved(mapped,await api.capture(mapped,yes));
  state.frequency=1500;
  assert.equal(api.differences(mapped,copy,await api.capture(mapped,yes))[0].apply,undefined);
  const ivi = live(meter,{readIvi:async()=>({iviClass:'IviDmm',channels:[{name:'',values:{range:1}}]})});
  assert.equal((await api.capture(ivi,yes)).kind,'ivi');
});

test('跨仪器录制转换，拒绝原始写入和开启输出，验证节点、时间与模拟执行', async () => {
  const s = {...api.defaultSetting,output:false};
  assert.equal(api.simulatedStep(generator,s,{...s,output:true}),undefined);
  assert.equal(api.queryStep(generator,'OUTP ON'),undefined);
  assert.equal(api.queryStep(generator,'*IDN?;*RST'),undefined);
  assert.equal(api.queryStep(generator,'*IDN?').link,'query');
  const steps = [
    api.simulatedStep(meter,s,{...s,nplc:1}),
    api.simulatedStep(supply,s,{...s,voltage:3}),
    api.simulatedStep(generator,s,{...s,frequency:2}),
    api.parameter(scope,0.001),
  ].map((data,i)=>({data,time:i*50000}));
  assert.equal(steps[2].data.frequency,2000);
  assert.deepEqual(api.recordedFlow(steps,'a',true).nodes.filter(n=>n.data.kind==='wait').map(n=>n.data.ms),[30000,30000,30000]);
  const flow = api.recordedFlow(steps,'录制',false);
  assert.equal(api.workflowIssue(flow,devices),undefined);
  assert.ok(api.workflowConfigSchema.safeParse(flow).success);
  assert.ok(api.workflowIssue(flow,devices.slice(1)));
  const channels = api.createDefaultChannels(devices), scopes = api.createDefaultScopes(devices);
  channels.supply={CH1:s};
  const shared = {
    getSetting:(d,ch)=>api.channelSetting(channels,d.id,ch),getScope:d=>scopes[d.id],
    changeSetting:(d,v)=>{(channels[d.id]??={})[v.channel]=v;},changeScope:(d,v)=>{scopes[d.id]=v;},
  };
  let run;
  await api.executeWorkflow(flow,devices,new AbortController().signal,x=>{run=x;},undefined,undefined,[],shared);
  assert.equal(run.status,'completed');
  assert.equal(channels.supply.CH1.voltage,3);
  assert.equal(channels.generator.CH1.frequency,2);
  assert.equal(channels.generator.CH1.output,false);
  assert.equal(scopes.scope.scale,1);
});

test('不录入失败事务和轮询，十万点长序列预触发缓存有界', async()=>{
  const records = [];
  const view = api.observePanel(meter,{meterSettings:{read:async()=>({}),write:async c=>{
    if (c.value<0) throw Error('invalid');return {mode:'直流电压',nplc:c.value};
  }}},n=>records.push(n));
  for (let i=0;i<1000;i++) await view.meterSettings.read();
  await assert.rejects(view.meterSettings.write({field:'nplc',value:-1}));
  await view.meterSettings.write({field:'nplc',value:1});
  assert.equal(records.length,1);
  assert.equal(records[0].feature,'dcVoltageNplc');
  const buffer = api.startCapture();
  const threshold = {edge:'rise',level:1,before:1000,after:100};
  for(let chunk=0;chunk<100;chunk++){
    api.advanceCapture(buffer,{timestamps:Array.from({length:1000},(_,i)=>chunk*1000+i),rows:Array(1000).fill([0])},threshold);
    assert.equal(buffer.times.length,1000);
  }
  api.advanceCapture(buffer,{timestamps:[100000],rows:[[2]]},threshold);
  assert.equal(buffer.trigger,1000);
  assert.equal(buffer.times[0],99000);
});

test('升级保留旧工作流和空档案，损坏配置回退、解除实机模式、配额不足保留主值',()=>{
  class Local {
    getItem(k){return this[k]??null;}
    setItem(k,v){if(this.full){this.full=false;throw Object.assign(Error(),{name:'QuotaExceededError'});} this[k]=v;}
    removeItem(k){delete this[k];}
  }
  const storage = globalThis.localStorage = new Local();
  const prefix='labdeck.v1.';
  const save=(key,v)=>api.saveStoredText(key,JSON.stringify(v));
  save('devices',devices);save('workbenches',[api.createDefaultWorkbench(devices)]);save('workflows',api.createDefaultFlows(devices));
  save('simulationEnabled',false);save('scopeSettings',api.createDefaultScopes(devices));save('channelSettings',api.createDefaultChannels(devices));
  api.checkLocalStorage();
  assert.equal(api.recoveryNotes.size,0);
  save('devices',[]);api.checkLocalStorage();
  assert.deepEqual(JSON.parse(storage[prefix+'devices']),[]);
  storage[prefix+'devices']='{'; storage[prefix+'workflows']='[{}]';
  api.checkLocalStorage();
  assert.deepEqual(JSON.parse(storage[prefix+'devices']),devices);
  assert.equal(storage[prefix+'simulationEnabled'],'true');
  assert.equal(storage.getItem(prefix+'workflows'),null);
  assert.equal(api.recoveryNotes.get('workflows'),false);
  assert.equal(api.recoveryNotes.get('devices'),true);
  for(let i=0;i<1000;i++)save('appearance',{i});
  assert.equal(storage['labdeck.previous.appearance'],'{"i":998}');
  storage.full=true;save('appearance',{i:1000});
  assert.equal(storage[prefix+'appearance'],'{"i":1000}');
  // 此替身只让主值写入失败一次，释放空间后仍能建立新的副本。
  assert.equal(storage.getItem('labdeck.previous.appearance'),'{"i":999}');
  storage.full=true;save('workbenchId','default');
  assert.equal(storage.getItem('labdeck.previous.appearance'),null);
  save('usbAutoConnect',{a:'a'});save('usbAutoConnect',{});
  assert.equal(storage.getItem('labdeck.previous.usbAutoConnect'),null);
});
