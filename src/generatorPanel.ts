import { readArbWave, type ArbWave } from './generatorArb';
import { generatorReadback } from './physicalSignals';

export type GeneratorChannel = 1 | 2;
export type GeneratorState = ReturnType<typeof generatorReadback> & { arb?: ArbWave };
export type GeneratorReader = (channel: GeneratorChannel) => Promise<GeneratorState>;

// 仅任意波额外读取名称与索引，参数回读不会写入波形、负载或输出开关。
export async function queryGenerator(channel: GeneratorChannel, query: (command: string) => Promise<string>): Promise<GeneratorState> {
  if (channel !== 1 && channel !== 2) throw new Error('Unexpected generator channel');
  const basic = await query('C' + channel + ':BSWV?');
  const output = await query('C' + channel + ':OUTP?');
  const state = generatorReadback(channel, basic, output);
  if (state.wave !== 'ARB') return state;
  try {
    return { ...state, arb: await readArbWave(channel, query) };
  } catch (error) {
    // 老固件可能无法报告名称，仍允许用户看到输出状态并关闭通道。
    if (error instanceof Error && ['GENERATOR_VERIFY', 'GENERATOR_ARB_LIST'].includes(error.message)) return state;
    throw error;
  }
}

export type LocalWave = { name: string; samples: number[] };
export function generatorPreview(state?: GeneratorState, local?: LocalWave) {
  if (!state || state.offset == null) return;
  const { wave, frequency, amplitude, offset, duty, phase = 0 } = state;
  if (wave === 'DC') {
    // 直流档没有频率和峰峰值。采用固定的 10 ms 预览窗口，不将窗口长度当作仪器参数。
    const samples = new Float64Array(681).fill(offset);
    return { scale: 1, volts: Math.max(0.001, Math.abs(offset) / 3.5), traces: [{ samples, peakToPeak: 0 }] };
  }
  if (wave === 'ARB' && frequency && amplitude != null && local?.samples.length &&
      state.arb?.name.toLowerCase().replace(/\.bin$/, '') === local.name.toLowerCase()) {
    const points = local.samples;
    const start = Math.round(phase * points.length / 360);
    const factor = (state.polarity === 'INVT' ? -1 : 1) * amplitude / 2;
    const samples = Float64Array.from({ length: 2 * points.length + 1 }, (_, i) =>
      offset + factor * points[(i + start + points.length) % points.length]);
    return { scale: 200 / frequency, volts: Math.max(1e-6, (Math.abs(offset) + amplitude / 2) / 3.5),
      traces: [{ samples, peakToPeak: (Math.max(...points) - Math.min(...points)) * amplitude / 2 }] };
  }
  if (!frequency || amplitude == null || !['SINE', 'SQUARE', 'RAMP', 'PULSE'].includes(wave) || wave === 'PULSE' && state.width == null || wave === 'RAMP' && state.symmetry == null) return;
  const samples = Float64Array.from({ length: 681 }, (_, i) => {
    const cycle = i / 680 * 2 + phase / 360;
    const position = cycle - Math.floor(cycle);
    const rise = (state.symmetry ?? 50) / 100;
    // 脉宽按 50% 电平间隔表示，边沿按线性近似，预览不冒充采样结果。
    const pulse = () => {
      const width = state.width! * frequency;
      const up = (state.rise ?? 0) * frequency, down = (state.fall ?? 0) * frequency;
      const x = position > 1 - up / 2 ? position - 1 : position;
      if (up && x < up / 2) return 2 * x / up;
      if (down && Math.abs(x - width) <= down / 2) return 2 * (width - x) / down;
      return x < width ? 1 : -1;
    };
    const level = wave === 'PULSE' ? pulse() : wave === 'SINE' ? Math.sin(cycle * 2 * Math.PI)
      : wave === 'RAMP' ? position < rise ? 2 * position / rise - 1 : 1 - 2 * (position - rise) / (1 - rise)
      : position < (duty ?? 50) / 100 ? 1 : -1;
    return offset + amplitude / 2 * level * (state.polarity === 'INVT' ? -1 : 1);
  });
  return { scale: 200 / frequency, volts: Math.max(1e-6, (Math.abs(offset) + amplitude / 2) / 3.5),
    traces: [{ samples, peakToPeak: amplitude }] };
}
