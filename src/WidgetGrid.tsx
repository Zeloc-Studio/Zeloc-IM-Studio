import { PhysicalWaveWidget } from './PhysicalWaveWidget';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Activity, ChartLine, Copy, Grip, Maximize, MoveDiagonal2, Play, ScanLine, SlidersHorizontal, Square, X } from 'lucide-react';
import { instrumentChannelKeys, instrumentColor, useAppearance } from './appearance';
import { workbenchChartCss, workbenchChartStyle, workbenchWidgetCss } from './workbenchAppearance';
import { AnalysisPanel } from './AnalysisPanel';
import { ClearChartButton } from './ChartData';
import { defaultAnalysis } from './analysis';
import type { SampleTable } from './analysis';
import { useLanguage } from './i18n';
import { BrandLogo } from './BrandLogo';
import { ChartStyleControls } from './ChartStyle';
import { CommandWidget } from './CommandWidget';
import type { CommandReply } from './engine';
import type { Exchange } from './InstrumentPanel';
import { useWaveformActivity } from './deviceActivity';
import { Dialog } from './Dialog';
import { Plot } from './Plot';
import { Readout } from './Readout';
import { scopeForDevice } from './deviceChannels';
import { channelNames, commandTargetMode, formatTimebase } from './InstrumentPanel';
import { generatorPreview } from './generatorPanel';
import { simulateGeneratorPreview } from './engine';
import { physicalIviReading, physicalGeneratorReading, legacyAnalysisSources, supportsLiveSource, waveformChannels, analysisTable, channelSetting, formatPhysicalMeterDisplay, indicatorValue, meterDisplayRange, numericRange, resolveField, scalarSeries, scopeFrame, scopeSignal, sourceFields } from './widgetData';
import type { PhysicalDeviceStatus, WidgetSample } from './widgetData';
import { curveView, gridColumns, gridGap, gridRowHeight, isAnalysisWidget, liveColumnKey, moveWidget, orderWidgets, resizeWidget, widgetTypes } from './workbench';
import { MathWidget } from './MathWidget';
import type { MathSourceOption } from './MathWidget';
import { createMathSources, MathSourcesContext, usePublishedMathSource } from './MathSources';
import { mathOperations, producesMathSeries, waveformMathSeries } from './mathData';
import { timeLabel, type Device } from './model';
import type { GridRect, WorkbenchWidget, WidgetSource, WidgetConfiguration } from './workbench';
import { waveformTable } from './records';
import type { RecordTable } from './records';

type Gesture = {
  widget: WorkbenchWidget;
  mode: 'move' | 'resize';
  x: number;
  y: number;
  stepX: number;
  pointer: number;
  stacked: boolean;
};

type Placement = { kind: 'rect'; rect: GridRect; overlay: CSSProperties } | { kind: 'reorder'; before: string | null; overlay: CSSProperties };
const rowStep = gridRowHeight + gridGap;

function gridPosition(rect: GridRect): CSSProperties {
  return { gridColumn: (rect.x + 1) + ' / span ' + rect.width, gridRow: (rect.y + 1) + ' / span ' + rect.height };
}

function positionFor(widget: WorkbenchWidget, mode: Gesture['mode'], columns: number, rows: number) {
  return mode === 'move' ? moveWidget(widget.rect, columns, rows) : resizeWidget(widget, columns, rows);
}

