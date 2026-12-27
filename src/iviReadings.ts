import type { MessageKey } from './i18n';
import type { IviSnapshot } from './useInstrumentSessions';

export type IviReading = { ivi: IviSnapshot; time: number; connectionId: number };

// IVI 返回驱动自己的通道名称，保存绑定时保留原名。设定值和实测值分别使用独立的字段。
export const iviScalars = {
  iviVoltage: { label: '设定电压', unit: 'V', precision: 4 },
  iviLimit: { label: '电流限制', unit: 'A', precision: 4 },
  iviFrequency: { label: '信号源设定频率', unit: 'Hz', precision: 3 },
  iviAmplitude: { label: '信号源设定幅值', unit: 'V', precision: 4 },
  iviOffset: { label: '偏置', unit: 'V', precision: 4 },
  iviRange: { label: '垂直满量程', unit: 'V', precision: 4 },
  iviVerticalOffset: { label: '垂直偏移', unit: 'V', precision: 4 },
} as const satisfies Record<string, { label: MessageKey; unit: string; precision: number }>;
export type IviFieldId = keyof typeof iviScalars | 'iviOutput' | 'iviEnabled';
const keys: Record<string, Partial<Record<IviFieldId, string>>> = {
  IviDCPwr: { iviVoltage: 'voltageLevel', iviLimit: 'currentLimit', iviOutput: 'outputEnabled' },
  IviFgen: { iviFrequency: 'frequency', iviAmplitude: 'amplitude', iviOffset: 'offset', iviOutput: 'outputEnabled' },
  IviScope: { iviRange: 'verticalRange', iviVerticalOffset: 'verticalOffset', iviEnabled: 'enabled' },
};

export function iviReading(snapshot: IviSnapshot, driver: string, connectionId: number): IviReading {
  const names = new Set<string>();
  if (!Object.hasOwn(keys, driver) || snapshot.iviClass !== driver || !Array.isArray(snapshot.channels) || !snapshot.channels.length ||
      snapshot.channels.some(({ name, values }) => {
        if (!name?.trim() || !values || names.has(name.toLowerCase())) return true;
        names.add(name.toLowerCase());
        return false;
      })) throw new Error('IVI_UNSUPPORTED: invalid channel snapshot');
  return { ivi: snapshot, time: Date.now(), connectionId };
}

function valueFor(driver: string, field: string, values: IviSnapshot['channels'][number]['values']) {
  const key = keys[driver]?.[field as IviFieldId];
  if (!key || !Object.hasOwn(values, key)) return;
  const value = values[key];
  if (field === 'iviEnabled' || field === 'iviOutput') return typeof value === 'boolean' ? value : undefined;
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function iviValue(reading: IviReading, field: string, channel: string) {
  const data = reading.ivi.channels.find(row => row.name === channel);
  return data && valueFor(reading.ivi.iviClass, field, data.values);
}

export function iviFields({ ivi }: IviReading) {
  const fields = Object.keys(keys[ivi.iviClass]) as IviFieldId[];
  return fields.flatMap(id => {
    const channels = ivi.channels.filter(row => valueFor(ivi.iviClass, id, row.values) !== undefined).map(row => row.name);
    const indicator = id === 'iviEnabled' || id === 'iviOutput';
    const label: MessageKey = id === 'iviEnabled' ? '通道启用' : id === 'iviOutput' ? '输出状态' : iviScalars[id].label;
    return channels.length ? [{ id, label, channels, indicator }] : [];
  });
}
