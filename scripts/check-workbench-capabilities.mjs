import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const { outputFiles } = await build({
  stdin: { contents: `
    export * from './src/workbenchCapabilities';
    export * from './src/workbenchBindings';
    export { liveColumnKey } from './src/workbench';
    export { devices } from './src/model';
    export * from './src/widgetData';
    export * from './src/adapterSession';
    export { iviReading } from './src/iviReadings';
    export * from './src/generatorReading';
    export { tickPrecision } from './src/chartPresentation';
    export { builtinAdapter, bindingFor } from './src/adapterRegistry';
    export { connectionDraft, instrumentTarget, meterSerialDefaults, supplySerialDefaults } from './src/connection';
    export { needsSerialRemote } from './src/instrumentProfiles';
    export { readAdapterSettings } from './src/adapterSnapshots';
    export { readBackgroundSettings } from './src/initialInstrumentState';
    export { resolveDriver } from './src/adapterRegistry';
    import { createElement } from 'react';
    import { renderToStaticMarkup } from 'react-dom/server';
    import { ModelCapabilityInfo, useModelCapabilities } from './src/ModelCapabilityInfo';
    import { LanguageContext } from './src/i18n';
    import { capabilitiesFor } from './src/modelCapabilities';
    export { describeForAi } from './src/instrumentCapabilities';
    function ModelPreview({ device, compact }) {
      return createElement(ModelCapabilityInfo, { info: capabilitiesFor(useModelCapabilities(), device), compact });
    }
    export const renderDetails = (device, language, compact = false) => renderToStaticMarkup(
      createElement(LanguageContext.Provider, { value: language }, createElement(ModelPreview, { device, compact })));
  `, resolveDir: process.cwd() },
  jsx: 'automatic', bundle: true, platform: 'node', format: 'cjs', write: false, loader: { '.png': 'dataurl', '.css': 'empty' },
});
const m = {};
Function('module', 'require', outputFiles[0].text)(m, createRequire(import.meta.url));
const { workbenchCapabilities, workspaceDevices, sourceFields, resolveField, analysisTable, hasPhysicalValues,
  scalarSeries, indicatorValue, mappedReading, generatorReading, builtinAdapter, legacyAnalysisSources } = m.exports;
test('单点和低波动曲线的相邻刻度可以区分，普通量程保留五位有效数字', () => {
  const { tickPrecision } = m.exports;
  for (const center of [1.5, -1.5, 1000, 1e-8]) {
    const delta = Math.abs(center) * 1e-6;
    const digits = tickPrecision(center - delta, center + delta);
    const labels = [-2, -1, 0, 1, 2].map(i => (center + i * delta / 2).toPrecision(digits));
    assert.equal(new Set(labels).size, 5);
  }
  assert.equal(tickPrecision(0, 1000), 5);
  assert.equal(tickPrecision(0, 0), 5);
});

const fixture = (kind, vendor, model) => ({id:'own-13', kind, vendor, model, transport:'USB'});
const utg = fixture('generator','UNI-T','UTG1022X');
const sdg = fixture('generator','SIGLENT','SDG1062X Plus');
const scope = fixture('scope','SIGLENT','SDS1204X HD');
const mho = fixture('scope','RIGOL','MHO934');
const power = fixture('supply','RIGOL','DP832');
const meter = fixture('dmm','Keysight','34461A');
const connected = {status:'connected',connectionId:4};
const live = (device, extra) => workbenchCapabilities(device, {...connected,...extra});
const mapped = device => ({mapping:{adapter:builtinAdapter(device)},physicalChannels:builtinAdapter(device).channels});
const project = (device, options) => workspaceDevices([device], () => ({connected:true,capabilities:live(device,options)}))[0];
const ids = (d,type='number') => sourceFields(type,d).map(f=>f.id);
const sample = (time, reading) => ({reading:{time},physical:{'own-13':reading},settings:{},scopes:{}});
const source = (field,channel='CH1') => ({deviceId:'own-13',channel,field});

