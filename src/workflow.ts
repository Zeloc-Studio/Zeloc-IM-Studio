import {validLink,isSeries,type Communication} from './workflowCommunication';
import { actionDefaults, actionFeature, validAction, type WorkflowAction } from './workflowActions';
import { channelNames, deviceChannels } from './deviceChannels';
import type { MessageKey } from './i18n';
import { defaultDevices } from './defaultDevices';
import { devices as legacyDevices, makeId, metricDefinitions, outputLimits } from './model';
import type { Device, Kind } from './model';
import { measurements } from './instrumentSettings';
import type { DeviceSetting, Measurement } from './instrumentSettings';
import { compileMath, lowPassFormula, mathDefaults } from './workflowMath';
import type { WorkflowMath } from './workflowMath';

type LegacySweep = { kind: 'sweep'; generator: string; device: string; channel: string; input: string; output: string;
  start: number; stop: number; points: number; cutoff: number; amplitude: number; settle: number };

export type NodeData =
  | WorkflowAction
  | { kind: 'parameter'; name: string; value: number; unit: string; min: number; max: number }
  | { kind: 'replay'; recordId: string; column: number }
  | { kind: 'filter'; operation: 'mean' | 'median'; size: number }
  | { kind: 'combine'; operation: 'add' | 'subtract' | 'multiply' | 'divide' | 'and' | 'or' }
  | { kind: 'summary'; sourceId: string; operation: 'mean' | 'min' | 'max' | 'span' | 'bandwidth' }
  | { kind: 'publish'; mode: 'number' | 'samples' | 'boolean' | 'waveform'; name: string }
  | { kind: 'start' | 'end' | 'save' | 'nextPoint' }
  | { kind: 'response'; output?: 'gain' | 'phase' | 'frequency'; explicit?: boolean }
  | { kind: 'output'; device: string; channel: string; voltage: number; limit: number; enabled: boolean; configureOnly?: boolean; useInput?: boolean }
  | { kind: 'switchOutput'; device: string; channel: string; enabled: boolean }
  | { kind: 'wait'; ms: number }
  | { kind: 'measure'; device: string; source: string; channel: string; seconds: number; interval: number; mode?: Measurement; single?: boolean; loadOhms?: number }
  | { kind: 'check'; conditionOnly?: boolean; test?: 'range' | 'tolerance' | 'greater' | 'less'; min: number; max: number; explicit?: boolean }
  | { kind: 'frequency'; start: number; stop: number; points: number; spacing: 'log' | 'linear' }
  | { kind: 'iterate'; sequence: 'count' | 'list' | 'linear' | 'log'; start: number; stop: number; points: number; list: string; unit: string }
  | { kind: 'statistics'; operation: 'mean' | 'min' | 'max' | 'rms' | 'span' | 'peak' | 'deviation' }
  | { kind: 'branch'; verdict?: boolean }
  | { kind: 'log'; text: string }
  | { kind: 'generator'; device: string; channel: string; enabled: boolean; frequencyMode: 'fixed' | 'scan';
      frequency: number; amplitude: number; wave: DeviceSetting['wave']; useInput?: boolean; configureOnly?: boolean }
  | { kind: 'capture'; device: string; generator: string; channel: string; input: string; output: string }
  | WorkflowMath
  | { kind: 'fft'; mode?: 'waveform' | 'samples'; output?: 'frequency' | 'amplitude'; channel: 'reference' | 'response'; explicit?: boolean }
  | Communication;

export type NodeKind = NodeData['kind'];
export type WorkflowNode = { id: string; position: { x: number; y: number }; data: NodeData; reverse?: boolean; title?: string; group?: string; breakpoint?: boolean };
export type WorkflowEdge = { id: string; source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null };
export type Workflow = { version: 1; id: string; timeoutSeconds?: number; stopOnFailure?: boolean; name?: string; template?: MessageKey; nodes: WorkflowNode[]; edges: WorkflowEdge[] };
export type StoredWorkflow = Omit<Workflow, 'nodes'> & { simulation?: { rcCutoffHz: number };
  nodes: (Omit<WorkflowNode, 'data'> & { data: NodeData | LegacySweep | { kind: 'rcModel'; cutoff: number } })[] };

export const workflowNodeWidth = 196;
export const workflowNodeHeight = 108;

export const dataPorts = ['number', 'samples', 'waveform', 'boolean', 'transfer', 'numberB', 'booleanB'] as const;
type DataPort = typeof dataPorts[number];
export const dataPortLabels: Record<DataPort, MessageKey> = {
  numberB: '数值 B', booleanB: '条件 B', number: '标量数值', samples: '采样序列', waveform: '双通道波形', boolean: '布尔值', transfer: '传递函数',
};

export function dataPort(handle?: string | null): DataPort | undefined {
  return dataPorts.find((port) => port === handle);
}

export function isDataEdge(edge: Pick<WorkflowEdge, 'sourceHandle'>) {
  return !!dataPort(edge.sourceHandle);
}

export function isLoop(kind: NodeKind) {
  return kind === 'iterate' || kind === 'frequency';
}

export function isDecision(kind: NodeKind) {
  return kind === 'check' || kind === 'branch';
}

export function dataInput(data: NodeData): readonly DataPort[] {
  switch (data.kind) {
    case 'scpi': return data.useValue ? ['number'] : [];
    case 'math': return data.mode === 'transfer' ? [] : [data.mode];
    case 'capture': return data.generator ? ['transfer'] : [];
    case 'fft': return [data.mode ?? 'waveform'];
    case 'response': return ['waveform'];
    case 'filter': return ['samples'];
    case 'publish': return [data.mode];
    case 'combine': return data.operation === 'and' || data.operation === 'or' ? ['boolean', 'booleanB'] : ['number', 'numberB'];
    case 'generator': case 'output': return ['number'];
    case 'check': return ['samples', 'number'];
    case 'statistics': return ['samples'];
    case 'branch': return ['boolean'];
    default: return [];
  }
}

