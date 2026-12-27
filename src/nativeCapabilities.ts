import { generatorCapabilities, generatorProfileForDevice } from './generatorProfiles';
import { isKeithleyMeterProfile, isKeithleySupplyProfile, supply2231aChannelCount } from './instrumentProfiles';
import { scopeDialect, scopeProfileForDevice } from './scopeProfiles';
import type { Device } from './model';

type Profile = Pick<Device, 'kind' | 'vendor' | 'model'>;
export type Access = 'read' | 'readWrite' | 'action';
export type HardwareTest = { version: string; transport: string; mode: string; firmware?: string; scope: string };
type Declaration = { channels: number; fields: Record<string, Access>; tested?: Record<string, HardwareTest> };

function declare(channels: number, read: string[], write: string[], actions: string[] = []): Declaration {
  const fields: Declaration['fields'] = {};
  for (const key of read) fields[key] = 'read';
  for (const key of write) fields[key] = 'readWrite';
  for (const key of actions) fields[key] = 'action';
  return { channels, fields };
}

// 只描述已有驱动的操作。是否允许当前会话执行仍由身份、传输方式和仪器状态决定。
export function nativeCapabilities(d: Profile): Declaration | undefined {
  if (isKeithleyMeterProfile(d)) {
    // docs/0.3.7-万用表实机完善.md 中 DCV 为各项共同覆盖的档位。
    const tested = { version: '0.3.7', transport: 'USBTMC', mode: 'SCPI', firmware: '1.7.18a', scope: 'DCV' };
    return { ...declare(1, ['reading'], ['mode', 'range', 'nplc', 'autoZero', 'inputImpedance']),
      tested: { mode: tested, reading: tested, range: tested, nplc: tested, autoZero: tested } };
  }
  if (isKeithleySupplyProfile(d)) return declare(supply2231aChannelCount,
    ['voltage', 'current'], ['setVoltage', 'currentLimit', 'output', 'masterOutput']);
  if (d.kind === 'scope') {
    const profile = scopeProfileForDevice(d.model, d.vendor);
    if (!profile) return;
    const controls = ['timebase', 'channelDisplay', 'verticalScale', 'coupling', 'bandwidthLimit', 'invert',
      'probeRatio', 'triggerSource', 'triggerSweep'];
    if (scopeDialect(profile).slope) controls.push('triggerSlope');
    if (profile.impedance === 'switchable') controls.push('inputImpedance');
    return declare(profile.channels, profile.waveform ? ['waveform'] : [], controls);
  }
  if (d.kind === 'generator') {
    const profile = generatorProfileForDevice(d.model, d.vendor);
    if (!profile) return;
    const spec = generatorCapabilities(profile.model);
    const params = ['output', 'waveform', 'frequency', 'amplitude', 'offset', 'phase', 'duty', 'symmetry',
      'load', 'polarity', 'width', 'rise', 'fall', 'stdev', 'bandEnabled', 'bandwidth', 'arb'];
    const result = spec ? declare(2, [], params, spec.arbUpload ? ['arbUpload'] : []) : declare(2, params, []);
    // docs/0.3.51-信号源实机控制.md 仅验证 CH1 频率，未开启输出。
    if (profile.model === 'SDG1062X Plus') result.tested = {
      frequency: { version: '0.3.51', transport: 'USBTMC', mode: 'SCPI', scope: 'CH1 · SIN · OUT OFF · 1000–1001 Hz' },
    };
    return result;
  }
}
