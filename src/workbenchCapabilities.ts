import type { InstrumentConnectionView } from './useInstrumentSessions';
import type { Device } from './model';
import type { MessageKey } from './i18n';
import { selectAdapter } from './adapterRegistry';
import { describeInstrument } from './instrumentCapabilities';
import { iviFields, type IviFieldId } from './iviReadings';
import type { Adapter } from './adapterCore';

export type WorkbenchField = IviFieldId | 'measurement' | 'voltage' | 'current' | 'power' | 'output' | 'waveform' | 'peakToPeak' | 'enabled' | 'frequency' | 'amplitude';
export type WorkbenchCapabilities = { fields: WorkbenchField[]; ivi?: ReturnType<typeof iviFields>; reason?: MessageKey; channels?: number; connectionId?: number };
const unavailable = '当前驱动没有向工作台发布这类数据。';
const mismatch = '当前档案与实机身份不匹配，请核对仪器档案。';

// 工作台只能订阅驱动确实发布的数据。仪器支持某条 SCPI、具有预览图或可读 IVI 属性均不等于发布实时波形。
function published(kind: Device['kind'], keys: Set<string>, adapter?: Adapter): WorkbenchField[] {
  const fields: WorkbenchField[] = [];
  if (kind === 'dmm' && keys.has('reading') && keys.has('mode')) fields.push('measurement');
  if (kind === 'scope' && keys.has('waveform') && !adapter) fields.push('waveform', 'peakToPeak', 'enabled');
  if (kind === 'supply') {
    if (keys.has('voltage')) fields.push('voltage');
    if (keys.has('current')) fields.push('current');
    if (keys.has('voltage') && keys.has('current')) fields.push('power');
  }
  if (kind === 'generator') {
    if (keys.has('frequency')) fields.push('frequency');
    const amp = adapter?.fields.find(f => f.key === 'amplitude');
    if (keys.has('amplitude') && (!adapter || (amp?.type === 'number' &&
        (amp.unit?.toUpperCase() === 'VPP' || amp.unitFrom || amp.unitsByMode)))) fields.push('amplitude');
  }
  if ((kind === 'supply' || kind === 'generator') && keys.has('output')) fields.push('output');
  return fields;
}

export function workbenchCapabilities(d: Device, connection?: InstrumentConnectionView): WorkbenchCapabilities {
  // 离线可预先绑定已声明的数据源。连接成功后只信任本次会话。
  if (connection?.status !== 'connected') {
    const report = describeInstrument(d);
    const keys = new Set(report.features.filter(f => f.access === 'read' || f.access === 'readWrite').map(f => f.key));
    const fields = report.driver === 'ivi' && d.kind === 'dmm' ? ['measurement'] as const :
      d.kind === 'scope' && d.transport === 'RS-232' ? [] : published(d.kind, keys, selectAdapter(d));
    return { fields: [...fields], channels: report.channels, reason: connection?.label ?? '仪器未连接' };
  }
  const { connectionId, mapping, physicalChannels, generatorProfile, iviDriver } = connection;
  const result = (fields: WorkbenchField[], reason: MessageKey = unavailable): WorkbenchCapabilities =>
    ({ fields, connectionId, channels: physicalChannels, reason: fields.length ? undefined : reason });
  if (connection.mappingMismatch || connection.meterIdentityMismatch || generatorProfile?.mismatch) return result([], mismatch);
  if (iviDriver) {
    if (d.kind === 'dmm' && connection.showMeterPanel) return result(['measurement']);
    const read = connection.iviReading;
    if (!read || read.connectionId !== connectionId || read.ivi.iviClass !== d.iviClass)
      return result([], connection.readIvi ? '请先读取 IVI 通道设置。' : '当前 IVI 驱动没有向工作台发布这类数据。');
    const ivi = iviFields(read);
    return { ...result(ivi.map(f => f.id)), ivi };
  }
  if (mapping) {
    const a = mapping.adapter;
    if (a.kind !== d.kind) return result([], mismatch);
    if (a.kind === 'scope') return result([], '当前型号只支持参数设置，未接入波形采集。');
    return result(published(a.kind, new Set(a.fields.map(f => f.key)), a));
  }
  if (d.kind === 'scope') return result(connection.scopeProfile?.waveform && connection.scopeSession &&
    connection.transport !== 'serial' ? ['waveform', 'peakToPeak', 'enabled'] : [], '当前连接不提供波形采集。');
  if (d.kind === 'dmm' && connection.showMeterPanel) return result(['measurement']);
  if (d.kind === 'supply' && connection.showSupplyPanel) return result(['voltage', 'current', 'power', 'output']);
  if (d.kind === 'generator' && connection.readGenerator) {
    const fields: WorkbenchField[] = ['frequency', 'amplitude', 'output'];
    // 仅原生参数回读具备构建预览所需的波形、偏置和形状参数。
    if (generatorProfile) fields.push('waveform');
    return result(fields);
  }
  return result([]);
}
