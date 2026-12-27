// 未标注来源的历史记录不推断为当前模式。混合来源也不能被当作单一环境复用。
export const environments = ['simulation', 'physical', 'mixed', 'unknown'] as const;
export type RecordEnvironment = typeof environments[number];
export const environmentLabels = {
  physical: '实机', simulation: '模拟环境', unknown: '来源未知', mixed: '混合来源',
} as const;
export function fromPhysical(physical?: boolean): RecordEnvironment {
  return physical === true ? 'physical' : physical === false ? 'simulation' : 'unknown';
}
export function mergedEnvironment(values: Iterable<RecordEnvironment | undefined>): RecordEnvironment {
  let first: RecordEnvironment | undefined;
  for (const value of values) {
    const next = value ?? 'unknown';
    if (first && first !== next) return 'mixed';
    first = next;
  }
  return first ?? 'unknown';
}
