import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: "export * from './src/desktopDeviceCommand';export * from './src/model';" },
  platform: 'node', bundle: true, write: false, format: 'cjs',
});
const mod = {};
Function('module', 'require', outputFiles[0].text)(mod, createRequire(import.meta.url));
const { desktopDeviceCommand, devices } = mod.exports;

const target = devices.find(d => d.id === 'agilent');
const second = { ...target, id: 'second', address: 'COM9' };
const active = () => true;
const acknowledged = { physical: true, supported: true, response: '1.234' };
function fixture(view = {}, reply = acknowledged) {
  const sent = [];
  const ctx = {
    devices: [second, ...devices], simulation: false,
    connectionFor: d => ({ status: 'connected', connectionId: 73, identity: d.identity, ...view }),
    send: async (...args) => { sent.push(args); return reply; },
  };
  const execute = (cmd = 'READ?', id = target.id, granted = active, expected) =>
    desktopDeviceCommand(ctx, id, cmd, granted, expected);
  return { ctx, sent, execute };
}

test('实机指令按唯一档案和会话发送一次，保留授权检查和仪器应答', async () => {
  const { sent, execute } = fixture();
  const result = await execute('READ?', target.id, active, 73);
  assert.equal(result.ok, true);
  assert.equal(result.data.verification, 'response_received');
  assert.equal(result.data.reply.response, '1.234');
  assert.deepEqual(sent, [[target, 'READ?', 73, active]]);
  for (const id of ['keithley', 'supply', 'second']) assert.equal((await execute('*IDN?', id)).ok, true);
  assert.equal(sent.at(-1)[0], second);
});

test('写命令仅报告已发送，空应答、非实机或发送失败不能误报查询成功', async () => {
  const write = await fixture({}, { ...acknowledged, response: '' }).execute(':VOLT 0.1');
  assert.equal(write.data.verification, 'sent_unverified');
  for (const failure of [{ response: ' ' }, { supported: false }, { error: true }, { physical: false }]) {
    const { sent, execute } = fixture({}, { ...acknowledged, ...failure });
    const result = await execute();
    assert.equal(result.code, 'command_failed');
    assert.deepEqual(result.details.reply, { ...acknowledged, ...failure });
    assert.equal(sent.length, 1);
  }
});

test('拒绝环境切换、撤权、连接代次变化、重复档案和未展开的命令', async () => {
  const { sent, execute, ctx } = fixture();
  for (const cmd of ['', '*IDN?;*IDN?', 'READ?\n', 'VOLT {value}', 'VOLT ' + '9'.repeat(1024)]) {
    assert.equal((await execute(cmd)).code, 'invalid_command');
  }
  assert.equal((await execute('READ?', target.id, () => false)).code, 'closed');
  assert.equal((await execute('READ?', target.id, active, 74)).code, 'session_lost');
  assert.equal((await execute('READ?', 'missing')).code, 'invalid_target');
  ctx.devices.push({ ...target });
  assert.equal((await execute()).code, 'invalid_target');
  ctx.simulation = true;
  assert.equal((await execute()).code, 'wrong_environment');
  assert.equal(sent.length, 0);
});

test('拒绝空身份、型号冲突、非精确映射、工作流占用和 IVI 独占连接', async () => {
  for (const [code, cases] of [
    ['session_lost', [{ status: 'offline' }, { simulation: true }, { connectionId: undefined }]],
    ['identity_mismatch', [{ identity: '' }, { identity: 'HP,34461A,0,1' }, { identity: 'Other,34401A,0,1' },
      { mappingMismatch: true }, { generatorProfile: { mismatch: true } }, { meterIdentityMismatch: true },
      { mapping: { match: 'series' } }]],
    ['busy', [{ workflowBusy: true }]],
    ['ivi_driver', [{ iviDriver: 'DMM' }]],
  ]) for (const view of cases) {
    const { sent, execute } = fixture(view);
    assert.equal((await execute()).code, code, JSON.stringify(view));
    assert.equal(sent.length, 0);
  }
});
