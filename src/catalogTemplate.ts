import { referenceStatus } from './commandReview';

// 两份资料的占位符分别为 {{name}} 和 <Name>。原样保留引号、大小写和参数次序。
const token = /\{\{[^{}]+\}\}|<[^<>]+>/g;
export function parameterNames(command: string) {
  return [...new Set(command.match(token) ?? [])];
}

export function fillTemplate(command: string, values: Record<string, string>) {
  const names = parameterNames(command);
  if (!names.length) return;
  // 只接受单个简单值。结构化参数需在终端里对照手册人工填写。
  if (!names.every(name => /^[a-zA-Z0-9_+.%/-]{1,80}$/.test(values[name]?.trim() ?? ''))) return;
  const result = command.replace(token, key => values[key].trim());
  return referenceStatus(result) === 'reference' ? result : undefined;
}
