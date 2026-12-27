import data from './catalog.licensed.json';
import { devices as catalogDevices } from './model';
import { deviceChannels } from './deviceChannels';
import { connectionDraft } from './connection';
import type { Device, Kind, ConnectionConfig } from './model';
import { referenceStatus } from './commandReview';
import { commandKey, hasUnresolvedTemplate, isReadCommand, replyKey } from './terminalSyntax';

export type CommandEntry = [command: string, label: string, line?: number];
export interface CatalogProfile {
  id: string;
  source: 'mit' | 'builtin' | 'user' | 'extension' | 'local' | 'reference';
  referenceSource?: 'tc' | 'dmm' | 'scopehal';
  file?: string;
  name: string;
  model?: string;
  vendor?: string;
  aliases: [name: string, identity: string][];
  kind: Kind;
  categoryName?: string;
  connection: Record<string, string[]>;
  commands: CommandEntry[];
  replies?: Device['commands'];
}

// 插件分类只用于显示和选择，始终保留基础 kind。不同基础类型下的同名分类独立分组。
export function pluginCategoryKey(profile?: CatalogProfile) {
  return profile?.source === 'extension' && profile.categoryName
    ? 'extension/' + profile.kind + '/' + profile.categoryName : undefined;
}

export function pluginCategories(profiles: CatalogProfile[]) {
  const groups = new Map<string, { name: string; kind: Kind; profiles: CatalogProfile[] }>();
  for (const profile of profiles) {
    const key = pluginCategoryKey(profile);
    if (!key) continue;
    const group = groups.get(key) ?? { name: profile.categoryName!, kind: profile.kind, profiles: [] };
    group.profiles.push(profile);
    groups.set(key, group);
  }
  return groups;
}

// 分类随精确绑定的插件条目启停。已停用、型号变动时不借用其他同型号插件的命令。
export function devicePluginProfile(device: Device, profiles: CatalogProfile[]) {
  const id = device.commandSet?.mode === 'catalog' ? device.commandSet.profileId
    : !device.commandSet ? device.catalogId : undefined;
  if (!id?.startsWith('extension:')) return;
  const profile = catalogProfileById(profiles, id);
  return profile && pluginCategoryKey(profile) && profileFits(profile, device) ? profile : undefined;
}

const standardQueries = ['*IDN?', '*OPC?', 'SYST:ERR?'];
const genericQueries: Record<Kind, string[]> = {
  dmm: ['READ?', 'MEAS:VOLT:DC?', 'MEAS:CURR:DC?'],
  supply: ['MEAS:VOLT?', 'MEAS:CURR?'],
  scope: [':WAV:SOUR?'],
  generator: [],
  generic: [],
};

function demoQueries(device: Device) {
  if (device.kind === 'dmm') return ['FUNC?', 'FETCH?', 'ZERO:AUTO?'];
  const channels = deviceChannels(device).map(name => 'C' + name.slice(2));
  if (device.kind === 'scope') return ['TDIV?', ...channels.flatMap(ch => [ch + ':VDIV?', ch + ':TRA?'])];
  if (device.kind === 'generator') return channels.flatMap(ch => [ch + ':BSWV?', ch + ':OUTP?']);
  return [];
}

export const catalog: CatalogProfile[] = [
  ...catalogDevices.map((device): CatalogProfile => ({
    id: 'builtin:' + device.id,
    name: device.vendor + ' ' + device.model,
    model: device.model, vendor: device.vendor, kind: device.kind, source: 'builtin',
    aliases: [], connection: { port: [device.transport === 'RS-232' ? 'com' : device.transport.toLowerCase()] },
    commands: [...standardQueries, ...genericQueries[device.kind], ...demoQueries(device)].map((command) => [command, '']),
  })),
  ...(data as unknown as CatalogProfile[]),
];
export const catalogSourceFilters = { builtin: '内置', user: '自定义', extension: '扩展' } as const;

export function catalogSourceGroup(source: CatalogProfile['source']): keyof typeof catalogSourceFilters {
  if (source === 'user' || source === 'local') return 'user';
  return source === 'extension' ? 'extension' : 'builtin';
}

export const catalogSources = {
  builtin: catalogSourceFilters.builtin,
  mit: catalogSourceFilters.builtin,
  reference: catalogSourceFilters.builtin,
  user: catalogSourceFilters.user,
  local: catalogSourceFilters.user,
  extension: catalogSourceFilters.extension,
};

export { normalizeModel, catalogVendorKey, sameModel, sameVendor } from './instrumentNames';
import { normalizeModel, catalogVendorKey } from './instrumentNames';

type ModelEntry = { vendor: string; model: string; kind: Kind; profile?: CatalogProfile };

