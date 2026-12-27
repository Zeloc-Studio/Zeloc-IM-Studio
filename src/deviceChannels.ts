import catalog from './benchmesh.channels.json';
import { catalogVendorKey, normalizeModel } from './instrumentNames';
import { defaultScope, type ScopeSettings } from './instrumentSettings';
import type { Device } from './model';
import { scopeProfileForDevice } from './scopeProfiles';

export const channelNames = ['CH1', 'CH2', 'CH3', 'CH4'] as const;
type DeviceInfo = Pick<Device, 'kind'> & Partial<Pick<Device, 'model' | 'vendor' | 'channelCount'>>;
const defaults = { supply: 3, scope: 4, generator: 2, dmm: 1, generic: 1 };
const index = new Map<string, number>();
for (const [kind, vendor, model, channels] of catalog) {
  const key = [kind, catalogVendorKey(String(vendor)), normalizeModel(String(model))].join(':');
  index.set(key, Number(channels));
}

// 通道列表用于布局、模拟与配置校验。实际收发仍须经过实机身份和驱动能力检查。
export function deviceChannelCount(device: DeviceInfo): number {
  const { kind, channelCount } = device;
  if (kind === 'dmm' || kind === 'generic') return 1;
  if (channelCount && Number.isInteger(channelCount) && channelCount >= 1 && channelCount <= channelLimit(kind)) return channelCount;
  const vendor = catalogVendorKey(device.vendor ?? '');
  const model = device.model ?? '';
  const listed = index.get([kind, vendor, normalizeModel(model)].join(':'));
  if (kind === 'scope') return scopeProfileForDevice(model, device.vendor ?? '')?.channels ?? listed ?? defaults.scope;
  return listed ?? defaults[kind];
}

export function channelLimit(kind: Device['kind']) {
  return kind === 'scope' || kind === 'supply' ? channelNames.length : kind === 'generator' ? 2 : 1;
}

export function deviceChannels(device: DeviceInfo) {
  return channelNames.slice(0, deviceChannelCount(device));
}

export function scopeForDevice(device: DeviceInfo, scope: ScopeSettings = defaultScope): ScopeSettings {
  const names = deviceChannels(device);
  const source = names.find(name => name === scope.triggerSource) ?? names[0];
  if (scope.channels.length === names.length && scope.verticalScale.length === names.length && source === scope.triggerSource) return scope;
  // 旧档案固定存储四路。只裁剪当前视图，保留原始设置直到用户主动修改。
  return { ...scope, triggerSource: source,
    channels: names.map((_, i) => scope.channels[i] ?? defaultScope.channels[i]),
    verticalScale: names.map((_, i) => scope.verticalScale[i] ?? defaultScope.verticalScale[i]) };
}
