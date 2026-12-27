import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
const { outputFiles } = await build({ stdin: { contents: `
export * from './src/adapterRegistry';
export * from './src/adapterCore';
export * from './src/adapterSession';
export { encodeConfig, decodeConfig } from './src/configTransfer';
`, resolveDir: process.cwd() }, write: false, bundle: true, platform: 'node', format: 'cjs' });
const m = {};
Function('module', 'require', outputFiles[0].text)(m, createRequire(import.meta.url));
const { adapters, selectAdapter, builtinAdapter, bindingFor, makeAdapterSession, readChannel, writeField,
  parseAdapter, encodeConfig, decodeConfig, mappedReading } = m.exports;
const device = { kind:'generator', id:'own-id', vendor:'优利德', model:'UTG1022X', identity:'SIM',
  transport:'USB', address:'USB0::0x1234::0x2233::A::INSTR', commands:[] };
const unit = builtinAdapter(device);

test('四类映射按完整身份匹配，错误厂商、错型号、IVI 与旧版万用表覆盖不会借用映射', () => {
  const kinds = {};
  for (const a of adapters) for (const model of a.models) {
    const d = {kind:a.kind, vendor:a.vendor, model};
    kinds[a.kind] = (kinds[a.kind] ?? 0) + 1;
    assert.equal(selectAdapter(d), a);
    assert.equal(bindingFor(a, d, a.manufacturers[0] + ',' + model + ',123,456').match, 'exact');
    assert.equal(bindingFor(a, d, 'Other,' + model), undefined);
    assert.equal(bindingFor(a, d, a.manufacturers[0] + ',' + model + '-INVALID'), undefined);
    assert.equal(selectAdapter({...d, iviLogicalName:'Lab'}), undefined);
    assert.equal(selectAdapter({...d, meterControls:{}}), undefined);
  }
  assert.equal(Object.keys(kinds).length, 4);
  assert.ok(Object.values(kinds).every(n=>n>=2));
});
test('仅确认系列时可读不可写，拒绝写入时不会发送任何指令', async () => {
  const binding = bindingFor(unit,device,'UNI-T Technologies,UTG1000X,S,F');
  const sent = [];
  const s = makeAdapterSession(unit,binding.match,false,(_,task)=>task(async cmd=>{sent.push(cmd);return '0'}));
  await assert.rejects(s.write(1,'output','ON'), /readonly/);
  assert.deepEqual(sent,[]);
  await s.read(2);
  assert.ok(sent.every(cmd=>cmd.startsWith(':CHAN2:') && cmd.endsWith('?')));
  assert.equal(sent.filter(cmd=>cmd.includes('WAV?')).length,1);
});
test('映射跨档案导入导出保留版本和校验，禁止循环依赖、拼接命令和伪字段', () => {
  const data = {kind:'device', devices:[{device:{...device,adapter:unit}}]};
  const restored = decodeConfig(encodeConfig(data),'device');
  assert.deepEqual(restored.devices[0].device.adapter,unit);
  assert.equal(selectAdapter({...device,adapter:unit,model:'UTG1042X'}),undefined);
  for (const bad of [{key:'constructor'},{query:':CHAN{ch}::OUTP?'},{write:'{value}'},{query:':OUTP ON;:OUTP?'},{write:':CHAN{ch}:X {value}\n*RST'},
    {readRequires:{output:['OFF']}},{requires:{missing:['X']}},{choices:{'ON;*RST':[]}}])
    assert.throws(()=>parseAdapter({...unit,fields:[{...unit.fields[0],...bad},...unit.fields.slice(1)]}));
  assert.throws(()=>parseAdapter({...unit,version:999}));
});
test('写入后对比真实回读，写入失败不重试，通信超时终止本批查询',async()=>{
  const cmds=[];
  await assert.rejects(writeField(unit,'output',1,'ON', async cmd=>{cmds.push(cmd);return '0'}),/verify/);
  assert.deepEqual(cmds,[':CHAN1:OUTP ON',':CHAN1:OUTP?']);
  await assert.rejects(readChannel(unit,1,async cmd=>{cmds.push(cmd);throw Error('timeout')}),/timeout/);
  assert.equal(cmds.length,3);
  await assert.rejects(writeField(unit,'output',0,'ON',async()=>assert.fail()),/unsupported/);
});
test('工作台只收真实量值，区分电源实测和设定、万用表过载和无效',()=>{
  const a=adapters.find(a=>a.kind==='supply');
  const pre=mappedReading(a,1,{data:{voltage:0,current:0,setVoltage:5,output:'OFF'},errors:{}});
  const both=mappedReading(a,2,{data:{current:1.2},errors:{}},pre);
  assert.equal(both.channels.CH1.voltage,0);
  assert.equal(both.channels.CH2.voltage,null);
  const d=adapters.find(a=>a.kind==='dmm');
  assert.equal(mappedReading(d,1,{data:{mode:'RES'},errors:{reading:{code:'overload'}}}).quality,'overload');
  assert.equal(mappedReading(d,1,{data:{mode:'RES'},errors:{}}).quality,'unavailable');
});

test('开启输出前复核同通道设置，外部变更阻止开启，关闭时不依赖快照', async () => {
  const a = adapters.find(a => a.models.includes('DP832'));
  const values = { output: 'OFF', currentLimit: '1', setVoltage: '3.3', voltage: '0', current: '0', power: '0' };
  const writes = [];
  const s = makeAdapterSession(a,'exact',false,(ch,task)=>task(async (command,query)=>{
    if (!query) { writes.push(command); values.output = command.split(',')[1]; return ''; }
    const field = a.fields.find(f=>f.query.replaceAll('{ch}', String(ch)) === command);
    return values[field.key] ?? 'CV';
  }));
  const previous = await s.read(2);
  values.setVoltage = '5';
  await assert.rejects(s.write(2,'output','ON',previous.data), /condition: setVoltage/);
  assert.deepEqual(writes,[]);
  await s.write(2,'output','ON',(await s.read(2)).data);
  await s.write(2,'output','OFF');
  assert.deepEqual(writes,[':OUTP CH2,ON',':OUTP CH2,OFF']);
});
