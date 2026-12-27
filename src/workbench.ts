import { defaultMetrics, metricDefinitions } from './model';
import type { Workbench } from './model';
import type { LegacyExtension } from './extensions';
import type { MessageKey } from './i18n';
import type { AnalysisSettings } from './analysis';
import type { CurveSpectrumOptions, SpectrumTrace } from './spectrum';
import type { MathInput, MathSettings } from './mathData';

export const widgetTypes = {
  number: { label: '数值', width: 4, height: 3, minWidth: 3, minHeight: 3 },
  trend: { label: '趋势曲线', width: 6, height: 5, minWidth: 4, minHeight: 4 },
  waveform: { label: '波形图', width: 12, height: 7, minWidth: 4, minHeight: 4 },
  table: { label: '数据表', width: 5, height: 5, minWidth: 3, minHeight: 4 },
  statistics: { label: '统计', width: 4, height: 3, minWidth: 3, minHeight: 3 },
  indicator: { label: '状态指示', width: 3, height: 2, minWidth: 3, minHeight: 2 },
  analysis: { label: '曲线图', width: 12, height: 8, minWidth: 6, minHeight: 5 },
  spectrum: { label: '频谱预览', width: 12, height: 9, minWidth: 6, minHeight: 5 },
  command: { label: '命令', width: 8, height: 5, minWidth: 4, minHeight: 4 },
  math: { label: '数学', width: 12, height: 8, minWidth: 5, minHeight: 4 },
} satisfies Record<string, { label: MessageKey; width: number; height: number; minWidth: number; minHeight: number }>;

export type WidgetType = keyof typeof widgetTypes;
export function isAnalysisWidget(type: WidgetType) {
  return type === 'trend' || type === 'analysis' || type === 'spectrum';
}
// Legacy widget types retain their grid sizes.
export const widgetTypeKeys = ['number', 'analysis', 'waveform', 'table', 'indicator', 'math', 'command'] as const;
export type CurveView = 'trend' | 'analysis' | 'spectrum';
export type WidgetView = CurveView | 'waveform';
export type WidgetConfiguration = Pick<WorkbenchWidget, 'analysis' | 'source' | 'secondarySource' | 'math'>;

export function liveColumnKey({ deviceId, field, channel }: WidgetSource) {
  return 'live:' + JSON.stringify([deviceId, field, channel]);
}
export const gridColumns = 12;
export const gridRowHeight = 38;
export const gridGap = 8;

export type GridRect = { x: number; y: number; width: number; height: number };
export type WidgetSource = { deviceId: string; field: string; channel?: string };
export type WorkbenchWidget = {
  secondarySource?: WidgetSource;
  id: string;
  type: WidgetType;
  rect: GridRect;
  title?: string;
  source?: WidgetSource;
  analysis?: AnalysisSettings;
  spectrum?: SpectrumTrace[];
  spectrumEnabled?: boolean;
  curveSpectrum?: CurveSpectrumOptions;
  spectrumMaximumHz?: string;
  view?: WidgetView;
  math?: MathSettings;
  previousSpectrumId?: string;
  commandDeviceId?: string;
  commandShortcuts?: { deviceId: string; command: string }[];
};

export function curveView(widget: WorkbenchWidget): CurveView {
  return widget.view && widget.view !== 'waveform' ? widget.view : widget.type === 'spectrum' ? 'spectrum'
    : widget.type === 'analysis' ? 'analysis' : 'trend';
}

function overlaps(a: GridRect, b: GridRect) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function openRect({ width, height }: Pick<GridRect, 'width' | 'height'>, widgets: WorkbenchWidget[]): GridRect {
  const bottom = Math.max(0, ...widgets.map(({ rect }) => rect.y + rect.height));
  for (let y = 0; y < bottom; y++) {
    for (let x = 0; x <= gridColumns - width; x++) {
      const rect = { x, y, width, height };
      if (!widgets.some((widget) => overlaps(rect, widget.rect))) return rect;
    }
  }
  return { x: 0, y: bottom, width, height };
}

export function newWidget(id: string, type: WidgetType, widgets: WorkbenchWidget[], source?: WidgetSource): WorkbenchWidget {
  return { id, type, source, rect: openRect(widgetTypes[type], widgets) };
}

