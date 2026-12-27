import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const { outputFiles } = await build({
  stdin: { contents: [
    'records', 'analysis', 'recordEnvironment', 'aiWorkspaceState', 'aiWorkspaceAdapter', 'aiWorkspaceProtocol',
    'workbenchCapabilities', 'widgetData', 'scopeReadback', 'generatorReading', 'generatorPanel', 'longCapture',
    'model', 'iviReadings', 'physicalSignals', 'scanReadings', 'instrumentSettings',
  ].map(name => "export * from './src/" + name + ".ts';").join('\n') + `
    import { createElement } from 'react';
    import { renderToStaticMarkup } from 'react-dom/server';
    import { MeterScanner } from './src/MeterScanner';
    import { LanguageContext } from './src/i18n';
    export const renderScanner = props => renderToStaticMarkup(createElement(LanguageContext.Provider,
      {value: 'zh-CN'},createElement(MeterScanner,props)));
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, jsx: 'automatic', loader: { '.png': 'dataurl', '.css': 'empty' },
});
const m = {};
Function('module','require',outputFiles[0].text)(m, createRequire(import.meta.url));
const { devices, appActionSchema, appReadSchema, appRecordSummary, createAiWorkspaceAdapter,
  recordEnvironment, recordTable, recordCsv, readSampleCsv, tableRecord, restoreRecordEntries, decodeRecords, encodeRecords,
  analysisTable, sourceFields, workbenchCapabilities, workspaceDevices, scalarSeries, hasPhysicalValues, indicatorValue,
  publishScopeReadback, readScopeValues, subscribeScopeValues, generatorReading, generatorPreview, generatorReadback,
  asBatch, iviReading, runRecord, mergedEnvironment, scanValue, scanIssue, scanConnection,
  createScan, consumeScan, defaultSetting } = m.exports;
const id = 'lab-42';
const table = { name: '采样', columns: ['CH1'], rows: [[1],[null],[3]], offsetsSeconds: [0,.0002,.0004] };
const sample = (time, reading) => ({reading:{time}, physical:{[id]: reading}, scopes:{}, settings:{}});
const fixture = (kind,model,extra={}) => ({ ...devices.find(d=>d.kind===kind), id, model, ...extra });
const project = (device,options) => {
  const capabilities = workbenchCapabilities(device,{ status:'connected', connectionId:6, ...options });
  const status = () => ({ connected:true, capabilities });
  return { status, current:workspaceDevices([device], status)[0] };
};

test('普通记录与旧数据按显式来源隔离，JSON 与 CSV 保留来源和空采样点', () => {
  for (const env of ['physical','simulation','unknown','mixed']) {
    const result = tableRecord('device', table, 1000, id, env);
    const [r] = decodeRecords(encodeRecords([result]));
    assert.equal(recordEnvironment(r),env);
    assert.equal(appRecordSummary(r).environment,env);
    assert.equal(recordTable(r, 'physical') !== undefined,env==='physical');
    assert.equal(recordTable(r, 'simulation') !== undefined,env==='simulation');
    const imported = readSampleCsv('record', recordCsv(r));
    assert.equal(imported.environment,env);
    assert.deepEqual(imported.offsetsSeconds,table.offsetsSeconds);
    assert.deepEqual(imported.rows,table.rows);
  }
  const old = { ...tableRecord('device',table), table };
  assert.equal(recordEnvironment(restoreRecordEntries([old])[0]),'unknown');
  assert.equal(recordEnvironment(tableRecord('workbench',{ ...table, environment:'unknown' },1000,id,'physical')),'unknown');
  assert.equal(mergedEnvironment(['simulation','physical']),'mixed');
});

test('混合命令记录逐条导出环境，保留逗号和多行应答', () => {
  const entries = [true,false,undefined].map((physical,i)=>({id:String(i),device:id,time:1000+i,
    command:'*IDN?',reply:{response:'A,B\nC',supported:true,physical}}));
  const [log] = restoreRecordEntries([{id,kind:'commands',source:'device',started:1000,name:'log',entries}]);
  assert.equal(recordEnvironment(log),'mixed');
  for(const environment of ['physical','simulation','unknown']) assert.ok(recordCsv(log).includes('"'+environment+'"'));
  assert.ok(recordCsv(log).includes('"A,B\nC"'));
  const result = runRecord(id,'run',{started:10,physical:true,points:[{kind:'reading',node:'N',device:'a\nb',value:1,unit:'V'}]});
  assert.equal((recordCsv(result).match(/"physical"/g)??[]).length, 1);
});

test('两种实机示波器按真实帧发布峰峰值，无帧无补值，录制首行跳过旧缓存', () => {
  for(const [model, count] of [['SDS1102X HD',2],['SDS1204X HD',4]]) {
    const device = fixture('scope', model);
    const {current} = project(device, {scopeProfile:{waveform:true}, scopeSession:()=>assert.fail(), physicalChannels:count});
    const src = {deviceId:id,field:'peakToPeak',channel:'CH1'};
    assert.equal(sourceFields('number',current)[0].channels.length,count);
    assert.equal(sourceFields('number',project(device,{ transport:'serial',scopeProfile:{waveform:true},scopeSession:()=>{} }).current).length,0);
    assert.equal(scalarSeries(src,[sample(0)]).points[0].value,null);
    let n=0;
    const off=subscribeScopeValues(()=>n++);
    const read=(time,p)=>{publishScopeReadback(id,{time,frames:[{channel:1,stats:{peakToPeak:p}}]},true);return sample(time,readScopeValues()[id]);};
    const seed=read(5,2), next=read(12,1.2);
    assert.equal(n,2);
    assert.equal(hasPhysicalValues(next,id),true);
    assert.equal(indicatorValue({...src,field:'enabled'},next),true);
    assert.equal(indicatorValue({...src,field:'enabled',channel:'CH2'},next),false);
    const batch = asBatch(analysisTable('test',[current],[seed,next],x=>x,true),1);
    assert.deepEqual(batch.timestamps,[12]);
    assert.deepEqual(batch.rows,[[1.2]]);
    const repeated = asBatch(analysisTable('test',[current],[seed,{...seed,reading:{time:10}}],x=>x,true),1);
    assert.deepEqual(repeated.rows,[[null]]);
    publishScopeReadback(id,{time:15,frames:[{channel:1,stats:{peakToPeak:1}}]});
    assert.equal(indicatorValue({...src,field:'enabled',channel:'CH2'},sample(15,readScopeValues()[id])),undefined);
    off();publishScopeReadback(id);
    assert.equal(readScopeValues()[id],undefined);
  }
});

test('实机信号源预览只取回读参数，不进入实测频谱，欠缺形状的映射不产生波形', () => {
  for (const model of ['SDG1022X Plus','SDG1062X Plus']) {
    const device = fixture('generator',model);
    const {current} = project(device, {readGenerator:()=>assert.fail(),generatorProfile:{},physicalChannels:2});
    assert.equal(sourceFields('waveform',current)[0].id,'waveform');
    assert.equal(sourceFields('spectrum',current).length,0);
    const native=generatorReadback(1,'C1:BSWV WVTP,SINE,FRQ,250HZ,AMP,1.2V,OFST,3V,PHSE,0','C1:OUTP OFF');
    const read=generatorReading(1,native,undefined,6);
    assert.equal(generatorPreview(read.generator.CH1.state).traces[0].samples[0],3);
    assert.equal(generatorPreview(generatorReading(1,{frequency:100},read,6).generator.CH1.state),undefined);
    assert.equal(sourceFields('waveform',project(device,{readGenerator:()=>{}}).current).length,0);
  }
});

test('实机万用表与电源独立回读，开始记录后首个快照保留新值、旧缓存留空',()=>{
  const dmm=fixture('dmm','34401A');
  const supply=fixture('supply','2231A-30-3',{id:'supply',channelCount:3});
  const cache={function:'VOLT:DC',value:1.23,unit:'V',quality:'ok'};
  const seed=sample(10,cache);
  const one={...sample(12,cache),physical:{[id]:cache,supply:{channels:{CH1:{voltage:5,current:0.2}}}}};
  const two={...sample(14,cache),physical:{...one.physical,[id]:{...cache,value:1.24}}};
  const batch=asBatch(analysisTable('test',[dmm,supply],[seed,one,two],x=>x,true),1);
  assert.deepEqual(batch.timestamps,[12,14]);
  assert.deepEqual(batch.rows,[[null,5,.2,1],[1.24,null,null,null]]);
});

test('AI 和界面按同一实机会话选字段，包含 IVI 原名；未回读或跨环境记录不得用于实时数据',async()=>{
  const device=fixture('supply','2231A-30-3',{iviClass:'IviDCPwr'});
  const reading=iviReading({iviClass:device.iviClass,channels:[{name:'Vaux',values:{voltageLevel:3}}]},device.iviClass,6);
  const {current,status}=project(device,{iviDriver:true,iviReading:reading});
  const selected = [];
  const bench={id:'bench',name:'bench',widgets:[{id:'curve',type:'analysis'}]};
  const sim=tableRecord('workbench',table,1000,id,'simulation');
  const samples=[sample(3,reading)];
  const adapter=createAiWorkspaceAdapter({
    workflowSession:{}, appearanceSettings:{},chartStyles:{},devices:[device],profiles:[],models:[],
    deviceSettings:{},scopeSettings:{},selectedChannels:{},samples,allRecords:[sim],simulationEnabled:false,deviceErrors:new Set(),
    workbenchStatus:status, workbenches:[bench], workbenchUsage:new Map([[bench.id,{selected:[device]}]]), revisionFor:()=> 'v1',
  },{ addWidget:()=> 'widget',labelForWorkbench:()=> 'test', startRecording:(_name,_id,devices)=>{selected.push(...devices);return true;} });
  const view=adapter.read(appReadSchema.parse({scope:'device',id}));
  assert.equal(view.ok,true);
  assert.deepEqual(view.data.sources.number, sourceFields('number',current));
  assert.equal(view.data.readings[0].value,3);
  assert.equal(view.data.channels,undefined);
  const apply=action=>adapter.apply(appActionSchema.parse({id:bench.id,revision:'v1',...action}),false,true);
  for(const channel of ['Vaux','CH1']) {
    const result=await apply({type:'widget.add',widgetType:'number',source:{deviceId:id,field:'iviVoltage',channel}});
    assert.equal(result.ok,channel==='Vaux');
  }
  assert.equal((await apply({type:'recording.start',recordingRevision:'v1'})).ok,true);
  assert.deepEqual(sourceFields('number',selected[0]),sourceFields('number',current));
  samples.length=0;
  assert.equal((await apply({type:'recording.start',recordingRevision:'v1'})).ok,false);
  const cross = await adapter.apply({type:'widget.update',id:'bench',revision:'v1',widgetId:'curve',patch:{
    analysis:{source:'saved:'+sim.id},
  }},false,true);
  assert.equal(cross.ok,false);
});

const fres = value => ({function:'FRES',quality:'ok',unit:'Ω',value});
const snap = (time,a,b)=>({reading:{time}, settings:{}, scopes:{}, physical:{a,b}});
const setup={meters:['a'],reference:'b',known:1000,delay:50,count:2,simulation:false};

test('四线扫描仅消费新快照，按档案等待、平均和补偿，保留原始参考均值',()=>{
  const cached=fres(9), seed=snap(0,cached,fres(500));
  const state=createScan(setup,seed,0);
  const ref=fres(490);
  const history=[seed,snap(5,cached,fres(200)),snap(50,cached,ref),
    snap(60,fres(400),ref),snap(70,cached,fres(510)),snap(75,fres(100),ref),snap(120,fres(499),ref)];
  assert.deepEqual(consumeScan(state,history),[]);
  assert.equal(state.taken,1);
  assert.deepEqual(consumeScan(state,[...history,snap(121,fres(501),ref)]),[{time:121,values:[1000,500]}]);
  assert.deepEqual(consumeScan(state,history),[]);
  assert.equal(scanValue(snap(123,{function:'RES',value:5}), 'a',false).fault,'mode');
  assert.equal(scanValue(snap(124,{...fres(5),quality:'overload'}), 'a',false).fault,'missing');
  assert.equal(scanValue(snap(125,{...fres(5),unit:'V'}),'a',false).fault,'missing');
  const zero=createScan({...setup,count:1},seed,0);
  consumeScan(zero,[snap(56,cached,fres(0)),snap(110,fres(10),ref)]);
  assert.equal(zero.fault,'reference');
});

test('模拟扫描和当前工作台共用四线档读数，拒绝实机/模拟混用、断开和地址重复',()=>{
  const config={...defaultSetting,mode:'四线电阻',range:'auto'};
  const sim=time=>({reading:{time,voltage:5.0028,reference:5.003},settings:{a:{CH1:config}},scopes:{}});
  const current=scalarSeries({deviceId:'a',field:'measurement'},[sim(120)]);
  const state=createScan({...setup,reference:'',simulation:true,count:1},sim(0),0);
  assert.deepEqual(consumeScan(state,[sim(120)]),[{time:120,values:[current.points[0].value]}]);
  assert.equal(scanValue(sim(124),'a',false).fault,'missing');
  assert.equal(scanValue({...sim(125),settings:{}},'a',true).fault,'mode');
  const targets=[{id:'a',model:'34401A',address:'COM1'},{id:'b',model:'DMM6500',address:'COM2'}];
  const status=()=>({connected:true,capabilities:{connectionId:9,fields:['measurement']}});
  const source=snap(12,fres(11),fres(12));
  assert.equal(scanIssue(targets,status,source,false),undefined);
  assert.equal(scanIssue(targets,()=>({connected:false}),source,false),'changed');
  assert.equal(scanIssue([...targets,targets[0]],status,source,false),'duplicate');
  assert.notEqual(scanConnection(targets,status),scanConnection(targets,()=>({capabilities:{connectionId:10}})));
});

test('插件离线渲染只有实际档案，提供接入指引，按档位启用扫描',()=>{
  const meters=[{...fixture('dmm','34401A'),address:'COM15'}];
  const status=()=>({connected:true,capabilities:{fields:['measurement']}});
  const view=(read,profiles=meters)=>m.exports.renderScanner({meters:profiles,initialId:id,choose:()=>assert.fail(),samples:[sample(1,read)],status,simulation:false});
  assert.match(view(fres(1),[]),/请先在管理页添加万用表/);
  assert.match(view({...fres(1),function:'RES'}),/type="submit"[^>]*disabled/);
  assert.match(view(fres(5)),/34401A · COM15/);
  assert.doesNotMatch(view(fres(5)),/CH[1-4]|type="submit"[^>]*disabled/);
});
