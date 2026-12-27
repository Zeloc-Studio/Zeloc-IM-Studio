import { z } from 'zod';
import { adapterSchema, fitsAdapter, parseResponse, type Adapter } from './adapterCore';
import { sameModel, sameVendor } from './instrumentNames';
import { describeInstrument } from './instrumentCapabilities';
import { resolveDriver } from './adapterRegistry';
import { generatorProfileForDevice } from './generatorProfiles';
import { scopeProfileForDevice } from './scopeProfiles';
import type { Device } from './model';
import type { MessageKey } from './i18n';
import utg from './driverExamples/utg1022x-sweep.json';

export const driverByteLimit = 128 * 1024;
const size = (raw: unknown) => new TextEncoder().encode(JSON.stringify(raw)).length;
const name = z.string().trim().min(1).max(96).regex(/^[^,\r\n]+$/);
const key = z.string().regex(/^[a-z][A-Za-z0-9]{0,47}$/).refine(value => !Object.hasOwn(Object.prototype, value));
const version = z.string().regex(/^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/);

// 限定为单个无参查询。排除具有触发、读取并清空、保存或校准等副作用的常见命令。
// 只靠问号不能断定厂商私有命令无副作用，实机查询还须用户核对手册与目标。
function passive(query: string) {
  const expanded = query.replaceAll('{ch}', '1');
  if (!/^:?[A-Z][A-Z0-9_]*(?::[A-Z][A-Z0-9_]*)*\?$/i.test(expanded)) return false;
  // 先拆分命令树，再拒绝任一片段中的动作；允许被动状态与设置值查询。
  return !expanded.slice(0, -1).split(':').some(part =>
    /^(?:RST|RESET|CLS|CAL(?!C)|TST|TEST|READ|MEAS|INIT|ABOR|FETC|TRIG|SAV|RECA|RCL|LOADFILE|MMEM|MEMO|DEL|STOR|FILE|RUN|SING|EXE|CLR|CLEA|WRIT|UPD|REBOOT|SHUT|FORMATDISK|ERR|EVEN|ESR|NEXT|AUTOSET|AUTOSCALE|SELF|COPY|SECUR|LOCK|UNLOCK|SYSTEMRESET)/i.test(part));
}

const field = z.strictObject({
  key, type: z.enum(['number', 'text', 'enum']), query: z.string().max(128).refine(passive),
  global: z.boolean().optional(), unit: z.string().max(24).optional(), index: z.number().int().min(0).max(63).optional(),
  unavailableTokens: z.array(z.string().min(1).max(64)).max(16).optional(), overloadAt: z.number().positive().optional(),
  choices: z.record(z.string().regex(/^[A-Za-z0-9_+.:/-]{1,48}$/), z.array(z.string().trim().min(1).max(64)).max(64)).optional(),
});

export const driverPackageSchema = z.strictObject({
  format: z.literal('zeloc.driver'), id: z.string().regex(/^[a-z][a-z0-9.-]{0,59}$/), version, name,
  source: z.string().trim().min(1).max(768), kind: z.enum(['generator','supply','scope','dmm']), vendor: name, model: name,
  channels: z.number().int().min(1).max(4).optional(), manufacturers: z.array(name).min(1).max(16).optional(),
  fields: z.array(field).min(1).max(32),
  samples: z.array(z.strictObject({ key, response: z.string().trim().min(1).max(2048),
    expected: z.union([z.string().max(256),z.number()]) })).min(1).max(128),
});
export type DriverPackage = z.infer<typeof driverPackageSchema>;
function fail(key: MessageKey): never { throw new Error(key); }

export function driverQuery(adapter: Adapter, field: string, channel: number): string {
  const f = adapter.fields.find(item => item.key === field);
  if (!f || f.write !== undefined || f.readRequires || !passive(f.query) || !Number.isInteger(channel)
    || channel < 1 || channel > adapter.channels) fail('请检查驱动字段、只读命令和通道。');
  return f.query.replaceAll('{ch}', String(channel));
}

export function parseDriverPackage(raw: unknown): DriverPackage {
  if (size(raw) > driverByteLimit) fail('映射大小不能超过 128 KiB。');
  const result = driverPackageSchema.safeParse(raw);
  if (!result.success) fail('驱动包格式有误。仅允许只读参数查询，不能包含设置、触发或脚本。');
  const manifest = result.data;
  const fields = new Map(manifest.fields.map(f => [f.key, f]));
  if (fields.size !== manifest.fields.length) fail('驱动字段重复或与原有映射冲突。');
  const remaining = new Set(fields.keys());
  for (const sample of manifest.samples) {
    const f = fields.get(sample.key);
    if (!f) fail('请为每个驱动字段提供对应的应答样例。');
    let value;
    try { value = parseResponse(f, sample.response); }
    catch { fail('离线回放失败，请核对字段类型、应答和预期值。'); }
    if (value !== sample.expected) fail('离线回放失败，请核对字段类型、应答和预期值。');
    remaining.delete(f.key);
  }
  if (remaining.size) fail('请为每个驱动字段提供对应的应答样例。');
  return manifest;
}
export const utgSweepExample = parseDriverPackage(utg);

