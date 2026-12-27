import { selectAdapter } from './adapterRegistry';
import { blockedBy, maximum, parseResponse, type Adapter, type Values } from './adapterCore';
import { deviceChannelCount, deviceChannels } from './deviceChannels';
import type { DeviceSetting, ScopeSettings } from './instrumentSettings';
import type { Device } from './model';
import type { CommandReply } from './engine';
import { generatorCapabilities, generatorProfileForDevice, virtualGeneratorModel } from './generatorProfiles';
import { editableWave, generatorPatch, validateGenerator, type GeneratorPatch } from './generatorControl';
import { scopeDialect, scopeOptions, scopeProfileForDevice, type ScopeProfile } from './scopeProfiles';
import { scopeChanges, type ScopeConfig } from './scopeSettings';
import { virtualGeneratorState } from './virtualWave';
export { virtualScopeFrame } from './virtualWave';

export type SignalExchange = { reply: CommandReply; setting?: DeviceSetting; scope?: ScopeSettings };
const ok = (response: string): SignalExchange => ({ reply: { response, supported: true } });
const fail = (response = 'UNSUPPORTED'): SignalExchange => ({ reply: { response, supported: false, error: true } });
const on = (value: boolean) => value ? 'ON' : 'OFF';

export function simulationModel(d: Device) {
  const p = generatorProfileForDevice(d.model, d.vendor);
  return p && generatorCapabilities(p.model) ? p.model : virtualGeneratorModel;
}

export function simulationScope(d: Device): ScopeProfile {
  const profile = scopeProfileForDevice(d.model, d.vendor);
  // 通用示波器仅复用选项及命令语法。此对象不允许传给实机事务。
  return profile ?? { family: 'siglent', model: '@virtual-scope', channels: deviceChannelCount(d) as 2 | 4,
    waveform: true, impedance: 'switchable' };
}

export function scopeConfig(profile: ScopeProfile, s: ScopeSettings): ScopeConfig {
  return {
    mode: s.trigger === 'NORM' ? 'NORMAL' : s.trigger, timebase: +(s.scale / 1000).toPrecision(14),
    edge: s.triggerSource.replace('CH', 'C'), slope: scopeDialect(profile).slope ? s.slope ?? 'RISING' : '',
    channels: Array.from({ length: profile.channels }, (_, i) => {
      const input = s.inputs?.[i];
      return { on: s.channels[i] ?? false, volts: s.verticalScale[i] ?? .5,
        coupling: input?.coupling ?? 'DC', impedance: profile.impedance === 'unknown' ? '' :
          profile.impedance === 'fixed' ? 'ONEMEG' : input?.impedance ?? 'ONEMEG',
        bandwidth: input?.bandwidth ?? 'FULL', probe: input?.probe ?? 1, invert: on(!!input?.invert) };
    }),
  };
}

export function fromScopeConfig(s: ScopeSettings, c: ScopeConfig): ScopeSettings {
  return { ...s, scale: +(c.timebase! * 1000).toPrecision(14), triggerSource: c.edge.replace(/^C/, 'CH'),
    trigger: c.mode === 'NORMAL' ? 'NORM' : c.mode, slope: c.slope || undefined,
    channels: c.channels.map(item => !!item.on), verticalScale: c.channels.map(item => item.volts!),
    inputs: c.channels.map((item, i) => ({ ...s.inputs?.[i], invert: item.invert === 'ON',
      coupling: item.coupling, probe: item.probe!, impedance: item.impedance || undefined, bandwidth: item.bandwidth })) };
}

export function scopeProblem(device: Device, scope: ScopeSettings): string | undefined {
  if (device.kind !== 'scope' || !Number.isFinite(scope.scale) || scope.scale <= 0 ||
      scope.channels.length !== deviceChannelCount(device) || scope.verticalScale.length !== scope.channels.length ||
      !scope.verticalScale.every(v => v > 0 && Number.isFinite(v)) ||
      !deviceChannels(device).some(name => name === scope.triggerSource)) return 'SCOPE_SETTINGS';
  const p = scopeProfileForDevice(device.model, device.vendor);
  if (!p || device.iviLogicalName || selectAdapter(device)) return;
  const opt = scopeOptions(p);
  if (scope.scale / 1000 < opt.timeMin || scope.scale / 1000 > opt.timeMax ||
      !opt.modes.includes(scope.trigger === 'NORM' ? 'NORMAL' : scope.trigger)) return 'SCOPE_RANGE';
  for (const [i, value] of scope.verticalScale.entries()) {
    const input = scope.inputs?.[i];
    const probe = input?.probe ?? 1;
    if (!opt.probes.includes(probe) || value < opt.minVolts * probe || value > (input?.impedance === 'FIFTY' ? 1 : 10) * probe ||
        input?.impedance === 'FIFTY' && p.impedance !== 'switchable' ||
        input?.coupling && !opt.couplings.includes(input.coupling)) return 'SCOPE_INPUT';
  }
}

