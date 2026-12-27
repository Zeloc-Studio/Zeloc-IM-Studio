import { nextReadDelay } from './acquisitionTiming';
import { readChannel, type Adapter } from './adapterCore';
import type { resolveDriver } from './adapterRegistry';
import { mappedReading, meterRangeKeys } from './adapterSession';
import type { Device } from './model';
import { readConfiguredMeter, readMeterControls, resolvePhysicalMeterControls, writeMeterControl,
  type MeterControlChange, type MeterControlState, type PhysicalMeterControls } from './physicalMeterControls';
import type { PhysicalDmmReading, PhysicalSupplyReading } from './widgetData';

type Driver = ReturnType<typeof resolveDriver>;
type Profile = Parameters<typeof resolveDriver>[0] & Pick<Device, 'iviClass'>;
type Reading = PhysicalDmmReading | PhysicalSupplyReading;
type Exchange = (command: string, query: boolean, measurement?: boolean) => Promise<string>;
type SettingsTransaction = (task: (send: (command: string, query: boolean) => Promise<string>) =>
  Promise<MeterControlState>) => Promise<MeterControlState>;

export type InstrumentPolling = { kind: 'mapped'; adapter: Adapter } | { kind: 'native' } | { kind: 'supply' }
  | { kind: 'configured'; profile: PhysicalMeterControls };

type Binding = { polling?: InstrumentPolling; profile?: PhysicalMeterControls };

// 每次打开或重连时绑定一次。旧版档案可能只定义设置，没有采样指令。
export function bindMeterSupply(device: Profile, driver: Driver, identity: string): Binding {
  if (driver.type === 'ivi') return (device.iviClass ?? 'IviDmm') === 'IviDmm'
    ? { polling: { kind: 'native' } } : {};
  if (driver.type === 'supply') return driver.accepts(identity) ? { polling: { kind: 'supply' } } : {};
  if (driver.type !== 'meter' && driver.type !== 'configured') return {};
  const profile = resolvePhysicalMeterControls(device, identity);
  if (!profile || device.adapter) return {};
  if (driver.type === 'meter') return { profile, polling: { kind: 'native' } };
  return { profile, polling: profile.mode.options.some(option => option.sampling)
    ? { kind: 'configured', profile } : undefined };
}

export function makeMeterSettingsService(profile: PhysicalMeterControls, transact: SettingsTransaction) {
  return {
    profile,
    read: () => transact(send => readMeterControls(profile, send)),
    // 档位核对、值域校验、单次写入及完整回读共用同一事务。差异交给界面显示实际值。
    write: (change: MeterControlChange, expectedMode?: MeterControlState['mode']) =>
      transact(send => writeMeterControl(profile, change, send, expectedMode)),
  };
}

export type MeterSettingsService = ReturnType<typeof makeMeterSettingsService>;
export const supplyInterval = 1000;
export function nextSampleDelay(route: InstrumentPolling, serial: boolean, elapsed: number) {
  if (route.kind === 'mapped') return route.adapter.kind === 'supply' ? supplyInterval : 250;
  return route.kind === 'supply' ? supplyInterval : nextReadDelay(serial ? 'serialMeter' : 'meter', elapsed);
}

type SampleIo = {
  readInstrument: (includeRange: boolean) => Promise<Reading>;
  exchange: Exchange;
  active: () => boolean;
};

// 采样由连接管理器串行调度，不在当前轮询中嵌套面板事务。取消时丢弃整帧。
export async function sampleMeterSupply(route: InstrumentPolling, includeRange: boolean, io: SampleIo): Promise<Reading | undefined> {
  if (!io.active()) return;
  if (route.kind === 'native' || route.kind === 'supply') {
    const reading = await io.readInstrument(includeRange);
    if (!io.active()) return;
    if (route.kind === 'supply' ? !('channels' in reading) : !('function' in reading)) throw new Error('Unexpected instrument reading');
    return reading;
  }
  if (route.kind === 'configured') {
    const reading = await readConfiguredMeter(route.profile, io.exchange, includeRange);
    return io.active() ? reading : undefined;
  }
  const a = route.adapter;
  if (a.kind !== 'dmm' && a.kind !== 'supply') throw new Error('Unsupported sampling profile');
  const wanted = a.kind === 'dmm'
    ? ['mode', 'reading', ...(includeRange ? meterRangeKeys : [])]
    : ['voltage', 'current', 'output', 'setVoltage', 'currentLimit'];
  const keys = a.fields.filter(f => wanted.includes(f.key)).map(f => f.key);
  let reading: Reading | undefined;
  for (let ch = 1; ch <= a.channels; ch++) {
    const result = await readChannel(a, ch, (cmd, query) => io.exchange(cmd, query, true), keys);
    if (!io.active()) return;
    const next = mappedReading(a, ch, result, reading);
    if (!next || !('function' in next || 'channels' in next)) throw new Error('Unexpected instrument reading');
    reading = next;
  }
  return reading;
}
