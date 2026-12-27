import { validateGenerator, type GeneratorPatch } from './generatorControl';
import type { GeneratorState } from './generatorPanel';
import type { KeyboardEvent } from 'react';

// 只在用户离开数字输入框时提交。切通道、撤销、开关输出和导航不能顺带下发参数。
export function commitOnBlur(next: EventTarget | null) {
  return !next || !(next instanceof Element) || !next.closest('button, a, [role="switch"], [role="tab"]');
}

export function parameterKey(event: KeyboardEvent<HTMLInputElement>, reset: () => void) {
  if (event.nativeEvent.isComposing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    event.currentTarget.blur();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    reset();
  }
}

export const generatorKey = parameterKey;

export function generatorCommit(model: string, state: GeneratorState, initial: GeneratorPatch | undefined, next: GeneratorPatch | undefined) {
  if (!next || !initial || JSON.stringify(next) === JSON.stringify(initial) || validateGenerator(model, state, next)) return;
  return { confirm: state.output, value: next };
}
