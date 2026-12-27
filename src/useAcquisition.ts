import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { engine } from './engine';
import { message, useLanguage } from './i18n';
import type { ChannelSettings } from './instrumentSettings';
import { CaptureJournal, asBatch } from './longCapture';
import { useCaptureStorage } from './useCaptureStorage';
import { finishBeforeExit } from './DesktopLifecycle';
import { makeId, timeLabel } from './model';
import type { BenchEvent, Device } from './model';
import type { PhysicalInstrumentReading, PhysicalWidgetSample, ScopeConfigurations, WidgetSample } from './widgetData';
import { analysisSources, analysisTable, hasPhysicalValues, simulatedGeneratorId } from './widgetData';
import type { MessageKey } from './i18n';
import { readScopeValues, subscribeScopeValues } from './scopeReadback';
import { fromPhysical } from './recordEnvironment';
import { tableRecord } from './records';
import type { LabRecord } from './records';

export const samplePeriod = 1000;
const historyLength = 61;
type ActiveRecording = {
  started: number; name: string; target: string; devices: Device[]; samples: WidgetSample[];
  previous?: WidgetSample; physical: boolean; journal: CaptureJournal; t: (key: MessageKey) => string;
};
function commitSamples(active: ActiveRecording) {
  const { name, devices, samples, t, previous, journal } = active;
  if (!samples.length) return;
  const table = analysisTable(name, devices, previous ? [previous, ...samples] : samples, t, true);
  active.previous = samples.at(-1);
  active.samples = [];
  journal.push(asBatch(table, previous ? 1 : 0));
}
const recordingSource = message('采集记录');

const noSamples: WidgetSample[] = [];
const captureSample = (time: number, settings: ChannelSettings, scopes: ScopeConfigurations, generatorId?: string): WidgetSample =>
  ({ reading: engine.read(time), settings, scopes, generatorId });

