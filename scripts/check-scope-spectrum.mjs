import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const result = await build({
  entryPoints: ['src/scopeSpectrumData.ts'], bundle: true, write: false, platform: 'node', format: 'esm',
});
const { peakSpan, scopeSpectrum, scopeSpectrumTable, spectrumRange } = await import(
  'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64')
);

const count = 1024;
const rate = 8192;
const scale = 100 * (count - 1) / rate;
const signal = hz => ({ samples: Float64Array.from({ length: count }, (_, i) => 3 + 0.01 * Math.sin(2 * Math.PI * hz * i / rate)) });
const data = [signal(64), signal(128), signal(256), signal(512)];
const mask = [true, false, true, true];

test('示波器 FFT 按显示帧点距计算，多路同窗保留对应通道和采集时间', () => {
  const fft = scopeSpectrum(data, mask, scale, 0, 0, 'rectangular', true);
  assert.equal(fft.rate, rate);
  assert.equal(fft.step, 8);
  assert.equal(fft.nyquist, rate / 2);
  assert.equal(peakSpan(fft), 5 * 512);
  const series = spectrumRange(fft, 512);
  assert.deepEqual(series.map(s => s.peak.x), [64, 256, 512]);
  assert.ok(series.every(s => Math.abs(s.peak.value - 0.01) < 1e-10));
  const table = scopeSpectrumTable(series, 123, '频率', '矩形窗');
  assert.deepEqual(table.columns, ['CH1 FFT', 'CH3 FFT', 'CH4 FFT', '频率']);
  assert.equal(table.xColumn, 3);
  assert.equal(table.rows.length, 65);
  assert.equal(table.rows.at(-1)[3], 512);
  assert.equal(table.capturedAt, 123);
});

test('示波器 FFT 截取和补零均不改变采样点距，支持四种窗函数和保留直流', () => {
  for (const win of ['rectangular', 'hann', 'hamming', 'blackman']) {
    for (const size of [512, 2048]) {
      const fft = scopeSpectrum(data, mask, scale, 3, size, win, true);
      assert.equal(fft.rate, rate);
      assert.equal(fft.step, rate / size);
      assert.equal(fft.used, Math.min(count, size));
      assert.equal(fft.size, size);
      const [trace] = spectrumRange(fft, Infinity);
      assert.equal(trace.peak.x, 256);
      assert.ok(Math.abs(trace.peak.value - 0.01) < 1e-5);
    }
  }
  const dc = scopeSpectrum(data, mask, scale, 1, 0, 'rectangular', false);
  assert.equal(dc.traces[0].points[0].value, 3);
});

test('示波器 FFT 不使用隐藏通道、无效点数或空帧', () => {
  assert.equal(scopeSpectrum(data, mask, scale, 2, 0, 'hann', true), undefined);
  assert.equal(scopeSpectrum(data, mask, scale, 0, 123, 'hann', true), undefined);
  assert.equal(scopeSpectrum(data, mask, 0, 0, 0, 'hann', true), undefined);
  assert.equal(scopeSpectrum([], mask, scale, 0, 0, 'hann', true), undefined);
});

const curve = await build({
  entryPoints: ['src/spectrum.ts'], bundle: true, write: false, platform: 'node', format: 'esm',
});
const { curveSpectrumInput, amplitudeSpectrum } = await import(
  'data:text/javascript;base64,' + Buffer.from(curve.outputFiles[0].contents).toString('base64')
);
const captureCurve = times => times.map((t, i) => ({index:i + 1, x:i + 1, value:3 + Math.sin(2 * Math.PI * t / 1000)}));

test('万用表 FFT 处理主机计时抖动，不修改原始曲线或提高估计采样率', () => {
  const times = Array.from({length:512}, (_,i) => 1000 / 16 * i + (i === 511 ? 0 : 13 * Math.sin(i * 0.8)));
  const points = captureCurve(times);
  const input = curveSpectrumInput(points, times, 0);
  assert.equal(input.resampled, true);
  assert.equal(input.samples.length, 512);
  assert.equal(1 / input.intervalSeconds, 16);
  const bins = amplitudeSpectrum(input.samples, input.intervalSeconds, 'hann', true);
  const peak = bins.reduce((best, p) => p.value > best.value ? p : best);
  assert.equal(peak.x, 1);
  assert.ok(Math.abs(peak.value - 1) < 0.03);
  assert.deepEqual(points, captureCurve(times));
  assert.equal(curveSpectrumInput(points, times, 32).from, 481);
});

test('暂停、断线、重复时间、掉点和缺少时间列时不跨缺口计算 FFT', () => {
  const times = Array.from({length:50}, (_,i) => i * 100);
  const points = captureCurve(times);
  assert.equal(curveSpectrumInput(points, times, 0).resampled, false);
  assert.equal(curveSpectrumInput(points, undefined, 0).issue,'missingTime');
  assert.equal(curveSpectrumInput([], times, 0).issue,'short');
  assert.equal(curveSpectrumInput(points.slice(0,-1), times, 0).issue,'interrupted');
  const paused = times.map(t => t >= 3000 ? t + 20000 : t);
  assert.equal(curveSpectrumInput(points, paused, 0).from, 31);
  assert.equal(curveSpectrumInput(points, times.with(-1, times.at(-2)), 0).issue, 'interrupted');
  assert.equal(curveSpectrumInput(points.filter(p => p.index !== 34), times, 0).from, 35);
  assert.equal(curveSpectrumInput(points.filter(p => p.index !== 44), times, 0).issue, 'interrupted');
});

test('工作台仅跳过其他设备的交错行，保留同一设备的无效读数及清除边界', () => {
  const times = Array.from({length:48}, (_,i) => i * 50);
  const points = captureCurve(times).filter(p => p.index % 2);
  const updated = t => !(t % 100);
  assert.equal(curveSpectrumInput(points, times, 0, 48, updated).samples.length, 24);
  assert.equal(curveSpectrumInput(points.slice(0,-1), times, 0, 48, updated).issue, 'interrupted');
  assert.equal(curveSpectrumInput(points.slice(0,-1), times, 0, 46, updated).to, 45);
  assert.equal(curveSpectrumInput(points.filter(p => p.index !== 19), times, 0, 48, updated).from, 21);
});
