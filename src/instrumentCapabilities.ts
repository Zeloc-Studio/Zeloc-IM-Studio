import { resolveDriver } from './adapterRegistry';
import { nativeCapabilities, type Access, type HardwareTest } from './nativeCapabilities';
import { physicalMeterControlsSchema } from './physicalMeterControls';
import type { Device, Kind } from './model';

// 键名在同一类别内保持稳定。这里只枚举仪器端功能，本地绘图和分析不依赖实机声明。
export const featureCatalog: Record<Kind, readonly string[]> = {
  dmm: ['reading', 'mode', 'range', 'nplc', 'autoZero', 'inputImpedance', 'dcVoltageRange', 'dcVoltageAutoRange',
    'dcVoltageNplc', 'acVoltageRange', 'acVoltageAutoRange', 'resistanceRange', 'resistanceAutoRange', 'resistanceNplc', 'buffer', 'trigger'],
  scope: ['waveform', 'channelDisplay', 'verticalScale', 'offset', 'channelUnit', 'coupling', 'bandwidthLimit',
    'inputImpedance', 'probeRatio', 'invert', 'timebaseMode', 'timebase', 'timeOffset', 'triggerSweep', 'triggerSource',
    'triggerSlope', 'triggerStatus', 'acquisitionMode', 'sampleRate', 'memoryDepth'],
  supply: ['output', 'masterOutput', 'voltage', 'current', 'power', 'setVoltage', 'currentLimit', 'regulation',
    'ovp', 'ocp', 'otp', 'tracking', 'list', 'remoteSense'],
  generator: ['output', 'mode', 'waveform', 'frequency', 'amplitude', 'amplitudeUnit', 'offset', 'phase', 'duty',
    'symmetry', 'load', 'polarity', 'width', 'rise', 'fall', 'stdev', 'bandEnabled', 'bandwidth', 'arb', 'arbUpload',
    'modulation', 'sweep', 'burst'],
  generic: [],
};
type Profile = Parameters<typeof resolveDriver>[0];
type Driver = 'mapped' | 'custom' | 'configured' | 'native' | 'ivi' | 'invalid' | 'terminal';
export type Feature = {
  key: string;
  access: Access | 'unknown' | 'unsupported' | 'unmapped';
  verification: 'pending' | 'verified' | 'unknown';
  unit?: string;
  evidence?: string;
  tested?: HardwareTest;
};
export type CapabilityReport = { kind: Kind; driver: Driver; channels?: number; features: Feature[] };

// 只读投影，不探测总线。声明、当前会话许可和实机验收是三个不同问题。
export function describeInstrument(device: Profile): CapabilityReport {
  const { kind } = device;
  const driver = resolveDriver(device);
  const entries = new Map<string, Feature>();
  function expose(key: string, access: Access, unit?: string) {
    entries.set(key, { key, access, verification: 'pending', unit });
  }
  function report(driver: Driver, channels?: number): CapabilityReport {
    const keys = new Set([...featureCatalog[kind], ...entries.keys()]);
    const features = Array.from(keys, (key): Feature =>
      entries.get(key) ?? { key, access: 'unknown', verification: 'unknown' });
    return { kind, driver, channels, features };
  }
  if (driver.type === 'ivi' || driver.type === 'invalid') return report(driver.type);
  if (driver.type === 'mapped') {
    for (const f of driver.adapter.fields) expose(f.key, f.write ? 'readWrite' : 'read', f.unit);
    for (const g of driver.adapter.gaps ?? []) entries.set(g.key,
      { key: g.key, access: g.status, evidence: g.evidence, verification: 'unknown' });
    return report(device.adapter ? 'custom' : 'mapped', driver.adapter.channels);
  }
  if (driver.type === 'configured') {
    const parsed = physicalMeterControlsSchema.safeParse(device.meterControls);
    if (!parsed.success) return report('invalid');
    const { mode, settings } = parsed.data;
    expose('mode', 'readWrite');
    if (mode.options.some(o => o.sampling)) expose('reading', 'read');
    for (const row of Array.isArray(settings) ? settings : settings ? [settings] : []) {
      for (const key of ['range', 'nplc', 'autoZero', 'inputImpedance'] as const) {
        if (row[key]) expose(key, 'readWrite');
      }
    }
    return report('configured', 1);
  }
  const native = nativeCapabilities(device);
  if (!native) return report('terminal');
  for (const [key, access] of Object.entries(native.fields)) expose(key, access);
  for (const [key, tested] of Object.entries(native.tested ?? {})) {
    const entry = entries.get(key);
    if (entry) entries.set(key, { ...entry, verification: 'verified', tested });
  }
  return report('native', native.channels);
}

// AI 只接收受限的能力摘要，避免附带命令模板、地址和自定义证据文本。
export function describeForAi(device: Device, simulationEnabled: boolean) {
  const { kind, driver, channels, features } = describeInstrument(device);
  return { source: 'staticProfile', grantsControl: false, simulationEnabled, kind, driver, channels,
    features: features.map(({ key, access, verification, unit, tested }) => ({ key, access, verification, unit, tested })) };
}
