import { Download } from 'lucide-react';
import { waveformTable, type RecordTable } from './records';
import { useMemo, useState } from 'react';
import { fieldUnit, type Adapter, type Values } from './adapterCore';
import { instrumentCss, traceFor, useAppearance } from './appearance';
import { ClearChartButton } from './ChartData';
import { ChartStyleButton } from './ChartStyle';
import { generatorPreview } from './generatorPanel';
import { useLanguage } from './i18n';
import { Plot } from './Plot';

// 仅根据同一通道回读的连续波参数绘制。不给缺失的相位或占空比补默认值。
export function adapterPreview(adapter: Adapter, data: Values) {
  if (adapter.kind !== 'generator' || data.mode !== 'CONT' || !['OFF', 'ON'].includes(String(data.output))) return;
  function number(key: string, unit: string, min = -Infinity, max = Infinity) {
    const field = adapter.fields.find(f => f.key === key);
    const value = data[key];
    if (field?.type !== 'number' || fieldUnit(field, data).toUpperCase() !== unit) return;
    if (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max) return value;
  }
  const offset = number('offset', 'V');
  if (offset === undefined) return;
  const wave = data.waveform === 'SIN' ? 'SINE' : data.waveform === 'SQU' ? 'SQUARE' : data.waveform;
  if (wave !== 'SINE' && wave !== 'SQUARE' && wave !== 'RAMP' && wave !== 'DC') return;
  const frequency = number('frequency', 'HZ', 0);
  const amplitude = number('amplitude', 'VPP', 0);
  const phase = number('phase', '°', -360, 360);
  const duty = number('duty', '%', 0, 100);
  const symmetry = number('symmetry', '%', 0, 100);
  if (wave !== 'DC' && (!frequency || !Number.isFinite(200 / frequency) || !amplitude || phase === undefined ||
      !Number.isFinite(Math.abs(offset) + amplitude / 2))) return;
  if ((wave === 'SQUARE' && duty === undefined) || (wave === 'RAMP' && symmetry === undefined)) return;
  return generatorPreview({
    wave, offset, frequency, amplitude, phase, duty, symmetry, output: data.output === 'ON',
    maxOutputAmplitude: undefined, period: undefined, width: undefined, low: undefined, high: undefined,
    load: undefined, polarity: undefined,
  });
}

export function AdapterWaveform({ adapter, data, channel, deviceId, save }: {
  adapter: Adapter; data: Values; channel: number; deviceId: string; save?: (table: RecordTable) => void;
}) {
  const { t } = useLanguage();
  const appearance = useAppearance();
  const preview = useMemo(() => adapterPreview(adapter, data), [adapter, data]);
  const [cleared, setCleared] = useState<Values>();
  if (!Number.isInteger(channel) || channel < 1 || channel > adapter.channels) return null;
  const hidden = cleared === data;
  const chartKey = 'device:' + deviceId + ':waveform:CH' + channel;
  const traceStyle = traceFor(appearance, 'generator');
  return <section className="panel generator-console instrument-themed" style={instrumentCss(appearance, 'generator')}>
    <div className="plot-shell">
      <div className="plot-topline">
        <span className="scope-strip-item">CH{channel} · {t('输出波形预览')}</span>
        <div className="plot-heading-actions">
          <ChartStyleButton chartKey={chartKey} fallback={traceStyle} />
          <ClearChartButton compact disabled={!preview} restore={hidden} onClick={() => setCleared(hidden ? undefined : data)} />
          {save && <button type="button" className="icon-button" title={t('保存到记录')} aria-label={t('保存到记录')}
            disabled={hidden || !preview} onClick={() => preview && save(waveformTable('CH' + channel + ' · ' + t('输出波形预览'),
              [{ name: 'CH' + channel, samples: preview.traces[0].samples }], preview.scale))}><Download size={14} /></button>}
        </div>
      </div>
      {!preview ? <div className="signal-empty plot-area"><span>{t('该波形缺少预览参数，设置仍可使用。')}</span></div> : hidden ? <div className="signal-empty plot-area"><span>{t('恢复显示')}</span></div> :
        <Plot chartKey={chartKey} mode="waveform" channels={[true]} waveformPreview scale={preview.scale}
          scopeFrame={preview.traces} verticalScale={[preview.volts]} previewChannel={channel === 1 ? 'a' : 'b'}
          traceStyle={traceStyle} />}
    </div>
    {preview && <p className="muted">{t('参数预览，不代表实测输出。')}</p>}
  </section>;
}
