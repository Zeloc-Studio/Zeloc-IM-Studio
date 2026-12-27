import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/adapterCore.ts'], bundle: true, write: false, platform: 'node', format: 'esm',
});
const { matchAdapter, parseAdapter, readChannel, readField, writeField } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const profiles = JSON.parse(await readFile('src/adapters/scope.json', 'utf8')).map(parseAdapter);
const scope = profiles.find(p => p.id === 'rigol-mho900');

test('MHO900 四通道映射仅匹配正确品牌、类别和具体型号', () => {
  assert.equal(scope.channels, 4);
  for (const model of ['MHO934', 'MHO954', 'MHO984']) {
    const device = { kind: 'scope', vendor: '普源精电', model };
    const identity = 'RIGOL TECHNOLOGIES,' + model + ',EXAMPLE,00.01.00';
    assert.equal(matchAdapter(scope, device, identity), 'exact');
    for (const other of [identity.replace('RIGOL', 'OTHER'), identity.replace(model, 'MHO900'),
      identity.replace(model, model === 'MHO934' ? 'MHO954' : 'MHO934')]) {
      assert.equal(matchAdapter(scope, device, other), undefined);
    }
    assert.equal(matchAdapter(scope, { ...device, kind: 'generator' }, identity), undefined);
    assert.equal(matchAdapter(scope, { ...device, vendor: 'Other' }, identity), undefined);
  }
});

// 固定应答独立于 JSON 定义。模拟编程手册的短应答、科学计数法及命令终止符。
function fixture(channel, overrides = {}) {
  const prefix = ':CHANnel' + channel + ':';
  const values = {
    DISPlay: '1', UNITs: 'VOLT', IMPedance: 'OMEG', PROBe: '1.000000E+0',
    SCALe: '1.000000E-1', OFFSet: '-1.000000E-02', COUPling: 'DC', BWLimit: '20M', INVert: '0',
    ':TIMebase:MODE': 'MAIN', ':TIMebase:MAIN:SCALe': '2.000000E-4', ':TIMebase:MAIN:OFFSet': '0',
    ':TRIGger:STATus': 'WAIT', ':TRIGger:SWEep': 'NORM', ':ACQuire:TYPE': 'AVER', ':ACQuire:SRATe': '1.000E+6',
    ...overrides,
  };
  const commands = [];
  const send = async (command, query) => {
    commands.push(command);
    assert.equal(query, command.endsWith('?'));
    const [header, arg] = command.replace(/\?$/, '').split(' ');
    const key = header.startsWith(prefix) ? header.slice(prefix.length) : header;
    assert.ok(Object.hasOwn(values, key), '意外通道或命令 ' + command);
    if (query) return values[key] + '\r\n';
    values[key] = ({ ON: '1', OFF: '0' })[arg] ?? arg;
    return '';
  };
  return { send, commands };
}

test('各模拟通道独立寻址、主时基不加通道号、单次读取只查询一次依赖', async () => {
  for (const ch of [1, 2, 3, 4]) {
    const { send, commands } = fixture(ch);
    const { data, errors } = await readChannel(scope, ch, send);
    assert.deepEqual(errors, {});
    assert.deepEqual(data, {
      channelDisplay: 'ON', channelUnit: 'VOLT', inputImpedance: '1M', probeRatio: '1',
      verticalScale: 0.1, offset: -0.01, coupling: 'DC', bandwidthLimit: '20M', invert: 'OFF',
      timebaseMode: 'MAIN', timebase: 0.0002, timeOffset: 0, triggerStatus: 'WAIT',
      triggerSweep: 'NORM', acquisitionMode: 'AVER', sampleRate: 1e6,
    });
    assert.equal(commands.length, 16);
    assert.ok(commands.every(cmd => cmd.endsWith('?')));
  }
});

test('垂直档位、耦合、反相和水平时基分别写入并回读，按当前输入阻抗限制档位', async () => {
  const { send, commands } = fixture(4, { PROBe: '1.000000E+1' });
  for (const [key, value] of [['verticalScale', 2], ['coupling', 'AC'], ['invert', 'ON'], ['timebase', 0.001]]) {
    assert.equal(await writeField(scope, key, 4, value, send), value);
  }
  assert.deepEqual(commands.filter(c => !c.endsWith('?')), [
    ':CHANnel4:SCALe 2', ':CHANnel4:COUPling AC', ':CHANnel4:INVert ON', ':TIMebase:MAIN:SCALe 0.001',
  ]);
  assert.equal(commands.at(-1), ':TIMebase:MAIN:SCALe?');
  const fifty = fixture(1, { IMPedance: 'FIFT' });
  assert.equal(await readField(scope, 'inputImpedance', 1, fifty.send), '50');
  assert.equal(await writeField(scope, 'verticalScale', 1, 1, fifty.send), 1);
});

test('阻抗与时移仅读，所有越界、错误单位与不兼容组合均在写入前拦截', async () => {
  for (const [key, value, overrides, code] of [
    ['inputImpedance', '50', {}, 'readonly'], ['timeOffset', 0.01, {}, 'readonly'],
    ['verticalScale', 2, { IMPedance: 'FIFT' }, 'range'], ['verticalScale', 1, { PROBe: '100' }, 'condition'],
    ['verticalScale', 1, { UNITs: 'AMP' }, 'condition'], ['coupling', 'AC', { IMPedance: 'FIFT' }, 'condition'],
    ['offset', 0.02, { PROBe: '10' }, 'condition'], ['offset', 1.1, {}, 'range'],
    ['timebase', 2, { ':TIMebase:MODE': 'ROLL' }, 'condition'], ['timebase', 1e-10, {}, 'range'],
  ]) {
    const { send, commands } = fixture(3, overrides);
    await assert.rejects(writeField(scope, key, 3, value, send), { code });
    assert.ok(commands.every(cmd => cmd.endsWith('?')));
  }
  const { send, commands } = fixture(1);
  await assert.rejects(readField(scope, 'channelDisplay', 5, send), { code: 'unsupported' });
  assert.equal(commands.length, 0);
});