export function withGeneratorPatch(s: DeviceSetting, patch: GeneratorPatch): DeviceSetting {
  const { wave, frequency, amplitude, offset, phase, ...params } = patch;
  const simpleRamp = wave === 'RAMP' && patch.symmetry === 50;
  return { ...s, frequency: frequency === undefined ? s.frequency : frequency / 1000,
    amplitude: amplitude ?? s.amplitude, offset, phase: phase ?? 0,
    wave: wave === 'SQUARE' ? '方波' : wave === 'RAMP' ? '三角波' : '正弦波',
    generator: { ...s.generator, ...params,
      shape: wave === 'SINE' || wave === 'SQUARE' || simpleRamp ? undefined : wave } };
}

// 模拟映射所需的值来自应用快照。没有对应状态的自定义字段不填造假默认值。
function values(s: DeviceSetting, scope: ScopeSettings, ch: number, scopeMode: boolean): Values {
  if (scopeMode) {
    const input = scope.inputs?.[ch - 1];
    return { channelDisplay: on(scope.channels[ch - 1]), verticalScale: scope.verticalScale[ch - 1],
      channelUnit: 'VOLT', inputImpedance: input?.impedance === 'FIFTY' ? '50' : '1M', probeRatio: String(input?.probe ?? 1),
      coupling: input?.coupling ?? 'DC', offset: input?.offset ?? 0, bandwidthLimit: input?.bandwidth ?? 'OFF',
      invert: on(!!input?.invert), timebaseMode: 'MAIN', timebase: scope.scale / 1000, timeOffset: 0,
      triggerStatus: 'STOP', triggerSweep: scope.trigger === 'SINGLE' ? 'SING' : scope.trigger,
      acquisitionMode: scope.acquisition ?? 'NORM', sampleRate: 67900 / scope.scale };
  }
  const state = virtualGeneratorState(s);
  const shapes: Record<string, string> = { SINE: 'SIN', SQUARE: 'SQU', PULSE: 'PULS', NOISE: 'NOIS' };
  return { waveform: shapes[state.wave] ?? state.wave, frequency: s.frequency * 1000, amplitude: s.amplitude,
    amplitudeUnit: 'VPP', mode: 'CONT', phase: s.phase ?? 0, offset: s.offset ?? 0, output: on(s.output),
    duty: state.duty ?? 50, symmetry: state.symmetry ?? 50, load: state.load === 'HZ' ? 10000 : state.load ?? 10000 };
}

function invalidMapped(a: Adapter, data: Values, ch: number) {
  for (const f of a.fields) {
    if (blockedBy(f.readRequires, data)) continue;
    const v = data[f.key];
    if (v === undefined) continue;
    if (f.type === 'number' && (typeof v !== 'number' || !Number.isFinite(v) || v < (f.min ?? -Infinity) ||
      v > maximum(f, ch, data) || f.values && !f.values.includes(v))) return f.key;
    if (f.envelope) {
      const e = f.envelope, r = Number(data[e.load]);
      if (Math.abs(Number(data[e.offset])) + Number(data[e.amplitude]) / 2 > e.peak * r / (e.seriesOhms + r)) return f.key;
    }
  }
}

