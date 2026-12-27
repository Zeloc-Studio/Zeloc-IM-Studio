import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const { outputFiles } = await build({
  stdin: { contents: `
    export { builtinAdapter } from './src/adapterRegistry';
    export { workflowCapabilities } from './src/workflowCapabilities';
    export { createAiWorkspaceAdapter } from './src/aiWorkspaceAdapter';
    export { createWorkflow, workflowRunIssue } from './src/workflow';
    import { createElement } from 'react';
    import { renderToStaticMarkup } from 'react-dom/server';
    import { LanguageContext } from './src/i18n';
    import { WorkflowCapabilityInfo } from './src/WorkflowCapabilityInfo';
    export const render = (language, node, devices) => renderToStaticMarkup(createElement(LanguageContext.Provider,
      {value:language}, createElement(WorkflowCapabilityInfo,{node,devices})));
  `, resolveDir: process.cwd() },
  bundle: true, platform: 'node', format: 'cjs', write: false, loader: { '.png': 'dataurl', '.css': 'empty' },
});
const m = {};
Function('module','require',outputFiles[0].text)(m,createRequire(import.meta.url));
const { workflowCapabilities, createAiWorkspaceAdapter, createWorkflow, workflowRunIssue, render } = m.exports;
const supply = { id:'s', kind:'supply', vendor:'RIGOL', model:'DP832' };
const meter = { id:'d', kind:'dmm', vendor:'Keysight', model:'34461A' };
const scope = { id:'o', kind:'scope', vendor:'RIGOL', model:'MHO934' };
const gen = { id:'g', kind:'generator', vendor:'UNI-T', model:'UTG1022X' };
const keithley = { ...supply, vendor:'Keithley', model:'2231A-30-3' };
const dp = m.exports.builtinAdapter(supply);
const readOnly = { ...supply, adapter:{...dp, fields:dp.fields.map(({write, ...f})=>f)} };
const node = data => ({id:'n',data});
const check = (data, devices) => workflowCapabilities([node(data)], devices);
const output = {kind:'output',device:'s',channel:'CH2',enabled:true,configureOnly:true};
const capture = {kind:'capture',device:'o',input:'CH1',output:'CH2',generator:'g',channel:'CH1'};

test('工作流将仅配置、开启和关闭的写入要求分开，不用只读能力推断可写',()=>{
  assert.ok(check(output,[keithley])[0].fields.every(f=>f.status==='declared'));
  assert.deepEqual(check(output,[supply])[0].fields.map(f=>f.key),['setVoltage','currentLimit']);
  assert.ok(check(output,[readOnly])[0].fields.every(f=>f.status==='readOnly'));
  assert.deepEqual(check({...output,configureOnly:false,enabled:false},[supply])[0].fields.map(f=>f.key),['output']);
  assert.equal(check({...output,kind:'switchOutput'},[readOnly])[0].fields[0].status,'readOnly');
  const generator = {...output,kind:'generator',device:'g',configureOnly:false};
  assert.deepEqual(check(generator,[gen])[0].fields.map(f=>f.key),['waveform','frequency','amplitude','output']);
  assert.equal(check(generator,[{...gen,iviLogicalName:'Fgen'}])[0].problem,'ivi');
  assert.equal(check(generator,[{...gen,id:'other'}])[0].problem,'missingDevice');
  assert.equal(check(generator,[{...supply,id:'g'}])[0].problem,'missingDevice');
  assert.equal(check({...generator,channel:'CH3'},[gen])[0].problem,'invalidChannel');
  assert.equal(check({...generator,kind:'scpi',command:'*IDN?'},[gen])[0].problem,'manual');
  assert.deepEqual(check({kind:'fft',channel:'response'},[scope]),[]);
});

test('辅助模拟来源通道与被测仪器独立，双通道需验证波形能力及通道有效性',()=>{
  const measure = {kind:'measure',device:'d',source:'s',channel:'CH3',mode:'直流电流',loadOhms:100};
  const [primary, auxiliary] = check(measure,[meter,supply]);
  assert.deepEqual(primary.channels,[]);
  assert.deepEqual(primary.fields.map(f=>f.key),['mode','reading']);
  assert.equal(auxiliary.role,'simulationSource');
  assert.deepEqual(auxiliary.channels,['CH3']);
  assert.equal(check({...measure,mode:'电阻'},[meter,supply]).length,1);
  assert.equal(check(capture,[scope,gen])[0].fields[0].status,'unmapped');
  const sds = {...scope, vendor:'SIGLENT', model:'SDS1202X HD'};
  assert.equal(check(capture,[sds,gen])[0].fields[0].status,'declared');
  for (const output of ['CH1','CH3']) assert.equal(check({...capture,output},[sds,gen])[0].problem,'invalidChannel');
  assert.equal(check({...capture,channel:'CH3'},[sds,gen])[1].problem,'invalidChannel');
  assert.equal(check({...capture,generator:''},[sds]).length,1);
});

test('模拟模板与 AI 工作流详情共用只读检查，检查不阻止模拟也不下发命令',()=>{
  for (const [template,devices] of [['iv',[readOnly,meter]],['bode',[gen,scope]]]) {
    const flow = createWorkflow(devices,template);
    const snapshot = JSON.stringify([devices,flow]);
    const workspace = createAiWorkspaceAdapter({
      workflowSession:{},appearanceSettings:{},chartStyles:{},devices,workflows:[flow],workflowDevices:devices,
      simulationEnabled:true,revisionFor:()=> 'rev',
    },{sendCommand:()=>assert.fail()});
    const result = workspace.read({scope:'workflow',id:flow.id});
    assert.equal(result.ok,true);
    const {checks,simulationOnly,grantsControl} = result.data.physicalProfileChecks;
    assert.equal(simulationOnly,true);
    assert.equal(grantsControl,false);
    assert.ok(checks.some(c=>c.fields.some(f=>f.status!=='declared')));
    assert.deepEqual(checks,workflowCapabilities(flow.nodes,devices));
    assert.equal(workflowRunIssue(flow,devices),undefined);
    assert.equal(result.data.issue,undefined);
    assert.equal(JSON.stringify([devices,flow]),snapshot);
  }
});

test('节点能力提示使用界面语言，命令正文和无关计算节点不进入提示',()=>{
  assert.match(render('zh-CN',node(capture),[scope,gen]),/驱动未适配/);
  assert.match(render('en',node(output),[readOnly]),/Read only/);
  assert.doesNotMatch(render('en',node({device:'g',kind:'scpi',command:'SECRET'}),[gen]),/SECRET/);
  assert.equal(render('en',node({kind:'log',text:'abc'}),[]),'');
});
