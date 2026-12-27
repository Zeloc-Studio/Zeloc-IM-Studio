import { dataInput, dataOutput, indexWorkflowEdges, isDecision, isLoop, workflowNodeHeight,
  workflowNodeReversed, workflowNodeWidth } from './workflow';
import type { NodeData, Workflow, WorkflowNode } from './workflow';

type Point = WorkflowNode['position'];
type Segment = [Point, Point];

export function workflowPorts(node: NodeData) {
  const kind = node.kind;
  const data = dataOutput(node);
  return {
    inputs: kind === 'start' ? [] : [undefined, ...dataInput(node)],
    outputs: kind === 'end' || kind === 'nextPoint' ? [] : [
      ...(isDecision(kind) ? ['next', 'fail'] : isLoop(kind) ? ['each', 'done'] : [undefined]),
      ...(data ? [data] : []),
    ],
  };
}

export function workflowPortY(row: number) {
  return 52 + row * 19;
}

// 按执行顺序每四列折返。单独生成坐标与端口方向，避免打开画布时改写保存的工作流。
export function workflowPlacements(flow: Workflow) {
  const outgoing = indexWorkflowEdges(flow.edges);
  const nodes = new Map(flow.nodes.map((node) => [node.id, node]));
  const pending = new Set(nodes.keys());
  const parents = new Map<string, Set<string>>();
  for (const edges of outgoing.values()) {
    for (const { source, target } of edges) {
      if (!nodes.has(source) || !nodes.has(target)) continue;
      const incoming = parents.get(target) ?? new Set<string>();
      incoming.add(source);
      parents.set(target, incoming);
    }
  }
  const placements = new Map<string, Pick<WorkflowNode, 'position' | 'reverse'>>();
  const standalone: string[] = [];
  let top = 0;
  const start = flow.nodes.find(({ data }) => data.kind === 'start');
  while (pending.size) {
    const root = start && pending.has(start.id) ? start.id
      : [...pending].find((id) => ![...parents.get(id) ?? []].some((id) => pending.has(id))) ?? pending.values().next().value!;
    const reachable = new Set<string>();
    const queue = [root];
    for (const id of queue) {
      if (!pending.has(id) || reachable.has(id)) continue;
      reachable.add(id);
      pending.delete(id);
      for (const edge of outgoing.get(id) ?? []) queue.push(edge.target);
    }
    if (reachable.size === 1 && root !== start?.id && !outgoing.get(root)?.length && !parents.has(root)) {
      standalone.push(root);
      continue;
    }
    const depth = new Map<string, number>();
    const remaining = new Map([...reachable].map((id) => [id, [...parents.get(id) ?? []].filter((parent) => reachable.has(parent)).length]));
    const ready = [...reachable].filter((id) => !remaining.get(id));
    for (const id of ready) {
      for (const target of new Set((outgoing.get(id) ?? []).map((edge) => edge.target))) {
        if (!remaining.has(target)) continue;
        depth.set(target, Math.max(depth.get(target) ?? 0, (depth.get(id) ?? 0) + 1));
        const count = remaining.get(target)! - 1;
        remaining.set(target, count);
        if (!count) ready.push(target);
      }
    }
    const columns: string[][] = [];
    for (const id of reachable) (columns[depth.get(id) ?? 0] ??= []).push(id);
    for (let first = 0; first < columns.length; first += 4) {
      const row = columns.slice(first, first + 4);
      const reverse = first % 8 === 4;
      row.forEach((ids, index) => ids?.forEach((id, lane) => placements.set(id, {
        position: { x: (reverse ? 3 - index : index) * (workflowNodeWidth + 66), y: top + lane * (workflowNodeHeight + 35) },
        reverse,
      })));
      top += Math.max(1, ...Array.from(row, (ids) => ids?.length ?? 0)) * (workflowNodeHeight + 35) + 25;
    }
  }
  standalone.forEach((id, index) => placements.set(id, {
    position: { x: index % 4 * (workflowNodeWidth + 66), y: top + Math.floor(index / 4) * (workflowNodeHeight + 35) },
    reverse: false,
  }));
  return placements;
}

export function tidyWorkflow(flow: Workflow, placements = workflowPlacements(flow)): Workflow {
  return { ...flow, nodes: flow.nodes.map((node) => ({ ...node, ...placements.get(node.id) })) };
}

type RoutingNode = WorkflowNode & { reverse: boolean };
type End = { point: Point; direction: number };
type Track = { fixed: number; low: number; high: number };

function endFor(node: RoutingNode, handle: string | null | undefined, source: boolean): End | undefined {
  const ports = workflowPorts(node.data);
  const handles = source ? ports.outputs : ports.inputs;
  const row = handle ? handles.indexOf(handle) : handles.length ? 0 : -1;
  if (row < 0) return;
  const right = source !== node.reverse;
  return { point: { x: node.position.x + (right ? workflowNodeWidth + 5 : -5), y: node.position.y + workflowPortY(row) },
    direction: right ? 1 : -1 };
}

function trackFor([a, b]: Segment, horizontal: boolean): Track {
  const start = horizontal ? a.x : a.y;
  const end = horizontal ? b.x : b.y;
  return { fixed: horizontal ? a.y : a.x, low: Math.min(start, end), high: Math.max(start, end) };
}