export function WidgetGrid({ workbenchId, widgets, devices, availableDevices, samples, editing, selected, select, position, reorder, remove, copy,
  records, saveToRecords, configure, exchanges, runCommand, chooseCommandDevice, controlHost, instrumentControls, physicalDeviceStatus }: {
  workbenchId: string;
  widgets: WorkbenchWidget[];
  devices: Device[];
  availableDevices: Device[];
  samples: WidgetSample[];
  physicalDeviceStatus?: PhysicalDeviceStatus;
  editing: boolean;
  selected: string | null;
  select: (id: string) => void;
  position: (id: string, rect: GridRect) => void;
  reorder: (id: string, before: string | null) => void;
  remove: (id: string) => void;
  copy: (id: string) => void;
  records: SampleTable[];
  saveToRecords: (table: RecordTable) => void;
  configure: (id: string, config: WidgetConfiguration) => void;
  exchanges: Exchange[];
  runCommand?: (device: Device, command: string) => Promise<CommandReply>;
  chooseCommandDevice: (widgetId: string, deviceId?: string) => void;
  controlHost: HTMLElement | null;
  instrumentControls: (source: WidgetSource) => ReactNode;
}) {
  const { t } = useLanguage();
  const { meterReadoutFormat } = useAppearance();
  const [mathSources] = useState(createMathSources);
  const hasAnalysis = widgets.some(({ type }) => isAnalysisWidget(type));
  const physical = !!physicalDeviceStatus;
  const scalarDevices = useMemo(() => devices.filter(device => supportsLiveSource('trend', device, physical)), [devices, physical]);
  const live = useMemo(() => hasAnalysis ? { ...analysisTable(t('实时读数'), scalarDevices, samples, t),
    environment: physical ? 'physical' as const : 'simulation' as const } : undefined,
    [hasAnalysis, scalarDevices, samples, t, physical]);
  const catalogColumns = useMemo(() => new Map(legacyAnalysisSources(availableDevices).map((source, index) =>
    [liveColumnKey(source), index])), [availableDevices]);
  const liveColumns = useMemo(() => live?.sources.map((source) => {
    const key = liveColumnKey(source);
    const index = catalogColumns.get(key);
    return { channel: key, legacyChannel: index === undefined ? undefined : 'column:' + index };
  }), [live?.sources, catalogColumns]);
  const surface = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [preview, setPreview] = useState<Placement | null>(null);
  const ordered = orderWidgets(widgets);
  const mathOptions = useMemo<MathSourceOption[]>(() => {
    if (!widgets.some(({ type }) => type === 'math')) return [];
    const inputs: MathSourceOption[] = [];
    for (const widget of widgets) {
      const source = widget.source;
      const device = devices.find(({ id }) => id === source?.deviceId);
      const name = device?.model ?? t('曲线图');
      if (isAnalysisWidget(widget.type)) {
        inputs.push({ input: { widgetId: widget.id }, label: t('曲线图') + (device ? ' · ' + name : '') + ' · ' + t('当前数据'), includeColumns: true });
      } else if (widget.type === 'waveform' && device && source && supportsLiveSource('waveform', device, physical)) {
        const channels = waveformChannels(device, source);
        channels.forEach((channel) => inputs.push({ input: { widgetId: widget.id, channel }, label: t('波形图') + ' · ' + name + ' · ' + channel }));
      }
    }
    for (const device of devices) {
      const fields = (['trend', 'spectrum'] as const).flatMap(type =>
        supportsLiveSource(type, device, physical) ? sourceFields(type, device) : []);
      for (const field of fields) {
        for (const channel of field.channels ?? [undefined]) {
          inputs.push({ input: { device: { deviceId: device.id, field: field.id, channel } },
            label: [device.model, t(field.label), channel].filter(Boolean).join(' · ') });
        }
      }
    }
    for (const { id: recordId, name, columns } of records) {
      if (recordId) columns.forEach((label, column) => inputs.push({
        input: { recordId, column }, label: [t('记录'), name, label].join(' · '),
      }));
    }
    const labelCounts = new Map<string, number>();
    for (const { label } of inputs) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
    const labelsSeen = new Map<string, number>();
    return inputs.map((option) => {
      if (labelCounts.get(option.label) === 1) return option;
      const ordinal = (labelsSeen.get(option.label) ?? 0) + 1;
      labelsSeen.set(option.label, ordinal);
      return { ...option, label: option.label + ' · #' + ordinal };
    });
  }, [widgets, devices, records, t, physical]);
  const mathByWidget = useMemo(() => {
    const result = new Map<string, { number: number; options: MathSourceOption[] }>();
    const earlier: MathSourceOption[] = [];
    let number = 0;
    // A math card may consume earlier results. Display order can change independently of these dependencies.
    for (const widget of widgets) {
      if (widget.type !== 'math') continue;
      number++;
      result.set(widget.id, { number, options: [...mathOptions, ...earlier] });
      const operation = widget.math?.operation;
      if (operation && operation !== 'fft' && producesMathSeries(operation)) {
        earlier.push({ input: { widgetId: widget.id }, label: t('数学') + ' #' + number + ' · ' + t(mathOperations[operation]) });
      }
    }
    return result;
  }, [widgets, mathOptions, t]);

  useEffect(() => {
    if (!editing) {
      gesture.current = null;
      setPreview(null);
    }
  }, [editing]);

  function isStacked() {
    return surface.current !== null && getComputedStyle(surface.current).display === 'flex';
  }

  function start(event: PointerEvent<HTMLButtonElement>, widget: WorkbenchWidget, mode: Gesture['mode']) {
    if (event.button !== 0 || gesture.current || !surface.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const stepX = (surface.current.getBoundingClientRect().width + gridGap) / gridColumns;
    gesture.current = { widget, mode, x: event.clientX, y: event.clientY, stepX, pointer: event.pointerId, stacked: isStacked() };
    setPreview(fromPointer(event));
  }

  function fromPointer(event: PointerEvent<HTMLButtonElement>): Placement | null {
    const drag = gesture.current;
    const board = surface.current;
    if (!drag || drag.pointer !== event.pointerId || !board) return null;
    const dy = event.clientY - drag.y;
    const rows = Math.round(dy / rowStep);
    if (!drag.stacked) {
      const rect = positionFor(drag.widget, drag.mode, Math.round((event.clientX - drag.x) / drag.stepX), rows);
      return { kind: 'rect', rect, overlay: gridPosition(rect) };
    }
    const cards = Array.from(board.querySelectorAll<HTMLElement>('.dashboard-widget'));
    const card = cards.find((item) => item.dataset.widgetId === drag.widget.id);
    if (!card) return null;
    const boardBox = board.getBoundingClientRect();
    const cardBox = card.getBoundingClientRect();
    if (drag.mode === 'resize') {
      const rect = resizeWidget(drag.widget, 0, rows);
      const baseHeight = parseFloat(getComputedStyle(card).getPropertyValue('--widget-compact-height'));
      const height = Math.max(105, baseHeight + (rect.height - widgetTypes[drag.widget.type].height) * rowStep);
      return { kind: 'rect', rect, overlay: { top: cardBox.top - boardBox.top, height } };
    }
    const center = cardBox.top + cardBox.height / 2 + dy;
    const before = cards.find((item) => {
      if (item === card) return false;
      const box = item.getBoundingClientRect();
      return center < box.top + box.height / 2;
    });
    const next = cards[cards.indexOf(card) + 1];
    if (before === next) return null;
    const top = before?.getBoundingClientRect().top ?? boardBox.bottom;
    return { kind: 'reorder', before: before?.dataset.widgetId ?? null,
      overlay: { top: top - boardBox.top - gridGap / 2, height: 3 } };
  }

  function finish(event: PointerEvent<HTMLButtonElement>) {
    if (gesture.current?.pointer !== event.pointerId) return;
    const placement = fromPointer(event);
    if (placement && gesture.current) {
      const { id } = gesture.current.widget;
      if (placement.kind === 'rect') position(id, placement.rect);
      else reorder(id, placement.before);
    }
    stop();
  }

  function stop(event?: PointerEvent<HTMLButtonElement>) {
    if (event && gesture.current?.pointer !== event.pointerId) return;
    gesture.current = null;
    setPreview(null);
  }

  function adjust(event: KeyboardEvent<HTMLButtonElement>, widget: WorkbenchWidget, mode: Gesture['mode']) {
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!delta) return;
    event.preventDefault();
    if (isStacked()) {
      if (!delta[1]) return;
      if (mode === 'move') {
        const index = ordered.findIndex(({ id }) => id === widget.id);
        const before = ordered[delta[1] < 0 ? index - 1 : index + 2];
        if (before || delta[1] > 0) reorder(widget.id, before?.id ?? null);
      } else position(widget.id, resizeWidget(widget, 0, delta[1]));
      return;
    }
    position(widget.id, positionFor(widget, mode, delta[0], delta[1]));
  }

  function handles(widget: WorkbenchWidget, mode: Gesture['mode']) {
    return {
      onPointerDown: (event: PointerEvent<HTMLButtonElement>) => start(event, widget, mode),
      onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
        if (gesture.current?.pointer === event.pointerId) setPreview(fromPointer(event));
      },
      onPointerUp: finish,
      onPointerCancel: stop,
      onLostPointerCapture: stop,
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => adjust(event, widget, mode),
    };
  }

  return <MathSourcesContext.Provider value={mathSources}><div className="widget-board">
    {widgets.length > 0 ? <div ref={surface} className="widget-grid" data-editing={editing}
      style={{ '--widget-row': gridRowHeight + 'px', '--widget-gap': gridGap + 'px' } as CSSProperties}>
      {ordered.map((widget) => {
        const device = devices.find(({ id }) => id === widget.source?.deviceId);
        const commandStatus = widget.type === 'command' && widget.commandDeviceId ? physicalDeviceStatus?.(widget.commandDeviceId) : undefined;
        const chartKey = 'widget:' + workbenchId + ':' + widget.id;
        const curve = isAnalysisWidget(widget.type);
        const liveColumn = live?.sources.findIndex((source) => source.deviceId === widget.source?.deviceId
          && source.field === widget.source?.field && source.channel === widget.source?.channel) ?? -1;
        const secondary = widget.secondarySource;
        const liveSecond = secondary && live?.sources.findIndex((source) => liveColumnKey(source) === liveColumnKey(secondary));
        const trendUnit = live?.units?.[liveColumn];
        const styleKey = curveView(widget) === 'trend' && trendUnit ? chartKey + ':' + trendUnit : chartKey;
        const math = mathByWidget.get(widget.id);
        // The card retains its data and actions when its controls move in or out of the inspector.
        const host = !editing && selected === widget.id ? controlHost : null;
        return <WidgetCard key={widget.id} widget={widget} device={device} samples={samples} selected={selected === widget.id}
          physicalStatus={device && physicalDeviceStatus?.(device.id)}
          chartKey={chartKey} mathNumber={math?.number} editing={editing} select={() => select(widget.id)} controlHost={host} saveToRecords={saveToRecords}
          content={widget.type === 'command' ? <CommandWidget widget={widget} devices={devices} exchanges={exchanges}
            targetMode={commandTargetMode(!physicalDeviceStatus, commandStatus)}
            runCommand={!physicalDeviceStatus || commandStatus?.canSendCommands ? runCommand : undefined}
            chooseDevice={(id) => chooseCommandDevice(widget.id, id)} controlsHost={host} />
            : widget.type === 'math' ? <MathWidget id={widget.id} records={records} settings={widget.math} options={math?.options ?? mathOptions} devices={devices} samples={samples}
              chartKey={widget.previousSpectrumId ? 'widget:' + workbenchId + ':' + widget.previousSpectrumId + ':spectrum' : chartKey}
              change={(math) => configure(widget.id, { math })} controlsHost={host} saveToRecords={saveToRecords} />
            : curve && live ? <AnalysisPanel live={live} saved={records} chartKey={styleKey}
              engineeringUnits={device?.kind === 'dmm'}
              meterRangeReference={device?.kind === 'dmm' && meterReadoutFormat === 'range'
                ? meterDisplayRange(device, samples.at(-1), live.rows.at(-1)?.[liveColumn]) ?? 0 : undefined}
              settings={widget.analysis ?? defaultAnalysis} changeSettings={(analysis) => configure(widget.id, { analysis })}
              controlsHost={host} saveToRecords={saveToRecords}
              curve={{
                id: widget.id, chartKey, liveColumn, liveSecond, liveColumns: liveColumns ?? [],
                missingLiveSource: !!widget.source && liveColumn < 0,
                instrumentControls: (column) => live.sources[column] && instrumentControls(live.sources[column]),
                selectLiveColumn: (column) => configure(widget.id, { source: live.sources[column],
                  analysis: { ...(widget.analysis ?? defaultAnalysis), source: 'live', column } }),
                selectLiveSecond: (second) => configure(widget.id, { secondarySource: live.sources[second],
                  analysis: { ...(widget.analysis ?? defaultAnalysis), source: 'live', second } }),
              }} /> : undefined}
          editTools={editing ? <>
            <button className="icon-button widget-move" type="button" aria-label={t('移动控件')} title={t('移动控件')} {...handles(widget, 'move')}><Grip size={15} /></button>
            <button className="icon-button widget-copy" type="button" aria-label={t('复制控件')} title={t('复制控件')} onClick={() => copy(widget.id)}><Copy size={14} /></button>
            <button className="icon-button widget-remove" type="button" aria-label={t('移除面板')} title={t('移除面板')} onClick={() => remove(widget.id)}><X size={14} /></button>
            <button className="icon-button widget-resize" type="button" aria-label={t('调整控件大小')} title={t('调整控件大小')} {...handles(widget, 'resize')}><MoveDiagonal2 size={15} /></button>
          </> : null} />;
      })}
      {editing && preview && <div className="widget-placement" style={preview.overlay} aria-hidden="true" />}
    </div> : <p className="panel widget-board-empty">{t('添加控件后即可选择数据源。')}</p>}
  </div></MathSourcesContext.Provider>;
}

