import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/iviCapabilities.ts'], bundle: true, write: false, platform: 'node', format: 'esm',
});
const { describeIviCatalog, isIviFieldAvailable, iviTargetState, iviModeKey, runIviOperation } = await import('data:text/javascript;base64,' +
  Buffer.from(outputFiles[0].contents).toString('base64'));
const rows = JSON.parse(await readFile(new URL('../engine/ivi_attributes.json', import.meta.url), 'utf8'));
const fields = (driver, ...keys) => rows[driver].filter(f => keys.includes(f.key));

test('IVI 只统计会话实际返回的候选入口，缺少 Check 或 Set 的目录不补写能力', () => {
  const [level, enable] = fields('IviDCPwr', 'VOLTAGE_LEVEL', 'OUTPUT_ENABLED');
  const catalog = {
    iviClass: 'IviDCPwr', attributes: [{ ...level, write: false }, enable],
    actions: [{ key: 'reset', write: true, params: [] }, { key: 'revision_query', write: false, params: [] }],
  };
  const before = structuredClone(catalog);
  assert.deepEqual(describeIviCatalog(catalog), {
    iviClass: 'IviDCPwr', source: 'driverCatalog', hardwareVerified: false,
    readable: 2, writable: 1, actions: 2, requiresConfirmation: 1,
    scoped: 2, scopes: ['OutputChannel'], selectorDependent: 0, unavailable: 0, unavailableKeys: [],
  });
  assert.equal(isIviFieldAvailable(catalog, level), false);
  assert.equal(isIviFieldAvailable(catalog, fields('IviDCPwr', 'CURRENT_LIMIT')[0]), false);
  assert.deepEqual(catalog, before);
});

test('IVI 活动选择器无法读取时，关联字段同时从读写候选中移除', () => {
  const attrs = fields('IviSpecAn', 'MARKER_AMPLITUDE', 'MARKER_ENABLED');
  const [selector] = fields('IviSpecAn', 'ACTIVE_MARKER');
  const catalog = { iviClass: 'IviSpecAn', attributes: attrs, actions: [] };
  for (const extra of [[], [{ ...selector, scope: 'Trace' }], [{ ...selector, selector: selector.key }]]) {
    const incomplete = { ...catalog, attributes: [...attrs, ...extra] };
    const summary = describeIviCatalog(incomplete);
    for (const f of attrs) {
      assert.equal(isIviFieldAvailable(incomplete, f), false);
      assert.ok(summary.unavailableKeys.includes(f.key));
    }
    assert.equal(summary.selectorDependent, 0);
  }
  const restored = describeIviCatalog({ ...catalog, attributes: [...attrs, { ...selector, write: false }] });
  assert.equal(restored.readable, 3);
  assert.equal(restored.writable, 1);
  assert.equal(restored.selectorDependent, 2);
  assert.equal(restored.unavailable, 0);
});

test('IVI 未返回入口时不借用类标准，重复能力类型不能推断实际通道数量', () => {
  const catalog = { iviClass: 'IviFgen', attributes: [], actions: [] };
  const empty = describeIviCatalog(catalog);
  assert.equal(empty.readable + empty.writable + empty.actions, 0);
  const report = describeIviCatalog({ ...catalog, attributes: fields('IviFgen', 'OUTPUT_MODE', 'OUTPUT_ENABLED') });
  assert.deepEqual(report.scopes, ['Channel']);
  assert.equal(report.scoped, 1);
  assert.equal(report.readable, 2);
  assert.equal(report.hardwareVerified, false);
  assert.equal(report.channels, undefined);
});

test('IVI 全类入口齐备的模拟目录保持标准读写边界', () => {
  for (const [iviClass, attributes] of Object.entries(rows)) {
    const result = describeIviCatalog({ iviClass, attributes, actions: [] });
    assert.equal(result.unavailable, 0, iviClass);
    assert.equal(result.readable, attributes.length, iviClass);
    assert.equal(result.writable, attributes.filter(f => f.write).length, iviClass);
    assert.equal(result.selectorDependent, attributes.filter(f => f.selector).length, iviClass);
    assert.equal(result.hardwareVerified, false, iviClass);
  }
});

