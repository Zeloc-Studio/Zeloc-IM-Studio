import type { GeneratorState } from './generatorPanel';
import type { PhysicalInstrumentReading } from './widgetData';

type Settings = { frequency?: number; amplitude?: number; output?: boolean };
export type GeneratorReading = {
  generator: Record<string, Settings & { time: number; state?: GeneratorState }>;
  connectionId?: number;
};

// 保留仪器原始单位 Hz 和 Vpp。输出关闭时设定值仍有意义，未回读的通道和字段不补零。
export function generatorReading(channel: number, state: Settings | GeneratorState, previous?: PhysicalInstrumentReading,
  connectionId?: number): GeneratorReading {
  const kept = previous && 'generator' in previous && previous.connectionId === connectionId ? previous.generator : {};
  const finite = (n?: number) => Number.isFinite(n) ? n : undefined;
  return { connectionId, generator: { ...kept, ['CH' + channel]: {
    ...('wave' in state ? { state } : {}),
    time: Date.now(), frequency: finite(state.frequency), amplitude: finite(state.amplitude), output: state.output,
  } } };
}
