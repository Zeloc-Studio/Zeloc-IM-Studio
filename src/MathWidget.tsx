import { WavePeaks } from './WavePeaksView';
import { useScopeCapture } from './useScopeReader';
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download } from 'lucide-react';
import { AnalysisChart } from './AnalysisPanel';
import { ClearChartButton, useChartCutoff } from './ChartData';
import type { SampleTable } from './analysis';
import { analysisUnit, defaultAnalysis, processSamples, agingFit, compensateTemperature, csvField, filterSamples, sampleHistogram, summarize } from './analysis';
import { ChartStyleControls } from './ChartStyle';
import { simulateGeneratorPreview } from './engine';
import { useSampleActivity } from './deviceActivity';
import { useLanguage } from './i18n';
import type { MessageKey } from './i18n';
import { scopeForDevice } from './deviceChannels';
import { channelNames } from './InstrumentPanel';
import { sampleFormula, mathOperations, pairMathSeries, physicalWaveSeries, producesMathSeries, timedMathPoints, waveformMathSeries } from './mathData';
import type { MathInput, MathSeries, MathSettings } from './mathData';
import { MathOverlay } from './MathOverlayView';
import { overlaySlots } from './mathOverlay';
import { useMathColumns, useMathSource, usePublishedMathSource } from './MathSources';
import { mergedEnvironment } from './recordEnvironment';
import { downloadFile } from './model';
import type { Device } from './model';
import { amplitudeSpectrum, fftPointCounts, spectrumSamples, spectrumWindows } from './spectrum';
import type { SpectrumWindow } from './spectrum';
import { channelSetting, resolveField, scalarSeries, scopeFrame, scopeSignal } from './widgetData';
import type { WidgetSample } from './widgetData';
import { useAppearance } from './appearance';
import { workbenchChartStyle } from './workbenchAppearance';
import type { RecordTable } from './records';

export type MathSourceOption = { input: MathInput; label: string; includeColumns?: boolean };

function useMathInput(input: MathInput | undefined, devices: Device[], samples: WidgetSample[], records?: SampleTable[]): MathSeries | undefined {
  const published = useMathSource(input);
  const record = input && 'recordId' in input ? records?.find(({ id }) => id === input.recordId) : undefined;
  const column = input && 'recordId' in input ? input.column : undefined;
  const source = input && 'device' in input ? input.device : undefined;
  const device = source && devices.find(({ id }) => id === source.deviceId);
  const latest = samples.at(-1);
  const capture = useScopeCapture(latest?.physical && device?.kind === 'scope' && source?.field === 'waveform' ? device.id : undefined);
  const archived = useMemo<MathSeries | undefined>(() => {
    if (record && column !== undefined) return {
      environment: record.environment ?? 'unknown', unit: analysisUnit(record, 'trend', column, 0), points: processSamples(record, { ...defaultAnalysis, column }),
      timestamps: record.timestamps, archived: true, elapsed: !!record.offsetsSeconds,
    };
  }, [record, column]);
  const series = useMemo(() => {
    if (!source) return archived ?? published;
    if (device && source.field === 'waveform' && !resolveField('spectrum', device, source)) return;
    if (capture) {
      const channel = channelNames.findIndex(name => name === source.channel);
      if (!capture.settings.channels[channel]) return;
      return { environment: 'physical' as const, ...physicalWaveSeries(capture.data[channel].samples, capture.frames[0].interval, capture.time, capture.frames[0].originSeconds) };
    }
    if (!device || !latest) return;
    if (source.field !== 'waveform') {
      if (!resolveField('trend', device, source)) return;
      const series = scalarSeries(source, samples);
      return {
        environment: latest.physical ? 'physical' as const : 'simulation' as const,
        unit: series.unit, timestamps: series.points.map(({ time }) => time),
        points: series.points.flatMap(({ value }, index) => value === null ? [] : [{ value, index: index + 1, x: index }]),
      };
    }
    if (latest.physical || !resolveField('spectrum', device, source)) return;
    if (device.kind === 'scope') {
      const scope = scopeForDevice(device, latest.scopes[device.id]);
      const channel = channelNames.findIndex((name) => name === source.channel);
      if (!scope.channels[channel]) return;
      return waveformMathSeries(scopeFrame(latest.reading.time, scope, scopeSignal(latest.settings, latest.generatorId, scope))[channel].samples, scope.scale, latest.reading.time);
    }
    if (device.kind === 'generator') {
      const preview = simulateGeneratorPreview(channelSetting(latest.settings, device.id, source.channel));
      return { ...waveformMathSeries(preview.frame[0].samples, preview.scale, latest.reading.time), environment: 'simulation' as const };
    }
  }, [source, published, device, latest, samples, archived, capture]);
  const acquiringScope = device?.kind === 'scope' && source?.field === 'waveform';
  useSampleActivity(acquiringScope ? device.id : undefined, latest?.reading.time,
    (series?.points.length ?? 0) * Float64Array.BYTES_PER_ELEMENT);
  return series;
}

