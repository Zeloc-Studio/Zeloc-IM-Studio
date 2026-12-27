import { z } from 'zod';
import type { SampleTable } from './analysis';
import { message, type useLanguage } from './i18n';
import { makeId, type Device } from './model';
import { openWorkflow, reviewWorkflow, type Review, type WorkflowSessions } from './physicalWorkflow';
import { workflowRunIssue, type Workflow } from './workflow';
import { bindInstruments, instrumentSlots } from './workflowBindings';
import { executeWorkflow, type WorkflowRun } from './workflowRunner';
import { isolatedWorkflowState, virtualWorkflowIssue, type WorkflowVirtualState } from './workflowVirtual';

type T = ReturnType<typeof useLanguage>['t'];
const id = z.string().min(1).max(256);
const call = z.strictObject({
  id, workflow: id,
  devices: z.record(id, id),
  inputs: z.record(id, z.union([z.string().max(64), z.strictObject({ branch: id, output: id })])),
});
const sequence = z.strictObject({
  id, name: z.string().max(96), stages: z.array(z.array(call).min(1).max(8)).min(1).max(32),
});
export type SequenceCall = z.infer<typeof call>;
export type Sequence = z.infer<typeof sequence>;
type Plan = NonNullable<Review['plan']>;
type Job = { call: SequenceCall; title: string; key: string; flow: Workflow; review?: Plan; after: string[] };
export type SequencePlan = { sequence: Sequence; stages: Job[][]; ticket: string; physical: boolean };
export type SequenceReview = { error: string; plan?: never } | { plan: SequencePlan; error?: never };
export type SequenceState = { id: string; name: string; total: number; stage: number; branches: Record<string, { title: string; run: WorkflowRun }> };

export function newCall(workflow: string): SequenceCall {
  return { id: makeId(), workflow, devices: {}, inputs: {} };
}

export function restoreSequences(raw: unknown): Sequence[] {
  const valid = new Map<string, Sequence>();
  if (Array.isArray(raw)) for (const entry of raw) {
    const item = sequence.safeParse(entry);
    if (item.success) valid.set(item.data.id, item.data);
  }
  return [...valid.values()];
}

export function sequenceSlots(flow: Workflow, devices: Device[]) {
  const slots = instrumentSlots(flow, devices);
  for (const { data } of flow.nodes) if (data.kind === 'scpi') {
    const device = devices.find(d => d.id === data.device);
    if (device) slots.set(device.id, device.kind);
  }
  return slots;
}

function applyBindings(flow: Workflow, branch: SequenceCall, devices: Device[], t: T) {
  const available = sequenceSlots(flow, devices);
  const changes = new Map(Object.entries(branch.devices));
  for (const [from, to] of changes) {
    if (!available.has(from) || !devices.some(d => d.id === to && d.kind === available.get(from)))
      throw new Error(t('编排引用或参数无效，请重新选择。'));
  }
  const bound = bindInstruments(flow, changes);
  // 通讯节点与其他节点都按原始档案 ID 替换，不能把 A→B、B→C 连续替换两次。
  const nodes = bound.nodes.map((node, index) => {
    const source = flow.nodes[index].data;
    if (source.kind !== 'scpi') return node;
    return { ...node, data: { ...source, device: changes.get(source.device) ?? source.device } };
  });
  return { ...bound, nodes };
}