export function signalProblem(device: Device, setting: DeviceSetting): string | undefined {
  if (device.kind !== 'generator' || !deviceChannels(device).some(c => c === setting.channel)) return 'GENERATOR_CHANNEL';
  const adapter = selectAdapter(device);
  if (adapter) {
    const ch = Number(setting.channel.slice(2));
    const key = invalidMapped(adapter, values(setting, {} as ScopeSettings, ch, false), ch);
    if (key) return 'GENERATOR_RANGE ' + key;
    return;
  }
  const state = virtualGeneratorState(setting);
  const patch = generatorPatch(state);
  if (!patch) return 'GENERATOR_UNSUPPORTED';
  if (patch.wave === 'ARB' && !setting.generator?.arb?.samples.length) return 'GENERATOR_ARB_SAMPLES';
  if (patch.phase != null) patch.phase = setting.phase ?? 0;
  return validateGenerator(simulationModel(device), state, patch);
}

function matches(input: string, template?: string) {
  if (!template) return false;
  const full = template.replace(/^:/, '');
  return input === full.toUpperCase() || input === full.replace(/[a-z]/g, '');
}

function applyMapped(s: DeviceSetting, scope: ScopeSettings, ch: number, kind: string, key: string, v: string | number): SignalExchange {
  const num = Number(v);
  if (kind === 'scope') {
    const next = { ...scope };
    const inputs = scope.channels.map((_, i) => ({ ...scope.inputs?.[i] }));
    const input = inputs[ch - 1];
    switch (key) {
      case 'channelDisplay': next.channels = scope.channels.map((b, i) => i === ch - 1 ? v === 'ON' : b); break;
      case 'verticalScale': next.verticalScale = scope.verticalScale.map((n, i) => i === ch - 1 ? num : n); break;
      case 'timebase': next.scale = num * 1000; break;
      case 'coupling': input.coupling = String(v); break;
      case 'bandwidthLimit': input.bandwidth = String(v); break;
      case 'invert': input.invert = v === 'ON'; break;
      case 'offset': input.offset = num; break;
      case 'triggerSweep': next.trigger = v === 'SING' ? 'SINGLE' : String(v); break;
      case 'acquisitionMode': next.acquisition = String(v); break;
      default: return fail();
    }
    return { ...ok('OK'), scope: { ...next, inputs } };
  }
  const next = { ...s, generator: { ...s.generator } };
  switch (key) {
    case 'output': next.output = v === 'ON'; break;
    case 'waveform': {
      const shapes: Record<string, string> = { SIN: 'SINE', SQU: 'SQUARE', PULS: 'PULSE', NOIS: 'NOISE' };
      const wave = shapes[v] ?? String(v);
      if (!editableWave(wave)) return fail();
      return { ...ok('OK'), setting: withGeneratorPatch(next, { wave, offset: s.offset ?? 0, phase: s.phase }) };
    }
    case 'frequency': next.frequency = num / 1000; break;
    case 'amplitude': case 'phase': case 'offset': next[key] = num; break;
    case 'load': case 'duty': case 'symmetry': next.generator[key] = num; break;
    default: return fail();
  }
  return { ...ok('OK'), setting: next };
}

export function mappedSignalExchange(a: Adapter, header: string, arg: string, get: (ch: string) => DeviceSetting, scope: ScopeSettings) {
  for (let ch = 1; ch <= a.channels; ch++) for (const f of a.fields) {
    const template = (arg ? f.write : f.query)?.replaceAll('{ch}', String(ch));
    if (!template || !matches(header, template.split(' ')[0])) continue;
    const s = { ...get('CH' + ch), channel: 'CH' + ch };
    const data = values(s, scope, ch, a.kind === 'scope');
    if (data[f.key] === undefined || blockedBy(f.readRequires, data)) return fail('FIELD_UNAVAILABLE ' + f.key);
    if (!arg) return ok(String(data[f.key]));
    if (!f.write || blockedBy(f.requires, data) || !template.endsWith(' {value}')) return fail('FIELD_LOCKED ' + f.key);
    let value;
    try { value = parseResponse(f, arg); } catch { return fail('INVALID ' + f.key); }
    const issue = invalidMapped(a, { ...data, [f.key]: value }, ch);
    return issue && !(f.key === 'output' && value === 'OFF') ? fail('RANGE ' + issue)
      : applyMapped(s, scope, ch, a.kind, f.key, value);
  }
}

