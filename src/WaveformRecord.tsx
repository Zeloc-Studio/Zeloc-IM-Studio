import { useMemo, useState } from 'react';
import { useLanguage } from './i18n';
import { fullWaveform, Plot } from './Plot';
import type { RecordTable } from './records';

export function WaveformRecord({ table }: { table: RecordTable }) {
  const { t } = useLanguage();
  const [viewport, setViewport] = useState(fullWaveform);
  const frame = useMemo(() => table.columns.map((_, index) => {
    const samples = Float64Array.from(table.rows, (row) => row[index] ?? NaN);
    let minimum = 0;
    let maximum = 0;
    for (const value of samples) {
      if (!Number.isFinite(value)) continue;
      minimum = Math.min(minimum, value);
      maximum = Math.max(maximum, value);
    }
    return { samples, peakToPeak: maximum - minimum, voltsPerDivision: Math.max(0.1, Math.abs(minimum) / 4, maximum / 4) * 1.1 };
  }), [table]);
  return <section className="plot-shell">
    <div className="scope-view-tools">
      <span className="mono">{table.columns.join(' · ')}</span>
      <button className="button" type="button" disabled={viewport.span === 1} onClick={() => setViewport(fullWaveform)}>{t('重置缩放')}</button>
    </div>
    <Plot mode="waveform" scale={table.waveformScale ?? 1} channels={frame.map(() => true)} scopeFrame={frame}
      verticalScale={frame.map(({ voltsPerDivision }) => voltsPerDivision)}
      viewport={viewport} changeViewport={setViewport} markers={table.markers} waveformPreview={frame.length === 1} />
  </section>;
}
