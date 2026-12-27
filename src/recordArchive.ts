import { isTauri } from '@tauri-apps/api/core';
import { useLayoutEffect, useRef, useState } from 'react';
import { decodeRecords, legacyRecord, restoreRecordEntries, runRecord } from './records';
import type { LabRecord } from './records';
import type { Recording } from './model';
import type { WorkflowRun } from './workflowRunner';
import { readStored, useStored } from './storage';

const desktop = isTauri();

export function mergeRecordArchives(current: LabRecord[], incoming: LabRecord[], limit: number) {
  const records = new Map(current.map((record) => [record.id, record]));
  for (const record of incoming) if (!records.has(record.id)) records.set(record.id, record);
  return [...records.values()].sort((a, b) => b.started - a.started).slice(0, limit);
}

function previousRecords() {
  const archive = restoreRecordEntries(readStored('recordArchive', () => []));
  const storedReadings = readStored<Recording[]>('recordings', () => []);
  const readings = Array.isArray(storedReadings) ? storedReadings
    .filter((item) => Array.isArray(item?.readings) && item.readings.every((reading) => reading && typeof reading === 'object'))
    .map(legacyRecord) : [];
  const hidden = readStored<Record<string, number>>('hiddenWorkflowRecords', () => ({}));
  const priorWorkflows = readStored<{ id: string; name?: string }[]>('workflows', () => []);
  const names = new Map(Array.isArray(priorWorkflows) ? priorWorkflows
    .filter((flow) => flow && typeof flow.id === 'string' && typeof flow.name === 'string')
    .map(({ id, name }) => [id, name]) : []);
  const runs = Object.entries(readStored<Record<string, WorkflowRun>>('workflowResults', () => ({})) ?? {})
    .flatMap(([id, run]) => !run || hidden?.[id] === run.started ? [] : [runRecord(id, names.get(id) || 'Workflow', run)]);
  return mergeRecordArchives(archive, restoreRecordEntries([...readings, ...runs]), Infinity);
}

export function useRecordArchive(limit: number) {
  const [saved, setSaved] = useState(true);
  const [browserArchive, setBrowserArchive] = useStored<LabRecord[]>('recordArchiveV2',
    () => desktop ? [] : mergeRecordArchives(previousRecords(), [], limit), restoreRecordEntries, setSaved, !desktop);
  const [desktopArchive, setDesktopArchive] = useState<LabRecord[]>([]);
  const fallbackUsed = useRef(false);
  const setArchive = desktop ? setDesktopArchive : setBrowserArchive;
  const archive = desktop ? desktopArchive : browserArchive;

  function restore(contents: string | null) {
    const records = contents !== null ? decodeRecords(contents) : fallbackUsed.current ? [] : previousRecords();
    fallbackUsed.current = true;
    setArchive((current) => mergeRecordArchives(current, records, limit));
  }

  useLayoutEffect(() => {
    setArchive((current) => current.length <= limit ? current : mergeRecordArchives(current, [], limit));
  }, [limit, setArchive]);
  return { archive, setArchive, restore, saved };
}
