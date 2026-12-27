import { useEffect, useMemo, useRef, useState } from 'react';
import { useExitCapture } from './DesktopLifecycle';
import { Cable } from 'lucide-react';
import { AnalysisPanel } from './AnalysisPanel';
import { useLanguage } from './i18n';
import type { SampleTable } from './analysis';
import type { Device } from './model';
import type { PhysicalDeviceStatus, WidgetSample } from './widgetData';
import { consumeScan, createScan, scanConnection, scanIssue, type ScanFault, type ScanRound, type ScanState } from './scanReadings';

const messages = {
  mode: '请在对应万用表面板切到四线电阻。',
  missing: '未收到有效的四线电阻读数，请检查档位、量程和采集状态。',
  changed: '选择的仪器连接已变更，请重新开始扫描。',
  reference: '参考均值必须大于零。',
  duplicate: '请勿重复选择同一仪器地址。',
} as const;
const label = (device: Device) => [device.vendor, device.model, device.iviLogicalName || device.address].filter(Boolean).join(' · ');

type Props = {
  meters: Device[]; initialId?: string; choose: (id: string) => void; simulation: boolean;
  samples: WidgetSample[]; status?: PhysicalDeviceStatus; saveToRecords?: (table: SampleTable, id?: string) => void;
};

export function MeterScanner({ meters, initialId, choose, simulation, samples, status, saveToRecords }: Props) {
  const { t } = useLanguage();
  const [ids, setIds] = useState<string[]>(initialId ? [initialId] : []);
  const [reference, setReference] = useState('');
  const [known, setKnown] = useState(1000);
  const [delay, setDelay] = useState(250);
  const [count, setCount] = useState(5);
  const [progress, setProgress] = useState<{ id: string; taken: number; stalled: boolean }>();
  const [failure, setFailure] = useState<ScanFault>();
  const [rounds, setRounds] = useState<ScanRound[]>([]);
  const [definition, setDefinition] = useState<{ table: SampleTable; target?: string }>();
  const active = useRef<{ state: ScanState; connection: string } | null>(null);
  const latest = samples.at(-1);
  const scanning = !!progress;
  const selected = meters.filter(d => ids.includes(d.id));
  const sources = meters.filter(d => d.id === reference || ids.includes(d.id));
  const connection = scanConnection(sources, status);
  const unavailable = sources.length !== new Set([...ids, ...(reference ? [reference] : [])]).size;
  const issue = unavailable ? 'changed' : scanIssue(sources, status, latest, simulation);
  const table = useMemo<SampleTable | undefined>(() => definition && ({
    ...definition.table, rows: rounds.map(row => row.values), timestamps: rounds.map(row => row.time),
  }), [definition, rounds]);
  const saved = useRef<SampleTable | undefined>(undefined);
  function saveSample(data: SampleTable) {
    saveToRecords?.(data, definition?.target);
    if (data === table) saved.current = data;
  }
  useExitCapture(() => {
    active.current = null;
    setProgress(undefined);
    if (saveToRecords && table?.rows.length && table !== saved.current) saveSample(table);
  });

  function stop(fault?: ScanFault) {
    active.current = null;
    setProgress(undefined);
    setFailure(fault);
  }
  useEffect(() => {
    const current = active.current;
    if (!current) return;
    if (current.connection !== connection || issue) { stop(issue ?? 'changed'); return; }
    const { state } = current;
    const next = consumeScan(state, samples);
    if (next.length) setRounds(rows => [...rows, ...next].slice(-1000));
    if (state.fault) { stop(state.fault); return; }
    const id = state.steps[state.step];
    const stalled = Date.now() > Math.max(state.after, state.lastUpdate) + 10000;
    setProgress(prev => prev?.id === id && prev.taken === state.taken && prev.stalled === stalled ? prev
      : { id, taken: state.taken, stalled });
  }, [samples, connection, issue, scanning]);

  useEffect(() => {
    if (!scanning) return;
    const timer = window.setInterval(() => {
      const state = active.current?.state;
      if (state && Date.now() > Math.max(state.after, state.lastUpdate) + 10000)
        setProgress(prev => prev && !prev.stalled ? { ...prev, stalled: true } : prev);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [scanning]);

  function start() {
    if (issue || !latest || !selected.length || !Number.isInteger(count) || count < 1 || count > 100 ||
      !Number.isInteger(delay) || delay < 50 || delay > 10000 || (reference && (!Number.isFinite(known) || known <= 0))) return;
    const names = selected.map(label);
    const columns = selected.map((d, index) => names[index] + (names.indexOf(names[index]) === index ? '' : ' · ' + d.id));
    const ref = sources.find(d => d.id === reference);
    if (ref) columns.push(t('参考实测均值') + ' · ' + label(ref));
    const state = createScan({ simulation, meters: selected.map(d => d.id), reference, known, count, delay }, latest, Date.now());
    active.current = { state, connection };
    setFailure(undefined);
    setRounds([]);
    setDefinition({ target: sources.length === 1 ? selected[0].id : undefined, table: {
      name: t('四线扫描') + ' · ' + selected.map(d => d.model).join(' / ') + (ref ? ' · ' + t('参考值') + ' ' + known + ' Ω' : ''),
      columns, units: columns.map(() => 'Ω'), environment: simulation ? 'simulation' : 'physical', rows: [],
    } });
    setProgress({ id: state.steps[0], taken: 0, stalled: false });
  }

  const hint = !meters.length ? '请先在管理页添加万用表，再在设备面板切到四线电阻并启动采集。'
    : !selected.length ? '请至少选择一台万用表。'
    : issue === 'changed' && !simulation ? '请先在设备面板连接万用表，切到四线电阻并启动采集。'
    : issue || failure ? messages[(issue ?? failure)!] : undefined;
  return <>
    <form className="panel meter-scanner" onSubmit={event => { event.preventDefault(); if (scanning) stop(); else start(); }}>
      <div className="widget-title"><Cable size={17} /><h2>{t('四线扫描')} · {t(simulation ? '模拟环境' : '实机')}</h2></div>
      <p className="muted">{t('每台万用表为一路。只读取面板的新读数，不切档、不操作继电器。')}</p>
      <div className="scanner-meters" role="group" aria-label={t('选择仪器')}>
        {meters.map(device => {
          const problem = scanIssue([device], status, latest, simulation);
          return <button type="button" className={'button' + (ids.includes(device.id) ? ' selected' : '')} aria-pressed={ids.includes(device.id)} disabled={scanning}
            key={device.id} onClick={() => {
              const next = ids.includes(device.id) ? ids.filter(id => id !== device.id) : [...ids, device.id];
              setIds(next);
              if (next.length) choose(next[0]);
              setFailure(undefined);
            }}>{label(device)} · {t(problem === 'changed' ? status?.(device.id).capabilities?.reason ?? '仪器未连接'
              : problem === 'mode' ? '档位不符' : problem ? '等待读数' : '四线电阻')}</button>;
        })}
      </div>
      {hint && <p className="form-error" role="status">{t(hint)}</p>}
      <div className="tool-fields">
        <label>{t('参考仪器')}<select value={reference} disabled={scanning} onChange={event => { setReference(event.target.value); setFailure(undefined); }}>
          <option value="">{t('无')}</option>{meters.map(device => <option key={device.id} value={device.id}>{label(device)}</option>)}
        </select></label>
        {reference && <label>{t('参考值')} (Ω)<input required min={0.000001} step="any" type="number" value={known} disabled={scanning} onChange={event => setKnown(Number(event.target.value))} /></label>}
        <label>{t('切换等待')} (ms)<input required min={50} max={10000} type="number" value={delay} disabled={scanning} onChange={event => setDelay(Number(event.target.value))} /></label>
        <label>{t('每台采样数')}<input required min={1} max={100} type="number" value={count} disabled={scanning} onChange={event => setCount(Number(event.target.value))} /></label>
        <button type="submit" className="button" disabled={!scanning && (!selected.length || !!issue)}>{t(scanning ? '停止扫描' : '开始扫描')}</button>
      </div>
      <p className="muted">{t('每台先等待设置的时间，再对新样本求均值。参考补偿按参考值除以参考均值计算。')}</p>
      {progress && <p role="status">{sources.find(d => d.id === progress.id)?.model} · {t('本轮已采集 {count}/{total} 个读数', {count: progress.taken, total: count})}
        {progress.stalled && ' · ' + t('未收到新样本。请保持面板采集开启。')}</p>}
      {table && <strong>{table.name}</strong>}
      {table && <div className="analysis-stats">
        {table.columns.map((name, at) => <div key={at}>
          <span title={name}>{name}</span>
          <strong>{rounds.at(-1)?.values[at]?.toFixed(6) ?? '—'} Ω</strong>
        </div>)}
      </div>}
      {table && <p className="muted">{t('仅保留最近 1000 轮，时间为每轮最后一个样本的接收时间。')}</p>}
    </form>
    {table && table.rows.length > 0 && <AnalysisPanel live={table} fixedSource meterStyle timeAxis saveToRecords={saveToRecords && saveSample} />}
  </>;
}
