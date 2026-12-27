import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
const { outputFiles } = await build({
  stdin:{contents:"export * from './src/driverPackages'; export {builtinAdapter} from './src/adapterRegistry';",resolveDir:process.cwd()},
  platform:'node',bundle:true,format:'cjs',write:false,
});
const bundle = {};
Function('module','require',outputFiles[0].text)(bundle,createRequire(import.meta.url));
const { driverTask,detachDriverHistory,driverQuery,parseDriverPackage,previewDriverPackage,utgSweepExample:pkg,builtinAdapter,
  planDriverChange,applyDriverChange,driverHistory,readInstalledDriver }=bundle.exports;
const d = {kind:'generator',model:'UTG1022X',vendor:'UNI-T',id:'utg-a',address:'COM3'};
const other = {...d,id:'utg-b',address:'COM4'};
const meter = {kind:'dmm',model:'34461A',vendor:'Keysight',id:'meter'};
const meterPkg = {...pkg,kind:'dmm',model:'34461A',vendor:'Keysight',id:'fixture.meter',source:'offline fixture',
  fields:[{key:'testRange',type:'number',query:'VOLT:DC:RANG?',unit:'V'}],samples:[{key:'testRange',response:'10',expected:10}]};

function storage(){
  const store=new Map();
  globalThis.localStorage={setItem:(k,v)=>store.set(k,v),getItem:k=>store.get(k)??null,removeItem:k=>store.delete(k)};
}

test('驱动包保留内置映射，通道选择隔离，覆盖两类仪器档案',()=>{
  for(const [device,manifest] of [[d,pkg],[meter,meterPkg]]){
    const {adapter}=previewDriverPackage(device,manifest);
    const original=builtinAdapter(device);
    assert.deepEqual(adapter.fields.slice(0,original.fields.length),original.fields);
    assert.deepEqual(adapter.manufacturers,original.manufacturers);
    assert.equal(adapter.channels,original.channels);
    assert.throws(()=>driverQuery(adapter,manifest.fields[0].key,original.channels+1));
  }
  const {adapter}=previewDriverPackage(d,pkg);
  assert.equal(driverQuery(adapter,'sweepStart',2),':CHAN2:SWE:FREQ:STAR?');
  assert.throws(()=>driverQuery(adapter,'frequency',1));
  assert.throws(()=>previewDriverPackage(d,meterPkg));
  assert.throws(()=>previewDriverPackage({...d,vendor:'other'},pkg));
  assert.throws(()=>previewDriverPackage({...d,iviLogicalName:'x'},pkg));
  assert.throws(()=>previewDriverPackage({...d,vendor:'SIGLENT',model:'SDG1062X Plus'},{...pkg,vendor:'SIGLENT',model:'SDG1062X Plus'}));
});

test('拒绝写入、脚本、复合命令、触发、校准及不匹配的应答',()=>{
  for(const query of ['*RST','AB?;OUTP 1','READ?','CAL:TEST?','MEAS?','INIT?','SAVE?','SYST:ERR?','SYST:DEL?','READ:VOLT?','SYS:RUN?','READ?\nRST']){
    assert.throws(()=>parseDriverPackage({...meterPkg,fields:[{...meterPkg.fields[0],query}]}),query);
  }
  assert.throws(()=>parseDriverPackage({...meterPkg,fields:[{...meterPkg.fields[0],write:'VOLT {value}'}]}));
  assert.throws(()=>parseDriverPackage({...pkg,script:'doSomething()'}));
  assert.throws(()=>parseDriverPackage({...pkg,samples:pkg.samples.slice(1)}));
  assert.throws(()=>parseDriverPackage({...meterPkg,samples:[{key:'testRange',response:'2',expected:10}]}));
  assert.throws(()=>previewDriverPackage(d,{...pkg,channels:1}));
  assert.throws(()=>previewDriverPackage(d,{...pkg,manufacturers:['other']}));
});

