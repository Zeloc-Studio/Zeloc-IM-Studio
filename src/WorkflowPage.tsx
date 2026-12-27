import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import {
  Background, BackgroundVariant, BaseEdge, Controls, getViewportForBounds, Handle, MarkerType, Position, ReactFlow, ViewportPortal, useUpdateNodeInternals,
} from '@xyflow/react';
import type { Connection, Edge, EdgeProps, Node, NodeProps, OnConnectEnd, OnNodesChange, ReactFlowInstance } from '@xyflow/react';
import { Activity, Bug, Cable, ChartNoAxesCombined, Check, CircleStop, Clock, GitBranch, LayoutGrid, Play, Plus, Puzzle, Radio, Repeat2, Save, SquareFunction, StepForward, Terminal, Trash2, Waves, Zap } from 'lucide-react';
import '@xyflow/react/dist/style.css';
import './workflow.css';
import { useAppearance, workflowColor, workflowCss } from './appearance';
import { translate, useLanguage } from './i18n';
import type { MessageKey } from './i18n';
import { bindInstruments, instrumentSlots } from './workflowBindings';
import { defaultDevices as demoDevices } from './defaultDevices';
import { kindLabel, downloadFile, makeId, timeLabel } from './model';
import type { Device } from './model';
import { bodeTemplate, createWorkflow, createStabilityWorkflow, ivTemplate, dataInput, dataOutput, dataPort, dataPortLabels, isDataEdge, isLoop, secondInput,
  nodeLabels, replaceWorkflowEdge, workflowNodeHeight, workflowNodeReversed, workflowNodeWidth,
  workflowConnectionIssue, workflowRunIssue, workflowNodeIssues } from './workflow';
import type { NodeData, NodeKind, Workflow } from './workflow';
import { routeWorkflowEdges, tidyWorkflow, workflowPlacements, workflowPorts, workflowPortY } from './workflowLayout';
import type { SampleTable } from './analysis';
import { workflowPalette, createPresetNode, appendPresetNode, matchingPort, nodeTaskLabel, sourceChoices } from './workflowPalette';
import { actionFeature } from './workflowActions';
import { virtualWorkflowIssue } from './workflowVirtual';
import { mathNodeExtension, nodeFromExtension } from './extensions';
import type { ExtensionFor } from './extensions';
import type { WorkflowRun } from './workflowRunner';
import type { useWorkflowSession } from './useWorkflowSession';
import { WorkflowFields } from './WorkflowFields';
import { WorkflowSequenceEditor } from './WorkflowSequenceEditor';
import { WorkflowCapabilityInfo } from './WorkflowCapabilityInfo';
import { WorkflowNodeResult, WorkflowResults } from './WorkflowResults';
import { Dialog } from './Dialog';
import { ConfigActions } from './ConfigActions';
import { runRecord } from './records';
import type { LabRecord } from './records';
import { StatusLog } from './StatusLog';
import { useAiWorkflowRuns } from './useAiWorkflowRuns';

const icons = { action: Cable, parameter: SquareFunction, filter: Waves, combine: SquareFunction, summary: ChartNoAxesCombined,
  replay: Repeat2, publish: ChartNoAxesCombined, start: Play, end: CircleStop, output: Zap, wait: Clock, measure: Activity, check: GitBranch,
  frequency: Repeat2, nextPoint: Repeat2, generator: Radio, capture: Waves, math: SquareFunction,
  response: ChartNoAxesCombined, fft: ChartNoAxesCombined, scpi: Terminal, save: Save,
  iterate: Repeat2, statistics: ChartNoAxesCombined, branch: GitBranch, log: Terminal, switchOutput: Zap };

function controlLabel(handle?: string | null): MessageKey {
  switch (handle) {
    case 'next': return '通过';
    case 'fail': return '失败';
    case 'each': return '每轮';
    case 'done': return '遍历完成';
    default: return '执行输出';
  }
}

type CanvasNode = Node<{ step: NodeData; summary: string; reverse: boolean; title: string; group?: string; issue?: string; waveformInfo?: string;
  state?: 'active' | 'done' | 'failed'; breakpoint?: boolean }, 'step'>;
type CanvasEdge = Edge<{ points: CanvasNode['position'][] }, 'routed'>;
type CanvasLayout = Pick<CanvasNode, 'measured' | 'dragging'> & { position?: CanvasNode['position'] };

function StepCard({ id, data }: NodeProps<CanvasNode>) {
  const { t } = useLanguage();
  const kind = data.step.kind;
  const Icon = icons[kind];
  const source = data.reverse ? Position.Left : Position.Right;
  const target = data.reverse ? Position.Right : Position.Left;
  const { inputs, outputs } = workflowPorts(data.step);
  const portShape = [...inputs, '|', ...outputs].join(',');
  const updateInternals = useUpdateNodeInternals();
  useEffect(() => updateInternals(id), [id, kind, data.reverse, portShape, updateInternals]);
  function portLabel(handle: string | undefined, index: number, type: 'target' | 'source') {
    const port = dataPort(handle);
    const position = type === 'source' ? source : target;
    const label = t(port ? dataPortLabels[port] : handle ? controlLabel(handle) : '执行');
    const purpose = t(port ? type === 'source' ? '数据输出' : '数据输入' : type === 'source' ? '执行输出' : '执行输入');
    const title = [label, purpose, port && data.waveformInfo].filter(Boolean).join(' · ');
    const className = port ? 'workflow-data-port' : handle === 'fail' ? 'workflow-fail-handle' : handle === 'done' ? 'workflow-done-handle' : undefined;
    return <div key={type + (handle ?? '')}>
      <Handle type={type} position={position} id={handle} className={className} style={{ top: workflowPortY(index) - 1 }} title={title} />
      <span className="workflow-port-label" data-side={position} data-port={port ?? handle ?? 'control'}
        style={{ top: workflowPortY(index) - 1 }} title={title}>{label}</span>
    </div>;
  }
  return <article className="workflow-node" data-kind={kind} data-state={data.state} data-node-group={nodeGroup(kind)} data-issue={!!data.issue}
    style={{ width: workflowNodeWidth, height: workflowNodeHeight }} title={data.issue}>
    <div className="workflow-node-title"><Icon size={15} /><strong className="ellipsis" title={data.title}>{data.title}</strong>
      {data.breakpoint && <span className="workflow-breakpoint" title={t('断点')} aria-label={t('断点')} />}
      {data.state === 'done' && <Check size={12} className="workflow-node-check" />}
    </div>
    {(data.summary || data.group) && <p className="mono ellipsis" title={[data.summary, data.group].filter(Boolean).join(' · ')}>
      {[data.summary, data.group].filter(Boolean).join(' · ')}
    </p>}
    {inputs.map((handle, i) => portLabel(handle, i, 'target'))}
    {outputs.map((handle, i) => portLabel(handle, i, 'source'))}
  </article>;
}

function RoutedEdge({ id, data, style, markerEnd, interactionWidth }: EdgeProps<CanvasEdge>) {
  if (!data?.points.length) return null;
  const path = data.points.map(({ x, y }, index) => (index ? 'L' : 'M') + x + ',' + y).join(' ');
  return <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} interactionWidth={interactionWidth} />;
}

const nodeTypes = { step: StepCard };
const edgeTypes = { routed: RoutedEdge };
const fitViewOptions = { padding: '6%', maxZoom: 1.04 } as const;

function nodeGroup(kind: NodeKind) {
  if (['output', 'generator', 'switchOutput', 'measure', 'capture', 'scpi', 'action'].includes(kind)) return 'instrument';
  if (['math', 'statistics', 'response', 'fft', 'check', 'filter', 'combine', 'summary'].includes(kind)) return 'analysis';
  return 'flow';
}

