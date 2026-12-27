import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppearance } from './appearance';
import { useLanguage } from './i18n';
import { timeLabel } from './model';
import { numericLabel } from './physicalSignals';
import type { SamplePoint } from './analysis';
import { AnalysisChart } from './AnalysisPanel';

type Trace = { points: SamplePoint[]; label: string; color: string };
type Row = { time: number; bins: Float32Array };
function rowFor(time: number, points: SamplePoint[]) {
  // 瀑布图按频率分桶取峰，避免压缩到屏幕宽度时漏掉窄带谱线。
  const bins = new Float32Array(Math.min(768, points.length));
  points.forEach(({ value }, i) => {
    const k = Math.floor(i * bins.length / points.length);
    bins[k] = Math.max(bins[k], value);
  });
  return { time, bins };
}

export function ScopeSpectrumHistory({ traces, time, id }: { traces: Trace[]; time: number; id: string }) {
  const { t } = useLanguage();
  const [mode, setMode] = useState<'off'|'hold'|'waterfall'>('off');
  const [channel, setChannel] = useState('');
  const [revision, reset] = useState(0);
  const trace = traces.find(t => t.label === channel) ?? traces[0];
  return <>
    <div className="scope-view-tools">
      <label>{t('频谱历史')} <select value={mode} onChange={e => setMode(e.target.value as typeof mode)}>
        <option value="off">{t('关闭')}</option>
        <option value="hold">{t('峰值保持')}</option>
        <option value="waterfall">{t('频谱瀑布图')}</option>
      </select></label>
      {mode !== 'off' && <>
        <select value={trace.label} aria-label={t('通道')} onChange={e => setChannel(e.target.value)}>
          {traces.map(item => <option key={item.label}>{item.label}</option>)}
        </select>
        <button type="button" className="button" onClick={() => reset(n => n + 1)}>{t('清空频谱历史')}</button>
      </>}
    </div>
    {mode !== 'off' && <History key={[revision, id, trace.label, mode].join('/')} trace={trace} time={time} mode={mode} />}
  </>;
}

function History({ trace, time, mode }: { trace: Trace; time: number; mode: 'hold'|'waterfall' }) {
  const { t } = useLanguage();
  const appearance = useAppearance();
  const [rows, setRows] = useState<Row[]>([]);
  const [max, setMax] = useState<SamplePoint[]>([]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [range, setRange] = useState(60);
  const [position, setPosition] = useState<[number, number]>();
  useEffect(() => {
    if (mode === 'hold') {
      setMax(last => trace.points.map((p, i) => (last[i]?.value ?? -1) > p.value ? last[i] : p));
    } else {
      const row = rowFor(time, trace.points);
      setRows(last => last[0]?.time === time ? last : [row, ...last.slice(0, 95)]);
    }
  }, [time, trace, mode]);
  const ceiling = useMemo(() => rows.reduce((highest, row) => Math.max(highest, ...row.bins), 0), [rows]);
  useEffect(() => {
    const surface = canvas.current;
    if (!surface || !rows.length) return;
    const context = surface.getContext('2d');
    if (!context) return;
    surface.width = rows[0].bins.length;
    surface.height = 96;
    const colors = getComputedStyle(surface);
    const map = context.createLinearGradient(0, 0, 0, 95);
    ['bg', 'c', 'b', 'a'].forEach((name, i) => map.addColorStop(i / 3, colors.getPropertyValue('--screen-' + name).trim()));
    context.fillStyle = map;
    context.fillRect(0, 0, 1, 96);
    const palette = new Uint32Array(context.getImageData(0, 0, 1, 96).data.buffer);
    const pixels = context.createImageData(surface.width, 96);
    const output = new Uint32Array(pixels.data.buffer);
    rows.forEach(({ bins }, y) => bins.forEach((value, x) => {
      const db = value > 0 && ceiling > 0 ? 20 * Math.log10(value / ceiling) : -Infinity;
      const entry = Math.round(95 * Math.max(0, Math.min(1, 1 + db / range)));
      output[y * bins.length + x] = palette[entry];
    }));
    context.putImageData(pixels, 0, 0);
  }, [appearance, rows, range, ceiling]);
  if (mode === 'hold') return max.length > 0 && <AnalysisChart view="spectrum" series={[
    { ...trace, color: 'a' }, { label: t('峰值保持'), points: max, color: 'b' },
  ]} traceStyle="line" unit="V" xUnit="Hz" engineeringUnits showLegend />;
  const picked = position && rows[Math.floor(position[1] * 96)];
  const upper = trace.points.at(-1)!.x;
  return <div className="wave-waterfall">
    <div className="scope-view-tools">
      <label>{t('动态范围')} <select value={range} onChange={e => setRange(+e.target.value)}>
        {[30, 60, 90, 120].map(d => <option key={d} value={d}>{d} dB</option>)}</select></label>
      <span>0 Hz → {numericLabel(upper, 'Hz')}</span>
      <span>−{range} dB <i /> 0 dB · {numericLabel(ceiling, 'V')}</span>
      <span className="muted">{t('最新帧在上，每行一帧，最多 96 帧。')}</span>
    </div>
    <canvas ref={canvas} aria-label={t('频谱瀑布图')} role="img" onPointerLeave={() => setPosition(undefined)}
      onPointerMove={e => {
        const rect = e.currentTarget.getBoundingClientRect();
        setPosition([(e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height]);
      }} />
    <p className="mono">{picked && position ? timeLabel(picked.time) + '.' + String(picked.time % 1000).padStart(3, '0') +
      ' · ≈ ' + numericLabel(position[0] * upper, 'Hz') + ' · ' +
      numericLabel(picked.bins[Math.floor(position[0] * picked.bins.length)], 'V')
      : rows.length ? timeLabel(rows.at(-1)!.time) + ' → ' + timeLabel(rows[0].time) + ' · ' + rows.length + '/96' : '—'}</p>
  </div>;
}