export function requiresData(data: NodeData) {
  return (data.kind === 'scpi' && !!data.useValue) || ['filter', 'combine', 'publish', 'statistics'].includes(data.kind) || (data.kind === 'fft' && data.mode === 'samples') || data.kind === 'branch' || (data.kind === 'math' && data.mode !== 'transfer'
    && (data.mode !== 'number' || compileMath(data).usesInput)) || ('explicit' in data && data.explicit)
    || ('useInput' in data && data.useInput && (data.enabled || data.configureOnly));
}

export function dataOutput(data: NodeData): DataPort | undefined {
  switch (data.kind) {
    case 'scpi': return !data.link ? undefined : isSeries(data) ? 'samples' : data.decode === 'number' ? 'number' : undefined;
    case 'math': return data.mode;
    case 'capture': return 'waveform';
    case 'measure': case 'filter': case 'replay': return 'samples';
    case 'action': return data.operation === 'waveform' ? 'samples' : 'number';
    case 'parameter': case 'summary': case 'fft': case 'response': return 'number';
    case 'publish': return data.mode;
    case 'combine': return data.operation === 'and' || data.operation === 'or' ? 'boolean' : 'number';
    case 'iterate': case 'frequency': case 'statistics': return 'number';
    case 'check': return 'boolean';
  }
}

export function iterationValues(data: Extract<NodeData, { kind: 'iterate' | 'frequency' }>) {
  if (data.kind === 'iterate' && data.sequence === 'list') {
    // 允许列表末尾带分隔符。过滤空串后再转换，避免 Number('') 产生额外的零值。
    return data.list.split(/[,，\s]+/).filter(Boolean).map(Number);
  }
  if (data.kind === 'iterate' && data.sequence === 'count') return Array.from({ length: data.points }, (_, index) => index + 1);
  const spacing = data.kind === 'iterate' ? data.sequence : data.spacing;
  return Array.from({ length: data.points }, (_, index) => {
    const fraction = index / (data.points - 1);
    return spacing === 'log' ? data.start * (data.stop / data.start) ** fraction : data.start + (data.stop - data.start) * fraction;
  });
}

export function appendWorkflowNode(flow: Workflow, data: NodeData, title?: string, selectedId?: string,
  visiblePosition?: WorkflowNode['position']) {
  const id = makeId();
  const anchor = flow.nodes.find((node) => node.id === selectedId);
  const reverse = anchor ? workflowNodeReversed(flow, anchor) : false;
  const direction = reverse ? -1 : 1;
  const position = anchor ? { x: anchor.position.x + direction * (workflowNodeWidth + 64), y: anchor.position.y }
    : { ...visiblePosition ?? { x: 0, y: 0 } };
  while (flow.nodes.some((node) => Math.abs(node.position.x - position.x) < workflowNodeWidth + 16
    && Math.abs(node.position.y - position.y) < workflowNodeHeight + 16)) position.y += workflowNodeHeight + 32;
  const node: WorkflowNode = { id, position, data, title, reverse };
  let edges = flow.edges;
  if (anchor && anchor.data.kind !== 'end' && anchor.data.kind !== 'nextPoint') {
    const sourceHandle = continuationHandle(anchor.data.kind);
    const previous = edges.find((edge) => edge.source === anchor.id &&
      ((edge.sourceHandle ?? undefined) === sourceHandle || (sourceHandle === 'next' && !edge.sourceHandle)));
    // Inserting a terminal would strand the existing successor.
    if (!previous || data.kind !== 'nextPoint') {
      node.group = anchor.group;
      edges = [...edges.filter((edge) => edge !== previous), { id: makeId(), source: anchor.id, target: id, sourceHandle }];
      if (previous) edges.push({ ...previous, source: id, sourceHandle: continuationHandle(data.kind) });
    }
  }
  return { id, flow: { ...flow, nodes: [...flow.nodes, node], edges } };
}

function continuationHandle(kind: NodeKind) {
  return isDecision(kind) ? 'next' : isLoop(kind) ? 'done' : undefined;
}

export function workflowNodeReversed(flow: Workflow, node: WorkflowNode) {
  return node.reverse ?? (flow.template === '电源电压趋势' && /^step-[4-7]$/.test(node.id));
}

export function indexWorkflowEdges(edges: WorkflowEdge[]) {
  const outgoing = new Map<string, WorkflowEdge[]>();
  for (const edge of edges) {
    if (isDataEdge(edge)) continue;
    const paths = outgoing.get(edge.source);
    if (paths) paths.push(edge);
    else outgoing.set(edge.source, [edge]);
  }
  return outgoing;
}

function reachable(outgoing: Map<string, WorkflowEdge[]>, source: string, excluded?: string) {
  const seen = new Set<string>();
  const pending = [source];
  while (pending.length) {
    const id = pending.pop()!;
    if (id === excluded || seen.has(id)) continue;
    seen.add(id);
    for (const edge of outgoing.get(id) ?? []) pending.push(edge.target);
  }
  return seen;
}

// 旧节点的多种可接类型仍共用一个输入位。双输入运算独立替换 A、B。
export function secondInput(handle?: string | null) {
  return handle === 'numberB' || handle === 'booleanB';
}

export function replaceWorkflowEdge(flow: Workflow, connection: Omit<WorkflowEdge, 'id'>) {
  return flow.edges.filter((edge) => isDataEdge(connection)
    ? !(isDataEdge(edge) && edge.target === connection.target && secondInput(edge.targetHandle) === secondInput(connection.targetHandle))
    : !(edge.source === connection.source && (edge.sourceHandle ?? null) === (connection.sourceHandle ?? null)));
}