function argumentsFor(flow: Workflow, branch: SequenceCall, t: T, finished?: SequenceState): Workflow {
  const inputs = new Map(Object.entries(branch.inputs));
  const nodes = flow.nodes.map(node => {
    const { data } = node;
    const input = inputs.get(node.id);
    if (data.kind !== 'parameter' || input === undefined) return node;
    inputs.delete(node.id);
    let value: number;
    if (typeof input === 'string') value = input.trim() ? Number(input) : NaN;
    else {
      // 静态预检使用原参数，不在预检阶段运行任何子流程。执行时只接受已汇合阶段明确发布的最后一个数值。
      if (!finished) return node;
      const series = finished.branches[input.branch]?.run.published?.[input.output];
      const last = series?.y.at(-1);
      if (!series || series.logic || last === undefined) throw new Error(t('未发布所需的数值，后续阶段已取消。'));
      value = series.unit.trim() === data.unit.trim() ? last : NaN;
    }
    if (!Number.isFinite(value) || value < data.min || value > data.max)
      throw new Error(t('输入值超出范围或单位不一致。'));
    return { ...node, data: { ...data, value } };
  });
  if (inputs.size) throw new Error(t('编排引用或参数无效，请重新选择。'));
  return { ...flow, nodes };
}

export function planSequence(raw: Sequence, workflows: Workflow[], devices: Device[], records: SampleTable[],
  t: T, physical: boolean, sessions?: WorkflowSessions): SequenceReview {
  const valid = sequence.safeParse(raw);
  if (!valid.success) return { error: t('编排引用或参数无效，请重新选择。') };
  if (physical && !sessions) return { error: t('请在桌面版中连接仪器后运行。') };
  if (!valid.data.name.trim()) return { error: t('编排名称不能为空。') };
  const stages: Job[][] = [];
  const ids = new Set<string>();
  const outputs = new Map<string, Set<string>>();
  let context = '';
  try {
    for (const [i, stage] of valid.data.stages.entries()) {
      const jobs: Job[] = [];
      const last = new Map<string, string>();
      for (const [j, branch] of stage.entries()) {
        const key = (i + 1) + '.' + (j + 1);
        context = key;
        // 只引用普通工作流。编排 ID 不属于工作流命名空间，从结构上禁止递归调用。
        const options = workflows.filter(flow => flow.id === branch.workflow);
        if (options.length !== 1 || ids.has(branch.id) || ['__proto__', 'constructor', 'prototype'].includes(branch.id))
          throw new Error(t('编排引用或参数无效，请重新选择。'));
        ids.add(branch.id);
        const source = options[0];
        const title = key + ' · ' + (source.name || t(source.template ?? '未命名工作流'));
        context = title;
        for (const input of Object.values(branch.inputs)) {
          if (typeof input !== 'string' && !outputs.get(input.branch)?.has(input.output)) throw new Error(t('缺少上游发布节点'));
        }
        const flow = argumentsFor(applyBindings(source, branch, devices, t), branch, t);
        const issue = workflowRunIssue(flow, devices) ?? (!physical && virtualWorkflowIssue(flow, devices));
        if (issue) throw new Error(t(issue.reason));
        for (const { data } of flow.nodes) if (data.kind === 'replay') {
          if (physical) throw new Error(t('请切换到模拟环境回放记录。'));
          if (!records.some(r => r.id === data.recordId && data.column < r.columns.length))
            throw new Error(t('请重新选择有效记录和连续的数值列。'));
        }
        let review: Plan | undefined;
        if (sessions && physical && flow.nodes.some(n => 'device' in n.data)) {
          const checked = reviewWorkflow(flow, devices, sessions, t);
          if (!checked.plan) throw new Error(checked.error);
          review = checked.plan;
        }
        const after = new Set<string>();
        // 同一档案按声明顺序调用，避免并行分支互相覆盖设置。独立仪器仍可并发。
        const targets = physical ? review?.targets.map(d => d.id) ?? [] : [...sequenceSlots(flow, devices).keys()];
        for (const id of targets) {
          const previous = last.get(id);
          if (previous) after.add(previous);
          last.set(id, branch.id);
        }
        jobs.push({ key, title, call: branch, flow, review, after: [...after] });
      }
      for (const job of jobs) outputs.set(job.call.id, new Set(job.flow.nodes
        .filter(n => n.data.kind === 'publish' && n.data.mode === 'number').map(n => n.id)));
      stages.push(jobs);
    }
  } catch (error) {
    return { error: context + ' · ' + (error instanceof Error ? error.message : String(error)) };
  }
  if (physical && !stages.some(stage => stage.some(job => job.review))) return { error: t('实机编排至少需要一个仪器操作。') };
  const ticket = JSON.stringify([valid.data, physical, stages.map(stage => stage.map(job => job.review?.ticket ?? job.flow))]);
  return { plan: { sequence: valid.data, stages, physical, ticket } };
}

