import { z } from 'zod';
import { readInstalledDriver } from './driverPackages';
import { deviceChannels } from './deviceChannels';
import { engine } from './engine';
import type { MessageKey } from './i18n';
import type { DeviceSetting } from './instrumentSettings';
import type { VirtualWorkflow } from './workflowVirtual';
import { virtualMeterModes } from './virtualInstrument';
import type { Device, Kind } from './model';
import { meterValue, supplyValues } from './simulatedControls';

export const actionSchema = z.strictObject({
  kind: z.literal('action'), operation: z.enum(['read', 'set', 'trigger', 'sample', 'until', 'waveform']),
  device: z.string().max(256), channel: z.string().max(16), feature: z.string().max(80),
  value: z.number().finite(), min: z.number().finite(), max: z.number().finite(),
  timeout: z.number().finite(), interval: z.number().finite(),
});
export type WorkflowAction = z.infer<typeof actionSchema>;
type Operation = WorkflowAction['operation'];
export const actionLabels = {
  read: '读取设置', set: '设置参数', trigger: '触发测量', sample: '读取实测值', until: '等待测量达标', waveform: '单通道波形',
} as const satisfies Record<Operation, MessageKey>;

type Feature = { field?: string; kind: Kind; key: string; label: MessageKey; unit: string; operations: Operation[]; defaultValue?: number };
// 只声明有明确含义和单位的数据项。设定值与实测值的标识保持独立。
export const actionFeatures: Feature[] = [
  { kind: 'supply', key: 'setVoltage', label: '设定电压', unit: 'V', operations: ['read'] },
  { kind: 'supply', key: 'currentLimit', label: '电流限制', unit: 'A', operations: ['read'] },
  { kind: 'supply', key: 'voltage', label: '实测电压', unit: 'V', operations: ['sample', 'until'] },
  { kind: 'supply', key: 'current', label: '实测电流', unit: 'A', operations: ['sample', 'until'] },
  { kind: 'dmm', key: 'reading', label: '直流电压', unit: 'V', operations: ['sample', 'trigger', 'until'] },
  { kind: 'dmm', key: 'dcVoltageNplc', label: '直流电压积分时间', unit: 'PLC', operations: ['read', 'set'], defaultValue: 1 },
  { kind: 'generator', key: 'frequency', label: '信号源设定频率', unit: 'Hz', operations: ['read'] },
  { kind: 'generator', key: 'amplitude', label: '信号源设定幅值', unit: 'Vpp', operations: ['read'] },
  { kind: 'scope', key: 'timebase', label: '水平时基', unit: 's/div', operations: ['read', 'set'], defaultValue: 0.001 },
  { kind: 'scope', key: 'waveform', label: '波形采样点', unit: 'V', operations: ['waveform'] },
  { kind: 'scope', key: 'peakToPeak', label: '实测峰峰值', unit: 'V', operations: ['sample', 'until'] },
  { kind: 'scope', key: 'scopeFrequency', label: '实测频率', unit: 'Hz', operations: ['sample', 'until'] },
];

// 驱动包只能提供独立的只读数值，不与标准控制键混用。单位、命令和回放值都来自本机核对后的安装记录。
export function extraReadings(device?: Device): Feature[] {
  if (!device?.adapter) return [];
  const manifest = readInstalledDriver(device);
  return manifest?.fields.flatMap(f => f.type === 'number'
    ? [{ kind: device.kind, key: 'driver.' + f.key, field: f.key, label: '驱动只读参数' as const,
      unit: f.unit ?? '', operations: ['read' as const] }] : []) ?? [];
}

export function actionFeature(data: WorkflowAction, device?: Device) {
  if (data.operation === 'read' && data.feature.startsWith('driver.'))
    return extraReadings(device).find(f => f.key === data.feature);
  return actionFeatures.find(f => f.key === data.feature && f.operations.includes(data.operation));
}

export function actionDefaults(devices: Device[], operation: Operation = 'read'): WorkflowAction {
  const candidates = actionFeatures.filter(f => f.operations.includes(operation));
  const feature = candidates.find(f => devices.some(d => d.kind === f.kind)) ?? candidates[0];
  const options = devices.filter(d => d.kind === feature.kind);
  return {
    kind: 'action', operation, feature: feature.key, device: options.length === 1 ? options[0].id : '', channel: 'CH1',
    value: feature.defaultValue ?? 1, min: 4.9, max: 5.1, timeout: 10000, interval: 500,
  };
}

export function validAction(data: WorkflowAction, devices: Device[]) {
  if (!actionSchema.safeParse(data).success) return false;
  const device = devices.find(d => d.id === data.device);
  const feature = actionFeature(data, device);
  if (!feature || !device || device.kind !== feature.kind || !deviceChannels(device).some(ch => ch === data.channel)) return false;
  if (feature.field) return !!device.adapter && Number(data.channel.slice(2)) <= device.adapter.channels;
  if (data.operation === 'set') return data.value > 0 && data.value <= (data.feature === 'timebase' ? 1000 : 100);
  if (data.operation !== 'until') return true;
  return data.min <= data.max && Number.isInteger(data.timeout) && data.timeout >= 100 && data.timeout <= 120000 &&
    Number.isInteger(data.interval) && data.interval >= 100 && data.interval <= Math.min(10000, data.timeout);
}

