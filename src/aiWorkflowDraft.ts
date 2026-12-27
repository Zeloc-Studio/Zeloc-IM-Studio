import { z } from 'zod';
import { workflowConfigSchema } from './configTransfer';
import { extensionsFor, nodeContract, nodeFromExtension, presetParameters, supportsPresetExtension, type InstalledExtension } from './extensions';
import { translate, type Language } from './i18n';
import { makeId, type Device } from './model';
import { createStabilityWorkflow, createWorkflow, dataInput, dataOutput, replaceWorkflowEdge, restoreWorkflow, workflowNodeIssues, workflowRunIssue, type StoredWorkflow, type Workflow } from './workflow';
import { actionFeatures } from './workflowActions';
import { workflowCapabilities } from './workflowCapabilities';
import { tidyWorkflow, workflowPorts } from './workflowLayout';
import { appendPresetNode, createPresetNode, workflowPalette } from './workflowPalette';

export const templateSchema = z.enum(['stability', 'voltage', 'iv', 'bode']);
const id = z.string().min(1).max(256);
const parameters = z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9]*$/), z.union([z.number(), z.boolean(), z.string().max(4000)]));
export const draftSchema = z.strictObject({
  template: templateSchema.optional(),
  workflow: workflowConfigSchema.optional(),
  name: z.string().trim().min(1).max(120).optional(),
  steps: z.array(z.strictObject({
    preset: id, key: id.optional().describe('Local alias for use by later steps.'),
    inputs: z.array(id).min(1).max(2).optional().describe('IDs or earlier step keys for inputs A and B.'),
    after: id.optional(), handle: z.enum(['each', 'done', 'next', 'fail']).optional(),
    parameters: parameters.optional(), title: z.string().trim().min(1).max(80).optional(),
  })).max(100).optional(),
  edits: z.array(z.strictObject({ nodeId: id, parameters })).max(200).optional(),
});
type Draft = z.infer<typeof draftSchema>;

export function workflowCatalog(devices: Device[], extensions: InstalledExtension[], language: Language) {
  const builtins = workflowPalette.map(({ id, group, label, hint }) => {
    const data = createPresetNode(id, devices);
    return { id, group: translate(language, group), label: translate(language, label), hint: translate(language, hint),
      ...nodeContract(data), ...(data.kind === 'scpi' && data.link ? { scope: 'local' } : {}),
      defaults: data, pluginAllowed: supportsPresetExtension(id) };
  });
  const installed = extensionsFor(extensions, 'workflow').map(({ id, name, contribution }) => {
    const data = nodeFromExtension(contribution, devices);
    return { id: 'extension:' + id, label: name, ...nodeContract(data), defaults: data, pluginAllowed: false };
  });
  return {
    simulationOnly: true, grantsControl: false, templates: templateSchema.options,
    presets: [...builtins, ...installed],
    features: actionFeatures.map(f => ({ ...f, label: translate(language, f.label) })),
  };
}

export function reviewDraft(flow: Workflow, devices: Device[], language: Language) {
  const issues = workflowNodeIssues(flow, devices);
  const first = workflowRunIssue(flow, devices, issues);
  const details = [...issues].map(([node, key]) => ({ node, reason: translate(language, key) }));
  if (first && !issues.has(first.node ?? '')) details.unshift({ node: first.node ?? '', reason: translate(language, first.reason) });
  return { valid: !first, issues: details, grantsControl: false, simulationOnly: true,
    ports: flow.nodes.map(n => ({ id: n.id, ...workflowPorts(n.data) })),
    physicalProfileChecks: { source: 'staticProfile', grantsControl: false, checks: workflowCapabilities(flow.nodes, devices) } };
}

function checkSize(flow: Workflow) {
  if (flow.nodes.length > 200 || flow.edges.length > 500) throw new Error('Draft limit: 200 nodes, 500 edges.');
}

// 生成和诊断只操作临时对象，预览不隐式写入用户流程、启动运行或占用设备。
export function prepareWorkflow(draft: Draft, devices: Device[], extensions: InstalledExtension[], language: Language, existing?: Workflow) {
  if ([existing, draft.workflow, draft.template].filter(Boolean).length > 1) throw new Error('Choose one source: id, workflow or template.');
  let flow: Workflow = existing ?? (draft.workflow ? restoreWorkflow(draft.workflow as StoredWorkflow)
    : draft.template === 'stability' ? createStabilityWorkflow(devices) : createWorkflow(devices, draft.template));
  checkSize(flow);
  if (draft.name) flow = { ...flow, name: draft.name };
  for (const edit of draft.edits ?? []) {
    if (!flow.nodes.some(n => n.id === edit.nodeId)) throw new Error('Unknown node: ' + edit.nodeId);
    flow = { ...flow, nodes: flow.nodes.map(n => n.id === edit.nodeId
      ? { ...n, data: presetParameters(n.data, edit.parameters) } : n) };
  }
  const steps = draft.steps ?? [];
  const added: string[] = [];
  const installed = extensionsFor(extensions, 'workflow');
  const keys = new Map(flow.nodes.map(n => [n.id, n.id]));
  for (const step of steps) {
    if (step.key && keys.has(step.key)) throw new Error('Duplicate step key: ' + step.key);
    const after = step.after ? keys.get(step.after) : added.at(-1) ?? (flow.nodes.length === 2 ? flow.nodes.find(n => n.data.kind === 'start')?.id : undefined);
    const anchor = flow.nodes.find(n => n.id === after);
    if (!anchor || ['end', 'nextPoint'].includes(anchor.data.kind)) throw new Error('Select an executable anchor in after.');
    if (step.handle && !workflowPorts(anchor.data).outputs.includes(step.handle)) throw new Error('Invalid execution handle.');
    const extension = installed.find(entry => step.preset === 'extension:' + entry.id);
    if (extension && step.parameters && Object.keys(step.parameters).length) throw new Error('Extension preset parameters come from its manifest.');
    const sources = (step.inputs ?? []).map(key => {
      const node = flow.nodes.find(n => n.id === keys.get(key));
      if (!node || !dataOutput(node.data)) throw new Error('Unknown data source: ' + key);
      return node;
    });
    const data = extension ? nodeFromExtension(extension.contribution, devices)
      : presetParameters(createPresetNode(step.preset, devices, anchor.data, dataOutput(sources[0]?.data ?? anchor.data)), step.parameters);
    const result = appendPresetNode(flow, data, step.title ?? extension?.name, after, undefined, step.handle);
    flow = result.flow;
    if (step.key) keys.set(step.key, result.id);
    // 显式来源覆盖自动匹配。A、B 独立接线，最终仍走编辑器的顺序、类型、单位校验。
    for (const [index, source] of sources.entries()) {
      const port = dataOutput(source.data)!;
      const target = index ? port + 'B' : port;
      if (!dataInput(data).some(input => input === target)) throw new Error('Unsupported data input: ' + target);
      const edge = { id: makeId(), source: source.id, target: result.id, sourceHandle: port, targetHandle: target };
      flow = { ...flow, edges: [...replaceWorkflowEdge(flow, edge), edge] };
      if (data.kind === 'output' || data.kind === 'generator') {
        flow = { ...flow, nodes: flow.nodes.map(n => n.id === result.id ? { ...n, data: { ...data, useInput: true } } : n) };
      }
    }
    added.push(result.id);
    checkSize(flow);
  }
  const workflow = steps.length ? tidyWorkflow(flow) : flow;
  return { workflow, added, ...reviewDraft(workflow, devices, language) };
}
