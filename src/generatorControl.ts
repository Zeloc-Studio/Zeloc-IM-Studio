import { queryGenerator, type GeneratorChannel, type GeneratorState } from './generatorPanel';
import { generatorCapabilities } from './generatorProfiles';

export type GeneratorPatch = {
  wave: 'SINE' | 'SQUARE' | 'RAMP' | 'PULSE' | 'NOISE' | 'ARB' | 'DC';
  frequency?: number; amplitude?: number; phase?: number; offset: number;
  duty?: number; symmetry?: number; width?: number; rise?: number; fall?: number;
  stdev?: number; bandEnabled?: boolean; bandwidth?: number;
};
export type GeneratorOutputPatch = { kind: 'output'; load?: 'HZ' | number; polarity?: 'NOR' | 'INVT' };
export type GeneratorAction = GeneratorPatch | boolean | GeneratorOutputPatch;
export type GeneratorWriter = (channel: GeneratorChannel, expected: GeneratorState, action: GeneratorAction, signal?: AbortSignal) => Promise<GeneratorState>;
type Send = (command: string, query: boolean) => Promise<string>;

export class GeneratorControlError extends Error {
  readonly actual?: GeneratorState;
  constructor(code: string, actual?: GeneratorState) {
    super(code);
    this.actual = actual;
  }
}

export function generatorLimits(model: string, state: GeneratorState, frequency = state.frequency) {
  const spec = generatorCapabilities(model);
  const load = state.load;
  if (!spec || load == null || (load !== 'HZ' && !(load >= 50 && load <= 100000))) return;
  // SDG 的负载设置影响面板标称电压。只按回读值换算，不能为放宽限值而切换负载。
  const factor = load === 'HZ' ? 1 : load / (load + 50);
  const full = Math.min(20 * factor, state.maxOutputAmplitude ?? Infinity);
  return {
    maxFrequency: spec.maxFrequency, minFrequency: 1e-6,
    minAmplitude: 0.002, maxAmplitude: Math.min(full, (frequency && frequency > spec.fullAmplitudeHz ? 10 : 20) * factor),
    maxOffset: full / 2, maxPhase: 360, customLoad: spec.customLoad,
    minEdge: spec.minEdge, maxEdge: spec.maxEdge, minWidth: spec.minWidth,
    minBandwidth: 20e6, maxBandwidth: spec.maxFrequency.SINE, minStdev: 0.002, maxStdev: full / 2,
  };
}

export function editableWave(wave: string): wave is GeneratorPatch['wave'] {
  return ['SINE', 'SQUARE', 'RAMP', 'PULSE', 'NOISE', 'ARB', 'DC'].includes(wave);
}

function within(value: number | undefined, min: number, max: number) {
  return value != null && Number.isFinite(value) && value >= min && value <= max;
}

