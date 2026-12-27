import type { SamplePoint } from './analysis';
import type { WidgetSource } from './workbench';

export type SpectrumTrace = {
  id: string;
  source?: WidgetSource;
  fromCurve?: boolean;
  window: SpectrumWindow;
  removeDc: boolean;
};

export const spectrumWindows = { hann: '汉宁窗', rectangular: '矩形窗', hamming: '汉明窗', blackman: '布莱克曼窗' } as const;
export type SpectrumWindow = keyof typeof spectrumWindows;
export const fftPointCounts = [16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192] as const;
export type CurveSpectrumOptions = {
  layout: 'overlay' | 'below';
  size: number;
  window: SpectrumWindow;
  removeDc: boolean;
};

export function spectrumSamples(points: SamplePoint[], timestamps?: number[], size = 0) {
  if (size && size < points.length) points = points.slice(-size);
  if (!timestamps || points.length < 3) return;
  const first = timestamps[points[0].index - 1];
  const last = timestamps[points[points.length - 1].index - 1];
  const interval = (last - first) / (points.length - 1);
  if (!(interval > 0) || points.some((point, offset) => {
    const time = timestamps[point.index - 1];
    return point.index !== points[0].index + offset || !Number.isFinite(time)
      || Math.abs(time - first - offset * interval) > interval * 0.15;
  })) return;
  return { samples: Float64Array.from(points, ({ value }) => value), intervalSeconds: interval / 1000 };
}

// 曲线时间来自主机的读数时间戳。这里单独处理主机抖动，示波器帧和数学控件保留原校验。
export function curveSpectrumInput(points: SamplePoint[], timestamps: number[] | undefined,
  size: number, endRow = timestamps?.length, updated?: (time: number) => boolean) {
  if (!timestamps) return { issue: 'missingTime' } as const;
  const hasGap = (after: number, before: number) => {
    for (let i = after; i < before; i++) {
      if (!updated || updated(timestamps[i])) return true;
    }
    return false;
  };
  const recent = points.slice(-(size || 8192));
  if (recent.length < 8) return { issue: 'short' } as const;
  const times = recent.map(p => timestamps[p.index - 1]);
  const last = recent.length - 1;
  if (hasGap(recent[last].index, endRow ?? timestamps.length)) return { issue: 'interrupted' } as const;

  // 以最新时段的中位间隔识别停顿和速率改变。工作台交错采集时其他设备的行不计作本设备读数。
  const intervals: number[] = [];
  let start = last;
  for (; start > 0; start--) {
    const dt = times[start] - times[start - 1];
    if (!Number.isFinite(dt) || dt <= 0 || hasGap(recent[start - 1].index, recent[start].index - 1)) break;
    if (intervals.length < 13) intervals.push(dt);
  }
  if (intervals.length < 7) return { issue: 'interrupted' } as const;
  intervals.sort((a, b) => a - b);
  const typical = intervals[Math.floor(intervals.length / 2)];
  for (let i = last; i > start; i--) {
    const dt = times[i] - times[i - 1];
    if (dt < typical * 0.4 || dt > typical * 1.7) {
      start = i;
      break;
    }
  }
  if (last - start < 7) return { issue: 'interrupted' } as const;

  // 线性插值不改变首尾时间与样本数，避免通过补齐缺口或提高采样率制造高频信息。
  const interval = (times[last] - times[start]) / (last - start);
  const samples = new Float64Array(last - start + 1);
  let resampled = false;
  let left = start;
  for (let i = start; i <= last; i++) {
    const target = times[start] + (i - start) * interval;
    if (Math.abs(times[i] - target) < interval * 1e-6 || i === last) {
      samples[i - start] = recent[i].value;
      continue;
    }
    resampled = true;
    while (left < last - 1 && times[left + 1] < target) left++;
    const fraction = (target - times[left]) / (times[left + 1] - times[left]);
    samples[i - start] = recent[left].value + fraction * (recent[left + 1].value - recent[left].value);
  }
  return { samples, intervalSeconds: interval / 1000, resampled, truncated: start > 0,
    from: recent[start].index, to: recent[last].index };
}

export function amplitudeSpectrum(samples: Float64Array, intervalSeconds: number,
  window: SpectrumWindow, removeDc: boolean, fftSize = 0): SamplePoint[] {
  if (samples.length < 2 || !Number.isFinite(intervalSeconds) || intervalSeconds <= 0) return [];
  // Zero padding preserves the whole capture and gives a radix-2 FFT length.
  const size = 2 ** Math.ceil(Math.log2(Math.max(samples.length, fftSize)));
  const real = new Float64Array(size);
  const imaginary = new Float64Array(size);
  const mean = removeDc ? samples.reduce((sum, value) => sum + value, 0) / samples.length : 0;
  let weightSum = 0;
  for (let index = 0, reversed = 0; index < size; index++) {
    if (index < samples.length) {
      const phase = 2 * Math.PI * index / (samples.length - 1);
      const cosine = Math.cos(phase);
      const weights = {
        hann: 0.5 * (1 - cosine), hamming: 0.54 - 0.46 * cosine,
        blackman: 0.42 - 0.5 * cosine + 0.08 * Math.cos(2 * phase), rectangular: 1,
      };
      const weight = samples.length > 2 ? weights[window] : 1;
      real[reversed] = (samples[index] - mean) * weight;
      weightSum += weight;
    }
    let bit = size >> 1;
    while (bit && (reversed & bit)) {
      reversed ^= bit;
      bit >>= 1;
    }
    reversed ^= bit;
  }
  for (let length = 2; length <= size; length *= 2) {
    const half = length / 2;
    for (let offset = 0; offset < half; offset++) {
      const angle = -2 * Math.PI * offset / length;
      const cosine = Math.cos(angle);
      const sine = Math.sin(angle);
      for (let index = offset; index < size; index += length) {
        const right = index + half;
        const re = real[right] * cosine - imaginary[right] * sine;
        const im = real[right] * sine + imaginary[right] * cosine;
        real[right] = real[index] - re;
        imaginary[right] = imaginary[index] - im;
        real[index] += re;
        imaginary[index] += im;
      }
    }
  }
  return Array.from({ length: size / 2 + 1 }, (_, index) => ({
    index,
    x: index / (size * intervalSeconds),
    value: Math.hypot(real[index], imaginary[index]) / weightSum * (index === 0 || index === size / 2 ? 1 : 2),
  }));
}