export function workflowConnectionIssue(flow: Workflow, connection: Omit<WorkflowEdge, 'id'>): MessageKey | undefined {
  const { source, target, sourceHandle, targetHandle } = connection;
  const from = flow.nodes.find(({ id }) => id === source)?.data;
  const to = flow.nodes.find(({ id }) => id === target)?.data;
  const issue = connectionPortIssue({ source, target, sourceHandle, targetHandle }, from, to);
  if (issue || isDataEdge(connection)) return issue;
  if (reachable(indexWorkflowEdges(replaceWorkflowEdge(flow, connection)), target).has(source)) return '这条执行连线会形成循环。';
}

function connectionPortIssue({ source, target, sourceHandle, targetHandle }: Omit<WorkflowEdge, 'id'>,
  from?: NodeData, to?: NodeData): MessageKey | undefined {
  if (!from || !to || source === target) return '不能连接到同一个节点。';
  if (dataPort(sourceHandle) || dataPort(targetHandle)) {
    const port = dataPort(sourceHandle);
    const targetPort = dataPort(targetHandle);
    if (!port || !targetPort || (port !== targetPort && port + 'B' !== targetPort)
      || port !== dataOutput(from) || !dataInput(to).includes(targetPort))
      return '请连接相同类型的数据端口。';
    return;
  }
  const validHandle = isLoop(from.kind) ? sourceHandle === 'each' || sourceHandle === 'done'
    : isDecision(from.kind) ? !sourceHandle || sourceHandle === 'next' || sourceHandle === 'fail' : !sourceHandle;
  if (!validHandle || targetHandle) return '这两个执行端口无法连接。';
  if (from.kind === 'end' || from.kind === 'nextPoint' || to.kind === 'start') return '这两个执行端口无法连接。';
}

function workflowLoops(nodes: WorkflowNode[], outgoing: ReturnType<typeof indexWorkflowEdges>) {
  return nodes.flatMap(({ id, data }) => {
    if (!isLoop(data.kind)) return [];
    const each = outgoing.get(id)?.find(({ sourceHandle }) => sourceHandle === 'each');
    const done = outgoing.get(id)?.find(({ sourceHandle }) => sourceHandle === 'done');
    return each && done ? [{ id, body: reachable(outgoing, each.target), after: reachable(outgoing, done.target) }] : [];
  });
}

export function summarySources(nodes: WorkflowNode[], edges: WorkflowEdge[], data: Extract<NodeData, { kind: 'summary' }>) {
  const id = nodes.find(n => n.data === data)?.id;
  const loops = workflowLoops(nodes, indexWorkflowEdges(edges)).filter(l => id && l.after.has(id) && !l.body.has(id));
  return nodes.filter(n => loops.some(l => l.id === n.id || l.body.has(n.id)) && (data.operation === 'bandwidth'
    ? n.data.kind === 'response' : ['number', 'samples'].includes(dataOutput(n.data) ?? '')));
}

