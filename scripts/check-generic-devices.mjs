import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: [
    'deviceActivity', 'deviceChannels', 'instrumentProfiles', 'scopeProfiles', 'configTransfer', 'connection', 'catalog',
    'physicalMeterControls', 'model', 'instrumentSettings',
  ].map(file => "export * from './src/" + file + ".ts';").join('\n') },
  bundle: true, platform: 'node', format: 'esm', write: false, loader: { '.png': 'dataurl', '.css': 'empty' },
});
const api = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const outputCommands = await readFile('src/benchmesh.commands.json', 'utf8');
const rows = JSON.parse(await readFile('src/benchmesh.channels.json', 'utf8'));
const scope = { ...api.devices.find(device => device.kind === 'scope'), id: 'scope-custom', vendor: '普源精电', model: 'DS1102Z-E' };

test('内置通道索引逐条核对，覆盖单、双、三、四通道和厂商重名', () => {
  const profiles = JSON.parse(outputCommands);
  assert.equal(rows.length, profiles.filter(p => p.kind !== 'dmm').length);
  for (const [kind, vendor, model, channels] of rows) {
    assert.ok(channels >= 1 && channels <= api.channelLimit(kind), model);
    assert.equal(api.deviceChannels({ kind, vendor, model }).length, channels, model);
  }
  for (const model of ['DP811', 'DP811A']) {
    const entry = profiles.find(p => p.vendor === 'RIGOL' && p.model === model);
    assert.equal(api.deviceChannelCount(entry), 1);
    assert.equal(entry.commands.some(([cmd]) => /\bCH[23]\b/.test(cmd)), false);
  }
  assert.deepEqual(api.deviceChannels(scope), ['CH1', 'CH2']);
  assert.equal(api.deviceChannelCount({ ...scope, vendor: 'Other' }), 4);
  assert.equal(api.deviceChannelCount({ ...scope, vendor: 'Other', channelCount: 1 }), 1);
  assert.equal(api.deviceChannelCount({ kind: 'supply', vendor: '鼎阳', model: 'SPD4323X' }), 4);
});

test('示波器系列枚举遵守实际通道数，保留外触发与四通道型号的全部触发源', () => {
  const profiles = JSON.parse(outputCommands).filter(p => p.kind === 'scope');
  for (const profile of profiles) {
    const count = api.deviceChannelCount(profile);
    for (const [command] of profile.commands) {
      const source = command.match(/\s(?:C|CH|CHAN|CHANNEL)(\d+)$/i);
      if (source) assert.ok(+source[1] >= 1 && +source[1] <= count, profile.model + ' ' + command);
    }
  }
  for (const [model, channels] of [['SDS1102X HD', 2], ['SDS1204X HD', 4]]) {
    const commands = profiles.find(p => p.model === model).commands.map(([text]) => text);
    const sources = commands.filter(c => c.startsWith(':TRIGger:EDGE:SOURce ')).map(c => c.split(' ')[1]);
    assert.deepEqual(sources, [...Array.from({ length: channels }, (_, i) => 'C' + (i + 1)), 'EX', 'LINE']);
  }
});

test('模拟指示灯统计按类别及通道，不依赖演示设备 ID', () => {
  for (const kind of ['supply', 'generator']) {
    for (const channelCount of [1, 2]) {
      assert.equal(api.simulatedValueCount({ id: 'lab-10', kind, channelCount }), channelCount * 2);
    }
  }
  assert.equal(api.simulatedValueCount({ id: 'generator', kind: 'generic' }), 0);
});

test('档案通道覆盖可迁移，旧四路视图裁剪时不改原设置，损坏的量程数组和触发来源应被拒绝', () => {
  const incoming = { ...api.defaultScope, triggerSource: 'CH4' };
  const device = { ...scope, channelCount: 2 };
  const view = api.scopeForDevice(device, incoming);
  assert.equal(incoming.triggerSource, 'CH4');
  assert.equal(view.triggerSource, 'CH1');
  assert.equal(view.verticalScale.length, 2);
  assert.equal(api.scopeForDevice(device, view), view);
  const roundtrip = value => api.decodeConfig(api.encodeConfig({ kind: 'device', devices: [{ device, scope: value }] }), 'device').devices[0];
  assert.equal(roundtrip(view).device.channelCount, 2);
  assert.equal(roundtrip(incoming).scope.channels.length, 4);
  assert.throws(() => roundtrip({ ...view, verticalScale: [1] }));
  assert.throws(() => roundtrip({ ...view, triggerSource: 'CH3' }));
  assert.equal(api.deviceConfigSchema.safeParse({ ...device, kind: 'generator', channelCount: 3 }).success, false);
});

