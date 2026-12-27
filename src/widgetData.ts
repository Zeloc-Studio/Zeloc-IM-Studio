import { deviceChannelCount, deviceChannels } from './deviceChannels';
import { supply2231aChannelCount } from './instrumentProfiles';
import { channelNames, meterModes } from './InstrumentPanel';
import { defaultScope, defaultSetting, measurements, channelSetting } from './instrumentSettings';
import type { ChannelSettings, DeviceSetting, Measurement, ScopeSettings } from './instrumentSettings';
import { virtualScopeFrame } from './virtualWave';
import { measurementModeForFunction, meterValue, simulatedMeterRange, supplyValues } from './simulatedControls';
import { outputLimits, scopeVerticalDivisions } from './model';
import type { Device, Reading } from './model';
import type { MessageKey } from './i18n';
import type { WidgetSource, WidgetType } from './workbench';
import { iviFields, iviScalars, iviValue, type IviReading } from './iviReadings';
import type { GeneratorReading } from './generatorReading';
import type { WorkbenchCapabilities, WorkbenchField } from './workbenchCapabilities';
import { updatedAt, type SampleTable } from './analysis';

export { channelSetting } from './instrumentSettings';
export { measurementModeForFunction as physicalMeasurementMode } from './simulatedControls';
export type { ChannelSettings } from './instrumentSettings';
export type ScopeConfigurations = Record<string, ScopeSettings>;
export type PhysicalDmmReading = {
  function: string;
  value: number | null;
  unit?: string;
  range?: number;
  quality: 'ok' | 'overload' | 'unavailable';
};
export type PhysicalSupplyReading = {
  channels: Partial<Record<string, { voltage: number | null; current: number | null; setVoltage?: number; currentLimit?: number; output?: boolean }>>;
  output?: boolean;
};
export type PhysicalInstrumentReading = PhysicalDmmReading | PhysicalSupplyReading | GeneratorReading | IviReading | import('./scopeReadback').ScopeReadback;
export type PhysicalDeviceStatus = (deviceId: string) => { capabilities?: WorkbenchCapabilities; ivi?: import('./useInstrumentSessions').InstrumentConnectionView; mappedChannels?: number; supply?: boolean; scope?: import('./useInstrumentSessions').InstrumentConnectionView; connected: boolean; canSendCommands: boolean; label: MessageKey };
type SampleSettings = { settings: ChannelSettings; scopes: ScopeConfigurations; generatorId?: string };
export type SimulatedWidgetSample = SampleSettings & { reading: Reading; physical?: never; pausedMeters?: ReadonlySet<string> };
export type PhysicalWidgetSample = SampleSettings & { reading: Pick<Reading, 'time'>; physical: Record<string, PhysicalInstrumentReading> };
export type WidgetSample = SimulatedWidgetSample | PhysicalWidgetSample;

function physicalInstrumentReading(sample: WidgetSample | undefined, deviceId: string) {
  return sample?.physical && Object.hasOwn(sample.physical, deviceId) ? sample.physical[deviceId] : undefined;
}

export function physicalDmmReading(sample: WidgetSample | undefined, deviceId: string) {
  const reading = physicalInstrumentReading(sample, deviceId);
  return reading && 'function' in reading ? reading : undefined;
}

export function physicalSupplyReading(sample: WidgetSample | undefined, deviceId: string) {
  const reading = physicalInstrumentReading(sample, deviceId);
  return reading && 'channels' in reading ? reading : undefined;
}

export function physicalIviReading(sample: WidgetSample | undefined, deviceId: string) {
  const reading = physicalInstrumentReading(sample, deviceId);
  return reading && 'ivi' in reading ? reading : undefined;
}

export function physicalGeneratorReading(sample: WidgetSample | undefined, deviceId: string, channel: string) {
  const reading = physicalInstrumentReading(sample, deviceId);
  return reading && 'generator' in reading ? reading.generator[channel] : undefined;
}

