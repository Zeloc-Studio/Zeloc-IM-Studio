import { fromPhysical, mergedEnvironment, environments, type RecordEnvironment } from './recordEnvironment';
import { z } from 'zod';
import { csvField, readingTable } from './analysis';
import type { SampleTable } from './analysis';
import { makeId } from './model';
import type { Recording } from './model';
import { workflowCsv } from './workflowData';
import type { WorkflowRun } from './workflowRunner';

export const recordSources = ['workbench', 'device', 'workflow', 'imported'] as const;
export type RecordSource = typeof recordSources[number];
const epoch = z.number().min(-8.64e15).max(8.64e15);
const text = z.string();
const series = z.array(z.number());
const uiMessage = z.object({ key: text, values: z.record(text, z.union([text, z.number()])).optional() });
const runWaveform = { device: text, frequency: z.number().nonnegative(), input: text, output: text, reference: series, response: series };
const tableSchema = z.object({ environment: z.enum(environments).optional(), name: text, columns: z.array(text), units: z.array(text).optional(),
  rows: z.array(z.array(z.number().nullable())), timestamps: z.array(epoch).optional(),
  offsetsSeconds: series.optional(),
  xColumn: z.number().int().nonnegative().optional(),
  waveformScale: z.number().positive().optional(), capturedAt: epoch.optional(),
  markers: z.array(z.object({ at: z.number().min(0).max(1), label: text.max(48) })).max(12).optional(),
}).refine(({ columns, rows, timestamps, offsetsSeconds, xColumn }) => columns.length > 0
  && (xColumn === undefined || (columns.length > 1 && xColumn < columns.length))
  && rows.every((row) => row.length === columns.length)
  && (!timestamps || timestamps.length === rows.length) && (!offsetsSeconds || offsetsSeconds.length === rows.length));
const workflowRunSchema = z.object({ started: epoch, finished: epoch.optional(), status: z.enum(['completed', 'failed', 'stopped']),
  physical: z.boolean().optional(), instruments: z.array(text).optional(), cleanupFailed: z.boolean().optional(),
  outputStates: z.array(z.object({ device: text, model: text, channel: text, attempted: z.boolean(),
    state: z.enum(['on', 'off', 'unknown']), confirmed: z.enum(['on', 'off']).optional(), confirmedAt: epoch.optional() })).optional(),
  diagnostics: z.array(z.object({ stage: z.enum(['prepare', 'execute', 'cleanup']), node: text.optional(),
    detail: text, hint: uiMessage })).optional(),
  active: text.optional(), completed: z.array(text), failedChecks: z.array(text), saved: z.boolean(),
  points: z.array(z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('voltage'), node: text, device: text, seconds: z.number(), voltage: z.number() }),
    z.object({ kind: z.literal('iv'), node: text, device: text, voltage: z.number(), current: z.number() }),
    z.object({ kind: z.literal('reading'), node: text, device: text, seconds: z.number(), indexed: z.boolean().optional(), value: z.number(), unit: text }),
    z.object({ kind: z.literal('bode'), node: text, device: text, frequency: z.number().positive(), gain: z.number(), phase: z.number(),
      captureId: text.optional() }),
  ])),
  log: z.array(z.object({ node: text, at: epoch, text: z.union([text, uiMessage]), detail: text.optional() })),
  nodeDetails: z.record(text, z.object({ title: text.optional(), label: text,
    parameters: z.record(text, z.union([text, z.number(), z.boolean(), z.null()])), input: text.optional(), output: text.optional(),
    reply: text.optional(), failure: uiMessage.optional() })).optional(),
  waveforms: z.record(text, z.object(runWaveform)).optional(),
  captures: z.record(text, z.object({ ...runWaveform, node: text, at: epoch, intervalSeconds: z.number().positive(), independent: z.boolean().optional() })).optional(),
  published: z.record(text, z.object({ name: text, source: text, unit: text, xUnit: text, logic: z.boolean().optional(),
    x: z.array(z.number()).max(8192), y: z.array(z.number()).max(8192) }).refine(v => v.x.length === v.y.length)).optional(),
  spectra: z.record(text, z.object({ unit: text.optional(), captureId: text, channel: text, bins: z.array(z.object({ x: z.number(), value: z.number() })) })).optional(),
  timings: z.record(text, z.object({ count: z.number().int().nonnegative(), lastMs: z.number().nonnegative(), totalMs: z.number().nonnegative() })).optional(),
});
const recordMetadata = { id: text.min(1), name: text.min(1), source: z.enum(recordSources), started: epoch, target: text.optional() };
const tableRecordSchema = z.object({ ...recordMetadata, kind: z.literal('table'), table: tableSchema });
const runRecordSchema = z.object({ ...recordMetadata, kind: z.literal('run'), source: z.literal('workflow'), run: workflowRunSchema });
const commandsRecordSchema = z.object({ ...recordMetadata, kind: z.literal('commands'), source: z.literal('device'),
  entries: z.array(z.object({ id: text, device: text, time: epoch, command: text,
    reply: z.object({ response: text, supported: z.boolean(), error: z.boolean().optional(), physical: z.boolean().optional() }) })).min(1) });