test('厂商别名仅用于档案，专用控制必须核对真实厂商与型号', () => {
  const id = 'Keithley Instruments, Inc., MODEL DMM6500, TEST, 1.0';
  for (const vendor of ['吉时利', 'Keithley', 'KEITHLEY INSTRUMENTS INC.']) {
    const device = { kind: 'dmm', vendor, model: 'DMM6500' };
    assert.ok(api.resolvePhysicalMeterControls(device, id));
    assert.equal(api.resolvePhysicalMeterControls(device, 'Other,DMM6500'), undefined);
    assert.equal(api.resolvePhysicalMeterControls(device, 'KEITHLEY INSTRUMENTS,DMM6500X'), undefined);
    assert.equal(api.resolvePhysicalMeterControls({ ...device, vendor: 'Other' }, id), undefined);
  }
  const supply = { kind: 'supply', vendor: 'Keithley', model: '2231A-30-3' };
  assert.ok(api.isKeithleySupplyProfile(supply));
  assert.equal(api.isKeithleySupplyProfile({ ...supply, vendor: 'Other' }), false);
  assert.ok(api.isSupply2231aIdentity('Keithley Instruments, Inc.,2231A-30-3,SN'));
  assert.equal(api.isSupply2231aIdentity('Other,2231A-30-3,SN'), false);
  assert.equal(api.identifyScope(scope.model, 'RIGOL TECHNOLOGIES,DS1102Z-E', 'Other'), undefined);
  assert.equal(api.identifyScope(scope.model, 'RIGOL TECHNOLOGIES,DS1102Z-E', scope.vendor).channels, 2);
});

test('新建命令库档案只预选接口，不拼接本机端口或虚构地址', () => {
  for (const [port, transport, protocol] of [
    ['USBTMC', 'USB', 'usbtmc'], ['COMNOBAUD', 'RS-232'], ['GPIB', 'GPIB'],
    ['5555', 'LAN', 'tcp'], ['VXI-11', 'LAN', 'vxi11'], ['HiSLIP', 'LAN', 'hislip'],
  ]) {
    const profile = { ...api.catalog[0], connection: { port: [port] } };
    const draft = api.profileTemplate(profile, 0);
    assert.equal(draft.address, '');
    assert.equal(draft.transport, transport);
    assert.equal(draft.connection.protocol, protocol);
    if (port === '5555') assert.equal(draft.connection.port, 5555);
    assert.equal(api.instrumentTarget(draft.connection, true), undefined);
  }
});

test('通用面板和会话不允许重新引入按型号字符串分支的代码', async () => {
  for (const file of ['DeviceView.tsx', 'InstrumentPanel.tsx', 'ConnectionDiagnostics.tsx', 'useInstrumentSessions.ts',
    'workflow.ts', 'widgetData.ts', 'App.tsx', 'aiWorkspaceAdapter.ts', 'PhysicalSignalPanels.tsx']) {
    const source = await readFile('src/' + file, 'utf8');
    assert.doesNotMatch(source, /\.model(?:\.trim\(\)|\.toUpperCase\(\))*\s*===?\s*['"][A-Z0-9]|sameModel\([^,\n]+,\s*['"][A-Z0-9]/i, file);
  }
});

// Node 可独立运行。发布环境有 Python 时，再对照真实读帧驱动，不把只有面板控制的型号算成波形支持。
const brands = { 'GW Instek': 'GW', Tektronix: 'TEKTRONIX' };
const cases = rows.filter(([kind]) => kind === 'scope').map(([, vendor, model]) => {
  const id = (brands[vendor] ?? vendor + ' Technologies') + ',' + model;
  const profile = api.identifyScope(model, id, vendor);
  return [id, profile?.waveform ? profile.channels : null];
});
test('逐个对照示波器前端可读帧能力和 Python 后端通道数', t => {
  const python = process.platform === 'win32' ? ['py', '-3'] : ['python3'];
  const code = 'import json,sys; from scope_drivers import scope_profile; print(json.dumps([(scope_profile(i) or (None,None))[1] for i in json.load(sys.stdin)]))';
  const run = spawnSync(python[0], [...python.slice(1), '-c', code], {
    cwd: 'engine', input: JSON.stringify(cases.map(([identity]) => identity)), encoding: 'utf8',
  });
  if (run.error?.code === 'ENOENT') return t.skip('未安装 Python，发布前需在桌面构建机补验');
  assert.equal(run.status, 0, run.stderr);
  const counts = JSON.parse(run.stdout);
  cases.forEach(([identity, expected], index) => assert.equal(counts[index], expected, identity));
  t.diagnostic('比对 ' + counts.length + ' 份示波器资料，前后端均支持读帧的有 ' + counts.filter(Boolean).length + ' 份');
});