function modelEntry(profile: CatalogProfile, name: string, identity: string): ModelEntry {
  if (profile.vendor && profile.model) return { vendor: profile.vendor, model: profile.model, kind: profile.kind, profile };
  const [manufacturer, rawModel] = identity.split(',');
  name = name.trim();
  const matchesNameSuffix = (value: string) => name.toUpperCase().endsWith(' ' + value.toUpperCase());
  const idModel = rawModel?.trim().replace(/^MODEL\s+/i, '');
  const modelOnlyId = rawModel === undefined && manufacturer.trim() && matchesNameSuffix(manufacturer.trim())
    ? manufacturer.trim() : '';
  const nameParts = name.split(/\s+/);
  const modelStart = nameParts.findIndex((part, index) => index > 0 && /[\d]/.test(part));
  const nameModel = !rawModel && modelStart > 0 ? nameParts.slice(modelStart).join(' ') : undefined;
  const model = idModel || profile.model?.trim() || modelOnlyId || nameModel || name;
  const vendor = profile.vendor?.trim() || (matchesNameSuffix(model) ? name.slice(0, -model.length).trim()
    : rawModel !== undefined ? manufacturer.trim() : '');
  return { vendor, model, kind: profile.kind, profile };
}

export function catalogModels(profiles: CatalogProfile[]) {
  return profiles.flatMap((profile) => profile.aliases.length
    ? profile.aliases.map(([name, identity]) => modelEntry(profile, name, identity))
    : [modelEntry(profile, profile.name, '')]);
}

export function catalogModelKey({ vendor, model, kind }: ModelEntry) {
  return [kind, catalogVendorKey(vendor), normalizeModel(model)].join(':');
}

const profilesByModel = new WeakMap<ModelEntry[], Map<string, CatalogProfile>>();
const profilesById = new WeakMap<CatalogProfile[], Map<string, CatalogProfile>>();
const profilePriority = (profile: CatalogProfile) => profile.source === 'user' ? 2 : profile.source === 'extension' ? 1 : 0;

export function matchCommandProfile(kind: Kind, vendor: string, model: string, models: ModelEntry[]) {
  const brand = catalogVendorKey(vendor);
  const normalizedModel = normalizeModel(model);
  if (!brand || !normalizedModel) return;
  let index = profilesByModel.get(models);
  if (!index) {
    index = new Map();
    for (const entry of models) {
      const profile = entry.profile;
      // 新分类只接受明确绑定，不能接管已有通用档案的自动匹配。
      if (!profile?.commands.length || pluginCategoryKey(profile)) continue;
      const key = catalogModelKey(entry);
      const previous = index.get(key);
      if (!previous || profilePriority(previous) < profilePriority(profile)) index.set(key, profile);
    }
    profilesByModel.set(models, index);
  }
  return index.get([kind, brand, normalizedModel].join(':'));
}

export function catalogProfileById(profiles: CatalogProfile[], id?: string) {
  if (!id) return;
  let index = profilesById.get(profiles);
  if (!index) {
    index = new Map();
    for (const profile of profiles) if (!index.has(profile.id)) index.set(profile.id, profile);
    profilesById.set(profiles, index);
  }
  return index.get(id);
}

export function commandProfileFor(device: Device, profiles: CatalogProfile[], models: ModelEntry[]) {
  // 手动绑定丢失或型号变化时停止使用，避免静默切换到另一份模拟应答。
  const pinned = device.commandSet?.mode === 'catalog' ? device.commandSet.profileId : device.catalogId;
  switch (device.commandSet?.mode) {
    case 'generic':
    case 'custom': return undefined;
    case 'auto': return matchCommandProfile(device.kind, device.vendor, device.model, models);
    default: {
      if (!pinned && !device.commandSet) return matchCommandProfile(device.kind, device.vendor, device.model, models);
      const profile = catalogProfileById(profiles, pinned);
      return profile && profileFits(profile, device) ? profile : undefined;
    }
  }
}

export function profileFits(profile: CatalogProfile, device: Pick<Device, 'vendor' | 'model' | 'kind'>) {
  if (device.kind !== profile.kind || !normalizeModel(device.model) || !catalogVendorKey(device.vendor)) return false;
  const key = catalogModelKey(device);
  return catalogModels([profile]).some((entry, i) => catalogModelKey(entry) === key ||
    catalogModelKey(profileTemplate(profile, i)) === key);
}

export function ambiguousReplies(replies: Device['commands']) {
  const values = new Map<string, string>();
  const conflicts = new Set<string>();
  for (const { command, response } of replies) {
    const key = replyKey(command);
    if (values.has(key) && values.get(key) !== response) conflicts.add(key);
    values.set(key, response);
  }
  return conflicts;
}

