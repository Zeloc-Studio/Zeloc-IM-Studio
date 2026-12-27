import { maximum, type Field, type Adapter, type Value, type Values } from './adapterCore';

// 只解析用户编辑过的值。空字符串不得被 Number 转换成 0，越界和无效选项都不进入仪器事务。
export function editedValue(field: Field, input: string, channel: number, data: Values) {
  if (!field.write || !input.trim()) return;
  if (field.type === 'enum') return Object.hasOwn(field.choices ?? {}, input) ? input : undefined;
  if (field.type !== 'number') return;
  const value = Number(input);
  if (Number.isFinite(value) && value >= (field.min ?? -Infinity) && value <= maximum(field, channel, data) &&
      (!field.values || field.values.includes(value))) return value;
}

// 自动提交和是否需要确认分别处理。输出状态不明时，不能假设它处于关闭状态。
export function confirmEdit(kind: Adapter['kind'], custom: boolean, key: string, value: Value, data: Values) {
  if (custom) return true;
  if (key === 'output' || key === 'masterOutput') return value !== 'OFF';
  if (kind === 'scope' && key === 'inputImpedance') return true;
  return (kind === 'supply' || kind === 'generator') && data.output !== 'OFF';
}
