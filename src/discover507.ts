import { connectionAddress, connectionDraft, connectionVisaBackend, instrumentTarget, matchesIviBinding } from './connection';
import { instrumentIdentityDetails } from './instrumentIdentity';
import { preferredVisaBackend, type InstrumentResources } from './instrumentResources';
import { normalizeModel, sameVendor, sameModel } from './instrumentNames';
import { detectedEndpoints, endpointKey, type KnownUnit } from './resourceHub';
import { iviClassesForKind, makeId, type ConnectionConfig, type Device, type Kind } from './model';

type Model = Pick<Device, 'kind' | 'vendor' | 'model'>;
type Endpoint = ReturnType<typeof detectedEndpoints>[number];
export type Identified = Model & { serial?: string; firmware?: string; matched: boolean };

// 使用已枚举到该资源的后端。仅替换串口号，不覆盖原有波特率、校验、流控等设置。
export function discoveryConnection(row: Endpoint, resources: InstrumentResources, profile?: Device): ConnectionConfig {
  const config = row.config;
  if (config.transport === 'RS-232') {
    const saved = profile && connectionDraft(profile.transport, profile);
    return saved?.transport === 'RS-232' ? { ...saved, port: config.port } : config;
  }
  if (!connectionVisaBackend(config)) return config;
  const preferred = preferredVisaBackend(config, resources);
  const visaBackend = config.transport === 'LAN' && row.via.includes('pyvisa-py') && !row.via.includes('system')
    ? 'pyvisa-py' : preferred;
  return { ...config, visaBackend };
}

export function compatibleIvi(config: ConnectionConfig, resources: InstrumentResources, kind: Kind) {
  if (connectionVisaBackend(config) !== 'system') return [];
  const { logicalNames, logicalClasses, logicalResources } = resources.ivi;
  return logicalNames.filter(name => !!logicalResources?.[name] && matchesIviBinding(config, logicalResources[name])
    && iviClassesForKind[kind].some(cls => logicalClasses?.[name]?.includes(cls)));
}

export function discoveryRequest(config: ConnectionConfig, windows: boolean, simulation: boolean, occupied: boolean) {
  if (simulation || occupied) return;
  const target = instrumentTarget(config, windows)?.endpoint;
  if (target) return { target, serialRemote: false, identity: { query: '*IDN?' } };
}

function identityFields(reply: string) {
  const raw = reply.trim();
  if (!raw || raw.length > 512 || /[\u0000-\u001f\u007f\ufffd]/u.test(raw)) return;
  const parts = raw.split(',').map(part => part.trim());
  if (/^inc\.?$/i.test(parts[1])) parts.splice(1, 1);
  if (parts.length < 2 || parts.length > 4) return;
  const vendor = parts[0], model = parts[1].replace(/^MODEL\s+/i, '');
  if (!/\p{L}/u.test(vendor) || !normalizeModel(model) || vendor.length > 100 || model.length > 100 ||
    /[?;]/.test(vendor + model) || /^(?:ERROR|ERR|UNDEFINED|UNKNOWN)$/i.test(vendor)) return;
  const { serial, firmware } = instrumentIdentityDetails(raw);
  return { vendor, model, serial: serial && !/^(?:0+|sim|demo|serial)$/i.test(serial) ? serial : undefined, firmware };
}

function sameProfile(a: Pick<Model, 'vendor' | 'model'>, b: Pick<Model, 'vendor' | 'model'>) {
  return sameModel(a.model, b.model) && sameVendor(a.vendor, b.vendor);
}

// 同型号可能分属多个品牌或类别。只在厂商和完整型号均匹配、类别唯一时预选专用面板。
export function identifyModel(reply: string, models: Model[]): Identified | undefined {
  const parsed = identityFields(reply);
  if (!parsed) return;
  const matches = models.filter(entry => sameProfile(entry, parsed));
  const specific = matches.filter(entry => entry.kind !== 'generic');
  const candidates = specific.length ? specific : matches;
  const selected = candidates.find(m => m.vendor.toLowerCase() === parsed.vendor.toLowerCase()) ?? candidates[0];
  if (!selected || candidates.some(entry => entry.kind !== selected.kind))
    return { ...parsed, kind: 'generic', matched: false };
  return { ...parsed, vendor: selected.vendor, model: selected.model, kind: selected.kind, matched: true };
}

export function discoveryDraft(unit: Identified, connection: ConnectionConfig): Device {
  const { kind, vendor, model } = unit;
  return { kind, vendor, model, id: makeId(), address: connectionAddress(connection), connection,
    transport: connection.transport, identity: '', commands: [], commandSet: { mode: 'auto' } };
}

export function discoveryMatch(unit: Identified, key: string, devices: Device[], recent: Record<string, KnownUnit>, selected?: Device) {
  const bound = devices.filter(d => endpointKey(d) === key);
  function compare(d: Device) {
    if (!sameProfile(d, unit) || unit.matched && d.kind !== unit.kind) return 'different';
    const entry = recent[d.id];
    const old = entry?.address === d.address && identityFields(entry.identity);
    if (!old || !sameProfile(d, old) || !old.serial || !unit.serial) return 'unconfirmed';
    return old.serial.toUpperCase() === unit.serial.toUpperCase() ? 'same' : 'different';
  }
  // 有历史序列号才跨地址建议迁移。同款、无序列号时只允许用户明确指定，绝不自动覆盖。
  const same = devices.filter(d => compare(d) === 'same');
  if (bound.length) {
    const conflict = bound.length > 1 || compare(bound[0]) === 'different' || same.some(d => !bound.includes(d));
    return { status: conflict ? 'conflict' : 'bound', device: bound[0] } as const;
  }
  if (same.length > 1) return { status: 'ambiguous' } as const;
  if (selected && (compare(selected) === 'different' || same.length && selected.id !== same[0].id))
    return { status: 'mismatch' } as const;
  if (same.length) return { status: 'move', device: same[0] } as const;
  if (selected) return { status: 'manual', device: selected } as const;
  return { status: 'new' } as const;
}