const recordSchema = z.discriminatedUnion('kind', [tableRecordSchema, runRecordSchema, commandsRecordSchema]);
const recordBundle = z.object({ format: z.literal('labdeck.records'), version: z.literal(1),
  records: z.array(recordSchema) });

export type WaveformMarker = { at: number; label: string };
export type RecordTable = SampleTable & { waveformScale?: number; markers?: WaveformMarker[]; capturedAt?: number; xColumn?: number };
type Metadata = z.infer<z.ZodObject<typeof recordMetadata>>;
export type LabRecord = (Metadata & { kind: 'table'; table: RecordTable })
  | (Metadata & { kind: 'run'; source: 'workflow'; run: WorkflowRun }) | z.infer<typeof commandsRecordSchema>;

export function tableRecord(source: RecordSource, table: RecordTable, started = Date.now(), target?: string, environment?: RecordEnvironment): LabRecord {
  const data = { ...table, environment: table.environment ?? environment ?? 'unknown',
    ...(table.offsetsSeconds ? { timestamps: undefined } : {}) };
  return { id: makeId(), source, kind: 'table', name: table.name, table: data, started: table.capturedAt ?? started, target };
}

// 模拟图以窗口中心为零点。实机调用方传回读时间，缺失时沿用从首样本计时的约定。
export function waveformTable(name: string, channels: { name: string; samples: Float64Array }[], scale: number, originSeconds = -5 * scale / 1000): RecordTable {
  const count = channels[0]?.samples.length ?? 0;
  const interval = 10 * scale / 1000 / Math.max(1, count - 1);
  return { name, columns: channels.map((channel) => channel.name), units: channels.map(() => 'V'), waveformScale: scale,
    rows: Array.from({ length: count }, (_, index) => channels.map(({ samples }) => samples[index] ?? null)),
    offsetsSeconds: Array.from({ length: count }, (_, index) => originSeconds + index * interval) };
}

export function runRecord(id: string, name: string, run: WorkflowRun): LabRecord {
  return { id: 'run:' + id + ':' + run.started, source: 'workflow', kind: 'run', name, started: run.started, target: id, run };
}

export function legacyRecord(record: Recording): LabRecord {
  return { id: record.id, source: 'workbench', kind: 'table', name: record.name, started: record.started,
    table: readingTable(record.name, record.readings, record.id) };
}

export function encodeRecords(records: LabRecord[]) {
  return JSON.stringify({ format: 'labdeck.records', version: 1, records });
}

export function decodeRecords(contents: string): LabRecord[] {
  // The log message keys are kept verbatim for playback in the selected UI language.
  return recordBundle.parse(JSON.parse(contents)).records as LabRecord[];
}

export function restoreRecordEntries(stored: unknown): LabRecord[] {
  if (!Array.isArray(stored)) return [];
  // 本机旧归档按条恢复，避免一个损坏的条目阻止其他记录打开。
  return stored.flatMap((entry) => {
    const result = recordSchema.safeParse(entry);
    return result.success ? [result.data as LabRecord] : [];
  });
}

export function workflowRecordFrames(run: WorkflowRun) {
  const captures = Object.entries(run.captures ?? {});
  // 现代记录保留每次采集的实际间隔，旧版 waveforms 仅保留各节点的最后一帧。
  if (captures.length) return captures.map(([id, frame]) => ({
    id, node: frame.node, frame, interval: frame.intervalSeconds, capture: true,
  }));
  return Object.entries(run.waveforms ?? {}).flatMap(([id, frame]) => {
    const samples = frame.reference.length || frame.response.length;
    return samples && frame.frequency > 0 ? [{ id, node: id, frame, interval: 2 / (frame.frequency * samples), capture: false }] : [];
  });
}

