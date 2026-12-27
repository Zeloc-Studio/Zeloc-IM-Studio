import { makeAdapterSession, type AdapterSession } from './adapterSession';
import { selectAdapter } from './adapterRegistry';
import { deviceChannels } from './deviceChannels';
import { generatorCapabilities, virtualGeneratorModel } from './generatorProfiles';
import { GeneratorControlError, sameState, validateGenerator } from './generatorControl';
import { designWave } from './generatorLibrary';
import { validArbName } from './generatorArb';
import { mappedSignalExchange, signalExchange, signalProblem, simulationModel, withGeneratorPatch } from './virtualSignal';
import { virtualGeneratorState } from './virtualWave';
import type { Device } from './model';
import type { DeviceSetting, ScopeSettings } from './instrumentSettings';
import type { InstrumentConnectionView } from './useInstrumentSessions';

export type VirtualSignal = {
  device: Device; get: (channel: string) => DeviceSetting; change: (value: DeviceSetting) => void;
  scope: ScopeSettings; changeScope: (value: ScopeSettings) => void;
};

// 映射仍走真实控制所用的字段依赖、写前检查和回读校验。仅替换最底层的文本收发。
export function virtualSignalMapping({ device, get, change, scope, changeScope }: VirtualSignal): AdapterSession | undefined {
  const adapter = selectAdapter(device);
  if (!adapter) return;
  const session = makeAdapterSession(adapter, 'exact', !!device.adapter, async (_, task) => {
    let pending: DeviceSetting | undefined, capture = scope;
    const result = await task(async command => {
      const [key, ...args] = command.trim().replace(/^:/, '').toUpperCase().split(/\s+/);
      const exchange = mappedSignalExchange(adapter, key, args.join(' '),
        ch => pending?.channel === ch ? pending : get(ch), capture);
      if (!exchange?.reply.supported) throw Error(exchange?.reply.response ?? 'UNSUPPORTED');
      if (exchange.scope) capture = exchange.scope;
      if (exchange.setting) pending = exchange.setting;
      return exchange.reply.response;
    });
    if (pending) change(pending);
    if (capture !== scope) changeScope(capture);
    return result;
  });
  return { ...session, virtual: true, virtualRevision: JSON.stringify(device.kind === 'scope' ? scope : deviceChannels(device).map(get)) };
}

const designs = ['harmonics', 'chirp', 'burst', 'stairs'] as const;
export function virtualGeneratorConnection(input: VirtualSignal): InstrumentConnectionView {
  const { device, get, change, scope } = input;
  const mapping = virtualSignalMapping(input);
  const base: InstrumentConnectionView = {
    simulation: true, status: 'connected', resource: '', label: '模拟环境', transport: 'visa',
    iviDriver: false, autoConnect: false, showMeterPanel: false, showSupplyPanel: false,
    connect: () => {}, disconnect: () => {}, setAutoConnect: () => {},
  };
  if (mapping) return { ...base, mapping };
  const model = simulationModel(device);
  const canUpload = model === virtualGeneratorModel || !!generatorCapabilities(model)?.arbUpload && device.transport === 'USB';
  const setting = (channel: number) => get('CH' + channel);
  const list = () => deviceChannels(device).flatMap(ch => get(ch).generator?.arb ?? []);
  return {
    ...base, generatorProfile: { model, mismatch: false },
    readGenerator: async channel => virtualGeneratorState(setting(channel)),
    writeGenerator: async (channel, expected, action, signal) => {
      signal?.throwIfAborted();
      const s = setting(channel);
      const state = virtualGeneratorState(s);
      if (action !== false && !sameState(state, expected)) throw new GeneratorControlError('GENERATOR_STALE', state);
      let next = s;
      if (typeof action === 'boolean') next = { ...s, output: action };
      else if ('kind' in action) {
        const arg = action.load != null ? 'LOAD,' + action.load : 'PLRT,' + action.polarity;
        const result = signalExchange(device, 'C' + channel + ':OUTP ' + arg, () => s, scope, Date.now());
        if (!result?.setting) throw new GeneratorControlError('GENERATOR_LOAD', state);
        next = result.setting;
      } else {
        const issue = validateGenerator(model, state, action);
        if (issue) throw new GeneratorControlError(issue, state);
        next = withGeneratorPatch(s, action);
      }
      const issue = signalProblem(device, next);
      if (action !== false && issue) throw new GeneratorControlError(issue, state);
      change(next);
      return virtualGeneratorState(next);
    },
    generatorLibrary: {
      canUpload,
      list: async source => source === 'builtin' ? designs.map((name, index) => ({ name, index })) :
        list().filter(w => !designs.some(name => name === w.name)).map(({ name }) => ({ name })),
      apply: async (channel, expected, choice) => {
        const s = setting(channel);
        if (!sameState(virtualGeneratorState(s), expected)) throw Error('GENERATOR_STALE');
        if (s.output) throw Error('GENERATOR_OUTPUT_ACTIVE');
        const custom = 'samples' in choice;
        if (custom && !canUpload) throw Error('GENERATOR_UNSUPPORTED');
        const name = custom ? choice.name : choice.wave.name;
        const design = designs.find(n => n === name);
        if (!validArbName(name)) throw Error('GENERATOR_ARB_NAME');
        if (custom && (design || list().some(w => w.name === name))) throw Error('GENERATOR_ARB_EXISTS');
        const samples = custom ? choice.samples : design ? designWave(design, 512, 3, design === 'harmonics' ? .25 : 0)
          : list().find(w => w.name === name)?.samples;
        if (!samples || samples.length < 24 || samples.length > 16384 || !samples.every(n => Math.abs(n) <= 1))
          throw Error('GENERATOR_ARB_SAMPLES');
        const next: DeviceSetting = { ...s, generator: { ...s.generator, shape: 'ARB', arb: { name, samples } } };
        if (signalProblem(device, next)) throw Error('GENERATOR_UNSUPPORTED');
        change(next);
      },
    },
  };
}