export function useAcquisition(simulation: boolean, settings: ChannelSettings, scopes: ScopeConfigurations,
  settingsRef: RefObject<ChannelSettings>, scopesRef: RefObject<ScopeConfigurations>,
  log: (source: BenchEvent['source'], level: BenchEvent['level'], entry: BenchEvent['message']) => void,
  saveRecord: (record: LabRecord) => void,
  readPhysical: () => Record<string, PhysicalInstrumentReading>, onReading: RefObject<(() => void) | null>, devices: Device[], directory = '') {
  const { t: translate } = useLanguage();
  const longCapture = useCaptureStorage(directory, log);
  const finishing = useRef<Promise<void> | null>(null);
  const generatorId = simulation ? simulatedGeneratorId(devices) : undefined;
  // 采集开关属于本次会话，不能作为档案导出。暂停只影响自动采样，不影响显式查询。
  const paused = useRef<ReadonlySet<string>>(new Set());
  const singles = useRef(new Set<string>());
  const [pausedMeters, setPausedMeters] = useState(paused.current);
  function meterSampling(id: string, enabled: boolean | 'single') {
    if (!simulation) return;
    if (enabled === 'single') { singles.current.add(id); return; }
    singles.current.delete(id);
    const next = new Set(paused.current);
    if (enabled) next.delete(id);
    else next.add(id);
    paused.current = next;
    setPausedMeters(next);
  }
  useLayoutEffect(() => {
    if (!simulation) {
      paused.current = new Set();
      singles.current.clear();
      setPausedMeters(paused.current);
    }
  }, [simulation]);
  const [clockTime, setClockTime] = useState(Date.now);
  const [history, setHistory] = useState<WidgetSample[]>(() => simulation
    ? Array.from({ length: historyLength }, (_, index) => captureSample(clockTime - (historyLength - 1 - index) * samplePeriod, settings, scopes, generatorId))
    : noSamples);
  const [activeRecording, setActiveRecording] = useState<Pick<ActiveRecording, 'started' | 'target' | 'devices'> | null>(null);
  const recording = useRef<ActiveRecording | null>(null);
  const physicalReader = useRef(readPhysical);
  useLayoutEffect(() => { physicalReader.current = readPhysical; }, [readPhysical]);

  const capturePhysical = (time: number): PhysicalWidgetSample => ({
    reading: { time }, settings: settingsRef.current, scopes: scopesRef.current,
    physical: { ...readScopeValues(), ...physicalReader.current?.() },
  });

  useEffect(() => {
    let previousPhysical: Record<string, PhysicalInstrumentReading> = {};
    setHistory((current) => Boolean(current.at(-1)?.physical) === !simulation ? current : noSamples);
    let previousTime = 0;
    function sampleNow() {
      // 同一毫秒内不同设备依次返回，给每个快照独立时间戳，避免保存表格时相互覆盖。
      const active = recording.current;
      const lastTime = active?.samples.at(-1)?.reading.time ?? active?.previous?.reading.time ?? 0;
      const now = Math.max(Date.now(), previousTime + 1, lastTime + 1);
      const sample = simulation ? captureSample(now, settingsRef.current, scopesRef.current, generatorId) : capturePhysical(now);
      if (!sample.physical && paused.current.size) {
        sample.pausedMeters = singles.current.size
          ? new Set([...paused.current].filter(id => !singles.current.has(id))) : paused.current;
        singles.current.clear();
      }
      if (sample.physical) {
        const ids = Object.keys(sample.physical);
        if (ids.length === Object.keys(previousPhysical).length &&
            ids.every((id) => sample.physical[id] === previousPhysical[id])) return;
        previousPhysical = sample.physical;
      }
      previousTime = now;
      // 实机保留最近一分钟。多台仪器同时采样时仍限制历史长度，防止常驻内存持续增长。
      setHistory((current) => {
        if (!sample.physical) return [...current.slice(1 - historyLength), sample];
        let first = Math.max(0, current.length - 1200);
        while (first < current.length && current[first].reading.time < now - 60_000) first++;
        return [...current.slice(first), sample];
      });
      if (active && active.physical === Boolean(sample.physical)) {
        const previous = active.samples.at(-1) ?? active.previous;
        const physical = sample.physical;
        if (physical && previous && !active.devices.some(({ id }) => physical[id] !== previous.physical?.[id])) return;
        active.samples.push(sample);
        if (active.samples.length >= 128) commitSamples(active);
      }
    }
    onReading.current = simulation ? null : sampleNow;
    const unsubscribe = simulation ? undefined : subscribeScopeValues(sampleNow);
    // 秒钟也检查断开和移除事件，未变化的读数不重复计入趋势和记录。
    const timer = window.setInterval(() => {
      setClockTime(Date.now());
      sampleNow();
      if (recording.current) commitSamples(recording.current);
    }, samplePeriod);
    return () => {
      unsubscribe?.();
      onReading.current = null;
      window.clearInterval(timer);
    };
  }, [simulation, settingsRef, scopesRef, onReading, generatorId]);

  const samples = useMemo<WidgetSample[]>(() => {
    const latest = history.at(-1);
    if (!latest || Boolean(latest.physical) === simulation) return noSamples;
    // Panel edits update the live value immediately. Earlier samples keep their original settings.
    return latest.settings === settings && latest.scopes === scopes && latest.generatorId === generatorId ? history
      : [...history.slice(0, -1), { ...latest, settings, scopes, generatorId }];
  }, [simulation, history, settings, scopes, generatorId]);

  function toggleRecording(name: string, target: string, devices: Device[], t: (key: MessageKey) => string) {
    if (recording.current) stopRecording(t);
    else startRecording(name, target, devices);
  }

  function startRecording(name: string, target: string, devices: Device[]) {
    if (recording.current || finishing.current || !analysisSources(devices).length) return false;
    const started = Date.now();
    const seed = simulation ? captureSample(started, settingsRef.current, scopesRef.current, generatorId) : capturePhysical(started);
    if (!seed.physical) seed.pausedMeters = paused.current;
    if (seed.physical && !devices.some(({ id }) => hasPhysicalValues(seed, id))) return false;
    const label = name + ' · ' + timeLabel(started);
    let failed = false;
    const journal = new CaptureJournal({
      name: label, target, physical: !!seed.physical, minutes: longCapture.minutes,
      newId: makeId, write: longCapture.write, progress: longCapture.setProgress,
      save: (meta, table) => {
        const record = tableRecord('workbench', table, meta.started, target, fromPhysical(meta.physical));
        saveRecord({ ...record, id: 'capture:' + meta.id });
        log(recordingSource, 'ok', message('采集已保存，{count} 行', { count: table.rows.length }));
      },
      fail: error => {
        if (failed) return;
        failed = true;
        log(recordingSource, 'error', message('分卷写入失败，已停止记录。请在记录页检查已保存的数据。'));
        longCapture.setError(error);
        if (recording.current?.journal === journal) {
          recording.current = null;
          setActiveRecording(null);
          longCapture.setBusy(false);
          void longCapture.refresh();
        }
      },
    });
    longCapture.setBusy(true);
    longCapture.setError('');
    longCapture.setProgress(undefined);
    // 实机启动时的快照仅用于判断之后哪些通道确实更新，不能给旧缓存重新打时间戳。
    recording.current = { started, name: label, target, devices, samples: seed.physical ? [] : [seed],
      previous: seed.physical ? seed : undefined, physical: !!seed.physical, journal, t: translate };
    setActiveRecording({ started, target, devices });
    log(recordingSource, 'info', message(simulation ? '已开始记录模拟读数' : '已开始记录实机读数'));
    if (longCapture.desktop) commitSamples(recording.current);
    return true;
  }

  function stopRecording(_t: (key: MessageKey) => string) {
    const record = recording.current;
    if (!record) return finishing.current ?? Promise.resolve();
    recording.current = null;
    setActiveRecording(null);
    commitSamples(record);
    if (record.physical && !record.journal.hasRows) log(recordingSource, 'warning', message('未收到新读数，本次没有生成记录。'));
    const complete = record.journal.stop();
    if (!longCapture.desktop) {
      longCapture.setBusy(false);
      return complete;
    }
    // 关闭桌面程序时也等待收尾，防止最后一组样本还在 IPC 队列中。
    finishing.current = finishBeforeExit(complete.then(() => {
      longCapture.setBusy(false);
      finishing.current = null;
      void longCapture.refresh();
      if (record.journal.success) log(recordingSource, 'ok', message('分卷已保存，可在记录页查看。'));
    }));
    return finishing.current;
  }

  return { pausedMeters, meterSampling, clockTime, samples, activeRecording, longCapture, toggleRecording, startRecording, stopRecording };
}
