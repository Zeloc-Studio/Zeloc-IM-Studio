import { useState } from 'react';
import { Calculator } from 'lucide-react';
import { useLanguage } from './i18n';

export function DriftPanel() {
  const { t } = useLanguage();
  const [primary, setPrimary] = useState({ resistance: 1000, coefficient: 10 });
  const [secondary, setSecondary] = useState({ resistance: 1000, coefficient: -10 });
  const [reference, setReference] = useState(23);
  const [actual, setActual] = useState(35);
  const [wiring, setWiring] = useState('single');
  const valid = primary.resistance > 0 && (wiring === 'single' || secondary.resistance > 0);
  const total = primary.resistance + secondary.resistance;
  let resistance = primary.resistance;
  let coefficient = primary.coefficient;
  if (valid && wiring === 'series') {
    resistance = total;
    coefficient = primary.coefficient * (primary.resistance / total)
      + secondary.coefficient * (secondary.resistance / total);
  }
  if (valid && wiring === 'parallel') {
    resistance = primary.resistance * (secondary.resistance / total);
    coefficient = primary.coefficient * (secondary.resistance / total)
      + secondary.coefficient * (primary.resistance / total);
  }
  const target = resistance * (1 + coefficient * 1e-6 * (actual - reference));

  return <section className="panel analysis-panel" aria-label={t('电阻温漂计算')}>
    <div className="widget-title"><Calculator size={18} /><h2>{t('电阻温漂计算')}</h2></div>
    <div className="tool-fields">
      <label>{t('连接方式')}<select value={wiring} onChange={(event) => setWiring(event.target.value)}>
        <option value="single">{t('单个电阻')}</option><option value="series">{t('串联')}</option><option value="parallel">{t('并联')}</option>
      </select></label>
      <label>R1 (Ω)<input type="number" min={0} step="any" value={primary.resistance} onChange={(event) => setPrimary({ ...primary, resistance: Number(event.target.value) })} /></label>
      <label>TC1 (ppm/°C)<input type="number" step="any" value={primary.coefficient} onChange={(event) => setPrimary({ ...primary, coefficient: Number(event.target.value) })} /></label>
      {wiring !== 'single' && <>
        <label>R2 (Ω)<input type="number" min={0} step="any" value={secondary.resistance} onChange={(event) => setSecondary({ ...secondary, resistance: Number(event.target.value) })} /></label>
        <label>TC2 (ppm/°C)<input type="number" step="any" value={secondary.coefficient} onChange={(event) => setSecondary({ ...secondary, coefficient: Number(event.target.value) })} /></label>
      </>}
      <label>{t('参考温度')} (°C)<input type="number" step="any" value={reference} onChange={(event) => setReference(Number(event.target.value))} /></label>
      <label>{t('目标温度')} (°C)<input type="number" step="any" value={actual} onChange={(event) => setActual(Number(event.target.value))} /></label>
    </div>
    <div className="analysis-stats">
      <div><span>{t('参考阻值')}</span><strong>{valid ? resistance.toPrecision(8) + ' Ω' : '—'}</strong></div>
      <div><span>{t('等效温度系数')}</span><strong>{valid ? coefficient.toPrecision(5) + ' ppm/°C' : '—'}</strong></div>
      <div><span>{t('目标阻值')}</span><strong>{valid && target > 0 ? target.toPrecision(8) + ' Ω' : '—'}</strong></div>
    </div>
  </section>;
}
