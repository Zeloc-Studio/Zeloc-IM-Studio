import { sameDriverDefinition, driverQuery } from './driverPackages';
import { matchAdapter, fieldUnit } from './adapterCore';
import type { Device } from './model';
import { meterSettingsFor } from './physicalMeterControls';
import { readScopeGroup, scopeCapture } from './scopeAcquisition';
import { scopeDialect } from './scopeProfiles';
import { timebases } from './scopeSettings';
import type { InstrumentConnectionView as View } from './useInstrumentSessions';
import { actionFeature, actionNumber, actionSamples, validAction, type WorkflowAction } from './workflowActions';
import { checkInput, createWorkflowInput, verifyScopeChannels, type InputNode } from './workflowInputs';

const unavailable = '当前仪器、通道或驱动不支持所选动作 / Action unavailable on this device or channel';
const mismatch = '设置与回读不符，请核对仪器 / Readback mismatch';
const meterMode = '请先将万用表切换到直流电压档 / Select DC voltage before running';
const meterNode = (d: WorkflowAction): InputNode => ({
  kind: 'measure', device: d.device, channel: d.channel, mode: '直流电压', source: '', seconds: 1, interval: 500, single: true,
});

function requireState(value: unknown, message = unavailable): asserts value {
  if (!value) throw new Error(message);
}

// 静态预检的输入只能是白名单动作。既不接受命令文本，也不从仪器名称猜测命令。
export function checkAction(d: WorkflowAction, device: Device, c: View) {
  const feature = actionFeature(d, device);
  requireState(feature && validAction(d, [device]) && c.status === 'connected' && !c.simulation &&
    c.connectionId !== undefined && !c.mappingMismatch && !c.meterIdentityMismatch && !c.generatorProfile?.mismatch &&
    !device.meterControls && (!c.iviDriver || (d.operation !== 'trigger' && d.feature === 'reading')));
  const channel = Number(d.channel.slice(2));
  if (feature.field) {
    requireState(c.mapping && device.adapter && c.mapping.match === 'exact' && c.mapping.custom && !c.iviDriver
      && matchAdapter(device.adapter, device, c.identity ?? '') === 'exact'
      && sameDriverDefinition(c.mapping.adapter, device.adapter));
    driverQuery(device.adapter, feature.field, channel);
    return;
  }
  requireState(!device.adapter);
  const set = d.operation === 'set';
  if (d.feature === 'reading') {
    checkInput(device, c, meterNode(d));
    if (d.operation === 'trigger' && c.mapping) {
      const command = c.mapping.adapter.fields.find(f => f.key === 'reading')?.query;
      requireState(command && /^:?READ\?$/i.test(command));
    }
    return;
  }
  if (c.mapping) {
    const { adapter, match, custom } = c.mapping;
    const f = adapter.fields.find(f => f.key === d.feature);
    requireState(match === 'exact' && !custom && adapter.kind === device.kind && channel <= adapter.channels &&
      f?.type === 'number' && (f.unit?.toUpperCase() === feature.unit.toUpperCase() || f.unitFrom));
    if (set) requireState(f.write && d.value >= (f.min ?? -Infinity) && d.value <= (f.max ?? Infinity)
      && (!f.values || f.values.includes(d.value)));
    return;
  }
  switch (device.kind) {
    case 'dmm': {
      requireState(c.meterSettings);
      const nplc = meterSettingsFor(c.meterSettings.profile, '直流电压')?.nplc;
      requireState(nplc && (!set || nplc.values.includes(d.value)));
      return;
    }
    case 'supply': requireState(c.readOnce && c.supplyControl?.channels.includes(d.channel)); return;
    case 'generator': requireState(c.generatorProfile && c.readGenerator && channel <= 2); return;
    case 'scope':
      requireState(c.scopeProfile && c.scopeSession && channel <= c.scopeProfile.channels);
      if (d.feature === 'timebase') requireState(!set || timebases(c.scopeProfile).includes(d.value));
      else requireState(c.scopeProfile.waveform && c.transport !== 'serial');
      return;
    default: throw new Error(unavailable);
  }
}

