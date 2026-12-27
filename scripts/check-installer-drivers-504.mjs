import assert from 'node:assert/strict';
import test from 'node:test';
import { stageIviResources } from './ivi-resources.mjs';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const { outputFiles } = await build({
  stdin: { contents: `
    import { createElement } from 'react';
    import { renderToStaticMarkup } from 'react-dom/server';
    import { InstallerDrivers, InstallerDriverCards } from './src/InstallerDrivers';
    import { IviSettings } from './src/IviSettings';
    import { translate, LanguageContext } from './src/i18n';
    export { driverSites } from './src/driverEnvironment';

    export function render(language, state, detail = false, offline = false) {
      const props = state && {state, data:state.ivi, desktop:true, offline, busy:false, open() { throw Error('no launch'); },
        status:found=>translate(language,found?'已检测到':'未检测到')};
      const page = detail ? IviSettings : state ? InstallerDriverCards : InstallerDrivers;
      return renderToStaticMarkup(createElement(LanguageContext.Provider, {value:language},createElement(page,props)));
    }
  `, resolveDir: process.cwd() },
  bundle: true, platform:'node', format:'cjs', write:false, jsx:'automatic', loader:{ '.png':'dataurl', '.css':'empty' },
});
const bundle = {};
Function('module','require',outputFiles[0].text)(bundle,createRequire(import.meta.url));
const { render, driverSites } = bundle.exports;

test('默认构建不准备 IVI 文件，仅显式离线构建允许本地安装入口', async () => {
  for (const options of [{}, { withIvi:false }]) {
    assert.deepEqual(await stageIviResources('', '', () => assert.fail('Unexpected IVI download'), options), {resources:{}});
  }
  const state = {visa:{system:{}}, ivi:{classes:{}}, usb:[]};
  const html = render('zh-CN', state, false, true);
  assert.match(html,/检测与离线安装/);
  assert.match(html,/打开官方安装程序/);
});

test('驱动管理仅在应用内提供，保留四个官网，浏览器不能启动本机安装', () => {
  const installer = readFileSync('src-tauri/installer/SetupWindow.cs','utf8');
  assert.doesNotMatch(installer,/DriversDialog|instrumentDrivers|ShowInstrumentDrivers/);
  assert.match(installer,/设置 → 驱动管理/);
  const html = render('zh-CN');
  assert.equal(Object.keys(driverSites).length,4);
  for (const url of Object.values(driverSites)) {
    assert.ok(!installer.includes('"' + url + '"'));
    assert.ok(html.includes('href="' + url + '"'));
  }
  assert.match(html,/请在 Windows 桌面版/);
  assert.doesNotMatch(html,/离线安装|打开官方安装程序/);
  assert.doesNotMatch(html,/未检测到/);
  assert.match(render('zh-CN',undefined,true),/规范资料/);
});

test('驱动文件不等于可用，USB 代码 28、配置库和类驱动独立显示', () => {
  const html = render('zh-CN',{
    visa: {system:{libraryFound:true,available:false}},
    ivi: {configuration:false,sharedFiles:true,classes:{IviFgen:'IviFgen.dll'}},
    usb: [{name:'Lab meter',usbProtocol:'USBTMC',problem:28},{name:'Lab scope',usbProtocol:'USB488',driverService:'vendor'}],
  });
  assert.match(html,/已找到库文件，资源管理器不可用/);
  assert.match(html,/已找到组件，配置库无法读取/);
  assert.match(html,/万用表类驱动 · 未检测到/);
  assert.match(html,/Lab meter · USBTMC · 设备错误代码 28/);
  assert.match(html,/Lab scope · USB488 · vendor/);
  assert.doesNotMatch(html,/disabled=""/);
});

test('英文环境保留 VISA 实现和万用表驱动信息，避免重复安装公共组件', () => {
  const html = render('en',{
    visa:{system:{available:true,implementations:['Lab VISA']}},
    ivi:{configuration:true,sharedFiles:true,classes:{IviDmm:'ividmm_64.dll'}},usb:[],
  });
  assert.match(html,/Lab VISA/);
  assert.match(html,/DMM class driver · Detected · ividmm_64.dll/);
  assert.doesNotMatch(html,/Open official installer|install offline/);
  assert.doesNotMatch(html,/[\u4e00-\u9fff]/);
});
