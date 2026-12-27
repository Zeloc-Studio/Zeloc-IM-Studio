import { analysisUnit, csvField } from './analysis';
import type { RecordTable } from './records';

export function comparisonAxis(table: RecordTable) {
  if (table.offsetsSeconds || table.timestamps) return { kind: 'time', unit: 's' } as const;
  if (table.xColumn !== undefined) return { kind: 'value', unit: analysisUnit(table, 'trend', table.xColumn, 0) } as const;
  return { kind: 'sample', unit: '' } as const;
}

export function comparisonPoints(table: RecordTable, column: number, origin?: number) {
  return table.rows.flatMap((row, index) => {
    const value = row[column];
    const x = table.offsetsSeconds ? table.offsetsSeconds[index] - table.offsetsSeconds[0]
      : table.timestamps ? (table.timestamps[index] - (origin ?? table.timestamps[0])) / 1000
        : table.xColumn !== undefined ? row[table.xColumn] : index + 1;
    return x == null || value == null || !Number.isFinite(x) || !Number.isFinite(value) ? [] : [{ index: index + 1, x, value }];
  });
}

export function comparisonCsv(series: { label: string; points: ReturnType<typeof comparisonPoints>; environment?: RecordTable['environment'] }[], xUnit: string, unit: string, origin?: number) {
  const header = ['series', xUnit === 's' ? 'time_s' : xUnit ? `x (${xUnit})` : 'x', unit ? `value (${unit})` : 'value'];
  if (origin !== undefined) header.push('timestamp');
  const include = series.some(s => s.environment);
  if (include) header.push('environment');
  const rows = series.flatMap(({ label, points, environment }) => points.map(({ x, value }) => {
    const row: (string | number)[] = [label, x, value];
    if (origin !== undefined) row.push(new Date(origin + x * 1000).toISOString());
    if (include) row.push(environment ?? 'unknown');
    return row;
  }));
  return [header, ...rows].map((row) => row.map(csvField).join(',')).join('\n');
}