export function hasPhysicalValues(sample: WidgetSample | undefined, deviceId: string) {
  const reading = physicalInstrumentReading(sample, deviceId);
  if (reading && 'scopePeaks' in reading) return Object.keys(reading.scopePeaks).length > 0;
  if (reading && 'ivi' in reading) return iviFields(reading).some(f => !f.indicator);
  if (reading && 'generator' in reading) return Object.values(reading.generator)
    .some(ch => ch.frequency !== undefined || ch.amplitude !== undefined);
  return Boolean(measurementModeForFunction(physicalDmmReading(sample, deviceId)?.function) ||
    Object.values(physicalSupplyReading(sample, deviceId)?.channels ?? {}).some((channel) =>
      channel && (channel.voltage !== null || channel.current !== null)));
}

type Scalar = {
  label: MessageKey;
  unit: string;
  precision: number;
};
const scalarFields = {
  ...iviScalars,
  measurement: { label: '当前测量值', unit: '', precision: 5 },
  voltage: { label: '输出电压', unit: 'V', precision: 3 },
  current: { label: '输出电流', unit: 'A', precision: 4 },
  power: { label: '输出功率', unit: 'W', precision: 4 },
  frequency: { label: '信号频率', unit: 'kHz', precision: 3 },
  amplitude: { label: '输出幅值', unit: 'Vpp', precision: 3 },
  peakToPeak: { label: '峰峰值', unit: 'Vpp', precision: 3 },
} satisfies Record<string, Scalar>;

type NumericField = keyof typeof scalarFields;
type FieldGroup = { id: string; label: MessageKey; channels?: readonly string[] };

// 仅标记工作台投影，不向档案或迁移 JSON 写入当前会话的字段。
const capabilities = Symbol('workbenchCapabilities');
type WorkbenchDevice = Device & { [capabilities]?: WorkbenchCapabilities };
export function workspaceCapability(device: WorkbenchDevice) { return device[capabilities]; }

// 连接后以本次会话确认的通道数为准。只更新工作台视图，保留用户编辑的档案和模拟配置。
export function workspaceDevices(devices: Device[], status?: PhysicalDeviceStatus) {
  if (!status) return devices;
  let effective = devices;
  devices.forEach((device, index) => {
    const connection = status(device.id);
    const live = connection.capabilities;
    const channels = live?.channels ?? (connection.connected && (connection.mappedChannels ??
      (connection.supply ? supply2231aChannelCount : connection.scope?.scopeProfile?.channels)));
    if (!live && (!channels || deviceChannelCount(device) === channels)) return;
    if (effective === devices) effective = devices.slice();
    const view: WorkbenchDevice = { ...device, [capabilities]: live };
    if (channels) view.channelCount = channels;
    effective[index] = view;
  });
  return effective;
}

// 带会话的工作台按实际发布字段过滤；没有会话投影的旧配置沿用历史类别判断。
export function supportsLiveSource(type: WidgetType, device: Device, physical: boolean) {
  if (!physical) return true;
  if (workspaceCapability(device)) return sourceFields(type, device).length > 0;
  if (type === 'waveform' || type === 'spectrum') return device.kind === 'scope';
  return device.kind === 'dmm' || device.kind === 'supply';
}

export function sourceFields(type: WidgetType, device: Device, channelCount?: number): FieldGroup[] {
  const fields = defaultFields(type, device, channelCount);
  const live = workspaceCapability(device);
  if (!live || channelCount !== undefined) return fields;
  if (device.kind === 'generator' && type === 'spectrum') return [];
  if (live.ivi) {
    if (type === 'command' || type === 'math' || type === 'waveform' || type === 'spectrum') return [];
    return live.ivi.filter(f => f.indicator === (type === 'indicator'));
  }
  return fields.filter(f => live.fields.includes(f.id as WorkbenchField)).map(f => {
    if (f.id === 'waveform' && device.kind === 'generator') return { ...f, label: '回读参数预览，非实测波形' };
    if (f.id === 'frequency') return { ...f, label: '信号源设定频率' };
    if (f.id === 'amplitude') return { ...f, label: '信号源设定幅值' };
    return f;
  });
}

