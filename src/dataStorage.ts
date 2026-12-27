import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useStored } from './storage';
import { dataStorageLimits } from './DataStorageSettings';
import type { DataStoragePreferences, DataStorageLocation } from './DataStorageSettings';

export const defaultDataStorage: DataStoragePreferences = { logLimit: dataStorageLimits.log.default, recordLimit: dataStorageLimits.record.default, logDirectory: '', recordDirectory: '' };
type ArchiveKind = 'logs' | 'records';
type Location = { directory: string; fallback: boolean; reason?: string };
type ReadResult = Location & { contents: string | null };
type Restore = (kind: ArchiveKind, contents: string | null) => void;
type Contents = (kind: ArchiveKind) => string;
const kinds: ArchiveKind[] = ['logs', 'records'];
const desktop = isTauri();

function normalizeSettings(value: DataStoragePreferences) {
  const inRange = (number: number, min: number, max: number, fallback: number) =>
    Number.isSafeInteger(number) ? Math.min(max, Math.max(min, number)) : fallback;
  return {
    logLimit: inRange(value?.logLimit, dataStorageLimits.log.min, dataStorageLimits.log.max, defaultDataStorage.logLimit),
    recordLimit: inRange(value?.recordLimit, dataStorageLimits.record.min, dataStorageLimits.record.max, defaultDataStorage.recordLimit),
    logDirectory: typeof value?.logDirectory === 'string' ? value.logDirectory.trim() : '',
    recordDirectory: typeof value?.recordDirectory === 'string' ? value.recordDirectory.trim() : '',
  };
}

function directory(kind: ArchiveKind, preferences: DataStoragePreferences) {
  return (kind === 'logs' ? preferences.logDirectory : preferences.recordDirectory) || null;
}

function location(result: Location): DataStorageLocation {
  return { path: result.directory, fallback: result.fallback };
}

export function useDataStorage(restore: Restore, getContents: Contents) {
  const [preferences, setPreferences] = useStored('dataStorage', () => defaultDataStorage, normalizeSettings);
  const [locations, setLocations] = useState<Partial<Record<ArchiveKind, DataStorageLocation>>>({});
  const [errors, setErrors] = useState<Partial<Record<ArchiveKind, string>>>({});
  const [ready, setReady] = useState(!desktop);
  const methods = useRef({ restore, getContents });
  useLayoutEffect(() => { methods.current = { restore, getContents }; }, [restore, getContents]);
  const current = useRef(preferences);
  const loaded = useRef(new Set<ArchiveKind>());
  const revisions = useRef(new Map<ArchiveKind, string>());
  const pending = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef<number | undefined>(undefined);
  const loading = useRef(false);
  const savingPreferences = useRef(false);

  const flush = useCallback(async () => {
    if (!desktop) return true;
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const task = pending.current.catch(() => {}).then(async () => {
      if (loading.current) return false;
      let saved = true;
      for (const kind of kinds) {
        if (!loaded.current.has(kind)) { saved = false; continue; }
        try {
          const contents = methods.current.getContents(kind);
          if (revisions.current.get(kind) === contents) continue;
          const result = await invoke<Location>('write_data_archive', { kind, directory: directory(kind, current.current), contents });
          revisions.current.set(kind, contents);
          setLocations((value) => ({ ...value, [kind]: location(result) }));
          setErrors((value) => value[kind] ? { ...value, [kind]: undefined } : value);
        } catch (error) {
          saved = false;
          setErrors((value) => ({ ...value, [kind]: String(error) }));
        }
      }
      return saved;
    });
    pending.current = task;
    return task;
  }, []);

  const schedule = useCallback(() => {
    if (desktop && timer.current === undefined) timer.current = window.setTimeout(() => void flush(), 750);
  }, [flush]);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    loading.current = true;
    void Promise.all(kinds.map(async (kind) => {
      try {
        const result = await invoke<ReadResult>('read_data_archive', { kind, directory: directory(kind, current.current) });
        if (!active) return;
        methods.current.restore(kind, result.contents);
        loaded.current.add(kind);
        setLocations((value) => ({ ...value, [kind]: location(result) }));
      } catch (error) {
        if (active) setErrors((value) => ({ ...value, [kind]: String(error) }));
      }
    })).then(() => {
      if (!active) return;
      loading.current = false;
      setReady(true);
      schedule();
    });
    return () => { active = false; };
  }, [schedule]);

  async function save(next: DataStoragePreferences) {
    const normalized = normalizeSettings(next);
    function applyPreferences() {
      current.current = normalized;
      setPreferences(normalized);
    }
    if (desktop) {
      if (loading.current) throw new Error('Data archives are still loading.');
      if (savingPreferences.current) throw new Error('Archive settings are already being saved.');
      savingPreferences.current = true;
      // 先排队写旧目录，再排队读取新目录。切换期间触发的归档写入等目录确认后再执行。
      const task = flush().then(async () => {
        const checked = await Promise.all(kinds.map(async (kind) => {
          if (loaded.current.has(kind) && directory(kind, normalized) === directory(kind, current.current)) return;
          return { kind, result: await invoke<ReadResult>('read_data_archive', { kind, directory: directory(kind, normalized) }) };
        }));
        for (const item of checked) {
          if (!item) continue;
          const { kind, result } = item;
          methods.current.restore(kind, result.contents);
          loaded.current.add(kind);
          revisions.current.delete(kind);
          setLocations((value) => ({ ...value, [kind]: location(result) }));
          setErrors((value) => ({ ...value, [kind]: undefined }));
        }
        applyPreferences();
      });
      pending.current = task;
      try {
        await task;
      } finally {
        savingPreferences.current = false;
        schedule();
      }
    } else {
      applyPreferences();
    }
  }

  return { desktop, preferences, ready, logLocation: locations.logs, recordLocation: locations.records,
    logError: errors.logs, recordError: errors.records, error: errors.records ?? errors.logs, save, flush, schedule };
}
