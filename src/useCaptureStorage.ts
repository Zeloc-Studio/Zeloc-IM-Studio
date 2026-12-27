import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useStored } from './storage';
import { message } from './i18n';
import type { BenchEvent } from './model';
import { volumeOptions, type CaptureProgress, type Catalog, type WriteJournal } from './longCapture';

export type CaptureStorage = ReturnType<typeof useCaptureStorage>;
export function useCaptureStorage(directory: string, log: (source: BenchEvent['source'], level: BenchEvent['level'], entry: BenchEvent['message']) => void) {
  const desktop = isTauri();
  const [minutes, setMinutes] = useStored<number>('segmentMinutes', () => 60,
    n => volumeOptions.some(value => value === n) ? n : 60);
  const [progress, setProgress] = useState<CaptureProgress>();
  const [busy, setBusy] = useState(false);
  const [catalog, setCatalog] = useState<Catalog>();
  const [error, setError] = useState('');
  const live = useRef(directory);
  live.current = directory;
  const request = useRef(0);
  const refresh = useCallback(async (announce = false) => {
    if (!desktop || live.current !== directory) return;
    const ticket = ++request.current;
    try {
      const found = await invoke<Catalog>('capture_journal', { directory: directory || null, job: { action: 'list' } });
      if (ticket !== request.current) return;
      found.volumes.sort((a, b) => b.header.started - a.header.started);
      setCatalog(found);
      const count = found.volumes.filter(v => !v.closed).length;
      if (announce && count) log(message('采集记录'), 'warning', message('检测到 {count} 个未正常结束的分卷，可在记录页恢复。', { count }));
    } catch (cause) {
      if (ticket === request.current) setError(String(cause));
    }
  }, [desktop, directory, log]);
  useEffect(() => {
    setCatalog(undefined);
    setError('');
    void refresh(true);
    return () => { request.current++; };
  }, [refresh]);
  const write: WriteJournal | undefined = desktop
    ? job => invoke('capture_journal', { directory: directory || null, job }) : undefined;
  return { directory, desktop, minutes, setMinutes, progress, setProgress, busy, setBusy, refresh, catalog, write, error, setError };
}