function defaultFields(type: WidgetType, device: Device, channelCount?: number): FieldGroup[] {
  if (type === 'command' || type === 'math') return [];
  const names = channelCount === undefined ? deviceChannels(device) : channelNames.slice(0, channelCount);
  const channels = device.kind === 'dmm' || device.kind === 'generic' ? undefined : names;
  if (type === 'waveform' || type === 'spectrum') {
    if (device.kind === 'scope') return [{ id: 'waveform', label: '波形', channels: type === 'spectrum' ? names : ['all', ...names] }];
    return device.kind === 'generator' ? [{ id: 'waveform', label: '输出波形预览', channels }] : [];
  }
  if (type === 'indicator') {
    if (device.kind === 'scope') return [{ id: 'enabled', label: '通道状态', channels }];
    return device.kind === 'supply' || device.kind === 'generator' ? [{ id: 'output', label: '输出状态', channels }] : [];
  }
  const fields: NumericField[] = {
    dmm: ['measurement'], supply: ['voltage', 'current', 'power'],
    generator: ['frequency', 'amplitude'], scope: ['peakToPeak'], generic: [],
  }[device.kind] as NumericField[];
  return fields.map((id) => ({ id, label: scalarFields[id].label, channels }));
}

export function resolveField(type: WidgetType, device: Device, source: WidgetSource) {
  return sourceFields(type, device).find(({ id, channels }) =>
    id === source.field && (channels ? source.channel !== undefined && channels.includes(source.channel) : !source.channel));
}

export function waveformChannels(device: Device, source: WidgetSource) {
  if (device.id !== source.deviceId || !resolveField('waveform', device, source)) return [];
  return sourceFields('spectrum', device)[0]?.channels?.filter(
    (channel) => source.channel === 'all' || source.channel === channel) ?? [];
}

// 早期数学控件只保存 column:N。还原旧列顺序后按设备 ID 和通道匹配，避免少了两列就读到下一台设备。
export function legacyAnalysisSources(devices: Device[]) {
  return collectSources(devices, { scope: 4, supply: 3, generator: 2 });
}

export function analysisSources(devices: Device[]): WidgetSource[] {
  return collectSources(devices);
}

function collectSources(devices: Device[], legacyCounts?: Partial<Record<Device['kind'], number>>): WidgetSource[] {
  return devices.flatMap((device) => sourceFields('analysis', device, legacyCounts?.[device.kind]).flatMap((field) =>
    (field.channels ?? [undefined]).map((channel) => ({ deviceId: device.id, field: field.id, channel }))));
}

// 没有明确接线配置时，只在唯一模拟信号源存在时联动；多台时保留示波器独立演示信号。
export function simulatedGeneratorId(devices: readonly Device[]) {
  const generators = devices.filter(({ kind }) => kind === 'generator');
  return generators.length === 1 ? generators[0].id : undefined;
}

export function scopeSignal(settings: ChannelSettings, generatorId?: string, scope?: ScopeSettings) {
  if (scope?.source) return channelSetting(settings, scope.source.id, scope.source.channel);
  return generatorId ? channelSetting(settings, generatorId) : defaultSetting;
}

export function scopeFrame(time: number, scope: ScopeSettings, signal: DeviceSetting) {
  return virtualScopeFrame(time, scope, signal);
}

// A sample can feed several widgets. Reuse the waveform calculation until that snapshot expires.
const scopePeaks = new WeakMap<WidgetSample, Map<string, number[]>>();

