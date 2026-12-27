import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const { outputFiles } = await build({
  entryPoints: ['src/longCapture.ts'], bundle: true, platform: 'node', format: 'cjs', write: false,
});
const entry = {};
Function('module', 'require', outputFiles[0].text)(entry, createRequire(import.meta.url));
const { CaptureJournal, readSegment, asBatch, combineBatches } = entry.exports;
const block = (timestamps, values = timestamps) => ({
  timestamps, columns: ['DCV (V)'], units: ['V'], keys: ['meter-A'], rows: values.map(v => [v]),
});
const scenario = overrides => {
  const state = { ids: 0, saves: [], jobs: [], errors: [], updates: [] };
  const journal = new CaptureJournal({
    newId: () => 'recording-' + ++state.ids, name: '长时记录', target: 'workbench', physical: true, minutes: 60,
    save: (header, table) => state.saves.push({ header, table }),
    progress: p => state.updates.push(p), fail: error => state.errors.push(error),
    write: async job => {
      state.jobs.push(job);
      return { directory:'folder', bytes:job.offset + 100, free:6000000 };
    },
    ...overrides,
  });
  return { state, journal };
};

test('跨批保留时间、空值和同型号不同档案，回读上下文不重复计数', () => {
  const table = { sources:[{deviceId:'A',field:'measurement'}, {deviceId:'B',field:'measurement'}],
    columns:['万用表 · 电压','万用表 · 电压'], units:['V','V'],
    timestamps:[1000,1007,1050], rows:[[0,1],[null,2],[null,null]] };
  const first = asBatch({...table, timestamps:[1000], rows:[[0,1]]}, 0);
  const next = asBatch(table, 1);
  assert.notEqual(first.keys[0], first.keys[1]);
  const result = combineBatches('data', [first, next, block([1055])]);
  assert.deepEqual(result.timestamps, [1000,1007,1050,1055]);
  assert.deepEqual(result.rows, [[0,1,null],[null,2,null],[null,null,null],[null,null,1055]]);
  assert.equal(new Set(result.columns).size, 3);
});

test('短时记录保存一次，停止后拒绝追加，严格使用上次确认的写入位置', async () => {
  const { journal, state } = scenario();
  journal.push(block([10,11]));
  journal.push(block([12]));
  await journal.stop();
  await journal.stop();
  journal.push(block([13]));
  assert.equal(state.saves.length, 1);
  assert.deepEqual(state.saves[0].table.timestamps, [10,11,12]);
  assert.deepEqual(state.jobs.map(({action, offset}) => [action,offset]), [['append',0],['append',100],['seal',200]]);
  assert.equal(state.updates.at(-1).rows, 3);
});

test('跨小时独立封卷，浏览器和桌面分别按普通记录和分卷保存', async () => {
  for (const desktop of [true,false]) {
    const { journal, state } = scenario(desktop ? {} : {write:undefined});
    journal.push(block([1,1000]));
    journal.push(block([3600001,3601001]));
    await journal.stop();
    assert.equal(state.ids,2);
    if (desktop) {
      assert.equal(state.saves.length,0);
      assert.deepEqual(state.jobs.map(j => j.action),['append','seal','append','seal']);
      assert.notEqual(state.jobs[0].id,state.jobs[2].id);
      assert.equal(state.updates.at(-1).part,2);
    } else {
      assert.deepEqual(state.saves.map(s => s.table.timestamps), [[1,1000],[3600001,3601001]]);
    }
  }
});

test('分卷异常中断，坏行单独剔除，未启动任何实机通讯', () => {
  const payload = ['{"format":"zeloc.capture.1"}', JSON.stringify(block([1])),
    'not JSON', '{"timestamps":[2],"keys":["v"],"rows":[[]],"columns":["V"],"units":["V"]}',
    JSON.stringify(block([3],[null])), ''].join('\n');
  const { table, skipped } = readSegment('恢复', payload);
  assert.equal(skipped,2);
  assert.deepEqual(table.timestamps,[1,3]);
  assert.deepEqual(table.rows,[[1],[null]]);
  assert.throws(() => readSegment('不属于本应用','{"format":"other"}'));
});

test('磁盘故障停止写入并保留当前段，慢盘背压有界', async () => {
  const { journal, state } = scenario({write:async()=>{ throw new Error('disk full'); }});
  journal.push(block([1]));
  await journal.stop();
  assert.equal(state.errors.length,1);
  assert.equal(state.saves.length,1);
  assert.equal(journal.success,false);
  const busy = scenario();
  for (let n = 1; n <= 1000; n++) busy.journal.push(block([n]));
  await busy.journal.stop();
  assert.equal(busy.state.errors.length,1);
  assert.ok(busy.state.saves[0].table.rows.length <= 17);
});

test('100 万行分段保持内存有界，累计点数和时间单调', async () => {
  const { journal, state } = scenario({minutes:1440});
  const chunk = 100;
  for (let i = 0; i < 10000; i++) {
    journal.push(block(Array.from({length:chunk},(_,j)=> i * chunk + j)));
    if (i % 5 === 0) await new Promise(resolve => setImmediate(resolve));
  }
  await journal.stop();
  assert.equal(state.errors.length,0);
  assert.equal(state.saves.length,0);
  assert.equal(state.ids,100);
  assert.equal(state.updates.at(-1).rows,1_000_000);
  assert.equal(state.jobs.filter(j => j.action === 'seal').length,100);
});
