import { defaultDevices } from './defaultDevices';
import { defaultSetting, type ChannelSettings, type ScopeSettings } from './instrumentSettings';
import type { Device, MetricId, Workbench } from './model';
import { createWorkflow } from './workflow';
import { tidyWorkflow } from './workflowLayout';

function hasPreset(devices: Device[], id: string) {
  const original = defaultDevices.find(device => device.id === id);
  return original && devices.some(d => d.id === id && d.kind === original.kind &&
    d.vendor === original.vendor && d.model === original.model && d.address === original.address);
}

// 仅在没有工作台存档时调用。早期版本的 metrics 仍交给原来的控件迁移逻辑处理。
export function createDefaultWorkbench(devices: Device[], metrics?: MetricId[]): Workbench {
  const bench = { id: 'default', number: 1 };
  if (metrics) return { ...bench, metrics };
  const widgets: NonNullable<Workbench['widgets']> = [
    { id: 'meter-reading', type: 'number', source: { deviceId: 'keithley', field: 'measurement' },
      rect: { x: 0, y: 0, width: 4, height: 3 } },
    { id: 'supply-voltage', type: 'number', source: { deviceId: 'supply', field: 'voltage', channel: 'CH1' },
      rect: { x: 4, y: 0, width: 4, height: 3 } },
    { id: 'generator-frequency', type: 'number', source: { deviceId: 'generator', field: 'frequency', channel: 'CH1' },
      rect: { x: 8, y: 0, width: 4, height: 3 } },
    { id: 'scope-waveform', type: 'waveform', source: { deviceId: 'scope', field: 'waveform', channel: 'all' },
      rect: { x: 0, y: 3, width: 12, height: 7 } },
  ];
  // 只有部分存档时，不把来源指向已经删除的设备。
  return { ...bench, widgets: widgets.filter(w => devices.some(d => d.id === w.source?.deviceId)),
    analysisWidgetsMigrated: true, statisticsWidgetMigrated: true, commandWidgetMigrated: true, mathWidgetsMigrated: true };
}

export function createDefaultChannels(devices: Device[]): ChannelSettings {
  const settings: ChannelSettings = {};
  if (hasPreset(devices, 'keithley')) settings.keithley = { CH1: { ...defaultSetting, nplc: 0.01 } };
  if (hasPreset(devices, 'generator')) settings.generator = {
    CH1: { ...defaultSetting, output: false, frequency: 10, amplitude: 2, offset: 0, phase: 0,
      generator: { duty: 50, symmetry: 50 } },
  };
  return settings;
}

export function createDefaultSelection(devices: Device[]): Record<string, string> {
  return Object.fromEntries(['supply', 'generator'].filter(id => hasPreset(devices, id)).map(id => [id, 'CH1']));
}

export function createDefaultScopes(devices: Device[]): Record<string, ScopeSettings> {
  if (!hasPreset(devices, 'scope')) return {};
  return { scope: {
    channels: [true, true, true, true], verticalScale: [0.5, 0.5, 0.5, 0.5], scale: 0.2,
    trigger: 'AUTO', triggerSource: 'CH1', slope: 'RISING',
    inputs: Array.from({ length: 4 }, () => ({
      invert: false, coupling: 'DC', probe: 1, impedance: 'ONEMEG', bandwidth: 'FULL',
    })),
  } };
}

// 两张图的参数、端口和连线与现有模板一致。按同样的布局创建，绑定实际设备而非原机 UUID。
export function createDefaultFlows(devices: Device[]) {
  return [tidyWorkflow(createWorkflow(devices, 'iv')), createWorkflow(devices, 'bode')];
}
