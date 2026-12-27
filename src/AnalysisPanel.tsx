import { tableCsv } from './records';
import { supplyFields } from './supplyTrend';
import { WavePeaks } from './WavePeaksView';
import { drawPeakLabels } from './wavePeaks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BarChart3, Download, Upload } from 'lucide-react';
import { instrumentCss, traceFor, useAppearance } from './appearance';
import type { TraceStyle } from './appearance';
import { environmentLabels } from './recordEnvironment';
import { analysisUnit, analysisViews as views, compatibleDifference, csvField, defaultAnalysis, processSamples, sampleHistogram, samplesAfter, summarize, updatedAt } from './analysis';
import { ClearChartButton, useChartCutoff } from './ChartData';
import type { ReactNode, RefObject } from 'react';
import type { AnalysisSettings, AnalysisView, SamplePoint, SampleTable } from './analysis';
import { importSamples } from './importSamples';
import { useLanguage } from './i18n';
import { downloadFile } from './model';
import { AgingFit } from './AgingFit';
import { ChartStyleButton, ChartStyleControls, useChartStyle } from './ChartStyle';
import { drawChartTraces } from './chartTrace';
import { chartFont, drawHorizontalTickLabels, tickPrecision } from './chartPresentation';
import type { ChartStyle, ChartTrace } from './chartTrace';
import type { MathSeries } from './mathData';
import { usePublishedMathColumns, usePublishedMathSource } from './MathSources';
import type { MathColumn } from './MathSources';
import { workbenchChartStyle } from './workbenchAppearance';
import { useChartCursor, useChartCursorLayer, useChartSize } from './chartCursor';
import { visibleTimeWindow, zoomTimeWindow, type TimeWindow } from './chartWindow';
import { formatPhysicalMeterDisplay } from './widgetData';
import { amplitudeSpectrum, fftPointCounts, curveSpectrumInput, spectrumWindows } from './spectrum';
import type { SpectrumWindow } from './spectrum';

interface Props {
  live: SampleTable;
  saved?: SampleTable[];
  meterStyle?: boolean;
  settings?: AnalysisSettings;
  changeSettings?: (settings: AnalysisSettings) => void;
  chartKey?: string;
  curve?: { id: string; chartKey: string; liveColumn: number; liveSecond?: number; missingLiveSource: boolean;
    liveColumns: Omit<MathColumn, 'label'>[]; selectLiveColumn: (column: number) => void;
    selectLiveSecond: (column: number) => void; instrumentControls: (column: number) => ReactNode };
  controlsHost?: HTMLElement | null;
  deviceTrend?: { chartKey: string; acquisition: ReactNode; tools?: (table: SampleTable) => ReactNode; instrument: 'supply' | 'dmm' };
  saveToRecords?: (table: SampleTable) => void;
  timeAxis?: boolean;
  fixedSource?: boolean;
  engineeringUnits?: boolean;
  meterRangeReference?: number;
}

export type ChartSeries = {
  label: string; points: SamplePoint[]; color: string; axis?: 'right';
  // 独立缩放时沿用原值读数，游标圆点仍跟随缩放后的绘图坐标。
  unit?: string; samples?: SamplePoint[];
};

const defaultFft: NonNullable<AnalysisSettings['fft']> = { size: 0, window: 'hann', removeDc: true };
const noComparisonColumns: string[] = [];