export function validateGenerator(model: string, state: GeneratorState, next: GeneratorPatch) {
  const limits = generatorLimits(model, state, next.frequency);
  if (!limits || !editableWave(state.wave) || !editableWave(next.wave)) return 'GENERATOR_UNSUPPORTED';
  if (state.output && state.wave !== next.wave && (state.wave === 'ARB' || next.wave === 'ARB')) return 'GENERATOR_OUTPUT_ACTIVE';
  if (next.wave === 'ARB' && state.wave === 'ARB' && !state.frequency) return 'GENERATOR_UNSUPPORTED';
  let peak = 0;
  if (next.wave === 'NOISE') {
    if (!within(next.stdev, limits.minStdev, limits.maxStdev)) return 'GENERATOR_STDEV';
    peak = next.stdev!;
    if (next.bandEnabled != null && state.wave === 'NOISE' && state.bandEnabled == null) return 'GENERATOR_UNSUPPORTED';
    if (next.bandEnabled && !within(next.bandwidth, limits.minBandwidth, limits.maxBandwidth)) return 'GENERATOR_BANDWIDTH';
  } else if (next.wave !== 'DC') {
    if (!within(next.frequency, limits.minFrequency, limits.maxFrequency[next.wave])) return 'GENERATOR_FREQUENCY';
    if (!within(next.amplitude, limits.minAmplitude, limits.maxAmplitude)) return 'GENERATOR_AMPLITUDE';
    peak = next.amplitude! / 2;
    if (next.wave === 'PULSE') {
      const period = 1 / next.frequency!;
      if (!within(next.width, limits.minWidth, period - limits.minWidth)) return 'GENERATOR_WIDTH';
      const maxEdge = Math.min(limits.maxEdge, next.width!, period - next.width!);
      for (const edge of [next.rise, next.fall]) {
        if (edge != null && !within(edge, limits.minEdge, maxEdge)) return 'GENERATOR_EDGE';
      }
    } else if ((next.wave !== 'ARB' || next.phase != null) && !within(next.phase, 0, limits.maxPhase)) {
      return 'GENERATOR_PHASE';
    }
    if (next.wave === 'SQUARE' && next.duty != null && !within(next.duty, 0.001, 99.999)) return 'GENERATOR_DUTY';
    if (next.wave === 'RAMP' && next.symmetry != null && !within(next.symmetry, 0, 100)) return 'GENERATOR_SYMMETRY';
  }
  if (!Number.isFinite(next.offset) || Math.abs(next.offset) + peak > limits.maxOffset + 1e-12) return 'GENERATOR_OFFSET';
}

function close(a: number | undefined, b: number | undefined) {
  return a === b || (a != null && b != null && Math.abs(a - b) <= Math.max(1e-12, Math.abs(b) * 1e-9));
}

function phase(value?: number) {
  return value == null ? undefined : value >= 0 ? value % 360 : (value % 360 + 360) % 360;
}

export function generatorPatch(state: GeneratorState): GeneratorPatch | undefined {
  if (!editableWave(state.wave) || state.offset == null) return;
  const { wave, offset, frequency, amplitude, width, rise, fall, duty, symmetry, stdev, bandEnabled, bandwidth } = state;
  if (wave === 'DC') return { wave, offset };
  if (wave === 'NOISE') return { wave, offset, stdev, bandEnabled, bandwidth };
  if (wave === 'PULSE') return { wave, offset, frequency, amplitude, width, rise, fall };
  return { wave, offset, frequency, amplitude, phase: phase(state.phase),
    ...(wave === 'SQUARE' && { duty }), ...(wave === 'RAMP' && { symmetry }) };
}

function matches(actual: GeneratorState, target: GeneratorPatch) {
  if (actual.wave !== target.wave || !close(actual.offset, target.offset)) return false;
  if (target.wave === 'DC') return true;
  if (target.wave === 'NOISE') {
    return close(actual.stdev, target.stdev) && (target.bandEnabled == null || actual.bandEnabled === target.bandEnabled) &&
      (!target.bandEnabled || close(actual.bandwidth, target.bandwidth));
  }
  if (!close(actual.frequency, target.frequency) || !close(actual.amplitude, target.amplitude)) return false;
  if (target.wave === 'PULSE') {
    return close(actual.width, target.width) && (target.rise == null || close(actual.rise, target.rise)) &&
      (target.fall == null || close(actual.fall, target.fall));
  }
  return (target.phase == null || close(phase(actual.phase), phase(target.phase))) &&
    (target.wave !== 'RAMP' || close(actual.symmetry, target.symmetry)) &&
    (target.wave !== 'SQUARE' || close(actual.duty, target.duty));
}

function sameArb(a: GeneratorState, b: GeneratorState) {
  return a.arb?.name === b.arb?.name && a.arb?.index === b.arb?.index;
}

