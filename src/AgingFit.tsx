import { useMemo, useState } from 'react';
import { agingFit } from './analysis';
import type { SampleTable } from './analysis';
import { useLanguage } from './i18n';

export function AgingFit({ columns, rows }: SampleTable) {
  const { t } = useLanguage();
  const [measured, setMeasured] = useState(0);
  const [days, setDays] = useState(() => {
    const byName = columns.findIndex((name) => /(?:\(d\)|day|天)/i.test(name));
    return byName >= 0 ? byName : 1;
  });
  const [temperature, setTemperature] = useState(() => {
    const byName = columns.findIndex((name) => /(?:temp|温度|°c)/i.test(name));
    return byName >= 0 ? byName : 2;
  });
  const [reference, setReference] = useState(23);
  const fit = useMemo(() => agingFit(rows, measured, days, temperature, reference), [rows, measured, days, temperature, reference]);
  const inputs = [
    { label: '测量列', value: measured, change: setMeasured },
    { label: '时间列（天）', value: days, change: setDays },
    { label: '温度列', value: temperature, change: setTemperature },
  ] as const;
  const metrics = fit ? [
    { label: '初始值', value: fit.initial.toPrecision(8) },
    { label: '日老化率', value: fit.initial ? (fit.daily / fit.initial * 1e6).toPrecision(5) + ' ppm/d' : '—' },
    { label: '年老化率', value: fit.initial ? (fit.daily / fit.initial * 365.25e6).toPrecision(5) + ' ppm/y' : '—' },
    { label: '温度系数', value: fit.initial ? (fit.perDegree / fit.initial * 1e6).toPrecision(5) + ' ppm/°C' : '—' },
    { label: '样本数', value: String(fit.count) },
  ] as const : [];

  return <div className="aging-fit">
    <div className="tool-fields">
      {inputs.map(({ label, value, change }) => <label key={label}>{t(label)}<select value={value} onChange={(event) => change(Number(event.target.value))}>
        {columns.map((name, index) => <option key={index} value={index}>{name}</option>)}
      </select></label>)}
      <label>{t('参考温度')} (°C)<input type="number" step="any" value={reference} onChange={(event) => setReference(Number(event.target.value))} /></label>
    </div>
    {fit ? <div className="analysis-stats">
      {metrics.map(({ label, value }) => <div key={label}><span>{t(label)}</span><strong>{value}</strong></div>)}
      <div><span>R²</span><strong>{fit.r2.toFixed(5)}</strong></div>
    </div> : <p className="muted">{t('拟合需要至少四行有效数据，且时间和温度须能独立变化。')}</p>}
  </div>;
}