function initialRun(started: number, physical: boolean): WorkflowRun {
  return { started, physical, status: 'running', completed: [], failedChecks: [], points: [], log: [], saved: false };
}

// 仅在收尾阶段合并完整记录。运行中的面板只转交各分支快照，避免每个点都复制其他分支的波形。
function combineResults(plan: SequencePlan, state: SequenceState, started: number, aborted: boolean, t: T) {
  const merged = initialRun(started, plan.physical);
  const instruments = new Set<string>();
  const outputs = new Map<string, NonNullable<WorkflowRun['outputStates']>[number]>();
  merged.status = aborted ? 'stopped' : 'completed';
  for (const job of plan.stages.flat()) {
    const result = state.branches[job.call.id]?.run;
    if (!result) continue;
    const id = (key: string) => job.key + '/' + key;
    for (const item of result.instruments ?? []) instruments.add(item);
    if (result.status === 'failed' || result.cleanupFailed) merged.status = 'failed';
    if (result.cleanupFailed) merged.cleanupFailed = true;
    if (result.status === 'stopped' && merged.status !== 'failed') merged.status = 'stopped';
    for (const row of result.outputStates ?? []) outputs.set(JSON.stringify([row.device, row.channel]), row);
    merged.completed.push(...result.completed.map(id));
    merged.failedChecks.push(...result.failedChecks.map(id));
    for (const row of result.diagnostics ?? []) (merged.diagnostics ??= []).push({
      ...row, node: row.node && id(row.node), detail: job.title + ' · ' + row.detail,
    });
    // 保留各子流程的相对时间轴。波形、记录回放和各段采样的零点均不等于编排启动时刻。
    for (const point of result.points) {
      const next = { ...point, node: id(point.node), device: job.title + ' · ' + point.device };
      if (next.kind === 'bode' && next.captureId) next.captureId = id(next.captureId);
      merged.points.push(next);
    }
    for (const item of result.log) merged.log.push({ ...item, node: id(item.node), detail: [job.title, item.detail].filter(Boolean).join(' · ') });
    merged.log.push({ at: result.finished ?? Date.now(), node: id(''), detail: job.title,
      text: message(result.status === 'completed' ? '子流程完成' : result.status === 'stopped' ? '子流程已停止' : '子流程失败') });
    for (const [key, value] of Object.entries(result.nodeDetails ?? {})) (merged.nodeDetails ??= {})[id(key)] =
      { ...value, title: job.title + ' · ' + (value.title || t(value.label)) };
    for (const [key, value] of Object.entries(result.timings ?? {})) (merged.timings ??= {})[id(key)] = value;
    for (const [key, value] of Object.entries(result.waveforms ?? {})) (merged.waveforms ??= {})[id(key)] =
      { ...value, device: job.title + ' · ' + value.device };
    for (const [key, value] of Object.entries(result.captures ?? {})) (merged.captures ??= {})[id(key)] =
      { ...value, device: job.title + ' · ' + value.device, node: id(value.node) };
    for (const [key, value] of Object.entries(result.spectra ?? {})) (merged.spectra ??= {})[id(key)] =
      { ...value, channel: job.title + ' · ' + value.channel, captureId: value.captureId && id(value.captureId) };
    for (const [key, value] of Object.entries(result.published ?? {})) (merged.published ??= {})[id(key)] =
      { ...value, name: job.title + ' · ' + (value.name || value.source), source: id(value.source) };
  }
  merged.log.sort((a, b) => a.at - b.at);
  merged.instruments = [...instruments];
  if (outputs.size) merged.outputStates = [...outputs.values()];
  merged.finished = Date.now();
  return merged;
}

