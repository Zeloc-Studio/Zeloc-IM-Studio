import type { AdapterSession } from './adapterSession';
import type { ChannelSnapshot } from './adapterCore';

// 先读当前通道。多通道示波器用首通道的全局设置填充其余通道，避免重复查询触发和时基。
export async function readAdapterSettings(session: AdapterSession, channel: number, all: boolean,
  valid: () => boolean, publish: (channel: number, result: ChannelSnapshot) => void) {
  const { adapter } = session;
  const order = [channel];
  if (all) for (let n = 1; n <= adapter.channels; n++) if (n !== channel) order.push(n);
  const scope = adapter.kind === 'scope';
  const local = adapter.fields.filter(f => !f.global && f.key !== 'reading').map(f => f.key);
  const shared: ChannelSnapshot = { data: {}, errors: {} };
  for (const n of order) {
    if (!valid()) return;
    const partial = scope && n !== channel;
    const result = partial ? local.length ? await session.readFeatures(n, local) : shared : await session.read(n);
    if (!valid()) return;
    if (scope && !partial) {
      for (const { key, global } of adapter.fields) {
        if (!global) continue;
        if (result.data[key] !== undefined) shared.data[key] = result.data[key];
        if (result.errors[key]) shared.errors[key] = result.errors[key];
      }
    }
    publish(n, partial ? { data: { ...shared.data, ...result.data }, errors: { ...shared.errors, ...result.errors } } : result);
  }
}
