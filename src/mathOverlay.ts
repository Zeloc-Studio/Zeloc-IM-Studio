import type { SamplePoint } from './analysis';
import type { MathSeries, MathSettings } from './mathData';
import type { RecordTable } from './records';

export const overlaySlots = ['first', 'second', 'third', 'fourth'] as const;
export const overlayLetters = ['A', 'B', 'C', 'D'] as const;

type Track = { slot: number; series: MathSeries; points: SamplePoint[] };
type Alignment = 'index' | 'elapsed' | 'clock' | 'trigger';

function alignmentFor(tracks: Track[], requested: MathSettings['alignment']): Alignment {
  if (!tracks.length || requested === 'index') return 'index';
  if (tracks.some(({ series }) => !series.timestamps && !series.intervalSeconds)) return 'index';
  if (requested === 'elapsed') return 'elapsed';
  if (tracks.every(({ series }) => series.triggerOffset !== undefined && series.intervalSeconds)) return 'trigger';
  if (tracks.some(({ series }) => !series.timestamps || series.elapsed)) return 'elapsed';
  // 两段不同时期的记录直接按绝对时间放在一起，中间可能相隔数天。
  const start = Math.max(...tracks.map(({ series, points }) => series.timestamps![points[0].index - 1]));
  const end = Math.min(...tracks.map(({ series, points }) => series.timestamps![points.at(-1)!.index - 1]));
  return start > end && tracks.some(({ series }) => series.archived) ? 'elapsed' : 'clock';
}

export function overlayData(inputs: (MathSeries | undefined)[], settings: MathSettings, cutoff?: number, hideRecords = false) {
  const tracks: Track[] = [];
  inputs.forEach((series, slot) => {
    if (!series || settings.hiddenChannels?.includes(slot) || (hideRecords && series.archived)) return;
    let points = series.points;
    if (cutoff !== undefined && !series.archived) {
      if (series.captureTime !== undefined && series.captureTime <= cutoff) return;
      const times = series.timestamps;
      if (times) points = points.filter(({ index }) => times[index - 1] > cutoff);
    }
    if (points.length) tracks.push({ slot, series, points });
  });
  const alignment = alignmentFor(tracks, settings.alignment);
  const origin = alignment === 'clock' ? Math.min(...tracks.map(({ series, points }) => series.timestamps![points[0].index - 1])) : 0;
  const units = [...new Set(tracks.map(({ series }) => series.unit))];
  const independent = !!settings.independentScale || units.length > 2;
  const traces = tracks.map(({ slot, series, points }) => {
    const { timestamps, intervalSeconds, triggerOffset, unit } = series;
    const first = points[0].index;
    const start = alignment === 'clock' ? origin : timestamps?.[first - 1] ?? 0;
    const min = independent ? points.reduce((lo, p) => Math.min(lo, p.value), Infinity) : 0;
    const max = independent ? points.reduce((hi, p) => Math.max(hi, p.value), -Infinity) : 0;
    const samples = points.map(({ index, value }) => {
      const x = alignment === 'index' ? index
        : alignment === 'trigger' ? triggerOffset! + (index - 1) * intervalSeconds!
        : timestamps ? (timestamps[index - 1] - start) / 1000 : (index - first) * intervalSeconds!;
      return { x, index, value };
    });
    const label = overlayLetters[slot];
    return {
      label, slot, unit, color: label.toLowerCase(), samples,
      axis: !independent && unit === units[1] ? 'right' as const : undefined,
      // 独立缩放只改变绘制坐标。游标、记录和 CSV 始终保留仪器原值。
      points: independent ? samples.map((point) => ({ ...point,
        value: max === min ? 50 : 100 * ((point.value - min) / (max - min)) })) : samples,
    };
  });
  return { alignment, origin, independent, traces, unit: independent ? '%' : units[0],
    rightAxisUnit: !independent && units.length === 2 ? units[1] || '1' : undefined };
}

export function overlayTable(data: ReturnType<typeof overlayData>, labels: string[], name: string): RecordTable {
  const { traces, alignment, origin } = data;
  const columns = traces.map(({ slot, label }) => label + ' · ' + labels[slot]);
  const units = traces.map(({ unit }) => unit);
  // 按实际采样横坐标做并集，保留同一时刻的重复点。未采到的单元格留空，不插值。
  const byX = new Map<number, (number | null)[][]>();
  traces.forEach(({ samples }, column) => {
    const used = new Map<number, number>();
    for (const { x, value } of samples) {
      const row = used.get(x) ?? 0;
      const group = byX.get(x) ?? [];
      if (!group[row]) group.push(Array<number | null>(traces.length).fill(null));
      group[row][column] = value;
      byX.set(x, group);
      used.set(x, row + 1);
    }
  });
  const rows: RecordTable['rows'] = [];
  const axis: number[] = [];
  for (const x of [...byX.keys()].sort((a, b) => a - b)) {
    for (const row of byX.get(x)!) {
      rows.push(row);
      axis.push(x);
    }
  }
  if (alignment === 'index') return { name, columns: [...columns, 'sample'], units: [...units, ''],
    rows: rows.map((row, i) => [...row, axis[i]]), xColumn: columns.length };
  if (alignment === 'clock') return { name, columns, units, rows, timestamps: axis.map((x) => origin + x * 1000) };
  return { name, columns, units, rows, offsetsSeconds: axis };
}