export function AnalysisPanel({ live: input, saved = [], meterStyle = false, settings, changeSettings, chartKey, curve, controlsHost, deviceTrend,
  saveToRecords, timeAxis, fixedSource, engineeringUnits, meterRangeReference }: Props) {
  const { t } = useLanguage();
  const appearance = useAppearance();
  const supply = deviceTrend?.instrument === 'supply';
  const instrument = deviceTrend?.instrument ?? (meterStyle ? 'dmm' : undefined);
  // 电源的右轴独立于 XY 分析的第二列。主曲线改变时可以交换左右轴。
  const [rightColumn, setRightColumn] = useState(1);
  const [imported, setImported] = useState<SampleTable[]>([]);
  const [fileSettings, setFileSettings] = useState<AnalysisSettings>();
  const [localSettings, setLocalSettings] = useState(defaultAnalysis);
  const [error, setError] = useState(false);
  const [showAging, setShowAging] = useState(false);
  const [chartTab, setChartTab] = useState<'trend' | 'analysis' | 'fft'>('trend');
  const { cutoff, clear } = useChartCutoff(curve?.chartKey ?? deviceTrend?.chartKey);
  const live = useMemo(() => samplesAfter(input, cutoff), [input, cutoff]);
  const [hiddenSource, setHiddenSource] = useState<string>();
  const config = fileSettings ?? settings ?? localSettings;
  const { view, column, second, from, to, filter, windowSize, lower, upper, temperatureColumn,
    referenceTemperature, temperatureCoefficient, temperatureShift } = config;
  const operation = config.operation ?? (view === 'difference' || view === 'ratio' ? view : 'trend');
  const source = fixedSource ? 'live' : config.source;

  function update(patch: Partial<AnalysisSettings>) {
    (fileSettings ? setFileSettings : changeSettings ?? setLocalSettings)({ ...config, ...patch });
  }

  const recordings = saved.map((table, index) => ({ value: 'saved:' + (table.id ?? index), table }));
  const recording = recordings.find((entry) => entry.value === source);
  const loaded = source.startsWith('file:') ? imported[Number(source.slice(5))] : recording?.table;
  const unavailable = source !== 'live' && !loaded;
  const hidden = !!loaded && hiddenSource === source;
  // 旧记录、已移除记录与切换环境后不可用的绑定均保持空白，禁止自动改看实时列。
  const data = useMemo<SampleTable>(() => unavailable ? { name: t('来源已不可用'), columns: [], rows: [] }
    : hidden && loaded ? { ...loaded, rows: [], timestamps: [], offsetsSeconds: [] }
    : loaded ?? live, [hidden, loaded, live, unavailable, t]);
  const liveCurve = data === live ? curve : undefined;
  const missingLiveSource = unavailable || !!liveCurve && (liveCurve.missingLiveSource || !data.columns.length);
  const missingLiveSecond = needsSecond(config) && liveCurve?.liveSecond === -1;
  const selectedColumn = curve && data === live && curve.liveColumn >= 0 ? curve.liveColumn : column;
  const a = Math.max(0, Math.min(selectedColumn, data.columns.length - 1));
  const b = Math.max(0, Math.min(liveCurve?.liveSecond ?? second, data.columns.length - 1));
  const needsPair = needsSecond(config);
  const timeView = view !== 'histogram' && view !== 'xy';
  const low = lower === '' ? -Infinity : Number(lower);
  const high = upper === '' ? Infinity : Number(upper);
  const commonCurve = !!(curve || deviceTrend);
  const processed = commonCurve && (view !== 'trend' || operation !== 'trend' || filter !== 'raw');
  const unit = analysisUnit(data, operation, a, b);
  const rawUnit = analysisUnit(data, 'trend', a, 0);
  const rightResultAxis = operation === 'ratio' || unit !== rawUnit;
  const engineeringDisplay = engineeringUnits && data === live;
  const incompatible = operation === 'difference' && !compatibleDifference(data, a, b);
  const columns = useMemo(() => missingLiveSource ? [] : data.columns.map((label, index): MathColumn => ({
    label, ...(liveCurve?.liveColumns[index] ?? { channel: 'column:' + index }),
  })), [liveCurve?.liveColumns, data.columns, missingLiveSource]);
  const boundTemperature = liveCurve && config.temperatureSourceKey
    ? columns.findIndex(({ channel }) => channel === config.temperatureSourceKey) : temperatureColumn;
  const missingTemperature = filter === 'temperature' && (boundTemperature < 0 || boundTemperature >= data.columns.length);
  const points = useMemo(() => missingLiveSource || missingLiveSecond || missingTemperature ? []
    : processSamples(data, { ...config, column: a, second: b, temperatureColumn: boundTemperature }),
  [data, config, a, b, boundTemperature, missingLiveSource, missingLiveSecond, missingTemperature]);
  const comparisonColumns = config.comparisonColumns ?? noComparisonColumns;
  const rawSeries = useMemo<ChartSeries[]>(() => {
    if (!commonCurve || missingLiveSource) return [];
    const raw = { ...defaultAnalysis, from, to };
    const primary = { label: data.columns[a] ?? '', color: 'a', points: processSamples(data, { ...raw, column: a }) };
    if (supply && rightColumn >= 0 && rightColumn < columns.length && rightColumn !== a) {
      return [primary, { label: data.columns[rightColumn], color: 'c', axis:'right',
        unit: analysisUnit(data,'trend',rightColumn,0), points: processSamples(data, { ...raw, column:rightColumn }) }];
    }
    const selected = comparisonColumns.flatMap((key, slot) => {
      const index = columns.findIndex(({ channel }) => channel === key);
      if (index < 0 || index === a || analysisUnit(data, 'trend', index, 0) !== rawUnit) return [];
      return [{ label: columns[index].label, color: ['c', 'd', 'e'][slot], points: processSamples(data, { ...raw, column: index }) }];
    });
    return [primary, ...selected];
  }, [commonCurve, missingLiveSource, comparisonColumns, columns, data, a, rawUnit, from, to, supply, rightColumn]);
  // 切回趋势时保留用户参数，但不再计算频谱。
  const fft = commonCurve && chartTab === 'fft' ? config.fft ?? defaultFft : undefined;
  const inputFft = useMemo(() => {
    if (!fft || !rawSeries.length) return;
    const end = to ? Math.min(data.rows.length, Math.floor(Number(to))) : data.rows.length;
    const updated = data[updatedAt];
    return curveSpectrumInput(rawSeries[0].points, data.timestamps, fft.size, end,
      updated ? time => updated(a, time) : undefined);
  }, [fft, rawSeries, data, a, to]);
  const capture = inputFft?.issue === undefined ? inputFft : undefined;
  const spectrum = useMemo(() => fft && capture
    ? amplitudeSpectrum(capture.samples, capture.intervalSeconds, fft.window, fft.removeDc, fft.size) : undefined,
    [fft, capture]);
  const maximumHz = Number(fft?.maximumHz);
  const spectrumPoints = useMemo(() => spectrum && maximumHz > 0
    ? spectrum.filter(({ x }) => x <= maximumHz) : spectrum, [spectrum, maximumHz]);
  const peak = spectrumPoints?.reduce<SamplePoint | undefined>((best, p) =>
    p.x > 0 && p.value > (best?.value ?? 0) ? p : best, undefined);
  const spectrumReady = spectrumPoints && spectrumPoints.length > 1;
  const fftIssue = !inputFft || inputFft.issue === 'short' ? '请连续采集至少 8 个有效读数，或扩大分析范围。'
    : inputFft.issue === 'missingTime' ? '缺少采样时间，请选择含时间列的记录。'
    : inputFft.issue === 'interrupted' ? '采样中断或间隔变化过大，请继续采集或选择一段稳定的数据。'
    : '频率上限低于首个非零频点。';

  const curveData = useMemo(() => {
    if (!curve || missingLiveSource) return {};
    const outputs: Record<string, MathSeries> = {};
    columns.forEach(({ channel, legacyChannel }, column) => {
      const settings = { ...defaultAnalysis, column, from, to };
      const series = { environment: data.environment, points: processSamples(data, settings), timestamps: data.timestamps,
        archived: !!loaded, elapsed: !!data.offsetsSeconds,
        unit: analysisUnit(data, 'trend', column, 0) };
      outputs[channel] = series;
      if (legacyChannel) outputs[legacyChannel] = series;
      if (column === a) outputs[''] = series;
    });
    return outputs;
  }, [!!curve, !!loaded, data, columns, a, from, to, missingLiveSource]);
  usePublishedMathSource(curve?.id, curveData);
  usePublishedMathColumns(curve?.id, columns);
  const stats = summarize(points);
  const hits = low <= high ? points.filter(({ value }) => value < low || value > high).length : 0;
  const timeOrigin = (commonCurve || timeAxis) ? data.timestamps?.[0] : undefined;
  const xUnit = view === 'xy' ? analysisUnit(data, 'trend', b, 0) : timeView && timeOrigin !== undefined ? 's' : undefined;
  // 沿用旧版各通道、各物理量的曲线样式。清除时间独立按通道共享。
  const styleKey = deviceTrend && data === live
    ? deviceTrend.chartKey + (supply ? ':' + supplyFields[a] : '') : chartKey;
  const traceStyle = curve ? workbenchChartStyle(appearance, 'analysis') : instrument ? traceFor(appearance, instrument) : undefined;
  const label = data.columns[a] ?? '';
  const rawChart = useMemo(() => rawSeries.map((trace) => ({
    ...trace, points: timeCoordinates(trace.points, data.timestamps, timeOrigin),
  })), [rawSeries, data.timestamps, timeOrigin]);
  const chartPoints = useMemo(() => timeCoordinates(points, data.timestamps, timeView ? timeOrigin : undefined),
    [points, data.timestamps, timeOrigin, timeView]);
  const resultLabel = view === 'xy' ? 'XY' : view === 'histogram' ? t('直方图')
    : operation !== 'trend' ? t(views[operation]) : filter === 'average' ? t('移动平均')
    : filter === 'outliers' ? t('滤除异常值') : filter === 'temperature' ? t('温度补偿') : label;
  const resultSeries = useMemo<ChartSeries[]>(() => [{
    label: resultLabel, color: processed ? 'b' : 'a', points: chartPoints,
  }], [resultLabel, processed, chartPoints]);
  const originalLabel = t('原始曲线');
  const processedLabel = t('处理结果');
  const overlayResult = processed && timeView && !missingLiveSource && !missingLiveSecond && !missingTemperature && !incompatible;
  const trendSeries = useMemo<ChartSeries[]>(() => overlayResult
    ? [{ ...rawChart[0], label: originalLabel + ' · ' + rawChart[0]?.label }, ...rawChart.slice(1), {
      ...resultSeries[0], label: processedLabel + ' · ' + resultLabel, axis: rightResultAxis ? 'right' : undefined,
    }]
    : rawChart,
  [overlayResult, rawChart, originalLabel, processedLabel, resultSeries, resultLabel, rightResultAxis]);
  const activeTab = (chartTab === 'analysis' && timeView) || (chartTab === 'fft' && !fft) ? 'trend' : chartTab;

  function formatStatistic(value: number, precision: number) {
    if (!engineeringDisplay || rightResultAxis) return value.toPrecision(precision);
    return formatReading(value, unit, precision, meterRangeReference);
  }
  function changeSource(next: string) {
    setHiddenSource(undefined);
    setChartTab('trend');
    const nextSettings = { ...defaultAnalysis, source: next };
    if (next.startsWith('file:')) {
      setFileSettings(nextSettings);
      return;
    }
    setFileSettings(undefined);
    if (next !== (settings ?? localSettings).source) (changeSettings ?? setLocalSettings)(nextSettings);
  }

  function changeColumn(next: number) {
    if (curve && data === live) curve.selectLiveColumn(next);
    else {
      if (supply && next === rightColumn) setRightColumn(a);
      update({ column: next, ...(supply && next === b ? {second:a} : {}) });
    }
  }

  function selectSecond(next: number) {
    if (liveCurve) liveCurve.selectLiveSecond(next);
    else update({ second: next });
  }

  function supplySelection(): SampleTable {
    // 同窗导出保留原始三列，处理结果追加独立列，缺失值对齐原时间戳。
    const start = Math.max(0, Math.floor(Number(from) || 1) - 1);
    const end = to === '' ? data.rows.length : Math.max(0, Math.floor(Number(to)));
    const byIndex = new Map(points.map(({index,value}) => [index,value]));
    return { ...data, timestamps:data.timestamps?.slice(start,end),
      columns:processed ? [...data.columns, label + ' · ' + resultLabel] : data.columns,
      units:processed ? [...(data.units ?? []),unit] : data.units,
      rows:data.rows.slice(start,end).map((row,i)=>processed ? [...row,byIndex.get(start+i+1) ?? null] : row) };
  }

  function exportCsv() {
    if (supply && timeView) {
      downloadFile('labdeck-supply.csv','\uFEFF' + tableCsv(supplySelection()),'text/csv;charset=utf-8');
      return;
    }
    let rows = chartPoints.map((point) => [point.index, point.x, point.value].join(','));
    if (timeView && timeOrigin !== undefined && data.timestamps) {
      const start = Math.max(0, Math.floor(Number(from) || 1) - 1);
      const end = to === '' ? data.rows.length : Math.max(0, Math.floor(Number(to)));
      const byIndex = new Map(points.map(({ index, value }) => [index, value]));
      // Empty cells preserve sampling gaps when exported data is imported again.
      rows = data.timestamps.slice(start, end).map((time, index) => {
        const sample = start + index + 1;
        return [sample, (time - timeOrigin) / 1000, byIndex.get(sample) ?? ''].join(',');
      });
    }
    const header = ['sample', view === 'xy' ? data.columns[b] : xUnit ? 'time_s' : 'x', unit ? 'value (' + unit + ')' : 'value'];
    downloadFile('labdeck-analysis.csv', '\uFEFF' + [...header, 'environment'].map(csvField).join(',') + '\n' + rows.map(row => row + ',' + (data.environment ?? 'unknown')).join('\n'), 'text/csv;charset=utf-8');
  }

  function saveSelection() {
    if (!saveToRecords) return;
    if (!curve) {
      saveToRecords(supply && timeView ? supplySelection() : data);
      return;
    }
    const start = Math.max(0, Math.floor(Number(from) || 1) - 1);
    const end = to === '' ? data.rows.length : Math.max(0, Math.floor(Number(to)));
    const selected = [...new Set([a, ...(needsPair && !missingLiveSecond ? [b] : []),
      ...comparisonColumns.map((key) => columns.findIndex(({ channel }) => channel === key))])].filter((index) => index >= 0);
    saveToRecords({ environment: data.environment, name: data.name + ' · ' + label, columns: selected.map((index) => data.columns[index]),
      units: selected.map((index) => analysisUnit(data, 'trend', index, 0)),
      rows: data.rows.slice(start, end).map((row) => selected.map((index) => row[index] ?? null)),
      timestamps: data.timestamps?.slice(start, end), offsetsSeconds: data.offsetsSeconds?.slice(start, end) });
  }

  const importControl = <label className="button file-button"><Upload size={14} />{t('导入数据')}
    <input type="file" aria-label={t('导入数据')} accept=".csv,.tsv,.xlsx,.xls,text/csv,text/tab-separated-values"
      onChange={async (event) => {
        const input = event.currentTarget;
        const file = input.files?.[0];
        input.value = '';
        if (!file) return;
        try {
          const tables = await importSamples(file);
          if (!tables.length) { setError(true); return; }
          setImported(tables.map(table => ({ ...table, environment: table.environment ?? 'unknown' })));
          changeSource('file:0');
          setError(false);
        } catch { setError(true); }
      }} />
  </label>;

  const emptySource = unavailable ? t('记录不在当前环境或已移除，请重新选择来源。') : t(data.columns.length ? '来源已不可用' : '工作台没有实时数据源');
  const sourceFields = deviceTrend && fixedSource && data.columns.length < 2 ? null : <div className="tool-fields">
    {!fixedSource && <label>{t('数据源')}<select value={source} onChange={(event) => changeSource(event.target.value)}>
      {unavailable && <option value={source} disabled>{t('来源已不可用')}</option>}
      <option value="live">{live.name}</option>
      {imported.map((table, index) => <option key={'file:' + index} value={'file:' + index}>{t(environmentLabels[table.environment ?? 'unknown'])} · {table.name}</option>)}
      {recordings.map(({ value, table }) => <option key={value} value={value}>{t(environmentLabels[table.environment ?? 'unknown'])} · {table.name}</option>)}
    </select></label>}
    {(!deviceTrend || data.columns.length > 1) && <label>{supply && (timeView || fft) ? t('主曲线') : view === 'xy' ? 'Y' : needsPair ? 'A' : t('数据项')}
      <select value={missingLiveSource ? '' : a} onChange={(event) => changeColumn(Number(event.target.value))}>
        {missingLiveSource && <option value="" disabled>{emptySource}</option>}
        {data.columns.map((name, index) => <option key={index} value={index}>{name}</option>)}
      </select>
    </label>}
    {supply && !fft && activeTab === 'trend' && <label>{t('同窗曲线')} · {t('右轴')}
      <select value={rightColumn} onChange={event=>setRightColumn(Number(event.target.value))}>
        <option value={-1}>{t('无')}</option>
        {data.columns.map((name,index)=>index!==a && <option key={index} value={index}>{name}</option>)}
      </select>
    </label>}
  </div>;
  const rangeFields = <>
    <label>{t('起始点')}<input type="number" min={1} placeholder="1" value={from} onChange={(event) => update({ from: event.target.value })} /></label>
    <label>{t('结束点')}<input type="number" min={1} placeholder={String(data.rows.length)} value={to} onChange={(event) => update({ to: event.target.value })} /></label>
    {(from || to) && <button type="button" className="button" onClick={() => update({ from: '', to: '' })}>{t('使用全部样本')}</button>}
  </>;
  const viewFields = <div className="tool-fields">
    <label>{t('图表视图')}<select value={view} onChange={(event) => {
      const next = event.target.value as AnalysisView;
      update({ view: next, operation: undefined });
      if (commonCurve) setChartTab(next === 'xy' || next === 'histogram' ? 'analysis' : 'trend');
    }}>
      {Object.entries(views).filter(([id]) => !deviceTrend || id === 'trend' || id === 'histogram' || (supply && id === 'xy'))
        .map(([id, name]) => <option key={id} value={id}
        disabled={!['trend', 'histogram'].includes(id) && data.columns.length < 2}>{name === 'XY' ? name : t(name)}</option>)}
    </select></label>
    {needsPair && <label>{view === 'xy' ? 'X' : 'B'}<select value={missingLiveSecond ? '' : b} onChange={(event) => selectSecond(Number(event.target.value))}>
      {missingLiveSecond && <option value="" disabled>{t('来源已不可用')}</option>}
      {data.columns.map((name, index) => <option key={index} value={index}>{name}</option>)}
    </select></label>}
    {rangeFields}
  </div>;
  const analysisFields = <>
    {viewFields}
    <div className="tool-fields">
      <label>{t('数据处理')}<select value={filter} onChange={(event) => {
        update({ filter: event.target.value });
        if (commonCurve) setChartTab(timeView ? 'trend' : 'analysis');
      }}>
        <option value="raw">{t('原始数据')}</option><option value="average">{t('移动平均')}</option><option value="outliers">{t('滤除异常值')} (3σ)</option>
        {!deviceTrend && <option value="temperature" disabled={data.columns.length < 2}>{t('温度补偿')}</option>}
      </select></label>
      {filter === 'average' && <label>{t('窗口长度')}<input type="number" min={1} max={100} value={windowSize} onChange={(event) => update({ windowSize: Number(event.target.value) })} /></label>}
      <label>{t('下限')}<input type="number" step="any" placeholder="—" value={lower} onChange={(event) => update({ lower: event.target.value })} /></label>
      <label>{t('上限')}<input type="number" step="any" placeholder="—" value={upper} onChange={(event) => update({ upper: event.target.value })} /></label>
    </div>
    {filter === 'temperature' && <div className="tool-fields">
      <label>{t('温度列')} (°C)<select value={missingTemperature ? '' : boundTemperature} onChange={(event) => {
        const index = Number(event.target.value);
        update({ temperatureColumn: index, temperatureSourceKey: liveCurve ? columns[index]?.channel : undefined });
      }}>
        {missingTemperature && <option value="" disabled>{t('来源已不可用')}</option>}
        {data.columns.map((name, index) => <option key={index} value={index}>{name}</option>)}
      </select></label>
      <label>{t('参考温度')} (°C)<input type="number" step="any" value={referenceTemperature} onChange={(event) => update({ referenceTemperature: Number(event.target.value) })} /></label>
      <label>{t('温度系数')} (ppm/°C)<input type="number" step="any" value={temperatureCoefficient} onChange={(event) => update({ temperatureCoefficient: Number(event.target.value) })} /></label>
      <label>{t('温度列偏移')}<input type="number" step={1} value={temperatureShift} onChange={(event) => update({ temperatureShift: Math.trunc(Number(event.target.value)) })} /></label>
    </div>}
    {incompatible && <p className="form-error" role="status">{t('减法的两个输入须使用相同单位。')}</p>}
    {curve && renderComparisonFields()}
  </>;
  const fftFields = fft && <>
    <div className="tool-fields">
      <label>{t('FFT 点数')}<select value={fft.size} onChange={(event) => update({ fft: { ...fft, size: Number(event.target.value) } })}>
        <option value={0}>{t('自动')}</option>
        {fftPointCounts.map((count) => <option key={count} value={count}>{count}</option>)}
      </select></label>
      <label>{t('窗函数')}<select value={fft.window} onChange={(event) => update({ fft: { ...fft, window: event.target.value as SpectrumWindow } })}>
        {Object.entries(spectrumWindows).map(([id, name]) => <option key={id} value={id}>{t(name)}</option>)}
      </select></label>
      <label>{t('最高显示频率')} (Hz)<input type="number" min={0} step="any" value={fft.maximumHz ?? ''}
        placeholder={spectrum?.at(-1)?.x.toPrecision(5)} onChange={(event) => update({ fft: { ...fft, maximumHz: event.target.value } })} /></label>
      <label className="sequence-check"><input type="checkbox" checked={fft.removeDc}
        onChange={(event) => update({ fft: { ...fft, removeDc: event.target.checked } })} />{t('去直流')}</label>
      {fft.maximumHz && <button className="button" type="button"
        onClick={() => update({ fft: { ...fft, maximumHz: '' } })}>{t('重置频率上限')}</button>}
      {rangeFields}
    </div>
    <p className="muted">{t('FFT 使用主曲线的原始读数。')}
      {capture?.truncated && ' ' + t('已跳过中断前的数据。')}
      {capture?.resampled && ' ' + t('已按时间戳线性重采样，频谱仅供估算。')}</p>
  </>;
  const hz = (n: number) => Number(n.toPrecision(5)) + ' Hz';
  const fftStats = capture && spectrum && <><div className="analysis-stats">
    <div><span>{t('分析区间')}</span><strong>{capture.from} – {capture.to}</strong></div>
    <div><span>{t('样本数')} / FFT</span><strong>{capture.samples.length} / {(spectrum.length - 1) * 2}</strong></div>
    <div><span>{t('估算采样率')}</span><strong>{Number((1 / capture.intervalSeconds).toPrecision(5))} Sa/s</strong></div>
    <div><span>{t('频点间隔')}</span><strong>{hz(spectrum[1].x)}</strong></div>
    <div><span>{t('频率上限')}</span><strong>{hz(spectrum[spectrum.length - 1].x)}</strong></div>
    <div><span>{t('峰值频率')}</span><strong>{peak ? hz(peak.x) : '—'}</strong></div>
    <div><span>{t('峰值幅度')}</span><strong>{peak ? engineeringDisplay
      ? formatReading(peak.value, rawUnit, 5) : Number(peak.value.toPrecision(5)) + ' ' + rawUnit : '—'}</strong></div>
  </div>
    {spectrumReady && <WavePeaks series={[{ points: spectrumPoints! }]} unit={rawUnit}
      radius={Math.ceil(2 * (spectrum.length - 1) * 2 / capture.samples.length)} />}</>;
  const statsDisplay = <div className="analysis-stats">
    <div><span>{t('样本数')}</span><strong>{points.length}</strong></div>
    {stats && <>
      <div><span>{t('最小值')}</span><strong>{formatStatistic(stats.min, 7)}</strong></div>
      <div><span>{t('最大值')}</span><strong>{formatStatistic(stats.max, 7)}</strong></div>
      <div><span>{t('平均值')}</span><strong>{formatStatistic(stats.mean, 7)}</strong></div>
      <div><span>{t('标准差')}</span><strong>{formatStatistic(stats.deviation, 4)}</strong></div>
      <div><span>{t('峰峰值')}</span><strong>{formatStatistic(stats.max - stats.min, 4)}</strong></div>
    </>}
    {(lower !== '' || upper !== '') && <div><span>{t('越限点')}</span><strong>{low <= high ? hits : '—'}</strong></div>}
  </div>;
  const aging = !supply && data.columns.length >= 3 && <>
    <button className="button" type="button" aria-expanded={showAging} onClick={() => setShowAging(!showAging)}>{t('老化率拟合')}</button>
    {showAging && <AgingFit key={source} {...data} rows={data.rows.slice(Math.max(0, Math.floor(Number(from) || 1) - 1),
      to === '' ? data.rows.length : Math.max(0, Math.floor(Number(to))))} />}
  </>;
  const clearButton = commonCurve && <ClearChartButton compact={!!curve} restore={hidden}
    disabled={!hidden && (!data.rows.length || missingLiveSource)}
    onClick={() => {
      if (loaded) setHiddenSource(hidden ? undefined : source);
      else clear(input.timestamps?.at(-1) ?? Date.now());
    }} />;
  const actions = <>
    {!fixedSource && importControl}
    {!curve && clearButton}
    {saveToRecords && <button className="button" type="button" disabled={missingLiveSource || !data.rows.length || (supply && timeView && !points.length)} onClick={saveSelection}>{t('保存到记录')}</button>}
    <button className="button" disabled={!points.length} onClick={exportCsv}><Download size={14} />{t('导出 CSV')}</button>
    {fft && <button className="button" disabled={!spectrumReady} onClick={() => {
      const rows = (spectrumPoints ?? []).map(({ x, value }) => x + ',' + value);
      const header = ['frequency (Hz)', rawUnit ? 'amplitude (' + rawUnit + ')' : 'amplitude'].map(csvField);
      downloadFile('labdeck-spectrum.csv', '\uFEFF' + header.join(',') + ',environment\n' + rows.map(row => row + ',' + (data.environment ?? 'unknown')).join('\n'), 'text/csv;charset=utf-8');
    }}><Download size={14} />{t('导出频谱 CSV')}</button>}
  </>;
  const importError = error && <p className="form-error" role="alert">{t('文件无法读取或缺少可用的数值行。')}</p>;

  // 工作台把视图按钮放在原来的标题行，给小尺寸控件保留绘图空间。
  const chartTabs = <div className="segmented analysis-chart-views" role="group" aria-label={t('图表视图')}>
    <button type="button" aria-pressed={activeTab === 'trend'} onClick={() => setChartTab('trend')}>{t('趋势图')}</button>
    {!timeView && <button type="button" aria-pressed={activeTab === 'analysis'} onClick={() => setChartTab('analysis')}>{resultLabel}</button>}
    <button type="button" aria-pressed={activeTab === 'fft'} onClick={() => setChartTab('fft')}>FFT</button>
  </div>;
  if (curve) return <>
    <section className="analysis-panel analysis-in-widget widget-curve">
      <div className="widget-result-caption mono">{!missingLiveSource && chartTabs}
        <span className="ellipsis" title={data.name}>{loaded && t(environmentLabels[data.environment ?? 'unknown']) + ' · '}{data.name}</span>
        {clearButton}
      </div>
      {missingLiveSource ? <p className="widget-result-empty muted">{emptySource}</p> : renderCharts()}
    </section>
    {controlsHost && createPortal(<section className="widget-control-section" aria-label={t('曲线图设置')}>
      <div className="heading-actions">{actions}</div>
      {importError}
      {sourceFields}
      {data === live && !missingLiveSource && curve.instrumentControls(a)}
      {styleKey && <ChartStyleControls chartKey={styleKey} fallback={traceStyle} inline />}
      {fft ? <>{fftFields}{fftStats}</> : <details className="analysis-options" open>
        <summary>{t('采样分析')}</summary>
        {analysisFields}
        {statsDisplay}
        {aging}
      </details>}
    </section>, controlsHost)}
  </>;

  return <section className={'panel analysis-panel' + (deviceTrend ? ' meter-curve' : '')}
    style={instrument ? instrumentCss(appearance, instrument) : undefined}>
    <div className="tool-heading"><div className="widget-title"><BarChart3 size={18} /><h2>{t(deviceTrend ? '曲线图' : '采样分析')}</h2></div>
      <div className="heading-actions">
        {styleKey && (commonCurve || timeView) && <ChartStyleButton chartKey={styleKey} fallback={traceStyle} />}
        {actions}
      </div>
    </div>
    {importError}
    {sourceFields}
    {!deviceTrend && analysisFields}
    {renderCharts()}
    {fft ? fftStats : statsDisplay}
    {deviceTrend && <>
      {!fft && <details className="analysis-options"><summary>{t('采样分析')}</summary>{analysisFields}{aging}</details>}
      {deviceTrend.acquisition}
      {deviceTrend.tools?.(live)}
    </>}
    {!deviceTrend && aging}
  </section>;

  function renderComparisonFields() {
    if (data.columns.length < 2 && !comparisonColumns.length) return null;
    const available = columns.filter(({ channel }, index) => !comparisonColumns.includes(channel)
      && index !== a && analysisUnit(data, 'trend', index, 0) === rawUnit);
    return <div className="tool-fields">
      {comparisonColumns.map((key) => {
        const column = columns.find(({ channel }) => channel === key);
        return <label key={key}>{t('同窗曲线')}<select value={key} onChange={(event) => {
          const next = event.target.value;
          update({ comparisonColumns: next
            ? comparisonColumns.map((existing) => existing === key ? next : existing)
            : comparisonColumns.filter((existing) => existing !== key) });
        }}>
          <option value="">{t('移除曲线')}</option>
          <option value={key}>{column?.label ?? t('来源已不可用')}</option>
          {available.map(({ channel, label }) => <option key={channel} value={channel}>{label}</option>)}
        </select></label>;
      })}
      {comparisonColumns.length < 3 && <label>{t('添加同单位曲线')}<select value="" disabled={!available.length} onChange={(event) => {
        if (event.target.value) update({ comparisonColumns: [...comparisonColumns, event.target.value] });
      }}>
        <option value="">{t(available.length ? '选择数据源' : '没有其他同单位数据')}</option>
        {available.map(({ channel, label }) => <option key={channel} value={channel}>{label}</option>)}
      </select></label>}
    </div>;
  }

  function renderCharts() {
    const originSeconds = timeOrigin === undefined ? undefined : timeOrigin / 1000;
    const chartInstance = source + ':' + (loaded ? hidden : cutoff);
    const result = <AnalysisChart key={chartInstance} series={resultSeries}
      engineeringUnits={engineeringDisplay && !rightResultAxis} meterRangeReference={meterRangeReference}
      chartKey={timeView ? styleKey : undefined} traceStyle={traceStyle} xUnit={xUnit} view={view}
      timeOrigin={timeView ? originSeconds : undefined} unit={(commonCurve || timeAxis) && view !== 'histogram' ? unit : undefined}
      cursorUnit={unit} showLegend={commonCurve || !!timeAxis && (timeView || view === 'xy')} low={low} high={high} />;
    if (!commonCurve) return result;

    const missingResult = missingLiveSecond || missingTemperature || incompatible;
    const message = missingResult
      ? t(incompatible ? '减法的两个输入须使用相同单位。' : '来源已不可用') : undefined;
    const rightAxisUnit = overlayResult && rightResultAxis ? unit || '1' : rawSeries.find(s=>s.axis==='right')?.unit;
    const trend = <AnalysisChart key={chartInstance} series={trendSeries} view="trend" chartKey={styleKey} traceStyle={traceStyle}
      timeOrigin={originSeconds} xUnit={timeOrigin === undefined ? undefined : 's'} unit={rawUnit} showLegend
      engineeringUnits={engineeringDisplay} meterRangeReference={meterRangeReference}
      rightAxisUnit={rightAxisUnit} limitAxis={overlayResult && rightResultAxis ? 'right' : undefined} low={low} high={high} />;
    return <>
      {deviceTrend && chartTabs}
      {deviceTrend && fftFields}
      {activeTab === 'trend' && <>{supply && !data.rows.length ? <p className="muted" role="status">{t('等待读数')}</p> : trend}{timeView && message && <p className="muted" role="status">{message}</p>}</>}
      {activeTab === 'analysis' && (message ? <p className="muted" role="status">{message}</p> : result)}
      {activeTab === 'fft' && (spectrumReady ? <AnalysisChart series={[{ label, color: 'b', points: spectrumPoints }]}
        view="spectrum" traceStyle={traceStyle} xUnit="Hz" unit={rawUnit} showLegend engineeringUnits={engineeringDisplay} />
        : <p className="muted" role="status">{t(fftIssue)}</p>)}
    </>;
  }
}

