import type { AppReply, AppRead } from './aiWorkspaceProtocol';
import { appError } from './aiWorkspaceProtocol';
import type { LabRecord } from './records';
import { recordCount, recordEnvironment } from './records';
import type { WorkflowRun } from './workflowRunner';
import { estimateCutoffHz } from './workflowData';
import { makeId } from './model';
import { recordDatasets, workflowDatasets } from './recordDatasets';
import type { RecordDataset } from './recordDatasets';
import type { RecordTable } from './records';
import type { MessageKey } from './i18n';

export function createAppRevisions() {
  const versions = new Map<string, { snapshot: string; revision: string }>();
  const session = makeId();
  let sequence = 0;
  return (key: string, value: unknown) => {
    const snapshot = JSON.stringify(value ?? null);
    const previous = versions.get(key);
    if (previous?.snapshot === snapshot) return previous.revision;
    const revision = session + ':' + ++sequence;
    versions.set(key, { snapshot, revision });
    return revision;
  };
}

export function staleRevision(expected: string, currentRevision: string): AppReply | undefined {
  return expected === currentRevision ? undefined : {
    ...appError('stale', 'This state changed. Read the target again and incorporate the latest values before retrying.'),
    currentRevision,
  };
}

export function appData(data: Record<string, unknown>): AppReply {
  return { ok: true, data };
}

export function workflowRunSummary(run: WorkflowRun) {
  return {
    started: run.started, finished: run.finished, status: run.status, activeNode: run.active, paused: !!run.paused,
    pointCount: run.points.length, completed: run.completed, failedChecks: run.failedChecks, saved: run.saved,
  };
}

export function appRunData(run: WorkflowRun, input: AppRead, t: (key: MessageKey) => string): AppReply {
  const { offset, limit, datasetId } = input;
  const datasets = workflowDatasets(run, t);
  if (datasetId) return appDataset(datasets, datasetId, input);
  return appData({
    ...workflowRunSummary(run), points: run.points.slice(offset, offset + limit), offset,
    cutoffHz: estimateCutoffHz(run), bandwidthHz: estimateCutoffHz(run,true),
    physical: !!run.physical, cleanupFailed: !!run.cleanupFailed, outputStates: run.outputStates, diagnostics: run.diagnostics,
    nodeCount: Object.keys(run.nodeDetails ?? {}).length,
    nodes: Object.entries(run.nodeDetails ?? {}).slice(offset, offset + limit).map(([id, detail]) => ({
      id, label: detail.title ?? t(detail.label), input: detail.input, output: detail.output, failure: detail.failure,
    })),
    log: run.log.slice(-Math.min(limit, 30)),
    datasets: datasets.slice(offset, offset + limit).map(({ id, name }) => ({ id, name })),
    datasetCount: datasets.length,
  });
}

function appTable(table: RecordTable, { offset, limit }: AppRead) {
  const end = offset + limit;
  return { columns: table.columns, units: table.units, rows: table.rows.slice(offset, end), rowCount: table.rows.length,
    xColumn: table.xColumn, timestamps: table.timestamps?.slice(offset, end), offsetsSeconds: table.offsetsSeconds?.slice(offset, end) };
}

function appDataset(datasets: RecordDataset[], id: string, input: AppRead): AppReply {
  const dataset = datasets.find((item) => item.id === id);
  return dataset ? appData({ datasetId: id, name: dataset.name, offset: input.offset, ...appTable(dataset.read(), input) })
    : appError('not_found', 'Unknown dataset ID.');
}

export function appRecordSummary(record: LabRecord) {
  const { id, name, source, kind, started, target } = record;
  return { id, name, source, kind, started, target, environment: recordEnvironment(record), count: recordCount(record) };
}

export function appRecordData(record: LabRecord, input: AppRead, t: (key: MessageKey) => string): AppReply {
  const { offset, limit, datasetId } = input;
  const replayId = (id: string) => record.kind === 'table' ? record.id : JSON.stringify([record.id, id]);
  if (datasetId) {
    const dataset = appDataset(recordDatasets(record, t), datasetId, input);
    return dataset.ok ? appData({ ...dataset.data, environment: recordEnvironment(record), replayId: replayId(datasetId) }) : dataset;
  }
  const info = { ...appRecordSummary(record), offset };
  if (record.kind === 'commands') return appData({ ...info, entries: record.entries.slice(offset, offset + limit) });
  if (record.kind === 'table') return appData({ ...info, replayId: record.id, ...appTable(record.table, input) });
  const run = appRunData(record.run, input, t);
  return run.ok ? appData({ ...info, run: run.data }) : run;
}
