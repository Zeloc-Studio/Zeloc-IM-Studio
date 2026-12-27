import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// 只构造配置与端点，测试不访问网络、串口或仪器。
const { outputFiles } = await build({
  stdin: {
    contents: "export * from './src/connection.ts'; export { lanResourceDraft, usbResourceOptions, usbChoices, usbBackendStatus, preferredVisaBackend } from './src/instrumentResources.ts';",
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
  },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { connectionDraft, instrumentTarget, validConnection, lanResourceDraft, usbResourceOptions, usbChoices, usbBackendStatus, preferredVisaBackend } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

test('LAN 档案、发现结果和连接使用相同的主机与协议规则', () => {
  const tcp = { transport: 'LAN', protocol: 'tcp', host: 'Lab-3.Example.', port: 5500, instrument: '' };
  const scoped = instrumentTarget(tcp, true);
  assert.equal(scoped.endpoint.host, 'lab-3.example.');
  assert.equal(scoped.key, instrumentTarget({ ...tcp, host: 'lab-3.example' }, true).key);
  assert.equal(instrumentTarget({ ...tcp, host: '[2001:db8::2]' }, true).endpoint.host, '2001:db8::2');
  assert.equal(instrumentTarget({ ...tcp, host: 'controller.42' }, true).endpoint.host, 'controller.42');
  for (const host of ['127.1', '0177.0.0.1', '0x7f000001', '0x7f.0.0.1', '192.0.2.300', 'dev..test', '[dev.test]', 'dev:5025']) {
    assert.equal(validConnection({ ...tcp, host }), false, host);
    assert.equal(instrumentTarget({ ...tcp, host }, true), undefined, host);
    assert.equal(lanResourceDraft('TCPIP2::' + host + '::inst1::INSTR'), undefined, host);
  }
  assert.equal(validConnection({ ...tcp, protocol: 'vxi11', host: '2001:db8::2' }), false);
  assert.equal(validConnection({ ...tcp, protocol: 'vxi11', instrument: 'hislip0' }), false);
  assert.equal(validConnection({ ...tcp, protocol: 'hislip', instrument: 'inst0' }), false);
  for (const suffix of ['hislip0,0::INSTR', 'hislip1,65536::INSTR', 'hislipX::INSTR', '1e3::SOCKET', '0x123::SOCKET']) {
    assert.equal(lanResourceDraft('TCPIP2::lab.test::' + suffix), undefined, suffix);
  }
  for (const suffix of ['gpib2,10', 'inst3', 'hislip2,5900']) {
    const resource = 'TCPIP3::lab.test::' + suffix + '::INSTR';
    assert.equal(instrumentTarget(lanResourceDraft(resource), true).endpoint.resource, resource);
  }
});

test('非默认总线、串口及同型号不同序列号或接口各自独立', () => {
  const target = (transport, address) => instrumentTarget(connectionDraft(transport, { transport, address }), true);
  assert.equal(target('RS-232', 'COM0127').endpoint.port, 'COM127');
  assert.equal(target('GPIB', 'GPIB3::14::7::INSTR').endpoint.resource, 'GPIB3::14::7::INSTR');
  assert.notEqual(target('GPIB', 'GPIB3::14::7::INSTR').key, target('GPIB', 'GPIB2::14::7::INSTR').key);
  const addresses = [
    'USB2::0x1234::0x002A::0001::INSTR', 'USB2::4660::42::0001::0::INSTR',
    'USB2::4660::42::0001::1::INSTR', 'USB2::4660::42::1::0::INSTR',
  ];
  assert.deepEqual(usbResourceOptions('usbtmc', addresses, []).map(({ id }) => id), [addresses[0], ...addresses.slice(2)]);
  assert.equal(new Set(addresses.map((resource) => target('USB', resource).key)).size, 3);
});

test('USB 即时地址优先，IVI 离线登记不冒充在线；手选后端不被覆盖', () => {
  const online = 'USB0::0x05E6::0x6500::0001::INSTR';
  const alias = 'USB::1510::25856::0001::0::INSTR';
  const saved = online.replace('0001', '0002');
  const resources = {
    usb: [{ name: 'Meter', resource: online }, { name: 'Windows only' }],
    visa: {
      system: { available: true, resources: [saved], usbResources: [] },
      'pyvisa-ivi': { available: false, resources: [] },
      'pyvisa-py': { available: true, resources: [alias, alias], usbEnumerationFailed: true },
    },
  };
  const config = { transport: 'USB', protocol: 'usbtmc', resource: online };
  assert.equal(preferredVisaBackend(config, resources), 'pyvisa-py');
  assert.equal(preferredVisaBackend({ ...config, visaBackend: 'system' }, resources), 'system');
  assert.equal(usbBackendStatus(online, resources.visa['pyvisa-py']), 'detected');
  assert.equal(usbBackendStatus(saved, resources.visa['pyvisa-py']), 'failed');
  assert.deepEqual(usbChoices(resources, 'system'), [
    { id: alias, label: 'Meter · ' + alias, providers: ['pyvisa-py'] },
    { id: saved, label: saved, providers: [] },
  ]);
  resources.visa.system.usbResources.push(online);
  assert.equal(preferredVisaBackend(config, resources), 'system');
  assert.deepEqual(usbChoices(resources, 'system')[0], {
    id: online, label: 'Meter · ' + online, providers: ['system', 'pyvisa-py'],
  });
});

test('USB 接口驱动状态不受系统 VISA、其他在线设备或残留地址影响', async () => {
  // 共用 React 实例和中英文词典。只渲染离线档案表单，不挂载硬件枚举或连接逻辑。
  const require = createRequire(import.meta.url);
  const { createElement } = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { outputFiles } = await build({
    stdin: {
      contents: "export { ConnectionFields } from './src/ConnectionFields.tsx'; export { LanguageContext } from './src/i18n.ts';",
      resolveDir: fileURLToPath(new URL('../', import.meta.url)),
    },
    format: 'cjs', bundle: true, platform: 'node', jsx: 'automatic', write: false, external: ['react', 'react/jsx-runtime'],
  });
  const components = {};
  Function('require', 'module', outputFiles[0].text)(require, components);
  const { ConnectionFields, LanguageContext } = components.exports;
  const address = 'USB0::0x1234::0x0123::A::INSTR';
  const visa = {
    system: { available: true, implementations: ['NI-VISA'], resources: [address], usbResources: [address] },
    'pyvisa-ivi': { available: false, resources: [] }, 'pyvisa-py': { available: true, resources: [] },
  };
  function render(usb, lang = 'zh-CN', protocol = 'usbtmc') {
    return renderToStaticMarkup(createElement(LanguageContext.Provider, { value: lang }, createElement(ConnectionFields, {
      config: { transport: 'USB', protocol, resource: address, visaBackend: 'system' },
      resources: { usb, visa }, savedLanResources: [], change() {},
    })));
  }
  const online = { name: 'Meter', resource: address };
  const missing = { name: 'Scope', usbProtocol: 'USB488', hardware: '1234:0123 / MI_02', problem: 28 };
  for (const devices of [[online, missing], [online, { ...missing, uncertain: true }], [{ ...missing, resource: address }]]) {
    const cn = render(devices);
    assert.match(cn, /系统 VISA 可用，但以下 USBTMC 接口仍未安装驱动/);
    assert.match(cn, /MI_02 · USB488 · 设备管理器代码 28/);
    assert.match(cn, /设置 → 驱动管理 → 仪器驱动 → USBTMC 驱动/);
    assert.doesNotMatch(cn, /暂未枚举到|未匹配到在线|无法逐台对应/);
    assert.match(render(devices, 'en'), /Device Manager code 28/);
    assert.match(render(devices, 'en'), /Settings → Driver management → Instrument drivers → USBTMC driver/);
  }
  assert.doesNotMatch(render([{ ...missing, usbProtocol: undefined }]), /设置 → 驱动管理 → 仪器驱动 → USBTMC 驱动/);
  assert.doesNotMatch(render([missing], 'zh-CN', 'raw'), /设备管理器代码/);
  assert.doesNotMatch(render([online]), /设备管理器代码|暂未枚举到|未匹配到在线/);
  assert.doesNotMatch(render([{ ...missing, problem: 10 }]), /未安装驱动/);
  assert.match(render([{ name: 'Scope', driverService: 'WinUSB' }]), /驱动服务 WinUSB/);
  visa.system.available = false;
  assert.match(render([missing]), /系统 VISA 当前也不可用/);
});

test('原 GPIB 档案和无系统 VISA 的设备发现都不再选择 Python GPIB', () => {
  const config = {transport: 'GPIB', board: 1, primary: 5, secondary: 0, visaBackend: 'pyvisa-py'};
  const resources = {visa:{system:{available:false}, 'pyvisa-py':{available:true}}};
  assert.equal(preferredVisaBackend(config, resources), 'system');
  assert.deepEqual(instrumentTarget(config, true).endpoint,
    {mode:'visa', backend:'system', resource:'GPIB1::5::0::INSTR'});
});
