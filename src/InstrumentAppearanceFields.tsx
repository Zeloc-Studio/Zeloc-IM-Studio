import { channelLimit } from './deviceChannels';
import { RotateCcw } from 'lucide-react';
import { displayFor, instrumentChannelKeys, instrumentColor, instrumentCss, readoutPalette, traceFor, useAppearance } from './appearance';
import type { Instrument, InstrumentAppearance, InstrumentColor, TraceStyle } from './appearance';
import { ColorField, displayOptions, readoutFields } from './AppearanceFields';
import { simulateScopeFrame } from './engine';
import { useLanguage } from './i18n';
import type { MessageKey } from './i18n';
import { Plot } from './Plot';
import { Readout } from './Readout';

const panelFields: [InstrumentColor, MessageKey][] = [
  ['panel', '面板背景'], ['border', '边框'], ['label', '前景文字'], ['control', '控件强调色'],
  ['control-bg', '控件背景'], ['control-text', '控件文字'],
];
const screenFields: [InstrumentColor, MessageKey][] = [
  ['screen-bg', '屏幕背景'], ['screen-border', '屏幕边框'], ['screen-text', '屏幕文字'],
  ['screen-muted', '轴标签与辅助文字'], ['screen-grid', '网格'], ['screen-axis', '坐标轴'], ['screen-cursor', '游标'],
];
const previewFrame = simulateScopeFrame(0, 0.2, 1, 2, '正弦波', 'CH1');

export function InstrumentAppearanceFields({ instrument, options, change, overrides = false }: {
  instrument: Instrument; options: InstrumentAppearance; change: (next: InstrumentAppearance) => void; overrides?: boolean;
}) {
  const { t } = useLanguage();
  const appearance = useAppearance();
  const display = displayFor(appearance, instrument);
  const palette = readoutPalette(appearance, instrument, display);
  const trace = traceFor(appearance, instrument);
  const channels = instrumentChannelKeys.slice(0, instrument === 'dmm' ? 2 : channelLimit(instrument));
  const waveform = instrument === 'scope' || instrument === 'generator';
  const hasReadout = !overrides || instrument !== 'scope';
  const secondDmmTrace = overrides ? '辅助曲线' : '参考曲线';

  function colorField(key: InstrumentColor, label: string) {
    return <ColorField key={key} label={label} value={instrumentColor(appearance, instrument, key)}
      change={(color) => change({ ...options, colors: { ...options.colors, [key]: color } })}
      reset={overrides && options.colors?.[key] !== undefined ? () => {
        const colors = { ...options.colors };
        delete colors[key];
        change({ ...options, colors });
      } : undefined} />;
  }

  return <>
    <div className="instrument-preview panel instrument-themed" style={instrumentCss(appearance, instrument)}>
      {hasReadout && <div className="instrument-screen">
        <div className="instrument-screen-bar"><strong>{t('显示预览')}</strong><span>{t('采集中')}</span></div>
        <Readout instrument={instrument} value="8.246" unit={instrument === 'generator' ? 'kHz' : instrument === 'scope' ? 'V/div' : 'V'} decorative />
      </div>}
      <div className="preview-channels">
        {channels.map((key, index) => <span key={key} style={{ color: instrumentColor(appearance, instrument, key) }}>
          <i />{instrument === 'dmm' ? t(index === 0 ? '趋势' : secondDmmTrace) : 'CH' + (index + 1)}
        </span>)}
      </div>
      {waveform && <div className="plot-shell preview-plot">
        <Plot mode="waveform" channels={previewFrame.map((_, index) => index < channels.length)}
          scale={0.2} scopeFrame={previewFrame} traceStyle={trace} />
      </div>}
    </div>
    {hasReadout && <fieldset className="palette-group">
      <legend>{t('读数样式')}</legend>
      {overrides && <button type="button" className="text-button" aria-pressed={options.display === undefined}
        onClick={() => change({ ...options, display: undefined })}><RotateCcw size={13} />{t('跟随主题默认')}</button>}
      <div className="display-options">
        {displayOptions.map(({ id, label }) => <button type="button" key={id} className="display-option" aria-pressed={display === id}
          onClick={() => change({ ...options, display: id })}>
          <Readout instrument={instrument} display={id} value="8.24" decorative /><span>{t(label)}</span>
        </button>)}
      </div>
      <div className="custom-colors style-colors">
        {readoutFields.filter(([key]) => display !== 'oled' || (key !== 'glow' && key !== 'inactive')).map(([key, label]) => (
          <ColorField key={display + key} label={t(label)} value={palette[key]} change={(color) => change({
            ...options, readouts: { ...options.readouts, [display]: { ...options.readouts?.[display], [key]: color } },
          })} reset={overrides && options.readouts?.[display]?.[key] !== undefined ? () => {
            const colors = { ...options.readouts?.[display] };
            delete colors[key];
            change({ ...options, readouts: { ...options.readouts, [display]: colors } });
          } : undefined} />
        ))}
      </div>
      {!overrides && <button type="button" className="text-button" onClick={() => change({
        ...options, readouts: { ...options.readouts, [display]: {} },
      })}><RotateCcw size={13} />{t('恢复当前样式配色')}</button>}
    </fieldset>}
    <fieldset className="palette-group">
      <legend>{t('仪器控件')}</legend>
      <div className="custom-colors">{[...panelFields, ...screenFields].map(([key, label]) => colorField(key, t(label)))}</div>
    </fieldset>
    <fieldset className="palette-group">
      <legend>{t('通道与曲线')}</legend>
      <label className="appearance-language trace-style">
        <span>{t('曲线样式')}</span>
        <select value={overrides ? options.trace ?? '' : trace} onChange={(event) => change({
          ...options, trace: (event.target.value || undefined) as TraceStyle | undefined,
        })}>
          {overrides && <option value="">{t('跟随主题默认')}</option>}
          <option value="line">{t('连续线')}</option><option value="dots">{t('矩形点阵')}</option>
        </select>
      </label>
      <div className="custom-colors">
        {channels.map((key, index) => colorField(key, instrument === 'dmm'
          ? t(index === 0 ? '趋势曲线' : secondDmmTrace) : 'CH' + (index + 1)))}
      </div>
    </fieldset>
  </>;
}
