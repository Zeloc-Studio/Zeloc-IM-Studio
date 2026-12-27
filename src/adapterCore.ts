import { z } from 'zod';
import { sameVendor, sameModel } from './instrumentNames';

// 仅允许单条 SCPI 模板。参数来自枚举或已校验的有限数字，映射文件不含可执行脚本。
const key = z.string().regex(/^[a-z][A-Za-z0-9]{0,47}$/).refine(k => !Object.hasOwn(Object.prototype, k));
const name = z.string().trim().min(1).max(96).regex(/^[^,\r\n]+$/);
const token = z.string().regex(/^[A-Za-z0-9_+.:/-]{1,48}$/);
const names = z.array(name).min(1).max(64);
const conditions = z.record(key, z.array(token).min(1).max(64));
const positive = z.number().positive();
const fieldSchema = z.strictObject({
  key, type: z.enum(['number', 'text', 'enum']), query: z.string().max(128), write: z.string().max(160).optional(),
  unavailableTokens: z.array(z.string().min(1).max(64)).max(16).optional(),
  global: z.boolean().optional(), index: z.number().int().min(0).max(63).optional(),
  unit: z.string().max(24).optional(), unitFrom: key.optional(), unitsByMode: z.record(token, z.string().max(16)).optional(),
  min: z.number().optional(), max: z.number().optional(), values: z.array(z.number()).min(1).max(128).optional(),
  highImpedanceAt: positive.optional(),
  maxByChannel: z.array(z.number()).optional(),
  maxBy: z.strictObject({ key, values: z.record(token, positive) }).optional(),
  choices: z.record(token, z.array(z.string().trim().min(1).max(64)).max(64)).optional(),
  requires: conditions.optional(), readRequires: conditions.optional(), overloadAt: positive.optional(),
  envelope: z.strictObject({ load: key, amplitude: key, offset: key, seriesOhms: positive, peak: positive }).optional(),
});
export type Field = z.infer<typeof fieldSchema>;
export type Value = string | number;
export type Values = Record<string, Value>;
export type Send = (command: string, query: boolean) => Promise<string>;
export type ModelId = { kind: string; vendor: string; model: string };
const decimal = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const normalized = (s: string) => decimal.test(s) ? String(Number(s)) : s.toUpperCase();
const choicesFor = (field: Field) => Object.entries(field.choices ?? {});

function validTemplate(s: string, query: boolean) {
  const single = s.replaceAll('{ch}', '1').replace('{value}', 'X');
  if (/[\r\n;]/.test(s)) return false;
  const [header, ...args] = single.split(/ +/);
  if (!/^:?[a-z][a-z0-9_]*(?::[a-z][a-z0-9_]*)*$/i.test(query ? header.slice(0, -1) : header)) return false;
  if (args.length > 1 || (args.length && !/^[a-z0-9_:,@().+-]+$/i.test(args[0]))) return false;
  return query ? header.endsWith('?') && !s.includes('{value}')
    : s.split('{value}').length === 2 && /[ :,]\{value\}(?:,|$)/.test(s);
}

