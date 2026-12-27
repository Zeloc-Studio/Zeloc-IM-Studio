import { createContext, useContext, useState } from 'react';
import type { ReactNode } from 'react';
import { CircleDot, Settings2, Waves } from 'lucide-react';
import { useLanguage } from './i18n';
import { useStored } from './storage';
import type { TraceStyle } from './appearance';
import { Dialog } from './Dialog';
import type { ChartStyle } from './chartTrace';

type ChartStyles = Record<string, Partial<ChartStyle>>;
const ChartStylesContext = createContext<ChartStyles>({});
const UpdateChartStyleContext = createContext<(key: string, patch?: Partial<ChartStyle>) => void>(() => {});
export function useChartStyleTransfer() {
  return { styles: useContext(ChartStylesContext), update: useContext(UpdateChartStyleContext) };
}

export function ChartStyleProvider({ children }: { children: ReactNode }) {
  const [styles, setStyles] = useStored<ChartStyles>('chartStyles', () => ({}), (saved) => saved ?? {});
  function update(key: string, patch?: Partial<ChartStyle>) {
    setStyles((current) => {
      if (patch) return { ...current, [key]: { ...current[key], ...patch } };
      const next = { ...current };
      delete next[key];
      return next;
    });
  }
  return <ChartStylesContext.Provider value={styles}>
    <UpdateChartStyleContext.Provider value={update}>{children}</UpdateChartStyleContext.Provider>
  </ChartStylesContext.Provider>;
}

export function useChartStyle(key?: string, fallback: TraceStyle | ChartStyle = 'line'): ChartStyle {
  const styles = useContext(ChartStylesContext);
  const style = key ? styles[key] : undefined;
  const defaults = typeof fallback === 'string'
    ? { render: fallback === 'dots' ? 'points' : 'vector', sinc: false, mask: false } as const : fallback;
  return { ...defaults, ...style };
}

type StyleTarget = { chartKey: string; fallback?: TraceStyle | ChartStyle };

export function ChartStyleButton({ chartKey, fallback }: StyleTarget) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="icon-button chart-style-button" aria-label={t('图表样式')} title={t('图表样式')}
      aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}><Settings2 size={14} /></button>
    {open && <Dialog title={t('图表样式')} className="chart-style-dialog" close={() => setOpen(false)}>
      <ChartStyleControls chartKey={chartKey} fallback={fallback} />
    </Dialog>}
  </>;
}

export function ChartStyleControls({ chartKey, fallback, inline = false, disabled = false, label }: StyleTarget & {
  inline?: boolean; disabled?: boolean; label?: string;
}) {
  const { t } = useLanguage();
  const current = useChartStyle(chartKey, fallback);
  const update = useContext(UpdateChartStyleContext);
  const hasOverride = useContext(ChartStylesContext)[chartKey] !== undefined;
  return <ChartStyleFields current={current} change={(patch) => update(chartKey, patch)} inline={inline} disabled={disabled} label={label}>
    {hasOverride && (typeof fallback === 'object' || chartKey.startsWith('device:')) && <button type="button" className="text-button" onClick={() => update(chartKey)}>
      {t(chartKey.startsWith('device:') ? '跟随面板曲线样式' : '跟随工作台图表样式')}
    </button>}
  </ChartStyleFields>;
}

export function ChartStyleFields({ current, change, inline, disabled, label, children }: {
  current: ChartStyle; change: (patch: Partial<ChartStyle>) => void; inline?: boolean; disabled?: boolean; label?: string; children?: ReactNode;
}) {
  const { t } = useLanguage();
  return <fieldset className={'chart-style-fields' + (inline ? ' chart-style-inline' : '')}
    aria-label={label ?? t('图表样式')} disabled={disabled}>
    <div className="chart-style-render" role="group" aria-label={t('绘制方式')}>
      <button className="button" type="button" aria-pressed={current.render === 'vector'} onClick={() => change({ render: 'vector' })}>
        <Waves size={14} />{t('矢量连线')}
      </button>
      <button className="button" type="button" aria-pressed={current.render === 'points'} onClick={() => change({ render: 'points' })}>
        <CircleDot size={14} />{t('采样点')}
      </button>
    </div>
    <label className="chart-style-toggle"><input type="checkbox" checked={current.sinc} disabled={current.render === 'points'}
      onChange={(event) => change({ sinc: event.target.checked })} />{t('sin(x)/x 插值')}</label>
    <label className="chart-style-toggle" title={t('曲线下方填充')}><input type="checkbox" checked={current.mask}
      onChange={(event) => change({ mask: event.target.checked })} />{t(inline ? '遮罩填充' : '曲线下方填充')}</label>
    {children}
  </fieldset>;
}
