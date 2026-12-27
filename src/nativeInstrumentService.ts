import type { InstrumentEndpoint } from './connection';
import { listArbWaves } from './generatorArb';
import { controlGenerator, type GeneratorWriter } from './generatorControl';
import { applyArb, type GeneratorLibrary } from './generatorLibrary';
import { queryGenerator, type GeneratorReader } from './generatorPanel';
import { generatorCapabilities, type identifyGenerator } from './generatorProfiles';
import type { ScopeSession } from './scopeAcquisition';
import { scopeDialect, type ScopeProfile } from './scopeProfiles';
import { readScopeConfig, scopeChanges, type ScopeConfig } from './scopeSettings';

type Upload = { channel: 1 | 2; name: string; data: string };
type Send = (command: string, query: boolean, upload?: Upload) => Promise<string>;
type GeneratorTransaction = <T>(run: (send: Send) => Promise<T>) => Promise<T>;

type GeneratorService = {
  readGenerator?: GeneratorReader;
  writeGenerator?: GeneratorWriter;
  generatorLibrary?: GeneratorLibrary;
};

// 只给已完成身份匹配的档案构造操作。事务由连接层注入，检查对象、连接代次及资源占用。
export function makeGeneratorService(profile: ReturnType<typeof identifyGenerator>, endpoint: InstrumentEndpoint,
  transact: GeneratorTransaction): GeneratorService {
  if (!profile) return {};
  const readGenerator: GeneratorReader = channel => transact(send => queryGenerator(channel, cmd => send(cmd, true)));
  const { model, mismatch } = profile;
  const spec = generatorCapabilities(model);
  if (mismatch || !spec) return { readGenerator };

  // 文本参数与 USB 二进制走不同传输入口。日志只记录波形名，不拼接采样数据。
  const canUpload = spec.arbUpload && (endpoint.mode === 'usb' ||
    endpoint.mode === 'visa' && /^USB\d*::/i.test(endpoint.resource));
  return {
    readGenerator,
    writeGenerator: (channel, expected, action, signal) => transact(send =>
      controlGenerator(model, channel, expected, action, send, signal)),
    generatorLibrary: {
      canUpload,
      list: source => transact(send => listArbWaves(source, cmd => send(cmd, true))),
      apply: (channel, expected, choice) => transact(send => applyArb(channel, expected, choice, send,
        canUpload ? async (ch, name, data) => {
          await send('C' + ch + ':WVDT WVNM,' + name + ',WAVEDATA,…', false, { channel: ch, name, data });
        } : undefined)),
    },
  };
}

// 统一功能键对应驱动的配置字段。全局参数不接受通道，逐通道参数必须明确指定。
const globals = { timebase: 'timebase', triggerSource: 'edge', triggerSlope: 'slope', triggerSweep: 'mode' } as const;
const perChannel = {
  verticalScale: 'volts', channelDisplay: 'on', inputImpedance: 'impedance', probeRatio: 'probe',
  coupling: 'coupling', bandwidthLimit: 'bandwidth', invert: 'invert',
} as const;
type Setting = keyof typeof globals | keyof typeof perChannel;

export function makeScopeSettingsService(profile: ScopeProfile, session: ScopeSession) {
  const read = () => session(send => readScopeConfig(profile, send));

  async function write(before: ScopeConfig, after: ScopeConfig) {
    const commands = scopeChanges(profile, before, after);
    if (commands.length > 1) throw new Error('Unexpected scope changes');
    // 一次只修改一项。联动变化以实际回读为准。此处不请求波形帧，也不使用恢复通道。
    return session(async send => {
      if (commands.length) await send(commands[0], false);
      return readScopeConfig(profile, send);
    });
  }

  function resolve(key: Setting, channel?: number) {
    if ((key === 'inputImpedance' && profile.impedance !== 'switchable') ||
        (key === 'triggerSlope' && !scopeDialect(profile).slope)) throw new Error('UNSUPPORTED ' + key);
    if (Object.hasOwn(globals, key) && channel === undefined) {
      const field = globals[key as keyof typeof globals];
      return {
        get: (config: ScopeConfig) => config[field],
        set: (config: ScopeConfig, value: number | string | boolean) => ({ ...config, [field]: value }),
      };
    }
    if (!Object.hasOwn(perChannel, key)) throw new Error('UNSUPPORTED ' + key);
    if (!channel || !Number.isInteger(channel) || channel < 1 || channel > profile.channels)
      throw new Error('UNSUPPORTED_CHANNEL');
    const field = perChannel[key as keyof typeof perChannel];
    return {
      get: (config: ScopeConfig) => config.channels[channel - 1][field],
      set: (config: ScopeConfig, value: number | string | boolean) => ({
        ...config, channels: config.channels.map((item, index) => index === channel - 1 ? { ...item, [field]: value } : item),
      }),
    };
  }

  return {
    read, write,
    async readFeature(key: Setting, channel?: number) {
      const feature = resolve(key, channel);
      const actual = feature.get(await read());
      if (actual === null || actual === '') throw new Error('UNSUPPORTED ' + key);
      return actual;
    },
    async writeFeature(key: Setting, value: number | string | boolean, before: ScopeConfig, channel?: number) {
      const feature = resolve(key, channel);
      const actual = await write(before, feature.set(before, value));
      if (feature.get(actual) !== value) throw new Error('SCOPE_VERIFY');
      return actual;
    },
  };
}
