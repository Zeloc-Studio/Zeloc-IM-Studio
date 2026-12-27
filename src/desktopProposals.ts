import { catalogRequest } from './desktopCatalog';
import { external } from './workflowCommunication';
import { z } from 'zod';
import { draftSchema, prepareWorkflow, workflowCatalog } from './aiWorkflowDraft';
import { driverHistory, driverTask, planDriverChange, type DriverPackage } from './driverPackages';
import { extensionProfiles, type ExtensionManifest, type InstalledExtension } from './extensions';
import {devicePluginProfile} from './catalog';
import { planPlugin } from './pluginLifecycle';
import { describeInstrument } from './instrumentCapabilities';
import { translate, type Language } from './i18n';
import { makeId, type Device } from './model';
import { extraReadings } from './workflowActions';
import { workflowRunIssue, type Workflow } from './workflow';
import { workflowCapabilities } from './workflowCapabilities';
import type { WorkflowRun } from './workflowRunner';
import type { WorkflowSessions } from './physicalWorkflow';

import {adaptRequest} from './desktopAdapt';
import {experimentRequest,connectionRequest,reportRequest} from './desktopExperiment';
import {estimateCutoffHz} from './workflowData';
import {pluginToolRequest} from './desktopPluginTools';
import {pluginManageRequest,planPluginControl,type PluginControl} from './desktopPluginControl';
import {workspaceRequest,navigateRequest,workspaceAccess} from './desktopWorkspace';

const id = z.string().min(1).max(256);
const bindings = z.strictObject({ meter: id.optional(), supply: id.optional(), generator: id.optional(), scope: id.optional() });
export const desktopRequest = z.discriminatedUnion('type', [
  catalogRequest, experimentRequest, connectionRequest, reportRequest, adaptRequest,
  pluginToolRequest, pluginManageRequest, workspaceRequest, navigateRequest,
  z.strictObject({ type: z.literal('inspect'), deviceId: id.optional(), catalog: z.boolean().optional() }),
  z.strictObject({ type: z.literal('status'), id: id.optional() }),
  z.strictObject({ type: z.literal('stop'), id }),
  z.strictObject({ type: z.literal('propose'), draft: draftSchema, bindings }),
  z.strictObject({ type: z.literal('driver'), deviceId: id, patch: z.record(z.string(), z.unknown()) }),
  z.strictObject({ type: z.literal('plugin'), manifest: z.record(z.string(), z.unknown()) }),
]);
export type DesktopContext = {
  devices: Device[]; extensions: InstalledExtension[]; language: Language; simulation: boolean;
  readTarget?: (scope:'workbench'|'workflow',id:string)=>{name:string;revision:string}|undefined;
  sessions: Pick<WorkflowSessions, 'connectionFor'>;
};
export type Proposal = { id: string; name: string } & (
  | PluginControl
  | { type: 'propose'; flow: Workflow }
  | { type: 'driver'; deviceId: string; manifest: DriverPackage }
  | { type: 'plugin'; manifest: ExtensionManifest }
);
type Request = z.infer<typeof desktopRequest>;

function find(devices: Device[], deviceId: string) {
  const matches = devices.filter(d => d.id === deviceId);
  if (matches.length !== 1) throw new Error('Unknown or ambiguous profile ID');
  return matches[0];
}

// 只返回本机会话已持有的快照。查询目录不触发通讯，不把用户的其他记录、插件内容和连接串传出。
export function inspectDesktop(input: Extract<Request, {type:'inspect'}>, context: DesktopContext) {
  const { devices, language, extensions, sessions, simulation } = context;
  const selected = input.deviceId ? [find(devices, input.deviceId)] : devices;
  const contributed=extensionProfiles(extensions);
  const profiles = selected.map(device => {
    const { id, kind, vendor, model, address } = device;
    const view = simulation ? undefined : sessions.connectionFor(device);
    const mismatch = !!(view?.mappingMismatch || view?.meterIdentityMismatch || view?.generatorProfile?.mismatch);
    const status = simulation ? 'simulation' : mismatch ? 'identityMismatch' : view?.status ?? 'offline';
    const online = status === 'connected';
    const profile = { id, kind, categoryName:devicePluginProfile(device,contributed)?.categoryName, vendor, model, address, status, busy: !!view?.workflowBusy };
    if (!input.deviceId) return profile;
    return { ...profile, identity: online ? view?.identity : undefined, capabilities: describeInstrument(device),
      cached: online ? { meter: view?.reading, supply: view?.supplyReading, driver: view?.driverReadings } : undefined,
      adaptation: driverTask(device, '', '', ''), extraReadings: extraReadings(device).map(f => ({ feature: f.key, unit: f.unit })) };
  });
  const catalog = input.catalog ? workflowCatalog(devices, extensions, language) : undefined;
  return { ok: true, simulation, execution:'automatic', requiresDesktopConfirmation:false, profiles, catalog: catalog && { ...catalog, simulationOnly: undefined,
    grantsControl: false, requiresDesktopConfirmation: false }, workspace:workspaceAccess(simulation),
    permissions: ['inspect','experiment','connection','adapt','report','catalog','propose','driver','plugin','pluginTool','pluginManage','workspace','navigate','status','stopOwnRun'] };
}

