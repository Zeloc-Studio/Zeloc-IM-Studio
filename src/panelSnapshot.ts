import type { Device } from './model';
import type { DeviceSetting, ScopeSettings } from './instrumentSettings';
import type { InstrumentConnectionView, IviSnapshot } from './useInstrumentSessions';
import type { GeneratorState } from './generatorPanel';
import type { ScopeConfig } from './scopeSettings';
import type { MeterControlChange, MeterControlState } from './physicalMeterControls';
import type { PhysicalSupplyReading } from './widgetData';
import type { Values } from './adapterCore';
import { deviceChannels } from './deviceChannels';
import { generatorPatch } from './generatorControl';
import { makeScopeSettingsService } from './nativeInstrumentService';
import { virtualSettingProblem } from './virtualInstrument';
import { scopeProblem } from './virtualSignal';
import { panelBinding } from './panelRecording';
import { channelConfigSchema, scopeConfigSchema } from './configTransfer';

type State =
  | { kind: 'virtual'; channels: DeviceSetting[] }
  | { kind: 'trace'; scope: ScopeSettings }
  | { kind: 'meter'; settings: MeterControlState }
  | { kind: 'supply'; reading: PhysicalSupplyReading }
  | { kind: 'generator'; channels: GeneratorState[] }
  | { kind: 'scope'; settings: ScopeConfig }
  | { kind: 'mapped'; channels: Values[] }
  | { kind: 'ivi'; reading: IviSnapshot };
export type Snapshot = { binding: string; name: string; time: number; state: State };
export type Target = {
  d: Device; sim: boolean; view?: InstrumentConnectionView; scope: ScopeSettings;
  get: (channel: string) => DeviceSetting;
  put: (value: DeviceSetting) => void; putScope: (value: ScopeSettings) => void;
};
export function snapshotKey({ d, sim, view }: Target) {
  return JSON.stringify([panelBinding(d), sim, sim ? null : [view?.resource, view?.identity, view?.physicalChannels]]);
}

function ensure(ok: unknown): asserts ok {
  if (!ok) throw Error('SNAPSHOT_CHANGED');
}

export async function capture(target: Target, guard: () => boolean): Promise<State> {
  const { d, sim, view } = target;
  ensure(guard());
  if (sim) return d.kind === 'scope' ? { kind: 'trace', scope: structuredClone(target.scope) }
    : { kind: 'virtual', channels: structuredClone(deviceChannels(d).map(target.get)) };
  ensure(view?.status === 'connected' && !view.workflowBusy);
  if (view.readIvi) return { kind: 'ivi', reading: await view.readIvi() };
  if (view.mapping) {
    const channels = [];
    for (let i = 1; i <= view.mapping.adapter.channels; i++) {
      ensure(guard());
      const { data } = await view.mapping.read(i);
      ensure(Object.keys(data).length);
      channels.push(data);
    }
    return { kind: 'mapped', channels };
  }
  if (d.kind === 'dmm' && view.meterSettings) {
    const settings = await view.meterSettings.read();
    ensure(settings.mode);
    return { kind: 'meter', settings };
  }
  if (d.kind === 'supply' && view.readOnce) {
    const reading = await view.readOnce();
    ensure('channels' in reading && Object.keys(reading.channels).length);
    return { kind: 'supply', reading };
  }
  if (d.kind === 'generator' && view.readGenerator) {
    const channels = [];
    for (const ch of [1, 2] as const) {
      if (ch > (view.physicalChannels ?? deviceChannels(d).length)) break;
      ensure(guard());
      channels.push(await view.readGenerator(ch));
    }
    return { kind: 'generator', channels };
  }
  if (d.kind === 'scope' && view.scopeProfile && view.scopeSession)
    return { kind: 'scope', settings: await makeScopeSettingsService(view.scopeProfile, view.scopeSession).read() };
  throw Error('UNSUPPORTED');
}

// 只比较设置，排除实时电压、电流及波形数据。确认后复读时仍允许采样值正常波动。
export function comparable(state: State): unknown {
  if (state.kind === 'supply') return Object.entries(state.reading.channels).map(([ch, v]) =>
    [ch, v?.setVoltage, v?.currentLimit, v?.output]);
  return state;
}