export function recordEnvironment(record: LabRecord): RecordEnvironment {
  if (record.kind === 'commands') return mergedEnvironment(record.entries.map(entry => fromPhysical(entry.reply.physical)));
  return record.kind === 'run' ? fromPhysical(record.run.physical) : record.table.environment ?? 'unknown';
}

export function recordTable(record: LabRecord, environment?: RecordEnvironment): SampleTable | undefined {
  if (record.kind !== 'table' || environment && recordEnvironment(record) !== environment) return;
  const { table } = record;
  return { ...table, id: record.id, name: record.name, timestamps: table.timestamps ?? table.offsetsSeconds?.map((time) => time * 1000) };
}

export function recordCount(record: LabRecord) {
  if (record.kind === 'commands') return record.entries.length;
  return record.kind === 'table' ? record.table.rows.length
    : record.run.points.length || workflowRecordFrames(record.run).reduce((count, { frame }) =>
      count + Math.max(frame.reference.length, frame.response.length), 0);
}

// 工作流 CSV 已对所有字段做过双引号转义，沿用原字段和换行，避免破坏带换行的通道名称。
function workflowCsvWithOrigin(csv: string, environment: RecordEnvironment) {
  if (csv.split('\n', 1)[0].endsWith(',"environment"')) return csv;
  const rows: string[] = [];
  let quoted = false, start = 0;
  for (let i = 0; i <= csv.length; i++) {
    if (csv[i] === '"') quoted = !quoted;
    if (i === csv.length || (!quoted && csv[i] === '\n')) {
      rows.push(csv.slice(start, i) + ',' + csvField(start === 0 ? 'environment' : environment));
      start = i + 1;
    }
  }
  return rows.join('\n');
}

export function recordCsv(record: LabRecord, includeLegacyOrigin = false) {
  if (record.kind === 'commands') {
    return [['timestamp', 'command', 'response', 'supported', 'error', 'environment'],
      ...record.entries.map(({ time, command, reply }) => [new Date(time).toISOString(), command, reply.response, String(reply.supported), String(reply.error ?? false), fromPhysical(reply.physical)])]
      .map((row) => row.map(csvField).join(',')).join('\n');
  }
  if (record.kind === 'run' && record.run.points.length)
    return workflowCsvWithOrigin(workflowCsv(record.run), recordEnvironment(record));
  if (record.kind === 'run') {
    const origin = recordEnvironment(record);
    const include = origin !== 'unknown' || includeLegacyOrigin;
    const frames = workflowRecordFrames(record.run);
    const captured = frames.some(({ capture }) => capture);
    return [['node', 'device', 'time_s', 'reference_V', 'response_V', ...(captured ? ['capture'] : []), ...(include ? ['environment'] : [])],
      ...frames.flatMap(({ id, node, frame, interval }) => Array.from({
        length: Math.max(frame.reference.length, frame.response.length),
      }, (_, index) => [node, frame.device, index * interval, frame.reference[index] ?? '', frame.response[index] ?? '',
        ...(captured ? [id] : []), ...(include ? [origin] : [])]))]
      .map((row) => row.map(csvField).join(',')).join('\n');
  }
  return tableCsv(record.table, recordEnvironment(record));
}

export function tableCsv(table: SampleTable, environment = table.environment ?? 'unknown') {
  const axis = table.offsetsSeconds ? ['sample', 'time_s'] : table.timestamps ? ['timestamp'] : [];
  const columns = table.columns.map((name, index) => {
    const unit = table.units?.[index];
    return unit && !name.endsWith('(' + unit + ')') ? name + ' (' + unit + ')' : name;
  });
  const rows = table.rows.map((row, index) => {
    const time = table.offsetsSeconds ? [index + 1, table.offsetsSeconds[index]]
      : table.timestamps ? [new Date(table.timestamps[index]).toISOString()] : [];
    return [...time, ...row.map((value) => value ?? ''), environment];
  });
  return [[...axis, ...columns, 'environment'], ...rows].map((row) => row.map(csvField).join(',')).join('\n');
}