function scopeCommand(device: Device, scope: ScopeSettings, header: string, arg: string): SignalExchange | undefined {
  const profile = simulationScope(device);
  const d = scopeDialect(profile);
  const before = scopeConfig(profile, scope);
  const after = { ...before, channels: before.channels.map(item => ({ ...item })) };
  const query = header.endsWith('?');
  const cmd = query ? header.slice(0, -1) : header;
  if (query === !!arg) return;
  const key = (name?: string) => matches(cmd, name);
  const edit = (v: string | number | boolean | null, apply: () => void) => {
    if (query) return v == null || v === '' ? fail() : ok(typeof v === 'boolean' ? d.switchValue(v) : String(v));
    try {
      apply();
      scopeChanges(profile, before, after);
      return { ...ok('OK'), scope: fromScopeConfig(scope, after) };
    } catch { return fail('SCOPE_RANGE'); }
  };
  if (key(d.timebase) || key('TDIV')) return edit(before.timebase, () => { after.timebase = +arg; });
  if (key(d.mode)) return edit(before.mode, () => { after.mode = arg === 'NORM' ? 'NORMAL' : arg; });
  if (key(d.edge)) return edit(d.source(Number(before.edge.slice(1))), () => { after.edge = arg.replace(/^CH(?:AN(?:NEL)?)?/, 'C'); });
  if (key(d.slope)) return edit(d.slopeValues[['RISING', 'FALLING', 'ALTERNATE'].indexOf(before.slope)],
    () => { after.slope = ['RISING', 'FALLING', 'ALTERNATE'][d.slopeValues.indexOf(arg)] ?? arg; });
  if (key('WAV:SOUR') && query) {
    const index = scope.channels.indexOf(true);
    return ok(index === -1 ? 'OFF' : d.source(index + 1));
  }
  for (let i = 0; i < profile.channels; i++) {
    const item = after.channels[i], c = d.channel(i + 1);
    if (key(c.volts) || key('C' + (i + 1) + ':VDIV')) return edit(item.volts, () => { item.volts = +arg; });
    if (key(c.coupling)) return edit(item.coupling, () => { item.coupling = arg; });
    if (key(c.probe)) return edit(profile.family === 'tek' ? 1 / item.probe! : item.probe, () => {
      const ratio = Number(arg.replace(/^VALUE,|X$/g, ''));
      item.probe = profile.family === 'tek' ? 1 / ratio : ratio;
    });
    if (key(c.impedance)) return edit(item.impedance, () => { item.impedance = arg; });
    if (key(c.bandwidth) && profile.family !== 'siglentE') return edit(d.bandwidthValues[item.bandwidth === 'FULL' ? 0 : 1],
      () => { item.bandwidth = ['FULL', '20M'][d.bandwidthValues.indexOf(arg)] ?? arg; });
    const invert = key(c.invert);
    if (invert || key(c.on) || key('C' + (i + 1) + ':TRA')) {
      if (!query && !['ON', 'OFF', '1', '0'].includes(arg)) return fail();
      return edit(invert ? item.invert : item.on, () => {
        const b = arg === 'ON' || arg === '1';
        if (invert) item.invert = on(b); else item.on = b;
      });
    }
  }
}