export function duplicateWidget(widget: WorkbenchWidget, id: string, widgets: WorkbenchWidget[]): WorkbenchWidget {
  return { ...widget, id, rect: openRect(widget.rect, widgets), previousSpectrumId: undefined };
}

export function workbenchLayout(workbench: Workbench): WorkbenchWidget[] {
  if (workbench.widgets) return workbench.widgets;
  // Reconstruct legacy metric cards until the user saves a widget layout.
  const widgets: WorkbenchWidget[] = [];
  const included = (id: string) => !workbench.deviceIds || workbench.deviceIds.includes(id);
  for (const metric of workbench.metrics ?? defaultMetrics) {
    const definition = metricDefinitions[metric];
    if (!definition) continue;
    const field = metric === 'reference' || metric === 'voltage' ? 'measurement' : metric;
    widgets.push(newWidget(metric, 'number', widgets, included(definition.deviceId)
      ? { deviceId: definition.deviceId, field, channel: definition.channel } : undefined));
  }
  widgets.push(newWidget('scope', 'waveform', widgets, included('scope')
    ? { deviceId: 'scope', field: 'waveform', channel: 'all' } : undefined));
  return widgets;
}

export function restoreBuiltInWidgets(workbenches: Workbench[], plugins: LegacyExtension[]) {
  const spectrumEnabled = plugins.some(({ widget, enabled }) => widget === 'spectrum' && enabled);
  const analysisEnabled = (plugins.find(({ id }) => id === 'labdeck.analysis')?.enabled ?? true)
    || plugins.some(({ widget, enabled }) => widget === 'analysis' && enabled);
  const statisticsEnabled = plugins.some(({ widget, enabled }) => widget === 'statistics' && enabled);
  const sequenceEnabled = plugins.some(({ widget, enabled }) => widget === 'sequence' && enabled);
  return workbenches.map((saved) => {
    // 旧档案只移除已退役的跨图开关，不改变控件和仪器绑定。
    const { linkCharts: _legacy, ...workbench } = saved as Workbench & { linkCharts?: unknown };
    if (workbench.analysisWidgetsMigrated && workbench.statisticsWidgetMigrated && workbench.commandWidgetMigrated && workbench.mathWidgetsMigrated) return workbench;
    const widgets = [...workbenchLayout(workbench)];
    if (!workbench.analysisWidgetsMigrated) {
      if (spectrumEnabled && !widgets.some(({ type }) => type === 'spectrum')) widgets.push(newWidget('legacy-spectrum', 'spectrum', widgets));
      if (analysisEnabled && !widgets.some(({ type }) => type === 'analysis')) widgets.push(newWidget('legacy-analysis', 'analysis', widgets));
    }
    const voltageMeter = metricDefinitions.voltage.deviceId;
    if (!workbench.statisticsWidgetMigrated && statisticsEnabled && !widgets.some(({ type, source }) =>
      type === 'statistics' && source?.deviceId === voltageMeter && source.field === 'measurement')) {
      widgets.push(newWidget('legacy-statistics', 'statistics', widgets, !workbench.deviceIds || workbench.deviceIds.includes(voltageMeter)
        ? { deviceId: voltageMeter, field: 'measurement' } : undefined));
    }
    if (!workbench.commandWidgetMigrated && (sequenceEnabled || workbench.sequence)) {
      const commandShortcuts = workbench.sequence?.steps.flatMap(({ deviceId, command }) =>
        deviceId && command.trim() ? [{ deviceId, command: command.trim() }] : []);
      widgets.push({ ...newWidget('legacy-command', 'command', widgets),
        commandDeviceId: commandShortcuts?.[0]?.deviceId, commandShortcuts });
    }
    return { ...workbench, widgets: workbench.mathWidgetsMigrated ? widgets : migrateMathWidgets(widgets),
      analysisWidgetsMigrated: true, statisticsWidgetMigrated: true, commandWidgetMigrated: true, mathWidgetsMigrated: true };
  });
}

