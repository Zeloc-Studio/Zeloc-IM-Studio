import { maximum, type Values } from './adapterCore';
import { outputParameters, type AdapterSession } from './adapterSession';
import { sameState, validateGenerator } from './generatorControl';
import type { GeneratorChannel, GeneratorState } from './generatorPanel';
import { generatorCapabilities } from './generatorProfiles';
import { outputLimits, type Device } from './model';
import type { InstrumentConnectionView as Connection } from './useInstrumentSessions';
import type { PhysicalSupplyReading } from './widgetData';
import type { NodeData } from './workflow';

export type OutputNode = Extract<NodeData, { kind: 'generator' | 'output' | 'switchOutput' }>;
type Configure = Exclude<OutputNode, { kind: 'switchOutput' }>;
const unsupported = '此通道缺少可核验的输出驱动 / No verified output driver for this channel';
const range = '输出参数超出通道限制或分辨率 / Output exceeds channel limits or resolution';
const changed = '输出或设置与预期不符，请检查仪器 / Unexpected output or settings. Check the instrument';
class ActiveAtStart extends Error {
  constructor() { super('请先关闭工作流使用的输出通道 / Turn off the workflow output channel first'); }
}
const tracking = '请先关闭电源跟踪模式 / Disable supply tracking first';
const continuous = '请将信号源设为连续模式并使用 Vpp / Select continuous mode and Vpp';
const missing = '开启前需先在流程内配置此通道 / Configure this channel in the workflow before enabling';
const waveNames = { 正弦波: 'SINE', 方波: 'SQUARE', 三角波: 'RAMP' } as const;
const mappedWaves = { 正弦波: 'SIN', 方波: 'SQU', 三角波: 'RAMP' } as const;
const within = (value: number, min: number, max: number) => Number.isFinite(value) && value >= min && value <= max;
function requireValue(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}

// 线性序列可能产生 0.30000000000000004。只消除计算尾差，不把超出驱动分辨率的真实输入静默取整。
export function scanValue(value: number) {
  return Number(value.toPrecision(14));
}

function mappedTarget(data: Configure): Values {
  if (data.kind === 'output') return { currentLimit: data.limit, setVoltage: data.voltage };
  return {
    waveform: mappedWaves[data.wave], offset: 0, frequency: data.frequency, amplitude: data.amplitude, phase: 0,
    ...(data.wave === '方波' && { duty: 50 }), ...(data.wave === '三角波' && { symmetry: 50 }),
  };
}

// 静态预检只检查已绑定会话和参数，不查询、更不切换输出。实际负载等条件由写前核对处理。
export function checkOutput(device: Device, c: Connection, data: OutputNode) {
  requireValue(typeof data.enabled === 'boolean' && typeof data.channel === 'string' &&
    (data.kind === 'switchOutput' || data.configureOnly === undefined || typeof data.configureOnly === 'boolean'), unsupported);
  const ch = Number(data.channel.slice(2));
  requireValue(c.status === 'connected' && !c.simulation && !c.mappingMismatch && device.id === data.device &&
    (device.kind === 'supply' || device.kind === 'generator') && /^CH[1-9]\d*$/.test(data.channel) &&
    (data.kind === 'switchOutput' || device.kind === (data.kind === 'output' ? 'supply' : 'generator')), unsupported);
  const config = data.kind !== 'switchOutput' && (data.enabled || data.configureOnly) ? data : undefined;
  if (config?.kind === 'generator') {
    requireValue(Object.hasOwn(waveNames, config.wave) && within(config.frequency, 1, outputLimits.generator.frequency * 1000)
      && within(config.amplitude, 0.01, outputLimits.generator.amplitude), range);
  } else if (config) {
    requireValue(within(config.voltage, 0, outputLimits.supply.voltage) && within(config.limit, 0, outputLimits.supply.current), range);
  }
  if (c.mapping) {
    const { adapter, match, custom } = c.mapping;
    const field = (key: string) => adapter.fields.find(f => f.key === key);
    requireValue(!custom && match === 'exact' && adapter.kind === device.kind && ch <= adapter.channels &&
      field('output')?.write && !field('output')?.global, unsupported);
    if (device.kind === 'supply') requireValue(field('voltage')?.unit === 'V' &&
      field('setVoltage')?.unit === 'V' && field('currentLimit')?.unit === 'A', unsupported);
    if (config) {
      const values = mappedTarget(config);
      for (const [key, value] of Object.entries(values)) {
        const f = field(key);
        requireValue(f?.write && !f.global, unsupported);
        requireValue(typeof value === 'string' ? f.choices && Object.hasOwn(f.choices, value)
          : within(value, f.min ?? -Infinity, maximum(f, ch, values)), range);
      }
    }
  } else if (device.kind === 'supply') {
    const s = c.supplyControl;
    requireValue(s && c.readOnce && s.channels.includes(data.channel), unsupported);
    if (config?.kind === 'output') requireValue(s.valid({ channel: data.channel, field: 'setVoltage', value: scanValue(config.voltage) }) &&
      s.valid({ channel: data.channel, field: 'currentLimit', value: config.limit }), range);
  } else {
    const spec = c.generatorProfile && !c.generatorProfile.mismatch && generatorCapabilities(c.generatorProfile.model);
    requireValue(spec && c.readGenerator && c.writeGenerator && (ch === 1 || ch === 2), unsupported);
    if (config?.kind === 'generator') requireValue(config.frequency <= spec.maxFrequency[waveNames[config.wave]], range);
  }
}

