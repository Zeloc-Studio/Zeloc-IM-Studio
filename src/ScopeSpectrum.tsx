import { WavePeaks } from './WavePeaksView';
import { ScopeSpectrumHistory } from './ScopeSpectrumHistory';
import { memo, useMemo, useState } from 'react';
import { AnalysisChart } from './AnalysisPanel';
import { traceFor, useAppearance } from './appearance';
import { ChartStyleButton } from './ChartStyle';
import { useLanguage } from './i18n';
import { downloadFile } from './model';
import { numericLabel } from './physicalSignals';
import { tableCsv, type RecordTable } from './records';
import { peakSpan, scopeFftSizes, scopeSpectrum, scopeSpectrumTable, spectrumRange } from './scopeSpectrumData';
import { spectrumWindows, type SpectrumWindow } from './spectrum';
import './scopeSpectrum.css';

type Props = {
  active: boolean;
  data: { samples: Float64Array }[];
  channels: boolean[];
  scale: number;
  time: number;
  chartKey: string;
  replay?: boolean;
  save?: (table: RecordTable) => void;
};

// 隐藏时 Activity 已清理绘图副作用，保留最后一帧和参数，暂停后台 FFT。
export const ScopeSpectrum = memo(function ScopeSpectrum({ active, data, channels, scale, time, chartKey, save, replay }: Props) {
  const { t } = useLanguage();
  const style = traceFor(useAppearance(), 'scope');
  const [channel, setChannel] = useState(0);
  const [size, setSize] = useState(0);
  const [window, setWindow] = useState<SpectrumWindow>('hann');
  const [removeDc, setRemoveDc] = useState(true);
  const [maximumHz, setMaximumHz] = useState('');
  const [badInput, setBadInput] = useState(false);
  // 只处理当前帧，不发仪器命令。折叠后保留设置，暂停频谱计算。
  const visibleMask = channels.map(Number).join('');
  const spectrum = useMemo(() => active && time
    ? scopeSpectrum(data, [...visibleMask].map(c => c === '1'), scale, channel, size, window, removeDc)
    : undefined, [active, time, data, visibleMask, scale, channel, size, window, removeDc]);
  const limit = maximumHz ? Number(maximumHz) : Infinity;
  const error = badInput || !(limit > 0) ? t('最高显示频率应大于 0，留空可显示全部频点。')
    : !spectrum ? t('请采集波形并显示所选通道。')
    : limit < spectrum.step ? t('频率上限低于首个非零频点。') : '';
  const series = useMemo(() => spectrum && !error ? spectrumRange(spectrum, limit) : [], [spectrum, limit, error]);
  function changeRange(value: string) {
    setBadInput(false);
    setMaximumHz(value);
  }
  const table = () => scopeSpectrumTable(series, time, t('频率'), t(spectrumWindows[window]));

  if (!active) return null;
  return <div className="scope-spectrum">
    <div className="tool-fields">
      <label>{t('通道')}<select value={channel} onChange={e => setChannel(Number(e.target.value))}>
        <option value={0}>{t('全部可见通道')}</option>
        {channels.map((visible, i) => <option key={i} value={i + 1} disabled={!visible}>CH{i + 1}</option>)}
      </select></label>
      <label>{t('FFT 点数')}<select value={size} onChange={e => setSize(Number(e.target.value))}>
        <option value={0}>{t('自动')}</option>
        {scopeFftSizes.map(n => <option key={n} value={n}>{n}</option>)}
      </select></label>
      <label>{t('窗函数')}<select value={window} onChange={e => setWindow(e.target.value as SpectrumWindow)}>
        {Object.entries(spectrumWindows).map(([id, name]) => <option key={id} value={id}>{t(name)}</option>)}
      </select></label>
      <label>{t('最高显示频率')} (Hz)<input type="number" min={0} step="any" value={maximumHz}
        aria-invalid={badInput || limit <= 0 || !!spectrum && limit < spectrum.step}
        placeholder={spectrum ? String(Number(spectrum.nyquist.toPrecision(6))) : t('自动')}
        onChange={e => { setMaximumHz(e.target.value); setBadInput(e.target.validity.badInput); }} /></label>
      <label className="sequence-check"><input type="checkbox" checked={removeDc}
        onChange={e => setRemoveDc(e.target.checked)} />{t('去直流')}</label>
    </div>
    <div className="scope-view-tools">
      {spectrum && <span className="muted mono">
        {t('{samples} 个采样点 · FFT {size} 点', { samples: spectrum.used, size: spectrum.size })}
        {' · '}{t('显示点采样率')} {numericLabel(spectrum.rate, 'Sa/s')}
        {' · '}{t('频点间隔')} {numericLabel(spectrum.step, 'Hz')}
      </span>}
      <button type="button" className="button" disabled={!spectrum} onClick={() =>
        spectrum && changeRange(String(Number(peakSpan(spectrum).toPrecision(6))))}>{t('聚焦主峰')}</button>
      <button type="button" className="button" disabled={!maximumHz && !badInput}
        onClick={() => changeRange('')}>{t('全频段')}</button>
      <ChartStyleButton chartKey={chartKey} fallback={style} />
      {save && <button type="button" className="button" disabled={!series.length} onClick={() => save(table())}>
        {t('保存到记录')}</button>}
      <button type="button" className="button" disabled={!series.length} onClick={() =>
        downloadFile('scope-fft.csv', '\uFEFF' + tableCsv(table()), 'text/csv;charset=utf-8')}>{t('导出频谱 CSV')}</button>
    </div>
    {error ? <p className="muted" role="status">{error}</p> : <>
      <AnalysisChart view="spectrum" series={series} chartKey={chartKey} traceStyle={style}
        xUnit="Hz" unit="V" engineeringUnits showLegend />
      <div className="scope-view-tools mono">
        <span className="muted">{t('峰值频点')} · {t('幅值')}</span>
        {series.map(({ label, peak }) => <span key={label}>{label} {peak.value > 0
          ? numericLabel(peak.x, 'Hz') + ' · ' + numericLabel(peak.value, 'V') : '—'}</span>)}
      </div>
      <WavePeaks series={series} unit="V" radius={Math.ceil(2 * (spectrum?.size ?? 1) / (spectrum?.used ?? 1))} />
      <ScopeSpectrumHistory time={time} traces={series} id={[chartKey, replay ? time : 'live', spectrum?.size,
        spectrum?.rate, spectrum?.used, limit, window, removeDc].join('/')} />
    </>}
    <p className="muted">{t('按波形显示点计算。点数不足时补零，超出时取最后一段。')}</p>
  </div>;
}, (_, next) => !next.active);