function scopePeak(sample: WidgetSample, id: string, index: number) {
  const scope = sample.scopes[id] ?? defaultScope;
  if (!scope.channels[index]) return null;
  let peaksByDevice = scopePeaks.get(sample);
  if (!peaksByDevice) {
    peaksByDevice = new Map();
    scopePeaks.set(sample, peaksByDevice);
  }
  let peaks = peaksByDevice.get(id);
  if (!peaks) {
    peaks = scopeFrame(sample.reading.time, scope, scopeSignal(sample.settings, sample.generatorId, scope)).map(({ peakToPeak }) => peakToPeak);
    peaksByDevice.set(id, peaks);
  }
  return peaks[index];
}

function sampleValue(source: WidgetSource, sample: WidgetSample): number | null {
  const { deviceId, channel, field } = source;
  if (sample.physical) {
    if (channel && field === 'peakToPeak') {
      const frame = physicalInstrumentReading(sample, deviceId);
      return frame && 'scopePeaks' in frame ? frame.scopePeaks[channel] ?? null : null;
    }
    if (channel && Object.hasOwn(iviScalars, field)) {
      const snapshot = physicalIviReading(sample, deviceId);
      const value = snapshot && iviValue(snapshot, field, channel);
      return typeof value === 'number' ? value : null;
    }
    if (channel && (field === 'frequency' || field === 'amplitude')) {
      const value = physicalGeneratorReading(sample, deviceId, channel)?.[field];
      return value === undefined ? null : field === 'frequency' ? value / 1000 : value;
    }
    if (channel && (field === 'voltage' || field === 'current' || field === 'power')) {
      const reading = physicalSupplyReading(sample, deviceId)?.channels[channel];
      if (!reading) return null;
      if (field !== 'power') return reading[field];
      return reading.voltage === null || reading.current === null ? null : reading.voltage * reading.current;
    }
    const measured = field === 'measurement' ? physicalDmmReading(sample, deviceId) : undefined;
    return measured?.quality === 'ok' && typeof measured.value === 'number' && Number.isFinite(measured.value)
      && physicalMeterQuantity(measured)?.unit !== undefined ? measured.value : null;
  }
  const setting = channelSetting(sample.settings, deviceId, channel);
  switch (field) {
    case 'measurement': {
      if (sample.pausedMeters?.has(deviceId)) return null;
      const value = meterValue(sample.reading, deviceId, setting);
      const range = simulatedMeterRange(setting);
      return range === 'auto' || Math.abs(value) <= range ? value : null;
    }
    case 'voltage':
    case 'current':
    case 'power': {
      const values = supplyValues(sample.reading.current, setting);
      return field === 'power' ? values.voltage * values.current : values[field];
    }
    case 'frequency': return setting.output ? setting.frequency : 0;
    case 'amplitude': return setting.output ? setting.amplitude : 0;
    case 'peakToPeak': return scopePeak(sample, deviceId, channelNames.findIndex((name) => name === channel));
    default: return null;
  }
}

export type WidgetPoint = { time: number; value: number | null };

const engineeringUnits = new Set(['V', 'A', 'Ω', 'F', 'Hz', 's']);
const engineeringPrefixes = [
  { scale: 1e9, prefix: 'G' }, { scale: 1e6, prefix: 'M' }, { scale: 1e3, prefix: 'k' },
  { scale: 1, prefix: '' }, { scale: 1e-3, prefix: 'm' }, { scale: 1e-6, prefix: 'µ' },
  { scale: 1e-9, prefix: 'n' }, { scale: 1e-12, prefix: 'p' },
] as const;
const decimalFormats = new Map<string, Intl.NumberFormat>();
const meterDigits = 10;

function formatMeterDecimal(value: number, decimals: number, fixed: boolean) {
  const key = (fixed ? 'fixed:' : 'auto:') + decimals;
  let format = decimalFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: decimals,
      minimumFractionDigits: fixed ? decimals : 0,
    });
    decimalFormats.set(key, format);
  }
  return format.format(value).replace(/^-(0(?:\.0+)?)$/, '$1');
}

