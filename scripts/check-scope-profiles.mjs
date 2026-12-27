import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: ['scopeProfiles', 'scopeSettings', 'scopeAcquisition',
    'scopeCursorMath', 'acquisitionTiming'].map(file => "export * from './src/" + file + ".ts';").join('\n') },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const api = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const profile = api.scopeProfileForModel('DS1102Z-E');

test('示波器按实机身份、具体型号和通道数选择命令，不把系列占位名当作实机', async () => {
  const catalog = JSON.parse(await readFile('src/benchmesh.models.json', 'utf8'));
  const missing = catalog.filter(row => row.kind === 'scope' && !api.scopeProfileForModel(row.model));
  assert.deepEqual(missing.map(row => row.model), ['DSOX3000T', 'DSOX3000T 2ch']);
  for (const [model, make, channels, waveform] of [
    ['SDS804X HD', 'Siglent Technologies', 4, true],
    ['SDS1102X-E', 'Siglent Technologies', 2, false],
    ['TBS1052C', 'TEKTRONIX', 2, false], ['GDS-1072B', 'GW', 2, false],
    ['UPO2104CS', 'UNI-T Technologies', 4, true],
    ['MSO5072', 'RIGOL TECHNOLOGIES', 2, true], ['DHO812', 'RIGOL TECHNOLOGIES', 2, true],
    ['DSO-X 2002A', 'Agilent Technologies', 2, true], ['MSOX3024T', 'Keysight Technologies', 4, true],
  ]) {
    const p = api.identifyScope(model, [make, model, 'SN', 'ver'].join(','));
    assert.equal(p?.channels, channels, model);
    assert.equal(p.waveform, waveform);
    assert.equal(api.scopeOptions(p).edges.length, channels);
    assert.equal(api.identifyScope(model, 'Other,' + model), undefined);
  }
  assert.equal(api.identifyScope('DS1102Z-E', 'RIGOL TECHNOLOGIES,DS1202Z-E'), undefined);
  assert.equal(api.identifyScope('SDS1204X HD', ''), undefined);
});

test('两通道固定阻抗不查 CH3/4 或阻抗，未知返回不允许写入，通信超时照常报告', async () => {
  const sent = [];
  const config = await api.readScopeConfig(profile, async (cmd, query) => {
    sent.push(cmd);
    assert.equal(query, true);
    return cmd.endsWith(':COUPling?') ? cmd.includes('1:') ? 'DC' : '-113,"Undefined header"' : '1';
  });
  assert.equal(config.channels.length, 2);
  assert.ok(sent.every(cmd => !/IMPedance|CHANnel[34]/.test(cmd)));
  assert.equal(config.channels[1].coupling, '');
  const next = structuredClone(config);
  next.channels[0].coupling = 'AC';
  assert.deepEqual(api.scopeChanges(profile, config, next), [':CHANnel1:COUPling AC']);
  next.channels[1].coupling = 'AC';
  assert.throws(() => api.scopeChanges(profile, config, next), /UNSUPPORTED/);
  next.channels[1].coupling = '';
  next.channels[0].impedance = 'FIFTY';
  assert.throws(() => api.scopeChanges(profile, config, next), /UNSUPPORTED/);
  await assert.rejects(api.readScopeConfig(profile, async () => { throw Error('TIMEOUT'); }), /TIMEOUT/);
});

test('多通道冻结、源还原及运行恢复遵循厂商指令，未适配的二进制传输零收发', async () => {
  for (const p of [profile, api.scopeProfileForModel('DSOX1102A'), api.scopeProfileForModel('UPO2072CS')]) {
    const commands = [];
    let stopped = false, source = 'CHAN1';
    const frames = await api.readScopeGroup(p, async (cmd, query) => {
      if (!query) {
        commands.push(cmd);
        if (cmd.startsWith(':WAVeform:SOURce ')) source = cmd.split(' ')[1];
        else stopped = cmd === ':STOP';
        return '';
      }
      if (/^:CHANnel[12]:DISPlay\?$/.test(cmd)) return '1';
      if (cmd === ':WAVeform:SOURce?') return source;
      if (cmd === ':TRIGger:SWEep?') return 'AUTO';
      if (cmd === ':TRIGger:STATus?') return stopped ? 'STOP' : 'RUN';
      if (cmd === ':OPERegister:CONDition?') return stopped ? '0' : '+8';
      assert.fail(cmd);
    }, async () => ({ channel: Number(source.at(-1)), trigger: stopped ? 'STOP' : 'RUN' }));
    assert.deepEqual(frames.map(f => f.channel), [1, 2]);
    assert.deepEqual(commands, [':STOP', ':WAVeform:SOURce CHAN2', ':WAVeform:SOURce CHAN1', ':RUN']);
    assert.equal(api.canRestoreScope(p, ':WAVeform:SOURce CHAN3', false), false);
  }
  await assert.rejects(api.readScopeGroup(api.scopeProfileForModel('TBS1052C'), assert.fail, assert.fail), /UNSUPPORTED/);
});

test('不同的采样起点不能拼帧，双游标按硬件起点计算时间', () => {
  const f = { channel: 1, originSeconds: -0.25, samples: [0, 2], rate: 4, interval: 0.25, points: 2,
    secondsPerDiv: 0.025, scale: 1, offset: 0, stats: { peakToPeak: 2 } };
  assert.throws(() => api.scopeCapture([f, { ...f, channel: 2, originSeconds: 0 }], 2), /TIMEBASE_MISMATCH/);
  const { settings, data } = api.scopeCapture([f], 2);
  const pair = api.measureCursors(data[0].samples, [0,1], [0,1], true, settings.scale, 1, 0, undefined, f.originSeconds);
  assert.deepEqual(pair.points.map(p => p.seconds), [-0.25, 0]);
  assert.equal(pair.dv, 2);
});

test('实机轮询扣除传输时间，慢请求不积压，串口和同帧恢复留出间隔', () => {
  assert.equal(api.nextReadDelay('meter', 8), 92);
  assert.equal(api.nextReadDelay('serialMeter', 50), 200);
  assert.equal(api.nextReadDelay('meter', 2800), 20);
  assert.equal(api.nextReadDelay('scope', 40), 85);
  assert.equal(api.nextReadDelay('scope', 450), 50);
  const frame = { points: 1e6, rate: 1e7 };
  assert.equal(api.scopeReadDelay(450, [frame], true), 50);
  assert.equal(api.scopeReadDelay(450, [frame, frame], true), 310);
  assert.equal(api.scopeReadDelay(450, [frame, frame], false), 50);
});