test('独立驱动包为未映射档案明确声明制造商和通道',()=>{
  const unknown={...meter,model:'demo-meter'};
  const first={...meterPkg,model:unknown.model};
  assert.throws(()=>previewDriverPackage(unknown,first));
  const {adapter}=previewDriverPackage(unknown,{...first,channels:1,manufacturers:['Keysight Technologies']});
  assert.deepEqual(adapter.fields,first.fields);
  assert.equal(adapter.fields[0].write,undefined);
});

test('按档案安装、升级、回退与卸载，断开失败和人工修改不覆盖',()=>{
  storage();
  let device={...d};
  const apply=(current,adapter)=>{device={...current,adapter};return true;};
  const first=planDriverChange(device,pkg);
  assert.throws(()=>applyDriverChange(device,undefined,first,()=>false));
  assert.equal(driverHistory(device),undefined);
  applyDriverChange(device,undefined,first,apply);
  assert.equal(readInstalledDriver(device).id,pkg.id);
  assert.equal(readInstalledDriver(other),undefined);
  assert.throws(()=>planDriverChange(device,pkg,driverHistory(device)));
  const update=planDriverChange(device,{...pkg,version:'1.0.1'},driverHistory(device));
  applyDriverChange(device,driverHistory(device),update,apply);
  assert.equal(readInstalledDriver(device).version,'1.0.1');
  const restored=planDriverChange(device,pkg,driverHistory(device),true);
  applyDriverChange(device,driverHistory(device),restored,apply);
  assert.equal(readInstalledDriver(device).version,'1.0.0');
  const changed={...device,adapter:{...device.adapter,source:'manual'}};
  assert.equal(readInstalledDriver(changed),undefined);
  assert.throws(()=>applyDriverChange(changed,driverHistory(device),undefined,apply));
  applyDriverChange(device,driverHistory(device),undefined,apply);
  assert.equal(device.adapter,undefined);
  assert.equal(readInstalledDriver(device),undefined);
});

test('适配任务只包含指定的资料，不附带地址与序列号，专用驱动仅请求诊断',()=>{
  storage();
  const task=driverTask({...d,identity:'UNIQUE-PRIVATE-ID'},'sweep','p.22','1000');
  const json=JSON.stringify(task);
  assert.ok(!json.includes(d.address) && !json.includes('UNIQUE-PRIVATE-ID'));
  assert.equal(task.template.deviceId,d.id);
  assert.ok(task.gaps.some(g=>g.key==='sweep'));
  assert.ok(task.fields.some(f=>f.key==='frequency'));
  assert.equal(task.manual,'p.22');
  const dedicated=driverTask({...d,model:'SDG1062X Plus',vendor:'SIGLENT'},'','','');
  assert.ok(dedicated.blocked && !dedicated.template);
});

test('已有自定义映射升级后可还原，首次安装拒绝替换同名字段',()=>{
  storage();
  const custom={...builtinAdapter(d),source:'custom rules'};
  let device={...d,adapter:custom};
  const apply=(current,adapter)=>{device={...current,adapter};return true;};
  const first=planDriverChange(device,pkg);
  applyDriverChange(device,undefined,first,apply);
  assert.ok(readInstalledDriver(device));
  applyDriverChange(device,driverHistory(device),undefined,apply);
  assert.deepEqual(device.adapter, custom);
  const duplicate={...pkg,fields:[{...pkg.fields[0],key:'frequency'}],samples:[{...pkg.samples[0],key:'frequency'}]};
  assert.throws(()=>previewDriverPackage(device,duplicate));
});

test('已修改档案可单独解除版本历史，不覆盖人工配置',()=>{
  storage();
  let device={...d};
  const apply=(current,adapter)=>{device={...current,adapter};return true;};
  applyDriverChange(device,undefined,planDriverChange(device,pkg),apply);
  const installed=driverHistory(device);
  assert.throws(()=>detachDriverHistory(device,installed));
  const custom={...builtinAdapter(d),source:'manual override'};
  device={...device,adapter:custom};
  detachDriverHistory(device,installed);
  assert.equal(driverHistory(device),undefined);
  assert.deepEqual(device.adapter,custom);
  assert.ok(planDriverChange(device,pkg));
});
