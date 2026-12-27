import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Download } from 'lucide-react';
import { AnalysisChart } from './AnalysisPanel';
import { ClearChartButton, useChartCutoff } from './ChartData';
import { ChartStyleControls } from './ChartStyle';
import { useAppearance } from './appearance';
import { useLanguage } from './i18n';
import type { MathSeries, MathSettings } from './mathData';
import { overlayData, overlayLetters, overlayTable } from './mathOverlay';
import { downloadFile } from './model';
import { tableCsv } from './records';
import type { RecordTable } from './records';
import { workbenchChartStyle } from './workbenchAppearance';

const alignmentLabels = { index: '按采样序号', elapsed: '按起点', clock: '按采样时刻', trigger: '按触发点' } as const;

export function MathOverlay({ environment, inputs, labels, settings, sourceKey, chartKey, patch, controlsHost, inlineControls,
  saveToRecords, exportTable, children }: {
  environment?: RecordTable['environment'];
  inputs: (MathSeries | undefined)[]; labels: string[]; settings: MathSettings; chartKey: string; sourceKey: string;
  patch: (change: Partial<MathSettings>) => void; controlsHost?: HTMLElement | null; inlineControls?: boolean;
  saveToRecords: (table: RecordTable) => void; exportTable?: (table: RecordTable) => void; children: ReactNode;
}) {
  const { t } = useLanguage();
  const traceStyle = workbenchChartStyle(useAppearance(), 'math');
  const [hiddenRecordKey, hideRecords] = useState<string>();
  const { cutoff, clear } = useChartCutoff(chartKey + ':overlay:' + sourceKey);
  const [a, b, c, d] = inputs;
  const restore = sourceKey === hiddenRecordKey;
  const data = useMemo(() => overlayData([a, b, c, d], settings, cutoff, restore), [a, b, c, d, settings, cutoff, restore]);
  const { traces, alignment, independent } = data;
  const { hiddenChannels = [] } = settings;
  const name = t('多源同图');
  const scaleHint = t('每条曲线独立缩放至 0–100%，游标和导出保留原值。');
  const forceIndependent = new Set(traces.map(({ unit }) => unit)).size > 2;
  function toggle(slot: number) {
    patch({ hiddenChannels: hiddenChannels.includes(slot) ? hiddenChannels.filter((n) => n !== slot) : [...hiddenChannels, slot] });
  }
  function clearOverlay() {
    if (restore) return hideRecords(undefined);
    const live = inputs.filter((series) => series && !series.archived);
    const end = Math.max(...live.map((series) => series?.captureTime ?? series?.timestamps?.at(-1) ?? -Infinity));
    if (Number.isFinite(end)) clear(end);
    if (traces.some(({ slot }) => inputs[slot]?.archived)) hideRecords(sourceKey);
  }
  function exportCsv() {
    const table = { ...overlayTable(data, labels, name), environment };
    if (exportTable) exportTable(table);
    else downloadFile('labdeck-overlay.csv', '\uFEFF' + tableCsv(table), 'text/csv;charset=utf-8');
  }
  const controls = (inlineControls || controlsHost) && <section className="widget-control-section" aria-label={t('数学')}>
    <div className="tool-fields">
      {children}
      <label>{t('横轴对齐')}<select value={settings.alignment ?? 'auto'}
        onChange={(event) => patch({ alignment: event.target.value as MathSettings['alignment'] })}>
        <option value="auto">{t('自动')}</option>
        <option value="elapsed">{t('按起点')}</option>
        <option value="index">{t('按采样序号')}</option>
      </select></label>
      <label className="sequence-check" title={scaleHint}><input type="checkbox" checked={independent} disabled={forceIndependent}
        onChange={(event) => patch({ independentScale: event.target.checked })} />{t('独立缩放')}</label>
    </div>
    {independent && <span className="muted">{scaleHint}</span>}
    <div className="tool-fields">
      <button type="button" className="button" disabled={!traces.length}
        onClick={() => saveToRecords({ ...overlayTable(data, labels, name), environment })}>{t('保存到记录')}</button>
      <button type="button" className="button" disabled={!traces.length} onClick={exportCsv}>
        <Download size={14} />{t('导出 CSV')}
      </button>
    </div>
    <ChartStyleControls chartKey={chartKey} fallback={traceStyle} inline />
  </section>;

  return <>
    {inlineControls && controls}
    <section className="analysis-panel analysis-in-widget widget-math" aria-label={name}>
      <div className="widget-result-caption math-overlay-status mono">
        <span>{name}</span>
        {traces.length > 0 && <span>{t(alignmentLabels[alignment])}</span>}
        {independent && <span title={scaleHint}>{t('独立缩放')} %</span>}
        {!inlineControls && <ClearChartButton compact restore={restore} disabled={!restore && !traces.length} onClick={clearOverlay} />}
      </div>
      {labels.some(Boolean) && <div className="math-traces">
        {labels.map((label, slot) => {
          if (!label) return null;
          const trace = traces.find((item) => item.slot === slot);
          const shown = !hiddenChannels.includes(slot);
          const letter = overlayLetters[slot];
          const unit = inputs[slot]?.unit;
          return <button type="button" key={letter} data-color={letter.toLowerCase()} aria-pressed={shown}
            title={label + ' · ' + t('点击图例显示或隐藏曲线。')} onClick={() => toggle(slot)}>
            <strong>{letter}</strong><span className="ellipsis">{label}</span>
            <small>{shown && !trace ? '—' : [unit, trace?.axis && t('右轴')].filter(Boolean).join(' · ')}</small>
          </button>;
        })}
      </div>}
      {traces.length ? <AnalysisChart key={sourceKey + alignment} view="trend" series={traces}
        unit={data.unit} rightAxisUnit={data.rightAxisUnit} timeOrigin={data.origin / 1000}
        xUnit={alignment === 'index' ? undefined : 's'} chartKey={chartKey} traceStyle={traceStyle} />
        : <p className="widget-result-empty muted">{!labels.some(Boolean) ? t('选择输入 A–D，可在同一张图中比较最多四路数据。')
          : labels.every((label, slot) => !label || hiddenChannels.includes(slot)) ? t('点击图例显示或隐藏曲线。') : t('等待数据')}</p>}
    </section>
    {!inlineControls && controlsHost && createPortal(controls, controlsHost)}
  </>;
}