export const adapterSchema = z.strictObject({
  version: z.literal(1).default(1), id: z.string().regex(/^[\w.-]{1,80}$/),
  kind: z.enum(['dmm', 'scope', 'generator', 'supply']), vendor: name, models: names, manufacturers: names,
  // 没有命令不能推断硬件不支持。只有有依据的声明才可区分未适配和不支持。
  gaps: z.array(z.strictObject({ key, status: z.enum(['unsupported', 'unmapped']),
    evidence: z.string().trim().min(1).max(256) })).max(64).optional(),
  series: names.optional(), source: z.string().trim().min(1).max(1024),
  channels: z.number().int().min(1).max(4), fields: z.array(fieldSchema).min(1).max(64),
}).superRefine((a, ctx) => {
  const fields = new Map(a.fields.map(f => [f.key, f]));
  const fail = (path: (string | number)[]) => ctx.addIssue({ code: 'custom', path, message: 'Invalid adapter definition' });
  const gaps = (a.gaps ?? []).map(g => g.key);
  if (new Set(gaps).size !== gaps.length || gaps.some(k => fields.has(k))) fail(['gaps']);
  if (fields.size !== a.fields.length) fail(['fields']);
  if ((a.kind === 'dmm' && a.channels !== 1) || (a.kind === 'generator' && a.channels > 2)) fail(['channels']);
  a.fields.forEach((f, i) => {
    const error = (s: string) => fail(['fields', i, s]);
    for (const [k, cmd] of [['query', f.query], ['write', f.write]] as const) {
      if (cmd === undefined) continue;
      if (!validTemplate(cmd, k === 'query') || (f.global && cmd.includes('{ch}')) ||
          (!f.global && a.channels > 1 && !cmd.includes('{ch}'))) error(k);
    }
    // 固定屏幕和工作台按以下基本单位读取，禁止把 kHz、mA 等当作 Hz、A 显示。
    const units: Record<string, string> = a.kind === 'supply'
      ? { voltage: 'V', current: 'A', setVoltage: 'V', currentLimit: 'A' }
      : a.kind === 'generator' ? { frequency: 'Hz', offset: 'V', load: 'Ω' } : {};
    if (units[f.key] && (f.type !== 'number' || f.unit !== units[f.key] || f.unitFrom || f.unitsByMode)) error('unit');
    if (f.key === 'output' && f.write && (!f.choices?.ON || !f.choices.OFF || choicesFor(f).length !== 2)) error('choices');
    if (f.write?.includes(':{value}') && (f.type !== 'enum' ||
        choicesFor(f).some(([v]) => !/^[a-z][a-z0-9_]*(?::[a-z][a-z0-9_]*)*$/i.test(v)))) error('write');
    if (f.type === 'text' && f.write) error('write');
    if (f.type === 'enum') {
      if (!choicesFor(f).length || choicesFor(f).length > 128) error('choices');
      const seen = new Map<string, string>();
      for (const [choice, aliases] of choicesFor(f)) for (const word of [choice, ...aliases]) {
        const id = normalized(word);
        if (seen.has(id) && seen.get(id) !== choice) error('choices');
        seen.set(id, choice);
      }
    } else if (f.choices) error('choices');
    if (f.write && f.type === 'number' && !f.values &&
        (f.min === undefined || (f.max === undefined && !f.maxByChannel && !f.maxBy))) error('min');
    if (f.maxByChannel && f.maxByChannel.length !== a.channels) error('maxByChannel');
    if (f.min !== undefined && [f.max, ...f.maxByChannel ?? []].some(m => m !== undefined && m < f.min!)) error('min');
    if (f.unitFrom && !fields.has(f.unitFrom)) error('unitFrom');
    if (f.unitsByMode && fields.get('mode')?.type !== 'enum') error('unitsByMode');
    if (f.envelope && [f.envelope.amplitude, f.envelope.offset, f.envelope.load].some(k => fields.get(k)?.type !== 'number')) error('envelope');
    for (const rule of [f.requires, f.readRequires, f.maxBy && { [f.maxBy.key]: Object.keys(f.maxBy.values) }]) {
      for (const [dep, allowed] of Object.entries(rule ?? {})) {
        const choices = fields.get(dep)?.choices;
        if (!choices || !allowed.length || allowed.some(v => !Object.hasOwn(choices, v))) error(dep);
      }
    }
    const seen = new Set<string>();
    const visit = (k: string, path: string[]) => {
      if (path.includes(k)) { error('readRequires'); return; }
      if (seen.has(k)) return;
      seen.add(k);
      for (const d of Object.keys(fields.get(k)?.readRequires ?? {})) visit(d, [...path, k]);
    };
    visit(f.key, []);
  });
});
export type Adapter = z.infer<typeof adapterSchema>;
export const parseAdapter = (raw: unknown) => adapterSchema.parse(raw);
export function fitsAdapter(a: Adapter, d: ModelId) {
  return a.kind === d.kind && sameVendor(a.vendor, d.vendor) && a.models.some(m => sameModel(m, d.model));
}
export function matchAdapter(a: Adapter, d: ModelId, identity: string): 'exact' | 'series' | undefined {
  if (!fitsAdapter(a, d) || /[\r\n]/.test(identity.trim())) return;
  const [vendor, reported] = identity.trim().split(',').map(s => s.trim().toUpperCase());
  if (!reported || !a.manufacturers.some(s => s.toUpperCase() === vendor)) return;
  const model = reported.replace(/^MODEL\s+/, '');
  if (a.models.some(m => sameModel(m, d.model) && m.toUpperCase() === model)) return 'exact';
  if (a.series?.some(s => s.toUpperCase() === model)) return 'series';
}