export function WorkflowPage({ devices, workflowTables, workflows, save, results, selectedFlow, chooseFlow, localSession, nodeExtensions, saveRecord,
  importConfig, exportConfig, initialNode, onInitialNodeOpened, followAi, aiView, onAiViewOpened }: {
  workflowTables?: SampleTable[];
  devices: Device[]; workflows: Workflow[]; save: (flow: Workflow) => void;
  results: Record<string, WorkflowRun>; selectedFlow: string; chooseFlow: (id: string) => void;
  localSession: ReturnType<typeof useWorkflowSession>;
  nodeExtensions: ExtensionFor<'workflow'>[];
  saveRecord: (record: LabRecord) => void;
  importConfig: (contents: string) => string | undefined;
  exportConfig: (flow: Workflow) => void;
  initialNode?: string;
  onInitialNodeOpened: () => void;
  followAi: boolean;
  aiView?: { node?: string; results: boolean };
  onAiViewOpened: () => void;
}) {
  const { t } = useLanguage();
  const appearance = useAppearance();
  const colors = useMemo(() => workflowCss(appearance), [appearance]);
  const gridId = useId();
  const [selectedAiRun, setSelectedAiRun] = useState<string>();
  const [selectedNode, setSelectedNode] = useState(initialNode);
  useEffect(() => {
    if (initialNode) onInitialNodeOpened();
  }, [initialNode, onInitialNodeOpened]);
  const [selectedEdge, setSelectedEdge] = useState<string>();
  const [resultsOpen, setResultsOpen] = useState(false);
  const [resultNode, setResultNode] = useState<string>();
  const [canvasLayout, setCanvasLayout] = useState<Record<string, CanvasLayout>>({});
  const canvas = useRef<ReactFlowInstance<CanvasNode, CanvasEdge>>(null);
  const graph = useRef<HTMLElement>(null);
  const revealAdded = useRef<string>(undefined);
  const [connectionNotice, setConnectionNotice] = useState<MessageKey>();
  const [runAttempted, setRunAttempted] = useState(false);
  const [bindings, setBindings] = useState<Map<string, string>>();
  const [consent, setConsent] = useState<string>();
  const [confirmRun, setConfirmRun] = useState<'normal' | 'debug'>();
  const [nodeSearch, setNodeSearch] = useState('');
  const [afterLoop, setAfterLoop] = useState<string>();
  const [newFlowOpen, setNewFlowOpen] = useState(false);
  const [newFrom, setNewFrom] = useState<{ source: string; handle: string | null; x: number; y: number }>();
  useEffect(() => {
    if (!aiView) return;
    setSelectedAiRun(undefined);
    setAfterLoop(undefined);
    setSelectedNode(aiView.node);
    setSelectedEdge(undefined);
    setRunAttempted(false);
    setResultNode(undefined);
    setResultsOpen(aiView.results);
    onAiViewOpened();
  }, [aiView, onAiViewOpened]);
  const ai = useAiWorkflowRuns(selectedAiRun);
  const viewingAi = selectedAiRun !== undefined;
  const localFlow = workflows.find(({ id }) => id === selectedFlow) ?? workflows[0];
  const flow = viewingAi ? ai.selected?.flow : localFlow;
  // 首帧就用规整后的坐标适配视野。只在切换画布时重算，编辑参数、运行刷新不移动节点。
  const canvasKey = flow && (viewingAi ? 'ai:' + selectedAiRun : 'local:' + flow.id);
  const openingLayout = () => ({ key: canvasKey, placements: flow && workflowPlacements(flow) });
  const [opened, setOpened] = useState(openingLayout);
  if (opened.key !== canvasKey) {
    setOpened(openingLayout());
    setCanvasLayout({});
  }
  const canvasFlow = useMemo(() => flow && opened.placements ? tidyWorkflow(flow, opened.placements) : flow,
    [flow, opened.placements]);
  const { session } = localSession;
  const sameEnvironment = (result?: WorkflowRun) => result?.physical === !localSession.enabled;
  const run = viewingAi ? ai.selected?.result : !localSession.sequenceState && session?.flowId === flow?.id
    && sameEnvironment(session?.run) ? session?.run : undefined;
  const running = run?.status === 'running';
  const activeRun = running && (viewingAi || session?.source !== 'ai' || followAi) ? run : undefined;
  const previous = flow && !viewingAi ? results[flow.id] : undefined;
  const displayedRun = (running ? activeRun : run) ?? (sameEnvironment(previous) ? previous : undefined);
  const incomingEdge = activeRun?.incomingEdge;
  const localRunning = session?.run.status === 'running';
  const editingDisabled = running || viewingAi || localRunning && !!localSession.sequenceState;
  const panelDevices = viewingAi ? demoDevices : devices;
  const step = flow?.nodes.find((item) => item.id === selectedNode);
  const atLoopExit = !!step && isLoop(step.data.kind) && afterLoop === step.id;
  const edge = flow?.edges.find((item) => item.id === selectedEdge);
  const { issues, issue } = useMemo(() => {
    const issues = flow && !viewingAi ? workflowNodeIssues(flow, devices) : new Map<string, MessageKey>();
    if (flow && localSession.enabled && !viewingAi) {
      for (const { id, data } of flow.nodes) {
        if (data.kind === 'replay' && !workflowTables?.some(table => table.id === data.recordId && data.column < table.columns.length))
          issues.set(id, '请重新选择有效记录和连续的数值列。');
      }
    }
    const issue = flow && !viewingAi
      ? workflowRunIssue(flow, devices, issues) ?? (localSession.enabled ? virtualWorkflowIssue(flow, devices) : undefined) : undefined;
    if (issue?.node) issues.set(issue.node, issue.reason);
    return { issues, issue };
  }, [flow, devices, viewingAi, localSession.enabled, workflowTables]);
  const physical = !viewingAi && !localSession.enabled;
  const online = physical && !localRunning ? devices.filter(d => localSession.connected(d)) : [];
  // 正常编辑期间只查看连接列表，按下运行或确认时再逐点核验整条扫描序列。
  const review = physical && flow && !issue && !localRunning && (runAttempted || confirmRun) ? localSession.review(flow) : undefined;
  const plan = review?.plan;
  const runBlock = issue ?? (review?.error ? { reason: '实机预检未通过' as const, node: review.node }
    : localRunning ? { reason: '另一个工作流正在运行。' } as const : undefined);
  const failure = physical && run?.physical && run.status === 'failed' && [...run.log].reverse()
    .find(item => !['实机运行结束，已完成收尾检查。', '受管操作已完成收尾，请另行核对通用写入的实际状态。'].includes(item.text.key));
  const problemNode = runBlock && 'node' in runBlock ? flow?.nodes.find(({ id }) => id === runBlock.node) : undefined;
  const edgesByRoute = useMemo(() => {
    const preview = new Map(Object.entries(canvasLayout).flatMap(([id, layout]) => layout.position ? [[id, layout.position] as const] : []));
    return canvasFlow && routeWorkflowEdges(canvasFlow, preview);
  }, [canvasFlow, canvasLayout]);
  const labelFor = (item: Workflow) => item.name || t(item.template ?? '未命名工作流');
  const filterText = nodeSearch.trim().toLowerCase();
  const available = physical ? [...online, ...devices.filter(d => !online.some(d2 => d2.kind === d.kind))] : devices;
  const groupsInPalette = useMemo(() => {
    const groups = new Map<MessageKey, typeof workflowPalette[number][]>();
    for (const item of workflowPalette) {
      const labels = [item.group, item.label, nodeLabels[item.kind]];
      const matches = [...labels, ...labels.map(key => translate('en', key)), item.id, item.keywords].join(' ').toLowerCase();
      if (!matches.includes(filterText)) continue;
      const entries = groups.get(item.group) ?? [];
      entries.push(item);
      groups.set(item.group, entries);
    }
    return groups;
  }, [filterText]);
  const visibleExtensions = nodeExtensions.filter(({ name }) => name.toLowerCase().includes(filterText)
    || (filterText && ['扩展节点', '高级与扩展', 'plugins', 'extensions'].some(value => value.includes(filterText))));
  const fromStep = newFrom && flow?.nodes.find(node => node.id === newFrom.source);
  const insertionPort = dataPort(newFrom?.handle);
  const suggested = fromStep ? workflowPalette.flatMap(entry => {
    if (physical && entry.simulationOnly) return [];
    const target = createPresetNode(entry.id, available, fromStep.data, insertionPort);
    const linked = newFrom?.handle !== 'done' && matchingPort(fromStep.data, target, physical);
    if (insertionPort && linked !== insertionPort) return [];
    return [{ entry, linked }];
  }).sort((a,b) => Number(!!b.linked) - Number(!!a.linked)) : [];
  const sources = useMemo(() => step && flow ? sourceChoices(flow, step, physical) : [], [flow, step, physical]);
  const edges = useMemo<CanvasEdge[]>(() => (flow?.edges ?? []).map((item) => {
    const selected = item.id === selectedEdge;
    const port = dataPort(item.sourceHandle);
    const data = !!port;
    const live = item.id === incomingEdge || (data && activeRun?.active === item.target);
    const branch = data ? 'analysis' : item.sourceHandle === 'fail' ? 'failure' : item.sourceHandle === 'done' || item.sourceHandle === 'next' ? 'success' : 'edge';
    const color = workflowColor(appearance, live && !data && branch !== 'failure' ? 'running' : selected && !live ? 'selection' : branch);
    return {
      ...item, selected, type: 'routed', data: { points: edgesByRoute?.get(item.id) ?? [] },
      className: [live && 'workflow-edge-live', data && 'workflow-edge-data'].filter(Boolean).join(' '), style: { stroke: color },
      markerEnd: { type: MarkerType.ArrowClosed, color },
      ariaLabel: port ? t(dataPortLabels[port]) : item.sourceHandle ? t(controlLabel(item.sourceHandle)) : t('执行'),
    };
  }), [flow?.edges, edgesByRoute, selectedEdge, incomingEdge, activeRun?.active, appearance, t]);

  useEffect(() => {
    const instance = canvas.current;
    if (!flow || !instance) return;
    const added = flow.nodes.find(({ id }) => id === revealAdded.current);
    if (!added || !graph.current) return;
    revealAdded.current = undefined;
    const { x, y, zoom } = instance.getViewport();
    const left = added.position.x * zoom + x;
    const top = added.position.y * zoom + y;
    if (left < 8 || top < 8 || left + workflowNodeWidth * zoom > graph.current.clientWidth - 8
      || top + workflowNodeHeight * zoom > graph.current.clientHeight - 8) {
      void instance.setCenter(added.position.x + workflowNodeWidth / 2, added.position.y + workflowNodeHeight / 2,
        { zoom, duration: 180 });
    }
  }, [flow]);

  function selectFlow(id: string) {
    if (id.startsWith('ai:')) setSelectedAiRun(id.slice(3));
    else {
      setSelectedAiRun(undefined);
      chooseFlow(id);
      setAfterLoop(undefined);
    }
    setSelectedNode(undefined);
    setSelectedEdge(undefined);
    setNewFrom(undefined);
    setConnectionNotice(undefined);
    setRunAttempted(false);
    revealAdded.current = undefined;
  }

  function saveLayout(updated: Workflow) {
    // 仅在用户主动改变布局时提交所见坐标，之后以手动布局为准。
    setOpened({ key: canvasKey, placements: undefined });
    save(updated);
  }

  const updateCanvas: OnNodesChange<CanvasNode> = (changes) => {
    const selected = changes.getByType('select').find((item) => item.selected);
    if (selected) { setSelectedNode(selected.id); setSelectedEdge(undefined); }
    const dimensions = changes.getByType('dimensions').filter((item) => item.dimensions);
    const positions = editingDisabled ? [] : changes.getByType('position');
    if (!dimensions.length && !positions.length) return;
    setCanvasLayout((current) => {
      const next = { ...current };
      for (const { id, dimensions: measured } of dimensions) next[id] = { ...next[id], measured };
      for (const { id, position, dragging } of positions) {
        next[id] = { ...next[id], position: dragging ? position : undefined, dragging };
      }
      return next;
    });
    // Keep drag previews local and persist only settled positions.
    const settled = new Map(positions.filter(({ position, dragging }) => position && !dragging)
      .map(({ id, position }) => [id, position!]));
    if (canvasFlow && settled.size) {
      saveLayout({ ...canvasFlow, nodes: canvasFlow.nodes.map((node) => {
        const position = settled.get(node.id);
        return position ? { ...node, position } : node;
      }) });
    }
  };

  function add(presetId: string, extension?: ExtensionFor<'workflow'>, fromPort = false) {
    if (!canvasFlow || editingDisabled || (fromPort && !fromStep)) return;
    const anchor = fromPort ? fromStep : step;
    const bounds = graph.current?.getBoundingClientRect();
    const center = bounds && canvas.current?.screenToFlowPosition({ x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 });
    const position = fromPort && newFrom ? { x: newFrom.x, y: newFrom.y }
      : center && { x: center.x - workflowNodeWidth / 2, y: center.y - workflowNodeHeight / 2 };
    const handle = fromPort ? newFrom?.handle : atLoopExit ? 'done' : undefined;
    const data = extension ? nodeFromExtension(extension.contribution, available)
      : createPresetNode(presetId, available, handle === 'done' ? undefined : anchor?.data, fromPort ? insertionPort : undefined);
    const added = appendPresetNode(canvasFlow, data, extension?.name, anchor?.id,
      fromPort || !anchor ? position : undefined, handle, physical);
    revealAdded.current = added.id;
    saveLayout(added.flow);
    setSelectedNode(added.id);
    setAfterLoop(undefined);
    setSelectedEdge(undefined);
    setConnectionNotice(undefined);
    setNewFrom(undefined);
  }

  function tidy() {
    if (!flow || editingDisabled) return;
    setNewFrom(undefined);
    setConnectionNotice(undefined);
    const tidied = tidyWorkflow(flow);
    saveLayout(tidied);
    const bounds = graph.current;
    if (!bounds || !tidied.nodes.length) return;
    const positions = tidied.nodes.map(({ position }) => position);
    const left = Math.min(...positions.map(({ x }) => x));
    const top = Math.min(...positions.map(({ y }) => y));
    const right = Math.max(...positions.map(({ x }) => x + workflowNodeWidth));
    const bottom = Math.max(...positions.map(({ y }) => y + workflowNodeHeight));
    const viewport = getViewportForBounds({ x: left, y: top, width: right - left, height: bottom - top },
      bounds.clientWidth, bounds.clientHeight, 0.2, fitViewOptions.maxZoom, fitViewOptions.padding);
    void canvas.current?.setViewport(viewport, { duration: 220 });
  }

  function runFlow(debug = false) {
    if (!flow) return;
    if (viewingAi && selectedAiRun) {
      if (running) void ai.stop(selectedAiRun);
    } else if (running) localSession.stop();
    else if (runBlock || (physical && localSession.review(flow).error)) {
      setRunAttempted(true);
      if (problemNode) locateNode(problemNode.id);
    } else {
      setRunAttempted(false);
      localSession.clearError();
      setConsent(undefined);
      setConfirmRun(debug ? 'debug' : 'normal');
    }
  }

  function exportMathNode() {
    if (step?.data.kind !== 'math') return;
    const extension = mathNodeExtension(step.title?.trim() || t(nodeLabels.math), step.data);
    downloadFile(extension.id + '.json', JSON.stringify(extension, null, 2), 'application/json;charset=utf-8');
  }

  function connect(connection: Connection) {
    if (!flow || editingDisabled || !connection.source || !connection.target) return;
    const invalid = workflowConnectionIssue(flow, connection);
    setConnectionNotice(invalid);
    if (invalid) return;
    save({ ...flow, edges: [...replaceWorkflowEdge(flow, connection), { id: makeId(), ...connection }],
      nodes: connection.sourceHandle === 'number' ? flow.nodes.map((node) =>
        node.id === connection.target && (node.data.kind === 'output' || node.data.kind === 'generator')
          ? { ...node, data: { ...node.data, useInput: true } } : node) : flow.nodes });
    setSelectedEdge(undefined);
  }

  const finishConnection: OnConnectEnd = (event, state) => {
    if (!flow || editingDisabled || state.isValid) return;
    if (state.toNode && state.fromNode) {
      const source = state.fromHandle.type === 'source' ? state.fromNode : state.toNode;
      const target = source === state.fromNode ? state.toNode : state.fromNode;
      const sourceHandle = source === state.fromNode ? state.fromHandle.id : state.toHandle?.id;
      const targetHandle = source === state.fromNode ? state.toHandle?.id : state.fromHandle.id;
      setConnectionNotice(workflowConnectionIssue(flow, { source: source.id, target: target.id, sourceHandle, targetHandle }));
      return;
    }
    if (state.fromHandle?.type !== 'source' || !state.fromNode || !(event.target instanceof Element)
      || !event.target.closest('.react-flow__pane') || event.target.closest('.react-flow__node, .react-flow__edge, .react-flow__controls')
      || !canvas.current) return;
    const point = 'changedTouches' in event ? event.changedTouches[0] : event;
    if (!point) return;
    const position = canvas.current.screenToFlowPosition({ x: point.clientX, y: point.clientY });
    setNewFrom({ source: state.fromNode.id, handle: state.fromHandle.id ?? null, ...position });
  };

  function locateNode(id: string) {
    const node = canvasFlow?.nodes.find((item) => item.id === id);
    if (!node) return;
    setSelectedNode(id);
    setSelectedEdge(undefined);
    if (canvas.current) void canvas.current.setCenter(node.position.x + workflowNodeWidth / 2, node.position.y + workflowNodeHeight / 2,
      { zoom: canvas.current.getZoom(), duration: 180 });
  }

  const groups = new Map<string, NonNullable<typeof flow>['nodes']>();
  for (const node of canvasFlow?.nodes ?? []) {
    if (node.group) groups.set(node.group, [...(groups.get(node.group) ?? []), node]);
  }
  const latestCaptures = useMemo(() => new Map(Object.values(displayedRun?.captures ?? {}).map((frame) => [frame.node, frame])),
    [displayedRun?.captures]);
  function waveformInfo(id: string) {
    const source = flow?.edges.find((edge) => edge.target === id && edge.sourceHandle === 'waveform')?.source ?? id;
    const frame = latestCaptures.get(source);
    if (frame) return [frame.input + '/' + frame.output + ' (V)', frame.reference.length + ' pts',
      'Δt ' + (frame.intervalSeconds * 1e6).toPrecision(5) + ' µs'].join(' · ');
  }

  function removeStep() {
    if (!flow || !step || editingDisabled || step.data.kind === 'start' || step.data.kind === 'end') return;
    const outgoing = flow.edges.filter((item) => item.source === step.id && !isDataEdge(item));
    const edges = flow.edges.filter((item) => item.source !== step.id && item.target !== step.id);
    if (outgoing.length === 1) {
      for (const incoming of flow.edges.filter((item) => item.target === step.id && !isDataEdge(item))) {
        edges.push({ ...incoming, target: outgoing[0].target, targetHandle: outgoing[0].targetHandle });
      }
    }
    save({ ...flow, nodes: flow.nodes.filter((item) => item.id !== step.id), edges });
    setCanvasLayout((current) => {
      const next = { ...current };
      delete next[step.id];
      return next;
    });
    setSelectedNode(undefined);
  }

  function removeEdge() {
    if (!flow || !edge || editingDisabled) return;
    save({ ...flow, edges: flow.edges.filter((item) => item.id !== edge.id) });
    setSelectedEdge(undefined);
  }

  function deleteSelection(event: KeyboardEvent<HTMLElement>) {
    if ((event.key !== 'Delete' && event.key !== 'Backspace') || event.defaultPrevented || event.repeat || event.nativeEvent.isComposing
      || editingDisabled || !(event.target instanceof Element)
      || event.target.closest('input, textarea, select, [contenteditable], dialog') || (!step && !edge)) return;
    event.preventDefault();
    if (edge) removeEdge();
    else removeStep();
  }

  function canvasKeys(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape' && event.target instanceof Element && event.target.closest('.workflow-graph')) {
      setSelectedNode(undefined);
      setSelectedEdge(undefined);
      setNewFrom(undefined);
    } else deleteSelection(event);
  }

  function summary(data: NodeData): string {
    const model = (id: string) => panelDevices.find((item) => item.id === id)?.model ?? t('选择仪器');
    switch (data.kind) {
      case 'action': {
        const feature = actionFeature(data, panelDevices.find(d => d.id === data.device));
        return model(data.device) + ' · ' + data.channel + (feature ? ' · ' + (feature.field || t(feature.label)) : '')
          + (data.operation === 'set' ? ' · ' + data.value + ' ' + (feature?.unit ?? '')
            : data.operation === 'until' ? ' · ' + data.min + '–' + data.max + ' ' + (feature?.unit ?? '') + ' / ' + data.timeout + ' ms' : '');
      }
      case 'parameter': return [data.name, data.value, data.unit].filter(item => item !== '').join(' ');
      case 'replay': return workflowTables?.find(table => table.id === data.recordId)?.columns[data.column] ?? t('请选择记录');
      case 'summary': return t(({ mean: '平均值', min: '最小值', max: '最大值', span: '峰峰值', bandwidth: '低通带宽' } as const)[data.operation]);
      case 'publish': return data.name || t(dataPortLabels[data.mode]);
      case 'filter': return (data.operation === 'mean' ? t('移动平均') : t('中值滤波')) + ' · ' + data.size;
      case 'combine': return 'A ' + ({ add: '+', subtract: '−', multiply: '×', divide: '÷', and: '∧', or: '∨' })[data.operation] + ' B';
      case 'fft': return t(data.output === 'amplitude' ? '峰值幅度' : '峰值频率');
      case 'response': return t(data.output === 'frequency' ? '频率' : data.output === 'phase' ? '相位' : '增益');
      case 'statistics': return t(({ min: '最小值', max: '最大值', mean: '平均值', rms: '有效值',
        peak: '绝对峰值', span: '峰峰值', deviation: '最大绝对偏差' } as const)[data.operation]);
      case 'output': return model(data.device) + ' · ' + data.channel + (data.useInput ? ' · ' + t('引用数据连线')
        : data.enabled || data.configureOnly ? ' · ' + (data.voltage ?? '—') + ' V' : ' · ' + t('输出关闭'));
      case 'switchOutput': return model(data.device) + ' · ' + data.channel;
      case 'wait': return (data.ms ?? '—') + ' ms';
      case 'measure': return model(data.device) + ' · ' + t(data.mode ?? '直流电压')
        + (!physical && data.mode === '直流电流' && data.loadOhms !== undefined ? ' · ' + (data.loadOhms ?? '—') + ' Ω' : '')
        + (data.single ? '' : ' · ' + (data.seconds ?? '—') + ' s');
      case 'branch': return data.verdict ? t('计入测试结论') : '';
      case 'check':
        if (data.conditionOnly) return t('只输出条件') + ' · ' + summary({ ...data, conditionOnly: false });
        if (data.test === 'greater' || data.test === 'less') return data.test === 'greater' ? '> ' + (data.min ?? '—') : '< ' + (data.max ?? '—');
        if (data.test === 'tolerance') return (data.min ?? '—') + ' ± ' + (data.max ?? '—');
        return (data.min ?? '—') + ' – ' + (data.max ?? '—');
      case 'iterate': return t(data.sequence === 'count' ? '固定次数' : data.sequence === 'list' ? '数值列表' : data.sequence === 'linear' ? '线性' : '对数')
        + (data.sequence === 'list' ? ' · ' + data.list : ' · ' + (data.points ?? '—')
          + (data.sequence === 'count' ? '' : ' · ' + (data.start ?? '—') + '–' + (data.stop ?? '—') + ' ' + data.unit));
      case 'frequency': return (data.start ?? '—') + ' – ' + (data.stop ?? '—') + ' Hz';
      case 'generator': return model(data.device) + ' · ' + data.channel + ' · ' + (data.useInput ? t('引用数据连线') : !data.enabled && !data.configureOnly ? t('输出关闭')
        : data.frequencyMode === 'scan' ? t('当前扫描频点') : (data.frequency ?? '—') + ' Hz');
      case 'capture': return model(data.device) + ' · ' + data.input + '/' + data.output;
      case 'math': return data.expression.trim() + (data.mode === 'number' && data.unit ? ' · ' + data.unit : '');
      case 'scpi': return (data.device ? model(data.device) + ' · ' : '') + data.command;
      case 'log': return data.text;
      default: return '';
    }
  }

  function newFlow(template?: 'iv' | 'bode' | 'stability') {
    // 新模板优先采用已连接设备。已有模板只有在用户保存绑定时才更改仪器。
    const created = template === 'stability' ? createStabilityWorkflow(available) : createWorkflow(available, template);
    save(created);
    selectFlow(created.id);
    setNewFlowOpen(false);
  }

  return <main className="workflow-page" style={colors} onKeyDown={canvasKeys}>
    <header className="workflow-toolbar">
      <h1>{t('工作流')}</h1>
      <button type="button" className="button" disabled={localRunning} aria-haspopup="dialog"
        onClick={() => setNewFlowOpen(true)}><Plus size={15} />{t('新建工作流')}</button>
      {!viewingAi && <WorkflowSequenceEditor workflows={workflows} devices={devices} selectedId={localFlow?.id} session={localSession} />}
      {(localFlow || ai.runs.length > 0) && <select aria-label={t('选择工作流')}
        value={viewingAi ? 'ai:' + selectedAiRun : localFlow?.id ?? ''} disabled={!viewingAi && localRunning}
        onChange={(event) => selectFlow(event.target.value)}>
        {workflows.map((item) => <option value={item.id} key={item.id}>{labelFor(item)}</option>)}
        {ai.runs.length > 0 && <optgroup label={t('AI 运行记录')}>
          {ai.runs.map((item) => <option key={item.runId} value={'ai:' + item.runId}>
            {'AI · ' + t(item.template ?? '未命名工作流') + ' · ' + timeLabel(item.started)}
          </option>)}
        </optgroup>}
        {viewingAi && !ai.runs.some((item) => item.runId === selectedAiRun)
          && <option value={'ai:' + selectedAiRun}>{t('AI 运行记录')}</option>}
      </select>}
      {ai.enabled && <span className="workflow-ai-status" role="status">{ai.unavailable ? t('AI 模拟服务已断开')
        : t('AI 运行 · {count}', { count: ai.runs.length })}</span>}
      {!localRunning && <ConfigActions exportConfig={localFlow && !viewingAi ? () => exportConfig(localFlow) : undefined}
        importConfig={(contents) => { const id = importConfig(contents); if (id) selectFlow(id); }} />}
      {flow && <div className="workflow-run-actions">
        {physical && !localRunning && <button type="button" className="button" onClick={() => setBindings(new Map())}>
          <Cable size={15}/>{t('绑定仪器')}
        </button>}
        {!viewingAi && <button type="button" className="button" disabled={editingDisabled} onClick={tidy}
          title={t('打开时自动规整视图。点击重新规整并保存节点位置。')}>
          <LayoutGrid size={15} />{t('自动规整')}
        </button>}
        {(!viewingAi || running) && <button type="button" className={'button' + (running ? '' : ' primary')}
          disabled={viewingAi ? ai.unavailable : localSession.stopping || localRunning && !running} onClick={() => runFlow()}>
          {running ? <CircleStop size={15} /> : <Play size={15} />}{t(running ? localSession.stopping ? '正在停止并核对输出' : '停止工作流' : physical ? '实机运行' : '运行工作流')}
        </button>}
        {!viewingAi && !running && <button type="button" className="button" disabled={localRunning} onClick={() => runFlow(true)}>
          <Bug size={15} />{t('调试工作流')}
        </button>}
        {!viewingAi && running && !run?.paused && <button type="button" className="button"
          disabled={localSession.pausing || localSession.stopping} onClick={localSession.pause}>
          {t(localSession.pausing ? '等待当前操作结束后暂停' : '暂停工作流')}
        </button>}
        {!viewingAi && run?.paused && <>
          <button type="button" className="button" onClick={() => localSession.resume(true)}><StepForward size={15} />{t('单步执行')}</button>
          <button type="button" className="button primary" onClick={() => localSession.resume(false)}><Play size={15} />{t('继续运行')}</button>
        </>}
        <button type="button" className="button" aria-haspopup="dialog" aria-expanded={resultsOpen} onClick={() => { setResultNode(undefined); setResultsOpen(true); }}>
          <ChartNoAxesCombined size={15} />{t('运行结果')}
        </button>
        <StatusLog entries={localSession.sequenceState && !viewingAi && sameEnvironment(session?.run)
          ? session?.run.log ?? [] : displayedRun?.log ?? []} />
      </div>}
    </header>
    {activeRun?.paused && <p className="workflow-run-notice" data-paused role="status">
      {t('已暂停，等待执行节点。')} {activeRun.physical && t('暂停期间输出保持，60 秒后自动停止。')} <button type="button" className="text-button" onClick={() => activeRun.active && locateNode(activeRun.active)}>
        {t('定位当前节点')}
      </button>
    </p>}
    {!viewingAi && !running && runAttempted && runBlock && <div className="workflow-run-notice" role="alert">
      <strong>{t('无法运行工作流')}</strong>
      {problemNode && <button type="button" className="text-button" onClick={() => locateNode(problemNode.id)}>
        {problemNode.title ?? t(nodeTaskLabel(problemNode.data))}
      </button>}
      <span>{review?.error || t(runBlock.reason)}</span>
    </div>}
    {physical && failure && <div className="workflow-run-notice" role="alert"><strong>{t(failure.text.key)}</strong>
      <span>{failure.detail}</span></div>}
    {newFlowOpen && <Dialog title={t('新建工作流')} close={() => setNewFlowOpen(false)}>
      <div className="workflow-template-options">
        <button type="button" className="button primary" onClick={() => newFlow()}>{t('空白工作流')}</button>
        <button type="button" className="button" onClick={() => newFlow('stability')}>{t('电压稳定性')}</button>
        <button type="button" className="button" onClick={() => newFlow('iv')}>{t(ivTemplate)}</button>
        <button type="button" className="button" onClick={() => newFlow('bode')}>{t(bodeTemplate)}</button>
      </div>
    </Dialog>}
    {viewingAi && !flow && <p className="workflow-hint" role="status">{t('正在读取 AI 运行记录，或该记录已过期。')}</p>}
    {viewingAi && ai.stopFailed && running && <p className="form-error" role="status">{t('未能停止 AI 运行，请重试。')}</p>}
    {flow && canvasFlow && <>
      <div className="workflow-editor">
        <aside className="panel workflow-palette">
          <h2>{t('添加节点')}</h2>
          <input className="search" type="search" value={nodeSearch} placeholder={t('搜索节点')} aria-label={t('搜索节点')}
            onChange={(event) => setNodeSearch(event.target.value)} />
          <p className="workflow-palette-tip">{t('选中步骤后添加节点，可自动连接匹配的数据。')}</p>
          {step && isLoop(step.data.kind) && !editingDisabled && <select className="workflow-loop-target"
            aria-label={t('从端口添加节点')} value={atLoopExit ? 'done' : 'each'}
            onChange={event => setAfterLoop(event.target.value === 'done' ? step.id : undefined)}>
            <option value="each">{t('连接到循环内部')}</option>
            <option value="done">{t('连接到循环之后')}</option>
          </select>}
          {[...new Set([...groupsInPalette.keys(), ...(visibleExtensions.length ? ['高级与扩展' as const] : [])])].map(label => {
            const advanced = label === '高级与扩展';
            const presets = groupsInPalette.get(label) ?? [];
            return <details className="workflow-node-group" key={label + Boolean(filterText)} open={!advanced || !!filterText}>
              <summary>{t(label)}<span className="mono">{presets.length + (advanced ? visibleExtensions.length : 0)}</span></summary>
              {presets.map(entry => {
                const Icon = icons[entry.kind];
                const disabled = physical && entry.simulationOnly;
                const link = step && !atLoopExit && matchingPort(step.data, createPresetNode(entry.id, available, step.data), physical);
                return <button type="button" className="button" data-node-group={nodeGroup(entry.kind)} key={entry.id}
                  title={t(entry.hint) + (link ? ' · ' + t('将引用所选节点的输出。') : '')} data-preset={entry.id}
                  disabled={editingDisabled || disabled} onClick={() => add(entry.id)}>
                  <Icon size={14} /><span>{t(entry.label)}</span>
                  {link && <Cable size={13} className="workflow-link-hint" aria-label={t('自动连接数据')} />}
                  {disabled && <small>{t('仅限模拟')}</small>}
                </button>;
              })}
              {advanced && visibleExtensions.length > 0 && <>
                <h3>{t('扩展节点')}</h3>
                {visibleExtensions.map(extension => {
                  const data = nodeFromExtension(extension.contribution, available);
                  const scope = 'scope' in extension.contribution.node && extension.contribution.node.scope;
                  const disabled = physical && (scope === 'simulation' || data.kind === 'scpi' || data.kind === 'math' && data.mode === 'transfer');
                  return <button key={extension.id} type="button" className="button" data-node-group={nodeGroup(data.kind)}
                    title={extension.name} disabled={editingDisabled || disabled} onClick={() => add('', extension)}>
                    <Puzzle size={14} /><span className="ellipsis">{extension.name}</span>
                    {disabled && <small>{t('仅限模拟')}</small>}
                  </button>;
                })}
              </>}
            </details>;
          })}
          {!groupsInPalette.size && !visibleExtensions.length && <p className="muted">{t('没有匹配的节点')}</p>}
        </aside>
        <section className="workflow-graph" ref={graph} tabIndex={-1} aria-label={t('流程画布')}>
          <ReactFlow<CanvasNode, CanvasEdge> key={canvasKey} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
            onInit={(instance) => { canvas.current = instance; }}
            nodes={canvasFlow.nodes.map((item) => ({
              id: item.id, position: canvasLayout[item.id]?.position ?? item.position,
              measured: canvasLayout[item.id]?.measured, dragging: canvasLayout[item.id]?.dragging,
              type: 'step', selected: item.id === selectedNode,
              ariaLabel: item.title ?? t(nodeTaskLabel(item.data)),
              data: { step: item.data, title: item.title ?? t(nodeTaskLabel(item.data)), summary: summary(item.data), group: item.group,
                breakpoint: item.breakpoint,
                issue: issues.has(item.id) ? t(issues.get(item.id)!) : undefined, waveformInfo: waveformInfo(item.id),
                reverse: workflowNodeReversed(canvasFlow, item),
                state: activeRun?.active === item.id ? 'active' : displayedRun?.nodeDetails?.[item.id]?.failure || displayedRun?.failedChecks.includes(item.id)
                  ? 'failed' : displayedRun?.completed.includes(item.id) ? 'done' : undefined },
            }))}
            edges={edges}
            fitView fitViewOptions={fitViewOptions} minZoom={0.2} maxZoom={1.65}
            nodesDraggable={!editingDisabled} nodesConnectable={!editingDisabled} deleteKeyCode={null}
            ariaLabelConfig={{
              'controls.zoomIn.ariaLabel': t('放大画布'), 'controls.zoomOut.ariaLabel': t('缩小画布'),
              'controls.fitView.ariaLabel': t('适应画布'), 'controls.ariaLabel': t('流程画布'),
            }}
            onNodesChange={updateCanvas}
            onEdgesChange={(changes) => {
              const selected = changes.getByType('select').find((item) => item.selected);
              if (selected) { setSelectedEdge(selected.id); setSelectedNode(undefined); }
            }}
            onConnect={connect}
            onConnectStart={() => { setConnectionNotice(undefined); setNewFrom(undefined); }}
            onConnectEnd={finishConnection} onClickConnectEnd={finishConnection}
            isValidConnection={(connection) => !workflowConnectionIssue(flow, connection)}
            onNodeClick={(_, item) => { setSelectedNode(item.id); setSelectedEdge(undefined); graph.current?.focus({ preventScroll: true }); }}
            onEdgeClick={(_, item) => { setSelectedEdge(item.id); setSelectedNode(undefined); graph.current?.focus({ preventScroll: true }); }}
            onPaneClick={() => { setSelectedNode(undefined); setSelectedEdge(undefined); setNewFrom(undefined); }}
          >
            <Background id={gridId + '-dots'} color="var(--workflow-grid)" gap={19} size={1} />
            <Background id={gridId + '-major'} className="workflow-grid-major" variant={BackgroundVariant.Cross}
              color="var(--workflow-grid)" gap={95} size={7} lineWidth={0.8} />
            <ViewportPortal>{[...groups].map(([name, nodes]) => {
              const positions = nodes.map(({ id, position }) => ({ ...canvasLayout[id]?.position ?? position,
                height: canvasLayout[id]?.measured?.height ?? workflowNodeHeight }));
              const x = Math.min(...positions.map((point) => point.x)) - 12;
              const y = Math.min(...positions.map((point) => point.y)) - 23;
              const width = Math.max(...positions.map((point) => point.x + workflowNodeWidth)) - x + 12;
              const height = Math.max(...positions.map((point) => point.y + point.height)) - y + 12;
              return <div key={name} className="workflow-group-bounds" style={{ left: x, top: y, width, height }}><span>{name}</span></div>;
            })}</ViewportPortal>
            <Controls showInteractive={false} />
          </ReactFlow>
          {connectionNotice && <p className="workflow-connection-notice" role="status">{t(connectionNotice)}</p>}
          {newFrom && <div className="panel workflow-port-menu">
            <strong>{t('从端口添加节点')}</strong>
            {suggested.map(({entry, linked}) =>
              <button key={entry.id} type="button" className="button" title={t(entry.hint)} onClick={() => add(entry.id, undefined, true)}>
                {linked && <Cable size={13} aria-label={t('自动连接数据')} />}{t(entry.label)}
              </button>)}
            {!suggested.length && <p className="muted">{t('没有兼容的后续节点')}</p>}
            <button type="button" className="text-button" onClick={() => setNewFrom(undefined)}>{t('取消')}</button>
          </div>}
        </section>
        <aside className="panel workflow-properties">
          <h2>{t(step ? '节点属性' : edge ? '连线' : '流程属性')}</h2>
          {!viewingAi && step && <label className="workflow-breakpoint-field"><input type="checkbox" checked={!!step.breakpoint}
            disabled={editingDisabled} onChange={(event) => {
              const breakpoint = event.target.checked;
              save({ ...flow, nodes: flow.nodes.map((node) => node.id === step.id ? { ...node, breakpoint } : node) });
            }} />{t('断点')}</label>}
          {step && displayedRun?.nodeDetails?.[step.id] && <WorkflowNodeResult detail={displayedRun.nodeDetails[step.id]} />}
          {step && issues.has(step.id) && <p className="form-error">{t(issues.get(step.id)!)}</p>}
          {step && dataInput(step.data).length > 0 && <>
            <p className="workflow-hint">
              {t('数据输入')} · {dataInput(step.data).map(port => t(dataPortLabels[port])).join(step.data.kind === 'combine' ? ' + ' : ' / ')}
            </p>
            {!editingDisabled && (step.data.kind === 'combine' ? [false, true] : [false]).map(second => {
              const existing = flow.edges.find(item => item.target === step.id && isDataEdge(item) && secondInput(item.targetHandle) === second);
              if (!sources.length) return !second && (step.data.kind === 'combine' || !existing && issues.has(step.id))
                ? <p className="workflow-hint" key={String(second)}>{t('从上游节点的数据输出拖到此节点的数据输入。')}</p> : null;
              return <label key={String(second)}>{t('数据来源')}{step.data.kind === 'combine' && (second ? ' B' : ' A')}
                <select value={existing?.source ?? ''} onChange={event => {
                  const selected = sources.find(item => item.source.id === event.target.value);
                  if (selected) connect({ source: selected.source.id, sourceHandle: selected.port, target: step.id,
                    targetHandle: second ? selected.port + 'B' : selected.port });
                  else if (existing) save({ ...flow, edges: flow.edges.filter(item => item !== existing) });
                }}>
                  <option value="">{t('未连接数据')}</option>
                  {existing && !sources.some(item => item.source.id === existing.source) &&
                    <option value={existing.source} disabled>{t('已选来源')}</option>}
                  {sources.map(({ source }) => <option key={source.id} value={source.id}>
                    {flow.nodes.indexOf(source) + 1} · {source.title ?? t(nodeTaskLabel(source.data))} · {summary(source.data)}
                  </option>)}
                </select>
              </label>;
            })}
          </>}
          {step && (step.data.kind === 'response' || step.data.kind === 'fft') && !step.data.explicit
            && !flow.edges.some((item) => item.target === step.id && isDataEdge(item))
            && <p className="workflow-hint">{t('最近一次采集')}</p>}
          {step && flow.edges.filter((item) => item.target === step.id && isDataEdge(item)).map((binding) => {
            const source = flow.nodes.find(({ id }) => id === binding.source);
            return source && <button key={binding.id} className="text-button" type="button" onClick={() => locateNode(source.id)}>
              {t('定位来源')}{step.data.kind === 'combine' && (secondInput(binding.targetHandle) ? ' B' : ' A')} · {source.title ?? t(nodeTaskLabel(source.data))}
            </button>;
          })}
          {step && waveformInfo(step.id) && <p className="mono">{waveformInfo(step.id)}</p>}
          {step && displayedRun?.timings?.[step.id] && <p className="mono">{t('最近执行耗时')} · {displayedRun.timings[step.id].lastMs.toFixed(2)} ms
            {' · '}{t('执行 {count} 次', { count: displayedRun.timings[step.id].count })}</p>}
          {step && displayedRun && Object.values(displayedRun.captures ?? {}).some(({ node }) => node === step.id) &&
            <button type="button" className="button" onClick={() => { setResultNode(step.id); setResultsOpen(true); }}>{t('查看采集波形')}</button>}
          <fieldset disabled={editingDisabled}>
            {step ? <>
              <strong>{step.title ?? t(nodeTaskLabel(step.data))}</strong>
              {step.data.kind === 'math' && <label>{t('节点名称')}<input maxLength={80} value={step.title ?? ''} placeholder={t('数学表达式')}
                onChange={(event) => save({ ...flow, nodes: flow.nodes.map((item) => item.id === step.id
                  ? { ...item, title: event.target.value || undefined } : item) })} /></label>}
              <label>{t('节点分组')}<input maxLength={40} value={step.group ?? ''} onChange={(event) => save({ ...flow,
                nodes: flow.nodes.map((item) => item.id === step.id ? { ...item, group: event.target.value || undefined } : item) })} /></label>
              <WorkflowFields records={workflowTables} nodes={flow.nodes} edges={flow.edges} physical={physical} data={step.data} devices={panelDevices} change={(data) => {
                const inputs = dataInput(data);
                const output = dataOutput(data);
                save({ ...flow, nodes: flow.nodes.map((item) => item.id === step.id ? { ...item, data } : item),
                  edges: flow.edges.filter((link) => !isDataEdge(link) ||
                    (link.source !== step.id || link.sourceHandle === output)
                    && (link.target !== step.id || (inputs.some((port) => port === link.targetHandle)
                      && !((data.kind === 'output' || data.kind === 'generator') && !data.useInput)))) });
              }} />
              {physical && step.data.kind === 'math' && step.data.mode === 'transfer' &&
                <p className="muted">{t('模拟传递函数在实机采集时不生效。')}</p>}
              {!viewingAi && !physical && <WorkflowCapabilityInfo node={step} devices={devices} />}
              {step.data.kind === 'math' && <button className="button" type="button" onClick={exportMathNode}
                disabled={issues.get(step.id) === '请检查数学表达式。' || issues.get(step.id) === '请检查数学参数。'}>
                <Puzzle size={14} />{t('导出自定义节点')}
              </button>}
              {step.data.kind !== 'start' && step.data.kind !== 'end' && <button type="button" className="button" onClick={removeStep}><Trash2 size={14} />{t('删除节点')}</button>}
            </> : edge ? <button type="button" className="button" onClick={removeEdge}><Trash2 size={14} />{t('删除连线')}</button> : <>
              <label>{t('流程名称')}<input value={flow.name ?? ''} placeholder={labelFor(flow)} maxLength={65}
                onChange={(event) => save({ ...flow, name: event.target.value })} /></label>
              <details className="workflow-policy">
                <summary>{t('运行与收尾')}</summary>
                <label>{t('运行时限（秒，0 表示不限）')}
                  <input type="number" min={0} max={86400} step={1} value={flow.timeoutSeconds ?? 0}
                    onChange={event => save({ ...flow, timeoutSeconds: Number(event.target.value) })} />
                </label>
                <label className="workflow-breakpoint-field"><input type="checkbox" checked={!!flow.stopOnFailure}
                  onChange={event => save({ ...flow, stopOnFailure: event.target.checked })} />{t('判定失败立即结束，不执行失败分支')}</label>
                <p className="muted">{t('受管输出在停止或结束时尝试关断。通用通信写入不会自动恢复。')}</p>
              </details>
              {!physical && flow.nodes.some(({data}) => data.kind === 'math' && data.mode === 'transfer'
                || data.kind === 'measure' && data.loadOhms !== undefined) &&
                <details className="workflow-policy"><summary>{t('模拟设置')}</summary>
                  {flow.nodes.map(({id,data}) => {
                    const load = data.kind === 'measure' && data.loadOhms !== undefined;
                    if (!(data.kind === 'math' && data.mode === 'transfer') && !load) return null;
                    const update = (patch: Partial<NodeData>) => save({ ...flow, nodes: flow.nodes.map(n => n.id === id
                      ? { ...n, data: { ...n.data, ...patch } as NodeData } : n) });
                    return <div key={id}>
                      <button className="text-button" type="button" onClick={() => locateNode(id)}>{t(nodeTaskLabel(data))} · {summary(data)}</button>
                      {data.kind === 'measure' && <label>{t('模拟负载电阻')} (Ω)<input type="number" min={0} step="any"
                        value={data.loadOhms ?? ''} onChange={e => update({loadOhms: Number(e.target.value)})} /></label>}
                      {data.kind === 'math' && <label>{t('参数')}<input value={data.parameters} maxLength={512}
                        onChange={e => update({parameters:e.target.value})} /></label>}
                    </div>;
                  })}
                </details>}
              <p className="workflow-hint"><Cable size={16} />{t(viewingAi ? 'AI 运行使用本次执行的参数快照。' : '选择节点编辑参数。可拖动端点，或依次点击两个端点连线。')}</p>
              {[...groups].map(([group, nodes]) => <details key={group}>
                <summary>{group}</summary>
                {nodes.map((item) => <button key={item.id} className="text-button" type="button"
                  onClick={() => locateNode(item.id)}>{item.title ?? t(nodeTaskLabel(item.data))}</button>)}
              </details>)}
            </>}
          </fieldset>
        </aside>
      </div>
      {issue && !runAttempted && !issue.node && <p className="form-error" role="status">{t(issue.reason)}</p>}
      {issues.size > 0 && <div className="workflow-diagnostics" aria-label={t('节点诊断')}>
        {[...issues].flatMap(([id, key]) => {
          const item = flow.nodes.find((node) => node.id === id);
          return item ? [<button key={id} type="button" className="button" onClick={() => locateNode(id)}>
            {item.title ?? t(nodeTaskLabel(item.data))} · {t(key)}</button>] : [];
        })}
      </div>}
      {bindings && physical && !localRunning && <Dialog title={t('绑定仪器')} close={() => setBindings(undefined)} className="workflow-confirm-dialog">
        <p className="inline-note">{t('将同一档案关联的节点一起切换。只列出已连接的同类仪器，保存后仍需确认才能运行。')}</p>
        {!instrumentSlots(flow, devices).size && <p>{t('无可替换的仪器档案。')}</p>}
        {[...instrumentSlots(flow, devices)].map(([id, kind]) => {
          const original = devices.find(d => d.id === id);
          const options = online.filter(d => d.kind === kind);
          return <label className="workflow-device-binding" key={id}>
            {t(kindLabel[kind])} · {original ? original.model + ' · ' + original.address : id}
            <select value={bindings.get(id) || ''} disabled={!options.length}
              onChange={e => setBindings(new Map(bindings).set(id, e.target.value))}>
              <option value="">{t(options.length ? '保留原绑定' : '未检测到已连接的同类仪器。')}</option>
              {options.map(d => <option key={d.id} value={d.id}>{d.model} · {d.address}</option>)}
            </select>
          </label>;
        })}
        <div className="modal-actions">
          <button className="button" type="button" onClick={() => setBindings(undefined)}>{t('取消')}</button>
          <button className="button primary" type="button" disabled={![...bindings.values()].some(Boolean)
            || [...bindings.values()].some(id => id && !online.some(d => d.id === id))} onClick={() => {
            save(bindInstruments(flow, bindings)); setBindings(undefined); setRunAttempted(false);
          }}>{t('保存绑定')}</button>
        </div>
      </Dialog>}
      {resultsOpen && <Dialog title={t('运行结果')} className="workflow-results-dialog" close={() => setResultsOpen(false)}>
        {running && !viewingAi && <div className="workflow-live-actions">
          <button className="button" type="button" disabled={localSession.stopping} onClick={() => void localSession.stop()}>
            <CircleStop size={15} />{t(localSession.stopping ? '正在停止并核对输出' : '停止工作流')}
          </button>
          {run?.paused ? <>
            <button className="button" type="button" onClick={() => localSession.resume(true)}>{t('单步执行')}</button>
            <button className="button" type="button" onClick={() => localSession.resume(false)}>{t('继续运行')}</button>
            {run.physical && <span>{t('暂停期间输出保持，60 秒后自动停止。')}</span>}
          </> : <button className="button" type="button" disabled={localSession.pausing || localSession.stopping} onClick={localSession.pause}>
            {t(localSession.pausing ? '等待当前操作结束后暂停' : '暂停工作流')}
          </button>}
        </div>}
        {!displayedRun && !viewingAi && (previous || session?.flowId === flow.id) &&
          <p className="workflow-virtual-hint">{t('当前环境没有本次结果。其他环境的运行可在记录中查看。')}</p>}
        <WorkflowResults run={displayedRun} name={labelFor(flow)} captureNode={resultNode} locateNode={(id) => {
          setResultsOpen(false); locateNode(id);
        }} save={displayedRun && displayedRun.status !== 'running'
          ? () => saveRecord(runRecord(selectedAiRun ?? flow.id, labelFor(flow), displayedRun)) : undefined} />
      </Dialog>}
      {confirmRun && <Dialog title={t(physical ? '实机运行前检查' : '确认运行参数')} close={() => setConfirmRun(undefined)} className="workflow-confirm-dialog">
        <p className="inline-note">{labelFor(flow)} · {t(confirmRun === 'debug' ? '调试工作流' : physical ? '实机运行' : '模拟环境')}</p>
        {!!flow.timeoutSeconds && <p className="inline-note">{t('运行时限')} · {flow.timeoutSeconds} s</p>}
        {flow.stopOnFailure && <p className="inline-note">{t('判定失败立即结束，不执行失败分支')}</p>}
        {physical && <div className="workflow-preflight">
          {plan && <>
            <strong>{t('操作设备')}</strong>
            {plan.instruments.map((line, i) => <div className="mono" key={i}>{line}</div>)}
            {plan.changes.length > 0 && <>
              <strong>{t('工作流仪器设置')}</strong>
              {plan.changes.map((line, i) => <div className="mono" key={i}>{line}</div>)}
            </>}
            {plan.directWrites && <p className="workflow-write-note">{t('通用写入可能改变仪器状态或开启输出。结束、停止或超时都不会自动撤销，请自行关断并核对。')}</p>}
            {plan.limits.length > 0 && <>
              <strong>{t('输出参数')}</strong>
              {plan.limits.map((line, i) => <div className="mono" key={i}>{line}</div>)}
              <p>{t('请核对接线、负载、输出范围和限流。相关通道须先关闭，部分驱动会在扫描点之间关断再开启。停止或结束时尝试关闭本次输出，设置值保留。')}</p>
            </>}
            {plan.meter && <p>{t('请先在万用表上选好档位并核对接线。实机不使用模拟负载。')}</p>}
            {plan.generator && <p>{t('信号源使用零偏置、零相位，保留负载设置。')}</p>}
            {plan.scope && <p>{t('请启用两个示波器通道并连续采集。扫频会临时调整时基并暂停采集，随后尝试恢复。实测波形不经过模拟传递函数。')}</p>}
          </>}
          {(review?.error || localSession.error) && <p className="form-error" role="alert">{review?.error || localSession.error}</p>}
        </div>}
        <ul className="workflow-run-parameters">
          {flow.nodes.filter(({ data }) => data.kind !== 'start' && data.kind !== 'end').map((node) => (
            <li key={node.id}><details>
              <summary><strong>{node.title ?? t(nodeTaskLabel(node.data))}</strong><span>{summary(node.data)}</span></summary>
              <fieldset disabled className="workflow-confirm-fields"><WorkflowFields records={workflowTables} nodes={flow.nodes} edges={flow.edges} physical={physical} data={node.data} devices={panelDevices} change={() => {}} /></fieldset>
            </details></li>
          ))}
        </ul>
        {physical && plan && <label className="workflow-consent">
          <input type="checkbox" checked={consent === plan.ticket} onChange={e => setConsent(e.target.checked ? plan.ticket : undefined)} />
          {t('我已核对仪器、接线和参数，允许本次实机操作')}
        </label>}
        <div className="modal-actions">
          <button type="button" className="button" onClick={() => setConfirmRun(undefined)}>{t('取消')}</button>
          <button type="button" className="button primary" disabled={!!runBlock || (physical && (!plan || consent !== plan.ticket))} onClick={() => {
            if (localSession.start(flow, confirmRun === 'debug', 'manual', physical ? consent : undefined)) {
              setConfirmRun(undefined);
              if (physical) { setResultNode(undefined); setResultsOpen(true); }
            } else setConsent(undefined);
          }}>{t('确认运行')}</button>
        </div>
      </Dialog>}
    </>}
  </main>;
}
