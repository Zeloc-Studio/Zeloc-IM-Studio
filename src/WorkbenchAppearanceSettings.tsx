import { useState } from 'react';
import { RotateCcw, SlidersHorizontal } from 'lucide-react';
import { ColorField, displayOptions, readoutFields } from './AppearanceFields';
import { displayFor, globalColor, instrumentChannelKeys, instrumentColor, useAppearance } from './appearance';
import type { Display } from './appearance';
import { ChartStyleFields } from './ChartStyle';
import { Plot } from './Plot';
import { Readout } from './Readout';
import { simulateScopeFrame } from './engine';
import { useLanguage } from './i18n';
import type { MessageKey } from './i18n';
import { widgetTypes } from './workbench';
import { workbenchChartColors, workbenchChartCss, workbenchChartStyle, workbenchChartTypes, workbenchIndicatorColors,
  workbenchLayoutColor, workbenchLayoutColors, workbenchLayoutCss, workbenchRangeColors, workbenchReadoutPalette,
  workbenchWidgetColor, workbenchWidgetColors, workbenchWidgetCss, workbenchWidgetTypes } from './workbenchAppearance';
import type { WorkbenchAppearance, WorkbenchChartType, WorkbenchWidgetType } from './workbenchAppearance';

const layoutFields: [keyof typeof workbenchLayoutColors, MessageKey][] = [
  ['canvas', '画布背景'], ['grid', '画布网格颜色'], ['sidebar', '工作台列表背景'], ['inspector', '控件属性背景'],
  ['status', '状态栏背景'], ['toolbar', '工具栏底色'], ['text', '前景文字'], ['muted', '次要文字'], ['line', '边框'], ['accent', '强调色'],
];
const widgetFields: [keyof typeof workbenchWidgetColors, MessageKey][] = [
  ['background', '控件底色'], ['title', '控件标题'], ['detail', '控件辅助文字'], ['line', '控件内分隔线'],
  ['corner', '控件装饰线颜色'], ['selected', '选中装饰线颜色'], ['button-bg', '属性按钮背景'], ['button-text', '属性按钮图标'],
];
type ChartChannel = 'a' | 'b' | 'c' | 'd';
type ChartSurface = Exclude<keyof typeof workbenchChartColors, ChartChannel>;
const chartFields: [ChartSurface, MessageKey][] = [
  ['screen-bg', '屏幕背景'], ['screen-border', '屏幕边框'], ['screen-text', '屏幕文字'], ['screen-muted', '轴标签与辅助文字'],
  ['screen-grid', '网格'], ['screen-axis', '坐标轴'], ['screen-cursor', '游标'],
];
const rangeFields: [keyof typeof workbenchRangeColors, MessageKey][] = [
  ['track', '量程条背景'], ['border', '量程条刻度与边框'], ['fill', '量程条填充'], ['overload', '超量程颜色'],
];
const waveformColors = ['a', 'b', 'c', 'd'] as const;
const previewFrame = simulateScopeFrame(0, 0.2, 1, 2, '正弦波', 'CH1');
const previewTrend = { unit: 'V', points: Array.from({ length: 61 }, (_, index) => ({ time: index * 1000, value: 5 + .2 * Math.sin(index / 6) })) };