type Driver = {
  prepare(): Promise<void>;
  configure(data: Configure, signal: AbortSignal): Promise<void>;
  toggle(on: boolean, signal?: AbortSignal): Promise<void>;
  verify(): Promise<void>;
  voltage?(): Promise<number>;
};

function nativeSupply(c: Connection, channel: string): Driver {
  const driver = c.supplyControl!;
  let expected: PhysicalSupplyReading;
  async function read() {
    const reading = await c.readOnce!();
    requireValue('channels' in reading, changed);
    const row = reading.channels[channel];
    requireValue(row && typeof row.output === 'boolean' && Number.isFinite(row.currentLimit) && Number.isFinite(row.setVoltage), changed);
    return { reading, row };
  }
  async function verify() {
    const { row } = await read();
    const before = expected.channels[channel]!;
    requireValue(row.output === before.output && row.currentLimit === before.currentLimit && row.setVoltage === before.setVoltage, changed);
    return row;
  }
  return {
    async prepare() {
      const { reading, row } = await read();
      if (row.output) throw new ActiveAtStart();
      requireValue(!await driver.readTracking(channel), tracking);
      expected = structuredClone(reading);
    },
    async configure(data, signal) {
      requireValue(data.kind === 'output', unsupported);
      const row = expected.channels[channel]!;
      // 限流先于电压。沿用面板写前核对和写后回读，避免沿用连接时缓存的数据。
      for (const [field, value] of [['currentLimit', data.limit], ['setVoltage', scanValue(data.voltage)]] as const) {
        if (row[field] === value) continue;
        signal.throwIfAborted();
        await driver.write({ channel, field, value }, expected, true, signal);
        row[field] = value;
      }
    },
    async toggle(value, signal) {
      if (value) {
        requireValue(!await driver.readTracking(channel), tracking);
        signal?.throwIfAborted();
      }
      await driver.write({ channel, field: 'output', value }, expected, true, signal);
      expected.channels[channel]!.output = value;
    },
    async verify() { await verify(); },
    async voltage() {
      const { voltage } = await verify();
      requireValue(voltage != null && Number.isFinite(voltage), changed);
      return voltage;
    },
  };
}

function nativeGenerator(c: Connection, channel: GeneratorChannel): Driver {
  let state: GeneratorState;
  return {
    async prepare() {
      state = await c.readGenerator!(channel);
      if (state.output === true) throw new ActiveAtStart();
      requireValue(state.output === false, changed);
      requireValue(state.load != null, changed);
    },
    async configure(data, signal) {
      requireValue(data.kind === 'generator', unsupported);
      const patch = { wave: waveNames[data.wave], frequency: data.frequency, amplitude: data.amplitude, offset: 0, phase: 0,
        ...(data.wave === '方波' && { duty: 50 }), ...(data.wave === '三角波' && { symmetry: 50 }) };
      // 切换波形可能短暂恢复该波形之前使用的幅值。带电扫描只允许原波形，换波形应先安排关断节点。
      requireValue(!state.output || state.wave === patch.wave,
        '请先关闭输出再切换信号源波形 / Disable output before changing waveform');
      requireValue(!validateGenerator(c.generatorProfile!.model, state, patch), range);
      signal.throwIfAborted();
      state = await c.writeGenerator!(channel, state, patch, signal);
    },
    async toggle(value, signal) {
      state = await c.writeGenerator!(channel, state, value, signal);
      requireValue(state.output === value, changed);
    },
    async verify() { requireValue(sameState(await c.readGenerator!(channel), state), changed); },
  };
}

