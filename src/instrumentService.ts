import { AdapterError, readChannel, writeAndReadChannel, type Adapter, type ChannelSnapshot, type Send, type Values, type Value } from './adapterCore';

type Binding = { adapter: Adapter; match: 'exact' | 'series' };
export type SessionTransaction = (channel: number, task: (send: Send) => Promise<ChannelSnapshot>,
  publish: boolean) => Promise<ChannelSnapshot>;

// 排除测量值和状态字，它们在两次读取之间正常波动。确认框与写前检查共用同一组参数。
export function outputParameters(a: Adapter) {
  return a.fields.filter(f => f.key !== 'output' && !['power', 'voltage', 'current', 'regulation', 'reading'].includes(f.key));
}

// 仅接收已绑定的驱动，会话负责整次事务的排他访问和每条指令的连接检查。
export function makeInstrumentService(binding: Binding, run: SessionTransaction) {
  if (!binding?.adapter || !['exact', 'series'].includes(binding.match)) throw new AdapterError('unsupported', 'driver');
  const { adapter, match } = binding;
  const fields = new Set(adapter.fields.map(f => f.key));
  function validate(channel: number, requested: readonly string[]) {
    if (!Number.isInteger(channel) || channel < 1 || channel > adapter.channels || !requested.length)
      throw new AdapterError('unsupported', 'channel');
    for (const key of requested) if (!fields.has(key)) throw new AdapterError('unsupported', key);
  }
  // 先校验整批，避免错误键导致前面的 READ? 已经触发。局部结果不覆盖工作台完整读数。
  async function readFeatures(channel: number, requested: readonly string[]) {
    const batch = [...new Set(requested)];
    validate(channel, batch);
    return run(channel, send => readChannel(adapter, channel, send, batch), false);
  }
  const keys = adapter.fields.filter(f => f.key !== 'reading').map(f => f.key);
  return {
    readFeatures,
    async readFeature(channel: number, key: string): Promise<Value> {
      const result = await readFeatures(channel, [key]);
      if (result.errors[key]) throw result.errors[key];
      return result.data[key];
    },
    async read(ch: number, sample = false) {
      const batch = sample ? [...fields] : keys;
      if (!batch.length && ch === 1 && adapter.channels === 1) return { data: {}, errors: {} };
      validate(ch, batch);
      return run(ch, send => readChannel(adapter, ch, send, batch), true);
    },
    write: async (ch: number, key: string, value: Value, expected?: Values, signal?: AbortSignal) => {
      validate(ch, [key]);
      if (match !== 'exact') throw new AdapterError('readonly', key);
      return run(ch, async send => {
        if (key === 'output' && value === 'ON') {
          if (expected?.output !== 'OFF') throw new AdapterError('condition', key);
          const guard = ['output', ...outputParameters(adapter).map(f => f.key)];
          const now = await readChannel(adapter, ch, send, guard);
          for (const k of guard) {
            if (now.errors[k]?.code === 'condition' && expected[k] === undefined) continue;
            if (now.data[k] === undefined || now.data[k] !== expected[k]) throw new AdapterError('condition', k);
          }
        }
        // 写入一项可能改变其他参数。回读其余项，切档时不隐式触发 READ?。
        return writeAndReadChannel(adapter, key, ch, value, (command, query) => {
          if (!query && !(key === 'output' && value === 'OFF')) signal?.throwIfAborted();
          return send(command, query);
        }, keys);
      }, true);
    },
  };
}