export function workflowNodeIssues(flow: Workflow, devices: Device[]) {
  const issues = new Map<string, MessageKey>();
  const start = flow.nodes.find(({ data }) => data.kind === 'start');
  const outgoing = indexWorkflowEdges(flow.edges);
  const connected = start && reachable(outgoing, start.id);
  const dataEdges = flow.edges.filter(isDataEdge);
  const bindings = new Set(dataEdges.filter(e => !secondInput(e.targetHandle)).map(e => e.target));
  const secondary = new Set(dataEdges.filter(e => secondInput(e.targetHandle)).map(e => e.target));
  const nodes = new Map(flow.nodes.map(({ id, data }) => [id, data]));
  const loops = workflowLoops(flow.nodes, outgoing);
  // 静态核对可推断的单位，记录列等动态来源由运行时复核。
  function knownUnit(id: string, seen = new Set<string>()): string | undefined {
    if (seen.has(id)) return;
    seen.add(id);
    const d = nodes.get(id);
    const upstream = () => {
      const source = dataEdges.find(e => e.target === id && !secondInput(e.targetHandle))?.source;
      if (source) return knownUnit(source, seen);
    };
    switch (d?.kind) {
      case 'measure': return measurements[d.mode ?? '直流电压']?.unit;
      case 'action': return actionFeature(d, devices.find(item => item.id === d.device))?.unit;
      case 'math': return d.unit.trim() || upstream();
      case 'parameter': return d.unit.trim();
      case 'frequency': return 'Hz';
      case 'iterate': return d.sequence === 'count' ? '' : d.unit.trim();
      case 'response': return d.output === 'phase' ? '°' : d.output === 'frequency' ? 'Hz' : 'dB';
      case 'fft': return d.output === 'amplitude' ? d.mode === 'samples' ? upstream() : 'V' : 'Hz';
      case 'scpi': return d.unit;
      case 'summary': return d.operation === 'bandwidth' ? 'Hz' : d.sourceId ? knownUnit(d.sourceId, seen) : undefined;
      case 'filter': case 'statistics': case 'publish': return upstream();
      case 'combine': if (d.operation === 'add' || d.operation === 'subtract') return upstream();
    }
  }
  const bindingTargets = new Set<string>();
  for (const { id, data } of flow.nodes) {
    if (data.kind === 'math') {
      try { compileMath(data); }
      catch (error) {
        issues.set(id, error instanceof Error && error.message === 'parameters' ? '请检查数学参数。' : '请检查数学表达式。');
        continue;
      }
    }
    if (data.kind === 'capture' && devices.some(device => device.id === data.device && device.kind === 'scope'
      && deviceChannels(device).length < 2)) issues.set(id, '双通道采集需要至少两个通道，请选择其他示波器或核对档案通道数。');
    else if (!validNode(data, devices)) issues.set(id, '请检查节点的设备、通道与参数。');
    else if (connected && !connected.has(id)) issues.set(id, '此节点未接入执行路径。');
    else if (requiresData(data) && !bindings.has(id)) issues.set(id, '请连接节点的数据输入。');
    else if (data.kind === 'combine' && !secondary.has(id)) issues.set(id, '请连接第二个数据输入 B。');
    else if (data.kind === 'check' && data.conditionOnly && !dataEdges.some(e => e.source === id))
      issues.set(id, '请把条件结果连接到组合条件、分支或显示节点。');
    else if (data.kind === 'summary' && !loops.some(loop => loop.after.has(id) && !loop.body.has(id)
      && [loop.id, ...loop.body].some(source => {
        const d = nodes.get(source);
        return d && (!data.sourceId || source === data.sourceId) && (data.operation === 'bandwidth'
          ? d.kind === 'response' : ['number', 'samples'].includes(dataOutput(d) ?? ''));
      }))) issues.set(id, '请在循环完成路径上汇总本轮产生的数据。');
    else if (data.kind !== 'end' && data.kind !== 'nextPoint' && !outgoing.get(id)?.some((edge) => edge.sourceHandle !== 'fail'))
      issues.set(id, '请连接执行输出。');
    else if (isLoop(data.kind) && !loops.some((loop) => loop.id === id))
      issues.set(id, '请连接每轮和遍历完成端，并用本轮结束节点结束循环。');
  }
  for (const edge of dataEdges) {
    const bindingKey = JSON.stringify([edge.target, secondInput(edge.targetHandle)]);
    const producer = nodes.get(edge.source);
    const consumer = nodes.get(edge.target);
    const invalid = connectionPortIssue(edge, producer, consumer);
    if (invalid) issues.set(edge.target, invalid);
    else if (bindingTargets.has(bindingKey)) issues.set(edge.target, '这个节点只能选择一个数据来源。');
    else if (loops.some(({ id, body, after }) => (id === edge.source || body.has(edge.source))
      && (!body.has(edge.target) || after.has(edge.target))))
      issues.set(edge.target, '遍历值只能在每轮执行路径中使用。');
    else if (start && (!reachable(outgoing, edge.source).has(edge.target)
      || reachable(outgoing, start.id, edge.source).has(edge.target)))
      issues.set(edge.target, '数据来源必须在每条到达路径上先执行。');
    else if (consumer?.kind === 'combine' && (consumer.operation === 'add' || consumer.operation === 'subtract')) {
      const a = knownUnit(edge.source), b = knownUnit(edge.target);
      if (a !== undefined && b !== undefined && a !== b) issues.set(edge.target, '输入数据的单位与参数不匹配。');
    }
    else if (producer && (consumer?.kind === 'generator' || consumer?.kind === 'output') && consumer.useInput) {
      const expected = consumer.kind === 'generator' ? 'Hz' : 'V';
      const unit = knownUnit(edge.source);
      if (unit && unit !== expected) issues.set(edge.target, '输入数据的单位与参数不匹配。');
      else if ((producer.kind === 'frequency' || producer.kind === 'iterate') && validNode(producer, devices)
        && iterationValues(producer).some((value) => !within(value, expected === 'Hz' ? 1 : 0,
          expected === 'Hz' ? outputLimits.generator.frequency * 1000 : outputLimits.supply.voltage)))
        issues.set(edge.target, '引用的数值超出仪器参数范围。');
    }
    if (!issues.has(edge.target) && producer?.kind === 'capture' && !producer.generator && consumer?.kind === 'response')
      issues.set(edge.target, '幅相计算需要带参考信号的波形。');
    bindingTargets.add(bindingKey);
  }
  return issues;
}

export const nodeLabels: Record<NodeKind, MessageKey> = {
  action: '仪器动作', parameter: '输入参数', replay: '读取记录', filter: '滤波', combine: '双输入运算',
  summary: '循环汇总', publish: '发布到工作台',
  start: '开始', end: '结束', output: '配置电源', wait: '等待', measure: '读数采集', check: '范围判定',
  frequency: '频率扫描', nextPoint: '本轮结束', iterate: '遍历序列', generator: '配置信号源', capture: '波形采集',
  math: '数学表达式', response: '幅相计算', fft: '波形 FFT', scpi: 'SCPI 指令', save: '保存结果',
  switchOutput: '启停仪器输出', statistics: '统计计算', branch: '条件分支', log: '写日志',
};

const demoDevices = [...defaultDevices, ...legacyDevices];

// 只在新建节点时优先使用用户档案。旧工作流找不到设备时须明确重新绑定。
function preferredDevice(devices: Device[], kind?: Kind) {
  const matches = devices.filter((item) => !kind || item.kind === kind);
  const custom = matches.find((item) => !demoDevices.some((demo) => demo.id === item.id && demo.kind === item.kind
    && demo.vendor === item.vendor && demo.model === item.model && demo.address === item.address && demo.transport === item.transport
    && demo.channelCount === item.channelCount));
  const primary = kind === 'dmm' ? matches.find((item) => item.id === metricDefinitions.voltage.deviceId) : undefined;
  return (custom ?? primary ?? matches[0])?.id ?? '';
}

