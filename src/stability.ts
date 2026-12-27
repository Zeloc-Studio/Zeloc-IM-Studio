import { addMeterReading, emptyMeterStatistics, meterStatisticsSummary } from './meterStatisticsData';
type Acc = ReturnType<typeof emptyMeterStatistics>;
type Bucket = { at: number; stats: Acc };
type Segment = { start: number; end: number; stats: Acc; elapsed: number };

// 并行方差合并，避免用大直流分量的平方差计算小波动。每秒一个桶，不保留整小时原始点。
export function combineStats(a: Acc, b: Acc): Acc {
  if (!a.count) return b;
  if (!b.count) return a;
  const count = a.count + b.count;
  const delta = b.mean - a.mean;
  return { count, minimum: Math.min(a.minimum,b.minimum), maximum: Math.max(a.maximum,b.maximum),
    mean: a.mean + delta * b.count / count, m2: a.m2 + b.m2 + delta * delta * a.count * b.count / count };
}
export function stabilityStats(stats: Acc, reference: number | undefined, factor: number) {
  const s = meterStatisticsSummary(stats);
  if (!s || !Number.isFinite(reference)) return;
  const magnitude = Math.abs(reference!);
  if (magnitude <= Math.max(1e-15, Math.max(Math.abs(s.maximum), Math.abs(s.minimum)) * 1e-10)) return;
  return { offset: (s.mean - reference!) * factor / magnitude, span: s.peak * factor / magnitude,
    spread: s.deviation * factor / magnitude };
}

export class StabilityWindow {
  buckets: Bucket[] = [];
  total = emptyMeterStatistics();
  current = emptyMeterStatistics();
  segments: Segment[] = [];
  first?: number;
  last?: object;
  start?: number;
  end?: number;
  paused = false;
  elapsed = 0;
  active = 0;
  missing = 0;
  private gap = false;
  add(reading: object | undefined, value: number | undefined, at: number) {
    if (!reading || value == null || !Number.isFinite(value)) { this.gap = true; return; }
    if (this.last === reading) return;
    this.last = reading;
    if (this.paused) return;
    this.first ??= value;
    this.start ??= at;
    const delta = this.end == null ? 0 : Math.max(0,at-this.end);
    if (this.gap && this.end != null) this.missing++;
    else { this.active += delta; this.elapsed += delta; }
    this.gap = false;
    this.end = at;
    this.total = addMeterReading(this.total,reading,value);
    this.current = addMeterReading(this.current,reading,value);
    const key = Math.floor(at / 1000);
    if (this.buckets.at(-1)?.at !== key) {
      this.buckets.push({at:key,stats:emptyMeterStatistics()});
      while (this.buckets[0].at <= key-3600 || this.buckets.length > 3600) this.buckets.shift();
    }
    const b = this.buckets.at(-1)!;
    b.stats = addMeterReading(b.stats,reading,value);
  }
  finish() {
    if (this.start === undefined || this.end === undefined) return;
    this.segments = [{ start:this.start, end:this.end, stats:this.current, elapsed:this.elapsed }, ...this.segments].slice(0,100);
    this.start = this.end = undefined;
    this.elapsed = 0;
    this.current = emptyMeterStatistics();
  }
  window(seconds: number, now: number) {
    let acc = emptyMeterStatistics();
    for (let i=this.buckets.length-1; i>=0 && this.buckets[i].at > Math.floor(now/1000)-seconds; i--)
      acc = combineStats(acc,this.buckets[i].stats);
    return acc;
  }
}