export class AdapterError extends Error {
  constructor(public code: 'invalid' | 'unsupported' | 'range' | 'condition' | 'overload' | 'verify' | 'readonly',
    public field: string, public actual?: Value) { super(code + ': ' + field); }
}
export function parseResponse(f: Field, answer: string): Value {
  const raw = f.index === undefined ? answer : answer.split(',')[f.index];
  const value = raw?.trim().replace(/^(['"])(.*)\1$/, '$2').trim();
  if (!value || value.length > 256 || /[\r\n\0]/.test(value)) throw new AdapterError('invalid', f.key);
  if (f.unavailableTokens?.some(s => normalized(s) === normalized(value))) throw new AdapterError('invalid', f.key);
  if (f.type === 'text') return value;
  if (f.type === 'number') {
    if (!decimal.test(value) || !Number.isFinite(Number(value))) throw new AdapterError('invalid', f.key);
    if (f.overloadAt && Math.abs(Number(value)) >= f.overloadAt) throw new AdapterError('overload', f.key);
    return Number(value);
  }
  for (const [k, aliases] of choicesFor(f)) {
    if ([k, ...aliases].some(s => normalized(s) === normalized(value))) return k;
  }
  throw new AdapterError('invalid', f.key);
}

function fieldFor(a: Adapter, key: string, ch: number) {
  const f = a.fields.find(f => f.key === key);
  if (!f || !Number.isInteger(ch) || ch < 1 || ch > a.channels) throw new AdapterError('unsupported', key);
  return f;
}
export function fieldUnit(f: Field, snapshot: Values) {
  return f.unitFrom ? String(snapshot[f.unitFrom] ?? '') : f.unitsByMode?.[snapshot.mode] ?? f.unit ?? '';
}
export function blockedBy(rule: Field['requires'], data: Values) {
  return Object.entries(rule ?? {}).find(([key, values]) => !values.includes(String(data[key])))?.[0];
}
export function maximum(f: Field, ch: number, data: Values) {
  return Math.min(f.max ?? Infinity, f.maxByChannel?.[ch - 1] ?? Infinity,
    f.maxBy ? f.maxBy.values[data[f.maxBy.key]] ?? -Infinity : Infinity);
}
function reader(a: Adapter, ch: number, send: Send) {
  // 只在同一次读取内共用依赖项，避免重复询问档位或波形。写入前后分别重新读取。
  const data: Values = {};
  async function check(rule: Field['requires']) {
    for (const [k, allowed] of Object.entries(rule ?? {})) {
      if (!allowed.includes(String(await get(k)))) throw new AdapterError('condition', k);
    }
  }
  const errors = new Map<string, AdapterError>();
  async function get(k: string): Promise<Value> {
    if (errors.has(k)) throw errors.get(k);
    try { return await load(k); }
    catch (error) {
      if (error instanceof AdapterError) errors.set(k, error);
      throw error;
    }
  }
  async function load(k: string): Promise<Value> {
    if (Object.hasOwn(data, k)) return data[k];
    const f = fieldFor(a, k, ch);
    await check(f.readRequires);
    return data[k] = parseResponse(f, await send(f.query.replaceAll('{ch}', String(ch)), true));
  }
  return { get, check, data };
}
export function readField(a: Adapter, key: string, ch: number, send: Send) {
  return reader(a, ch, send).get(key);
}
export type ChannelSnapshot = { data: Values; errors: Record<string, AdapterError> };
export async function readChannel(a: Adapter, ch: number, send: Send, keys = a.fields.map(f => f.key)): Promise<ChannelSnapshot> {
  return collectFields(reader(a, ch, send), keys);
}

async function collectFields({ get, data }: ReturnType<typeof reader>, keys: string[]): Promise<ChannelSnapshot> {
  const errors: ChannelSnapshot['errors'] = {};
  for (const k of keys) {
    try { await get(k); }
    catch (e) {
      // 畸形应答只影响本项。传输失败则立即停止，防止迟到的应答错配下一条查询。
      if (!(e instanceof AdapterError)) throw e;
      errors[k] = e;
    }
  }
  return { data, errors };
}
export async function writeField(a: Adapter, key: string, ch: number, value: Value, send: Send) {
  const verified = await writeVerified(a, key, ch, value, send);
  return verified.data[key];
}

// 核对和面板刷新共用写后的读取结果。切档后只查一次功能，绝不沿用写入前的值。
export async function writeAndReadChannel(a: Adapter, key: string, ch: number, value: Value, send: Send, keys: string[]) {
  return collectFields(await writeVerified(a, key, ch, value, send), keys);
}

async function writeVerified(a: Adapter, key: string, ch: number, value: Value, send: Send) {
  const f = fieldFor(a, key, ch);
  if (!f.write || f.type === 'text') throw new AdapterError('readonly', key);
  if (f.type === 'number' ? typeof value !== 'number' || !Number.isFinite(value) ||
        value < (f.min ?? -Infinity) || value > (f.max ?? Infinity) ||
        value > (f.maxByChannel?.[ch - 1] ?? Infinity) || (f.values && !f.values.includes(value))
      : typeof value !== 'string' || !Object.hasOwn(f.choices!, value)) throw new AdapterError('range', key);
  const { check, get, data } = reader(a, ch, send);
  await check(f.readRequires);
  await check(f.requires);
  if (f.maxBy) {
    await get(f.maxBy.key);
    if (Number(value) > maximum(f, ch, data)) throw new AdapterError('range', key);
  }
  if (f.envelope) {
    const { load, amplitude, offset, peak, seriesOhms } = f.envelope;
    const r = Number(await get(load));
    const amp = Number(key === amplitude ? value : await get(amplitude));
    const dc = Number(key === offset ? value : await get(offset));
    if (r <= 0 || amp < 0 || Math.abs(dc) + amp / 2 > peak * r / (seriesOhms + r))
      throw new AdapterError('range', key);
  }
  await send(f.write.replaceAll('{ch}', String(ch)).replace('{value}', String(value)), false);
  const verified = reader(a, ch, send);
  const actual = await verified.get(key);
  if (typeof actual === 'number' && typeof value === 'number'
    ? Math.abs(actual - value) > Math.max(Math.abs(value) * 1e-8, 1e-14) : actual !== value)
    throw new AdapterError('verify', key, actual);
  return verified;
}
