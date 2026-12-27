export type IviValue = string | boolean | number;
export type IviOption = { label: string; en?: string; value: string | number };
export type IviField = {
  key: string; type: 'Int32' | 'Int64' | 'String' | 'Real64' | 'Boolean';
  label?: string; scope: string; selector?: string; write: boolean; unit?: string; page?: number; options?: IviOption[];
};
export type IviParam = {
  key: string; label: string; en: string; type: 'text' | 'boolean' | 'integer' | 'number';
  min?: number; max?: number; options?: IviOption[];
};
export type IviAction = {
  key: string; label: string; en: string; write: boolean; params: IviParam[];
};
// 仅用于前端同一会话中的条件核对，不并入引擎严格比较的 expected。
export type IviMode = { key: string; value?: number };
export type IviRequest = {
  op: 'catalog' | 'names' | 'read' | 'write' | 'action'; key?: string;
  args?: Record<string, IviValue>; value?: IviValue; channel?: string; expected?: IviReply; confirmed?: boolean;
  mode?: IviMode;
};
export type IviReply = Record<string, unknown> & { value?: IviValue; selected?: IviValue; warning?: string; mode?: IviMode };
export type IviCatalog = { iviClass: string; attributes: IviField[]; actions: IviAction[] };

// 输入保持为字符串，尤其是超过 JS 精确整数范围的 ViInt64。只在提交时转换。
export function parseIviValue(spec: IviParam | IviField, raw: string): IviValue | undefined {
  if (spec.type === 'text' || spec.type === 'String') return raw;
  if (spec.type === 'Boolean' || spec.type === 'boolean')
    return raw === 'true' ? true : raw === 'false' ? false : undefined;
  if (spec.type === 'Int64') {
    if (!/^-?\d{1,19}$/.test(raw)) return undefined;
    const integer = BigInt(raw);
    return BigInt.asIntN(64, integer) === integer ? integer.toString() : undefined;
  }
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw.trim())) return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num) || (spec.type === 'Int32' || spec.type === 'integer') && !Number.isSafeInteger(num)) return undefined;
  if (spec.type === 'Int32' && (num < -2147483648 || num > 2147483647)) return undefined;
  if ('min' in spec && spec.min !== undefined && num < spec.min || 'max' in spec && spec.max !== undefined && num > spec.max)
    return undefined;
  return num;
}

export function iviParamDefaults(action: IviAction) {
  return Object.fromEntries(action.params.map(param => [param.key,
    /^max(imum)?time(milliseconds)?$/i.test(param.key) ? '5000'
      : param.max === 131072 && param.min === 1 ? '4096' : '']));
}

export function iviPoints(result: IviReply) {
  const data = result.values ?? result.minWaveform ?? result.maxWaveform;
  if (!Array.isArray(data)) return;
  const samples = Array.isArray(data[0]) ? data[0] : data;
  if (samples.length < 2 || !samples.some(Number.isFinite)) return;
  // 按分段极值保留窄脉冲。导出始终使用驱动原始结果，包括其它记录与时间轴。
  const points: [number, number][] = [];
  const step = Math.ceil(samples.length / 800);
  for (let i = 0; i < samples.length; i += step) {
    let lo = -1, hi = -1;
    for (let j = i; j < i + step && j < samples.length; ++j) {
      if (!Number.isFinite(samples[j])) continue;
      if (lo < 0 || samples[j] < samples[lo]) lo = j;
      if (hi < 0 || samples[j] > samples[hi]) hi = j;
    }
    if (lo < 0) continue;
    const first = Math.min(lo, hi), last = Math.max(lo, hi);
    points.push([first, samples[first]]);
    if (first !== last) points.push([last, samples[last]]);
  }
  const low = Math.min(...points.map(p => p[1])), high = Math.max(...points.map(p => p[1]));
  const path = points.map(([i, v]) => (i * 800 / (samples.length - 1)).toFixed(2) + ',' +
    (high === low ? 70 : 136 - (v - low) * 132 / (high - low)).toFixed(2)).join(' ');
  return { path, low, high, length: samples.length };
}
