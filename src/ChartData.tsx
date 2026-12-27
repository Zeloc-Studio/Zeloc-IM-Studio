import { createContext, useContext, useState } from 'react';
import type { ReactNode } from 'react';
import { Eraser, RotateCcw } from 'lucide-react';
import { useLanguage } from './i18n';

// 实时采样由多个面板和记录器共用。各图仅记本次运行的清除时间，切换页面也不会重现旧点。
const ChartDataContext = createContext<{
  cutoffs: ReadonlyMap<string, number>;
  clear: (key: string, time: number) => void;
} | null>(null);

export function ChartDataProvider({ children }: { children: ReactNode }) {
  const [cutoffs, setCutoffs] = useState(() => new Map<string, number>());
  function clear(key: string, time: number) {
    setCutoffs((current) => new Map(current).set(key, time));
  }
  return <ChartDataContext.Provider value={{ cutoffs, clear }}>{children}</ChartDataContext.Provider>;
}

export function useChartCutoff(key?: string) {
  const data = useContext(ChartDataContext);
  return {
    cutoff: key ? data?.cutoffs.get(key) : undefined,
    clear: (time: number) => { if (key) data?.clear(key, time); },
  };
}

export function ClearChartButton({ onClick, disabled, restore, compact }: {
  onClick: () => void; disabled?: boolean; restore?: boolean; compact?: boolean;
}) {
  const { t } = useLanguage();
  const label = t(restore ? '恢复显示' : '清除当前数据');
  return <button type="button" className={(compact ? 'icon-button' : 'button') + ' clear-chart'}
    disabled={disabled} aria-label={label} title={restore ? label : label + ' · ' + t('只清除本图当前数据，保留已保存的记录和源文件。')}
    onClick={onClick}>
    {restore ? <RotateCcw size={14} /> : <Eraser size={14} />}{!compact && label}
  </button>;
}
