export type RecordPeriod = { day: string; hour?: number };

const pad = (value: number) => String(value).padStart(2, '0');

export function recordDay(date: Date) {
  return [String(date.getFullYear()).padStart(4, '0'), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
}

export function recordPeriod(timestamp: number): Required<RecordPeriod> {
  const date = new Date(timestamp);
  return { day: recordDay(date), hour: date.getHours() };
}

export function calendarMonthDays(month: string) {
  // Step through local calendar dates so clock changes do not move day boundaries.
  const first = new Date(month + '-01T12:00:00');
  const last = new Date(first);
  last.setMonth(last.getMonth() + 1, 0);
  return Array.from({ length: last.getDate() }, (_, index) => {
    const date = new Date(first);
    date.setDate(index + 1);
    return { date, day: recordDay(date) };
  });
}

export function countRecordsByDate(records: readonly { started: number }[]) {
  const counts = new Map<string, { total: number; hours: number[] }>();
  for (const { started } of records) {
    const { day, hour } = recordPeriod(started);
    if (!Number.isFinite(hour)) continue;
    const entry = counts.get(day) ?? { total: 0, hours: Array<number>(24).fill(0) };
    entry.total += 1;
    entry.hours[hour] += 1;
    counts.set(day, entry);
  }
  return counts;
}

export function recordDensity(count: number, peak: number) {
  return count ? 22 + 78 * Math.log1p(count) / Math.log1p(Math.max(peak, 8)) : 0;
}

export function recordHourLabel(hour: number) {
  return pad(hour) + ':00';
}
