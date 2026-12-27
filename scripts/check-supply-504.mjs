import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { contents: [
    'supplyTrend', 'analysis', 'records', 'instrumentSettings', 'spectrum'
  ].map(name => "export * from './src/" + name + ".ts';").join('\n') + `
    import { createElement } from 'react';
    import { renderToStaticMarkup } from 'react-dom/server';
    import { AnalysisPanel } from './src/AnalysisPanel';
    import { LanguageContext } from './src/i18n';
    export const markup = props => renderToStaticMarkup(createElement(LanguageContext.Provider,
      {value: 'zh-CN'},createElement(AnalysisPanel,props)));
  `,resolveDir: process.cwd() },
  jsx:'automatic',platform:'node',format:'cjs',bundle:true,write:false,loader:{'.png':'dataurl','.css':'empty','.svg':'dataurl'},
});
const m = {};
Function('module','require',outputFiles[0].text)(m,createRequire(import.meta.url));
const {supplyTrend, samplesAfter, defaultSetting, tableCsv, readSampleCsv, curveSpectrumInput,
  defaultAnalysis, processSamples, markup} = m.exports;

const physical = (time,CH1,CH2) => ({ reading:{time},settings:{},scopes:{},physical:{ps:{channels:{CH1,CH2}}} });
const simulated = (time,current) => ({reading:{time,current},scopes:{},settings:{ps:{
  CH1:{...defaultSetting,voltage:5}, CH2:{...defaultSetting,channel:'CH2',voltage:2,output:false}
}}});
const trend = (samples,channel='CH1') => supplyTrend(samples,'ps',channel,'test',['输出电压','输出电流','输出功率']);

test('电源不同通道交替回读，量纲不同的三列同一时间对齐，缺值不计算功率',()=>{
  const first = {voltage:3,current:0.25};
  const second = {voltage:4,current:null};
  const other = {voltage:1,current:0};
  const samples = [physical(1000,first),physical(1050,first,other),physical(2000,second,other)];
  const output = trend(samples);
  assert.deepEqual(output.units,['V','A','W']);
  assert.deepEqual(output.timestamps,[1000,2000]);
  assert.deepEqual(output.rows,[[3,.25,.75],[4,null,null]]);
  assert.deepEqual(trend(samples,'CH2').rows,[[1,0,0]]);
  assert.deepEqual(samplesAfter(output,1000).rows,[[4,null,null]]);
  assert.equal(trend([...samples,physical(3000)]).rows.length,0);
  assert.deepEqual(trend([...samples,physical(3000),physical(4000,first)]).timestamps,[4000]);
  const restored = readSampleCsv('test',tableCsv(output));
  // 通用 CSV 读取还会把绝对时间戳转换为额外的相对天数列，供老化分析使用。
  assert.deepEqual(restored.rows.map(row=>row.slice(0,3)),output.rows);
  assert.deepEqual(restored.columns.slice(0,3),['输出电压 (V)','输出电流 (A)','输出功率 (W)']);
  assert.deepEqual(restored.timestamps,output.timestamps);
  assert.equal(restored.environment,'physical');
});

test('模拟时关闭通道为零，切换环境时不沿用旧读数，FFT 只采本通道数据',()=>{
  const samples = Array.from({length:16},(_,index)=>simulated((index+1)*1000,0.25));
  const output = trend([physical(0,{voltage:9,current:1}),...samples]);
  assert.equal(output.environment,'simulation');
  assert.equal(output.rows.length,16);
  assert.deepEqual(output.rows[0],[5,0.25,1.25]);
  assert.deepEqual(trend(samples,'CH2').rows.at(-1),[0,0,0]);
  const points = processSamples(output,{...defaultAnalysis,column:2});
  const fft = curveSpectrumInput(points,output.timestamps,0,16);
  assert.equal(fft.issue,undefined);
  assert.equal(fft.samples.length,16);
  assert.equal(fft.intervalSeconds,1);
});

test('电源曲线提供双轴同窗、FFT、分析和定时采样，限制在本仪器',()=>{
  const html = markup({live:trend([simulated(1000,.1)]),fixedSource:true,engineeringUnits:true,
    deviceTrend:{chartKey:'device:ps:trend:CH1',instrument:'supply',acquisition:'定时采样与保存'},saveToRecords:()=>{}});
  for (const label of ['输出功率','主曲线','同窗曲线','右轴','FFT','清除当前数据','保存到记录','导出 CSV','采样分析','移动平均','直方图','XY','定时采样与保存'])
    assert.ok(html.includes(label),label);
  assert.doesNotMatch(html,/导入数据|温度补偿|老化率拟合|数据源/);
});
