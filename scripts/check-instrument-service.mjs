import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
const { outputFiles } = await build({
  stdin: { contents: `
    export * from './src/adapterCore';
    export * from './src/adapterRegistry';
    export * from './src/instrumentCapabilities';
    export * from './src/instrumentService';
    export * from './src/featureLabels';
    export {createAiWorkspaceAdapter} from './src/aiWorkspaceAdapter';
    `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, loader: { '.png': 'dataurl', '.css': 'empty' },
});
const m = {};
Function('module','require',outputFiles[0].text)(m,createRequire(import.meta.url));
const {adapters,parseAdapter,describeInstrument,featureCatalog,featureLabels,
  createAiWorkspaceAdapter,makeInstrumentService,bindingFor} = m.exports;
const profile = (kind,vendor,model) => ({kind,vendor,model});
const utg=profile('generator','优利德','UTG1022X');
const mapped=adapters.find(a=>a.models.includes(utg.model));
const access=(d,k)=>describeInstrument(d).features.find(f=>f.key===k)?.access;

test('四类映射的每个字段都有标准键和界面名，数量、通道与声明一致',()=>{
  for(const [kind,keys] of Object.entries(featureCatalog)){
    assert.equal(keys.length,new Set(keys).size);
    for(const k of keys) assert.ok(featureLabels[k],kind+'.'+k);
  }
  for(const a of adapters) for(const model of a.models){
    const report=describeInstrument(profile(a.kind,a.vendor,model));
    assert.equal(report.driver,'mapped');
    assert.equal(report.channels,a.channels);
    assert.equal(report.features.filter(f=>f.verification==='pending').length,a.fields.length);
    for(const f of a.fields){
      assert.ok(featureCatalog[a.kind].includes(f.key));
      const entry=report.features.find(item=>item.key===f.key);
      assert.equal(entry.access,f.write?'readWrite':'read');
      assert.equal(entry.unit,f.unit);
    }
  }
});
test('原生四类按能力表区分只读、操作、波形传输和历史实测范围',()=>{
  const sdg=profile('generator','鼎阳','SDG1062X Plus');
  const legacy={...sdg,model:'SDG1024X Plus'};
  assert.equal(access(legacy,'frequency'),'read');
  assert.equal(access(legacy,'arbUpload'),'unknown');
  assert.equal(access(sdg,'arbUpload'),'action');
  const verified=describeInstrument(sdg).features.filter(f=>f.verification==='verified');
  assert.deepEqual(verified.map(f=>f.key),['frequency']);
  assert.match(verified[0].tested.scope,/CH1/);
  const meter=profile('dmm','Keithley','DMM6500');
  assert.equal(describeInstrument(meter).features.find(f=>f.key==='mode').tested.firmware,'1.7.18a');
  assert.equal(access(profile('supply','吉时利','2231A-30-3'),'output'),'readWrite');
  const sds=profile('scope','SIGLENT','SDS1204X HD');
  assert.equal(access(sds,'waveform'),'read');
  assert.equal(access({...sds,model:'SDS1202X-E'},'waveform'),'unknown');
  assert.equal(describeInstrument({...sds,model:'SDS1202X-E'}).channels,2);
  for(const d of [sdg,sds,meter]) assert.equal(describeInstrument({...d,vendor:'Wrong'}).driver,'terminal');
});
test('自定义、IVI 与错误档案不会借用内置能力，缺口声明必须有依据且不能冲突',()=>{
  assert.equal(access(utg,'modulation'),'unmapped');
  assert.equal(access(profile('scope','RIGOL','MHO934'),'waveform'),'unmapped');
  assert.throws(()=>makeInstrumentService(undefined,()=>assert.fail()),/unsupported/);
  const gap={key:'arbUpload',status:'unmapped',evidence:'Manual 5'};
  const adapter=parseAdapter({...mapped,fields:[mapped.fields[0]],gaps:[gap,{...gap,key:'burst',status:'unsupported'}]});
  const d={...utg,adapter};
  assert.equal(access(d,'burst'),'unsupported');
  assert.equal(access(d,'arbUpload'),'unmapped');
  assert.equal(access(d,'frequency'),'unknown');
  assert.equal(access({...d,iviLogicalName:'Bench'},'output'),'unknown');
  assert.equal(describeInstrument({...d,model:'UTG1042X'}).driver,'invalid');
  for (const gaps of [[gap,gap],[{...gap,evidence:''}],[{...gap,key:'output'}]])assert.throws(()=>parseAdapter({...mapped,gaps}));
});
test('四类单项和局部批读复用会话，不发布不完整快照，错键不会提前触发采样',async()=>{
  for (const adapter of adapters) {
    const calls=[],published=[];
    const d=profile(adapter.kind,adapter.vendor,adapter.models[0]);
    const binding=bindingFor(adapter,d,adapter.manufacturers[0]+','+d.model);
    const service=makeInstrumentService(binding,async (ch,task,publish)=>{
      published.push(publish);
      return task(async(cmd,query)=>{
        calls.push(cmd);assert.ok(query);
        const f=adapter.fields.find(f=>f.query.replaceAll('{ch}',String(ch))===cmd);
        return f.type==='enum'?Object.keys(f.choices)[0]:'1';
      });
    });
    const first=adapter.fields.find(f=>!f.readRequires && !f.index);
    const ch=adapter.channels;
    await assert.rejects(service.readFeatures(ch,[first.key,'notAField']), /unsupported/);
    await assert.rejects(service.readFeature(0,first.key), /unsupported/);
    assert.equal(calls.length,0);
    assert.equal(await service.readFeature(ch,first.key),(await service.readFeatures(ch,[first.key,first.key])).data[first.key]);
    assert.equal(calls.length,2);
    await service.read(ch);
    assert.deepEqual(published,[false,false,true]);
    assert.ok(!calls.includes('READ?'));
  }
});
test('AI 设备详情只读同一能力目录，静态声明不授予实机权限',()=>{
  for (const d of [utg,profile('scope','RIGOL','MHO934'),profile('dmm','Keysight','34461A'),profile('supply','RIGOL','DP832')]) {
    const device={...d,id:'sample',transport:'USB',address:'USB0::X',identity:'',commands:[]};
    for(const simulationEnabled of [true,false]){
      const workspace=createAiWorkspaceAdapter({
        workflowSession:{},appearanceSettings:{},chartStyles:{},devices:[device],profiles:[],models:[],
        deviceSettings:{},scopeSettings:{},selectedChannels:{},samples:[],simulationEnabled,
        deviceErrors:new Set(),revisionFor:()=> 'v1',
      },{sendCommand:()=>assert.fail()});
      const req={scope:'device',id:'sample',offset:0,limit:10};
      assert.equal(workspace.read({...req,id:'missing'}).ok,false);
      const report=workspace.read(req).data.physicalProfileCapabilities;
      assert.equal(report.grantsControl,false);
      assert.equal(report.simulationEnabled,simulationEnabled);
      assert.equal(report.driver,'mapped');
      assert.deepEqual(report.features.map(f=>f.access),describeInstrument(device).features.map(f=>f.access));
      assert.ok(!JSON.stringify(report).includes('query'));
    }
  }
});
