import { deviceChannels } from './deviceChannels';
import { makeId, type Device } from './model';
import { workflowIssue, type NodeData, type Workflow } from './workflow';
import { tidyWorkflow } from './workflowLayout';

export type SequencePlan = {
  channels: string[];
  delay: number;
  values: number[];
  fixed: number;
  target: 'V' | 'A' | 'Hz';
};

export function sequenceValues(list: string) {
  return list.trim().split(/[,，\s]+/).filter(Boolean).map(Number);
}

// 只生成草稿，实机预检、执行前确认、中断清理均交还给现有工作流。
export function panelSequence(device: Device, plan: SequencePlan, name: string) {
  const { channels, delay, values, fixed, target } = plan;
  const active: string[] = [...deviceChannels(device)];
  if (device.kind !== (target === 'Hz' ? 'generator' : 'supply')
      || !channels.length || channels.length !== new Set(channels).size || channels.some(c => !active.includes(c))
      || !Number.isInteger(delay) || delay < 1 || delay > 60000
      || !values.length || values.length > (target === 'A' ? 24 : 100)
      || !values.every(Number.isFinite) || !Number.isFinite(fixed)) throw Error('plan');

  const flow: Workflow = { id: makeId(), version: 1, name, nodes: [], edges: [], stopOnFailure: true };
  let source = '';
  function append(data: NodeData, sourceHandle?: string) {
    const id = 'step-' + flow.nodes.length;
    flow.nodes.push({ id, position: { x: 0, y: 0 }, data });
    if (source) flow.edges.push({ id: source + '-' + id, source, target: id, sourceHandle });
    source = id;
    return id;
  }
  append({ kind: 'start' });
  // 电流限值是固定节点参数，必须按步展开，不能误接到电压输入。
  const sweep = target !== 'A' && values.length > 1 ? append({
    kind: 'iterate', sequence: 'list', start: values[0], stop: values.at(-1)!, points: values.length,
    list: values.join(', '), unit: target,
  }) : '';
  const common = (channel: string) => ({ device: device.id, channel });
  (sweep ? [values[0]] : values).forEach((value, step) => {
    channels.forEach((channel, index) => {
      const options = { ...common(channel), enabled: true, configureOnly: true, useInput: !!sweep };
      const node = append(target === 'Hz'
        ? { ...options, kind: 'generator', frequencyMode: 'fixed', wave: '正弦波', frequency: value, amplitude: fixed }
        : { ...options, kind: 'output', voltage: target === 'V' ? value : fixed, limit: target === 'V' ? fixed : value },
      sweep && !index ? 'each' : undefined);
      if (sweep) flow.edges.push({ id: 'value-' + node, source: sweep, target: node, sourceHandle: 'number', targetHandle: 'number' });
    });
    if (!step) channels.forEach(channel => append({ ...common(channel), kind: 'switchOutput', enabled: true }));
    append({ kind: 'wait', ms: delay });
  });
  if (sweep) { append({ kind: 'nextPoint' }); source = sweep; }
  channels.forEach((channel, index) => append({ ...common(channel), kind: 'switchOutput', enabled: false },
    sweep && !index ? 'done' : undefined));
  append({ kind: 'end' });
  if (workflowIssue(flow, [device])) throw Error('unsupported');
  return tidyWorkflow(flow);
}