export function WorkbenchAppearanceSettings({ change }: { change: (options: WorkbenchAppearance) => void }) {
  const { t } = useLanguage();
  const appearance = useAppearance();
  const options = appearance.workbench ?? {};
  const [section, setSection] = useState<'layout' | 'widgets' | 'charts'>('layout');
  const [widget, setWidget] = useState<WorkbenchWidgetType>('all');
  const [chart, setChart] = useState<WorkbenchChartType>('analysis');
  const number = options.number ?? {};
  const display = number.display ?? displayFor(appearance, 'dmm');
  const readout = workbenchReadoutPalette(appearance, 'dmm', display);
  const chartOptions = options.charts?.[chart] ?? {};
  const chartStyle = workbenchChartStyle(appearance, chart, chart === 'waveform' ? 'scope' : undefined);
  const widgetPreview = section === 'charts' ? chart : section === 'widgets' ? widget : 'all';
  const chartInstrument = chart === 'waveform' ? 'scope' : 'dmm';
  function changeChartColor(key: keyof typeof workbenchChartColors, value: string) {
    change({ ...options, charts: { ...options.charts, [chart]: { ...chartOptions, colors: { ...chartOptions.colors, [key]: value } } } });
  }

  return <div className="appearance-body">
    <div className="segmented settings-sections workbench-settings-sections" role="group" aria-label={t('工作台外观')}>
      <button type="button" aria-pressed={section === 'layout'} onClick={() => setSection('layout')}>{t('页面与画布')}</button>
      <button type="button" aria-pressed={section === 'widgets'} onClick={() => setSection('widgets')}>{t('工作台控件')}</button>
      <button type="button" aria-pressed={section === 'charts'} onClick={() => setSection('charts')}>{t('图表外观')}</button>
    </div>
    <div className="workbench-preview" data-section={section} style={workbenchLayoutCss(appearance)} aria-hidden="true">
      <div className="workspace">
        {section === 'layout' && <div className="workbench-preview-toolbar" />}
        <div className="panel dashboard-widget instrument-themed" data-widget-selected="true"
          style={{ ...workbenchWidgetCss(appearance, widgetPreview, section === 'charts' ? chartInstrument : 'dmm'),
            ...(section === 'charts' ? workbenchChartCss(appearance, chart) : undefined) }}>
          <div className="dashboard-widget-header">
            <div className="dashboard-widget-identity"><h2>{t(widgetPreview === 'all' ? '显示预览' : widgetTypes[widgetPreview].label)}</h2>
              <p>{t('实时读数')}</p></div>
            <div className="dashboard-widget-actions"><span className="icon-button"><SlidersHorizontal size={14} /></span></div>
          </div>
          {section === 'charts' ? <div className="plot-shell preview-plot widget-plot">
            {chart === 'waveform' ? <Plot mode="waveform" channels={[true, true, true, true]} scale={0.2} scopeFrame={previewFrame} traceStyle={chartStyle} />
              : <Plot mode="trend" channels={[true]} scale={1} trend={previewTrend} traceStyle={chartStyle} />}
          </div> : widgetPreview === 'indicator' ? <div className="workbench-preview-indicator">
            <span className="widget-indicator" data-on="true">{t('已开启')}</span><span className="widget-indicator">{t('已关闭')}</span>
          </div> : <>
            <Readout value="8.246" unit="V" instrument="dmm" workbench decorative />
            <div className="widget-range"><div className="widget-range-track"><i className="widget-range-fill" style={{ width: '82.46%' }} /></div></div>
          </>}
        </div>
      </div>
      {section === 'layout' && <><div className="workbench-preview-rail" /><div className="workbench-statusbar workbench-preview-status" /></>}
    </div>

    {section === 'layout' && <>
      <fieldset className="palette-group"><legend>{t('页面与画布')}</legend>
        <div className="custom-colors">
          {layoutFields.map(([key, label]) => <ColorField key={key} label={t(label)} value={workbenchLayoutColor(appearance, key)}
            change={(value) => change({ ...options, layout: { ...options.layout, [key]: value } })} />)}
        </div>
      </fieldset>
      <fieldset className="palette-group"><legend>{t('页面样式')}</legend>
        <div className="tool-fields">
          <label>{t('画布网格样式')}<select value={options.grid ?? 'dots'} onChange={(event) => change({ ...options, grid: event.target.value as WorkbenchAppearance['grid'] })}>
            <option value="dots">{t('网点')}</option><option value="lines">{t('方格')}</option><option value="none">{t('无')}</option>
          </select></label>
          <label>{t('控件内边距')}<select value={options.density ?? 'normal'} onChange={(event) => change({ ...options, density: event.target.value as WorkbenchAppearance['density'] })}>
            <option value="normal">{t('标准')}</option><option value="compact">{t('紧凑')}</option>
          </select></label>
        </div>
      </fieldset>
    </>}

    {section === 'widgets' && <>
      <fieldset className="palette-group"><legend>{t('控件配色')}</legend>
        <div className="tool-fields"><label>{t('控件类型')}<select value={widget} onChange={(event) => setWidget(event.target.value as WorkbenchWidgetType)}>
          {workbenchWidgetTypes.map((type) => <option key={type} value={type}>{t(type === 'all' ? '通用控件' : widgetTypes[type].label)}</option>)}
        </select></label></div>
        <div className="custom-colors style-colors">
          {widgetFields.map(([key, label]) => <ColorField key={widget + key} label={t(label)} value={workbenchWidgetColor(appearance, widget, key)}
            change={(value) => change({ ...options, widgets: { ...options.widgets, [widget]: { ...options.widgets?.[widget], [key]: value } } })} />)}
        </div>
        <button type="button" className="text-button" onClick={() => {
          const widgets = { ...options.widgets };
          delete widgets[widget];
          change({ ...options, widgets });
        }}><RotateCcw size={13} />{t('恢复此类控件配色')}</button>
      </fieldset>
      {widget === 'number' && <>
        <fieldset className="palette-group"><legend>{t('读数样式')}</legend>
          <div className="tool-fields"><label>{t('读数样式')}<select value={number.display ?? ''} onChange={(event) =>
            change({ ...options, number: { ...number, display: (event.target.value || undefined) as Display | undefined } })}>
            <option value="">{t('跟随仪器')}</option>
            {displayOptions.map(({ id, label }) => <option key={id} value={id}>{t(label)}</option>)}
          </select></label></div>
          <div className="custom-colors style-colors">
            {readoutFields.filter(([key]) => display !== 'oled' || (key !== 'glow' && key !== 'inactive')).map(([key, label]) =>
              <ColorField key={display + key} label={t(label)} value={readout[key]} change={(value) => change({ ...options, number: {
                ...number, readouts: { ...number.readouts, [display]: { ...number.readouts?.[display], [key]: value } },
              } })} />)}
          </div>
        </fieldset>
        <fieldset className="palette-group"><legend>{t('量程条')}</legend>
          <div className="custom-colors">
            {rangeFields.map(([key, label]) => <ColorField key={key} label={t(label)} value={number.range?.[key]
              ?? (key === 'fill' ? instrumentColor(appearance, 'dmm', 'ch1') : globalColor(appearance, workbenchRangeColors[key]))}
              change={(value) => change({ ...options, number: { ...number, range: { ...number.range, [key]: value } } })} />)}
          </div>
        </fieldset>
      </>}
      {widget === 'indicator' && <fieldset className="palette-group"><legend>{t('状态指示')}</legend>
        <div className="custom-colors">
          {(['on', 'off'] as const).map((key) => <ColorField key={key} label={t(key === 'on' ? '已开启' : '已关闭')}
            value={options.indicator?.[key] ?? globalColor(appearance, workbenchIndicatorColors[key])}
            change={(value) => change({ ...options, indicator: { ...options.indicator, [key]: value } })} />)}
        </div>
      </fieldset>}
    </>}

    {section === 'charts' && <fieldset className="palette-group"><legend>{t('图表外观')}</legend>
      <div className="tool-fields"><label>{t('图表类型')}<select value={chart} onChange={(event) => setChart(event.target.value as WorkbenchChartType)}>
        {workbenchChartTypes.map((type) => <option key={type} value={type}>{t(widgetTypes[type].label)}</option>)}
      </select></label></div>
      <div className="custom-colors style-colors">
        {chartFields.map(([key, label]) => <ColorField key={chart + key} label={t(label)}
          value={chartOptions.colors?.[key] ?? instrumentColor(appearance, chartInstrument, key)}
          change={(value) => changeChartColor(key, value)} />)}
        {(chart === 'waveform' ? waveformColors : waveformColors.slice(0, 1)).map((key, index) =>
          <ColorField key={chart + key} label={chart === 'waveform' ? 'CH' + (index + 1) : t('主曲线')}
            value={chartOptions.colors?.[key] ?? instrumentColor(appearance, chartInstrument, instrumentChannelKeys[index])}
            change={(value) => changeChartColor(key, value)} />)}
      </div>
      <ChartStyleFields current={chartStyle} change={(patch) => change({ ...options, charts: { ...options.charts,
        [chart]: { ...chartOptions, trace: { ...chartOptions.trace, ...patch } },
      } })} inline label={t('默认曲线样式')} />
      <button type="button" className="text-button" onClick={() => {
        const charts = { ...options.charts };
        delete charts[chart];
        change({ ...options, charts });
      }}><RotateCcw size={13} />{t('恢复此类图表外观')}</button>
    </fieldset>}
  </div>;
}