function needsSecond({ view, operation }: AnalysisSettings) {
  return view === 'xy' || (operation ?? view) === 'difference' || (operation ?? view) === 'ratio';
}

function timeCoordinates(points: SamplePoint[], timestamps?: number[], origin?: number) {
  if (origin === undefined) return points;
  return points.map((point) => ({ ...point, x: ((timestamps?.[point.index - 1] ?? origin) - origin) / 1000 }));
}

const analysisInsets = { left: 61, right: 12, top: 12, bottom: 24 };
const emptyChartPoints: SamplePoint[] = [];

function formatReading(value: number, unit: string, precision: number, reference?: number) {
  const display = formatPhysicalMeterDisplay(value, unit, precision, reference);
  return [display.value, display.unit].filter(Boolean).join(' ');
}

function replaceLegendUnit(label: string, unit: string, displayUnit: string) {
  const suffix = ' (' + unit + ')';
  return unit && label.endsWith(suffix) ? label.slice(0, -suffix.length) + ' (' + displayUnit + ')' : label;
}

type ChartYRange = { min: number; max: number };

function chartYRange(points: SamplePoint[], engineeringUnits?: boolean): ChartYRange {
  const stats = summarize(points);
  if (!stats) return { min: -0.1, max: 1.1 };
  const minimumSpread = engineeringUnits && stats.mean ? 1e-15 : 1e-8;
  const padding = (stats.max - stats.min || Math.max(Math.abs(stats.mean) * 1e-5, minimumSpread)) * 0.1;
  return { min: stats.min - padding, max: stats.max + padding };
}