function WidgetCard({ widget, device, samples, selected, chartKey, mathNumber, editing, select, editTools, content, controlHost, saveToRecords, physicalStatus }: {
  widget: WorkbenchWidget;
  device: Device | undefined;
  samples: WidgetSample[];
  physicalStatus?: ReturnType<PhysicalDeviceStatus>;
  selected: boolean;
  chartKey: string;
  mathNumber?: number;
  editing: boolean;
  select: () => void;
  editTools: ReactNode;
  content?: ReactNode;
  controlHost: HTMLElement | null;
  saveToRecords: (table: RecordTable) => void;
}) {
  const { t } = useLanguage();
  const appearance = useAppearance();
  const { source, type } = widget;
  const curve = isAnalysisWidget(type);
  const field = device && source ? resolveField(curve ? 'trend' : type, device, source) : undefined;
  // 同图使用示波器的四路区分色，工作台自定义数学图表颜色仍优先。
  const multiTrace = type === 'math' && (!widget.math || widget.math.operation === 'overlay');
  const instrument = multiTrace ? 'scope' : device && device.kind !== 'generic' ? device.kind : 'dmm';
  const channelIndex = channelNames.findIndex((name) => name === source?.channel);
  const title = widget.title ?? t(curve ? '曲线图' : type === 'statistics' ? '数据表' : widgetTypes[type].label);
  const channelColor = instrumentChannelKeys[channelIndex] ?? 'ch1';
  const appearanceType = curve ? 'analysis' : type === 'statistics' ? 'table' : type;
  const chartType = appearanceType === 'analysis' || appearanceType === 'math' || appearanceType === 'waveform' ? appearanceType : undefined;
  const colors = workbenchWidgetCss(appearance, appearanceType, instrument, channelColor);
  const chartColors = chartType ? workbenchChartCss(appearance, chartType) : undefined;
  const trendColor = curve && field && (!widget.analysis || widget.analysis.source === 'live')
    ? { '--screen-a': instrumentColor(appearance, instrument, channelColor) } : undefined;
  const sample = samples.at(-1);
  const snapshot = device && sample?.physical?.[device.id];
  const readbackTime = device && (snapshot && 'scopePeaks' in snapshot ? snapshot.capturedAt : physicalIviReading(sample, device.id)?.time ??
    (source?.channel ? physicalGeneratorReading(sample, device.id, source.channel)?.time : undefined));
  const indicator = source && sample && type === 'indicator' ? indicatorValue(source, sample) : undefined;
  const liveStatus = physicalStatus && (!curve || !widget.analysis || widget.analysis.source === 'live') ? physicalStatus : undefined;
  const scalar = sample && source && field && !curve && type !== 'waveform' && type !== 'indicator' ? scalarSeries(source, samples) : undefined;
  const last = scalar?.points.at(-1)?.value;
  const range = sample && source && device && scalar && type === 'number' ? numericRange(source, device, sample, last) : undefined;
  const displayRange = device?.kind === 'dmm' && appearance.meterReadoutFormat === 'range'
    ? meterDisplayRange(device, sample, last) ?? 0 : undefined;
  const label = curve ? undefined : scalar?.label ?? field?.label;
  const showDevice = device && (!curve || (!!field && (!widget.analysis || widget.analysis.source === 'live')));
  const heading = mathNumber ? title + ' #' + mathNumber : !widget.title && !curve && showDevice ? device.model : title;
  const address = liveStatus && showDevice ? device.address : undefined;
  const channel = source?.channel === 'all' ? undefined : source?.channel;

  const layout = {
    ...gridPosition(widget.rect),
    '--widget-height-delta': (widget.rect.height - widgetTypes[type].height) * rowStep + 'px',
  };
  return <article className="panel dashboard-widget instrument-themed" data-widget-id={widget.id} data-widget-type={type}
    data-widget-selected={selected} style={{ ...colors, ...trendColor, ...chartColors, ...layout }}
    onClick={(event) => { if (!editing && event.target instanceof Element && event.currentTarget.contains(event.target)
      && !event.target.closest('button, input, select, label, dialog')) select(); }}>
    <div className="dashboard-widget-content" inert={editing} aria-hidden={editing || undefined}>
      <div className="dashboard-widget-header">
        {showDevice && <BrandLogo vendor={device.vendor} photo={device.photo} />}
        <div className="dashboard-widget-identity">
          <h2 className="ellipsis" title={address ? heading + ' · ' + address : heading}>{heading}{address && <span className="muted"> · {address}</span>}</h2>
          {(label || (curve && showDevice)) && <p><span className="ellipsis">{label ? t(label) : device?.model}</span>
            {channel && <span className="widget-channel mono">{channel}</span>}</p>}
        </div>
        <div className="dashboard-widget-actions">
          <button className="icon-button" type="button" aria-pressed={selected} aria-controls="widget-properties"
            aria-label={[t('控件属性'), title, device?.model, label ? t(label) : '', source?.channel === 'all' ? '' : source?.channel].filter(Boolean).join(' · ')}
            title={t('控件属性')} onClick={select}><SlidersHorizontal size={14} /></button>
        </div>
      </div>
      {curve && liveStatus && (!liveStatus.connected || (!field && liveStatus.capabilities?.reason)) &&
        <p className="widget-result-empty muted">{t(liveStatus.capabilities?.reason ?? liveStatus.label)}</p>}
      {content ?? (!field || !source || !device ? <button type="button" className="widget-no-source" onClick={select}>
        <ChartLine size={15} />{t(source ? liveStatus?.capabilities?.reason ?? (liveStatus ? '当前连接没有发布此数据项，请更换来源。' : '来源已不可用') : '设置数据源')}
      </button> : liveStatus && !liveStatus.connected ? <p className="widget-result-empty muted">{t(liveStatus.label)}</p>
        : liveStatus?.scope && type === 'waveform' ? <PhysicalWaveWidget key={device.id + ':' + liveStatus.scope.connectionId + ':' + source.channel}
          connection={liveStatus.scope} channel={source.channel} deviceId={device.id} widgetId={widget.id} chartKey={chartKey} save={saveToRecords} />
        : liveStatus && !supportsLiveSource(type, device, true) ? <p className="widget-result-empty muted">{t('暂不支持')}</p>
        : liveStatus && !sample?.physical?.[device.id] ? <p className="widget-result-empty muted">{t(device.kind === 'scope'
          ? '实机示波器需要先启动波形采集。' : '已连接，等待读数')}</p>
        : !sample || (sample.physical && type === 'waveform' && device.kind !== 'generator') ? <p className="widget-result-empty muted">{t('等待读数')}</p>
        : type === 'waveform' ? <WaveWidget key={device.id + ':' + (source.channel ?? '')}
        chartKey={chartKey} widgetId={widget.id} device={device} source={source} sample={sample} controlHost={controlHost} saveToRecords={saveToRecords} />
        : type === 'indicator' ? <div className="widget-indicator" data-on={indicator}
          title={readbackTime ? t('上次回读 {time}', { time: timeLabel(readbackTime) }) : undefined}>
          <Activity size={19} aria-hidden="true" /><strong>{t(indicator === undefined ? '等待读数' : indicator ? '已开启' : '已关闭')}</strong>
        </div> : scalar && <ScalarWidget readbackTime={readbackTime} type={type} data={scalar} instrument={instrument} range={range} displayRange={displayRange} />)}
    </div>
    {editTools && <div className="dashboard-widget-edit">{editTools}</div>}
  </article>;
}

