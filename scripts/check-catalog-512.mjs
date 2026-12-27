import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { contents: [
    "import { createElement } from 'react';",
    "import { renderToStaticMarkup } from 'react-dom/server';",
    "import { LanguageContext } from './src/i18n';",
    "import { CatalogView } from './src/CatalogView';",
    "export { commandSection, commandVariants } from './src/catalogPresentation';",
    "export { reviewedFor, reviewedInfo } from './src/reviewedCatalog';",
    "export const render = (language, props) => renderToStaticMarkup(",
    "  createElement(LanguageContext.Provider, { value: language }, createElement(CatalogView, props)));",
  ].join('\n'), resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
  jsx: 'automatic', bundle: true, platform: 'node', format: 'cjs', write: false,
  loader: { '.png': 'dataurl', '.css': 'empty' },
});
const m = {};
Function('module', 'require', outputFiles[0].text)(m, createRequire(import.meta.url));
const { commandSection, commandVariants, reviewedFor, reviewedInfo, render } = m.exports;

test('按命令头分组兼容长短拼写、通道占位符及未识别语法', () => {
  for (const [input, section] of [
    [':MEASure:VOLT?', '测量与读取'], ['MEAS:CURR?', '测量与读取'], ['*IDN?', '系统与状态'],
    ['OUTP1 ON', '输出与信号'], ['CHANnel<Channel>:SCALe?', '通道与输入'],
    ['TRIGger:SOURce?', '触发与采集'], ['WAV:DATA?', '波形与显示'],
    ['CALC{{CN}}:MATH?', '计算与分析'], ['ACME:USER?', '其他命令'],
  ]) assert.equal(commandSection(input), section);
});

test('完全重复的显示项只保留一次，参数与应答成对保留，底层记录不变', () => {
  const row = { command: 'READ?', label: '读数', parameters: '1', response: 'V', responses: [] };
  const rows = [{ ...row, line: 1 }, { ...row, line: 2 }, { ...row, parameters: '2', response: 'mV' }];
  assert.deepEqual(commandVariants(rows), [rows[0], rows[2]]);
  assert.equal(rows.length, 3);
});

test('中英文全局命令库可按命令集、功能和命令类型筛选，保留本地导入', () => {
  for (const language of ['zh-CN', 'en']) {
    const html = render(language, { useProfile() {} });
    assert.doesNotMatch(html, /来源序号|资料来源|原文件第|Source record|View model source|Built-in reference|BenchMesh|TestController|TC-Drivers/i);
    assert.match(html, /value="builtin"/);
    assert.match(html, /value="user"/);
    assert.match(html, /value="extension"/);
    assert.match(html, language === 'en' ? /All functions/ : /全部功能/);
    assert.match(html, language === 'en' ? /Import command index/i : /导入命令索引/);
    assert.match(html, language === 'en' ? /Check the model, firmware/ : /发送前请核对型号/);
  }
});

test('单台仪器直接显示参数、返回格式和模板工具，保留底层出处', () => {
  const target = { kind: 'generator', vendor: 'UNI-T', model: 'UTG1022X' };
  const profiles = reviewedFor(target);
  const html = render('zh-CN', { profiles, target, loadCommand() {} });
  assert.match(html, /命令参数/);
  const meter = { kind: 'dmm', vendor: 'HP', model: '34401A' };
  const meterHtml = render('zh-CN', { profiles: reviewedFor(meter), target: meter });
  assert.match(meterHtml, /返回格式/);
  assert.match(meterHtml, /身份字符串/);
  assert.match(html, /填写参数并预览/);
  assert.match(html, /填入终端/);
  assert.doesNotMatch(html, /资料|序号|来源记录|TestFlow|NSF|原文件|testflowinc/);
  assert.ok(profiles.some(p => reviewedInfo(p).source === 'TestFlow' && p.file));
});