export function createActionService(d: WorkflowAction, device: Device, c: View) {
  checkAction(d, device, c);
  const feature = actionFeature(d, device)!;
  const channel = Number(d.channel.slice(2));
  const set = d.operation === 'set';
  const meter = d.feature === 'reading' ? createWorkflowInput(device, c, meterNode(d)) : undefined;
  let ready = false;
  let restoreIssue: unknown;

  function verified(value: unknown) {
    const result = actionNumber(value, feature.unit);
    if (set) requireState(Math.abs(result.value - d.value) <= Math.max(Math.abs(d.value) * 1e-8, 1e-14), mismatch);
    return result;
  }

  async function readOrSet(signal: AbortSignal) {
    if (meter) return verified(await meter.measure(signal));
    if (c.mapping) {
      const f = c.mapping.adapter.fields.find(f => f.key === (feature.field ?? feature.key))!;
      const keys = f.unitFrom ? [f.unitFrom, f.key] : [f.key];
      const snapshot = set ? await c.mapping.write(channel, f.key, d.value, undefined, signal)
        : await c.mapping.readFeatures(channel, keys);
      for (const key of keys) if (snapshot.errors[key]) throw snapshot.errors[key];
      requireState(fieldUnit(f, snapshot.data).toUpperCase() === feature.unit.toUpperCase(), mismatch);
      return verified(snapshot.data[f.key]);
    }
    switch (device.kind) {
      case 'dmm': {
        // 不自动换挡。写入先让服务核对当前模式，再以实际回读作为节点输出。
        const state = set ? await c.meterSettings!.write({ field: 'nplc', value: d.value }, '直流电压')
          : await c.meterSettings!.read();
        requireState(state.mode === '直流电压', meterMode);
        return verified(state.nplc);
      }
      case 'supply': {
        const reading = await c.readOnce!();
        requireState('channels' in reading);
        return verified(reading.channels[d.channel]?.[d.feature as 'voltage' | 'current' | 'setVoltage' | 'currentLimit']);
      }
      case 'generator': {
        const state = await c.readGenerator!(channel as 1 | 2);
        return verified(d.feature === 'frequency' ? state.frequency : state.amplitude);
      }
      case 'scope': {
        const profile = c.scopeProfile!;
        if (d.feature === 'timebase') return c.scopeSession!(async send => {
          const command = scopeDialect(profile).timebase;
          const read = async () => {
            const value = Number((await send(command + '?', true)).trim().split(/\s+/).at(-1)!.replace(/s$/i, ''));
            requireState(Number.isFinite(value) && value > 0, mismatch);
            return value;
          };
          const current = await read();
          if (!set || current === d.value) return verified(current);
          signal.throwIfAborted();
          await send(command + ' ' + d.value, false);
          return verified(await read());
        });
        const frames = await c.scopeSession!(async (send, read, restore) => {
          await verifyScopeChannels(send, profile, [d.channel]);
          signal.throwIfAborted();
          return readScopeGroup(profile, send, async () => {
            signal.throwIfAborted();
            return read();
          }, restore, channel);
        });
        c.publishCapture?.(scopeCapture(frames, profile.channels));
        const frame = frames[0];
        if (d.feature === 'waveform') return actionSamples(frame.samples, frame.interval);
        return verified(d.feature === 'peakToPeak' ? frame.stats.peakToPeak : frame.stats.frequency);
      }
      default: throw new Error(unavailable);
    }
  }

  return {
    async prepare() {
      ready = false;
      if (feature.field) { ready = true; return; }
      if (meter) await meter.prepare();
      else if (device.kind === 'dmm') {
        if (c.mapping) requireState(await c.mapping.readFeature(1, 'mode') === 'VOLT:DC', meterMode);
        else requireState((await c.meterSettings!.read()).mode === '直流电压', meterMode);
      } else if (device.kind === 'scope' && d.feature !== 'timebase') {
        await c.scopeSession!(send => verifyScopeChannels(send, c.scopeProfile!, [d.channel]));
      }
      ready = true;
    },
    async perform(signal: AbortSignal) {
      signal.throwIfAborted();
      requireState(ready);
      try {
        const result = await readOrSet(signal);
        signal.throwIfAborted();
        return result;
      } catch (error) {
        if (/RESTORE_(RUN|SOURCE)/.test(String(error))) restoreIssue = error;
        throw error;
      }
    },
    async close() {
      ready = false;
      await meter?.close();
      if (restoreIssue) throw restoreIssue;
    },
  };
}