function ScalarWidget({ type, data, instrument, range, displayRange, readbackTime }: {
  readbackTime?: number;
  type: WorkbenchWidget['type'];
  data: ReturnType<typeof scalarSeries>;
  instrument: Parameters<typeof Readout>[0]['instrument'];
  range: ReturnType<typeof numericRange>;
  displayRange?: number;
}) {
  const { t } = useLanguage();
  const { points, unit, precision, quality } = data;
  const meter = instrument === 'dmm';
  const format = (value: number) => meter ? formatPhysicalMeterDisplay(value, unit, precision, displayRange, displayRange !== undefined)
    : { value: value.toFixed(precision), unit };
  const last = points.at(-1)?.value;
  const display = last == null ? undefined : format(last);
  const overload = quality === 'overload';
  if (type === 'number') return <div className="widget-number">
    {!display ? <strong className="widget-no-value mono" title={t(overload ? '超量程' : '等待读数')}>{overload ? 'OL' : '—'}</strong>
      : <Readout value={display.value} unit={display.unit} instrument={instrument} workbench />}
    {readbackTime ? <small className="muted mono ellipsis">{t('上次回读 {time}', { time: timeLabel(readbackTime) })}</small>
      : <RangeBar range={range} value={last} unit={unit} overload={overload} />}
  </div>;
  return <div className="widget-table">
    <table className="mono">
      <thead><tr><th>{t('采样时间')}</th><th>{t('数值')} {!meter && unit && '(' + unit + ')'}</th></tr></thead>
      <tbody>{[...points].reverse().map(({ time, value }) => {
        const cell = value === null ? undefined : format(value);
        return <tr key={time}><td>{new Date(time).toLocaleTimeString()}</td>
          <td>{!cell ? '—' : meter ? [cell.value, cell.unit].filter(Boolean).join(' ') : cell.value}</td></tr>;
      })}</tbody>
    </table>
  </div>;
}

