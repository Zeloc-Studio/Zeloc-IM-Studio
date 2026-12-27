import { createContext } from 'react';
import { makeId, type Device } from './model';
import type { InstrumentConnectionView } from './useInstrumentSessions';
import type { DeviceSetting } from './instrumentSettings';
import { actionDefaults } from './workflowActions';
import { linkDefaults } from './workflowCommunication';
import { physicalCommandKind } from './terminalScriptModel';
import type { NodeData, Workflow } from './workflow';
import { tidyWorkflow } from './workflowLayout';

export const ScopeRecordContext = createContext<((timebase?: number | null) => void) | undefined>(undefined);
export type Step = { id: string; data: NodeData; binding: string; time: number };
export type RecordStep = (data?: NodeData) => void;

// 绑定通讯和驱动配置。重命名、换线或换驱动后需要重新确认，避免旧步骤指向新设备。
export function panelBinding(d: Device) {
  return JSON.stringify([d.id, d.kind, d.vendor, d.model, d.transport, d.address, d.connection, d.channelCount,
    d.adapter, d.catalogId, d.commandSet, d.meterControls, d.iviClass, d.iviLogicalName, d.identityQuery]);
}

export function parameter(d: Device, value?: number | null): NodeData | undefined {
  if (value && value > 0 && Number.isFinite(value) && (d.kind === 'scope' || d.kind === 'dmm'))
    return { ...actionDefaults([d], 'set'), device: d.id, feature: d.kind === 'scope' ? 'timebase' : 'dcVoltageNplc', value };
}

export function queryStep(d: Device, command: string): NodeData | undefined {
  if (physicalCommandKind(command) === 'query') return { ...linkDefaults('query', d.id), command: command.trim() };
}

function supply(device: string, channel: string, voltage?: number, limit?: number): NodeData | undefined {
  if (typeof voltage === 'number' && typeof limit === 'number')
    return { kind: 'output', device, channel, voltage, limit, enabled: true, configureOnly: true };
}

function generator(device: string, channel: string, wave?: DeviceSetting['wave'], frequency?: number, amplitude?: number): NodeData | undefined {
  if (wave && frequency && amplitude) return { kind: 'generator', device, channel, wave, frequency, amplitude,
    enabled: true, configureOnly: true, frequencyMode: 'fixed' };
}

export function simulatedStep(d: Device, prev: DeviceSetting, next: DeviceSetting): NodeData | undefined {
  const { channel, voltage, limit, wave, frequency, amplitude, output } = next;
  if (prev.output !== output) return output ? undefined : { kind: 'switchOutput', device: d.id, channel, enabled: false };
  if (d.kind === 'supply') return supply(d.id, channel, voltage, limit);
  if (d.kind === 'dmm' && next.mode === '直流电压' && prev.mode === next.mode && prev.nplc !== next.nplc)
    return parameter(d, next.nplc);
  if (d.kind === 'generator' && !next.generator?.shape && !next.phase && !next.offset &&
      (wave !== prev.wave || frequency !== prev.frequency || amplitude !== prev.amplitude) &&
      (wave !== '方波' || (next.generator?.duty ?? 50) === 50))
    return generator(d.id, channel, wave, frequency * 1000, amplitude);
}

// 只在面板服务写入并成功回读后记一步。轮询、底层选择通道和工作流本身不经过这些包装。
export function observePanel(d: Device, view: InstrumentConnectionView, record: RecordStep): InstrumentConnectionView {
  const { meterSettings, supplyControl, writeGenerator, mapping } = view;
  const out = { ...view };
  if (meterSettings) out.meterSettings = { ...meterSettings, async write(change, mode) {
    const result = await meterSettings.write(change, mode);
    if (result[change.field] === change.value)
      record(change.field === 'nplc' && result.mode === '直流电压' ? parameter(d, change.value) : undefined);
    return result;
  }};
  if (supplyControl) out.supplyControl = { ...supplyControl, async write(change, expected, ...rest) {
    await supplyControl.write(change, expected, ...rest);
    if (change.field === 'masterOutput') return record();
    const channel = change.channel;
    const updated = { ...expected.channels[channel], [change.field]: change.value };
    if (change.field === 'output') return record(!change.value ? { kind: 'switchOutput', device: d.id, channel, enabled: false } : undefined);
    record(supply(d.id, channel, updated.setVoltage, updated.currentLimit));
  }};
  if (writeGenerator) out.writeGenerator = async (ch, before, action, signal) => {
    const state = await writeGenerator(ch, before, action, signal);
    const channel = 'CH' + ch;
    const wave = state.wave === 'SINE' ? '正弦波' : state.wave === 'SQUARE' && state.duty === 50 ? '方波'
      : state.wave === 'RAMP' && state.symmetry === 50 ? '三角波' : undefined;
    if (action === false) record({ kind: 'switchOutput', device: d.id, channel, enabled: false });
    else record(typeof action === 'object' && 'wave' in action && state.offset === 0 && !state.phase
      ? generator(d.id, channel, wave, state.frequency, state.amplitude) : undefined);
    return state;
  };
  if (mapping) out.mapping = { ...mapping, async write(...args) {
    const result = await mapping.write(...args);
    const [ch, key, value] = args;
    const { data } = result;
    if (data[key] === value) {
      if (d.kind === 'supply' && ['setVoltage', 'currentLimit'].includes(key))
        record(supply(d.id, 'CH' + ch, Number(data.setVoltage), Number(data.currentLimit)));
      else record(['timebase', 'dcVoltageNplc'].includes(key) ? parameter(d, Number(value)) : undefined);
    }
    return result;
  }};
  return out;
}

export function recordedFlow(steps: Step[], name: string, delays: boolean): Workflow {
  const sequence: NodeData[] = [{ kind: 'start' }];
  steps.forEach(({ data, time }, i) => {
    const ms = i ? Math.min(30000, Math.round(time - steps[i - 1].time)) : 0;
    if (delays && ms >= 100) sequence.push({ kind: 'wait', ms });
    sequence.push(data);
  });
  sequence.push({ kind: 'end' });
  const nodes = sequence.map(data => ({ id: makeId(), data, position: { x: 0, y: 0 } }));
  const edges = nodes.slice(1).map((item, i) => ({ id: makeId(), source: nodes[i].id, target: item.id }));
  return tidyWorkflow({ id: makeId(), version: 1, name: name.trim(), stopOnFailure: true, nodes, edges });
}
