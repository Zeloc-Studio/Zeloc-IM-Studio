import { invoke } from '@tauri-apps/api/core';
import { connectionDraft, connectionVisaBackend, usbTmcResourceKey, validConnection } from './connection';
import type { ConnectionConfig, VisaBackend } from './model';

type VisaResources = {
  available: boolean; libraryFound?: boolean; resources: string[]; implementations?: string[];
  usbResources?: string[]; usbEnumerationFailed?: boolean; usbAddressRejected?: boolean;
};

export type InstrumentResources = {
  serial: { port: string; name: string }[];
  lan: { name: string; address: string }[];
  lanResources?: string[];
  usb: {
    name: string; resource?: string; hardware?: string; uncertain?: boolean;
    problem?: number; driverService?: string; usbProtocol?: 'USBTMC' | 'USB488';
  }[];
  visa: Record<VisaBackend, VisaResources>;
  ivi: {
    sharedFiles?: boolean; configuration?: boolean; classes?: Record<string, string>; logicalClasses?: Record<string, string[]>;
    packages?: { name: string; version: string }[]; components?: string[];
    modules?: { name: string; models: string; apis: string[]; classes: string[]; registered64: boolean }[];
    available: boolean; logicalNames: string[]; autoDmm6500?: boolean; logicalResources?: Record<string, string> };
};

const pendingDiscovery = new Map<boolean, Promise<InstrumentResources>>();

export function discoverInstrumentResources(discoverLan: boolean) {
  const pending = pendingDiscovery.get(discoverLan);
  if (pending) return pending;

  // React 重新挂载或多个档案编辑器同时读取时，共用这一轮硬件枚举。
  // 仅保留进行中的请求，刷新仍会重新读取，失败后也可重试。
  const request = invoke<InstrumentResources>('discover_instrument_resources', { discoverLan })
    .finally(() => pendingDiscovery.delete(discoverLan));
  pendingDiscovery.set(discoverLan, request);
  return request;
}

export function preferredVisaBackend(config: ConnectionConfig, resources?: InstrumentResources) {
  const backend = connectionVisaBackend(config);
  if (config.transport === 'GPIB') return backend;
  if (config.transport === 'USB' && config.visaBackend) return backend;
  if (resources && config.transport === 'USB' && config.protocol === 'usbtmc') {
    // 仅为尚未选择后端的档案推荐实际枚举到该地址的实现，保留用户的手动选择。
    const detected = usbBackendsFor(config.resource, resources);
    if (detected.length) return detected[0];
  }
  if (backend === 'system' && resources && !resources.visa.system.available && resources.visa['pyvisa-py'].available) {
    return 'pyvisa-py' as const;
  }
  return backend;
}

// 两种后端分别使用十进制或十六进制 ID，接口 0 也可能省略。序列号需保留前导零。
export function usbBackendStatus(resource: string, backend?: VisaResources) {
  if (!backend?.available) return;
  const key = usbTmcResourceKey(resource.trim());
  const addresses = backend.usbResources ?? backend.resources ?? [];
  if (key && addresses.some((address) => usbTmcResourceKey(address.trim()) === key)) return 'detected';
  if (backend.usbEnumerationFailed) return 'failed';
  if (key) return 'missing';
}

const usbPreference: VisaBackend[] = ['system', 'pyvisa-ivi', 'pyvisa-py'];

export function usbBackendsFor(resource: string, resources: InstrumentResources) {
  return usbPreference.filter(key => usbBackendStatus(resource, resources.visa[key]) === 'detected');
}

export function usbChoices(resources: InstrumentResources, backend: VisaBackend) {
  // 各后端的地址拼法可能不同。优先当前后端的实时原文，最后才追加离线 IVI 登记。
  const live = new Map<string, { address: string; providers: VisaBackend[] }>();
  for (const key of [backend, ...usbPreference.filter(item => item !== backend)]) {
    const provider = resources.visa[key];
    if (!provider?.available) continue;
    for (const address of provider.usbResources ?? provider.resources) {
      const id = usbTmcResourceKey(address.trim());
      if (!id) continue;
      const entry = live.get(id) ?? { address, providers: [] };
      if (!entry.providers.includes(key)) entry.providers.push(key);
      live.set(id, entry);
    }
  }
  const addresses = [...Array.from(live.values(), item => item.address), ...resources.visa.system.resources];
  return usbResourceOptions('usbtmc', addresses, resources.usb)
    .map(option => ({ ...option, providers: live.get(usbTmcResourceKey(option.id)!)?.providers ?? [] }));
}

export { validLanHost } from './connection';

function usbResourceKey(resource: string, protocol: 'usbtmc' | 'raw') {
  const address = resource.trim();
  if (protocol === 'raw' && !/::RAW$/i.test(address)) return undefined;
  return usbTmcResourceKey(protocol === 'raw' ? address.replace(/::RAW$/i, '::INSTR') : address);
}

export function validUsbResource(resource: string, protocol: 'usbtmc' | 'raw') {
  return Boolean(usbResourceKey(resource, protocol));
}

export function usbResourceOptions(protocol: 'usbtmc' | 'raw', visaResources: string[], devices: InstrumentResources['usb']) {
  const addresses = new Map<string, string>();
  const names = new Map<string, string>();

  for (const value of visaResources) {
    const key = usbResourceKey(value, protocol);
    if (key && !addresses.has(key)) addresses.set(key, value.trim());
  }
  for (const { name, resource } of devices) {
    if (!resource) continue;
    const key = usbResourceKey(resource, protocol);
    if (!key) continue;
    if (!addresses.has(key)) addresses.set(key, resource.trim());
    // 发现服务在没有设备名称时会用资源地址作为名称。
    const title = name.trim();
    if (title && usbResourceKey(title, protocol) !== key && !names.has(key)) names.set(key, title);
  }
  return Array.from(addresses, ([key, id]) => ({ id, label: names.has(key) ? names.get(key) + ' · ' + id : id }));
}

export function lanResourceDraft(resource: string) {
  if (!/^TCPIP\d*::.+::(?:INSTR|SOCKET)$/i.test(resource)) return undefined;
  const draft = connectionDraft('LAN', { transport: 'LAN', address: resource });
  return draft.transport === 'LAN' && validConnection(draft) ? draft : undefined;
}