export function nodeDefaults(kind: NodeKind, devices: Device[]): NodeData {
  const pick = (type?: Kind) => preferredDevice(devices, type);
  switch (kind) {
    case 'action': return actionDefaults(devices);
    case 'parameter': return { kind, name: '', value: 1, min: -1000, max: 1000, unit: '' };
    case 'replay': return { kind, recordId: '', column: 0 };
    case 'filter': return { kind, operation: 'mean', size: 5 };
    case 'combine': return { kind, operation: 'add' };
    case 'summary': return { kind, operation: 'mean', sourceId: '' };
    case 'publish': return { kind, name: '', mode: 'number' };
    case 'output': return { kind, device: pick('supply'), channel: 'CH1', voltage: 5, limit: 0.5, enabled: true, configureOnly: true };
    case 'switchOutput': return { kind, device: pick('supply') || pick('generator'), channel: 'CH1', enabled: false };
    case 'measure': return { kind, device: pick('dmm'), source: '', channel: 'CH1', seconds: 10, interval: 500, single: true };
    case 'iterate': return { kind, sequence: 'count', start: 0, stop: 1, points: 3, list: '1, 2, 3', unit: '' };
    case 'statistics': return { kind, operation: 'mean' };
    case 'log': return { kind, text: '' };
    case 'frequency': return { kind, start: 100, stop: 10000, points: 21, spacing: 'log' };
    case 'generator': return { kind, device: pick('generator'), channel: 'CH1', enabled: true, frequencyMode: 'fixed',
      frequency: 1000, amplitude: 2, wave: '正弦波', configureOnly: true };
    case 'capture': {
      // 波特图需要独立的参考与响应通道。只有单路档案时保留错误提示，不借用另一路模拟数据。
      const scopes = devices.filter(item => item.kind === 'scope' && deviceChannels(item).length >= 2);
      return { kind, device: preferredDevice(scopes, 'scope') || pick('scope'), generator: '', channel: 'CH1',
        input: channelNames[0], output: channelNames[1] };
    }
    case 'math': return mathDefaults();
    case 'fft': return { kind, channel: 'response', explicit: true };
    case 'response': return { kind, explicit: true };
    case 'wait': return { kind, ms: 500 };
    case 'check': return { kind, min: 4.95, max: 5.05, explicit: true };
    case 'scpi': return { kind, device: pick(), command: '*IDN?' };
    default: return { kind };
  }
}

export function createStabilityWorkflow(devices: Device[]): Workflow {
  const meter = nodeDefaults('measure', devices);
  if (meter.kind !== 'measure') throw new Error('measure');
  const steps: [string, NodeData][] = [
    ['start', { kind: 'start' }], ['samples', { ...meter, single: false, seconds: 5, interval: 250 }],
    ['trace', { kind: 'publish', name: '', mode: 'samples' }],
    ['mean', { kind: 'statistics', operation: 'mean' }], ['deviation', { kind: 'statistics', operation: 'deviation' }],
    ['limit', { kind: 'check', min: 0, max: 0.05, explicit: true }], ['save', { kind: 'save' }], ['end', { kind: 'end' }],
  ];
  const nodes = steps.map(([id, data], i) => ({ id, data, position: { x: (i < 4 ? i : 7 - i) * 230, y: i < 4 ? 0 : 145 }, reverse: i >= 4 }));
  const edges: WorkflowEdge[] = nodes.slice(1).map(({ id }, i) => ({ id: 'seq-' + id, source: nodes[i].id,
    target: id, sourceHandle: nodes[i].id === 'limit' ? 'next' : undefined }));
  for (const [source, target, port] of [['samples', 'trace', 'samples'], ['samples', 'mean', 'samples'],
    ['samples', 'deviation', 'samples'], ['deviation', 'limit', 'number']]) {
    edges.push({ id: 'data-' + target, source, target, sourceHandle: port, targetHandle: port });
  }
  return { id: makeId(), version: 1, template: '电压稳定性', nodes, edges };
}

export const ivTemplate = 'IV 曲线（万用表 + 电源）';
export const bodeTemplate = '波特图（示波器 + 信号源）';

// 只迁移旧版随应用创建的首对示例。保留被编辑的流程和旧电压趋势结果的归属。
export function initialWorkflows(devices: Device[], saved: StoredWorkflow[], results: Record<string, unknown>): StoredWorkflow[] {
  const legacy = saved[0]?.template === '电源电压趋势' && saved[1]?.template === 'RC 低通波特图';
  if (saved.length && !legacy) return saved;
  const iv = createWorkflow(devices, 'iv');
  const bode = createWorkflow(devices, 'bode');
  if (!legacy) return [iv, bode];
  const [voltage, rc, ...others] = saved;
  // 用户可能已换掉默认仪器。比对旧示例时同时识别原厂绑定，避免留下失效的重复示例。
  const unchanged = (previous: StoredWorkflow, preset: Workflow) =>
    JSON.stringify(previous) === JSON.stringify({ ...preset, id: previous.id, template: previous.template });
  const keepVoltage = Object.hasOwn(results, voltage.id)
    || ![devices, legacyDevices].some((profiles) => unchanged(voltage, createWorkflow(profiles, 'voltage')));
  const replaceRc = unchanged(rc, bode) || (!Object.hasOwn(results, rc.id) && unchanged(rc, createWorkflow(legacyDevices, 'bode')));
  return [iv, replaceRc ? { ...bode, id: rc.id } : bode,
    ...(keepVoltage ? [voltage] : []), ...(replaceRc ? [] : [rc]), ...others];
}

function createIvWorkflow(devices: Device[]): Workflow {
  const supply = nodeDefaults('output', devices);
  const meter = nodeDefaults('measure', devices);
  if (supply.kind !== 'output' || meter.kind !== 'measure') throw new Error('Invalid workflow defaults');
  const toggle = (enabled: boolean): NodeData => ({ kind: 'switchOutput', device: supply.device, channel: supply.channel, enabled });
  const step = (id: string, col: number, row: number, data: NodeData): WorkflowNode => ({
    id, position: { x: col * 230, y: row * 145 }, reverse: row === 1, data,
  });
  const nodes = [
    step('start', 0, 0, { kind: 'start' }),
    step('sweep', 1, 0, { kind: 'iterate', sequence: 'linear', start: 0, stop: 5, points: 21, list: '', unit: 'V' }),
    step('supply', 2, 0, { ...supply, voltage: 0, useInput: true, limit: 0.1 }),
    step('enable', 3, 0, toggle(true)),
    step('settle', 3, 1, { kind: 'wait', ms: 100 }),
    step('current', 2, 1, { ...meter, source: supply.device, mode: '直流电流', loadOhms: 100 }),
    step('next', 1, 1, { kind: 'nextPoint' }),
    step('disable', 1, 2, toggle(false)),
    step('save', 2, 2, { kind: 'save' }),
    step('end', 3, 2, { kind: 'end' }),
  ];
  const edge = (source: string, target: string, sourceHandle?: string): WorkflowEdge =>
    ({ id: source + '-' + target, source, target, sourceHandle });
  return {
    version: 1, id: makeId(), template: ivTemplate, nodes,
    edges: [
      edge('start', 'sweep'), edge('sweep', 'supply', 'each'), edge('supply', 'enable'), edge('enable', 'settle'),
      edge('settle', 'current'), edge('current', 'next'), edge('sweep', 'disable', 'done'),
      edge('disable', 'save'), edge('save', 'end'),
      { id: 'voltage-value', source: 'sweep', target: 'supply', sourceHandle: 'number', targetHandle: 'number' },
    ],
  };
}

