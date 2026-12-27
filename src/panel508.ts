import type { SampleTable } from './analysis';
import { compileMath, mathDefaults } from './workflowMath';

export type Edge = 'immediate' | 'rise' | 'fall' | 'outside';
export type Threshold = { low: number; high: number; edge: Edge; level: number; before: number; after: number };
export type Capture = { last: number; trigger?: number; done?: boolean; times: number[]; values: (number | null)[] };

export function startCapture(last = -Infinity): Capture {
  return { last, times: [], values: [] };
}

// 仅消费新到达的时间戳。预触发队列即使长度为零也要留一项用于判断边沿。
export function advanceCapture(buffer: Capture, data: SampleTable, settings: Threshold) {
  const { edge, low, high, level, before, after } = settings;
  const { times, values } = buffer;
  const stamps = data.timestamps ?? [];
  let first = stamps.length;
  while (first && stamps[first - 1] > buffer.last) first--;
  for (let i = first; i < stamps.length && !buffer.done; i++) {
    const time = stamps[i];
    if (!Number.isFinite(time) || time <= buffer.last) continue;
    buffer.last = time;
    const value = data.rows[i]?.[0];
    const previous = values.at(-1);
    const valid = value != null && Number.isFinite(value);
    if (buffer.trigger === undefined && valid && (
      edge === 'immediate' || (edge === 'outside' && (value < low || value > high))
      || (previous != null && (edge === 'rise' ? previous < level && value >= level
        : edge === 'fall' && previous > level && value <= level))
    )) {
      if (!before) { times.length = 0; values.length = 0; }
      buffer.trigger = times.length;
    }
    times.push(time);
    values.push(valid ? value : null);
    if (buffer.trigger === undefined) {
      if (times.length > Math.max(1, before)) { times.shift(); values.shift(); }
    } else if (times.length > buffer.trigger + after) buffer.done = true;
  }
  return buffer;
}

export function meterCheck(values: (number|null)[], low: number, high: number, expression: string) {
  const transform = compileMath({ ...mathDefaults(), expression });
  let failed = 0, count = 0;
  const rows = values.map(x => {
    if (x == null || !Number.isFinite(x)) return [null, null, null];
    count++;
    const fail = x < low || x > high;
    if (fail) failed++;
    return [x, transform.evaluate({ x }), Number(!fail)];
  });
  return { rows, failed, count };
}

// 使用相邻样本积分，不对丢帧、断开期间和倒序数据进行外推。
export function supplyStatistics(table: SampleTable) {
  let wh = 0, ah = 0, duration = 0, gaps = 0, peak = -Infinity;
  let stepIndex = -1, currentDelta = 0;
  let high = -Infinity, low = Infinity, peakCurrent = -Infinity, peakStep = 0;
  const stamps = table.timestamps ?? [];
  const valid = (row?: (number | null)[]): row is number[] =>
    !!row && row.length >= 3 && row.slice(0, 3).every(Number.isFinite);
  table.rows.forEach((row, i) => {
    const prev = table.rows[i - 1];
    const dt = stamps[i] - stamps[i - 1];
    if (valid(row)) {
      high = Math.max(high, row[0]);
      low = Math.min(low, row[0]);
      peakCurrent = Math.max(peakCurrent, row[1]);
      peak = Math.max(peak, row[2]);
    }
    if (!i) return;
    if (!valid(row) || !valid(prev) || !(dt > 0 && dt <= 5000)) { gaps++; return; }
    wh += (row[2] + prev[2]) * dt / 7200000;
    ah += (row[1] + prev[1]) * dt / 7200000;
    duration += dt;
    const change = row[1] - prev[1];
    if (Math.abs(change) > Math.abs(currentDelta)) { stepIndex = i; currentDelta = change; }
    peakStep = Math.max(peakStep, Math.abs(row[0] - prev[0]));
  });
  // 取最大电流变化前的电压作基线，观察 1 秒内的偏移，跨越空样本时终止。
  let excursion = 0;
  if (stepIndex > 0) {
    const baseline = table.rows[stepIndex - 1][0]!;
    for (let i = stepIndex; i < table.rows.length; i++) {
      const row = table.rows[i];
      if (!valid(row) || !(stamps[i] > stamps[i - 1] && stamps[i] - stamps[stepIndex] <= 1000)) break;
      excursion = Math.max(excursion, Math.abs(row[0] - baseline));
    }
  }
  return { wh, ah, duration, gaps, peak, high, low, peakCurrent, peakStep, currentDelta, excursion };
}

export type SynthShape = 'formula' | 'am' | 'fm' | 'gate';
export function synthesizeWave(shape: SynthShape, count: number, cycles: number, ratio: number, expression: string) {
  if (!Number.isInteger(count) || count < 24 || count > 16384) throw Error('size');
  const transform = shape === 'formula' ? compileMath({ ...mathDefaults(), expression }) : undefined;
  if (!transform && (!Number.isInteger(cycles) || cycles < 2 || cycles > 64 || cycles + 1 >= count / 2
      || !(ratio >= 0 && ratio <= 1) || (shape === 'gate' && ratio * cycles < 1))) throw Error('settings');
  return Array.from({ length: count }, (_, i) => {
    const x = i / count;
    const phase = x * 2 * Math.PI;
    const signal = Math.sin(phase * cycles);
    const mod = ratio * Math.sin(phase);
    const value = transform ? transform.evaluate({ x })
      : shape === 'am' ? signal * (1 + mod) / (1 + ratio)
      : shape === 'fm' ? Math.sin(phase * cycles + mod)
      : x < Math.floor(ratio * cycles) / cycles ? signal : 0;
    if (!Number.isFinite(value) || Math.abs(value) > 1 + 1e-10) throw Error('range');
    return Number(value.toFixed(7));
  });
}

export type ScopeOperation = 'subtract' | 'add' | 'multiply';
export function scopeMath(a: Float64Array, b: Float64Array, op: ScopeOperation) {
  if (!a.length || a.length !== b.length) return;
  const samples = new Float64Array(a.length);
  let sum = 0, peak = 0, low = Infinity, high = -Infinity;
  for (let i = 0; i < a.length; i++) {
    const y = op === 'add' ? a[i] + b[i] : op === 'subtract' ? a[i] - b[i] : a[i] * b[i];
    if (!Number.isFinite(y)) return;
    samples[i] = y;
    sum += y * y;
    peak = Math.max(peak, Math.abs(y));
    high = Math.max(high, y);
    low = Math.min(low, y);
  }
  return { samples, rms: Math.sqrt(sum / samples.length), peak, low, high };
}

// 每列保留极值，避免缩放预览吞掉窄脉冲。
export function envelopePath(samples: Float64Array, max: number) {
  const step = Math.max(1, Math.ceil(samples.length / 800));
  let path = '';
  for (let i = 0; i < samples.length; i += step) {
    let low = Infinity, high = -Infinity;
    for (let j = i; j < Math.min(i + step, samples.length); j++) {
      high = Math.max(high, samples[j]);
      low = Math.min(low, samples[j]);
    }
    const x = i * 800 / Math.max(1, samples.length - 1);
    path += (i ? 'L' : 'M') + x.toFixed(2) + ' ' + (80 - high * 76 / max).toFixed(2);
    if (low < high) path += 'V' + (80 - low * 76 / max).toFixed(2);
  }
  return path;
}