function same(a: unknown, b: unknown) {
  // 不同序列化来源可能以不同顺序输出对象键，字段数组和命令顺序仍须完全相同。
  const normalize = (value: unknown) => JSON.stringify(value, (_key, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  return normalize(a) === normalize(b);
}
export const sameDriverDefinition = same;
// 设置页、离线预览与实际安装使用同一份适配判断。
export function acceptsDriverPackage(device: Device, driver = resolveDriver(device)) {
  return driver.type === 'mapped' || driver.type === 'terminal' ||
    (driver.type === 'generator' && !generatorProfileForDevice(device.model, device.vendor)) ||
    (driver.type === 'scope' && !scopeProfileForDevice(device.model, device.vendor));
}

function driverBase(device: Device) {
  const driver = resolveDriver(device);
  if (!acceptsDriverPackage(device, driver))
    fail('此档案使用专用驱动、IVI 或无效映射，不能用增量包覆盖。');
  return driver.type === 'mapped' ? driver.adapter : undefined;
}

export function previewDriverPackage(device: Device, raw: unknown) {
  const manifest = parseDriverPackage(raw);
  const base = driverBase(device);
  if (base?.id.startsWith('zeloc-driver.')) fail('此档案已有驱动包，请先卸载或使用同一包的新版本。');
  if (manifest.kind !== device.kind || !sameVendor(manifest.vendor, device.vendor) || !sameModel(manifest.model, device.model))
    fail('映射的仪器类别、品牌或型号与当前档案不匹配。');
  if (base && ((manifest.channels !== undefined && manifest.channels !== base.channels) ||
    (manifest.manufacturers && !same(manifest.manufacturers, base.manufacturers))))
    fail('驱动包不能修改已有的通道数或身份匹配规则。');
  if (!base && (!manifest.channels || !manifest.manufacturers)) fail('首次适配请填写通道数和身份应答中的制造商。');
  const keys = new Set(manifest.fields.map(f => f.key));
  if (base?.fields.some(f => keys.has(f.key)) || base?.gaps?.some(g => keys.has(g.key) && g.status === 'unsupported'))
    fail('驱动字段重复或与原有映射冲突。');
  const original = base ?? { kind: manifest.kind, vendor: manifest.vendor, models: [manifest.model],
    channels: manifest.channels, manufacturers: manifest.manufacturers };
  const result = adapterSchema.safeParse({
    ...original, id: 'zeloc-driver.' + manifest.id, source: [base?.source, manifest.source].filter(Boolean).join(' · '),
    fields: [...base?.fields ?? [], ...manifest.fields], gaps: base?.gaps?.filter(g => !keys.has(g.key)),
  });
  if (!result.success) fail('请检查驱动字段、只读命令和通道。');
  if (size(result.data) > driverByteLimit) fail('映射大小不能超过 128 KiB。');
  return { adapter: result.data, manifest };
}

// 以档案 ID 隔离同型号多台仪器。仅在当前映射与安装快照相符时允许自动恢复。
const historySchema = z.strictObject({ previous: z.array(driverPackageSchema).max(3),
  manifest: driverPackageSchema, original: adapterSchema.optional(), applied: adapterSchema });
export type DriverInstall = z.infer<typeof historySchema>;
const indexKey = (device: Device) => 'labdeck.v1.driverPackage:' + device.id;

export function driverHistory(device: Device): DriverInstall | undefined {
  if (typeof localStorage === 'undefined') return;
  const saved = localStorage.getItem(indexKey(device));
  if (saved === null) return;
  try {
    const history = historySchema.parse(JSON.parse(saved));
    if (history.applied.id !== 'zeloc-driver.' + history.manifest.id) throw new Error();
    return history;
  } catch { fail('驱动历史损坏，请先导出档案并检查本地存储。'); }
}

export function matchesInstall(device: Device, history: DriverInstall) {
  return !device.iviLogicalName && !device.meterControls && fitsAdapter(history.applied, device)
    && same(device.adapter, history.applied);
}
export function readInstalledDriver(device: Device): DriverPackage | undefined {
  if (!device.adapter?.id?.startsWith('zeloc-driver.')) return;
  try {
    const history = driverHistory(device);
    if (!history || !matchesInstall(device, history)) return;
    const rebuilt = previewDriverPackage({ ...device, adapter: history.original }, history.manifest);
    if (same(rebuilt.adapter, history.applied)) return rebuilt.manifest;
  } catch { return; }
}

function newer(candidate: string, current: string) {
  const parts = current.split('.').map(Number);
  for (const [i, n] of candidate.split('.').map(Number).entries()) {
    if (n !== parts[i]) return n > parts[i];
  }
  return false;
}

export function planDriverChange(device: Device, raw: unknown, installed?: DriverInstall, rollback = false): DriverInstall {
  const manifest = parseDriverPackage(raw);
  if (installed) {
    if (!matchesInstall(device, installed)) fail('档案已被手工修改，不能覆盖。');
    if (installed.manifest.id !== manifest.id) fail('此档案已有驱动包，请先卸载或使用同一包的新版本。');
    if (rollback ? !same(installed.previous[0], manifest) : !newer(manifest.version, installed.manifest.version))
      fail('升级须使用同一驱动包的更高版本。');
  }
  const original = installed ? installed.original : device.adapter;
  const { adapter } = previewDriverPackage({ ...device, adapter: original }, manifest);
  // 初次适配时可能没有内置映射。升级此类档案也必须保留原连接身份与通道数。
  if (installed && !rollback && (adapter.channels !== installed.applied.channels ||
      !same(adapter.manufacturers, installed.applied.manufacturers)))
    fail('驱动包不能修改已有的通道数或身份匹配规则。');
  const previous = !installed ? [] : rollback ? installed.previous.slice(1)
    : [installed.manifest, ...installed.previous].slice(0,3);
  return { original, manifest, applied: adapter, previous };
}

// 先校验并持久化可恢复的历史。调用方在同一事件内重新检查会话和档案版本后决定是否接受变更。
export function applyDriverChange(device: Device, installed: DriverInstall | undefined, next: DriverInstall | undefined,
  apply: (device: Device, adapter: Adapter | undefined) => boolean) {
  const key = indexKey(device);
  const before = localStorage.getItem(key);
  if (!same(installed, driverHistory(device)) || (installed && !matchesInstall(device, installed))) fail('档案已被手工修改，不能覆盖。');
  if (!installed && !next) fail('档案已被手工修改，不能覆盖。');
  if (next) localStorage.setItem(key, JSON.stringify(next));
  try {
    if (!apply(device, next ? next.applied : installed?.original)) fail('请先断开目标设备并结束工作流，再修改驱动。');
    if (!next) localStorage.removeItem(key);
  } catch (err) {
    if (before === null) localStorage.removeItem(key);
    else localStorage.setItem(key, before);
    throw err;
  }
}

// 仅导出生成增量所需的档案信息。避免把连接地址、序列号、日志或用户其他设备一起发给外部工具。
export function driverTask(device: Device, request: string, manual: string, reply: string) {
  const current = readInstalledDriver(device);
  const profile = describeInstrument(device);
  let mapping: Adapter | undefined;
  let reason: string | undefined;
  try { mapping = driverBase(device); }
  catch (error) { reason = error instanceof Error ? error.message : 'unsupported'; }
  if (mapping?.id.startsWith('zeloc-driver.') && !current) reason = '档案已被手工修改，不能覆盖。';
  const { id:deviceId, kind, vendor, model } = device;
  const sample = current ?? {
    format:'zeloc.driver', version:'1.0.0', id:'example.replace-me', name:'<name>', source:'<manual, page>',
    kind, vendor, model,
    ...(!mapping && !reason ? { channels:profile.channels ?? 1, manufacturers:['<manufacturer>'] } : {}),
    fields:[{key:'exampleParameter',type:'number',unit:'<unit>',query:'<query?>'}],
    samples:[{key:'exampleParameter',response:'1.23E+1',expected:12.3}],
  };
  return {
    deviceId, kind, vendor, model, driver: profile.driver, blocked: !!reason, reason,
    channels:profile.channels, fields:profile.features.filter(f => f.access === 'read' || f.access === 'readWrite')
      .map(f => ({ key:f.key, access:f.access, unit:f.unit })),
    gaps: profile.features.filter(f => !['read','readWrite'].includes(f.access)).map(f=>({key:f.key,status:f.access})),
    existingPackage: !!current, request, manual, reply, template: reason ? undefined : {deviceId,patch:sample},
  };
}

/** 档案被手工编辑后，可仅解除历史关联。永远不把旧映射写回修改过的档案。 */
export function detachDriverHistory(device: Device, installed: DriverInstall) {
  if (!same(installed, driverHistory(device)) || matchesInstall(device, installed)) fail('档案已被手工修改，不能覆盖。');
  localStorage.removeItem(indexKey(device));
}