export function createWorkflow(devices: Device[], template?: 'voltage' | 'iv' | 'bode'): Workflow {
  if (template === 'iv') return createIvWorkflow(devices);
  if (template === 'bode') return createBodeWorkflow(devices);
  const order: NodeKind[] = template === 'voltage'
    ? ['start', 'output', 'switchOutput', 'wait', 'measure', 'check', 'switchOutput', 'save', 'end']
    : ['start', 'end'];
  const supply = preferredDevice(devices, 'supply');
  const nodes = order.map((kind, index) => {
    const data = nodeDefaults(kind, devices);
    if (data.kind === 'switchOutput') {
      data.device = supply;
      data.enabled = index === 2;
    }
    if (data.kind === 'measure') {
      data.source = supply;
      data.single = false;
    }
    return {
      id: 'step-' + index, position: { x: (index % 4) * 211, y: Math.floor(index / 4) * 174 }, data,
    };
  });
  // Lay the second row out right to left so the graph reads in order.
  for (const node of nodes.slice(4, 8)) {
    node.position.x = 633 - node.position.x;
    Object.assign(node, { reverse: true });
  }
  return {
    version: 1, id: makeId(),
    template: template === 'voltage' ? '电源电压趋势' : undefined,
    nodes, edges: [...nodes.slice(1).map((target, index) => ({
      id: 'edge-' + index, source: nodes[index].id, target: target.id,
      sourceHandle: nodes[index].data.kind === 'check' ? 'next' : undefined,
    })), ...(template === 'voltage' ? [{
      id: 'measure-data', source: 'step-4', target: 'step-5', sourceHandle: 'samples', targetHandle: 'samples',
    }] : [])],
  };
}

function expandSweep(prefix: string, data: LegacySweep, x: number, y: number, includeLegacyModel: boolean) {
  const create = (suffix: string, col: number, row: number, data: NodeData, reverse = false): WorkflowNode =>
    ({ id: prefix + suffix, position: { x: x + col * 215, y: y + row * 125 }, data, reverse });
  const generator = { kind: 'generator' as const, device: data.generator, channel: data.channel, enabled: true,
    frequencyMode: 'scan' as const, frequency: data.start, amplitude: data.amplitude, wave: '正弦波' as const };
  const nodes = [
    create('-rc', 0, 0, { ...lowPassFormula(data.cutoff), legacyScope: true }),
    create('-scan', 1, 0, { kind: 'frequency', start: data.start, stop: data.stop, points: data.points, spacing: 'log' }),
    create('-source', 2, 0, generator),
    create('-wait', 3, 0, { kind: 'wait', ms: data.settle }),
    create('-capture', 3, 1, { kind: 'capture', device: data.device, generator: data.generator, channel: data.channel,
      input: data.input, output: data.output }, true),
    create('', 2, 1, { kind: 'response' }, true),
    create('-next', 1, 1, { kind: 'nextPoint' }, true),
    create('-off', 2, 2, { ...generator, enabled: false }),
  ];
  const edges = nodes.slice(1, 7).map((target, index): WorkflowEdge => ({
    id: target.id + '-in', source: nodes[index].id, target: target.id,
    sourceHandle: index === 1 ? 'each' : undefined,
  }));
  edges.push({ id: prefix + '-done', source: nodes[1].id, target: nodes[7].id, sourceHandle: 'done' },
    { id: prefix + '-waveform', source: nodes[4].id, target: nodes[5].id, sourceHandle: 'waveform', targetHandle: 'waveform' });
  return includeLegacyModel ? { nodes, edges } : {
    nodes: nodes.slice(1), edges: edges.filter(({ source }) => source !== nodes[0].id),
  };
}

