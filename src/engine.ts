import { virtualGeneratorState, virtualScopeFrame } from './virtualWave';
import { generatorPreview } from './generatorPanel';
import { simulatedReadback } from './simulatedControls';
import { replyKey } from './terminalSyntax';
import { defaultScope, defaultSetting } from './instrumentSettings';
import type { Device, Reading } from './model';
import type { DeviceSetting } from './instrumentSettings';

export interface CommandReply {
  response: string;
  supported: boolean;
  error?: boolean;
  physical?: boolean;
}

export const unsupportedResponse = '该指令暂无模拟应答，可在仪器档案中添加。';

export interface InstrumentEngine {
  read(time: number): Reading;
  query(device: Device, command: string): Promise<CommandReply>;
}

function read(time: number): Reading {
  const t = time / 1000;
  return {
    time,
    voltage: 5.00284 + Math.sin(t * 1.7) * 0.00006 + Math.cos(t * 0.74) * 0.00004,
    reference: 5.00276 + Math.sin(t * 0.86) * 0.00008,
    current: 0.1284 + Math.sin(t * 1.16) * 0.00032 + Math.cos(t * 0.43) * 0.00016,
    frequency: 1 + Math.cos(t * 1.08) * 0.00023,
  };
}

export function simulateQuery(device: Device, command: string): CommandReply {
  const normalized = replyKey(command);
  // 旧档案可能同时保存 :FILE? 和 FILE?。冲突时不能按数组顺序选值或退回通用应答。
  let custom: string | undefined;
  for (const item of device.commands) {
    if (replyKey(item.command) !== normalized) continue;
    if (custom !== undefined && custom !== item.response) return { response: unsupportedResponse, supported: false };
    custom = item.response;
  }
  if (custom !== undefined) return { response: custom, supported: true };

  const replies: Record<string, string> = {
    '*IDN?': device.identity,
    '*OPC?': '1',
    'SYST:ERR?': '0,"No error"',
    'SYST:ERR': '0,"No error"',
  };
  const response = Object.hasOwn(replies, normalized) ? replies[normalized]
    : simulatedReadback(device, normalized, read(Date.now()), defaultScope, () => defaultSetting);
  return response === undefined
    ? { response: unsupportedResponse, supported: false }
    : { response, supported: true };
}

export const engine: InstrumentEngine = {
  read,
  async query(device, command) {
    return simulateQuery(device, command);
  },
};

// 保留旧调用签名，统一由虚拟示波器计算点列。
export function simulateScopeFrame(time: number, scale: number, frequency: number, amplitude: number, shape: string, triggerSource: string) {
  return virtualScopeFrame(time, { ...defaultScope, channels: [true, true, true, true], scale, triggerSource },
    { ...defaultSetting, frequency, amplitude, wave: shape === '方波' || shape === '三角波' ? shape : '正弦波' });
}

export function simulateGeneratorPreview(setting: DeviceSetting) {
  const state = virtualGeneratorState(setting);
  const preview = generatorPreview(state, setting.generator?.arb);
  if (preview) return { scale: preview.scale, voltsPerDivision: preview.volts, frame: preview.traces };
  const scale = .2;
  const frame = virtualScopeFrame(0, { ...defaultScope, channels: [true], scale }, { ...setting, output: true });
  return { scale, voltsPerDivision: Math.max(.001, frame[0].peakToPeak / 4, Math.abs(state.offset ?? 0) / 3), frame };
}