export type Difference = { key: string; before: unknown; after: unknown; apply?: () => Promise<void> };
function normalized(value: unknown): string {
  return JSON.stringify(value, (_k, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(k => [k, item[k]])) : item);
}
const same = (a: unknown, b: unknown) => normalized(a) === normalized(b);
export function differences(target: Target, snapshot: Snapshot, current: State): Difference[] {
  const { d, view } = target;
  const saved = snapshot.state;
  ensure(snapshot.binding === snapshotKey(target) && saved.kind === current.kind);
  const changes: Difference[] = [];
  function add(key: string, before: unknown, after: unknown, apply?: Difference['apply']) {
    if (after != null && !same(before, after)) changes.push({ key, before, after, apply });
  }
  if (saved.kind === 'trace' && current.kind === 'trace') {
    const s = scopeConfigSchema.parse(saved.scope);
    ensure(!scopeProblem(d, s));
    add('Scope', current.scope, saved.scope, async () => target.putScope(s));
  } else if (saved.kind === 'virtual' && current.kind === 'virtual') {
    ensure(saved.channels.length === current.channels.length);
    saved.channels.forEach((item, i) => {
      const s = channelConfigSchema.parse(item) as DeviceSetting;
      ensure(current.channels[i].channel === s.channel && !virtualSettingProblem(d, s));
      add(s.channel, current.channels[i], item, async () => target.put(s));
    });
  } else if (saved.kind === 'meter' && current.kind === 'meter') {
    const meter = view?.meterSettings;
    const before = current.settings;
    const next = saved.settings;
    add('mode', before.mode, next.mode);
    add('inputImpedance', before.inputImpedance, next.inputImpedance);
    for (const field of ['range', 'nplc', 'autoZero'] as const) {
      const value = next[field];
      const can = meter && !!view?.identity && !view.meterIdentityMismatch && before.mode && before.mode === next.mode && before[field] != null;
      add(field, before[field], value, can ? async () => {
        const actual = await meter.write({ field, value } as MeterControlChange, before.mode);
        ensure(actual.mode === before.mode && actual[field] === value);
      } : undefined);
    }
  } else if (saved.kind === 'supply' && current.kind === 'supply') {
    const control = view?.identity ? view.supplyControl : undefined;
    const expected = structuredClone(current.reading);
    for (const [channel, s] of Object.entries(saved.reading.channels)) {
      const before = expected.channels[channel];
      if (!s || !before) continue;
      add(channel + ' output', before.output, s.output);
      for (const field of ['currentLimit', 'setVoltage'] as const) {
        const value = s[field];
        if (value == null) continue;
        const change = { channel, field, value };
        add(channel + ' ' + field, before[field], value, before.output === false && control?.valid(change) ? async () => {
          await control.write(change, expected);
          before[field] = value;
        } : undefined);
      }
    }
  } else if (saved.kind === 'generator' && current.kind === 'generator') {
    saved.channels.forEach((s, i) => {
      const b = current.channels[i];
      const patch = generatorPatch(s);
      const channel = i === 0 ? 1 : 2;
      const prefix = 'CH' + channel + ' ';
      add(prefix + 'output', b.output, s.output);
      add(prefix + 'load', b.load, s.load);
      add(prefix + 'polarity', b.polarity, s.polarity);
      const write = view?.identity ? view.writeGenerator : undefined;
      const can = write && patch && b.output === false && b.load === s.load && b.polarity === s.polarity &&
        b.wave === s.wave && s.wave !== 'ARB';
      add(prefix + 'wave', generatorPatch(b) ?? b.wave, patch ?? s.wave, can ? async () => {
        const actual = await write(channel, b, patch);
        ensure(actual.output === false);
      } : undefined);
    });
  } else if (saved.kind === 'scope' && current.kind === 'scope') {
    let config = current.settings;
    const s = saved.settings;
    const service = view?.identity && view.scopeProfile && view.scopeSession && makeScopeSettingsService(view.scopeProfile, view.scopeSession);
    for (const key of ['timebase', 'mode', 'edge', 'slope'] as const) {
      add(key, config[key], s[key], service && config[key] && s[key] ? async () => {
        config = await service.write(config, { ...config, [key]: s[key] });
        ensure(config[key] === s[key]);
      } : undefined);
    }
    s.channels.forEach((ch, i) => {
      const b = config.channels[i];
      for (const key of ['on', 'volts', 'impedance', 'coupling', 'bandwidth', 'invert', 'probe'] as const) {
        const can = service && (key === 'volts' || key === 'on') && b[key] != null &&
          b.probe === ch.probe && b.impedance === ch.impedance;
        add('CH' + (i + 1) + ' ' + key, b[key], ch[key], can ? async () => {
          config = await service.write(config, { ...config, channels: config.channels.map((old, j) =>
            i === j ? { ...old, [key]: ch[key] } : old) });
          ensure(config.channels[i][key] === ch[key]);
        } : undefined);
      }
    });
  } else add(saved.kind, current, saved);
  return changes;
}

// 从本次回读重新生成动作，绝不执行存档中的任意命令。中断后不自动重试或反向回放。
export async function restoreSnapshot(target: Target, snapshot: Snapshot, preview: State, keys: string[],
  guard: () => boolean, completed: (key: string) => void) {
  ensure(keys.length && new Set(keys).size === keys.length && snapshot.binding === snapshotKey(target));
  const fresh = await capture(target, guard);
  ensure(guard() && same(comparable(fresh), comparable(preview)));
  const plan = differences(target, snapshot, fresh).filter(row => keys.includes(row.key));
  ensure(plan.length === keys.length && plan.every(row => row.apply));
  for (const row of plan) {
    ensure(guard());
    await row.apply!();
    completed(row.key);
  }
  ensure(guard());
}