function chartY(value: number, range: ChartYRange, top: number, bottom: number) {
  return bottom - (value - range.min) / (range.max - range.min) * (bottom - top);
}

export function AnalysisChart({ series, view, low = -Infinity, high = Infinity, unit, cursorUnit = unit, showLegend = false, chartKey, xUnit, traceStyle,
  timeOrigin = 0, imageRef, engineeringUnits, meterRangeReference, rightAxisUnit, limitAxis }: {
  series: ChartSeries[]; view: AnalysisView | 'spectrum'; low?: number; high?: number; unit?: string;
  cursorUnit?: string; showLegend?: boolean; chartKey?: string; xUnit?: string; traceStyle?: TraceStyle | ChartStyle;
  timeOrigin?: number; imageRef?: RefObject<HTMLDivElement | null>;
  engineeringUnits?: boolean;
  meterRangeReference?: number;
  rightAxisUnit?: string;
  limitAxis?: 'right';
}) {
  const { t } = useLanguage();
  const appearance = useAppearance();
  const { render, sinc, mask } = useChartStyle(chartKey, traceStyle);
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const size = useChartSize(canvas);
  const hasCursor = view !== 'xy' && view !== 'histogram';
  const [zoomWindow, changeWindow] = useState<TimeWindow>();
  const canZoom = hasCursor && view !== 'spectrum' && series.some((trace) => trace.points.length > 1);
  useEffect(() => { changeWindow(undefined); }, [view, chartKey]);
  const points = series[0]?.points ?? emptyChartPoints;
  const rightAxisColor = rightAxisUnit !== undefined && hasCursor && view !== 'spectrum'
    ? series.find(({ axis }) => axis === 'right')?.color : undefined;
  const { minX: dataMin, maxX: dataMax, leftRange, rightRange, histogram } = useMemo(() => {
    const allPoints = series.flatMap(({ points }) => points);
    const histogram = view === 'histogram' ? sampleHistogram(points) : undefined;
    const xMin = allPoints.reduce((min, point) => Math.min(min, point.x), Infinity);
    const xMax = allPoints.reduce((max, point) => Math.max(max, point.x), -Infinity);
    return {
      minX: histogram?.minimum ?? (allPoints.length ? xMin : 0),
      maxX: histogram ? histogram.minimum + histogram.spread : allPoints.length ? xMax : 1,
      leftRange: histogram ? { min: 0, max: Math.max(1, ...histogram.counts) }
        : chartYRange(rightAxisColor ? series.flatMap(({ axis, points }) => axis === 'right' ? [] : points) : allPoints, engineeringUnits),
      rightRange: rightAxisColor ? chartYRange(series.flatMap(({ axis, points }) => axis === 'right' ? points : [])) : undefined,
      histogram,
    };
  }, [series, points, view, engineeringUnits, rightAxisColor]);
  const visible = canZoom ? visibleTimeWindow(zoomWindow, dataMin + timeOrigin, dataMax + timeOrigin) : undefined;
  useEffect(() => { if (!visible && zoomWindow) changeWindow(undefined); }, [visible, zoomWindow]);
  const minX = visible ? visible.min - timeOrigin : dataMin;
  const maxX = visible ? visible.max - timeOrigin : dataMax;
  const readingUnit = cursorUnit ?? '';
  const yReference = engineeringUnits && !histogram ? meterRangeReference ?? Math.max(Math.abs(leftRange.min), Math.abs(leftRange.max)) : undefined;
  const xReference = engineeringUnits && histogram ? meterRangeReference ?? Math.max(Math.abs(minX), Math.abs(maxX)) : undefined;
  const displayUnit = yReference === undefined ? unit : formatPhysicalMeterDisplay(0, readingUnit, 0, yReference).unit;
  const cursor = useChartCursor();
  const { position, locked } = cursor;
  const axisInset = Math.min(analysisInsets.left, Math.max(32, Math.floor(size.width / 3)));
  const left = axisInset;
  const top = analysisInsets.top;
  const right = size.width - (rightRange ? axisInset : analysisInsets.right);
  const bottom = size.height - analysisInsets.bottom;
  const x = (value: number) => left + (maxX === minX ? 0.5 : (value - minX) / (maxX - minX)) * (right - left);
  const target = !hasCursor || position === null ? null : minX + (maxX - minX) * position;
  const current = target === null ? [] : series.flatMap(({ label, points, axis, unit, samples }) => {
    if (!points.length || (series.length > 1 && (target < points[0].x || target > points.at(-1)!.x))) return [];
    const at = points.reduce((nearest, point, index) => point.x < minX || point.x > maxX ? nearest
      : nearest < 0 || Math.abs(point.x - target) < Math.abs(points[nearest].x - target) ? index : nearest, -1);
    return at < 0 ? [] : [{ label, point: points[at], axis, unit, reading: (samples ?? points)[at].value }];
  });
  const cursorTime = series.length > 1 ? target : current[0]?.point.x;
  const cursorLabels = cursorTime != null ? [
    view === 'spectrum' || xUnit ? Number(cursorTime.toPrecision(6)) + ' ' + (xUnit ?? 'Hz') : current[0]?.point.index ?? '—',
    ...current.map(({ label, reading, axis, unit }) => {
      const onRight = rightRange && axis === 'right';
      const valueUnit = unit ?? (onRight ? rightAxisUnit === '1' ? '' : rightAxisUnit : cursorUnit);
      const value = onRight || yReference === undefined ? [reading.toPrecision(7), valueUnit].filter(Boolean).join(' ')
        : formatReading(reading, readingUnit, 9, yReference);
      return series.length > 1 ? label + ' ' + value : value;
    }),
  ].map(String) : [];
  const cursorLabel = cursorLabels.join(' · ');
  useChartCursorLayer(overlay, size, position, cursorTime != null && right - left >= 10 && size.height >= 60 ? {
    kind: 'trend', x: x(cursorTime), top, bottom, left, right,
    dots: current.map(({ point, axis }) => chartY(point.value, axis === 'right' ? rightRange ?? leftRange : leftRange, top, bottom)),
    labels: cursorLabels, locked,
  } : undefined);

  useEffect(() => {
    const element = canvas.current;
    if (!element || !canZoom || dataMax <= dataMin) return;
    function zoom(event: WheelEvent) {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const anchor = Math.max(0, Math.min(1, (event.clientX - element!.getBoundingClientRect().left - left) / Math.max(1, right - left)));
      changeWindow(zoomTimeWindow({ min: minX + timeOrigin, max: maxX + timeOrigin },
        { min: dataMin + timeOrigin, max: dataMax + timeOrigin }, anchor, event.deltaY > 0 ? 1.25 : 0.8));
    }
    element.addEventListener('wheel', zoom, { passive: false });
    return () => element.removeEventListener('wheel', zoom);
  }, [canZoom, dataMin, dataMax, left, right, minX, maxX, timeOrigin]);
  useEffect(() => {
    const surface = canvas.current;
    const context = surface?.getContext('2d');
    if (!surface || !context) return;
    function draw() {
      if (!surface || !context) return;
      const { width, height } = size;
      if (!width || !height) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      surface.width = Math.round(width * dpr); surface.height = Math.round(height * dpr);
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      const styles = getComputedStyle(surface);
      const ink = (token: string) => styles.getPropertyValue('--screen-' + token).trim();
      if (right - left < 10 || height < 60) return;
      const x = (value: number) => left + (maxX === minX ? 0.5 : (value - minX) / (maxX - minX)) * (right - left);
      const y = (value: number, range = leftRange) => chartY(value, range, top, bottom);
      context.font = chartFont(styles, 10);
      context.textAlign = 'right'; context.textBaseline = 'middle';
      const leftDigits = tickPrecision(leftRange.min, leftRange.max);
      const rightDigits = rightRange && tickPrecision(rightRange.min, rightRange.max);
      const xDigits = tickPrecision(minX, maxX);
      for (let row = 0; row <= 4; row++) {
        const value = leftRange.min + (leftRange.max - leftRange.min) * row / 4;
        const at = y(value);
        context.fillStyle = ink('grid'); context.fillRect(left, at, right - left, 1);
        const tick = yReference === undefined ? value.toPrecision(leftDigits)
          : formatPhysicalMeterDisplay(value, readingUnit, view === 'spectrum' ? 5 : 9, yReference).value;
        context.fillStyle = ink('muted'); context.fillText(tick, left - 5, at, left - 8);
        if (rightRange) {
          const rightValue = rightRange.min + (rightRange.max - rightRange.min) * row / 4;
          context.textAlign = 'left';
          context.fillStyle = ink(rightAxisColor ?? 'axis');
          context.fillText(rightValue.toPrecision(rightDigits), right + 5, at, width - right - 8);
          context.textAlign = 'right';
        }
      }
      const ticks = [0, 0.25, 0.5, 0.75, 1].map((fraction) => {
        const at = left + (right - left) * fraction;
        context.fillStyle = ink('grid'); context.fillRect(at, top, 1, bottom - top);
        const value = minX + (maxX - minX) * fraction;
        const tick = value.toPrecision(xDigits);
        const text = xReference !== undefined ? formatReading(value, readingUnit, 7, xReference)
          : xUnit ? Number(tick) + ' ' + xUnit : tick;
        return { x: at, text };
      });
      context.fillStyle = ink('muted');
      drawHorizontalTickLabels(context, minX === maxX ? [ticks[2]] : ticks, bottom + 7, width);
      context.fillStyle = ink('axis');
      context.fillRect(left, top, 1, bottom - top);
      context.fillRect(left, bottom, right - left, 1);
      if (rightAxisColor) {
        context.fillStyle = ink(rightAxisColor);
        context.fillRect(right, top, 1, bottom - top);
      }
      if (histogram) {
        context.fillStyle = ink(series[0]?.color ?? 'a');
        const step = (right - left) / histogram.counts.length;
        const gap = Math.min(2, step / 2);
        histogram.counts.forEach((count, index) => context.fillRect(left + index * step + gap / 2, y(count), step - gap, bottom - y(count)));
        return;
      }
      context.save();
      context.beginPath();
      context.rect(left - 2, top - 1, right - left + 4, bottom - top + 2);
      context.clip();
      const traces: ChartTrace[] = [];
      for (const { points, color, axis } of series) {
        const range = axis === 'right' ? rightRange ?? leftRange : leftRange;
        if (view === 'xy') {
          context.fillStyle = ink(color);
          points.forEach((point) => context.fillRect(x(point.x) - 1.5, y(point.value) - 1.5, 3, 3));
          continue;
        }
        const trace: ChartTrace['points'] = [];
        points.forEach((point, index) => {
          if (index && point.index !== points[index - 1].index + 1) trace.push(null);
          trace.push({ x: x(point.x), y: y(point.value, range) });
        });
        traces.push({ points: trace, color: ink(color), width: 1.4, dashed: color !== 'a' });
      }
      drawChartTraces(context, traces, { render, sinc, mask }, bottom);
      if (view === 'spectrum' && series[0]) drawPeakLabels(context, series[0].points, x, y, ink(series[0].color), left, right, top, bottom);
      context.fillStyle = styles.getPropertyValue('--danger').trim();
      const limitsRange = limitAxis === 'right' ? rightRange ?? leftRange : leftRange;
      [low, high].filter((limit) => limit >= limitsRange.min && limit <= limitsRange.max)
        .forEach((limit) => context.fillRect(left, y(limit, limitsRange), right - left, 1));
      context.restore();
    }
    draw();
    document.fonts.addEventListener('loadingdone', draw);
    return () => document.fonts.removeEventListener('loadingdone', draw);
  }, [appearance, view, series, low, high, render, sinc, mask, xUnit, xReference, yReference, readingUnit,
    size, top, bottom, left, right, minX, maxX, leftRange, rightRange, rightAxisColor, limitAxis, histogram]);
  const label = view === 'spectrum' ? '频谱预览' : views[view];
  const axisLabel = [rightAxisUnit === '1' ? '' : rightAxisUnit, t('右轴')].filter(Boolean).join(' · ');
  return <div className="plot-shell analysis-chart" ref={imageRef}>
    {(showLegend || displayUnit) && <div className="analysis-legend mono">
      {displayUnit && <strong>{displayUnit}</strong>}
      {showLegend && series.map((trace, index) => {
        const onRight = rightAxisColor && trace.axis === 'right';
        const traceLabel = onRight ? trace.label + ' (' + axisLabel + ')' : displayUnit && engineeringUnits
          ? replaceLegendUnit(trace.label, readingUnit, displayUnit) : trace.label;
        return <span key={index}><i data-color={trace.color} aria-hidden="true" />{traceLabel}</span>;
      })}
    </div>}
    {visible && <button className="text-button chart-reset-window" type="button" onClick={() => changeWindow(undefined)}>
      {t('重置缩放')}
    </button>}
    <div className="analysis-chart-surface">
      <canvas ref={canvas} role="img" aria-label={label === 'XY' ? label : t(label)} tabIndex={hasCursor ? 0 : undefined}
        aria-description={hasCursor ? t('点击锁定或解除游标，方向键移动，Esc 清除。') : undefined}
        title={hasCursor ? t('点击锁定或解除游标，方向键移动，Esc 清除。') : undefined}
        onKeyDown={hasCursor ? cursor.onKeyDown : undefined}
        onPointerMove={(event) => {
          if (locked || !hasCursor) return;
          const rect = event.currentTarget.getBoundingClientRect();
          cursor.update(event.clientX, rect.left + left, right - left);
        }} onPointerLeave={cursor.leave}
        onClick={(event) => {
          if (!hasCursor || !points.length) return;
          const rect = event.currentTarget.getBoundingClientRect();
          cursor.click(event.clientX, rect.left + left, right - left);
        }} />
      <canvas className="chart-cursor-layer" ref={overlay} width={1} height={1} aria-hidden="true" />
    </div>
    {cursorLabel && <span className="chart-cursor-feedback" role="status">{locked ? t('游标已锁定') + ' · ' : ''}{cursorLabel}</span>}
  </div>;
}