export function sameState(a: GeneratorState, b: GeneratorState) {
  return sameArb(a, b) && a.load === b.load && a.polarity === b.polarity && a.wave === b.wave && a.output === b.output &&
    a.bandEnabled === b.bandEnabled && close(a.bandwidth, b.bandwidth) && close(a.stdev, b.stdev) &&
    close(a.width, b.width) && close(a.rise, b.rise) && close(a.fall, b.fall) &&
    close(a.frequency, b.frequency) && close(a.amplitude, b.amplitude) && close(a.offset, b.offset) &&
    close(a.phase, b.phase) && close(a.symmetry, b.symmetry) && close(a.duty, b.duty) && close(a.maxOutputAmplitude, b.maxOutputAmplitude);
}

type Read = () => Promise<GeneratorState>;
type Write = (command: string) => Promise<void>;

// 负载决定仪器面板的电压换算。改变负载后读回新幅值，绝不沿用旧幅值补写。
async function configureOutput(current: GeneratorState, action: GeneratorOutputPatch, customLoad: boolean, read: Read, write: Write) {
  if (current.output) throw new GeneratorControlError('GENERATOR_OUTPUT_ACTIVE', current);
  const { load, polarity } = action;
  if (load !== undefined && load !== 'HZ' && load !== 50 &&
      !(customLoad && Number.isInteger(load) && within(load, 50, 100000))) {
    throw new GeneratorControlError('GENERATOR_LOAD', current);
  }
  if (action.kind !== 'output' || (load === undefined && polarity === undefined) ||
      (load !== undefined && current.load == null) ||
      (polarity !== undefined && (!current.polarity || (polarity !== 'NOR' && polarity !== 'INVT')))) {
    throw new GeneratorControlError('GENERATOR_UNSUPPORTED', current);
  }
  if (load !== undefined && load !== current.load) {
    await write('OUTP LOAD,' + load);
    const actual = await read();
    if (actual.output || !sameArb(actual, current) || actual.wave !== current.wave || actual.load !== load || actual.polarity !== current.polarity) {
      throw new GeneratorControlError('GENERATOR_VERIFY', actual);
    }
    current = actual;
  }
  if (polarity !== undefined && polarity !== current.polarity) {
    await write('OUTP PLRT,' + polarity);
    const actual = await read();
    if (actual.output || !sameArb(actual, current) || actual.wave !== current.wave || actual.load !== current.load || actual.polarity !== polarity) {
      throw new GeneratorControlError('GENERATOR_VERIFY', actual);
    }
    current = actual;
  }
  return current;
}

async function applyBasic(current: GeneratorState, target: GeneratorPatch, write: Write) {
  const set = async (key: string, before?: number, after?: number) => {
    if (after != null && !close(before, after)) await write('BSWV ' + key + ',' + after);
  };
  if (target.wave === 'NOISE') {
    const lower = target.stdev! < (current.stdev ?? Infinity);
    if (lower) await set('STDEV', current.stdev, target.stdev);
    await set('MEAN', current.offset, target.offset);
    if (!lower) await set('STDEV', current.stdev, target.stdev);
    if (target.bandEnabled != null && target.bandEnabled !== current.bandEnabled) {
      await write('BSWV BANDSTATE,' + (target.bandEnabled ? 'ON' : 'OFF'));
    }
    if (target.bandEnabled) await set('BANDWIDTH', current.bandwidth, target.bandwidth);
    return;
  }
  if (target.wave === 'DC') return set('OFST', current.offset, target.offset);
  // 缩小幅值在前、增大幅值在后，避免写入中间状态超限。频率变化可能联动脉宽。
  const lower = target.amplitude! < (current.amplitude ?? Infinity);
  if (lower) await set('AMP', current.amplitude, target.amplitude);
  const pulse = target.wave === 'PULSE';
  const shortenRise = target.rise != null && current.rise != null && target.rise < current.rise;
  const shortenFall = target.fall != null && current.fall != null && target.fall < current.fall;
  if (pulse && shortenRise) await set('RISE', current.rise, target.rise);
  if (pulse && shortenFall) await set('FALL', current.fall, target.fall);
  const changedFrequency = !close(current.frequency, target.frequency);
  await set('FRQ', current.frequency, target.frequency);
  await set('OFST', current.offset, target.offset);
  if (!lower) await set('AMP', current.amplitude, target.amplitude);
  if (pulse) {
    await set('WIDTH', changedFrequency ? undefined : current.width, target.width);
    if (!shortenRise) await set('RISE', current.rise, target.rise);
    if (!shortenFall) await set('FALL', current.fall, target.fall);
    return;
  }
  await set('PHSE', phase(current.phase), phase(target.phase));
  if (target.wave === 'SQUARE') await set('DUTY', current.duty, target.duty);
  if (target.wave === 'RAMP') await set('SYM', current.symmetry, target.symmetry);
}