function createBodeWorkflow(devices: Device[]): Workflow {
  const source = nodeDefaults('generator', devices);
  const scope = nodeDefaults('capture', devices);
  if (source.kind !== 'generator' || scope.kind !== 'capture') throw new Error('Invalid workflow defaults');
  const { nodes, edges } = expandSweep('step-sweep', {
    kind: 'sweep', device: scope.device, generator: source.device, channel: source.channel, input: scope.input, output: scope.output,
    start: 100, stop: 10000, points: 21, cutoff: 1000, amplitude: 2, settle: 100,
  }, 0, 0, false);
  const [sequence, generator, wait, capture, response, iterationEnd, outputOff] = nodes;
  sequence.data = { kind: 'iterate', sequence: 'log', start: 100, stop: 10000, points: 21, list: '', unit: 'Hz' };
  if (generator.data.kind === 'generator')
    generator.data = { ...generator.data, frequencyMode: 'fixed', useInput: true, configureOnly: true };
  const outputOn: WorkflowNode = { id: 'step-enable', position: { x: 645, y: 0 },
    data: { kind: 'switchOutput', device: source.device, channel: source.channel, enabled: true } };
  const math: WorkflowNode = { id: 'step-transfer', position: { x: 1075, y: 125 }, reverse: true, data: lowPassFormula(1000) };
  wait.position.x = 1075;
  capture.position.x = 860;
  response.position.x = 645;
  iterationEnd.position.x = 430;
  response.data = { kind: 'response', explicit: true };
  outputOff.data = { kind: 'switchOutput', device: source.device, channel: source.channel, enabled: false };
  return {
    version: 1, id: makeId(), template: bodeTemplate,
    nodes: [
      { id: 'step-start', position: { x: 0, y: 0 }, data: { kind: 'start' } }, ...nodes, outputOn, math,
      { id: 'step-save', position: { x: 645, y: 250 }, data: { kind: 'save' } },
      { id: 'step-end', position: { x: 855, y: 250 }, data: { kind: 'end' } },
    ],
    edges: [
      { id: 'edge-start', source: 'step-start', target: sequence.id },
      ...edges.filter(({ source }) => source !== generator.id).map((edge) => edge.target === capture.id ? { ...edge, target: math.id } : edge),
      { id: 'enable-output', source: generator.id, target: outputOn.id },
      { id: 'output-to-wait', source: outputOn.id, target: wait.id },
      { id: 'transfer-to-capture', source: math.id, target: capture.id },
      { id: 'transfer-data', source: math.id, target: capture.id, sourceHandle: 'transfer', targetHandle: 'transfer' },
      { id: 'frequency-value', source: sequence.id, target: generator.id, sourceHandle: 'number', targetHandle: 'number' },
      { id: 'edge-save', source: nodes.at(-1)!.id, target: 'step-save' },
      { id: 'edge-end', source: 'step-save', target: 'step-end' },
    ],
  };
}

export function restoreWorkflow(stored: StoredWorkflow): Workflow {
  // Old presets stored an entire sweep as one node. Preserve external connections when expanding it.
  const { simulation, ...flow } = stored;
  let edges = flow.edges;
  let bottom = Math.max(0, ...stored.nodes.map(({ position }) => position.y)) + 120;
  const nodes = flow.nodes.flatMap((node): WorkflowNode[] => {
    if (node.data.kind === 'rcModel') return [{ ...node, data: { ...lowPassFormula(node.data.cutoff), legacyScope: true } }];
    if (node.data.kind !== 'sweep') return [{ ...node, data: node.data }];
    const replacement = expandSweep(node.id, node.data, node.position.x, bottom, true);
    bottom += 380;
    edges = [
      ...edges.map((edge) => ({
        ...edge,
        target: edge.target === node.id ? replacement.nodes[0].id : edge.target,
        source: edge.source === node.id ? replacement.nodes.at(-1)!.id : edge.source,
      })),
      ...replacement.edges,
    ];
    return replacement.nodes;
  });
  const start = nodes.find(({ data }) => data.kind === 'start');
  if (simulation && start) {
    const used = new Set(nodes.map(({ id }) => id));
    let id = start.id + '-transfer';
    while (used.has(id)) id += '-model';
    const edgeIds = new Set(edges.map(({ id }) => id));
    let edgeId = id + '-in';
    while (edgeIds.has(edgeId)) edgeId += '-model';
    const inserted = appendWorkflowNode({ ...flow, nodes, edges }, { ...lowPassFormula(simulation.rcCutoffHz), legacyScope: true },
      undefined, start.id);
    // Stable IDs let imports, saved results and repeated restores refer to the same graph.
    const adopted = inserted.flow.nodes.at(-1)!;
    nodes.push({ ...adopted, id });
    edges = inserted.flow.edges.map((edge) => edge.target === inserted.id
      ? { ...edge, id: edgeId, target: id } : edge.source === inserted.id ? { ...edge, source: id } : edge);
  }
  const decisions = new Set(nodes.filter(({ data }) => isDecision(data.kind)).map(({ id }) => id));
  return { ...flow, nodes, edges: edges.map((edge) => !edge.sourceHandle && decisions.has(edge.source)
    ? { ...edge, sourceHandle: 'next' } : edge) };
}

function within(value: number, min: number, max: number) {
  return Number.isFinite(value) && value >= min && value <= max;
}

export function validNode(data: NodeData, devices: Device[]) {
  const supports = (id: string, kind: Kind, channel: string) => {
    const device = devices.find((item) => item.id === id && item.kind === kind);
    return !!device && deviceChannels(device).some((name) => name === channel);
  };
  const has = (id: string, kind?: Kind) => devices.some((item) => item.id === id && (!kind || item.kind === kind));
  switch (data.kind) {
    case 'output': return supports(data.device, 'supply', data.channel)
      && (!(data.enabled || data.configureOnly) || ((data.useInput || within(data.voltage, 0, outputLimits.supply.voltage))
        && within(data.limit, 0, outputLimits.supply.current)));
    case 'switchOutput': return supports(data.device, 'supply', data.channel)
      || supports(data.device, 'generator', data.channel);
    case 'measure': return has(data.device, 'dmm') && channelNames.some((name) => name === data.channel)
      && (!data.source || (data.mode && data.mode !== '直流电压') || supports(data.source, 'supply', data.channel))
      && (!data.mode || Object.hasOwn(measurements, data.mode))
      && (data.mode !== '直流电流' || data.loadOhms === undefined
        || (supports(data.source, 'supply', data.channel) && Number.isFinite(data.loadOhms) && data.loadOhms > 0))
      && (data.single || (within(data.seconds, 0.1, 120) && within(data.interval, 100, 10000) && data.interval <= data.seconds * 1000));
    case 'iterate':
      if (data.sequence === 'list') {
        if (data.list.length > 4000) return false;
        const values = iterationValues(data);
        return values.length > 0 && values.length <= 200 && values.every(Number.isFinite);
      }
      if (!Number.isInteger(data.points) || !within(data.points, data.sequence === 'count' ? 1 : 2, 200)) return false;
      return data.sequence === 'count' || (Number.isFinite(data.start) && Number.isFinite(data.stop)
        && (data.sequence !== 'log' || (data.start > 0 && data.stop > 0)) && iterationValues(data).every(Number.isFinite));
    case 'frequency': return within(data.start, 1, outputLimits.generator.frequency * 1000)
      && within(data.stop, data.start, outputLimits.generator.frequency * 1000) && data.stop > data.start
      && Number.isInteger(data.points) && within(data.points, 2, 200);
    case 'generator': return supports(data.device, 'generator', data.channel)
      && (!(data.enabled || data.configureOnly) || (within(data.amplitude, 0.01, outputLimits.generator.amplitude)
        && (data.useInput || data.frequencyMode === 'scan' || within(data.frequency, 1, outputLimits.generator.frequency * 1000))));
    case 'capture': return channelNames.some((name) => name === data.channel)
      && (!data.generator || supports(data.generator, 'generator', data.channel))
      && supports(data.device, 'scope', data.input) && supports(data.device, 'scope', data.output) && data.input !== data.output;
    case 'parameter': return Number.isFinite(data.min) && Number.isFinite(data.max) && within(data.value, data.min, data.max);
    case 'filter': return Number.isInteger(data.size) && within(data.size, 1, 101);
    case 'replay': return !!data.recordId && Number.isInteger(data.column) && data.column >= 0;
    case 'action': return validAction(data, devices);
    case 'check': return Number.isFinite(data.min) && Number.isFinite(data.max)
      && (data.test === 'tolerance' ? data.max >= 0 : data.test === 'greater' || data.test === 'less' || data.min <= data.max);
    case 'wait': return within(data.ms, 0, 60000);
    case 'scpi': return data.link ? validLink(data, devices.find(d=>d.id===data.device)) : has(data.device) && !!data.command.trim();
    default: return true;
  }
}