export function prepareProposal(input: Exclude<Request, { type:'status'|'inspect'|'stop'|'pluginTool'|'workspace'|'navigate'|'experiment'|'adapt'|'connection'|'report'|'catalog' }>, context: DesktopContext): Proposal {
  const { devices, extensions, language } = context;
  const id = makeId();
  if (input.type==='pluginManage') {
    const control=planPluginControl(input,context);
    return {...control,id,name:control.manifest.name};
  }
  if (input.type === 'plugin') {
    const result = planPlugin(extensions, input.manifest);
    if ('error' in result) throw new Error(translate(language, result.error, { path: result.path ?? 'JSON' }));
    return { type: input.type, id, name: result.manifest.name, manifest: result.manifest };
  }
  if (input.type === 'driver') {
    const device = find(devices, input.deviceId);
    const { manifest } = planDriverChange(device, input.patch, driverHistory(device));
    return { type: input.type, id, name: manifest.name, deviceId: device.id, manifest };
  }
  const { bindings, draft } = input;
  const allowed = new Set<string>();
  const bound = Object.entries(bindings).map(([role, target]) => {
    const device = find(devices, target);
    if ((role === 'meter' ? 'dmm' : role) !== device.kind) throw new Error('Wrong instrument role: ' + role);
    allowed.add(device.id);
    return device;
  });
  // 模板只看明确指定的档案。自由草稿中允许多个同类设备，但每一个目标都需要显式给出。
  for (const step of [...draft.steps ?? [], ...draft.edits ?? []]) {
    for (const key of ['device','source','generator']) {
      const ref = step.parameters?.[key];
      if (typeof ref === 'string' && ref) allowed.add(find(devices, ref).id);
    }
  }
  for (const {data} of draft.workflow?.nodes ?? []) {
    for (const ref of ['device' in data && data.device, 'source' in data && data.source, 'generator' in data && data.generator]) {
      if (ref) allowed.add(find(devices, ref).id);
    }
  }
  const required = draft.template === 'stability' ? [bindings.meter] : draft.template === 'bode'
    ? [bindings.scope, bindings.generator] : draft.template ? [bindings.meter, bindings.supply] : [];
  if (required.some(value => !value)) throw new Error('Explicit template bindings required');
  const scope = [...bound, ...devices.filter(d => allowed.has(d.id) && !bound.includes(d))];
  const { workflow } = prepareWorkflow(draft, draft.template ? bound : scope, extensions, language);
  const name = workflow.name || translate(language, workflow.template ?? '工作流');
  const flow: Workflow = { ...workflow, name, id };
  if (!flow.nodes.some(n => 'device' in n.data)) throw new Error('No instrument selected');
  for (const { data } of flow.nodes) {
    if (data.kind === 'scpi' && !data.link || data.kind === 'replay') throw new Error('Legacy raw commands and replay are unavailable in desktop proposals');
    if (data.kind === 'scpi' && data.link && external(data.link)) continue;
    if ('device' in data && !allowed.has(data.device)) throw new Error('Explicit profile ID required');
    if (data.kind === 'measure' && data.source && !allowed.has(data.source)) throw new Error('Missing supply binding');
    if (data.kind === 'capture' && data.generator && !allowed.has(data.generator)) throw new Error('Missing generator binding');
  }
  const issue = workflowRunIssue(flow, devices);
  if (issue) throw new Error((issue.node ?? '') + ' · ' + translate(language, issue.reason));
  return { type: input.type, id, name, flow };
}

export function proposalSummary(p: Proposal, context: DesktopContext) {
  return { id: p.id, name: p.name, type: p.type, stage: p.type==='propose' && !context.simulation ? 'testing' : 'running', execution:'automatic',
    ...(p.type === 'propose' && { checks: workflowCapabilities(p.flow.nodes, context.devices) }) };
}

// 只汇报本次提案的结果。大波形继续保存在本地记录，避免一轮读取搬运全部原始帧。
export function runSummary(run: WorkflowRun) {
  const values = new Map<string, { n: number; min: number; max: number; mean: number; unit: string }>();
  for (const point of run.points) {
    if (point.kind !== 'voltage' && point.kind !== 'reading') continue;
    const x = point.kind === 'voltage' ? point.voltage : point.value;
    const s = values.get(point.node) ?? { n: 0, min: x, max: x, mean: 0, unit: point.kind === 'voltage' ? 'V' : point.unit };
    s.min = Math.min(s.min, x); s.max = Math.max(s.max, x);
    s.mean += (x - s.mean) / ++s.n;
    values.set(point.node, s);
  }
  return { status: run.status, physical: !!run.physical, active: run.active, started: run.started, finished: run.finished,
    cutoffHz:estimateCutoffHz(run), bandwidthHz:estimateCutoffHz(run,true), diagnostics:run.diagnostics, outputStates:run.outputStates,
    samples: run.points.length, readings: Object.fromEntries(values), recent: run.points.slice(-256),
    failedChecks: run.failedChecks, cleanupFailed: !!run.cleanupFailed, log: run.log.slice(-8),
    outputs: Object.entries(run.nodeDetails ?? {}).map(([node,d]) => ({node, output: d.output, failure: d.failure})) };
}