export function formatPhysicalMeterDisplay(value: number, unit: string, precision: number, reference = value, fixed = false) {
  let displayUnit = unit;
  let scale = 1;
  if (engineeringUnits.has(unit) && reference !== 0 && Number.isFinite(reference)) {
    const magnitude = Math.abs(reference);
    const selected = engineeringPrefixes.find(({ scale }) => magnitude >= scale) ?? engineeringPrefixes.at(-1)!;
    displayUnit = selected.prefix + unit;
    scale = selected.scale;
  }
  const scaled = value / scale;
  if (!Number.isFinite(scaled) || Math.abs(scaled) >= 10 ** meterDigits) return { value: '---', unit: displayUnit };
  const width = fixed && engineeringUnits.has(unit) ? Math.max(Math.abs(scaled), Math.abs(reference / scale)) : Math.abs(scaled);
  const integerDigits = width < 1 ? 1 : String(Math.trunc(width)).length;
  const decimals = Math.max(0, Math.min(precision, meterDigits - integerDigits));
  let label = formatMeterDecimal(scaled, decimals, fixed);
  if (decimals > 0 && label.replace(/\D/g, '').length > meterDigits) label = formatMeterDecimal(scaled, decimals - 1, fixed);
  return { value: label.replace(/\D/g, '').length <= meterDigits ? label : '---', unit: displayUnit };
}

export function meterDisplayRange(device: Device, sample: WidgetSample | undefined, value: number | null | undefined) {
  if (!sample) return undefined;
  return numericRange({ deviceId: device.id, field: 'measurement' }, device, sample, value)?.limit;
}

export function scalarSeries(source: WidgetSource, samples: WidgetSample[], capture = false) {
  const current = samples.at(-1);
  const physical = Boolean(current?.physical);
  const currentReading = physicalInstrumentReading(current, source.deviceId);
  const generator = currentReading && 'generator' in currentReading ? currentReading : undefined;
  const isMeter = source.field === 'measurement';
  const field = scalarFields[source.field as NumericField];
  let mode: Measurement | undefined;
  let unit: string | undefined;
  const points: WidgetPoint[] = [];
  for (let index = samples.length - 1; index >= 0; index--) {
    const sample = samples[index];
    const quantity = isMeter ? meterQuantity(sample, source.deviceId) : undefined;
    // 保留无读数的时间点，遇到不同的测量模式或单位时停止合并曲线。
    if (Boolean(sample.physical) !== physical || (mode && quantity?.mode && quantity.mode !== mode)
      || (unit !== undefined && quantity?.unit !== undefined && quantity.unit !== unit)) break;
    mode ??= quantity?.mode;
    unit ??= quantity?.unit;
    const reading = physicalInstrumentReading(sample, source.deviceId);
    // 实时曲线只显示本次连接的数据。保存记录时保留断开前的历史与断开时的空值。
    if (!capture && physical && (source.field === 'frequency' || source.field === 'amplitude') &&
        (!generator || !reading || !('generator' in reading) || reading.connectionId !== generator.connectionId)) break;
    if (!capture && physical && Object.hasOwn(iviScalars, source.field) &&
        (!reading || !('ivi' in reading) || !currentReading || !('ivi' in currentReading) ||
         reading.connectionId !== currentReading.connectionId)) break;
    const prior = physicalInstrumentReading(samples[index - 1], source.deviceId);
    if (reading && reading === prior) continue;
    // 多通道分开回读时，CH2 的刷新不能给 CH1 凭空增加采样点。
    if (source.channel && reading && 'channels' in reading && prior && 'channels' in prior &&
        reading.channels[source.channel] === prior.channels[source.channel]) continue;
    if (source.channel && reading && 'generator' in reading && prior && 'generator' in prior &&
        reading.generator[source.channel] === prior.generator[source.channel]) continue;
    points.push({ time: sample.reading.time, value: sampleValue(source, sample) });
  }
  const precision = mode ? measurements[mode].precision : field.precision;
  const latestValue = current ? sampleValue(source, current) : null;
  const overload = physical ? physicalDmmReading(current, source.deviceId)?.quality === 'overload'
    : latestValue === null && !!current && !current.physical && !current.pausedMeters?.has(source.deviceId);
  const quality: PhysicalDmmReading['quality'] = overload ? 'overload' : latestValue == null ? 'unavailable' : 'ok';
  return {
    unit: unit ?? field.unit,
    precision: isMeter && physical ? Math.max(precision, unit === 'F' ? 12 : 9) : precision,
    points: points.reverse(),
    label: physical && source.field === 'frequency' ? '信号源设定频率' as const :
      physical && source.field === 'amplitude' ? '信号源设定幅值' as const : mode ?? field.label,
    quality: isMeter ? quality : undefined,
    physical: physical && isMeter,
  };
}