const defaultFormula = { expression: 'x', parameters: '', unit: '' };
const defaultMath: MathSettings = { operation: 'overlay' };

export function MathWidget({ id, settings = defaultMath, records, options, devices, samples, chartKey, change, controlsHost, inlineControls, saveToRecords, exportTable }: {
  id: string; settings?: MathSettings; records?: SampleTable[]; options: MathSourceOption[]; devices: Device[]; samples: WidgetSample[]; chartKey: string;
  controlsHost?: HTMLElement | null; inlineControls?: boolean;
  change: (settings: MathSettings) => void;
  saveToRecords: (table: RecordTable) => void;
  exportTable?: (table: RecordTable) => void;
}) {
  const { t } = useLanguage();
  const traceStyle = workbenchChartStyle(useAppearance(), 'math');
  const columns = useMathColumns();
  const inputs = useMemo(() => options.flatMap((option) => option.includeColumns && 'widgetId' in option.input
    ? [option, ...(columns.get(option.input.widgetId) ?? []).map(({ label, channel, legacyChannel }) => ({
      input: { ...option.input, channel }, label: option.label + ' · ' + label,
      legacyInput: legacyChannel ? { ...option.input, channel: legacyChannel } : undefined,
    }))] : [option]), [options, columns]);
  const { operation, first, second, third, size = 0, window = 'hann', removeDc = true, maximumHz = '',
    width = 5, lower = '', upper = '', referenceTemperature = 23, temperatureCoefficient = 10,
    temperatureShift = 0, from = '', to = '', temperature } = settings;
  const filter = operation === 'difference' || operation === 'ratio' ? settings.filter : undefined;
  const indexed = useMemo(() => {
    const index = new Map<string, MathSourceOption>();
    for (const option of inputs) {
      index.set(inputKey(option.input), option);
      if ('legacyInput' in option && option.legacyInput) index.set(inputKey(option.legacyInput), option);
    }
    return index;
  }, [inputs]);
  // 采样会触发频繁重绘，来源列表只在控件、仪器和记录发生变化时重建。
  const sourceOptions = useMemo(() => (inlineControls || controlsHost) && inputs.map(({ input, label }) => {
    const value = inputKey(input);
    return <option key={value} value={value}>{label}</option>;
  }), [inlineControls, controlsHost, inputs]);
  const findInput = (input?: MathInput) => input && indexed.get(inputKey(input));
  const available = (input?: MathInput) => findInput(input)?.input;
  const overlay = operation === 'overlay';
  const original = useMathInput(available(first), devices, samples, records);
  const isChart = producesMathSeries(operation) || operation === 'fft' || operation === 'histogram';
  const sourceKey = chartKey + ':' + inputKey(first);
  const { cutoff, clear } = useChartCutoff(sourceKey);
  const [hiddenSource, setHiddenSource] = useState<string>();
  const hidden = isChart && hiddenSource === sourceKey;
  // 保留输入原始索引，后续配对、温度补偿与 FFT 仍须使用原始时间戳。
  const inputA = useMemo(() => {
    if (!isChart || !original) return original;
    if (hidden) return;
    if (cutoff === undefined || original.archived) return original;
    if (original.captureTime !== undefined) return original.captureTime > cutoff ? original : undefined;
    const times = original.timestamps;
    return times ? { ...original, points: original.points.filter(({ index }) => times[index - 1] > cutoff) } : original;
  }, [original, isChart, hidden, cutoff]);
  const wantsSecond = overlay || ['difference', 'ratio', 'temperature', 'aging'].includes(operation);
  const inputB = useMathInput(wantsSecond ? available(second) : undefined, devices, samples, records);
  const inputC = useMathInput(overlay || operation === 'aging' ? available(third) : undefined, devices, samples, records);
  const inputD = useMathInput(overlay ? available(settings.fourth) : undefined, devices, samples, records);
  const filterTemperature = useMathInput(filter === 'temperature' ? available(temperature) : undefined, devices, samples, records);
  const environment = mergedEnvironment([inputA, inputB, inputC, inputD, filterTemperature]
    .flatMap(input => input ? [input.environment ?? (samples.at(-1)?.physical ? 'physical' : samples.length ? 'simulation' : 'unknown')] : []));
  const sameUnit = operation !== 'difference' || !inputA?.unit || !inputB?.unit || inputA.unit === inputB.unit;
  const formula = settings.formula ?? defaultFormula;
  const unit = operation === 'formula' && formula.unit.trim() ? formula.unit.trim() : operation === 'ratio' && inputA && inputB
    ? (inputA.unit === inputB.unit ? '' : (inputA.unit || '1') + '/' + (inputB.unit || '1')) : inputA?.unit ?? '';
  const points = useMemo(() => overlay ? [] : inputA?.points.filter(({ index }) => index >= (Number(from) || 1) && (!to || index <= Number(to))) ?? [],
    [overlay, inputA, from, to]);
  const fft = useMemo(() => {
    if (!inputA || operation !== 'fft') return;
    const selected = size ? points.slice(-size) : points;
    if (selected.length < 3) return;
    const capture = inputA.intervalSeconds
      ? selected.every(({ index }, offset) => index === selected[0].index + offset)
        ? { samples: Float64Array.from(selected, ({ value }) => value), intervalSeconds: inputA.intervalSeconds } : undefined
      : spectrumSamples(selected, inputA.timestamps);
    if (!capture || capture.samples.length < 3) return;
    return { samples: capture.samples.length, bins: amplitudeSpectrum(capture.samples, capture.intervalSeconds, window, removeDc, size) };
  }, [inputA, operation, points, size, window, removeDc]);
  const calculated = useMemo(() => {
    if (operation !== 'formula') return;
    try {
      const step = sampleFormula(formula);
      return points.map((point, i) => ({ ...point, value: step(point.value, i, points.length) }));
    } catch { return; }
  }, [formula, operation, points]);
  const result = useMemo(() => {
    if (!inputA) return [];
    if (operation === 'formula') return calculated ?? [];
    if (operation === 'fft') return fft?.bins ?? [];
    if (operation === 'difference' || operation === 'ratio' || operation === 'temperature') {
      if (!inputB || !sameUnit) return [];
      const paired = pairMathSeries({ ...inputA, points }, inputB, (a, b) => {
        if (operation === 'difference') return a - b;
        if (operation === 'ratio') return b ? a / b : NaN;
        return compensate(a, b);
      }, operation === 'temperature' ? temperatureShift : 0);
      const processed = filter === 'temperature'
        ? filterTemperature && pairMathSeries({ ...inputA, points: paired ?? [] }, filterTemperature, compensate, temperatureShift)
        : filterSamples(paired ?? [], filter ?? 'raw', width);
      return processed ?? [];
    }
    if (operation === 'average' || operation === 'outliers' || operation === 'series' || operation === 'histogram') {
      return filterSamples(points, operation, width);
    }
    return [];
    function compensate(a: number, b: number) {
      return compensateTemperature(a, b, referenceTemperature, temperatureCoefficient);
    }
  }, [inputA, inputB, sameUnit, operation, points, calculated, fft, temperatureCoefficient, referenceTemperature, temperatureShift, width, filter, filterTemperature]);
  const timeSeries = useMemo(() => inputA && producesMathSeries(operation) ? { ...inputA, environment, points: result, unit } : undefined,
    [inputA, operation, result, unit, environment]);
  const published = useMemo(() => {
    const output: Record<string, MathSeries> = {};
    if (timeSeries) output[''] = timeSeries;
    return output;
  }, [timeSeries]);
  usePublishedMathSource(id, published);
  const plotted = useMemo(() => timeSeries ? timedMathPoints(timeSeries) : result, [timeSeries, result]);
  const stats = useMemo(() => isChart ? null : summarize(points), [isChart, points]);
  const low = lower === '' ? -Infinity : Number(lower);
  const high = upper === '' ? Infinity : Number(upper);
  const hasLimit = lower !== '' || upper !== '';
  const limit = Number(maximumHz);
  const visible = operation === 'fft' && limit > 0 ? result.filter(({ x }) => x <= limit) : plotted;
  const fit = useMemo(() => operation === 'aging' && inputA && inputB && inputC
    ? fitSeries({ ...inputA, points }, inputB, inputC, referenceTemperature) : null,
  [operation, inputA, inputB, inputC, points, referenceTemperature]);
  const metrics: [MessageKey, number | undefined, string][] = operation === 'aging' ? [
    ['初始值', fit?.initial, unit], ['日老化率', fit?.initial ? fit.daily / fit.initial * 1e6 : undefined, 'ppm/d'],
    ['年老化率', fit?.initial ? fit.daily / fit.initial * 365.25e6 : undefined, 'ppm/y'],
    ['温度系数', fit?.initial ? fit.perDegree / fit.initial * 1e6 : undefined, 'ppm/°C'],
    ['拟合优度 R²', fit?.r2, ''], ['样本数', fit?.count, ''],
  ] : [
    ['最小值', stats?.min, unit], ['最大值', stats?.max, unit], ['平均值', stats?.mean, unit],
    ['峰峰值', stats ? stats.max - stats.min : undefined, unit],
    ['有效值', stats ? Math.hypot(stats.mean, stats.deviation) : undefined, unit],
    ['标准差', stats?.deviation, unit],
    ['样本数', stats ? points.length : undefined, ''],
  ];
  const summaries = { minimum: '最小值', maximum: '最大值', mean: '平均值', span: '峰峰值', rms: '有效值' } as const;
  const selectedMetric = (operation in summaries) ? summaries[operation as keyof typeof summaries] : undefined;
  const shownMetrics = operation === 'limits'
    ? [['越限点', points.length && hasLimit && low <= high ? points.filter(({ value }) => value < low || value > high).length : undefined, ''] as const]
    : selectedMetric ? metrics.filter(([label]) => label === selectedMetric) : metrics;
  const xUnit = operation === 'fft' ? 'Hz' : operation === 'histogram' ? unit : inputA?.timestamps || inputA?.intervalSeconds ? 's' : undefined;
  const origin = timeSeries?.timestamps?.[plotted[0]?.index - 1];
  const label = operation === 'fft' ? 'FFT' : t(mathOperations[operation]);
  const sourceLabel = findInput(first)?.label;
  const patch = (value: Partial<MathSettings>) => change({ ...settings, ...value });

  function sourceField(name: MessageKey, key: typeof overlaySlots[number] | 'temperature') {
    const selected = inputKey(available(settings[key]) ?? settings[key]);
    return <label>{t(name)}<select value={selected} title={indexed.get(selected)?.label} onChange={(event) => patch({
      ...(overlay && key !== 'temperature' && { hiddenChannels: settings.hiddenChannels?.filter((n) => n !== overlaySlots.indexOf(key)) }),
      [key]: indexed.get(event.target.value)?.input,
    })}>
      <option value="">{t('选择数据源')}</option>
      {selected && !indexed.has(selected) &&
        <option value={selected} disabled>{t('来源已不可用')}</option>}
      {sourceOptions}
    </select></label>;
  }

  function exportResult() {
    if (exportTable) { exportTable(resultTable()); return; }
    const format = (values: (string | number)[]) => [...values, environment].map(csvField).join(',');
    if (operation === 'histogram') {
      const { counts, minimum, step } = sampleHistogram(result);
      const rows = ['bin_start,bin_end,unit,count,environment', ...counts.map((count, index) =>
        format([minimum + index * step, minimum + (index + 1) * step, unit, count]))];
      downloadFile('labdeck-math.csv', '\uFEFF' + rows.join('\n'), 'text/csv;charset=utf-8');
      return;
    }
    const rows = isChart ? ['sample,x,x_unit,value,unit,environment', ...plotted.map(({ index, x, value }) => format([index, x, xUnit ?? '', value, unit]))]
      : ['metric,value,unit,environment', ...shownMetrics.map(([name, value, unit]) => format([t(name), value ?? '', unit]))];
    downloadFile('labdeck-math.csv', '\uFEFF' + rows.join('\n'), 'text/csv;charset=utf-8');
  }

  function resultTable(): RecordTable {
    const name = [label, sourceLabel].filter(Boolean).join(' · ');
    if (operation === 'histogram') {
      const { counts, minimum, step } = sampleHistogram(result);
      return { name, columns: [t('样本数'), t('下限'), t('上限')], units: ['', unit, unit],
        rows: counts.map((count, index) => [count, minimum + index * step, minimum + (index + 1) * step]) };
    }
    if (operation === 'fft') return { name, columns: [label, t('频率')], units: [unit, 'Hz'], xColumn: 1,
      rows: visible.map(({ value, x }) => [value, x]) };
    if (timeSeries && plotted.length) {
      const start = plotted[0].index;
      const end = plotted.at(-1)!.index;
      const values = new Map(plotted.map(({ index, value }) => [index, value]));
      const rows = Array.from({ length: end - start + 1 }, (_, offset) => [values.get(start + offset) ?? null]);
      const { timestamps, intervalSeconds } = timeSeries;
      const offsetsSeconds = timestamps?.slice(start - 1, end).map((time) => (time - timestamps[start - 1]) / 1000)
        ?? (intervalSeconds === undefined ? undefined : Array.from({ length: rows.length }, (_, offset) =>
          (timeSeries.triggerOffset ?? 0) + (start - 1 + offset) * intervalSeconds));
      return { name, columns: [label], units: [unit], rows, offsetsSeconds };
    }
    return { name, columns: shownMetrics.map(([metric]) => t(metric)), units: shownMetrics.map(([, , unit]) => unit),
      rows: [shownMetrics.map(([, value]) => value !== undefined && Number.isFinite(value) ? value : null)] };
  }

  const operationField = <label>{t('数学运算')}<select value={operation} onChange={(event) => patch({ operation: event.target.value as MathSettings['operation'] })}>
    {Object.entries(mathOperations).map(([key, name]) => <option key={key} value={key}>{name === 'FFT' ? name : t(name)}</option>)}
  </select></label>;
  if (overlay) {
    const labels = overlaySlots.map((slot) => settings[slot] ? findInput(settings[slot])?.label ?? t('来源已不可用') : '');
    return <MathOverlay environment={environment} settings={settings} patch={patch} chartKey={chartKey} labels={labels}
      sourceKey={JSON.stringify(overlaySlots.map((slot) => inputKey(settings[slot])))}
      inputs={[inputA, inputB, inputC, inputD]} controlsHost={controlsHost} inlineControls={inlineControls}
      saveToRecords={saveToRecords} exportTable={exportTable}>
      {operationField}
      {sourceField('输入 A', 'first')}
      {sourceField('输入 B', 'second')}
      {sourceField('输入 C', 'third')}
      {sourceField('输入 D', 'fourth')}
    </MathOverlay>;
  }

  const status = !first || (wantsSecond && !second) || (operation === 'aging' && !third) || (filter === 'temperature' && !temperature)
    ? '选择数据源' : !sameUnit ? '减法的两个输入须使用相同单位。'
    : operation === 'limits' && (!hasLimit || low > high) ? '至少设置一个有效的上下限。'
    : operation === 'formula' && !calculated ? '逐点计算失败，请检查公式、参数和样本。'
    : operation === 'fft' && !fft ? '当前曲线需要连续且等间隔的时间采样。'
    : wantsSecond && inputA && inputB && points.length > 0 && !result.length && operation !== 'aging'
      ? '请检查两个输入的采样时间、采样点和数值。'
    : operation === 'aging' && !fit ? '拟合需要至少四行有效数据，且时间和温度须能独立变化。'
    : !points.length || (isChart && !result.length) ? '暂无可用于运算的样本。' : undefined;

  const controls = (inlineControls || controlsHost) && <section className="widget-control-section" aria-label={t('数学')}>
    <div className="tool-fields">
      {operationField}
      {sourceField('输入 A', 'first')}
      {wantsSecond && sourceField(operation === 'temperature' ? '温度列' : operation === 'aging' ? '时间列（天）' : '输入 B', 'second')}
      {operation === 'aging' && sourceField('温度列', 'third')}
      {(operation === 'difference' || operation === 'ratio') && <label>{t('数据处理')}<select value={filter ?? 'raw'}
        onChange={(event) => patch({ filter: event.target.value === 'raw' ? undefined : event.target.value as MathSettings['filter'] })}>
        <option value="raw">{t('原始数据')}</option><option value="average">{t('移动平均')}</option>
        <option value="outliers">{t('滤除异常值')}</option><option value="temperature">{t('温度补偿')}</option>
      </select></label>}
      {filter === 'temperature' && sourceField('温度列', 'temperature')}
      <button className="button" type="button" onClick={() => saveToRecords({ ...resultTable(), environment })}
        disabled={isChart ? !visible.length : !shownMetrics.some(([, value]) => value !== undefined && Number.isFinite(value))}>
        {t('保存到记录')}
      </button>
      <button className="button" type="button" onClick={exportResult}
        disabled={isChart ? !result.length : !shownMetrics.some(([, value]) => value !== undefined)}>
        <Download size={14} />{t('导出 CSV')}
      </button>
    </div>
    {operation === 'formula' && <div className="tool-fields">
      <label>{t('逐点公式')}<input className="mono" value={formula.expression} maxLength={1024}
        onChange={e => patch({formula: {...formula, expression: e.target.value}})} /></label>
      <label>{t('公式参数（每行一个）')}<textarea className="mono" value={formula.parameters} maxLength={512} rows={2}
        onChange={e => patch({formula: {...formula, parameters: e.target.value}})} /></label>
      <label>{t('输出单位（留空沿用输入）')}<input value={formula.unit} maxLength={20}
        onChange={e => patch({formula: {...formula, unit: e.target.value}})} /></label>
      <small className="muted">{t('x 为当前值，prev 为上次结果（初值 0），i 从 0 开始，n 为样本数。')}</small>
    </div>}
    {operation === 'fft' && <div className="tool-fields">
      <label>{t('FFT 点数')}<select value={size} onChange={(event) => patch({ size: Number(event.target.value) })}>
        <option value={0}>{t('自动')}</option>
        {fftPointCounts.map((count) => <option key={count} value={count}>{count}</option>)}
      </select></label>
      <label>{t('窗函数')}<select value={window} onChange={(event) => patch({ window: event.target.value as SpectrumWindow })}>
        {Object.entries(spectrumWindows).map(([id, name]) => <option key={id} value={id}>{t(name)}</option>)}
      </select></label>
      <label className="sequence-check"><input type="checkbox" checked={removeDc} onChange={(event) => patch({ removeDc: event.target.checked })} />{t('去直流')}</label>
      <label>{t('最高显示频率')} (Hz)<input type="number" min={0} step="any" value={maximumHz}
        placeholder={String(Number((fft?.bins.at(-1)?.x ?? 0).toPrecision(5)))}
        onChange={(event) => patch({ maximumHz: event.target.value })} /></label>
    </div>}
    {operation === 'fft' && !!visible.length && <WavePeaks series={[{ points: visible }]} unit={unit}
      radius={fft ? Math.ceil(2 * (fft.bins.length - 1) * 2 / fft.samples) : 2} />}
    {(operation === 'average' || filter === 'average') && <div className="tool-fields"><label>{t('窗口长度')}<input type="number" min={1} max={100}
      value={width} onChange={(event) => patch({ width: Number(event.target.value) })} /></label></div>}
    {operation === 'limits' && <div className="tool-fields">
      <label>{t('下限')}<input type="number" step="any" value={lower} onChange={(event) => patch({ lower: event.target.value })} /></label>
      <label>{t('上限')}<input type="number" step="any" value={upper} onChange={(event) => patch({ upper: event.target.value })} /></label>
    </div>}
    {(operation === 'temperature' || operation === 'aging' || filter === 'temperature') && <div className="tool-fields">
      <label>{t('参考温度')} (°C)<input type="number" step="any" value={referenceTemperature} onChange={(event) => patch({ referenceTemperature: Number(event.target.value) })} /></label>
      {(operation === 'temperature' || filter === 'temperature') && <>
        <label>{t('温度系数')} (ppm/°C)<input type="number" step="any" value={temperatureCoefficient} onChange={(event) => patch({ temperatureCoefficient: Number(event.target.value) })} /></label>
        <label>{t('温度列偏移')}<input type="number" step={1} value={temperatureShift} onChange={(event) => patch({ temperatureShift: Math.trunc(Number(event.target.value)) })} /></label>
      </>}
    </div>}
    <div className="tool-fields">
      <label>{t('起始点')}<input type="number" min={1} value={from} onChange={(event) => patch({ from: event.target.value })} /></label>
      <label>{t('结束点')}<input type="number" min={1} value={to} onChange={(event) => patch({ to: event.target.value })} /></label>
    </div>
    {isChart && operation !== 'histogram' && <ChartStyleControls chartKey={chartKey} fallback={traceStyle} inline />}
  </section>;

  return <>
    {inlineControls && controls}
    <section className="analysis-panel analysis-in-widget widget-math" aria-label={t('数学')}>
      <div className="widget-result-caption mono"><span>{label}</span>
        {sourceLabel && <span className="ellipsis" title={sourceLabel}>{sourceLabel}</span>}
        {!inlineControls && isChart && <ClearChartButton compact restore={hidden}
          disabled={!hidden && !points.length} onClick={() => {
            const end = original?.captureTime ?? original?.timestamps?.at(-1);
            if (hidden || original?.archived || end === undefined) setHiddenSource(hidden ? undefined : sourceKey);
            else clear(end);
          }} />}
      </div>
      {isChart && visible.length > 0 && <AnalysisChart series={[{ label, points: visible, color: 'a' }]}
        view={operation === 'fft' ? 'spectrum' : operation === 'histogram' ? 'histogram' : 'trend'}
        chartKey={operation === 'histogram' ? undefined : chartKey} traceStyle={traceStyle} xUnit={xUnit} unit={unit}
        timeOrigin={origin === undefined ? undefined : origin / 1000} />}
      {!isChart && (operation !== 'aging' || fit) && <div className="analysis-stats">
        {shownMetrics.map(([metric, value, metricUnit]) => <div key={metric}><span>{t(metric)}</span>
          <strong>{value === undefined ? '—' : Number(value.toPrecision(8))} {metricUnit}</strong></div>)}
      </div>}
      {fft && <span className="widget-result-caption mono">{t('{samples} 个采样点 · FFT {size} 点',
        { samples: fft.samples, size: (fft.bins.length - 1) * 2 })}</span>}
      {status && <p className="widget-result-empty muted">{t(status)}</p>}
    </section>
    {!inlineControls && controlsHost && createPortal(controls, controlsHost)}
  </>;
}

function inputKey(input?: MathInput) {
  if (!input) return '';
  if ('recordId' in input) return JSON.stringify(['record', input.recordId, input.column]);
  if ('widgetId' in input) return JSON.stringify(['widget', input.widgetId, input.channel]);
  const { deviceId, field, channel } = input.device;
  return JSON.stringify(['device', deviceId, field, channel]);
}

function fitSeries(first: MathSeries, days: MathSeries, temperature: MathSeries, reference: number) {
  const time = new Map(pairMathSeries(first, days, (_, day) => day)?.map(({ index, value }) => [index, value]));
  const readings = new Map(pairMathSeries(first, temperature, (_, celsius) => celsius)?.map(({ index, value }) => [index, value]));
  return agingFit(first.points.map(({ index, value }) => [value, time.get(index) ?? null, readings.get(index) ?? null]),
    0, 1, 2, reference);
}