export async function executeSequence(plan: SequencePlan, devices: Device[], records: SampleTable[], cancel: AbortSignal, t: T,
  update: (state: SequenceState, progress: WorkflowRun) => void, sessions?: WorkflowSessions, shared?: WorkflowVirtualState) {
  const started = Date.now();
  const stop = new AbortController();
  const signal = AbortSignal.any([cancel, stop.signal]);
  const progress = initialRun(started, plan.physical);
  const jobs = plan.stages.flat();
  const virtual = plan.physical ? undefined : shared ?? isolatedWorkflowState();
  const files = new Map<string, string>();
  const state: SequenceState = { id: plan.sequence.id, name: plan.sequence.name, total: jobs.length, stage: 0, branches: {} };
  function emit() {
    const log: WorkflowRun['log'] = [];
    const published: NonNullable<WorkflowRun['published']> = {};
    for (const job of jobs) {
      const result = state.branches[job.call.id]?.run;
      if (!result) continue;
      for (const row of result.log.slice(-12)) log.push({ ...row, detail: [job.title, row.detail].filter(Boolean).join(' · ') });
      for (const [id, trace] of Object.entries(result.published ?? {})) published[job.key + '/' + id] = {
        ...trace, source: job.key + '/' + trace.source, name: job.title + ' · ' + trace.name,
      };
    }
    update({ ...state, branches: { ...state.branches } }, { ...progress, log: log.sort((a, b) => a.at - b.at).slice(-200), published });
  }
  emit();
  for (const [index, stage] of plan.stages.entries()) {
    if (signal.aborted) break;
    state.stage = index;
    // 所有上游结果都可用后，先检查本阶段的全部参数。不能因末分支参数错误，令前面的分支已发出命令。
    const inputs = new Map<string, Workflow>();
    function fail(job: Job, error: unknown) {
      stop.abort();
      const detail = error instanceof Error ? error.message : String(error);
      const at = Date.now();
      const run: WorkflowRun = { ...initialRun(at, plan.physical), status: 'failed', finished: at,
        log: [{ node: '', at, text: message('子流程失败'), detail }],
        diagnostics: [{ stage: 'prepare', detail, hint: message('请核对失败节点的输入、单位和设备能力。') }] };
      state.branches[job.call.id] = { title: job.title, run };
      emit();
    }
    for (const job of stage) {
      try { inputs.set(job.call.id, argumentsFor(job.flow, job.call, t, state)); }
      catch (error) { fail(job, error); break; }
    }
    if (signal.aborted) break;
    const tasks = new Map<string, Promise<void>>();
    const perform = async (job: Job) => {
      if (job.after.length) await Promise.all(job.after.map(id => tasks.get(id)));
      if (signal.aborted) return;
      const put = (run: WorkflowRun) => {
        state.branches[job.call.id] = { title: job.title, run };
        emit();
      };
      try {
        const flow = inputs.get(job.call.id)!;
        let hardware;
        if (job.review) {
          if (!sessions) throw new Error(t('请在桌面版中连接仪器后运行。'));
          // 跨阶段可能发生断线重连。先核对原预检票据，再用本阶段的输入值复检。
          const original = reviewWorkflow(job.flow, devices, sessions, t);
          if (original.plan?.ticket !== job.review.ticket) throw new Error(original.error || t('实机参数或连接已变化，请重新确认。'));
          const checked = reviewWorkflow(flow, devices, sessions, t);
          if (!checked.plan) throw new Error(checked.error);
          hardware = openWorkflow(flow, devices, sessions, checked.plan.ticket, t);
        }
        const result = await executeWorkflow(flow, devices, signal, put, undefined, hardware, records, virtual, files);
        if (result.status !== 'completed') stop.abort();
        put(result);
      } catch (error) {
        fail(job, error);
      }
    };
    for (const job of stage) tasks.set(job.call.id, perform(job));
    await Promise.all(tasks.values());
  }
  return combineResults(plan, state, started, signal.aborted, t);
}
