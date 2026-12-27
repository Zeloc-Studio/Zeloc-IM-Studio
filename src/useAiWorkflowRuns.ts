import { useEffect, useState } from 'react';
import { isAiPreview } from './aiConnection';
import type { AiRunSnapshot } from './aiConnection';

export function useAiWorkflowRuns(runId: string | undefined) {
  const enabled = isAiPreview();
  const [snapshot, setSnapshot] = useState<AiRunSnapshot>({ runs: [] });
  const [unavailable, setUnavailable] = useState(false);
  const [stopFailed, setStopFailed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    // Each selection has its own cache tag. Abort the old request when the selection changes.
    let etag: string | null = null;
    const path = '/api/ai/runs' + (runId ? '?selected=' + encodeURIComponent(runId) : '');
    async function refresh() {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]);
        const response = await fetch(path, { signal, cache: 'no-store', headers: etag ? { 'If-None-Match': etag } : {} });
        if (response.status === 304) {
          if (!controller.signal.aborted) setUnavailable(false);
          return;
        }
        if (!response.ok) throw new Error('AI runs unavailable');
        const next: AiRunSnapshot = await response.json();
        if (!controller.signal.aborted) {
          etag = response.headers.get('ETag');
          setSnapshot(next);
          setUnavailable(false);
        }
      } catch {
        if (!controller.signal.aborted) setUnavailable(true);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 500);
      }
    }
    void refresh();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [enabled, runId]);

  async function stop(id: string) {
    setStopFailed(false);
    try {
      const response = await fetch('/api/ai/runs/' + encodeURIComponent(id) + '/stop', {
        method: 'POST', signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) setStopFailed(true);
    } catch {
      setStopFailed(true);
    }
  }

  return {
    enabled, unavailable, stopFailed, stop, runs: snapshot.runs,
    selected: snapshot.selected?.runId === runId ? snapshot.selected : undefined,
  };
}
