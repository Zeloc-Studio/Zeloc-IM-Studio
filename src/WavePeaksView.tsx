import { useState } from 'react';
import { useLanguage } from './i18n';
import { numericLabel } from './physicalSignals';
import type { SamplePoint } from './analysis';
import { spectrumPeaks, toneMetrics } from './wavePeaks';

export function WavePeaks({ series, unit, radius = 2 }: {
  series: { label?: string; points: SamplePoint[] }[]; unit?: string; radius?: number;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [minimum, setMinimum] = useState('');
  const [maximum, setMaximum] = useState('');
  const low = Number(minimum || 0);
  const high = maximum ? Number(maximum) : Infinity;
  const [count, setCount] = useState(5);
  return <details className="wave-inspect" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{t('多峰与谐波分析')}</summary>
    {open && <>
      <div className="scope-view-tools"><label>{t('每路峰数')} <select value={count} onChange={e => setCount(+e.target.value)}>
        {[3, 5, 10, 20].map(n => <option key={n}>{n}</option>)}</select></label>
        <label>{t('分析下限')} (Hz) <input type="number" min="0" step="any" value={minimum} placeholder="0" onChange={e => setMinimum(e.target.value)} /></label>
        <label>{t('分析上限')} (Hz) <input type="number" min="0" step="any" value={maximum} placeholder={t('自动')} onChange={e => setMaximum(e.target.value)} /></label>
      </div>
      <p className="muted">{t('以频带内最强交流峰估计基波。泄漏、噪声和非相干采样会影响结果。')}</p>
      {series.map(({ label, points }, i) => {
        const band = points.filter(p => p.x >= low && p.x <= high);
        const peaks = spectrumPeaks(band, count);
        const metrics = low === 0 ? toneMetrics(band, radius) : undefined;
        return <div key={i} className="wave-results">
          <strong>{label}</strong>
          {band.length > 1 && low >= 0 ? <p className="mono">{t('频带')} {numericLabel(band[0].x, 'Hz')} – {numericLabel(band.at(-1)!.x, 'Hz')} · {t('频点数')} {band.length}
            {' · '}{t('平均幅值')} {Number((band.reduce((sum, point) => sum + point.value, 0) / band.length).toPrecision(5))} {unit}</p>
            : <p role="status">{t('请在显示频带内至少选择两个频点。')}</p>}
          {metrics ? <p className="mono">THD (H2–H{metrics.orders}) {Number(metrics.thd.toPrecision(4))}%　SNR {metrics.snr?.toFixed(2) ?? '—'} dB　SINAD {metrics.sinad?.toFixed(2) ?? '—'} dB</p>
            : <p className="muted">{t('频带或分辨率不足，未估算谐波指标。')}</p>}
          {low >= 0 && !!peaks.length && <table>
            <thead><tr><th>#</th><th>{t('频率')}</th><th>{t('幅值')}</th><th>dBc</th><th>{t('谐波')}</th></tr></thead>
            <tbody>{peaks.map((p, n) => <tr key={p.index}><td>{n + 1}</td><td>{numericLabel(p.x, 'Hz')}</td>
              <td>{Number(p.value.toPrecision(5))} {unit}</td><td>{p.relativeDb.toFixed(2)}</td><td>{p.harmonic ? 'H' + p.harmonic : '—'}</td></tr>)}</tbody>
          </table>}
        </div>;
      })}
    </>}
  </details>;
}