// 在同一会话独占事务内完成核对、写入、回读。通讯失败绝不自动重试输出指令。
export async function controlGenerator(model: string, channel: GeneratorChannel, expected: GeneratorState,
  action: GeneratorAction, send: Send, signal?: AbortSignal): Promise<GeneratorState> {
  const profile = generatorCapabilities(model);
  if (!profile) throw new GeneratorControlError('GENERATOR_UNSUPPORTED');
  const read = () => queryGenerator(channel, command => send(command, true));
  const prefix = 'C' + channel + ':';
  let current = await read();
  if (action !== false && !sameState(current, expected)) throw new GeneratorControlError('GENERATOR_STALE', current);
  if (typeof action === 'object' && 'kind' in action) return configureOutput(current, action, profile.customLoad, read, write);
  if (action === true && current.wave === 'ARB' &&
      (!current.arb?.name.trim() || /^EMPTY$/i.test(current.arb.name.trim()))) {
    throw new GeneratorControlError('GENERATOR_UNSUPPORTED', current);
  }
  if (action !== false) {
    const patch = action === true ? generatorPatch(current) : action;
    const issue = patch ? validateGenerator(model, current, patch) : 'GENERATOR_UNSUPPORTED';
    if (issue) throw new GeneratorControlError(issue, current);
  }
  async function write(command: string) {
    // 预读可能耗时。直到实际发送前都允许取消，关断始终可执行。
    if (action !== false) signal?.throwIfAborted();
    await send(prefix + command, false);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  if (typeof action === 'boolean') {
    if (current.output === action) return current;
    await write(action ? 'OUTP ON' : 'OUTP OFF');
    const actual = await read();
    if (actual.output !== action || (action && !sameState(actual, { ...current, output: true }))) {
      throw new GeneratorControlError('GENERATOR_VERIFY', actual);
    }
    return actual;
  }
  // 切换波形可能恢复该波形的上次参数。先确认波形和负载，再计算本次需要改变的字段。
  const switched = current.wave !== action.wave;
  if (switched) {
    await write('BSWV WVTP,' + action.wave);
    current = await read();
    if (current.wave !== action.wave || current.output !== expected.output || current.load !== expected.load ||
        current.polarity !== expected.polarity || validateGenerator(model, current, action)) {
      throw new GeneratorControlError('GENERATOR_VERIFY', current);
    }
  }
  const target = { ...action };
  // 切换到方波、斜坡时才使用默认值。在已有波形上修改其他参数时保留原值。
  if (action.wave === 'PULSE') {
    target.rise ??= current.rise;
    target.fall ??= current.fall;
  }
  if (action.wave === 'NOISE' && target.bandEnabled == null) {
    target.bandEnabled = current.bandEnabled;
    target.bandwidth = current.bandwidth;
  }
  if (action.wave === 'RAMP') target.symmetry ??= switched ? 50 : current.symmetry;
  if (action.wave === 'SQUARE') target.duty ??= switched ? 50 : current.duty;
  await applyBasic(current, target, write);
  const actual = await read();
  if (!matches(actual, target) || !sameArb(actual, current) || actual.output !== expected.output || actual.load !== expected.load ||
      actual.polarity !== expected.polarity) {
    throw new GeneratorControlError('GENERATOR_VERIFY', actual);
  }
  return actual;
}
