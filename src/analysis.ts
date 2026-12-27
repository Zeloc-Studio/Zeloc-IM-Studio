import { environments, mergedEnvironment, type RecordEnvironment } from './recordEnvironment';
import type { Reading } from './model';
import type { SpectrumWindow } from './spectrum';

// 仅用于实时曲线。记录某列何时确实更新过，区分无效读数与其他仪器独占的行，不参与 JSON 存储。
export const updatedAt = Symbol('updatedAt');

export interface SampleTable {
  environment?: RecordEnvironment;
  [updatedAt]?: (column: number, time: number) => boolean;
  id?: string;
  name: string;
  columns: string[];
  rows: (number | null)[][];
  units?: string[];
  timestamps?: number[];
  offsetsSeconds?: number[];
}

// 按时间截取而非记住数组下标，滚动缓冲区达到上限后仍能正确分离清除前后的数据。
export function samplesAfter(table: SampleTable, clearedThrough?: number): SampleTable {
  if (clearedThrough === undefined || !table.timestamps?.length || table.timestamps[0] > clearedThrough) return table;
  const next = table.timestamps.findIndex((time) => time > clearedThrough);
  const start = next < 0 ? table.rows.length : next;
  return { ...table, rows: table.rows.slice(start), timestamps: table.timestamps.slice(start),
    offsetsSeconds: table.offsetsSeconds?.slice(start) };
}

export interface SamplePoint {
  index: number;
  x: number;
  value: number;
}

export const analysisViews = {
  trend: '趋势图', histogram: '直方图', xy: 'XY', difference: '差值 A−B', ratio: '比值 A/B',
} as const;
export type AnalysisView = keyof typeof analysisViews;
export type AnalysisOverlay = {
  id: string;
  operation: 'trend' | 'difference' | 'ratio';
  first: number;
  second: number;
  filter: 'raw' | 'average' | 'outliers';
  window: number;
};
export type AnalysisSettings = {
  source: string;
  view: AnalysisView;
  operation?: AnalysisOverlay['operation'];
  column: number;
  second: number;
  filter: string;
  windowSize: number;
  from: string;
  to: string;
  lower: string;
  upper: string;
  temperatureColumn: number;
  referenceTemperature: number;
  temperatureCoefficient: number;
  temperatureShift: number;
  temperatureSourceKey?: string;
  comparisonColumns?: string[];
  fft?: { size: number; window: SpectrumWindow; removeDc: boolean; maximumHz?: string };
  overlays: AnalysisOverlay[];
};

export const defaultAnalysis: AnalysisSettings = {
  source: 'live', view: 'trend', column: 0, second: 1, filter: 'raw', windowSize: 5,
  from: '', to: '', lower: '', upper: '', temperatureColumn: 1, referenceTemperature: 23, temperatureCoefficient: 10,
  temperatureShift: 0, overlays: [],
};

function columnUnit(table: SampleTable, column: number) {
  const label = table.columns[column] ?? '';
  return table.units?.[column] ?? /\(([^()]+)\)\s*$/.exec(label)?.[1]
    ?? /_(V|A|W|Hz|kHz|Vpp)$/.exec(label)?.[1] ?? '';
}

export function compatibleDifference(table: SampleTable, a: number, b: number) {
  const first = columnUnit(table, a);
  const second = columnUnit(table, b);
  return !first || !second || first === second;
}

export function analysisUnit(table: SampleTable, view: AnalysisView, a: number, b: number) {
  const first = columnUnit(table, a);
  const second = columnUnit(table, b);
  if (view === 'ratio') return first === second ? '' : (first || '1') + '/' + (second || '1');
  return first;
}

export function processSamples(data: SampleTable, settings: AnalysisSettings) {
  const { view, from, to, filter, windowSize, temperatureColumn, referenceTemperature, temperatureCoefficient, temperatureShift } = settings;
  const operation = settings.operation ?? view;
  const a = Math.min(settings.column, data.columns.length - 1);
  const b = Math.min(settings.second, data.columns.length - 1);
  const needsPair = view === 'xy' || operation === 'difference' || operation === 'ratio';
  if (operation === 'difference' && !compatibleDifference(data, a, b)) return [];
  const start = Math.max(0, Math.floor(Number(from) || 1) - 1);
  const end = to === '' ? data.rows.length : Math.max(0, Math.floor(Number(to)));
  const sample = data.rows.slice(start, end).flatMap((row, offset) => {
    const first = row[a];
    const second = row[b];
    if (first == null || (needsPair && second == null) || (operation === 'ratio' && second === 0)) return [];
    const pair = second ?? 0;
    let value = operation === 'difference' ? first - pair : operation === 'ratio' ? first / pair : first;
    if (filter === 'temperature') {
      const temperature = data.rows[start + offset + temperatureShift]?.[temperatureColumn];
      if (temperature == null) return [];
      value = compensateTemperature(value, temperature, referenceTemperature, temperatureCoefficient);
    }
    const index = start + offset + 1;
    return Number.isFinite(value) ? [{ index, x: view === 'xy' ? pair : index, value }] : [];
  });
  return filterSamples(sample, filter, windowSize);
}