test('单目标通道拒绝广播和多通道列表，允许别名和驱动截断目录之外的目标', () => {
  assert.equal(iviTargetState(' '), 'empty');
  for (const name of ['*', 'CH1,CH2', 'CH1:CH4', 'CH1\nCH2', 'A'.repeat(257)]) {
    assert.equal(iviTargetState(name), 'invalid');
  }
  assert.equal(iviTargetState(' CH1 ', ['CH1'], 1), 'valid');
  assert.equal(iviTargetState('Alias 1', ['CH1'], 1), 'unlisted');
  assert.equal(iviTargetState('Channel/257', ['CH1'], 257), 'valid');
  assert.equal(iviTargetState('Physical-OUT.1'), 'valid');
});

test('档位、输出模式和触发类型变化后阻止写入，稳定时保留原值、选择器和确认', async () => {
  for (const [driver, key, modeKey] of [
    ['IviDmm','RANGE','FUNCTION'], ['IviFgen','FUNC_FREQUENCY','OUTPUT_MODE'],
    ['IviScope','NUM_AVERAGES','ACQUISITION_TYPE'], ['IviScope','TRIGGER_LEVEL','TRIGGER_TYPE'],
  ]) {
    assert.equal(iviModeKey(driver, key), modeKey);
    assert.ok(fields(driver, modeKey).some(f => !f.scope && f.type === 'Int32'));
    const calls = [];
    let value = 0;
    const send = async op => {
      calls.push(op);
      return { value: op.key === modeKey ? value : op.op === 'read' ? 2 : op.value };
    };
    const channel = driver === 'IviFgen' ? 'OUT1' : undefined;
    const result = await runIviOperation(driver, {op:'read', key, channel, mode:{ key:modeKey }}, send);
    assert.deepEqual(result.mode, { key:modeKey, value:0 });
    assert.deepEqual(calls, [{op:'read', key:modeKey}, {op:'read', key, channel}]);
    const write = { op:'write', key, value:3, channel, confirmed:true, expected:{ value:2 } };
    value = 2;
    await assert.rejects(runIviOperation(driver, { ...write, mode:result.mode }, send), /IVI_CHANGED/);
    assert.equal(calls.length, 3);
    assert.equal(calls[2].op, 'read');
    value = 0;
    assert.equal((await runIviOperation(driver, { ...write, mode:result.mode }, send)).value, 3);
    assert.deepEqual(calls[4], write);
  }
});

test('缺少可选模式时保留原读取路径，失联或模式信息丢失时不降级写入', async () => {
  const calls = [];
  const send = async op => {
    calls.push(op);
    if (op.key === 'FUNCTION') throw Error('IVI_UNSUPPORTED');
    return { value: 1 };
  };
  const request = { op:'read', key:'RANGE', mode:{ key:'FUNCTION' } };
  const result = await runIviOperation('IviDmm', request, send);
  assert.equal(result.mode.value, undefined);
  await assert.rejects(runIviOperation('IviDmm', { ...request, op:'write', value:2, confirmed:true,
    mode:{ key:'FUNCTION', value:1 } }, send), /IVI_CHANGED/);
  assert.equal(calls.length, 3);
  await assert.rejects(runIviOperation('IviDmm', request, async () => {
    throw Error('SESSION_LOST: IVI_UNSUPPORTED');
  }), /SESSION_LOST/);
  assert.equal(iviModeKey('IviDCPwr', 'VOLTAGE_LEVEL'), undefined);
  assert.equal(iviModeKey('IviDmm', 'FUNCTION'), undefined);
  const read = { op:'read', key:'MARKER_ENABLED' };
  assert.deepEqual(await runIviOperation('IviSpecAn', read, async op => {
    assert.deepEqual(op, read);
    return { selected:'Marker 2', value:true };
  }), { selected:'Marker 2', value:true });
});