function overlap(a: Track, b: Track) {
  return Math.abs(a.fixed - b.fixed) < 5 && Math.min(a.high, b.high) - Math.max(a.low, b.low) > 1e-6;
}

function segments(points: Point[]): Segment[] {
  return points.slice(1).flatMap((point, i) => point.x === points[i].x && point.y === points[i].y
    ? [] : [[points[i], point] as Segment]);
}

function sharedSpan([a, b]: Segment, [c, d]: Segment) {
  const cross = (p: Point) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  if (Math.abs(cross(c)) > 1e-6 || Math.abs(cross(d)) > 1e-6) return false;
  const horizontal = Math.abs(a.x - b.x) >= Math.abs(a.y - b.y);
  const first = trackFor([a, b], horizontal);
  const second = trackFor([c, d], horizontal);
  return Math.min(first.high, second.high) - Math.max(first.low, second.low) > 1e-6;
}

function laneOffset(index: number) {
  return index === 0 ? 0 : Math.ceil(index / 2) * (index % 2 ? -1 : 1);
}

export function routeWorkflowEdges(flow: Workflow, preview: ReadonlyMap<string, Point>) {
  const nodes = flow.nodes.map((node): RoutingNode => ({
    ...node, position: preview.get(node.id) ?? node.position, reverse: workflowNodeReversed(flow, node),
  }));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const obstacles = nodes.map(({ position: { x, y } }) => ({
    left: x - 3, right: x + workflowNodeWidth + 3, top: y - 3, bottom: y + workflowNodeHeight + 3,
  }));
  const endpoints = new Map<string, number>();
  const occupied: Segment[] = [];
  const horizontal: Track[] = [];
  const vertical: Track[] = [];
  const routes = new Map<string, Point[]>();

  function escape({ point, direction }: End, distance: number) {
    const key = point.x + ':' + point.y + ':' + direction;
    const index = endpoints.get(key) ?? 0;
    endpoints.set(key, index + 1);
    // Different slopes spread wires sharing an exact port as soon as they leave it.
    return { x: point.x + direction * distance, y: point.y + laneOffset(index) * 5 };
  }

  function clear(path: Segment[]) {
    return path.every(([a, b]) => {
      if (a.y !== b.y && a.x !== b.x) return !occupied.some((line) => sharedSpan([a, b], line));
      const flat = a.y === b.y;
      const track = trackFor([a, b], flat);
      return !(flat ? horizontal : vertical).some((other) => overlap(track, other)) &&
        !obstacles.some(({ left, right, top, bottom }) => flat
          ? a.y > top && a.y < bottom && track.low < right && track.high > left
          : a.x > left && a.x < right && track.low < bottom && track.high > top);
    });
  }

  for (const edge of flow.edges) {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (!source || !target) continue;
    const start = endFor(source, edge.sourceHandle, true);
    const finish = endFor(target, edge.targetHandle, false);
    if (!start || !finish) continue;
    const gap = (finish.point.x - start.point.x) * start.direction;
    const facing = start.direction !== finish.direction && gap > 0;
    const distance = facing ? Math.min(12, gap / 3) : 12;
    const from = escape(start, distance);
    const to = escape(finish, distance);
    const midpointX = (from.x + to.x) / 2;
    const midpointY = (from.y + to.y) / 2;
    const inDirection = (x: number, end: Point, direction: number) => (x - end.x) * direction >= 0;
    let path: Point[] | undefined;
    const accept = (middle: Point[]) => {
      const candidate = [start.point, from, ...middle, to, finish.point];
      if (clear(segments(candidate))) path = candidate;
    };
    for (let i = 0; i < 13 && !path; i++) {
      const x = midpointX + laneOffset(i) * 8;
      if (inDirection(x, from, start.direction) && inDirection(x, to, finish.direction))
        accept([{ x, y: from.y }, { x, y: to.y }]);
    }
    // A different row provides space around neighboring cards or already occupied tracks.
    if (!path) {
      const rows = [...new Set([midpointY, ...obstacles.flatMap(({ top, bottom }) => [top - 9, bottom + 9])])]
        .sort((a, b) => Math.abs(a - midpointY) - Math.abs(b - midpointY)).slice(0, 12);
      for (const row of rows) {
        if (path) break;
        for (let i = 0; i < 12 && !path; i++) {
          const x = from.x + start.direction * 7 * i;
          for (let j = 0; j < 12 && !path; j++) {
            const endX = to.x + finish.direction * 7 * j;
            accept([{ x, y: from.y }, { x, y: row }, { x: endX, y: row }, { x: endX, y: to.y }]);
          }
        }
      }
    }
    // Crowded or overlapping cards can block orthogonal routing. Keep its wires distinct even there.
    for (let shift = 0; !path; shift++) {
      const offset = 12 + shift * 4;
      const fan = 4 + shift;
      const candidate = [start.point, { x: from.x, y: from.y + fan },
        { x: midpointX + offset, y: midpointY - offset }, { x: to.x, y: to.y - fan }, finish.point];
      if (segments(candidate).every((line) => !occupied.some((other) => sharedSpan(line, other)))) path = candidate;
    }
    const lines = segments(path);
    occupied.push(...lines);
    for (const [a, b] of lines) {
      if (a.y === b.y) horizontal.push(trackFor([a, b], true));
      else if (a.x === b.x) vertical.push(trackFor([a, b], false));
    }
    routes.set(edge.id, path);
  }
  return routes;
}