function migrateMathWidgets(widgets: WorkbenchWidget[]) {
  const updated = [...widgets];
  const processed = new Map<string, MathInput>();
  for (const [index, widget] of widgets.entries()) {
    const add = (suffix: string, math: MathSettings) => {
      const id = widget.id + ':math:' + suffix;
      updated.push({ ...newWidget(id, 'math', updated), math });
      return { widgetId: id };
    };
    if (widget.type === 'statistics') {
      const first = widget.source && { device: widget.source };
      updated[index] = { ...widget, type: 'math', source: undefined, math: { operation: 'statistics', first } };
      continue;
    }
    if (widget.type === 'table' && widget.source) {
      add('summary', { operation: 'statistics', first: { device: widget.source } });
      continue;
    }
    const config = widget.analysis;
    if (!config || !isAnalysisWidget(widget.type) || widget.type === 'spectrum') continue;
    const first = { widgetId: widget.id };
    const column = (index: number): MathInput => ({ widgetId: widget.id, channel: 'column:' + index });
    const operation = config.operation ?? config.view;
    const filter = config.filter === 'average' || config.filter === 'outliers' || config.filter === 'temperature' ? config.filter : undefined;
    const parameters = { width: config.windowSize, referenceTemperature: config.referenceTemperature,
      temperatureCoefficient: config.temperatureCoefficient, temperatureShift: config.temperatureShift };
    if (operation === 'difference' || operation === 'ratio') {
      processed.set(widget.id, add('primary', { operation, first, second: column(config.second), filter,
        temperature: filter === 'temperature' ? column(config.temperatureColumn) : undefined, ...parameters }));
    } else if (filter) {
      processed.set(widget.id, add('primary', { operation: filter, first,
        second: filter === 'temperature' ? column(config.temperatureColumn) : undefined, ...parameters }));
    }
    const result = processed.get(widget.id) ?? first;
    if (config.view === 'histogram') add('histogram', { operation: 'histogram', first: result });
    if (config.lower || config.upper) add('limits', { operation: 'limits', first: result, lower: config.lower, upper: config.upper });
    for (const overlay of config.overlays ?? []) {
      const first = column(overlay.first);
      if (overlay.operation === 'difference' || overlay.operation === 'ratio') {
        add('layer:' + overlay.id, { operation: overlay.operation, first, second: column(overlay.second),
          filter: overlay.filter === 'raw' ? undefined : overlay.filter, width: overlay.window });
      } else {
        add('layer:' + overlay.id, { operation: overlay.filter === 'raw' ? 'series' : overlay.filter, first, width: overlay.window });
      }
    }
  }
  moveSpectraToMath(widgets, updated, processed);
  return updated;
}

function moveSpectraToMath(widgets: WorkbenchWidget[], updated: WorkbenchWidget[], processed: Map<string, MathInput>) {
  // 仅在旧工作台只有一个已绑定的波形时继承它，避免把未绑定频谱错接到演示仪器。
  const waves = widgets.filter(({ type, source }) => type === 'waveform' && source?.field === 'waveform');
  const single = waves.length === 1 ? waves[0] : undefined;
  widgets.forEach((widget, index) => {
    const curve = isAnalysisWidget(widget.type);
    const waveform = widget.type === 'waveform';
    const saved = widget.spectrum ?? [];
    const enabled = curve ? widget.spectrumEnabled ?? curveView(widget) === 'spectrum' : widget.view === 'spectrum';
    if (widget.type !== 'spectrum' && (!(curve || waveform)
      || !(enabled || saved.length || widget.curveSpectrum || widget.spectrumMaximumHz))) return;
    const defaultInput: MathInput | undefined = waveform
      ? widget.source && { widgetId: widget.id, channel: widget.source.channel === 'all' ? 'CH1' : widget.source.channel ?? 'CH1' }
      : curve && widget.type !== 'spectrum' ? processed.get(widget.id) ?? { widgetId: widget.id } : undefined;
    const traces = curve && widget.curveSpectrum ? [widget.curveSpectrum]
      : saved.length ? saved : [undefined];
    traces.forEach((trace, traceIndex) => {
      const bound = trace && 'source' in trace ? trace.source : widget.type === 'spectrum' ? widget.source : undefined;
      const channel = bound?.field === 'waveform' && (!bound.channel || bound.channel === 'all') ? 'CH1' : bound?.channel;
      const first = bound ? (waveform && bound.deviceId === widget.source?.deviceId
        && (widget.source.channel === 'all' || widget.source.channel === channel)
        ? { widgetId: widget.id, channel } : { device: { ...bound, channel } })
        : widget.type === 'spectrum' && single
          ? { widgetId: single.id, channel: single.source?.channel === 'all' ? 'CH1' : single.source?.channel ?? 'CH1' }
        : defaultInput;
      const math: MathSettings = { operation: 'fft', first, size: widget.curveSpectrum?.size,
        window: trace?.window, removeDc: trace?.removeDc, maximumHz: widget.spectrumMaximumHz };
      if (widget.type === 'spectrum' && traceIndex === 0) {
        updated[index] = { ...widget, type: 'math', source: undefined, math, previousSpectrumId: widget.id };
      } else {
        updated.push({ ...newWidget(widget.id + ':math:fft:' + traceIndex, 'math', updated), math,
          previousSpectrumId: traceIndex === 0 ? widget.id : undefined });
      }
    });
  });
}

