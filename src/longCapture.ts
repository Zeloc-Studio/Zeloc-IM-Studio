import { z } from 'zod';
import type { SampleTable } from './analysis';
import type { WidgetSource } from './workbench';

export interface VolumeHeader {
  id: string; name: string; target: string; started: number; part: number; physical: boolean;
}
export type Volume = { header: VolumeHeader; bytes: number; closed: boolean };
export type StorageStatus = { free: number | null; directory: string };
export type Catalog = StorageStatus & { volumes: Volume[]; invalid: number };
export type WriteStatus = StorageStatus & { bytes: number };
export type WriteJob = { action: 'append' | 'seal'; id: string; offset: number; header?: VolumeHeader; data?: string };
export type WriteJournal = (job: WriteJob) => Promise<WriteStatus>;
export type CaptureProgress = WriteStatus & { rows: number; part: number; id: string; totalBytes: number; elapsedMs: number };
export const volumeOptions = [15, 60, 1440] as const;
export const segmentRows = 10000;
export const maxCells = 800000;
const segmentBytes = 7 * 1024 * 1024;

const batchSchema = z.object({
  timestamps: z.array(z.number().int().min(0).max(8.64e15)).min(1).max(256),
  keys: z.array(z.string()), columns: z.array(z.string()), units: z.array(z.string()),
  rows: z.array(z.array(z.number().nullable())),
}).refine(b => b.timestamps.length === b.rows.length && b.keys.length === b.columns.length
  && b.units.length === b.keys.length && new Set(b.keys).size === b.keys.length
  && b.rows.every(row => row.length === b.keys.length));
export type Batch = z.infer<typeof batchSchema>;

// 为跨批去重，调用方多带上一个快照作为上下文，再将该行剔除。列身份包含设备 ID，不能按显示型号合并。
export function asBatch(table: SampleTable & { sources: WidgetSource[] }, skip: number): Batch {
  const keys = table.sources.map(({ deviceId, field, channel }, i) =>
    JSON.stringify([deviceId, field, channel, table.columns[i], table.units?.[i]]));
  return { timestamps: table.timestamps!.slice(skip), keys, columns: table.columns,
    units: table.columns.map((_, i) => table.units?.[i] ?? ''), rows: table.rows.slice(skip) };
}

export function combineBatches(name: string, batches: Batch[]): SampleTable {
  const keys = new Map<string, number>();
  const columns: string[] = [], units: string[] = [], timestamps: number[] = [];
  const labels = new Map<string, number>();
  for (const batch of batches) {
    for (const [index, key] of batch.keys.entries()) {
      if (keys.has(key)) continue;
      keys.set(key, keys.size);
      const label = batch.columns[index];
      const n = (labels.get(label) ?? 0) + 1;
      labels.set(label, n);
      columns.push(n === 1 ? label : label + ' #' + n);
      units.push(batch.units[index]);
    }
    timestamps.push(...batch.timestamps);
  }
  if (timestamps.length > segmentRows + 256 || timestamps.length * columns.length > maxCells * 2) {
    throw new RangeError('Recording exceeds segment limits');
  }
  const rows = batches.flatMap(batch => {
    const to = batch.keys.map(key => keys.get(key)!);
    return batch.rows.map(row => {
      const result = Array<number | null>(columns.length).fill(null);
      row.forEach((value, index) => { result[to[index]] = value; });
      return result;
    });
  });
  return { name, columns, units, timestamps, rows };
}

export function readSegment(name: string, data: string) {
  const lines = data.split('\n');
  if (!lines[0] || JSON.parse(lines[0]).format !== 'zeloc.capture.1') throw new Error('Unknown segment');
  const batches: Batch[] = [];
  let skipped = 0;
  for (const line of lines.slice(1)) {
    if (!line || line === '{"closed":true}') continue;
    try {
      batches.push(batchSchema.parse(JSON.parse(line)));
    } catch {
      skipped++;
    }
  }
  const table = combineBatches(name, batches);
  return { table, skipped };
}