test('工作台按当前通道和驱动能力绑定，参数示波器、串口、错配和 IVI 不借用通用波形',()=>{
  const session={scopeProfile:{waveform:true},scopeSession:()=>assert.fail(),physicalChannels:2};
  assert.deepEqual(ids(project(mho,mapped(mho)),'waveform'),[]);
  assert.deepEqual(ids(project(scope,{...session,transport:'serial'}),'spectrum'),[]);
  assert.deepEqual(ids(project(scope,{...session,iviDriver:true}),'waveform'),[]);
  assert.deepEqual(ids(project(scope,{...session,mappingMismatch:true}),'waveform'),[]);
  const d=project(scope,session);
  assert.deepEqual(sourceFields('waveform',d)[0].channels,['all','CH1','CH2']);
  assert.equal(resolveField('waveform',d,source('waveform','CH3')),undefined);
  assert.equal(scope.channelCount,undefined);
  assert.equal(sourceFields('waveform',scope)[0].channels.length,5);
  assert.deepEqual(workbenchCapabilities({...scope,transport:'RS-232'}).fields,[]);
});
test('电源按实测字段派生功率，仅设定值不可当作实测，万用表须有档位和读数',()=>{
  assert.deepEqual(ids(project(power,mapped(power))),['voltage','current','power']);
  const only = (device,keys) => {
    const a=builtinAdapter(device);
    return project(device,{mapping:{adapter:{...a,fields:a.fields.filter(f=>keys.includes(f.key))}}});
  };
  assert.deepEqual(ids(only(power,['voltage','setVoltage'])),['voltage']);
  assert.deepEqual(ids(only(power,['setVoltage','currentLimit'])),[]);
  assert.deepEqual(ids(only(meter,['mode'])),[]);
  assert.deepEqual(ids(project(meter,mapped(meter))),['measurement']);
  assert.deepEqual(ids(project(meter,{iviDriver:true,showMeterPanel:true})),['measurement']);
  assert.deepEqual(ids(project(meter,{showMeterPanel:true,meterIdentityMismatch:true})),[]);
  assert.deepEqual(live(power,{iviDriver:true,showSupplyPanel:true}).fields,[]);
});
test('信号源回读可在首笔前绑定。旧版列顺序、模拟配置和用户档案均不改变',()=>{
  for(const device of [utg,sdg]){
    const d=project(device,device===utg?mapped(device):{readGenerator:()=>assert.fail(),physicalChannels:2});
    assert.deepEqual(ids(d),['frequency','amplitude']);
    assert.deepEqual(ids(d,'indicator'),['output']);
    assert.deepEqual(ids(d,'spectrum'),[]);
    assert.deepEqual(ids(device,'waveform'),['waveform']);
    assert.deepEqual(legacyAnalysisSources([d]),legacyAnalysisSources([device]));
    assert.equal(analysisTable('live',[d],[],x=>x).columns.length,4);
    assert.equal(workbenchCapabilities(device).fields.includes('frequency'),true);
  }
  assert.deepEqual(live(sdg,{generatorProfile:{mismatch:true},readGenerator:()=>assert.fail()}).fields,[]);
  assert.deepEqual(live(utg,{...mapped(utg),mappingMismatch:true}).fields,[]);
});
test('关闭输出仍有设定值。只有峰峰值可发布成 Vpp，CH2 回读不会重复记录 CH1',()=>{
  const d=project(utg,mapped(utg));
  const a=builtinAdapter(utg);
  const one=mappedReading(a,1,{data:{output:'OFF',frequency:1500,amplitude:2,amplitudeUnit:'VPP'},errors:{}},undefined,4);
  const two=mappedReading(a,2,{data:{output:'ON',frequency:3000,amplitude:1,amplitudeUnit:'VRMS'},errors:{}},one,4);
  const history=[sample(1,one),sample(2,two)];
  assert.ok(hasPhysicalValues(history[0],utg.id));
  assert.equal(indicatorValue(source('output'),history[1]),false);
  assert.equal(indicatorValue(source('output','CH2'),history[1]),true);
  assert.deepEqual(scalarSeries(source('frequency'),history).points,[{time:1,value:1.5}]);
  assert.equal(scalarSeries(source('amplitude','CH2'),history).points.at(-1).value,null);
  const table=analysisTable('record',[d],history,x=>x,true);
  assert.deepEqual(table.units,['kHz','kHz','Vpp']);
  assert.deepEqual(table.rows,[[1.5,null,2],[null,3,null]]);
  assert.ok(table.columns[0].includes('设定频率'));
});
test('断线后实时曲线清空，重连只显示新会话，保存记录保留历史与空值', () => {
  const device = project(utg, mapped(utg));
  const history = [sample(1, generatorReading(1, {frequency: 1000}, undefined, 3)), sample(2, undefined)];
  assert.deepEqual(scalarSeries(source('frequency'), history).points, []);
  history.push(sample(3, generatorReading(1, {frequency: 2500}, undefined, 4)));
  assert.deepEqual(scalarSeries(source('frequency'), history).points, [{time: 3, value: 2.5}]);
  assert.deepEqual(analysisTable('record', [device], history, x => x, true).rows, [[1], [null], [2.5]]);
});
test('原生信号源重连丢弃前次通道缓存，无效数字不进入曲线',()=>{
  const one=generatorReading(1,{frequency:1000,amplitude:0,output:false},undefined,7);
  const two=generatorReading(2,{frequency:NaN,amplitude:Infinity},one,8);
  assert.equal(two.generator.CH1,undefined);
  assert.equal(hasPhysicalValues(sample(2,two),sdg.id),false);
  assert.equal(scalarSeries(source('amplitude'),[sample(1,one)]).points[0].value,0);
});

