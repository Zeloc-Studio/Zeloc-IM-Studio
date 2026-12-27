import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const bundle = await build({ stdin: { resolveDir: process.cwd(), contents: `
  export * from './src/discover507';
  export * from './src/resourceHub';
  export * from './src/connection';` }, bundle: true, write: false, platform: 'node', format: 'esm' });
const { detectedEndpoints, endpointKey, discoveryConnection, discoveryRequest, discoveryDraft, compatibleIvi,
  identifyModel, discoveryMatch, connectionDraft } = await import('data:text/javascript;base64,' +
  Buffer.from(bundle.outputFiles[0].contents).toString('base64'));

const usb = 'USB0::0x05E6::0x6500::012345::INSTR';
const alternate = 'USB0::1510::25856::012345::0::INSTR';
const resources = {
  serial: [{ port:'COM16', name:'Serial' }], usb: [], lan: [],
  visa: { system: { available:true, resources:['GPIB0::2::INSTR'] },
    'pyvisa-ivi': { available:true, resources:[alternate] },
    'pyvisa-py': { available:true, resources:[usb,'TCPIP0::scope.local::inst0::INSTR'] } },
  ivi: { logicalNames:['meter','scope','other','unknown'], logicalResources:{ meter: alternate, scope: usb, other: usb.replace('012345','12345') },
    logicalClasses:{ meter:['IviDmm'], scope:['IviScope'], other:['IviDmm'], unknown:['IviDmm'] } },
};
const rows = detectedEndpoints(resources);
const find = type => rows.find(row => row.config.transport === type);
const models = [
  {vendor:'Keithley', model:'DMM6500', kind:'dmm'},
  {vendor:'Agilent', model:'34401A', kind:'dmm'},
  {vendor:'SIGLENT', model:'SDG1062X Plus', kind:'generator'},
  {vendor:'SIGLENT', model:'SDS1204X HD', kind:'scope'},
  {vendor:'Keithley', model:'2231A-30-3', kind:'supply'},
];
const identity = 'Keithley Instruments,Inc.,MODEL DMM6500,012345,1.7';
const unit = identifyModel(identity,models);
const serial = discoveryConnection(find('RS-232'), resources);
const device = discoveryDraft(unit, serial);
const recent = { [device.id]: { identity, address:device.address, at:10 } };

test('识别四类面板，兼容品牌别名、厂商逗号和型号前缀，保留序列号前导零', () => {
  assert.deepEqual(unit,{ ...models[0],serial:'012345',firmware:'1.7',matched:true });
  for (const [response,kind] of [
    ['HEWLETT-PACKARD,34401A,0,1','dmm'],
    ['Siglent Technologies,SDG1062X Plus,AB,1','generator'],
    ['Siglent Technologies,SDS1204XHD,AB,1','scope'],
    ['Keithley Instruments,MODEL 2231A-30-3,AB,1','supply'],
  ]) assert.equal(identifyModel(response,models).kind,kind);
  assert.equal(device.identity,'');
});
test('未知、近似和歧义型号保守预填通用面板，拒绝无效应答', () => {
  assert.equal(identifyModel('UNKNOWN-MAKER,DMM6500,012345',models).kind,'generic');
  assert.equal(identifyModel('Siglent,SDG1022X Plus,1',models).matched,false);
  assert.equal(identifyModel(identity,[...models,{...models[0],kind:'scope'}]).kind,'generic');
  for(const bad of ['','*IDN?', '12,34', 'Keithley,DMM6500,1,2,3','Keithley,DMM6500\n*RST']) assert.equal(identifyModel(bad,models),undefined);
});
test('只向指定端点发身份查询，模拟或占用时拒绝，不自动进入远程模式', () => {
  assert.equal(rows.length,4);
  for(const row of rows) {
    const config = discoveryConnection(row,resources);
    assert.equal(discoveryRequest(config,true,true,false),undefined);
    assert.equal(discoveryRequest(config,true,false,true),undefined);
    const request = discoveryRequest(config,true,false,false);
    assert.deepEqual(request.identity,{query:'*IDN?'});
    assert.equal(request.serialRemote,false);
  }
  assert.equal(discoveryRequest(serial,false,false,false),undefined);
  assert.equal(discoveryConnection(find('USB'),resources).visaBackend,'pyvisa-ivi');
  assert.equal(discoveryConnection(find('LAN'),resources).visaBackend,'pyvisa-py');
  assert.equal(discoveryConnection(find('GPIB'),resources).visaBackend,'system');
  assert.deepEqual(compatibleIvi(connectionDraft('USB',{transport:'USB',address:usb}),resources,'dmm'),['meter']);
});
test('切换串口保留旧档案通信参数，不改写档案', () => {
  const old = { ...device, address:'COM6', connection:{ ...serial, port:'COM6', baudRate:115200, flowControl:'rts-cts' } };
  const config = discoveryConnection(find('RS-232'),resources,old);
  assert.equal(config.port,'COM16');
  assert.equal(config.baudRate,115200);
  assert.equal(config.flowControl,'rts-cts');
  assert.equal(old.connection.port,'COM6');
});
test('地址、序列号、手选档案冲突和过期历史各自独立处理', () => {
  const key = find('USB').key;
  const other = { ...device, id:'other', address:'COM5', connection:{ ...serial, port:'COM5' } };
  const noSerial = { ...unit,serial:undefined };
  const different = { ...unit,serial:'12345' };
  assert.equal(discoveryMatch(unit,endpointKey(device),[device],recent).status,'bound');
  assert.equal(discoveryMatch(different,endpointKey(device),[device],recent).status,'conflict');
  assert.equal(discoveryMatch(unit,key,[device],recent).status,'move');
  assert.equal(discoveryMatch(different,key,[device],recent).status,'new');
  assert.equal(discoveryMatch(different,key,[device],recent,device).status,'mismatch');
  assert.equal(discoveryMatch(noSerial,key,[device],recent).status,'new');
  assert.equal(discoveryMatch(noSerial,key,[device],recent,device).status,'manual');
  assert.equal(discoveryMatch(unit,key,[device],{[device.id]:{...recent[device.id],address:'COM2'}}).status,'new');
  assert.equal(discoveryMatch(unit,key,[device,other],{...recent,other:{identity,address:'COM5',at:10}}).status,'ambiguous');
});