export function moveWidget(rect: GridRect, dx: number, dy: number): GridRect {
  return { ...rect, x: Math.max(0, Math.min(gridColumns - rect.width, rect.x + dx)), y: Math.max(0, rect.y + dy) };
}

export function resizeWidget(widget: WorkbenchWidget, dx: number, dy: number): GridRect {
  const { rect, type } = widget;
  const { minWidth, minHeight } = widgetTypes[type];
  return {
    ...rect,
    width: Math.max(minWidth, Math.min(gridColumns - rect.x, rect.width + dx)),
    height: Math.max(minHeight, Math.min(24, rect.height + dy)),
  };
}

export function orderWidgets(widgets: WorkbenchWidget[]) {
  return [...widgets].sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
}

function placeBelowCollisions(rect: GridRect, placed: WorkbenchWidget[]) {
  for (;;) {
    const collisions = placed.filter((item) => overlaps(item.rect, rect));
    if (!collisions.length) return rect;
    rect = { ...rect, y: Math.max(...collisions.map((item) => item.rect.y + item.rect.height)) };
  }
}

// Keep the column and width when a single-column view reorders the desktop layout.
export function moveStackedWidget(widgets: WorkbenchWidget[], id: string, beforeId: string | null) {
  const ordered = orderWidgets(widgets);
  const from = ordered.findIndex((widget) => widget.id === id);
  const before = beforeId === null ? ordered.length : ordered.findIndex((widget) => widget.id === beforeId);
  if (from < 0 || before < 0 || before === from || before === from + 1) return widgets;
  const [moved] = ordered.splice(from, 1);
  const to = before > from ? before - 1 : before;
  const anchor = ordered[to] ?? ordered[to - 1];
  ordered.splice(to, 0, { ...moved, rect: { ...moved.rect, y: anchor.rect.y } });

  const placed: WorkbenchWidget[] = [];
  for (const widget of ordered) {
    const previous = placed.at(-1)?.rect;
    const firstRow = previous ? previous.y + Number(widget.rect.x <= previous.x) : 0;
    const start = widget.rect.y >= firstRow ? widget.rect : { ...widget.rect, y: firstRow };
    const rect = placeBelowCollisions(start, placed);
    placed.push(rect === widget.rect ? widget : { ...widget, rect });
  }
  const byId = new Map(placed.map((widget) => [widget.id, widget]));
  return widgets.map((widget) => byId.get(widget.id)!);
}

export function placeWidget(widgets: WorkbenchWidget[], id: string, target: GridRect): WorkbenchWidget[] {
  const moved = widgets.find((widget) => widget.id === id);
  if (!moved || Object.keys(target).every((key) => target[key as keyof GridRect] === moved.rect[key as keyof GridRect])) return widgets;
  const placed: WorkbenchWidget[] = [{ ...moved, rect: target }];
  for (const widget of orderWidgets(widgets)) {
    if (widget.id === id) continue;
    const rect = placeBelowCollisions(widget.rect, placed);
    placed.push(rect === widget.rect ? widget : { ...widget, rect });
  }
  const byId = new Map(placed.map((widget) => [widget.id, widget]));
  return widgets.map((widget) => byId.get(widget.id)!);
}