function generatorCommand(device: Device, s: DeviceSetting, header: string, arg: string): SignalExchange | undefined {
  const state = virtualGeneratorState(s);
  const prefix = 'C' + s.channel.slice(2) + ':';
  if (header === 'OUTP?' && !arg) return ok(prefix + 'OUTP ' + on(s.output) + ',LOAD,' + state.load + ',PLRT,' + state.polarity);
  const fields = { WVTP: state.wave, FRQ: state.frequency, AMP: state.amplitude, OFST: state.wave === 'NOISE' ? undefined : state.offset,
    MEAN: state.wave === 'NOISE' ? state.offset : undefined, PHSE: state.phase, DUTY: state.duty, SYM: state.symmetry,
    WIDTH: state.width, RISE: state.rise, FALL: state.fall, STDEV: state.stdev, BANDWIDTH: state.bandwidth,
    BANDSTATE: state.bandEnabled === undefined ? undefined : on(state.bandEnabled) };
  if (header === 'BSWV?' && !arg) return ok(prefix + 'BSWV ' + Object.entries(fields).filter(([, v]) => v != null)
    .map(([k, v]) => k + ',' + v + (k === 'FRQ' ? 'HZ' : k === 'AMP' || k === 'OFST' ? 'V' : '')).join(','));
  if (header === 'ARWV?' && state.arb) return ok(prefix + 'ARWV NAME,' + state.arb.name);
  const next: DeviceSetting = { ...s, generator: { ...s.generator } };
  const parts = arg.split(',').map(s => s.trim());
  if (header === 'OUTP') {
    const op = parts.length === 1 ? 'STATE' : parts.shift();
    if (parts.length !== 1) return fail();
    const value = parts[0];
    if (op === 'STATE' && ['ON', 'OFF', '1', '0'].includes(value)) next.output = ['ON', '1'].includes(value);
    else if (op === 'LOAD' && !s.output && (value === 'HZ' || Number.isInteger(+value) && +value >= 50 && +value <= 100000 &&
      (+value === 50 || generatorCapabilities(simulationModel(device))?.customLoad))) next.generator!.load = value === 'HZ' ? 'HZ' : +value;
    else if (op === 'PLRT' && !s.output && (value === 'NOR' || value === 'INVT')) next.generator!.polarity = value;
    else return fail('GENERATOR_OUTPUT');
  } else if (header === 'BSWV') {
    if (parts.length % 2) return fail();
    const keys = { FRQ: 'frequency', AMP: 'amplitude', OFST: 'offset', MEAN: 'offset', PHSE: 'phase',
      DUTY: 'duty', SYM: 'symmetry', WIDTH: 'width', RISE: 'rise', FALL: 'fall', STDEV: 'stdev', BANDWIDTH: 'bandwidth' } as const;
    for (let i = 0; i < parts.length; i += 2) {
      const key = parts[i], val = parts[i + 1];
      if (key === 'WVTP') {
        const wave = val === 'TRIANGLE' ? 'RAMP' : val;
        if (!editableWave(wave)) return fail();
        Object.assign(next, withGeneratorPatch(next, { wave, phase: next.phase, offset: next.offset ?? 0, symmetry: 50 }));
      } else if (key === 'BANDSTATE' && ['OFF', 'ON'].includes(val)) next.generator!.bandEnabled = val === 'ON';
      else if (Object.hasOwn(keys, key)) {
        const name = keys[key as keyof typeof keys];
        const raw = val.replace(key === 'FRQ' || key === 'BANDWIDTH' ? /HZ$/ : ['AMP', 'OFST', 'MEAN'].includes(key) ? /V$/ : /%$/, '');
        if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?$/.test(raw) || !Number.isFinite(+raw)) return fail();
        if (name === 'frequency') next.frequency = +raw / 1000;
        else if (name === 'amplitude' || name === 'offset' || name === 'phase') next[name] = +raw;
        else next.generator![name] = +raw;
      } else return fail();
    }
    const actual = virtualGeneratorState(next);
    for (let i = 0; i < parts.length; i += 2) {
      const key = parts[i];
      if (key === 'BANDSTATE' && actual.wave !== 'NOISE' || key === 'MEAN' && actual.wave !== 'NOISE' ||
          key === 'OFST' && actual.wave === 'NOISE' || Object.hasOwn(keys, key) && actual[keys[key as keyof typeof keys]] === undefined)
        return fail('GENERATOR_WAVEFORM');
    }
  } else return;
  const issue = signalProblem(device, next);
  return issue && !(header === 'OUTP' && !next.output && s.output) ? fail(issue) : { ...ok('OK'), setting: next };
}

export function signalExchange(device: Device, command: string, get: (channel?: string) => DeviceSetting,
  scope: ScopeSettings, _at: number): SignalExchange | undefined {
  if (!['generator', 'scope'].includes(device.kind)) return;
  const [header, ...rest] = command.trim().replace(/^:/, '').toUpperCase().split(/\s+/);
  const arg = rest.join(' ');
  const adapter = selectAdapter(device);
  if (adapter) return mappedSignalExchange(adapter, header, arg, get, scope) ??
    (/^C\d+:(?:BSWV|OUTP)/.test(header) ? fail('UNSUPPORTED_DIALECT') : undefined);
  if (device.kind === 'scope') return scopeCommand(device, scope, header, arg);
  const m = /^C(\d+):([A-Z]+\??)$/.exec(header);
  if (!m) return;
  const channel = 'CH' + m[1];
  if (!deviceChannels(device).some(n => n === channel)) return fail('GENERATOR_CHANNEL');
  return generatorCommand(device, { ...get(channel), channel }, m[2], arg);
}
