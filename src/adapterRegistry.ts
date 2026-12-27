import dmm from './adapters/dmm.json';
import generator from './adapters/generator.json';
import supply from './adapters/supply.json';
import scope from './adapters/scope.json';
import { adapterSchema, fitsAdapter, matchAdapter, parseAdapter, type Adapter, type ModelId } from './adapterCore';
import { catalogVendorKey, normalizeModel } from './instrumentNames';
import { isKeithleyMeterProfile, isKeithleySupplyProfile, isDmm6500Identity, isSupply2231aIdentity, supply2231aChannelCount } from './instrumentProfiles';
import { identifyGenerator } from './generatorProfiles';
import { identifyScope } from './scopeProfiles';
import type { Device } from './model';

export const adapters = [...dmm, ...generator, ...supply, ...scope].map(parseAdapter);
const index = new Map<string, Adapter>();
const modelKey = (d: ModelId) => [d.kind, catalogVendorKey(d.vendor), normalizeModel(d.model)].join(':');
for (const a of adapters) for (const model of a.models) {
  const k = modelKey({ ...a, model });
  if (index.has(k)) throw new Error('Duplicate mapping: ' + k);
  index.set(k, a);
}
export function builtinAdapter(d: ModelId) { return index.get(modelKey(d)); }
export function selectAdapter(d: Pick<Device, 'kind' | 'model' | 'vendor' | 'meterControls' | 'adapter' | 'iviLogicalName'>) {
  if (d.iviLogicalName || d.meterControls) return;
  if (d.adapter === undefined) return builtinAdapter(d);
  // 档案来自本地存储或导入文件，始终重新校验。无效覆盖不回退到另一套指令。
  const parsed = adapterSchema.safeParse(d.adapter);
  return parsed.success && fitsAdapter(parsed.data, d) ? parsed.data : undefined;
}

// 同一入口决定实机会话使用的适配方式。IVI 与 SCPI 互斥，用户覆盖优先，身份不符时不降级试发。
export function resolveDriver(d: Pick<Device, 'kind' | 'model' | 'vendor' | 'adapter' | 'meterControls' | 'iviLogicalName'>) {
  if (d.iviLogicalName) return { type: 'ivi' } as const;
  if (d.kind === 'dmm' && d.meterControls) return { type: 'configured' } as const;
  const adapter = selectAdapter(d);
  if (adapter) return { type: 'mapped', adapter } as const;
  if (d.adapter !== undefined) return { type: 'invalid' } as const;
  if (isKeithleyMeterProfile(d)) return { type: 'meter', accepts: isDmm6500Identity } as const;
  if (isKeithleySupplyProfile(d)) return { type: 'supply', accepts: isSupply2231aIdentity, channels: supply2231aChannelCount } as const;
  if (d.kind === 'generator') return { type: 'generator', identify: (identity?: string) =>
    identifyGenerator(d.model, identity, d.vendor) } as const;
  if (d.kind === 'scope') return { type: 'scope', identify: (identity?: string) =>
    identifyScope(d.model, identity, d.vendor) } as const;
  return { type: 'terminal' } as const;
}

export function bindingFor(a: Adapter, d: ModelId, identity: string) {
  const match = matchAdapter(a, d, identity);
  return match ? { adapter: a, match } : undefined;
}