function physicalMeterQuantity(reading: PhysicalDmmReading | undefined) {
  const mode = measurementModeForFunction(reading?.function);
  if (!mode) return;
  const configurableUnit = mode === '温度' || mode === '交流电压';
  const unit = reading?.unit ?? (configurableUnit ? undefined : measurements[mode].unit);
  return { mode, unit };
}

function meterQuantity(sample: WidgetSample, deviceId: string) {
  if (sample.physical) return physicalMeterQuantity(physicalDmmReading(sample, deviceId));
  const mode = channelSetting(sample.settings, deviceId).mode;
  return { mode, unit: measurements[mode].unit };
}

export function analysisTable(name: string, devices: Device[], samples: WidgetSample[],
  t: (key: MessageKey) => string, capture = false): SampleTable & { sources: WidgetSource[] } {
  type Column = { source: WidgetSource; name: string; unit: string; points: WidgetPoint[] };
  const models = new Map(devices.map(({ id, model }) => [id, model]));
  const observed = capture && samples.at(-1)?.physical
    ? new Set(samples.flatMap((sample) => Object.keys(sample.physical ?? {}))) : undefined;
  // 驱动已声明的列可在首笔回读前绑定，否则仅打开工作台时无法选择第一条信号源曲线。
  const columns = (samples.length || (!capture && devices.some(workspaceCapability)) ? analysisSources(devices) : []).flatMap<Column>((source) => {
    if (observed && !observed.has(source.deviceId)) return [];
    if (observed && source.field !== 'measurement' && !samples.some(sample => {
      if (!source.channel) return false;
      if (source.field === 'peakToPeak' || Object.hasOwn(iviScalars, source.field)) return sampleValue(source, sample) !== null;
      if (source.field === 'frequency' || source.field === 'amplitude')
        return physicalGeneratorReading(sample, source.deviceId, source.channel)?.[source.field] !== undefined;
      return !!physicalSupplyReading(sample, source.deviceId)?.channels[source.channel];
    })) return [];
    const model = models.get(source.deviceId);
    if (capture && source.field === 'measurement') {
      const quantities = samples.map((sample) => meterQuantity(sample, source.deviceId));
      const columns = new Map<string, { mode: Measurement; unit: string }>();
      for (const quantity of quantities) {
        if (quantity?.unit !== undefined) columns.set(JSON.stringify([quantity.mode, quantity.unit]), { mode: quantity.mode, unit: quantity.unit });
      }
      return [...columns.values()].map(({ mode, unit }) => ({ source, unit,
        name: model + ' · ' + t(mode) + ' (' + unit + ')',
        points: samples.map((sample, index) => {
          const reading = physicalDmmReading(sample, source.deviceId);
          const repeated = reading && reading === physicalDmmReading(samples[index - 1], source.deviceId);
          const value = !repeated && quantities[index]?.mode === mode && quantities[index]?.unit === unit
            ? sampleValue(source, sample) : null;
          return { time: sample.reading.time, value };
        }) }));
    }
    const series = scalarSeries(source, samples, capture);
    const projected = devices.find(d => d.id === source.deviceId);
    const field = projected && workspaceCapability(projected) && sourceFields('analysis', projected).find(f => f.id === source.field);
    const label = [model, source.channel, t(field && projected?.kind === 'generator' ? field.label : series.label)].filter(Boolean).join(' · ');
    return { ...series, source, name: series.unit ? label + ' (' + series.unit + ')' : label };
  });
  const valuesByTime = columns.map(({ points }) => new Map(points.map(({ time, value }) => [time, value])));
  return {
    ...(!capture && samples.at(-1)?.physical
      ? { [updatedAt]: (column: number, time: number) => valuesByTime[column]?.has(time) ?? false } : {}),
    environment: samples.at(-1)?.physical ? 'physical' : samples.length ? 'simulation' : undefined,
    name, columns: columns.map((series) => series.name), units: columns.map((series) => series.unit),
    sources: columns.map((series) => series.source), timestamps: samples.map(({ reading }) => reading.time),
    rows: samples.map(({ reading }) => valuesByTime.map((values) => values.get(reading.time) ?? null)),
  };
}

