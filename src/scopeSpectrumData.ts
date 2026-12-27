import { amplitudeSpectrum, fftPointCounts, type SpectrumWindow } from './spectrum';
import type { RecordTable } from './records';

export const scopeFftSizes = [...fftPointCounts, 16384];

export function scopeSpectrum(data: { samples: Float64Array }[], channels: boolean[], scale: number,
  channel: number, size: number, window: SpectrumWindow, removeDc: boolean) {
  const sources = data.flatMap(({ samples }, i) =>
    channels[i] && (!channel || channel === i + 1) ? [{ samples, i }] : []);
  if (!sources.length || !(scale > 0) || !Number.isFinite(scale) || (size !== 0 && !scopeFftSizes.includes(size))) return;
  const count = sources[0].samples.length;
  if (count < 3 || sources.some(({ samples }) => samples.length !== count || !samples.every(Number.isFinite))) return;

  // 每帧含首尾采样点。实机显示波形可能已抽取，必须从完整显示帧计算时间间隔，再截取尾部样本。
  const interval = (10 * scale / 1000) / (count - 1);
  const used = size ? Math.min(count, size) : count;
  const traces = sources.map(({ samples, i }) => ({
    label: 'CH' + (i + 1), color: 'abcd'[i],
    points: amplitudeSpectrum(samples.subarray(count - used), interval, window, removeDc, size),
  }));
  const bins = traces[0].points;
  if (bins.length < 2) return;
  return { traces, used, size: (bins.length - 1) * 2, rate: 1 / interval, step: bins[1].x, nyquist: bins.at(-1)!.x };
}

type Spectrum = NonNullable<ReturnType<typeof scopeSpectrum>>;

// 只在点击时调整一次频率范围，避免连续采集时频轴随噪声跳动。
export function peakSpan(spectrum: Spectrum) {
  const peaks = spectrum.traces.map(({ points }) => points.reduce((best, point) =>
    point.index && point.value > best.value ? point : best, points[1]));
  const lastPeak = Math.max(...peaks.map(peak => peak.x));
  return Math.min(spectrum.nyquist, Math.max(32 * spectrum.step, 5 * lastPeak));
}

export function spectrumRange(spectrum: Spectrum, maximumHz: number) {
  return spectrum.traces.map(({ points, ...trace }) => {
    const visible = maximumHz < spectrum.nyquist ? points.filter(p => p.x <= maximumHz) : points;
    const peak = visible.reduce((best, point) => point.value > best.value ? point : best, visible[0]);
    return { ...trace, points: visible, peak };
  });
}

export function scopeSpectrumTable(series: ReturnType<typeof spectrumRange>, time: number,
  frequencyLabel: string, windowName: string): RecordTable {
  const names = series.map(trace => trace.label);
  return {
    name: 'FFT · ' + names.join(' + ') + ' · ' + windowName, capturedAt: time,
    columns: [...names.map(name => name + ' FFT'), frequencyLabel],
    units: [...names.map(() => 'V'), 'Hz'], xColumn: names.length,
    rows: series[0].points.map(({ x }, i) => [...series.map(trace => trace.points[i].value), x]),
  };
}
