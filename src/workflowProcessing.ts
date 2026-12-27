import { fallingHalfPower } from './workflowData';
import type { SampleTable } from './analysis';
import { curveSpectrumInput } from './spectrum';
import type { NodeData } from './workflow';
import type { WorkflowValue } from './workflowRunner';

type Step<K extends NodeData['kind']> = Extract<NodeData, { kind: K }>;
type Samples = Extract<WorkflowValue, { kind: 'samples' }>;
export function readSeries(data: Step<'replay'>, records: SampleTable[]): Samples {
  const table = records.find(r => r.id === data.recordId);
  if (!table || data.column >= table.columns.length || !table.rows.length || table.rows.length > 100000) throw new Error('record');
  const values = table.rows.map(row => {
    const value = row[data.column];
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('record');
    return value;
  });
  const times = table.timestamps;
  // 没有时间轴的表格可以做统计，但不能推断采样率或冒充定时采样。
  const seconds = table.offsetsSeconds ?? times?.map(t => (t - times[0]) / 1000) ?? [];
  if (seconds.length && (seconds.length !== values.length || !seconds.every(Number.isFinite))) throw new Error('record');
  return { kind: 'samples', values, unit: table.units?.[data.column] ?? '', seconds };
}

export function sampleSpectrum(series: Samples) {
  if (series.seconds.length !== series.values.length) throw new Error('sample-time');
  const result = curveSpectrumInput(series.values.map((value, i) => ({ value, index: i + 1, x: series.seconds[i] })),
    series.seconds.map(t => t * 1000), series.values.length);
  if ('issue' in result || result.truncated) throw new Error('sample-time');
  return result;
}

export function statistic(operation: Step<'statistics'>['operation'], samples: number[]) {
  if (!samples.length) throw new Error('data-required');
  const low = samples.reduce((x, y) => Math.min(x, y));
  const high = samples.reduce((x, y) => Math.max(x, y));
  const mean = samples.reduce((sum, x) => sum + x / samples.length, 0);
  switch (operation) {
    case 'min': return low;
    case 'max': return high;
    case 'peak': return Math.max(Math.abs(high), Math.abs(low));
    case 'deviation': return Math.max(high - mean, mean - low);
    case 'span': return high - low;
    case 'rms': return Math.sqrt(samples.reduce((sum, x) => sum + x * x / samples.length, 0));
    case 'mean': return mean;
  }
}

export function filtered(data: Step<'filter'>, samples: Samples): Samples {
  const values = samples.values.map((_, i, raw) => {
    const window = raw.slice(Math.max(0, i + 1 - data.size), i + 1);
    if (data.operation === 'mean') return statistic('mean', window);
    window.sort((a,b) => a-b);
    const mid = window.length >> 1;
    return window.length % 2 ? window[mid] : (window[mid - 1] + window[mid]) / 2;
  });
  return { ...samples, values };
}

export function combine(data: Step<'combine'>, a?: WorkflowValue, b?: WorkflowValue): WorkflowValue {
  const op = data.operation;
  if (op === 'and' || op === 'or') {
    if (a?.kind !== 'boolean' || b?.kind !== 'boolean') throw new Error('data-required');
    return { kind: 'boolean', value: op === 'and' ? a.value && b.value : a.value || b.value };
  }
  if (a?.kind !== 'number' || b?.kind !== 'number') throw new Error('data-required');
  const same = a.unit === b.unit;
  if ((op === 'add' || op === 'subtract') && !same) throw new Error('unit');
  if (op === 'divide' && !b.value) throw new Error('zero');
  const unit = op === 'multiply' ? [a.unit, b.unit].filter(Boolean).join('·')
    : op === 'divide' ? same ? '' : b.unit ? (a.unit || '1') + '/(' + b.unit + ')' : a.unit : a.unit;
  return { kind: 'number', unit, value: op === 'add' ? a.value + b.value : op === 'subtract' ? a.value - b.value
    : op === 'divide' ? a.value / b.value : a.value * b.value };
}

export function outside(data: Step<'check'>, x: number) {
  switch (data.test) {
    case 'greater': return x <= data.min;
    case 'less': return x >= data.max;
    case 'tolerance': return x < data.min - data.max || x > data.min + data.max;
    default: return x < data.min || x > data.max;
  }
}

// 仅累积统计量。按节点保留各个循环的结果，自动来源只采用当前循环。
export class LoopResults {
  private totals = new Map<string, { count: number; unit: string; low: number; high: number; mean: number }>();
  private last?: string;
  begin() { this.last = undefined; }
  add(id: string, value: WorkflowValue) {
    if (value.kind !== 'number' && value.kind !== 'samples') return;
    const total = this.totals.get(id) ?? { count: 0, unit: value.unit, low: Infinity, high: -Infinity, mean: 0 };
    if (total.unit !== value.unit) throw new Error('unit');
    for (const x of value.kind === 'samples' ? value.values : [value.value]) {
      total.low = Math.min(total.low, x);
      total.high = Math.max(total.high, x);
      total.mean += (x - total.mean) / ++total.count;
    }
    this.last = id;
    this.totals.set(id, total);
  }
  read(data: Step<'summary'>, responses: { node: string; frequency: number; gain: number }[]): WorkflowValue {
    if (data.operation === 'bandwidth') {
      const points = responses.filter(p => p.node === (data.sourceId || responses.at(-1)?.node));
      const value=fallingHalfPower(points,true);
      if (value===null) throw new Error('bandwidth');
      return {kind:'number',value,unit:'Hz'};
    }
    const result = this.totals.get(data.sourceId || this.last || '');
    if (!result?.count) throw new Error('data-required');
    return { kind: 'number', unit: result.unit, value: data.operation === 'mean' ? result.mean : data.operation === 'min'
      ? result.low : data.operation === 'max' ? result.high : result.high - result.low };
  }
}