export function numericRange(source: WidgetSource, device: Device, sample: WidgetSample, value: number | null | undefined):
  { label: MessageKey; limit: number } | undefined {
  const { deviceId, channel, field } = source;
  if (device.id !== deviceId || !resolveField('number', device, source)) return;
  if (sample.physical) {
    const limit = field === 'measurement' ? physicalDmmReading(sample, deviceId)?.range : undefined;
    if (typeof limit === 'number' && Number.isFinite(limit) && limit > 0) return { label: '量程', limit };
    return;
  }
  const setting = channelSetting(sample.settings, deviceId, channel);
  switch (field) {
    case 'measurement': {
      const range = simulatedMeterRange(setting);
      if (range !== 'auto') return { label: '量程', limit: range };
      if (value == null) return;
      const ranges = meterModes().find(({ mode }) => mode === setting.mode)?.ranges;
      const ordered = ranges?.filter((range) => Number.isFinite(range) && range > 0).sort((a, b) => a - b);
      const limit = ordered?.find((range) => range >= Math.abs(value)) ?? ordered?.at(-1);
      if (limit !== undefined) return { label: '模拟自动量程', limit };
      return;
    }
    case 'voltage': return { label: '上限', limit: outputLimits.supply.voltage };
    case 'current': return { label: '电流限制', limit: setting.limit };
    case 'power': return { label: '上限', limit: setting.voltage * setting.limit };
    case 'frequency': return { label: '上限', limit: outputLimits.generator.frequency };
    case 'amplitude': return { label: '上限', limit: outputLimits.generator.amplitude };
    case 'peakToPeak': {
      const scope = sample.scopes[deviceId] ?? defaultScope;
      const index = channelNames.findIndex((name) => name === channel);
      return { label: '垂直满幅', limit: (scope.verticalScale[index] ?? 1) * scopeVerticalDivisions };
    }
  }
}

export function indicatorValue(source: WidgetSource, sample: WidgetSample) {
  const snapshot = physicalIviReading(sample, source.deviceId);
  if (snapshot && source.channel) {
    const value = iviValue(snapshot, source.field, source.channel);
    return typeof value === 'boolean' ? value : undefined;
  }
  if (sample.physical && source.channel && source.field === 'enabled') {
    const frame = physicalInstrumentReading(sample, source.deviceId);
    // 工作流可以只采一路，不能据此把其余通道显示为已关闭。
    if (frame && 'scopePeaks' in frame) return Object.hasOwn(frame.scopePeaks, source.channel) ? true : frame.complete ? false : undefined;
    return;
  }
  if (sample.physical) return source.field === 'output' && source.channel
    ? physicalSupplyReading(sample, source.deviceId)?.channels[source.channel]?.output ??
      physicalGeneratorReading(sample, source.deviceId, source.channel)?.output : undefined;
  return source.field === 'enabled'
    ? (sample.scopes[source.deviceId] ?? defaultScope).channels[channelNames.findIndex((name) => name === source.channel)]
    : channelSetting(sample.settings, source.deviceId, source.channel).output;
}
