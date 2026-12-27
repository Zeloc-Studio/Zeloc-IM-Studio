import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: [
    'extensions','desktopPluginTools','configTransfer','pluginLifecycle','model','mathData','workflowMath',
  ].map(file=>"export * from './src/"+file+"';").join('\n') },
  bundle:true, platform:'node', format:'cjs', write:false,
});
const mod={};
Function('module','require',outputFiles[0].text)(mod,createRequire(import.meta.url));
const { pluginToolRequest,runPluginTool,planPlugin,applyPluginReview,extensionProfiles,extensionsFor,
  restoreExtensions,nodeFromExtension,compileMath,widgetConfigSchema,sampleFormula,producesMathSeries,devices }=mod.exports;
const profiles=[...devices,{...devices[0],id:'other',address:'COM15'}];
const tool=(request,entries=[])=>runPluginTool(pluginToolRequest.parse({type:'pluginTool',...request}),entries,profiles);
const bundle=(device,id='custom.bundle')=>{
  const {vendor,model,kind,transport}=device;
  return tool({action:'bundle',vendor,model,kind,transport,id}).manifest;
};

test('不同档案按品牌型号匹配，离线试运行只列出候选项，不绑定或安装设备',()=>{
  for(const device of [devices[0],devices[1],devices[2]]){
    const manifest=bundle(device);
    const checked=tool({action:'preview',manifest});
    assert.equal(checked.physical,false);
    assert.deepEqual(checked.results.map(r=>r.type),['instrument','panel','widget','workflow']);
    assert.deepEqual(checked.results[1].matches,device===devices[0]?[device.id,'other']:[device.id]);
    assert.match(checked.results[1].actions[0].reply,/SIM-ONLY/);
    assert.equal(tool({action:'check',manifest}).installable,true);
    const installed=applyPluginReview([],planPlugin([],manifest));
    const entries=restoreExtensions(JSON.parse(JSON.stringify(installed)));
    assert.deepEqual(extensionProfiles(entries)[0].commands,[['*IDN?','Identity']]);
    assert.deepEqual(tool({action:'preview',id:manifest.id},entries),checked);
    entries[0].enabled=false;
    for (const kind of ['instrument','panel','widget','workflow']) assert.deepEqual(extensionsFor(entries,kind),[]);
  }
});

test('公式延续到工作台、工作流、迁移配置和 AI 预览，保留相同结果',()=>{
  const manifest=bundle(devices[0]);
  const {contributions:items}=manifest;
  const formula={expression:'x * gain + prev + i / n',parameters:'gain = 2',unit:'mV'};
  items[2].contribution.parameters.formula=formula;
  Object.assign(items[3].contribution.node,formula);
  const entries=applyPluginReview([],planPlugin([],manifest));
  const widget=extensionsFor(entries,'widget')[0].contribution;
  const restored=widgetConfigSchema.parse({id:'test',rect:{x:0,y:0,width:2,height:2},type:widget.base,
    math:{operation:widget.operation,...widget.parameters}});
  assert.deepEqual(restored.math.formula,formula);
  assert.ok(producesMathSeries(restored.math.operation));
  const step=sampleFormula(restored.math.formula);
  const node=nodeFromExtension(extensionsFor(entries,'workflow')[0].contribution,[]);
  const program=compileMath(node);
  const samples=[2,1,0,-1];
  const expected=[4,6.25,6.75,5.5];
  let prev=0;
  assert.deepEqual(samples.map((x,i)=>step(x,i,samples.length)),expected);
  assert.deepEqual(samples.map((x,i)=>prev=program.evaluate({x,i,n:samples.length,prev})),expected);
  for(const algorithm of ['trace','smooth']) assert.deepEqual(tool({action:'test',manifest,samples,algorithm}).result,expected);
  assert.deepEqual(tool({action:'preview',manifest,samples}).results.slice(2).map(r=>r.result),[expected,expected]);
});

test('清单校验报告多个路径，计算异常不能冒充有效结果',()=>{
  const manifest=bundle(devices[0]);
  const panel=manifest.contributions[1].contribution.actions[0];
  const formula=manifest.contributions[2].contribution.parameters.formula;
  panel.command='*IDN?;*IDN?';
  formula.expression='exec(x)';
  const bad=tool({action:'preview',manifest});
  assert.equal(bad.valid,false);
  assert.ok(bad.issues.some(i=>i.path.includes('actions.0.command')));
  assert.ok(bad.issues.some(i=>i.path.includes('formula.expression')),JSON.stringify(bad.issues));
  panel.command='*IDN?';
  formula.expression='1 / (x-1)';
  const failed=tool({action:'preview',manifest,samples:[1,2]});
  assert.equal(failed.ok,false);
  assert.equal(failed.results[2].mode,'failed');
  assert.equal(failed.results[3].mode,'calculated');
  delete manifest.contributions[2].contribution.parameters;
  assert.equal(tool({action:'check',manifest}).valid,false);
});

test('组合模板和预览拒绝伪造命令、无效类别、冲突目标和越界样本',()=>{
  const base={action:'bundle',vendor:'Example',model:'D1',kind:'generic',transport:'GPIB'};
  const {manifest}=tool(base);
  assert.ok(manifest.id.startsWith('custom.bundle-'));
  for (const invalid of [{...base,model:'X,other'}, {...base,kind:'unknown'}, {...base,command:'*RST'},
    {action:'preview'}, {action:'preview',id:'custom.demo',manifest}, {action:'preview',manifest,samples:Array(1025).fill(1)}]){
    assert.equal(pluginToolRequest.safeParse({type:'pluginTool',...invalid}).success,false);
  }
  assert.equal(tool({...base,id:'labdeck.reserved'}).ok,false);
});
