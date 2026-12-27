export interface ScopeSettings {
  channels: boolean[];
  verticalScale: number[];
  scale: number;
  trigger: string;
  triggerSource: string;
  source?: { id: string; channel: string };
  slope?: string;
  acquisition?: string;
  inputs?: { coupling?: string; impedance?: string; bandwidth?: string; probe?: number; invert?: boolean; offset?: number }[];
}

export const measurements = {
  '直流电压': { symbol: 'DCV', unit: 'V', precision: 5, ranges: [0.1, 1, 10, 100, 1000] },
  '交流电压': { symbol: 'ACV', unit: 'V', precision: 5, ranges: [0.1, 1, 10, 100, 750] },
  '直流电流': { symbol: 'DCI', unit: 'A', precision: 5, ranges: [0.01, 0.1, 1, 3] },
  '电阻': { symbol: 'Ω', unit: 'Ω', precision: 2, ranges: [100, 1000, 10000, 100000, 1000000] },
  '四线电阻': { symbol: '4W', unit: 'Ω', precision: 3, ranges: [1000, 10000] },
  '交流电流': { symbol: 'ACI', unit: 'A', precision: 5, ranges: [0.1, 1, 3] },
  '频率': { symbol: 'FREQ', unit: 'Hz', precision: 2, ranges: [] },
  '周期': { symbol: 'PER', unit: 's', precision: 6, ranges: [] },
  '二极管': { symbol: 'DIODE', unit: 'V', precision: 4, ranges: [] },
  '通断': { symbol: 'CONT', unit: 'Ω', precision: 4, ranges: [] },
  '电压比': { symbol: 'RATIO', unit: 'V/V', precision: 6, ranges: [] },
  '温度': { symbol: 'TEMP', unit: '°C', precision: 3, ranges: [] },
  '电容': { symbol: 'CAP', unit: 'F', precision: 8, ranges: [0.000001, 0.0001, 0.001] },
} as const;

export type Measurement = keyof typeof measurements;

// DMM6500 参考手册 3-36，通断档的三个固定参数。
export const continuitySettings = { range: 1000, nplc: 0.006, autoZero: false } as const;

export const waves = ['正弦波', '方波', '三角波'] as const;

export interface DeviceSetting {
  voltage: number;
  limit: number;
  output: boolean;
  frequency: number;
  amplitude: number;
  wave: typeof waves[number];
  offset?: number;
  phase?: number;
  // 旧版 wave 保留前三种选择。下列参数仅描述模拟信号，不作为实机回读的后备值。
  generator?: {
    shape?: 'RAMP' | 'PULSE' | 'NOISE' | 'DC' | 'ARB';
    load?: 'HZ' | number; polarity?: 'NOR' | 'INVT';
    duty?: number; symmetry?: number; width?: number; rise?: number; fall?: number;
    stdev?: number; bandEnabled?: boolean; bandwidth?: number;
    arb?: { name: string; samples: number[] };
  };
  mode: Measurement;
  range: number | 'auto';
  channel: string;
  nplc?: number;
  autoZero?: boolean;
  virtualChannel?: string;
  inputImpedance?: 'auto' | '10M';
}

export const defaultSetting: DeviceSetting = {
  voltage: 5, limit: 0.5, output: true, frequency: 1, amplitude: 2, wave: '正弦波',
  mode: '直流电压', range: 'auto', channel: 'CH1',
};

export const defaultScope: ScopeSettings = {
  channels: [true, true, false, false],
  verticalScale: [0.5, 0.5, 0.5, 0.5],
  scale: 0.2,
  trigger: 'AUTO',
  triggerSource: 'CH1',
};

export type ChannelSettings = Record<string, Record<string, DeviceSetting>>;

export function channelSetting(settings: ChannelSettings, deviceId: string, channel = 'CH1'): DeviceSetting {
  return settings[deviceId]?.[channel] ?? { ...defaultSetting, channel };
}