export function compensateTemperature(value: number, temperature: number, reference: number, coefficient: number) {
  const factor = 1 + coefficient * 1e-6 * (temperature - reference);
  return factor > 0 ? value / factor : NaN;
}

export function filterSamples(sample: SamplePoint[], filter: string, windowSize: number) {
  if (filter === 'average') {
    const width = Math.min(100, Math.max(1, Math.trunc(windowSize)));
    let sum = 0;
    let runStart = 0;
    return sample.map((point, index) => {
      if (index && sample[index - 1].index + 1 !== point.index) {
        sum = 0;
        runStart = index;
      }
      sum += point.value;
      if (index - runStart >= width) sum -= sample[index - width].value;
      return { ...point, value: sum / Math.min(index - runStart + 1, width) };
    });
  }
  if (filter === 'outliers') {
    const stats = summarize(sample);
    if (stats) return sample.filter(({ value }) => Math.abs(value - stats.mean) <= 3 * stats.deviation);
  }
  return sample;
}

// 仅用于还原旧版演示记录，旧文件只保存四列数值，没有设备元数据。新采集由 analysisTable 按设备生成列。
export function readingTable(name: string, readings: Reading[], id?: string): SampleTable {
  return {
    name, id, columns: ['DMM6500 (V)', '34401A (V)', '2231A CH1 (A)', 'SDG1024X Plus CH1 (kHz)'],
    rows: readings.map(({ voltage, reference, current, frequency }) => [voltage, reference, current, frequency]),
    timestamps: readings.map(({ time }) => time),
  };
}

