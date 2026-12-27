import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { api, profiles } from './audit-catalog.mjs';

const { catalog, compareCommands, evidenceIndex, referenceStatus, profileTemplate, profileFits, catalogModels,
  commandProfileFor, withProfileReplies, benchmeshReferenceFor } = api;
const definition = { id: 'user:A', vendor: 'Vendor', model: 'X-1', kind: 'dmm', source: 'user',
  aliases: [], name: 'A', connection: {}, commands: [[':read?', 'Read'], ['READ?', 'Read data'], ['READ', 'Trigger'],
    ['LOAD "Test"', ''], ['LOAD "test"', '']], replies: [{ command: 'READ?', response: '1' }] };

test('同名对照不混合读写、参数、系列和不同厂商，也不提升其他来源的写命令', () => {
  const extra = { ...definition, id: 'extension:B', source: 'extension', commands: [['READ?', 'R'], ['OUTP ON', '']],
    replies: [{ command: ':read?', response: '2' }] };
  const groups = evidenceIndex([definition, extra, { ...extra, connection: { listing: ['series'] } },
    { ...extra, vendor: 'Other' }, { ...extra, kind: 'scope' }, { ...extra, model: 'X-1 Plus' }, { ...extra, vendor: '' }]);
  const rows = compareCommands(definition, groups.get('dmm:VENDOR:X1'));
  assert.deepEqual(rows.map(row => row.command), [':read?', 'READ', 'LOAD "Test"', 'LOAD "test"']);
  assert.equal(rows[0].rows.length, 3);
  assert.equal(rows[0].descriptionsDiffer, true);
  assert.equal(rows[0].repliesDiffer, true);
  assert.equal(rows[1].repliesDiffer, false);
});

test('手动绑定和旧定义的别名必须匹配，删除后不悄悄改用其他命令集', () => {
  for (const profile of catalog) {
    for (let i = 0; i < Math.max(1, profile.aliases.length); i++) {
      const device = profileTemplate(profile, i);
      assert.ok(profileFits(profile, device), profile.id + ' / ' + device.model);
      assert.equal(profileFits(profile, { ...device, vendor: 'NO_VENDOR' }), false);
    }
  }
  const device = profileTemplate(definition, 0);
  const other = [{ ...definition, id: 'user:B' }];
  assert.equal(commandProfileFor(device, other, catalogModels(other)), undefined);
  assert.equal(commandProfileFor({ ...device, commandSet: { mode: 'auto' } }, other, catalogModels(other)), other[0]);
});

test('模拟应答冲突不能回退到通用 *OPC?，用户明确设置的值优先', async () => {
  const profile = { ...definition, replies: [{ command: '*OPC?', response: '0' }, { command: '*opc?', response: '1' }] };
  const list = [profile], models = catalogModels(list);
  const device = profileTemplate(profile, 0);
  const merged = withProfileReplies(device, list, models);
  assert.equal(api.simulateQuery(merged, '*OPC?').supported, false);
  const override = { ...device, commands: [{ command: '*OPC?', response: 'chosen' }] };
  assert.equal(api.simulateQuery(withProfileReplies(override, list, models), '*OPC?').response, 'chosen');
});

test('来源表达式、协议宏、固件待核对项和残缺命令均不能一键填入', () => {
  const tc = { ...definition, referenceSource: 'tc' };
  for (const command of ['VOLT #', 'FREQ (value)', 'CAL:INT:', 'This command accepts parameters', 'txrx set?', 'holdingL? 0x0300'])
    assert.notEqual(referenceStatus(command, tc), 'reference', command);
  const chained = profiles.find(p => p.file === 'AdvantestR6581.txt');
  const mit = profiles.find(p => p.file === 'Agilent_33250A.txt');
  assert.equal(referenceStatus('FREQ?', mit, 96), 'chain');
  assert.ok(chained);
  assert.equal(referenceStatus('FRES:SOUR OCOM', chained, 40), 'chain');
  const kiprim = benchmeshReferenceFor({ vendor: 'Kiprim', model: 'DC310S', kind: 'supply' });
  assert.equal(referenceStatus('MEAS:ALL:INFO?', kiprim), 'review');
  assert.equal(referenceStatus('VOLT? (@1)', kiprim), 'reference');
});

test('命令库逐条比较前端与 Python 的模拟键、模板识别及实机查询方向', () => {
  const values = [...new Set(profiles.flatMap(profile => profile.commands.map(([value]) => value)))];
  const code = [
    'import json, sys',
    'from scpi_syntax import reply_key, has_unresolved_template',
    'from instrument_sessions import _command',
    'def classify(value):',
    '    for query in (True, False):',
    '        try: _command(value, query)',
    '        except ValueError: continue',
    "        return 'query' if query else 'write'",
    'print(json.dumps([[reply_key(v), has_unresolved_template(v), classify(v)] for v in json.loads(sys.stdin.buffer.read())]))',
  ].join('\n');
  const windows = process.platform === 'win32';
  const rows = JSON.parse(execFileSync(windows ? 'py' : 'python3', [...(windows ? ['-3'] : []), '-B', '-c', code], {
    cwd: fileURLToPath(new URL('../engine/', import.meta.url)), input: JSON.stringify(values),
    encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
  }));
  assert.equal(rows.length, values.length);
  values.forEach((value, i) => assert.deepEqual(rows[i],
    [api.replyKey(value), api.hasUnresolvedTemplate(value), api.physicalCommandKind(value) ?? null], value));
});

test('完整内置命令不依赖手册索引，不在命令操作中展示来源编号或原始资料列', async () => {
  const view = await readFile(new URL('../src/CatalogView.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(view, /ManualLookup|manualIndex|手册与本地资料|referenceName\(|BenchMesh|TestController|DMM PC-TOOL|TC-Drivers/);
  assert.doesNotMatch(view, /sourceLabel|sourceNumbers|资料来源|来源序号|原文件第|查看型号来源/);
  assert.match(view, /导入命令索引/);
  assert.equal(api.bundledCommandReferences.length, 321);
  assert.equal(profiles.reduce((n, p) => n + p.commands.length, 0), 30637);
});
