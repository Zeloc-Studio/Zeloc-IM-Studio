import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/generatorArb.ts'], bundle: true, platform: 'node', format: 'esm', write: false,
});
const { listArbWaves, readArbWave, selectArbWave, parseArbSamples, encodeArbSamples, validArbName } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

test('SDG 内建波按仪器返回的索引排序，保留索引 0，忽略空位', async () => {
  const waves = await listArbWaves('builtin', async command => {
    assert.equal(command, 'STL? BUILDIN');
    return 'STL M10, ExpFal, M31, EMPTY, M2, StairUp,M0,Sine,M16,X^2,\n';
  });
  assert.deepEqual(waves, [{ name: 'Sine', index: 0 }, { name: 'StairUp', index: 2 },
    { name: 'ExpFal', index: 10 }, { name: 'X^2', index: 16 }]);
  for (const bad of ['STL M1,Noise,M2', 'STL M1,Noise,M1,B', 'STL WVNM,wave', 'STL M5,wave;*RST']) {
    await assert.rejects(listArbWaves('builtin', async () => bad), /GENERATOR_ARB_LIST/);
  }
});

test('SDG 用户列表识别手册格式和空列表，错误响应不可当作没有重名波形', async () => {
  assert.deepEqual(await listArbWaves('user', async command => {
    assert.equal(command, 'STL? USER');
    return 'STLWVNM,sinc_8M,sinc_3000000,wave1';
  }), [{ name: 'sinc_8M' }, { name: 'sinc_3000000' }, { name: 'wave1' }]);
  for (const message of ['EMPTY', 'STL EMPTY', 'STLWVNM,EMPTY', 'STL WVNM, EMPTY']) {
    assert.deepEqual(await listArbWaves('user', async () => message), []);
  }
  for (const bad of ['', 'STL WVNM,', 'STL WVNM,a,,b', 'STL M0,Sine', 'SYSTEM ERROR']) {
    await assert.rejects(listArbWaves('user', async () => bad), /GENERATOR_ARB_LIST/);
  }
});

test('内建与自定义任意波核对列表后按通道选择，必须回读当前名称', async () => {
  for (const [channel, wave, replies, calls] of [
    [1, { index: 2, name: 'StairUp' }, ['STL M2, StairUp', '', 'C1:ARWV INDEX,2,NAME,StairUp'],
      ['STL? BUILDIN', 'C1:ARWV INDEX,2', 'C1:ARWV?']],
    [2, { name: 'wave1' }, ['STLWVNM,wave1', '', 'C2:ARWV INDEX,-1,NAME,wave1'],
      ['STL? USER', 'C2:ARWV NAME,wave1', 'C2:ARWV?']],
  ]) {
    const commands = [];
    const result = await selectArbWave(channel, wave, async (command, query) => {
      commands.push(command);
      assert.equal(query, command.includes('?'));
      return replies.shift();
    });
    assert.deepEqual(commands, calls);
    assert.deepEqual(result, wave);
  }
  await assert.rejects(readArbWave(1, async () => 'C2:ARWV INDEX,2,NAME,StairUp'), /GENERATOR_VERIFY/);
  await assert.rejects(readArbWave(3, async () => assert.fail('不可查询不存在的通道')), /GENERATOR_VERIFY/);
});

test('已删除、路径和回读不符的波形不可报告成功，不重复写入', async () => {
  for (const name of ['missing', '../file', 'a;*RST']) {
    await assert.rejects(selectArbWave(1, { name }, async (_, query) => {
      assert.ok(query);
      return 'STLWVNM,wave1,../file';
    }), /GENERATOR_ARB_(LIST|NAME)/);
  }
  const writes = [];
  await assert.rejects(selectArbWave(2, { index: 2, name: 'StairUp' }, async (cmd, query) => {
    if (query) return cmd.startsWith('STL') ? 'STL M2,StairUp' : 'C2:ARWV INDEX,2,NAME,Other';
    writes.push(cmd);
    return '';
  }), /GENERATOR_VERIFY/);
  assert.deepEqual(writes, ['C2:ARWV INDEX,2']);
});

test('自定义波形点列转有符号小端 16 位，半幅正负对称，不附加终止符', () => {
  const values = parseArbSamples(('-1, -.5, 0\t+.5 1e0 0\r\n').repeat(4));
  const bytes = encodeArbSamples(values);
  assert.equal(values.length, 24);
  assert.equal(bytes.length, 48);
  assert.deepEqual([...bytes.slice(0, 12)], [1, 128, 0, 192, 0, 0, 0, 64, 255, 127, 0, 0]);
  assert.equal(encodeArbSamples(parseArbSamples(Array(16384).fill('1').join(','))).length, 32768);
});

test('波形文件名、点数和归一化数据必须有效，不能静默截断、补点或削顶', () => {
  for (const bad of ['0abc', 'EMPTY', 'x/y', 'test;*RST', 'a\n', 'a'.repeat(17)]) assert.equal(validArbName(bad), false);
  assert.ok(validArbName('My_wave01'));
  for (const bad of ['0x1', '2', '1.1', 'inf', '1e999', '1,,0', '1,', 'NaN']) {
    assert.throws(() => parseArbSamples('0 '.repeat(23) + bad), /GENERATOR_ARB_SAMPLES/);
  }
  for (const bad of [NaN, Infinity, undefined, -1.01]) {
    assert.throws(() => encodeArbSamples([...Array(23).fill(0), bad]), /GENERATOR_ARB_SAMPLES/);
  }
  for (const length of [23, 16385]) {
    assert.throws(() => parseArbSamples('0 '.repeat(length)), /GENERATOR_ARB_SAMPLES/);
    assert.throws(() => encodeArbSamples(Array(length).fill(0)), /GENERATOR_ARB_SAMPLES/);
  }
});
