import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';

const { outputFiles } = await build({
  stdin: { contents: `
    export * from './src/generatorEdit';
    export * from './src/adapterSnapshots';
    export * from './src/adapterEdit';
  `, resolveDir: process.cwd() },
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const { generatorCommit, generatorKey, readAdapterSettings, editedValue, confirmEdit } = await import('data:text/javascript;base64,' +
  Buffer.from(outputFiles[0].contents).toString('base64'));

test('映射面板仅接受可写的有效值，按功能和输出状态决定是否确认', async () => {
  const profiles = JSON.parse(await readFile('src/adapters/dmm.json', 'utf8'));
  for (const model of ['34401A', '34461A']) {
    const {fields} = profiles.find(a => a.models.includes(model));
    const field = k => fields.find(f => f.key === k);
    assert.equal(editedValue(field('dcVoltageRange'), '10', 1, {}), 10);
    assert.equal(editedValue(field('dcVoltageAutoRange'), 'ON', 1, {}), 'ON');
    assert.equal(editedValue(field('dcVoltageAutoRange'), 'bogus', 1, {}), undefined);
    assert.equal(editedValue(field('reading'), '1', 1, {}), undefined);
    for (const bad of ['', ' ', '3', '1e400', 'NaN'])
      assert.equal(editedValue(field('dcVoltageNplc'), bad, 1, {}), undefined);
    assert.equal(confirmEdit('dmm', false, 'dcVoltageNplc', 1, {}), false);
    assert.equal(confirmEdit('dmm', true, 'dcVoltageNplc', 1, {}), true);
  }
  assert.equal(confirmEdit('scope', false, 'coupling', 'DC', {}), false);
  assert.equal(confirmEdit('scope', false, 'inputImpedance', '50', {}), true);
  for (const kind of ['supply', 'generator']) {
    const key = kind === 'supply' ? 'setVoltage' : 'frequency';
    assert.equal(confirmEdit(kind, false, key, 1, {output:'OFF'}), false);
    assert.equal(confirmEdit(kind, false, key, 1, {output:'ON'}), true);
    assert.equal(confirmEdit(kind, false, key, 1, {}), true);
    assert.equal(confirmEdit(kind, false, 'output', 'ON', {output:'OFF'}), true);
    assert.equal(confirmEdit(kind, false, 'output', 'OFF', {output:'ON'}), false);
  }
});

test('信号源自动应用只接受完整有效的改动，输出已开启时要求确认', () => {
  const patch = { wave: 'SINE', frequency: 1000, amplitude: 1, offset: 0, phase: 0 };
  for (const model of ['SDG1062X Plus', 'SDG2042X']) {
    const state = { ...patch, output: false, load: 'HZ' };
    const commit = next => generatorCommit(model, state, patch, { ...patch, ...next });
    assert.equal(commit({}), undefined);
    assert.equal(commit({ frequency: NaN }), undefined);
    assert.equal(commit({ amplitude: 200 }), undefined);
    assert.equal(commit({ phase: -1 }), undefined);
    assert.equal(commit({ wave: 'PULSE', width: 1 }), undefined);
    assert.equal(commit({ frequency: 2500 }).confirm, false);
    assert.equal(commit({ wave: 'SQUARE', duty: 30 }).value.duty, 30);
    state.output = true;
    assert.equal(commit({ frequency: 2000 }).confirm, true);
  }
});
test('键盘输入只在 Enter 失焦时提交，Escape 撤销，输入法选字不提交', () => {
  const actions = [];
  function key(key, isComposing = false) {
    generatorKey({ key, nativeEvent: {isComposing}, preventDefault() {}, stopPropagation() {},
      currentTarget: { blur: () => actions.push('blur') } }, () => actions.push('reset'));
  }
  key('0'); key('Enter', true); key('ArrowUp');
  assert.deepEqual(actions, []);
  key('Escape'); key('Enter');
  assert.deepEqual(actions, ['reset', 'blur']);
});
test('首次刷新从所选通道开始，多通道轮流查询，示波器全局值只查一次', async () => {
  for (const [kind, channels] of [['generator',2], ['scope',4], ['supply',3], ['dmm',1]]) {
    let busy = false;
    const order = [], rows = [];
    const start = Math.min(2, channels);
    async function read(ch, sample) {
      assert.ok(!sample && !busy);
      busy = true;
      await Promise.resolve();
      order.push(ch);
      busy = false;
      return {data:{timebase:0.01, value:ch}, errors:{}};
    }
    const session = {
      adapter:{kind, channels, fields:[{key:'timebase',global:true},{key:'value'},{key:'reading'}]},
      read, readFeatures: async (ch, keys) => {
        assert.equal(kind,'scope');
        assert.deepEqual(keys, ['value']);
        const row = await read(ch);
        delete row.data.timebase;
        return row;
      },
    };
    await readAdapterSettings(session, start, true, () => true, (ch,row) => rows.push(row.data));
    assert.equal(order[0],start);
    assert.equal(new Set(order).size,channels);
    assert.equal(rows.length,channels);
    assert.ok(rows.every((row,index) => row.timebase === 0.01 && row.value === order[index]));
  }
});
test('失效连接和未收到响应时中止多通道回读，绝不并发重试', async () => {
  const adapter = {kind:'generator',channels:2,fields:[]};
  const calls = [];
  let valid = true;
  const session = {adapter, read: async ch => { calls.push(ch); valid = false; return {data:{},errors:{}}; }};
  await readAdapterSettings(session, 1, true, () => valid, () => assert.fail());
  session.read = async ch => { calls.push(ch); throw Error('timeout'); };
  await assert.rejects(readAdapterSettings(session, 2, true, () => true, () => assert.fail()), /timeout/);
  assert.deepEqual(calls,[1,2]);
});