const combinedReplies = new WeakMap<Device, { replies: Device['commands']; merged: Device }>();

export function withProfileReplies(device: Device, profiles: CatalogProfile[], models: ModelEntry[]) {
  const replies = commandProfileFor(device, profiles, models)?.replies;
  if (!replies?.length) return device;
  const cached = combinedReplies.get(device);
  if (cached?.replies === replies) return cached.merged;
  // 设备档案的显式值优先。定义内部同一查询有不同值时，不猜测哪一条正确。
  const conflicts = ambiguousReplies(replies);
  const seen = new Set(device.commands.map(({ command }) => replyKey(command)));
  const additions = replies.filter(({ command }) => {
    const key = replyKey(command);
    if (seen.has(key)) return false;
    // 两端引擎识别冲突并返回不支持，避免漏掉冲突后又回退到内置通用值。
    if (conflicts.has(key)) return true;
    seen.add(key);
    return true;
  });
  const merged = additions.length ? { ...device, commands: [...device.commands, ...additions] } : device;
  combinedReplies.set(device, { replies, merged });
  return merged;
}

export function uniqueCommands(commands: string[]) {
  const unique = new Map<string, string>();
  for (const value of commands) {
    const command = value.trim();
    const key = commandKey(command);
    if (key && !unique.has(key)) unique.set(key, command);
  }
  return [...unique.values()];
}

export function catalogCommandEntries(commands: CommandEntry[]) {
  const unique = new Map<string, Map<string, CommandEntry>>();
  for (const [value, label, line] of commands) {
    const command = value.trim();
    const key = commandKey(command);
    if (!key) continue;
    let descriptions = unique.get(key);
    if (!descriptions) {
      descriptions = new Map();
      unique.set(key, descriptions);
    }
    const caption = label.trim();
    if (!descriptions.has(caption)) descriptions.set(caption, [command, caption, line]);
  }
  return [...unique.values()].flatMap((entries) => {
    if (entries.size > 1) entries.delete('');
    return [...entries.values()];
  });
}

export function deviceCommandList(device: Device, profile?: CatalogProfile) {
  const custom = device.commands.map(({ command }) => command);
  if (device.commandSet?.mode === 'custom') return uniqueCommands(custom);
  const queries = profile?.source === 'builtin' ? [...genericQueries[device.kind], ...demoQueries(device)]
    : profile?.commands.filter(([cmd, , line]) => referenceStatus(cmd, profile, line) === 'reference')
      .map(([command]) => command).filter(isReadCommand);
  const preferred = profile?.source === 'user' || profile?.source === 'extension' ? profile.commands.map(([command]) => command) : queries;
  return uniqueCommands([...standardQueries, ...custom, ...(preferred ?? genericQueries[device.kind])])
    .filter((value) => !hasUnresolvedTemplate(value));
}

// 根据资料预选可用接口。模板不携带电脑上的实际地址，避免误连其他仪器。
export function catalogConnection(profile: CatalogProfile): ConnectionConfig {
  const ports = (profile.connection.port ?? []).join(' ').toUpperCase().split(/[\s,;/]+/);
  const tcp = ports.find(value => /^\d+$/.test(value) && Number(value) > 0 && Number(value) <= 65535);
  for (const port of ports) {
    if (/^COM(?:FIXEDBAUD|NOBAUD)?$|^RS-?232$/.test(port)) return connectionDraft('RS-232');
    if (port === 'GPIB') return { transport: 'GPIB', board: 0, primary: NaN };
    if (port === 'USB' || port === 'USBTMC') return connectionDraft('USB');
    if (port === 'HISLIP' || /^VXI-?11$/.test(port) || port === tcp) {
      const protocol = port === 'HISLIP' ? 'hislip' : port === tcp ? 'tcp' : 'vxi11';
      return { transport: 'LAN', host: '', protocol, port: Number(tcp ?? 5025), instrument: '' };
    }
  }
  return connectionDraft('LAN');
}

export function profileTemplate(profile: CatalogProfile, aliasIndex: number): Omit<Device, 'id'> {
  const [name, identity] = profile.aliases[aliasIndex] ?? [profile.name, ''];
  const entry = modelEntry(profile, name, identity);
  const manufacturer = identity.includes(',') ? identity.split(',', 1)[0].trim() : '';
  const vendor = profile.vendor || manufacturer || entry.vendor || 'Custom';
  const connection = catalogConnection(profile);
  const modelName = entry.model;
  return {
    vendor, model: modelName, kind: profile.kind, catalogId: profile.id, transport: connection.transport, connection, address: '',
    commandSet: { mode: 'catalog', profileId: profile.id },
    identity: [vendor, modelName, 'SIM', '1.0'].join(','), commands: [],
  };
}