export function workflowRunIssue(flow: Workflow, devices: Device[], nodeIssues?: ReadonlyMap<string, MessageKey>):
  { reason: MessageKey; node?: string } | undefined {
  if (flow.timeoutSeconds !== undefined && (!Number.isInteger(flow.timeoutSeconds) || !within(flow.timeoutSeconds, 0, 86400)))
    return { reason: '运行时限应为 0 到 86400 秒的整数。' };
  const byId = new Map(flow.nodes.map((node) => [node.id, node]));
  // 连线编辑时即时查环。运行前先校验端口，执行路径的循环由下方遍历一次判断。
  for (const edge of flow.edges) {
    const reason = connectionPortIssue(edge, byId.get(edge.source)?.data, byId.get(edge.target)?.data);
    if (reason) return { reason, node: byId.has(edge.target) ? edge.target : edge.source };
  }
  const issues = nodeIssues ?? workflowNodeIssues(flow, devices);
  const firstIssue = issues.entries().next().value;
  const start = flow.nodes.find((node) => node.data.kind === 'start');
  if (!start || !flow.nodes.some((node) => node.data.kind === 'end')) return { reason: '请连接开始和结束节点。' };
  const outgoing = indexWorkflowEdges(flow.edges);
  for (const [node, edges] of outgoing) {
    const data = byId.get(node)?.data;
    const defaultHandle = data && isDecision(data.kind) ? 'next' : '';
    // 旧版判定节点没有显式通过端口，两种写法都指向同一个执行出口。
    if (new Set(edges.map(({ sourceHandle }) => sourceHandle || defaultHandle)).size !== edges.length)
      return { reason: '每个执行输出只能连接一条执行线。', node };
  }
  const visited = new Set<string>();
  const pending = new Set<string>();
  const paths = new Set<string>();
  const loopReason = '请连接每轮和遍历完成端，并用本轮结束节点结束循环。';
  let failure: { reason: MessageKey; node: string } | undefined;
  function fail(node: string, reason: MessageKey) {
    failure = { node, reason: issues.get(node) ?? reason };
    return false;
  }
  function visit(id: string, scanning: boolean): boolean {
    // A shared node may be reachable both inside and outside a scan, with different valid exits.
    if (pending.has(id)) return fail(id, '这条执行连线会形成循环。');
    const state = id + (scanning ? ':scan' : ':normal');
    if (paths.has(state)) return true;
    const node = byId.get(id);
    if (!node) return fail(id, '请连接所有节点，每条路径都需到达结束。');
    const edges = outgoing.get(id) ?? [];
    const kind = node.data.kind;
    if (kind === 'end' || kind === 'nextPoint') {
      if (edges.length || scanning !== (kind === 'nextPoint')) return fail(id, loopReason);
    } else if (isLoop(kind)) {
      if (scanning || edges.length !== 2 || !edges.some((edge) => edge.sourceHandle === 'each')
        || !edges.some((edge) => edge.sourceHandle === 'done')) return fail(id, loopReason);
    } else if (!edges.some((edge) => edge.sourceHandle !== 'fail')) return fail(id, '请连接执行输出。');
    if (node.data.kind === 'generator' && (node.data.enabled || node.data.configureOnly) && !node.data.useInput
      && node.data.frequencyMode === 'scan' && !scanning) return fail(id, '扫描频率只能在遍历的每轮路径中使用。');
    pending.add(id);
    if (!edges.every((edge) => visit(edge.target, isLoop(kind) ? edge.sourceHandle === 'each' : scanning))) return false;
    pending.delete(id);
    paths.add(state);
    visited.add(id);
    return true;
  }
  if (!visit(start.id, false)) return failure;
  if (firstIssue) return { reason: firstIssue[1], node: firstIssue[0] };
  if (visited.size !== flow.nodes.length) {
    return { reason: '此节点未接入执行路径。', node: flow.nodes.find(({ id }) => !visited.has(id))?.id };
  }
}

export function workflowIssue(flow: Workflow, devices: Device[]): MessageKey | undefined {
  return workflowRunIssue(flow, devices)?.reason;
}