const iviDevice = (device, iviClass) => ({...device, iviClass, iviLogicalName: 'Test'});
const snapshot = (d, channels, id = 4) => m.exports.iviReading({iviClass:d.iviClass, channels},d.iviClass,id);
const fromIvi = (device, reading) => project(device,{iviDriver:true,iviReading:reading});
test('IVI 电源使用驱动原始通道名和设定值，不能提供实测功率', () => {
  const d = iviDevice(power,'IviDCPwr');
  const first = snapshot(d,[{name:'DC +', values:{voltageLevel:3.3,outputEnabled:false}},
    {name:'Vaux',values:{currentLimit:0.3,voltageLevel:0}}]);
  const view = fromIvi(d,first);
  assert.deepEqual(ids(view),['iviVoltage','iviLimit']);
  assert.deepEqual(sourceFields('number',view)[1].channels,['Vaux']);
  assert.equal(indicatorValue(source('iviOutput','DC +'), sample(1,first)),false);
  assert.equal(hasPhysicalValues(sample(1,first), d.id),true);
  assert.deepEqual(analysisTable('IVI',[view],[sample(1,first)],x=>x,true).rows,[[3.3,0,0.3]]);
  assert.equal(resolveField('number',view,source('voltage','DC +')),undefined);
  assert.deepEqual(ids(fromIvi(d,{...first,connectionId:3})),[]);
});
test('IVI 信号源波形切换后撤下缺失字段，回读保留 Hz 和 V，通道换序仍按名称绑定', () => {
  const d = iviDevice(utg,'IviFgen');
  const ac = {name:'Output B',values:{frequency:2500,amplitude:2}};
  const dc = {name:'Output A',values:{offset:1}};
  const first = snapshot(d,[ac,dc]);
  const second = snapshot(d,[dc,{...ac,values:{frequency:1500}}]);
  const display = fromIvi(d,first);
  const frequency = source('iviFrequency',ac.name);
  assert.deepEqual(ids(fromIvi(d,second)),['iviFrequency','iviOffset']);
  assert.deepEqual(ids(display,'waveform'),[]);
  assert.deepEqual(analysisTable('IVI',[display],[sample(1,first)],x=>x,true).units,['Hz','V','V']);
  assert.deepEqual(scalarSeries(frequency,[sample(1,first),sample(2,second)]).points.map(p=>p.value),[2500,1500]);
  assert.equal(resolveField('number',display,source('iviFrequency',dc.name)),undefined);
});
test('IVI 示波器设置回读不伪造波形，不接受重复通道或错误类型', () => {
  const d = iviDevice(scope,'IviScope');
  const ch = {name:'Probe1',values:{enabled:true,verticalRange:1,verticalOffset:NaN}};
  const first = snapshot(d,[ch]);
  const view = fromIvi(d,first);
  assert.deepEqual(ids(view),['iviRange']);
  assert.deepEqual(ids(view,'indicator'),['iviEnabled']);
  assert.deepEqual(ids(view,'spectrum'),[]);
  assert.equal(indicatorValue(source('iviEnabled',ch.name),sample(1,first)),true);
  assert.throws(()=>snapshot(d,[ch,{...ch,name:'probe1'}]),/IVI_UNSUPPORTED/);
  assert.throws(()=>m.exports.iviReading(first.ivi,'IviFgen',4),/IVI_UNSUPPORTED/);
});

