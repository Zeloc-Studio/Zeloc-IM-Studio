import { fieldUnit, type Adapter, type ChannelSnapshot } from './adapterCore';
import { makeInstrumentService, type SessionTransaction } from './instrumentService';
export { outputParameters } from './instrumentService';
import { generatorReading } from './generatorReading';
import type { PhysicalDmmReading, PhysicalSupplyReading, PhysicalInstrumentReading } from './widgetData';

export type AdapterSession = ReturnType<typeof makeInstrumentService> & {
  adapter: Adapter; match: 'exact' | 'series'; custom: boolean;
  base?: AdapterSession;
  virtual?: boolean;
  settings?: Record<number, ChannelSnapshot>;
  virtualRevision?: string;
  sampling?: boolean;
  sampleContinuously?: (enabled: boolean) => void;
};

export function makeAdapterSession(adapter: Adapter, match: AdapterSession['match'], custom: boolean,
  run: SessionTransaction): AdapterSession {
  return { adapter, match, custom, ...makeInstrumentService({ adapter, match }, run) };
}

// 面板和采集服务共用同一组量程键。字段不存在时由适配表过滤，不向其他档位试发命令。
const meterPrefixes = new Map([['VOLT:DC', 'dcVoltage'], ['VOLT:AC', 'acVoltage'], ['RES', 'resistance']]);
export const meterRangeKeys = Array.from(meterPrefixes.values(), prefix => prefix + 'Range');
export function meterSettingPrefix(mode?: string) { return meterPrefixes.get(mode ?? ''); }

export function mappedReading(a: Adapter, ch: number, snapshot: ChannelSnapshot, previous?: PhysicalInstrumentReading, connectionId?: number) {
  const { data, errors } = snapshot;
  const num = (key: string) => typeof data[key] === 'number' ? data[key] as number : undefined;
  if (a.kind === 'dmm') {
    const field = a.fields.find(f => f.key === 'reading');
    const value = num('reading');
    const prefix = meterSettingPrefix(String(data.mode));
    return {
      function: String(data.mode ?? ''), value: value ?? null, unit: field && fieldUnit(field, data),
      quality: errors.reading?.code === 'overload' ? 'overload' : value === undefined ? 'unavailable' : 'ok',
      range: prefix ? num(prefix + 'Range') : undefined,
    } satisfies PhysicalDmmReading;
  }
  if (a.kind === 'generator') {
    const field = a.fields.find(f => f.key === 'amplitude');
    const vpp = field && fieldUnit(field, data).trim().toUpperCase() === 'VPP';
    return generatorReading(ch, {
      frequency: num('frequency'), amplitude: vpp ? num('amplitude') : undefined,
      output: data.output === 'ON' ? true : data.output === 'OFF' ? false : undefined,
    }, previous, connectionId);
  }
  if (a.kind === 'supply') {
    const output = data.output === 'ON' ? true : data.output === 'OFF' ? false : undefined;
    return { channels: { ...(previous && 'channels' in previous ? previous.channels : {}), ['CH' + ch]: {
      voltage: num('voltage') ?? null, current: num('current') ?? null,
      setVoltage: num('setVoltage'), currentLimit: num('currentLimit'), output,
    } } } satisfies PhysicalSupplyReading;
  }
}
