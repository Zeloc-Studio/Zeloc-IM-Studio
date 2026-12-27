import type { Device, Kind } from './model';
import { actionFeature } from './workflowActions';
import type { Workflow } from './workflow';

// 以档案 ID 为单位同步主节点、关联源和输出开关。不同通道与数值均保留，绑定本身不授权运行。
export function instrumentSlots(flow: Workflow, devices: Device[]) {
  const slots = new Map<string, Kind>();
  for (const { data } of flow.nodes) {
    if (data.kind === 'action') {
      const feature = actionFeature(data, devices.find(d => d.id === data.device));
      if (feature) slots.set(data.device, feature.kind);
    }
    if (data.kind === 'measure') {
      slots.set(data.device, 'dmm');
      if (data.source) slots.set(data.source, 'supply');
    }
    if (data.kind === 'capture') {
      slots.set(data.device, 'scope');
      if (data.generator) slots.set(data.generator, 'generator');
    }
    if (data.kind === 'generator') slots.set(data.device, 'generator');
    if (data.kind === 'output') slots.set(data.device, 'supply');
    if (data.kind === 'switchOutput' && !slots.has(data.device)) {
      const kind = devices.find(d => d.id === data.device)?.kind;
      if (kind === 'supply' || kind === 'generator') slots.set(data.device, kind);
    }
  }
  slots.delete('');
  return slots;
}

export function bindInstruments(flow: Workflow, replacements: ReadonlyMap<string, string>): Workflow {
  const replace = (id: string) => replacements.get(id) || id;
  return { ...flow, nodes: flow.nodes.map(node => {
    const data = node.data;
    if (!('device' in data) || data.kind === 'scpi') return node;
    const device = replace(data.device);
    if (data.kind === 'measure') return { ...node, data: { ...data, device, source: replace(data.source) } };
    if (data.kind === 'capture') return { ...node, data: { ...data, device, generator: replace(data.generator) } };
    return { ...node, data: { ...data, device } };
  }) };
}
