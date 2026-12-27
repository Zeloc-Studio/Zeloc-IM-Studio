import type { DeviceSetting, ScopeSettings } from './instrumentSettings';
import type { GeneratorState } from './generatorPanel';

// 应用旧设置用 kHz，仪器状态与编辑约束统一用 Hz。
export function virtualGeneratorState(s: DeviceSetting): GeneratorState {
  const g = s.generator;
  const wave = g?.shape ?? (s.wave === '正弦波' ? 'SINE' : s.wave === '方波' ? 'SQUARE' : 'RAMP');
  const periodic = wave !== 'DC' && wave !== 'NOISE';
  const frequency = periodic ? s.frequency * 1000 : undefined;
  const amplitude = periodic ? s.amplitude : undefined;
  const pulse = wave === 'PULSE';
  const period = frequency ? 1 / frequency : undefined;
  return {
    wave, output: s.output, frequency, amplitude, period, offset: s.offset ?? 0,
    load: g?.load ?? 'HZ', polarity: g?.polarity ?? 'NOR', maxOutputAmplitude: undefined,
    phase: periodic && !pulse ? s.phase ?? 0 : undefined,
    high: periodic ? (s.offset ?? 0) + s.amplitude / 2 : undefined,
    low: periodic ? (s.offset ?? 0) - s.amplitude / 2 : undefined,
    duty: wave === 'SQUARE' ? g?.duty ?? 50 : undefined,
    symmetry: wave === 'RAMP' ? g?.symmetry ?? 50 : undefined,
    width: pulse ? g?.width ?? (period ?? 0) / 2 : undefined,
    rise: pulse ? g?.rise : undefined, fall: pulse ? g?.fall : undefined,
    stdev: wave === 'NOISE' ? g?.stdev ?? 0.1 : undefined,
    bandEnabled: wave === 'NOISE' ? g?.bandEnabled ?? false : undefined,
    bandwidth: wave === 'NOISE' ? g?.bandwidth ?? 20e6 : undefined,
    arb: wave === 'ARB' && g?.arb ? { name: g.arb.name } : undefined,
  };
}

// 预览与示波器共用周期函数。噪声使用确定性近似，历史回放按采集时刻可复现。
function level(state: GeneratorState, cycle: number, seed: number, points?: number[]) {
  const x = cycle - Math.floor(cycle);
  switch (state.wave) {
    case 'DC': return 0;
    case 'SQUARE': return x < (state.duty ?? 50) / 100 ? 1 : -1;
    case 'RAMP': {
      const slope = (state.symmetry ?? 50) / 100;
      return x < slope ? 2 * x / slope - 1 : 1 - 2 * (x - slope) / (1 - slope);
    }
    case 'PULSE': {
      const f = state.frequency ?? 0;
      const width = (state.width ?? 0) * f;
      const up = (state.rise ?? 0) * f, down = (state.fall ?? 0) * f;
      const t = x > 1 - up / 2 ? x - 1 : x;
      if (up && t < up / 2) return 2 * t / up;
      if (down && Math.abs(t - width) <= down / 2) return 2 * (width - t) / down;
      return t < width ? 1 : -1;
    }
    case 'ARB': return points?.length ? points[Math.floor(x * points.length)] : 0;
    case 'NOISE': {
      const n = Math.sin(seed * 78.233) * 43758.5453;
      return (n - Math.floor(n) - 0.5) * Math.sqrt(12);
    }
    default: return Math.sin(cycle * Math.PI * 2);
  }
}

export function virtualScopeFrame(time: number, scope: ScopeSettings, signal: DeviceSetting) {
  const state = virtualGeneratorState(signal);
  const trigger = Number(scope.triggerSource.slice(2)) - 1;
  const cycles = scope.scale * (state.frequency ?? 0) / 100;
  const start = (state.phase ?? 0) / 360 + (scope.slope === 'FALLING' ? .5 : scope.slope === 'ALTERNATE' && Math.floor(time / 120) % 2 ? .5 : 0);
  const amplitude = state.stdev ?? (state.amplitude ?? 0) / 2;
  const polarity = state.polarity === 'INVT' ? -1 : 1;
  // 680 点为原演示帧长度。十格、含两端，点间隔与 FFT/游标一致。
  return scope.channels.map((enabled, i) => {
    const input = scope.inputs?.[i];
    const samples = new Float64Array(680);
    if (!enabled || !signal.output || input?.coupling === 'GND') return { samples, peakToPeak: 0 };
    const sign = input?.invert ? -1 : 1;
    const sourceGain = state.load === 'HZ' || !state.load ? 1 : (state.load + 50) / state.load;
    const gain = sign * (input?.probe ?? 1) * sourceGain * (input?.impedance === 'FIFTY' ? .5 : 1);
    const interval = scope.scale / 100 / (samples.length - 1);
    const bandwidth = Math.min(input?.bandwidth === '20M' ? 20e6 : Infinity, state.bandEnabled ? state.bandwidth ?? Infinity : Infinity);
    const alpha = 1 - Math.exp(-2 * Math.PI * bandwidth * interval);
    const reference = (trigger - i) * .12 + start;
    const ac = input?.coupling === 'AC';
    let filtered = 0;
    for (let j = 0; j < samples.length; j++) {
      const cycle = reference + j / (samples.length - 1) * cycles;
      const value = polarity * amplitude * level(state, cycle, time + j + i * 691, signal.generator?.arb?.samples);
      filtered = j ? filtered + alpha * (value - filtered) : value;
      samples[j] = gain * (filtered + (ac ? 0 : state.offset ?? 0));
    }
    if (ac) {
      const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
      for (let j = 0; j < samples.length; j++) samples[j] -= mean;
    }
    return { samples, peakToPeak: Math.max(...samples) - Math.min(...samples) };
  });
}
