import { scopeVerticalDivisions } from './model';

export type CursorPair = readonly [number, number];
export type CursorAxis = 'x' | 'y';
type View = { start: number; span: number };

export const clampPosition = (v: number) => Math.max(0, Math.min(1, v));

export function visibleChannel(mask: boolean[], channel: number) {
  return mask[channel] ? channel : mask.indexOf(true);
}

export function centerPair(view: View): CursorPair {
  return [view.start + 0.25 * view.span, view.start + 0.75 * view.span];
}

export function cursorFraction(axis: CursorAxis, relative: number, view: View) {
  const bounded = clampPosition(relative);
  return axis === 'x' ? view.start + bounded * view.span : 1 - bounded;
}

export function sampleAt(samples: Float64Array, fraction: number) {
  return samples[Math.round(clampPosition(fraction) * (samples.length - 1))];
}

// X 在整帧中定位，Y 由下向上计量。垂直偏移按示波器屏幕的显示公式反算。
export function measureCursors(samples: Float64Array, x: CursorPair, y: CursorPair, follow: boolean,
  scaleMs: number, voltsPerDiv: number, offset: number, view: View = { start: 0, span: 1 }, originSeconds?: number) {
  if (samples.length < 2 || !(voltsPerDiv > 0) || !(scaleMs > 0)) return;
  const range = scopeVerticalDivisions * voltsPerDiv;
  const intervals = samples.length - 1;
  const point = (index: 0 | 1) => {
    // 自动模式吸附到实际采样点，保证十字线、时间读数、电压读数对应同一位置。
    let sample = Math.round(x[index] * intervals);
    // 拖到缩放窗口的边缘时，选择仍在视野内的最近采样点，以免把手越界后无法再拖回。
    if (follow && x[index] >= view.start && x[index] <= view.start + view.span) {
      const first = Math.ceil(view.start * intervals);
      const last = Math.floor((view.start + view.span) * intervals);
      if (first <= last) sample = Math.max(first, Math.min(last, sample));
    }
    const fraction = follow ? sample / intervals : x[index];
    const volts = follow ? samples[sample] : (y[index] - 0.5) * range - offset;
    const level = follow ? 0.5 + (volts + offset) / range : y[index];
    return { fraction, level, seconds: originSeconds == null ? (fraction - 0.5) * scaleMs / 100 : originSeconds + fraction * scaleMs / 100, volts };
  };
  const points = [point(0), point(1)] as const;
  const dt = (points[1].fraction - points[0].fraction) * scaleMs / 100;
  return { points, dt, step: 1 / intervals, dv: points[1].volts - points[0].volts };
}