export function readSampleCsv(name: string, text: string): SampleTable | null {
  const input = text.replace(/^\uFEFF/, '').replace(/^(?:[^\S\r\n]*(?:\r\n|\n|\r))+/, '');
  if (!input.trim()) return null;
  // Inspect only separators outside quotes in the first logical row.
  const header = /^(?:"(?:""|[^"])*"|[^"\r\n])*/.exec(input)?.[0].replace(/"(?:""|[^"])*"/g, '') ?? '';
  const delimiter = header.includes('\t') ? '\t' : header.includes(';') && !header.includes(',') ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < input.length; index++) {
    const character = input[index];
    if (character === '"' && quoted && input[index + 1] === '"') {
      cell += '"';
      index++;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (!quoted && character === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (!quoted && (character === '\n' || character === '\r')) {
      finishRow();
      if (character === '\r' && input[index + 1] === '\n') index++;
    } else {
      cell += character;
    }
  }
  if (quoted) return null;
  finishRow();
  return sampleTableFromRows(name, rows);

  function finishRow() {
    row.push(cell.trim());
    if (row.length > 1 || row[0]) rows.push(row);
    row = [];
    cell = '';
  }
}

function numericCell(cell: unknown) {
  if (typeof cell === 'number') return Number.isFinite(cell) ? cell : null;
  if (typeof cell !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(cell.trim())) return null;
  const value = Number(cell);
  return Number.isFinite(value) ? value : null;
}

function dateCell(cell: unknown) {
  return cell instanceof Date ? cell.valueOf() : typeof cell === 'string' ? Date.parse(cell) : NaN;
}

export function sampleTableFromRows(name: string, cells: unknown[][]): SampleTable | null {
  if (!cells.length) return null;
  const hasHeader = cells[0].every((cell) => numericCell(cell) === null);
  const header = cells[0].map((cell) => String(cell ?? ''));
  const data = hasHeader ? cells.slice(1) : cells;
  const origin = hasHeader ? header.lastIndexOf('environment') : -1;
  const environment = origin >= 0 && data.length
    ? mergedEnvironment(data.map(row => environments.find(value => value === row[origin]))) : undefined;
  const width = data.reduce((max, row) => Math.max(max, row.length), header.length);
  const numericRows = data.map((row) => Array.from({ length: width }, (_, index) => numericCell(row[index])));
  // 兼容记录导出的 sample,time_s 与工作流单帧导出的 time_s 两种相对时间表头。
  const timeColumn = hasHeader && header[0] === 'time_s' ? 0
    : hasHeader && header[0] === 'sample' && header[1] === 'time_s' ? 1 : undefined;
  const offsets = timeColumn === undefined ? undefined : numericRows.map((row) => (row[timeColumn] ?? NaN) * 1000);
  const hasOffsets = offsets && offsets.length > 0 && offsets.every(Number.isFinite);
  const numericColumns = Array.from({ length: width }, (_, index) => index).filter((index) =>
    (!hasOffsets || index > (timeColumn ?? -1)) && numericRows.some((row) => row[index] !== null));
  const timestamp = header.findIndex((label, index) => hasHeader && !numericColumns.includes(index)
    && /^(timestamp|time|datetime|date|时间|日期)$/i.test(label)
    && data.some((row) => Number.isFinite(dateCell(row[index]))));
  const timestamps = hasOffsets ? offsets
    : timestamp < 0 ? [] : data.map((row) => dateCell(row[timestamp]));
  const start = timestamps.find(Number.isFinite) ?? 0;
  if (!numericColumns.length) return null;
  const rows = numericRows.map((row, index) => {
    const values = numericColumns.map((column) => row[column]);
    if (timestamp >= 0) values.push(Number.isFinite(timestamps[index]) ? (timestamps[index] - start) / 86400000 : null);
    return { values, time: timestamps[index] };
  }).filter(({ values, time }) => Number.isFinite(time) || values.some((value) => value !== null));
  return {
    ...(environment ? { environment } : {}),
    name, columns: [
      ...numericColumns.map((index) => (hasHeader && header[index]) || String(index + 1)),
      ...(timestamp < 0 ? [] : [header[timestamp] + ' (d)']),
    ],
    rows: rows.map(({ values }) => values),
    timestamps: (hasOffsets || timestamp >= 0) && rows.every(({ time }) => Number.isFinite(time)) ? rows.map(({ time }) => time) : undefined,
    offsetsSeconds: hasOffsets ? rows.map(({ time }) => time! / 1000) : undefined,
  };
}

export function summarize(points: readonly Pick<SamplePoint, 'value'>[]) {
  if (points.length === 0) return null;
  let mean = 0;
  let sumSquares = 0;
  let min = Infinity;
  let max = -Infinity;
  // Welford's method keeps small deviations accurate when readings share a large baseline.
  points.forEach(({ value }, index) => {
    min = Math.min(min, value);
    max = Math.max(max, value);
    const delta = value - mean;
    mean += delta / (index + 1);
    sumSquares += delta * (value - mean);
  });
  return { mean, min, max, deviation: Math.sqrt(Math.max(0, sumSquares) / points.length) };
}

export function csvField(value: string | number) {
  return '"' + String(value).replaceAll('"', '""') + '"';
}

export function sampleHistogram(points: SamplePoint[], stats = summarize(points)) {
  const counts = Array<number>(Math.max(4, Math.min(32, Math.ceil(Math.sqrt(points.length))))).fill(0);
  const minimum = stats?.min ?? 0;
  const spread = stats ? stats.max - stats.min || Math.max(Math.abs(stats.mean) * 1e-5, 1e-8) : 1;
  const step = spread / counts.length;
  for (const { value } of points) {
    counts[Math.min(counts.length - 1, Math.floor((value - minimum) / step))]++;
  }
  return { counts, minimum, spread, step };
}

export function agingFit(rows: (number | null)[][], measured: number, days: number, temperature: number, reference: number) {
  const points = rows.flatMap((row) => {
    const y = row[measured];
    const day = row[days];
    const temp = row[temperature];
    return y == null || day == null || temp == null ? [] : [{ y, day, temp }];
  });
  if (new Set([measured, days, temperature]).size !== 3 || points.length < 4) return null;
  const durationStart = points[0].day;
  const means = points.reduce((result, point) => ({
    y: result.y + point.y / points.length,
    day: result.day + (point.day - durationStart) / points.length,
    temp: result.temp + point.temp / points.length,
  }), { y: 0, day: 0, temp: 0 });
  let dd = 0;
  let tt = 0;
  let dt = 0;
  let yd = 0;
  let yt = 0;
  let yy = 0;
  for (const point of points) {
    const day = point.day - durationStart - means.day;
    const temp = point.temp - means.temp;
    const value = point.y - means.y;
    dd += day * day;
    tt += temp * temp;
    dt += day * temp;
    yd += value * day;
    yt += value * temp;
    yy += value * value;
  }
  const det = dd * tt - dt * dt;
  if (!Number.isFinite(det) || det <= dd * tt * 1e-12) return null;
  const daily = (yd * tt - yt * dt) / det;
  const perDegree = (yt * dd - yd * dt) / det;
  const initial = means.y - daily * means.day + perDegree * (reference - means.temp);
  const residual = points.reduce((total, point) => total + (
    point.y - (initial + (point.day - durationStart) * daily + (point.temp - reference) * perDegree)
  ) ** 2, 0);
  return { initial, daily, perDegree, r2: yy === 0 ? 1 : Math.max(0, 1 - residual / yy), count: points.length };
}