function mappedDriver(session: AdapterSession, ch: number): Driver {
  const generator = session.adapter.kind === 'generator';
  const guard = ['output', ...outputParameters(session.adapter).map(f => f.key)];
  let state: Values;
  function accept(data: Values) {
    requireValue(data.output === 'ON' || data.output === 'OFF', changed);
    if (generator) requireValue(data.mode === 'CONT' && data.amplitudeUnit === 'VPP', continuous);
    else requireValue(Number.isFinite(data.currentLimit) && Number.isFinite(data.setVoltage), changed);
    state = data;
  }
  function verify(data: Values) {
    requireValue(guard.every(key => data[key] === state[key]), changed);
  }
  return {
    async prepare() {
      accept((await session.readFeatures(ch, guard)).data);
      if (state.output === 'ON') throw new ActiveAtStart();
    },
    async configure(data, signal) {
      const target = mappedTarget(data);
      for (const [key, value] of Object.entries(target)) {
        signal.throwIfAborted();
        if (state[key] !== value) {
          const next = await session.write(ch, key, value, undefined, signal);
          requireValue(next.data.output === 'OFF' && (!generator || next.data.load === state.load), changed);
          accept(next.data);
        }
      }
      // 部分仪器切换波形会重载预设值，必须在整批完成后再复核全部目标项。
      for (const [key, value] of Object.entries(target)) requireValue(typeof value === 'number'
        ? typeof state[key] === 'number' && Math.abs(value - Number(state[key])) <= Math.max(Math.abs(value) * 1e-8, 1e-14)
        : state[key] === value, changed);
    },
    async toggle(on, signal) {
      const result = await session.write(ch, 'output', on ? 'ON' : 'OFF', state, signal);
      requireValue(result.data.output === (on ? 'ON' : 'OFF'), changed);
      if (on) {
        state = { ...state, output: 'ON' };
        verify(result.data);
      }
      state = result.data;
    },
    async verify() { verify((await session.readFeatures(ch, guard)).data); },
    ...(!generator && { async voltage() {
      const { data } = await session.readFeatures(ch, [...guard, 'voltage']);
      verify(data);
      requireValue(typeof data.voltage === 'number' && Number.isFinite(data.voltage), changed);
      return data.voltage;
    } }),
  };
}

export type OutputState = {
  device: string; model: string; channel: string; attempted: boolean;
  state: 'on' | 'off' | 'unknown';
  confirmed?: 'on' | 'off'; confirmedAt?: number;
};

// 每次运行、每个通道独立持有。即使开启指令的应答丢失，仍保留关断责任，关闭失败必须上报。
export function createWorkflowOutput(device: Device, connection: Connection, channel: string) {
  checkOutput(device, connection, { kind: 'switchOutput', device: device.id, channel, enabled: false });
  const ch = Number(channel.slice(2));
  const driver = connection.mapping ? mappedDriver(connection.mapping, ch) : device.kind === 'supply'
    ? nativeSupply(connection, channel) : nativeGenerator(connection, ch as GeneratorChannel);
  let prepared = false, configured = false, attempted = false, enabled = false;

  // 状态仅取自驱动成功回读。开启或关断过程中断时保留上次确认时间，不推断输出已经关闭。
  const status: OutputState = { device: device.id, model: device.model, channel, attempted: false, state: 'unknown' };
  function confirmed(on: boolean) {
    status.state = status.confirmed = on ? 'on' : 'off';
    status.confirmedAt = Date.now();
  }
  async function verify() {
    status.state = 'unknown';
    await driver.verify();
    confirmed(enabled);
  }
  async function off() {
    if (!attempted) return;
    status.state = 'unknown';
    await driver.toggle(false);
    confirmed(false);
    attempted = enabled = false;
  }
  async function apply(data: OutputNode, signal: AbortSignal) {
    requireValue(prepared && data.channel === channel, unsupported);
    checkOutput(device, connection, data);
    signal.throwIfAborted();
    if (!data.enabled && (data.kind === 'switchOutput' || !data.configureOnly)) return off();
    const restore = enabled;
    if (data.kind !== 'switchOutput') {
      configured = false;
      // 部分内置映射只允许关断状态下配置。只有本轮已开启且没有被手动关断的通道允许恢复。
      if (connection.mapping) {
        await verify();
        signal.throwIfAborted();
        if (enabled) await off();
      }
      signal.throwIfAborted();
      status.state = 'unknown';
      await driver.configure(data, signal);
      // 仅配置也可能遇到面板改动。再次检查当前状态，尤其是无需写入的相同设定值。
      if (data.configureOnly && !restore) await verify();
      configured = true;
      if (data.configureOnly && !restore) return;
    }
    requireValue(configured, missing);
    signal.throwIfAborted();
    if (enabled) return verify();
    status.state = 'unknown';
    status.attempted = attempted = true;
    await driver.toggle(true, signal);
    enabled = true;
    confirmed(true);
  }
  return {
    async prepare() {
      requireValue(!prepared, changed);
      status.state = 'unknown';
      try { await driver.prepare(); }
      catch (error) {
        // 驱动在初始回读已开启时拒绝接管，不能把该通道计作本工作流的输出。
        if (error instanceof ActiveAtStart) confirmed(true);
        throw error;
      }
      confirmed(false);
      prepared = true;
    },
    apply,
    snapshot: (): OutputState => ({ ...status }),
    invalidate() { status.state = 'unknown'; },
    async close() {
      prepared = configured = false;
      await off();
    },
    voltage: driver.voltage && (async () => {
      requireValue(prepared && enabled, changed);
      status.state = 'unknown';
      const value = await driver.voltage!();
      confirmed(true);
      return value;
    }),
  };
}