test('映射电源只回读 CH2 时，CH1 数值仍可见且不会重复采样', () => {
  const a = builtinAdapter(power);
  const one = mappedReading(a, 1, {data:{voltage:3,current:0.5},errors:{}});
  const two = mappedReading(a, 2, {data:{voltage:5,current:0.2},errors:{}}, one);
  assert.deepEqual(scalarSeries(source('power'), [sample(1,one),sample(2,two)]).points, [{time:1,value:1.5}]);
});

test('命令库、档案与管理卡片仅显示连接资料和命令数，AI 保留功能描述', () => {
  const dmm = fixture('dmm', 'Keithley', 'DMM6500');
  for (const [device, language, compact, labels] of [
    [dmm, 'zh-CN', false, ['协议','接口','型号命令数']],
    [scope, 'en', false, ['Protocol','Interface','Model commands']],
    [power, 'zh-CN', true, ['协议','接口','型号命令数']],
  ]) {
    const html = m.exports.renderDetails(device, language, compact);
    assert.deepEqual([...html.matchAll(/<dt>(.*?)<\/dt>/g)].map(match => match[1]), labels);
    assert.doesNotMatch(html, /<details|功能清单|面板功能|读写|只读|只写|不支持|项可读|项可写|实测|实机验证|Panel features|Instrument capabilities/i);
    assert.match(html, /SCPI/);
    assert.match(html, /<dd>[1-9]\d*<\/dd>/);
    if (device === scope) assert.match(html, /TCP ports in references.*5025/);
    if (device === power) assert.match(html, /取决于型号版本或选件/);
  }
  const report = m.exports.describeForAi(dmm, false);
  assert.equal(report.grantsControl, false);
  assert.equal(report.features.find(f => f.key === 'mode').access, 'readWrite');
});

test('34401A 旧串口档案补齐握手，身份匹配后先顺序读取设置，测量单独触发', async () => {
  const { connectionDraft, instrumentTarget, needsSerialRemote, bindingFor, makeAdapterSession, readAdapterSettings } = m.exports;
  const connection = {transport:'RS-232', port:'COM5', baudRate:4800, dataBits:7, parity:'even', stopBits:1, flowControl:'none', terminator:'lf'};
  const d = {...fixture('dmm','安捷伦','34401A'), connection, transport:connection.transport};
  const draft = connectionDraft('RS-232', d);
  assert.deepEqual(draft, {...connection, stopBits:2, flowControl:'dtr-high'});
  assert.equal(instrumentTarget(draft, true).endpoint.flowControl, 'dtr-high');
  assert.equal(needsSerialRemote(d), true);
  const other = {...d, model:'34461A'};
  assert.equal(needsSerialRemote(other), false);
  assert.deepEqual(connectionDraft('RS-232', other), connection);
  const adapter = builtinAdapter(d);
  assert.ok(bindingFor(adapter, d, 'HEWLETT-PACKARD,34401A,0,11-5-2'));
  assert.ok(bindingFor(adapter, d, 'Agilent Technologies,34401A,0,1'));
  assert.equal(bindingFor(adapter, d, 'HEWLETT-PACKARD,34410A,0,1'), undefined);
  const replies = {'FUNC?':'"VOLT"', 'VOLT:DC:RANG:AUTO?':'1', 'VOLT:DC:RANG?':'10', 'VOLT:DC:NPLC?':'10', 'READ?':'+1.23E+0'};
  const calls = [];
  let pending = false;
  const session = makeAdapterSession(adapter, 'exact', false, (_, run) => run(async (cmd, query) => {
    assert.ok(query && !pending && Object.hasOwn(replies, cmd), cmd);
    pending = true;
    calls.push(cmd);
    await Promise.resolve();
    pending = false;
    return replies[cmd];
  }));
  let snapshot;
  await readAdapterSettings(session, 1, true, () => true, (_, s) => { snapshot = s; });
  assert.deepEqual(calls, Object.keys(replies).slice(0, -1));
  assert.equal(snapshot.data.dcVoltageRange, 10);
  assert.equal(mappedReading(adapter, 1, await session.read(1, true)).value, 1.23);
  assert.equal(calls.filter(c => c === 'READ?').length, 1);
});