export type JournalOptions = {
  newId: () => string; name: string; target: string; physical: boolean; minutes: number;
  write?: WriteJournal;
  progress: (value: CaptureProgress) => void;
  save: (meta: VolumeHeader, table: SampleTable) => void;
  fail: (error: string) => void;
};
type Segment = {
  header: VolumeHeader; size: number; offset: number; count: number; columns: Set<string>; batches: Batch[];
};

// 短记录照常进入普通归档。多卷数据只保留在采集目录，避免完成时把数天数据重新读回内存。
export class CaptureJournal {
  private current?: Segment;
  private part = 0;
  private chain: Promise<void> = Promise.resolve();
  private queued = 0;
  private failed = false;
  private stopped = false;
  private totalBytes = 0;
  private startTime = Date.now();
  private totalRows = 0;
  private readonly options: JournalOptions;

  constructor(options: JournalOptions) { this.options = options; }

  private enqueue(job: () => Promise<void>) {
    this.queued++;
    this.chain = this.chain.then(async () => {
      if (!this.failed) await job();
    }).catch(error => this.abort(String(error))).finally(() => this.queued--);
  }

  private backup(segment: Segment) {
    const table = combineBatches(segment.header.name, segment.batches);
    if (table.columns.length) this.options.save(segment.header, table);
  }

  private abort(reason: string) {
    if (this.failed) return;
    this.failed = true;
    try {
      if (this.current && (!this.stopped || this.part !== 1)) this.backup(this.current);
    } finally { this.options.fail(reason); }
  }

  private close(segment: Segment) {
    const { write } = this.options;
    if (!write) { this.backup(segment); return; }
    this.enqueue(async () => {
      await write({ action: 'seal', id: segment.header.id, offset: segment.offset });
    });
  }

  push(batch: Batch) {
    if (this.stopped || this.failed || !batch.rows.length) return;
    const text = JSON.stringify(batch);
    const bytes = new TextEncoder().encode(text).byteLength + 1;
    const time = batch.timestamps[0];
    let segment = this.current;
    const width = segment ? segment.columns.size + batch.keys.filter(key => !segment!.columns.has(key)).length : batch.keys.length;
    if (segment && (segment.size + bytes > segmentBytes || segment.count + batch.rows.length > segmentRows
      || time - segment.header.started >= this.options.minutes * 60000
      || (segment.count + batch.rows.length) * width > maxCells)) {
      this.close(segment);
      segment = undefined;
    }
    if (!segment) {
      const { name, target, physical } = this.options;
      segment = this.current = {
        header: { id: this.options.newId(), name, target, physical, started: time, part: ++this.part },
        size: 0, offset: 0, count: 0, columns: new Set(), batches: [],
      };
    }
    const volume = segment;
    batch.keys.forEach(key => volume.columns.add(key));
    volume.size += bytes;
    volume.count += batch.rows.length;
    volume.batches.push(batch);
    const { write, progress } = this.options;
    if (!write) return;
    // 慢盘发生积压时停止并提示用户，避免后台无限缓存。
    if (this.queued >= 16) { this.abort('Storage backlog'); return; }
    this.enqueue(async () => {
      const { header, offset } = volume;
      const result = await write({ action: 'append', id: header.id, header: offset ? undefined : header, offset, data: text });
      this.totalBytes += result.bytes - offset;
      this.totalRows += batch.rows.length;
      volume.offset = result.bytes;
      progress({ ...result, part: header.part, id: header.id, rows: this.totalRows, totalBytes: this.totalBytes, elapsedMs: Date.now() - this.startTime });
    });
  }

  get hasRows() { return !!this.current; }
  get success() { return !this.failed; }

  stop() {
    if (!this.stopped && !this.failed && this.current) {
      const segment = this.current;
      if (this.part === 1 && this.options.write) this.backup(segment);
      this.close(segment);
    }
    this.stopped = true;
    return this.chain;
  }
}
