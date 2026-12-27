import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { finishBeforeExit } from './DesktopLifecycle';
import type { MeterControlChange, MeterControlState } from './physicalMeterControls';
import type { Device } from './model';
import type { InstrumentConnectionView } from './useInstrumentSessions';
import type { MeterControlView } from './DeviceView';
import { useLanguage } from './i18n';
import { measurementModeForFunction } from './simulatedControls';

export function usePhysicalMeterControls(device: Device | undefined, connection: InstrumentConnectionView | undefined,
  log?: (device: Device, operation: 'read' | 'write', elapsedMs: number, issue?: string) => void): MeterControlView | undefined {
  const { t } = useLanguage();
  const settings = connection?.meterSettings;
  const profile = settings?.profile;
  const deviceId = device?.id;
  const connectionId = connection?.connectionId;
  const connected = connection?.status === 'connected';
  const key = useMemo(() => deviceId && profile && connected ? JSON.stringify([deviceId, connectionId, profile]) : undefined,
    [deviceId, connectionId, connected, profile]);
  const functionReadback = connection?.reading?.function;
  const observedMode = measurementModeForFunction(functionReadback);
  const [result, setResult] = useState<{ key: string; state?: MeterControlState; pending: boolean; error?: string }>();
  const current = result?.key === key ? result : undefined;
  const inFlight = useRef(new Set<string>());
  const lastObserved = useRef<{ key: string; raw: typeof functionReadback } | undefined>(undefined);
  const currentKey = useRef(key);
  useLayoutEffect(() => {
    currentKey.current = key;
    lastObserved.current = undefined;
  }, [key]);

  async function synchronize(change?: MeterControlChange) {
    if (!device || !settings || !key || currentKey.current !== key || inFlight.current.has(key)) return;
    const started = performance.now();
    const operation = change ? 'write' : 'read';
    inFlight.current.add(key);
    setResult((previous) => ({ key, state: previous?.key === key ? previous.state : undefined, pending: true }));
    try {
      const expectedMode = result?.key === key ? result.state?.mode : undefined;
      const state = await finishBeforeExit(change ? settings.write(change, expectedMode) : settings.read());
      if (currentKey.current !== key) return;
      const actual = change && state[change.field];
      const matches = !change || (typeof actual === 'number' && typeof change.value === 'number'
        ? Math.abs(actual - change.value) <= Math.max(Math.abs(actual), Math.abs(change.value)) * 1e-9
        : actual === change.value);
      const issue = matches ? undefined : t('仪器回读值与请求不同。');
      log?.(device, operation, performance.now() - started, issue);
      setResult({ key, state, pending: false, error: issue });
    } catch (error) {
      log?.(device, operation, performance.now() - started, String(error));
      if (currentKey.current === key) setResult({ key, pending: false,
        error: String(error).replace(/^(?:Error: )?SESSION_LOST:\s*/, '') });
    } finally {
      inFlight.current.delete(key);
    }
  }

  useEffect(() => {
    if (!key || inFlight.current.has(key)) return;
    const previous = lastObserved.current;
    if (previous?.key === key && previous.raw === functionReadback) return;
    lastObserved.current = { key, raw: functionReadback };
    // The first sample or a mode change can arrive while a control transaction is running.
    // A matching readback already reflects that mode. Recheck a differing mode after the transaction.
    if (observedMode === undefined || current?.state?.mode !== observedMode) void synchronize();
  }, [key, functionReadback, observedMode, current]);

  const live = connection?.settings?.meter;
  useEffect(() => {
    if (!key || !live || inFlight.current.has(key) || currentKey.current !== key) return;
    setResult(previous => previous?.key === key && !previous.pending
      ? { ...previous, state: live } : previous);
  }, [live]);

  if (!key || !profile) return undefined;
  return { profile, state: current?.state, pending: current?.pending ?? true, error: current?.error,
    change: (change) => { void synchronize(change); }, refresh: () => { void synchronize(); } };
}
