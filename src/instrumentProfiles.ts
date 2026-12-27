import { catalogVendorKey, normalizeModel } from './instrumentNames';
import type { Device } from './model';

type Profile = Pick<Device, 'kind'> & Partial<Pick<Device, 'vendor' | 'model'>>;

// 档案允许商品名及本地化品牌。专用命令的实机身份仍按驱动白名单单独核对。
function keithley(device: Profile, model: string) {
  return catalogVendorKey(device.vendor ?? '') === 'KEITHLEY' &&
    device.model?.trim().toUpperCase().replace(/^MODEL\s+/, '') === model;
}

export function is34401Profile(device: Partial<Profile>) {
  return device.kind === 'dmm' && catalogVendorKey(device.vendor ?? '') === 'AGILENTHP' &&
    normalizeModel(device.model ?? '') === '34401A';
}

export function needsSerialRemote(device: Profile) {
  return isKeithleySupplyProfile(device) || is34401Profile(device);
}

export function isKeithleyMeterProfile(device: Profile) {
  return device.kind === 'dmm' && keithley(device, 'DMM6500');
}

export const supply2231aChannelCount = 3;

export function isKeithleySupplyProfile(device: Profile) {
  return device.kind === 'supply' && keithley(device, '2231A-30-3');
}

function matchesIdentity(identity: string, manufacturer: RegExp, target: string) {
  const [vendor, second, third] = identity.split(',').map(part => part.trim().toUpperCase());
  const model = /^INC\.?$/.test(second) ? third : second;
  return manufacturer.test(vendor) && (model === target || model === 'MODEL ' + target);
}

export function isDmm6500Identity(identity: string) {
  return matchesIdentity(identity, /^KEITHLEY INSTRUMENTS(?: INC\.?)?$/, 'DMM6500');
}

export function isSupply2231aIdentity(identity: string) {
  return matchesIdentity(identity, /^KEITHLEY(?: INSTRUMENTS(?: INC\.?)?)?$/, '2231A-30-3');
}
