import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const { outputFiles } = await build({
  stdin: { contents: `
    import { createElement } from 'react';
    import { renderToStaticMarkup } from 'react-dom/server';
    import { PackageList, DriverManagement } from './src/DriverManagement';
    import { LanguageContext } from './src/i18n';
    export { packageStatus } from './src/DriverManagement';
    export { applyDriverChange, planDriverChange, utgSweepExample } from './src/driverPackages';
    export { devices } from './src/model';
    export const render = (language, devices, list=false) => renderToStaticMarkup(
      createElement(LanguageContext.Provider, {value:language},
        createElement(list ? PackageList : DriverManagement, {devices, manageDriver() { throw Error(); }})));
  `, resolveDir: process.cwd() },
  bundle: true, platform:'node', format:'cjs', write:false, jsx:'automatic', loader:{ '.png':'dataurl', '.css':'empty' },
});
const bundle = {};
Function('module','require',outputFiles[0].text)(bundle,createRequire(import.meta.url));
const { render, devices, packageStatus, applyDriverChange, planDriverChange, utgSweepExample } = bundle.exports;

test('驱动管理区分系统驱动、IVI 与型号驱动包，空档案有添加提示', () => {
  const html = render('zh-CN', devices);
  for (const label of ['仪器驱动','IVI 组件与规范','型号驱动包','USBTMC 驱动']) assert.ok(html.includes(label));
  assert.match(render('en', devices), /Instrument drivers.*IVI components &amp; standards.*Model packages/);
  assert.match(render('en', [], true), /Add or select an instrument profile first/);
  const list = render('zh-CN', devices, true);
  assert.match(list, /34401A.*内置映射.*导入驱动包/);
  assert.match(list, /DMM6500.*专用驱动.*此档案不接受驱动包/);
  assert.equal(packageStatus({...devices[0],iviLogicalName:'LabMeter'}).action, undefined);
});

test('型号驱动包按设备 ID 隔离，同型号不同地址不串用版本，保留冲突入口', () => {
  const saved = new Map();
  globalThis.localStorage = {
    getItem: k=>saved.get(k) ?? null, setItem: (k,v)=>saved.set(k,v), removeItem:k=>saved.delete(k),
  };
  try {
    const a = {kind:'generator',model:'UTG1022X',vendor:'UNI-T',id:'utg-a',address:'COM3'};
    const b = {...a,id:'utg-b',address:'COM4'};
    const plan = planDriverChange(a,utgSweepExample);
    let installed;
    applyDriverChange(a,undefined,plan,(d,adapter)=>{ installed = {...d,adapter}; return true; });
    assert.equal(packageStatus(installed).current.version, utgSweepExample.version);
    assert.equal(packageStatus(b).action, '导入驱动包');
    assert.equal(packageStatus(a).action, '核对驱动包');
    assert.match(render('en',[installed,b],true),/Manage package.*COM4.*Import package/);
    saved.set([...saved.keys()][0],'{');
    assert.equal(packageStatus(installed).action,'核对驱动包');
  } finally { delete globalThis.localStorage; }
});