function RangeBar({ range, value, unit, overload }: {
  range: ReturnType<typeof numericRange>;
  value: number | null | undefined;
  unit: string;
  overload: boolean;
}) {
  const { t, language } = useLanguage();
  const rangeLabel = range ? [t(range.label), range.limit, unit].filter((part) => part !== '').join(' ') : t('暂无量程');
  const ratio = range && range.limit > 0 && value != null ? Math.abs(value) / range.limit : undefined;
  const fill = overload ? 100 : ratio === undefined ? undefined : Math.min(100, ratio * 100);
  const percentage = overload ? t('超量程') : ratio === undefined ? '—'
    : new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 1 }).format(ratio);
  return <div className="widget-range mono" data-overrange={overload || (ratio ?? 0) > 1}>
    <div className="widget-range-label"><span className="ellipsis" title={rangeLabel}>{rangeLabel}</span><strong>{percentage}</strong></div>
    {fill === undefined ? <div className="widget-range-track" aria-hidden="true" /> :
      <div className="widget-range-track" role="meter" aria-label={t('量程占比')}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={fill} aria-valuetext={rangeLabel + ' · ' + percentage}>
        <span className="widget-range-fill" style={{ width: fill + '%' }} />
      </div>}
  </div>;
}

const noPreviewMath = {};
function WaveWidget({ chartKey, widgetId, device, source, sample, controlHost, saveToRecords }: {
  chartKey: string; widgetId: string; device: Device; source: WidgetSource; sample: WidgetSample; controlHost: HTMLElement | null;
  saveToRecords: (table: RecordTable) => void;
}) {
  const { t } = useLanguage();
  const appearance = useAppearance();
  const scope = useMemo(() => scopeForDevice(device, sample.scopes[device.id]), [device, sample.scopes]);
  const output = useMemo(() => channelSetting(sample.settings, device.id, source.channel), [sample.settings, device.id, source.channel]);
  const signal = useMemo(() => scopeSignal(sample.settings, sample.generatorId, scope), [sample.settings, sample.generatorId, scope]);
  const scopeMode = device.kind === 'scope';
  const [running, setRunning] = useState(scope.trigger !== 'SINGLE');
  const [time, setTime] = useState(Date.now);
  const [held, setHeld] = useState(() => ({ scope, signal, time }));
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setRunning(scope.trigger !== 'SINGLE');
    const next = Date.now();
    setTime(next);
    setHeld({ scope, signal, time: next });
  }, [scope.trigger]);

  useEffect(() => {
    if (!scopeMode || !running) return;
    const timer = window.setInterval(() => setTime(Date.now()), 120);
    return () => window.clearInterval(timer);
  }, [scopeMode, running]);

  const acquiredScope = running ? scope : held.scope;
  const acquiredSignal = running ? signal : held.signal;
  const acquiredTime = running ? time : held.time;
  const captureTime = scopeMode ? acquiredTime : sample.reading.time;
  const channels = scopeMode ? acquiredScope.channels.map((enabled, index) =>
    enabled && (source.channel === 'all' || source.channel === channelNames[index])) : [true];
  const waveforms = useMemo(() => scopeMode ? scopeFrame(acquiredTime, acquiredScope, acquiredSignal) : undefined,
    [scopeMode, acquiredTime, acquiredScope, acquiredSignal]);
  useWaveformActivity(device.id, acquiredTime, waveforms, channels);
  const read = sample.physical && source.channel ? physicalGeneratorReading(sample, device.id, source.channel) : undefined;
  const hardware = !!sample.physical;
  const preview = useMemo(() => {
    if (scopeMode) return;
    if (!hardware) return simulateGeneratorPreview(output);
    const result = generatorPreview(read?.state);
    if (result) return { scale: result.scale, frame: result.traces, voltsPerDivision: result.volts };
  }, [scopeMode, hardware, output, read]);
  const scale = preview?.scale ?? acquiredScope.scale;
  const traceStyle = workbenchChartStyle(appearance, 'waveform', scopeMode ? 'scope' : 'generator');
  const frameKey = scopeMode ? acquiredTime : hardware ? read?.time ?? -1 : JSON.stringify(output);
  const [clearedFrame, setClearedFrame] = useState<string | number>();
  const hidden = frameKey === clearedFrame;
  const frame = hidden ? undefined : preview?.frame ?? waveforms;
  const clearButton = <ClearChartButton compact restore={hidden}
    onClick={() => setClearedFrame(hidden ? undefined : frameKey)} />;
  const waveformData = useMemo(() => hardware ? noPreviewMath : Object.fromEntries(frame?.flatMap(({ samples }, index) => {
    const channel = scopeMode ? channelNames[index] : source.channel ?? 'CH1';
    const enabled = !scopeMode || acquiredScope.channels[index] && (source.channel === 'all' || source.channel === channel);
    return enabled ? [[channel, { environment: 'simulation' as const, ...waveformMathSeries(samples, scale, captureTime) }]] : [];
  }) ?? []), [frame, scale, scopeMode, acquiredScope.channels, source.channel, captureTime, hardware]);
  usePublishedMathSource(widgetId, waveformData);
  // 参数合成仅供目视预览，禁止作为测量数据发布给数学控件或归档。
  if (hardware && !preview) return <p className="widget-result-empty muted">{t('参数不足或波形暂不支持预览，请读取通道参数。')}</p>;
  const chart = <Plot key={String(hidden)} chartKey={chartKey} mode="waveform" channels={channels} scale={scale} scopeFrame={frame}
    verticalScale={preview ? [preview.voltsPerDivision] : acquiredScope.verticalScale}
    triggerSource={acquiredScope.triggerSource} waveformPreview={!scopeMode} traceStyle={traceStyle}
    previewChannel={source.channel === 'CH2' ? 'b' : 'a'} sweeping={scopeMode ? running : hardware ? read?.output === true : output.output} />;

  return <>
    {controlHost && createPortal(<section className="widget-control-section" aria-label={t('波形')}>
      <div className="widget-control-actions">
        {scopeMode && <>
          <button type="button" className="button"
            onClick={() => { if (running) setHeld({ scope, signal, time }); else setTime(Date.now()); setRunning(!running); }}>
            {running ? <Square size={12} /> : <Play size={13} />}{t(running ? '暂停波形' : '继续波形')}
          </button>
          <button type="button" className="button"
            onClick={() => { setHeld({ scope, signal, time: Date.now() }); setRunning(false); }}><ScanLine size={14} />{t('单次采集')}</button>
        </>}
        {!hardware && <button type="button" className="button" disabled={!frame || !channels.some(Boolean)} onClick={() => {
          const waveform = frame?.flatMap(({ samples }, index) => channels[index]
            ? [{ name: scopeMode ? channelNames[index] : source.channel ?? 'CH1', samples }] : []) ?? [];
          if (waveform.length) saveToRecords({ ...waveformTable(device.model + ' · ' + t('波形'), waveform, scale),
            capturedAt: captureTime, environment: 'simulation' });
        }}>{t('保存到记录')}</button>}
        <button type="button" className="button" onClick={() => setExpanded(true)}><Maximize size={14} />{t('展开图表')}</button>
      </div>
      <ChartStyleControls chartKey={chartKey} fallback={traceStyle} inline />
    </section>, controlHost)}
    <div className="plot-shell widget-plot widget-wave">
      <div className="widget-wave-toolbar">
        <div className="widget-wave-status mono">
          {scopeMode && <span className="widget-wave-state" data-running={running}>
            <span className="status-dot" aria-hidden="true" />{t(running ? '采集中' : '已暂停')}
          </span>}
          {hardware && <span>{t('回读参数预览，非实测波形')}</span>}
          <span>{formatTimebase(scale)}</span>
        </div>
        {clearButton}
      </div>
      {chart}
      {!hidden && waveforms && channels.some(Boolean) && <div className="widget-wave-legend mono">
        {channels.map((enabled, index) => enabled && <span className={'scope-ch' + (index + 1)} key={index}>
          <i />{channelNames[index]} · {waveforms[index].peakToPeak.toFixed(2)} Vpp
        </span>)}
      </div>}
      {!channels.some(Boolean) && <p className="widget-wave-empty">{t('所选通道已关闭')}</p>}
    </div>
    {expanded && <Dialog title={device.model + ' · ' + t(hardware ? '回读参数预览，非实测波形' : '波形')} className="widget-wave-dialog" close={() => setExpanded(false)}>
      <div className="plot-shell" style={{ ...workbenchWidgetCss(appearance, 'waveform', scopeMode ? 'scope' : 'generator'),
        ...workbenchChartCss(appearance, 'waveform') }}>
        {clearButton}
        {chart}
        {!channels.some(Boolean) && <p className="widget-wave-empty">{t('所选通道已关闭')}</p>}
      </div>
    </Dialog>}
  </>;
}