type Scalar = { kind: 'number'; value: number; unit: string };
type Samples = { kind: 'samples'; values: number[]; seconds: number[]; unit: string };
export type ActionResult = Scalar | Samples;

export function actionNumber(value: unknown, unit: string): Scalar {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('无有效读数 / Missing reading');
  return { kind: 'number', value, unit };
}
export function actionSamples(values: number[], interval: number): Samples {
  if (values.length < 2 || values.length > 10000 || !values.every(Number.isFinite) || !Number.isFinite(interval) || interval <= 0)
    throw new Error('采样数据无效 / Invalid waveform');
  return { kind: 'samples', values, seconds: values.map((_, i) => interval * i), unit: 'V' };
}

type GetSetting = (id: string, channel: string) => DeviceSetting;
type SetSetting = (id: string, setting: DeviceSetting) => void;
function simulateAction(data: WorkflowAction, device: Device, output: GetSetting, setOutput: SetSetting, virtual?: VirtualWorkflow): ActionResult {
  const { feature, operation, value, channel } = data;
  const f = actionFeature(data, device)!;
  const unit = f.unit;
  if (f.field) return actionNumber(readInstalledDriver(device)?.samples.find(s => s.key === f.field)?.expected, unit);
  const time = Date.now();
  const setting = output(device.id, channel);
  const reading = engine.read(time);
  switch (feature) {
    case 'setVoltage': return actionNumber(setting.voltage, unit);
    case 'currentLimit': return actionNumber(setting.limit, unit);
    case 'voltage': case 'current': return actionNumber(supplyValues(reading.current, setting)[feature], unit);
    case 'reading':
      if (setting.mode !== '直流电压') throw Error('meter-mode');
      return actionNumber(meterValue(reading, device.id, setting), unit);
    case 'dcVoltageNplc': {
      if (setting.mode !== '直流电压') throw Error('meter-mode');
      const options = virtualMeterModes(device).find(m => m.mode === setting.mode)?.nplc;
      if (!options?.length) throw Error('command');
      if (operation === 'set') setOutput(device.id, { ...setting, nplc: value });
      return actionNumber(output(device.id, channel).nplc ?? (options.includes(1) ? 1 : options[0]), unit);
    }
    case 'frequency':
      if (setting.generator?.shape === 'NOISE' || setting.generator?.shape === 'DC') throw Error('command');
      return actionNumber(setting.frequency * 1000, unit);
    case 'amplitude':
      if (setting.generator?.shape === 'DC') throw Error('command');
      return actionNumber(setting.amplitude, unit);
    default: {
      if (!virtual) throw Error('virtual-session');
      if (operation === 'set') virtual.changeScope(device, { ...virtual.getScope(device), scale: value * 1000 });
      const scale = virtual.getScope(device).scale;
      if (feature === 'timebase') return actionNumber(scale / 1000, unit);
      const source = virtual.frame(device, time, [channel]);
      const frame = source.wave[Number(channel.slice(2)) - 1];
      if (feature === 'scopeFrequency') {
        if (source.signal.generator?.shape === 'NOISE' || source.signal.generator?.shape === 'DC') throw Error('command');
        if (!source.signal.output || !source.signal.amplitude) throw Error('source-required');
        return actionNumber(source.signal.frequency * 1000, unit);
      }
      return feature === 'waveform' ? actionSamples(Array.from(frame.samples), scale / 100 / (frame.samples.length - 1))
        : actionNumber(frame.peakToPeak, unit);
    }
  }
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}

type Hardware = { action(data: WorkflowAction, signal: AbortSignal): Promise<ActionResult> };

export async function runAction(data: WorkflowAction, device: Device, signal: AbortSignal, output: GetSetting, setOutput: SetSetting,
  hardware?: Hardware, virtual?: VirtualWorkflow): Promise<ActionResult> {
  if (!validAction(data, [device])) throw new Error('parameter-range');
  const deadline = data.operation === 'until' ? performance.now() + data.timeout : Infinity;
  const expired = () => { if (performance.now() >= deadline) throw new Error('workflow-action-timeout'); };
  for (;;) {
    signal.throwIfAborted();
    expired();
    const started = performance.now();
    // 不能用 Promise.race 丢弃尚未完成的仪器应答。超时只阻止开始下一次采集，过期应答不作为成功。
    const result = hardware ? await hardware.action(data, signal) : simulateAction(data, device, output, setOutput, virtual);
    signal.throwIfAborted();
    expired();
    if (data.operation !== 'until') return result;
    if (result.kind !== 'number') throw new Error('data-required');
    if (result.value >= data.min && result.value <= data.max) return result;
    const next = Math.min(started + data.interval, deadline);
    // 定时器可能早于约定毫秒数唤醒；重新核对单调时钟，避免过早追加一次仪表查询。
    while (performance.now() < next) {
      signal.throwIfAborted();
      await sleep(Math.max(1, Math.ceil(next - performance.now())), signal);
    }
  }
}
