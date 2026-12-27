import { useMemo, useState } from 'react';
import { Maximize } from 'lucide-react';
import { traceFor, useAppearance } from './appearance';
import { workbenchChartCss, workbenchWidgetCss } from './workbenchAppearance';
import { ChartStyleButton } from './ChartStyle';
import { ClearChartButton } from './ChartData';
import { Dialog } from './Dialog';
import { useLanguage } from './i18n';
import { physicalWaveSeries } from './mathData';
import { usePublishedMathSource } from './MathSources';
import { numericLabel } from './physicalSignals';
import { Plot } from './Plot';
import { waveformTable, type RecordTable } from './records';
import type { InstrumentConnectionView } from './useInstrumentSessions';
import { useScopeReader } from './useScopeReader';

export function PhysicalWaveWidget({ connection, channel, deviceId, widgetId, chartKey, save }: {
  connection: InstrumentConnectionView; channel?: string; deviceId: string; widgetId: string;
  chartKey: string; save: (table: RecordTable) => void;
}) {
  const { t } = useLanguage();
  const appearance = useAppearance();
  const style = traceFor(appearance, 'scope');
  const [expanded, setExpanded] = useState(false);
  const [cleared, setCleared] = useState<number>();
  const all = !channel || channel === 'all';
  const reader = useScopeReader(deviceId, connection);
  const { capture, running, busy, available } = reader;
  const current = capture && cleared !== capture.time ? capture : undefined;
  const outputs = useMemo(() => Object.fromEntries(current?.data.flatMap(({ samples }, index) => {
    const name = 'CH' + (index + 1);
    if (!current.settings.channels[index] || !all && channel !== name) return [];
    return [[name, { environment: 'physical' as const, ...physicalWaveSeries(samples, current.frames[0].interval, current.time, current.frames[0].originSeconds) }]];
  }) ?? []), [current, channel, all]);
  usePublishedMathSource(widgetId, outputs);
  const channels = useMemo(() => current?.data.map((_, index) => !!outputs['CH' + (index + 1)]) ?? [], [current, outputs]);
  const hasData = channels.some(Boolean);
  const plot = <Plot chartKey={chartKey} mode="waveform" channels={channels} scale={current?.settings.scale ?? 1}
    secondsPerDiv={current?.frames[0]?.secondsPerDiv} originSeconds={current?.frames[0]?.originSeconds} verticalOffset={current?.offsets ?? []} verticalScale={current?.settings.verticalScale}
    scopeFrame={current?.data} traceStyle={style} sweeping={running} />;
  return <>
    <div className="plot-shell widget-plot widget-wave physical-widget">
      <div className="widget-wave-toolbar">
        <button className="button" disabled={!running && (busy || !available)}
          onClick={() => running ? reader.stop() : reader.start(true)}>{t(running ? '停止' : '运行')}</button>
        <button className="button" disabled={busy || running || !available} onClick={() => reader.start(false)}>{t('单次')}</button>
        <button className="button" disabled={!hasData} onClick={() => {
          if (!current) return;
          const traces = current.data.flatMap(({ samples }, i) => channels[i] ? [{ samples, name: 'CH' + (i + 1) }] : []);
          save({ ...waveformTable(t('波形'), traces, current.settings.scale, current.frames[0].originSeconds ?? 0), capturedAt: current.time, environment: 'physical' });
        }}>{t('保存到记录')}</button>
        <ChartStyleButton chartKey={chartKey} fallback={style} />
        <ClearChartButton compact disabled={!capture} restore={!!capture && !current}
          onClick={() => setCleared(current?.time)} />
        <button className="icon-button" aria-label={t('展开图表')} onClick={() => setExpanded(true)}><Maximize size={14} /></button>
      </div>
      <div className="scope-read-hint" role="status">{reader.error || (busy && !running ? t('正在读取…') : reader.timing || reader.hint)}</div>
      {current && !all && !hasData && <div className="scope-read-hint">{channel} · {t('所选通道已关闭')}</div>}
      {plot}
      {hasData && <div className="widget-wave-legend mono">
        {current?.frames.map(f => channels[f.channel - 1] && <span key={f.channel} className={'scope-ch' + f.channel}>
          <i />CH{f.channel} · {numericLabel(f.stats.peakToPeak, 'Vpp')}</span>)}
      </div>}
    </div>
    {expanded && <Dialog title={t('波形')} className="widget-wave-dialog" close={() => setExpanded(false)}>
      <div className="plot-shell" style={{ ...workbenchWidgetCss(appearance, 'waveform', 'scope'), ...workbenchChartCss(appearance, 'waveform') }}>{plot}</div>
    </Dialog>}
  </>;
}
