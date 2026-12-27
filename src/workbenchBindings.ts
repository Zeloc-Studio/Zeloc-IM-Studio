import { defaultAnalysis } from './analysis';
import type { SampleTable } from './analysis';
import { mathInputDeviceId, readLiveColumn, remapWidgetSources } from './configTransfer';
import type { Device, Workbench } from './model';
import { analysisSources, legacyAnalysisSources, resolveField } from './widgetData';
import { isAnalysisWidget, liveColumnKey, workbenchLayout } from './workbench';
import type { WidgetSource, WidgetType, WorkbenchWidget } from './workbench';

export function setWorkbenchDeviceSelection(workbench: Workbench, previousSelection: Device[], deviceIds?: string[]) {
  const columns = analysisSources(previousSelection);
  const widgets = workbenchLayout(workbench).map((widget) => {
    if (!isAnalysisWidget(widget.type) || widget.analysis?.source?.startsWith('saved:')) return widget;
    const sourceAt = (index: number) => columns[Math.min(index, columns.length - 1)];
    const { analysis } = widget;
    const temperature = analysis?.source === 'live' && analysis.filter === 'temperature' && !analysis.temperatureSourceKey
      ? sourceAt(analysis.temperatureColumn) : undefined;
    return { ...widget, source: widget.source ?? sourceAt(analysis?.column ?? 0),
      secondarySource: widget.secondarySource ?? sourceAt(analysis?.second ?? 1),
      analysis: temperature && analysis ? { ...analysis, temperatureSourceKey: liveColumnKey(temperature) } : analysis };
  });
  return { ...workbench, widgets, deviceIds };
}

export function workbenchDeviceUsage(workbench: Workbench, devices: Device[], savedTables: SampleTable[]) {
  const included = workbench.deviceIds && new Set(workbench.deviceIds);
  const selected = included ? devices.filter(({ id }) => included.has(id)) : devices;
  const selectedById = new Map(selected.map((device) => [device.id, device]));
  const widgets = workbenchLayout(workbench);
  const savedSources = new Set(savedTables.map(({ id }, index) => 'saved:' + (id ?? index)));
  const liveCurves = widgets.filter(({ type, analysis }) => isAnalysisWidget(type) && !savedSources.has(analysis?.source ?? 'live'));
  const liveCurveIds = new Set(liveCurves.map(({ id }) => id));
  const liveSources = liveCurves.length ? analysisSources(selected) : [];
  const liveByKey = new Map(liveSources.map((source) => [liveColumnKey(source), source]));
  const used = new Set<string>();
  const add = (id?: string) => { if (id && selectedById.has(id)) used.add(id); };
  const addLiveKey = (key: string) => add(liveByKey.get(key)?.deviceId);
  const addCurveSource = (source: WidgetSource | undefined, index: number) => {
    const chosen = source ?? liveSources[Math.max(0, Math.min(index, liveSources.length - 1))];
    if (chosen) addLiveKey(liveColumnKey(chosen));
  };

  for (const widget of liveCurves) {
    const settings = widget.analysis ?? defaultAnalysis;
    const operation = settings.operation ?? settings.view;
    addCurveSource(widget.source, settings.column);
    if (settings.view === 'xy' || operation === 'difference' || operation === 'ratio') {
      addCurveSource(widget.secondarySource, settings.second);
    }
    for (const key of settings.comparisonColumns ?? []) addLiveKey(key);
    if (settings.filter === 'temperature') {
      if (settings.temperatureSourceKey) addLiveKey(settings.temperatureSourceKey);
      else addCurveSource(undefined, settings.temperatureColumn);
    }
  }
  let legacyColumns: WidgetSource[] | undefined;
  for (const { type, source, commandDeviceId, math } of widgets) {
    if (type === 'command') {
      add(commandDeviceId);
    } else if (type === 'math' && math) {
      const { operation, first, second, third, filter, temperature } = math;
      const inputs = [first];
      if (['difference', 'ratio', 'temperature', 'aging'].includes(operation)) inputs.push(second);
      if (operation === 'aging') inputs.push(third);
      if (operation === 'overlay') inputs.push(second, third, math.fourth);
      if ((operation === 'difference' || operation === 'ratio') && filter === 'temperature') inputs.push(temperature);
      for (const input of inputs) {
        if (!input) continue;
        if ('widgetId' in input) {
          if (!liveCurveIds.has(input.widgetId)) continue;
          const column = /^column:(\d+)$/.exec(input.channel ?? '');
          if (column) {
            // Legacy math columns are indexed against the complete device list.
            legacyColumns ??= legacyAnalysisSources(devices);
            const source = legacyColumns[Number(column[1])];
            if (source) addLiveKey(liveColumnKey(source));
            continue;
          }
        }
        add(mathInputDeviceId(input));
      }
    } else if (source && !isAnalysisWidget(type)) {
      const device = selectedById.get(source.deviceId);
      if (device && resolveField(type, device, source)) add(device.id);
    }
  }
  return { selected, used };
}

// 只提供候选，不能按名称、设备顺序或旧端口自动替换。一个档案的全部读数都要兼容。
export function sourceReplacements(widgets: WorkbenchWidget[], available: Device[], online: Device[], selected: Device[]) {
  const needs = new Map<string, { type: WidgetType; source: WidgetSource }[]>();
  const add = (type: WidgetType, source?: WidgetSource) => {
    if (!source) return;
    const list = needs.get(source.deviceId) ?? [];
    list.push({ type, source });
    needs.set(source.deviceId, list);
  };
  const addColumn = (key?: string) => {
    const column = readLiveColumn(key);
    if (column) add('analysis', { deviceId: column[0], field: column[1], channel: column[2] ?? undefined });
  };
  for (const { type, source, secondarySource, analysis, math, spectrum } of widgets) {
    if (type === 'command' || analysis?.source?.startsWith('saved:')) continue;
    add(isAnalysisWidget(type) ? 'analysis' : type, source);
    if (secondarySource && (analysis?.view === 'xy' || ['difference', 'ratio'].includes(analysis?.operation ?? analysis?.view ?? ''))) {
      add('analysis', secondarySource);
    }
    for (const trace of spectrum ?? []) add('spectrum', trace.source);
    for (const key of analysis?.comparisonColumns ?? []) addColumn(key);
    if (analysis?.filter === 'temperature') addColumn(analysis.temperatureSourceKey);
    for (const input of [math?.first, math?.second, math?.third, math?.fourth, math?.temperature]) {
      if (input && 'device' in input) add(input.device.field === 'waveform' ? 'waveform' : 'analysis', input.device);
      if (input && 'widgetId' in input) addColumn(input.channel);
    }
  }
  return available.flatMap(from => {
    const fields = needs.get(from.id);
    if (!fields || (online.some(d => d.id === from.id) && selected.some(d => d.id === from.id))) return [];
    const matches = online.filter(to => to.kind === from.kind && fields.every(({ type, source }) =>
      resolveField(type, to, source)));
    const candidates = matches.some(to => to.id === from.id) ? matches.filter(to => to.id === from.id) : matches;
    return candidates.length ? [{ from, candidates }] : [];
  });
}

export function switchWorkbenchSource(bench: Workbench, selected: Device[], from: string, to: string) {
  // 旧档案可能仍被命令控件或其他操作引用，保留它。全部设备模式仍保持动态。
  const ids = bench.deviceIds && [...new Set([...bench.deviceIds, to])];
  const next = setWorkbenchDeviceSelection(bench, selected, ids);
  return { ...next, widgets: remapWidgetSources(next.widgets, id => id === from ? to : id) };
}