test('后台连接使用实机身份和内置映射，不跨档案查询、不触发采样、不写输出', async () => {
  const { readBackgroundSettings, resolveDriver } = m.exports;
  const d = fixture('dmm','HP / Agilent','34401A');
  const calls = [];
  const read = (device, identity) => readBackgroundSettings(device, resolveDriver(device), identity, 4, undefined,
    async (cmd, query) => {
      assert.ok(query);
      calls.push(cmd);
      return ({'FUNC?':'"RES"', 'RES:RANG?':'1000', 'RES:RANG:AUTO?':'0', 'RES:NPLC?':'1'})[cmd] ?? '0';
    }, () => assert.fail('不应调用 IVI'), () => true);
  const id = 'Agilent Technologies,34401A,TEST,1';
  assert.equal(await read(d, id.replace('34401A','34461A')), undefined);
  assert.equal(await read({...d, adapter:builtinAdapter(d)}, id), undefined);
  assert.deepEqual(calls, []);
  const result = await read(d, id);
  assert.equal(result.range, 1000);
  assert.equal(result.value, null);
  assert.deepEqual(calls, ['FUNC?', 'RES:RANG:AUTO?', 'RES:RANG?', 'RES:NPLC?']);
  calls.length = 0;
  const supply = await read(power, builtinAdapter(power).manufacturers[0] + ',DP832,TEST,1');
  assert.deepEqual(Object.keys(supply.channels), ['CH1','CH2','CH3']);
  assert.ok(calls.every(c => c.includes('?')));
});

test('2231A 和 34401A 各自保留串口参数，使用推荐设置不串改档案和端口', () => {
  const { connectionDraft, instrumentTarget, needsSerialRemote, meterSerialDefaults, supplySerialDefaults } = m.exports;
  const transport = 'RS-232';
  const defaults = { transport, port:'COM16', baudRate:9600, dataBits:8, parity:'none', stopBits:1, flowControl:'none', terminator:'lf' };
  const meter = { ...fixture('dmm','Agilent','34401A'), transport, connection: Object.freeze({...defaults, port:'COM15'}) };
  const supply = { ...fixture('supply','Keithley','2231A-30-3'), transport, connection: Object.freeze({...defaults}) };
  assert.ok(needsSerialRemote(supply) && needsSerialRemote(meter));
  const dmm = connectionDraft(transport, meter);
  assert.deepEqual(dmm, {...defaults, port:'COM15', stopBits:2, flowControl:'dtr-high'});
  const psu = connectionDraft(transport, supply);
  assert.deepEqual(psu, defaults);
  assert.notEqual(instrumentTarget(psu, true).key, instrumentTarget(dmm, true).key);
  const custom = Object.freeze({...meterSerialDefaults(psu), baudRate:4800, parity:'odd', terminator:'crlf'});
  assert.deepEqual(connectionDraft(transport, {...supply, connection:custom}), custom);
  assert.deepEqual(supplySerialDefaults(custom), defaults);
  assert.deepEqual(supplySerialDefaults({...custom, port:'COM28'}), {...defaults, port:'COM28'});
  assert.deepEqual(connectionDraft(transport, meter), dmm);
});

