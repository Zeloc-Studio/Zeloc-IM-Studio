import { StabilityPanel } from './StabilityPanel';
import { useEffect, useRef, useState } from 'react';
import { useLanguage } from './i18n';
import { addMeterReading, emptyMeterStatistics, meterStatisticsSummary } from './meterStatisticsData';
import type { MeterControlState } from './physicalMeterControls';

export function MeterStatistics({ reading, value, unit, physical }: {
  reading?: object; value?: number; unit: string; physical?: boolean;
}) {
  const { t } = useLanguage();
  const [reset,setReset] = useState(0);
  const [stats, setStats] = useState(() => emptyMeterStatistics());
  useEffect(() => {
    setStats((previous) => addMeterReading(previous, reading, value));
  }, [reading, value]);
  // 只计入实际到达面板的有效新读数，避免把仪器内部采样率或界面重绘次数当作刷新率。
  const total = useRef(0);
  const [rate, setRate] = useState<number>();
  useEffect(() => { total.current = stats.count; }, [stats.count]);
  useEffect(() => {
    if (!physical) return;
    let start = performance.now();
    let last = total.current;
    const timer = window.setInterval(() => {
      const now = performance.now();
      setRate(total.current < last ? undefined : (total.current - last) * 1000 / (now - start));
      last = total.current;
      start = now;
    }, 1000);
    return () => window.clearInterval(timer);
  }, [physical]);
  const summary = meterStatisticsSummary(stats);
  const format = (number?: number) => number == null ? '—' : [String(Number(number.toPrecision(7))), unit].filter(Boolean).join(' ');
  const fields = [
    [t('样本数'), String(stats.count)], [t('最小值'), format(summary?.minimum)], [t('最大值'), format(summary?.maximum)],
    [t('平均值'), format(summary?.mean)], [t('峰峰值'), format(summary?.peak)], [t('标准差'), format(summary?.deviation)],
    [t('均方根'), format(summary?.rms)],
  ];
  return <section className="meter-statistics" aria-label={t('实时统计')}>
    <header>
      <h3>{t('实时统计')}</h3>
      {physical && rate !== undefined && stats.count > 0 && <span className="mono">{t('有效读数 {rate} 次/秒', { rate: rate.toFixed(1) })}</span>}
      <span className="muted">{t('仅统计面板收到的有效读数，切换功能或相对基准后重新计数。')}</span>
      <button className="button" type="button" disabled={!stats.count}
        onClick={() => {setStats(emptyMeterStatistics(reading));setReset(x=>x+1);}}>{t('清空统计')}</button>
    </header>
    <dl>{fields.map(([label, text]) => <div key={label}><dt>{label}</dt><dd className="mono">{text}</dd></div>)}</dl>
    <StabilityPanel reading={reading} unit={unit} value={value} reset={reset}/>
  </section>;
}

type Impedance = NonNullable<MeterControlState['inputImpedance']>;
export function MeterImpedance({ available, value, disabled, change }: {
  available: boolean; value?: Impedance; disabled?: boolean; change: (value: Impedance) => void;
}) {
  const { t } = useLanguage();
  const [explain, setExplain] = useState(false);
  if (!available || !value) {
    const hint = t(available ? '未能识别输入阻抗，请重新读取仪器设置。' : '当前仪器或测量功能不支持设置输入阻抗。');
    return <>
      <div className="property meter-impedance"><span>{t('输入阻抗')}</span>
        <button type="button" className="button" disabled={disabled} title={hint} aria-expanded={explain}
          onClick={() => setExplain(!explain)}>{t(available ? '未读取' : '暂不支持')}</button>
      </div>
      {explain && !disabled && <p className="muted" role="status">{hint}</p>}
    </>;
  }
  return <label className="property meter-impedance"><span>{t('输入阻抗')}</span>
    <select value={value} disabled={disabled} onChange={(event) => change(event.currentTarget.value === 'auto' ? 'auto' : '10M')}>
      <option value="auto">{t('自动')}</option>
      <option value="10M">10 MΩ</option>
    </select>
  </label>;
}
