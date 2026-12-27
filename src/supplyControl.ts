import type { PhysicalSupplyReading } from './widgetData';

type Send = (command: string, query: boolean) => Promise<string>;
type Transaction = <T>(task: (send: Send) => Promise<T>) => Promise<T>;
type ChannelChange = { channel: string } & (
  { field: 'setVoltage' | 'currentLimit'; value: number } | { field: 'output'; value: boolean }
);
export type SupplyChange = ChannelChange | { field: 'masterOutput'; value: boolean };
export type SupplyControl = ReturnType<typeof makeSupplyControl>;

// 2231A-30-3 专用，额定上限来自原厂参考手册 077100401。UI 不按型号推断输出能力。
const limits = { CH1: 30, CH2: 30, CH3: 5 };
const channels = Object.keys(limits);
const voltageLimit = (name: string) => Object.hasOwn(limits, name) ? limits[name as keyof typeof limits] : 0;
const inRange = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;
function number(raw: string) {
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw.trim()) ? Number(raw) : NaN;
}
function flag(raw: string) {
  if (/^(?:ON|1)$/i.test(raw.trim())) return true;
  if (/^(?:OFF|0)$/i.test(raw.trim())) return false;
  throw new Error('SUPPLY_UNVERIFIED');
}
function channelName(raw: string) {
  const match = /^(?:CH(?:ANNEL)?\s*)?([123])$/i.exec(raw.trim().replace(/^"(.+)"$/, '$1'));
  if (!match) throw new Error('SUPPLY_CHANNEL');
  return 'CH' + match[1];
}
const difference = (a: number, b: number) => Math.abs(a - b) > 1e-8;

export function makeSupplyControl(transact: Transaction, restore?: (command: string) => Promise<void>, refresh?: () => void) {
  function valid(change: SupplyChange) {
    if (change.field === 'masterOutput') return typeof change.value === 'boolean';
    const max = voltageLimit(change.channel);
    if (!max) return false;
    if (change.field === 'output') return typeof change.value === 'boolean';
    return (change.field === 'setVoltage' || change.field === 'currentLimit') &&
      inRange(change.value, change.field === 'setVoltage' ? max : 3) && Number(change.value.toFixed(3)) === change.value;
  }
  // 只有已回读为关闭的目标通道允许自动提交数字，真正写入前仍要再次查询实机。
  function needsConfirmation(change: SupplyChange, expected: PhysicalSupplyReading) {
    if (change.field === 'masterOutput' || change.field === 'output') return change.value;
    return expected.channels[change.channel]?.output !== false;
  }

  async function write(change: SupplyChange, expected: PhysicalSupplyReading, confirmed = false, signal?: AbortSignal) {
    if (!valid(change)) throw new Error('SUPPLY_RANGE');
    const master = change.field === 'masterOutput';
    const output = master || change.field === 'output';
    const off = output && change.value === false;
    if (!confirmed && needsConfirmation(change, expected)) throw new Error('SUPPLY_CONFIRM');
    await transact(async send => {
      const query = (cmd: string) => send(cmd, true);
      const select = (name: string) => 'INST:NSEL ' + name.slice(2);
      const selected = async () => channelName(await query('INST:NSEL?'));
      // 全部关闭不依赖当前通道或读数，避免坏数据妨碍关闭。开启始终核实所有受影响的通道。
      const original = master && off ? undefined : await selected();
      let active = original;
      let failed = false;
      let sent = false;
      let sessionLost = false;
      async function choose(channel: string) {
        if (active !== channel) {
          active = channel;
          await send(select(channel), false);
        }
        if (await selected() !== channel) throw new Error('SUPPLY_CHANNEL');
      }
      try {
        if (!off) {
          for (const name of master ? channels : [change.channel]) {
            await choose(name);
            const before = expected.channels[name];
            if (!before || !inRange(before.setVoltage, voltageLimit(name)) || !inRange(before.currentLimit, 3) ||
                typeof before.output !== 'boolean') throw new Error('SUPPLY_UNVERIFIED');
            const voltage = number(await query('VOLT?'));
            const limit = number(await query('CURR?'));
            const enabled = flag(await query('CHAN:OUTP?'));
            if (!inRange(voltage, voltageLimit(name)) || !inRange(limit, 3)) throw new Error('SUPPLY_UNVERIFIED');
            if (difference(voltage, before.setVoltage) || difference(limit, before.currentLimit) ||
                enabled !== before.output || (change.field === 'output' && enabled)) throw new Error('SUPPLY_CHANGED');
          }
          if (change.field === 'setVoltage' && change.channel !== 'CH3' && flag(await query('OUTP:TRAC?')))
            throw new Error('SUPPLY_TRACKING');
        }
        if (!master) await choose(change.channel);
        const cmd = master ? 'OUTP:STAT' : change.field === 'output' ? 'CHAN:OUTP'
          : change.field === 'setVoltage' ? 'VOLT' : 'CURR';
        const value = typeof change.value === 'boolean' ? Number(change.value) : change.value.toFixed(3);
        if (!off) signal?.throwIfAborted();
        sent = true;
        await send(cmd + ' ' + value, false);
        const raw = await query(cmd + '?');
        if (typeof change.value === 'boolean' ? flag(raw) !== change.value
          : !Number.isFinite(number(raw)) || difference(number(raw), change.value)) throw new Error('SUPPLY_VERIFY');
        if (master && !off) {
          for (const name of channels) {
            await choose(name);
            if (!flag(await query('CHAN:OUTP?'))) throw new Error('SUPPLY_VERIFY');
          }
        }
        if (!master && await selected() !== change.channel) throw new Error('SUPPLY_VERIFY');
      } catch (error) {
        failed = true;
        // 会话丢失时将原始错误交给连接层，不对已中断的查询继续发送恢复指令。
        sessionLost = String(error).includes('SESSION_LOST:');
        if (sessionLost) throw error;
        if (sent) throw new Error('SUPPLY_VERIFY', { cause: error });
        throw error;
      } finally {
        try {
          if (!sessionLost && original && active !== original) {
            if (restore) await restore(select(original));
            else await send(select(original), false);
          }
        } catch (error) {
          if (!failed) throw error;
        } finally { refresh?.(); }
      }
    });
  }
  // 扫描开始之前先检查联动，避免同一条电压指令影响未经授权的另一路。
  function readTracking(channel: string) {
    if (!channels.includes(channel)) throw new Error('SUPPLY_CHANNEL');
    return channel === 'CH3' ? Promise.resolve(false) : transact(async send => flag(await send('OUTP:TRAC?', true)));
  }
  return { write, valid, needsConfirmation, voltageLimit, currentLimit: 3, channels, readTracking };
}