test('工作台按档案区分同型号不同串口，明确换源后保留通道、布局和命令目标', () => {
  const { devices, sourceReplacements, switchWorkbenchSource, workbenchDeviceUsage, liveColumnKey } = m.exports;
  const meter = devices.find(d => d.kind === 'dmm' && d.model === '34401A');
  const supply = devices.find(d => d.kind === 'supply');
  const selected = [meter, supply];
  const live = [{...meter,id:'dmm-user',address:'COM15'}, {...supply,id:'psu-user',address:'COM16'}];
  const available = [...selected,...live];
  const reading = {deviceId:meter.id,field:'measurement'};
  const volts = {deviceId:supply.id,field:'voltage',channel:'CH1'};
  const widgets = [
    {id:'m',type:'number',source:reading,rect:{x:0,y:0,width:4,height:3}},
    {id:'v',type:'number',source:volts},
    {id:'c',type:'command',commandDeviceId:supply.id,commandShortcuts:[{deviceId:meter.id,command:'*IDN?'}]},
    {id:'a',type:'analysis',source:reading,secondarySource:volts,analysis:{source:'live',comparisonColumns:[liveColumnKey(volts)]}},
    {id:'r',type:'analysis',source:reading,analysis:{source:'saved:1'}},
    {id:'math',type:'math',math:{operation:'overlay',first:{device:volts},second:{widgetId:'a',channel:liveColumnKey(reading)}}},
  ];
  const bench = {deviceIds:selected.map(d=>d.id),widgets};
  const options = (view,online=live) => sourceReplacements(view.widgets,available,online,workbenchDeviceUsage(view,available,[]).selected);
  assert.deepEqual(options(bench).map(o=>o.candidates.map(d=>d.id)),[['dmm-user'],['psu-user']]);
  assert.deepEqual(options(bench,[]),[]);
  const step = switchWorkbenchSource(bench,selected,meter.id,live[0].id);
  const next = switchWorkbenchSource(step,[...selected,live[0]],supply.id,live[1].id);
  assert.deepEqual(options(next),[]);
  assert.deepEqual(next.deviceIds,available.map(d=>d.id));
  const [meterCard,v,c,a,r,math] = next.widgets;
  assert.deepEqual(meterCard.rect,widgets[0].rect);
  assert.equal(meterCard.source.deviceId,'dmm-user');
  assert.deepEqual(v.source,{...volts,deviceId:'psu-user'});
  assert.deepEqual(c,widgets[2]);
  assert.deepEqual(r,widgets[4]);
  assert.equal(a.analysis.comparisonColumns[0],liveColumnKey(v.source));
  assert.equal(math.math.second.channel,liveColumnKey(meterCard.source));
  assert.deepEqual(math.math.first.device,v.source);
  assert.equal(bench.widgets[0].source.deviceId,meter.id);
  assert.equal(switchWorkbenchSource({widgets},available,meter.id,live[0].id).deviceIds,undefined);
});

test('工作台不猜测同类多台的目标，排除通道不足、发布字段不符、已选在线和命令控件', () => {
  const { devices, sourceReplacements } = m.exports;
  const old = devices.find(d => d.kind === 'supply');
  const view = (id, channels, fields) => workspaceDevices([{...old,id}],()=>({connected:true,capabilities:{channels,fields}}))[0];
  const online = [view('one',1,['voltage']),view('wrong',3,['current']),view('a',3,['voltage']),view('b',2,['voltage'])];
  const widgets = [{type:'number',source:{deviceId:old.id,field:'voltage',channel:'CH2'}}];
  const all = [old,...online];
  assert.deepEqual(sourceReplacements(widgets,all,online,[old])[0].candidates.map(d=>d.id),['a','b']);
  assert.deepEqual(sourceReplacements(widgets,all,all,[old]),[]);
  assert.deepEqual(sourceReplacements(widgets,all,all,[])[0].candidates,[old]);
  assert.deepEqual(sourceReplacements([{type:'command',commandDeviceId:old.id}],all,online,[old]),[]);
});
