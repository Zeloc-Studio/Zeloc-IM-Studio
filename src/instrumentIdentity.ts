import { connectionDraft } from './connection';
import { validLanHost } from './instrumentResources';
import { sameVendor, sameModel } from './instrumentNames';
import type { Device } from './model';

export function instrumentIdentityDetails(identity: string | undefined, device?: Pick<Device, 'vendor' | 'model'>) {
  const fields = identity?.trim().split(',').map((field) => field.trim()) ?? [];
  // 部分 Keithley 厂商名带逗号。先处理后缀，避免省略固件时把型号误当成序列号。
  if (/^inc\.?$/i.test(fields[1])) fields.splice(1, 1);
  // 部分三字段应答合并了厂商和型号。仅对档案一致的组合拆分，不按版本号外观猜位置。
  if (device && fields.length === 3) {
    const parts = fields[0].split(/\s+/);
    for (let i = 1; i < parts.length; i++) {
      const vendor = parts.slice(0, i).join(' ');
      const model = parts.slice(i).join(' ');
      if (!sameVendor(vendor, device.vendor)) continue;
      if (sameModel(model, device.model)) {
        fields.splice(0, 1, vendor, model);
        break;
      }
      if (/\d/.test(model) && !sameModel(fields[1], device.model)) return {};
    }
  }
  if (fields.length > 4 || !fields[0] || !fields[1]) return {};
  const [, , serial, firmware] = fields;
  const present = (field?: string) => field && !/^(?:0|n\/?a|unknown|none|null|unavailable|not available|\?+|-+)$/i.test(field)
    && !/[\u0000-\u001f\u007f\ufffd]/u.test(field) ? field : undefined;
  return { serial: present(serial), firmware: present(firmware) };
}

export function validatedInstrumentWebUrl(value: string) {
  const address = value.trim();
  if (address.length > 2048 || !/^https?:\/\/[^/\\]/i.test(address) || /[\s\\\u0000-\u001f\u007f]/u.test(address)) return;
  try {
    const url = new URL(address);
    if (url.hostname && !url.username && !url.password && url.href.length <= 2048) return url.href;
  } catch {
    return undefined;
  }
}

export function instrumentWebUrl(device: Device) {
  if (device.webUiUrl) return validatedInstrumentWebUrl(device.webUiUrl);
  const connection = connectionDraft(device.transport, device);
  if (connection.transport !== 'LAN' || !validLanHost(connection.host)) return;
  const host = connection.host.trim().replace(/^\[(.*)\]$/, '$1');
  return validatedInstrumentWebUrl('http://' + (host.includes(':') ? '[' + host + ']' : host));
}
