import { z } from 'zod';
import { matchAdapter, parseResponse } from './adapterCore';
import { selectAdapter } from './adapterRegistry';
import type { AppReply } from './aiWorkspaceProtocol';
import type { DesktopContext } from './desktopProposals';
import {
  applyDriverChange, driverHistory, driverPackageSchema, driverQuery, driverTask, planDriverChange,
  readInstalledDriver, sameDriverDefinition, type DriverInstall, type DriverPackage,
} from './driverPackages';
import { translate, type MessageKey } from './i18n';
import { describeInstrument } from './instrumentCapabilities';
import { diagnoseConnection } from './instrumentDiagnosis';
import { makeId, type Device } from './model';

const pkg = driverPackageSchema.shape;
const evidence = z.strictObject({
  manual: z.string().trim().min(1).max(512).regex(/^[^\0\r\n]+$/),
  page: z.string().trim().min(1).max(80).regex(/^[^\0\r\n]+$/),
  field: pkg.fields.element,
  samples: z.array(pkg.samples.element.omit({key:true})).min(1).max(32),
  channels: pkg.channels,
  manufacturers: pkg.manufacturers,
});
const actions = {
  diagnose: [], draft: ['evidence'], check: ['patch'], verify: ['packageId','version','feature'],
  rollback: ['packageId','version'], remove: ['packageId','version'],
} as const;

export const adaptRequest = z.strictObject({
  type:z.literal('adapt'), action:z.enum(['diagnose','draft','check','verify','rollback','remove']),
  deviceId:z.string().min(1).max(256), feature:z.string().regex(/^(?:driver\.)?[a-z][A-Za-z0-9]{0,47}$/).optional(),
  channel:z.number().int().min(1).max(4).optional(), packageId:pkg.id.optional(), version:pkg.version.optional(),
  evidence:evidence.optional(), patch:z.record(z.string(),z.unknown()).optional(),
}).superRefine((request, ctx) => {
  const required = actions[request.action];
  const allowed = new Set(['type','action','deviceId',...required]);
  if (request.action === 'diagnose') allowed.add('feature');
  if (request.action === 'verify' || request.action === 'diagnose') allowed.add('channel');
  const invalid = (key:string) => ctx.addIssue({code:'custom',path:[key],message:'Invalid adaptation arguments'});
  for (const key of required) if (request[key] === undefined) invalid(key);
  for (const key of Object.keys(request)) if (!allowed.has(key)) invalid(key);
});

type Request = z.infer<typeof adaptRequest>;
type AdaptActions = {
  stillGranted: () => boolean;
  directCommand: (deviceId:string, command:string, stillGranted:()=>boolean, generation?:number) => Promise<AppReply>;
  apply: (device:Device, adapter:Device['adapter']) => boolean;
};

function diagnose(device:Device, ctx:DesktopContext, key?:string, channel?:number) {
  const view = ctx.simulation ? undefined : ctx.sessions.connectionFor(device);
  const issue = ctx.simulation ? undefined : diagnoseConnection(view);
  const installed = readInstalledDriver(device);
  const task = driverTask(device,'','','');
  let history:DriverInstall|undefined;
  try { history = driverHistory(device); }
  catch { task.reason = '驱动历史损坏，请先导出档案并检查本地存储。'; }
  if (history && !installed) task.reason = '档案已被手工修改，不能覆盖。';
  const profile = describeInstrument(device);
  const channels = view?.physicalChannels ?? profile.channels;
  const target = profile.features.find(f => f.key === key);
  const field = selectAdapter(device)?.fields.find(f => f.key === key);
  const t = (key:MessageKey) => translate(ctx.language,key);
  const hints: {code:string; advice:string}[] = [];
  const hint = (code:string, message:MessageKey) => hints.push({code,advice:t(message)});
  if (issue) hint(issue.code,issue.advice);
  if (task.reason) hint('driver_locked',task.reason as MessageKey);
  if (profile.driver === 'invalid') hint('invalid_mapping','请修复档案中的自定义映射，再重新连接。');
  if (channel && channels && channel > channels) hint('invalid_channel','请检查驱动字段、只读命令和通道。');
  if (key) {
    if (target?.access === 'unsupported') hint('unsupported','驱动明确标注此功能不受支持，请核对型号与手册。');
    else if (target?.access === 'unmapped') hint('unmapped','该功能尚未映射，请提供手册出处、命令和应答样例。');
    else if (!target || target.access === 'unknown') hint('unknown','当前驱动未声明此功能，请先核对手册。');
    else if (field?.readRequires || field?.requires) hint('conditional','该参数有前置条件，请回读关联设置并核对允许值。');
  }
  return {
    ok:true, action:'diagnose', deviceId:device.id, simulation:ctx.simulation,
    status:ctx.simulation ? 'simulation' : view?.status ?? 'offline', driver:profile.driver, channels,
    feature:key && { key, access:target?.access ?? 'unknown', unit:target?.unit, evidence:target?.evidence,
      readRequires:field?.readRequires, writeRequires:field?.requires },
    installed:installed && { id:installed.id, version:installed.version, source:installed.source,
      fields:installed.fields.map(f => ({key:f.key,type:f.type,unit:f.unit,global:f.global})),
      rollbackVersion:history?.previous[0]?.version },
    canExtend: !task.reason && device.kind !== 'generic', reason:task.reason && t(task.reason as MessageKey),
    hints, sent:false,
  };
}

// 仅把用户提供的出处、查询与样例整理为数据。草稿沿用当前型号和原有字段，不从手册文本执行指令。
function draft(device:Device, input:z.infer<typeof evidence>, current?:DriverPackage) {
  const source = input.manual + ' · ' + input.page;
  const sources = current?.source.split(' | ') ?? [];
  if (!sources.includes(source)) sources.push(source);
  const old = current?.fields ?? [];
  const versions = current?.version.split('.').map(Number);
  const version = versions ? [versions[0],versions[1],versions[2]+1].join('.') : '1.0.0';
  return {
    format:'zeloc.driver', kind:device.kind, vendor:device.vendor, model:device.model,
    name:current?.name ?? device.model.slice(0,80) + ' · SCPI', id:current?.id ?? 'local.' + makeId(), version,
    source:sources.join(' | '),
    channels:input.channels ?? current?.channels, manufacturers:input.manufacturers ?? current?.manufacturers,
    fields:[...old,input.field],
    samples:[...current?.samples ?? [],...input.samples.map(s => ({...s,key:input.field.key}))],
  };
}

function preview(device:Device, raw:unknown, history?:DriverInstall) {
  const next = planDriverChange(device,raw,history);
  const patch = next.manifest;
  const before = history?.manifest.fields ?? [];
  const diff = {
    added:patch.fields.filter(f => !before.some(g => g.key === f.key)).map(f => f.key),
    removed:before.filter(f => !patch.fields.some(g => g.key === f.key)).map(f => f.key),
    changed:patch.fields.filter(f => before.some(g => g.key === f.key && !sameDriverDefinition(f,g))).map(f => f.key),
  };
  const replay = patch.samples.map(s => {
    const field = patch.fields.find(f => f.key === s.key)!;
    return {key:s.key, value:parseResponse(field,s.response),unit:field.unit};
  });
  return {ok:true,deviceId:device.id,patch,diff,replay,previousVersion:history?.manifest.version,sent:false};
}

async function verify(device:Device, ctx:DesktopContext, input:Request, manifest:DriverPackage, actions:AdaptActions) {
  const view = ctx.simulation ? undefined : ctx.sessions.connectionFor(device);
  const field = manifest.fields.find(f => f.key === input.feature?.replace(/^driver\./,''));
  if (!field || !device.adapter) return {ok:false,code:'missing_field'};
  const channel = input.channel ?? 1;
  if (channel > device.adapter.channels || (field.global && channel !== 1)) return {ok:false,code:'invalid_channel'};
  if (ctx.simulation || view?.simulation) return {ok:false,code:'wrong_environment'};
  if (view?.status !== 'connected' || view.connectionId === undefined) return {ok:false,code:'session_lost'};
  if (view.workflowBusy) return {ok:false,code:'busy'};
  if (view.iviDriver || view.mappingMismatch || view.generatorProfile?.mismatch || view.meterIdentityMismatch ||
      !view.mapping?.custom || view.mapping.match !== 'exact' ||
      !sameDriverDefinition(view.mapping.adapter,device.adapter) ||
      matchAdapter(device.adapter, device, view.identity ?? '') !== 'exact') return {ok:false,code:'identity_mismatch'};
  // 只接受安装过且与当前连接使用同一映射的字段，禁止用调用参数直接指定实机命令。
  const command = driverQuery(device.adapter,field.key,channel);
  const reply = await actions.directCommand(device.id,command,actions.stillGranted,view.connectionId);
  if (!actions.stillGranted()) return {ok:false,code:'closed'};
  if (!reply.ok) return reply;
  const answer = reply.data.reply as {response?:string;physical?:boolean} | undefined;
  if (reply.data.operation !== 'query' || !answer?.physical || !answer.response) return {ok:false,code:'invalid_reply'};
  const info = {deviceId:device.id,physical:true,feature:field.key,channel,command,unit:field.unit,
    version:manifest.version,packageId:manifest.id,response:answer.response.slice(0,2048)};
  try {
    const value = parseResponse(field,answer.response);
    return {ok:true,...info,value,workflowFeature:field.type === 'number' ? 'driver.' + field.key : undefined};
  } catch {
    return {ok:false,...info,code:'parse_failed',message:translate(ctx.language,'应答与解析规则不符。')};
  }
}

export async function runAdapt(input:Request, ctx:DesktopContext, actions:AdaptActions) {
  if (!actions.stillGranted()) return {ok:false,code:'closed'};
  const targets = ctx.devices.filter(d => d.id === input.deviceId);
  if (targets.length !== 1) return {ok:false,code:'invalid_target'};
  const device = targets[0];
  try {
    if (input.action === 'diagnose') return diagnose(device,ctx,input.feature?.replace(/^driver\./,''),input.channel);
    const installed = driverHistory(device);
    const current = readInstalledDriver(device);
    if (installed && !current) return {ok:false,code:'profile_changed'};
    if (input.action === 'draft' || input.action === 'check') {
      const raw = input.action === 'draft' ? draft(device,input.evidence!,current) : input.patch;
      return preview(device,raw,installed);
    }
    if (!installed || !current) return {ok:false,code:'not_installed'};
    if (current.id !== input.packageId || current.version !== input.version) return {ok:false,code:'stale'};
    if (input.action === 'verify') return await verify(device,ctx,input,current,actions);
    if (input.action !== 'remove' && input.action !== 'rollback') return {ok:false,code:'invalid_action'};
    const view = ctx.simulation ? undefined : ctx.sessions.connectionFor(device);
    if (view && (view.workflowBusy || !['offline','error'].includes(view.status))) return {ok:false,code:'disconnect_first'};
    if (input.action === 'rollback' && !installed.previous.length) return {ok:false,code:'no_previous_version'};
    const next = input.action === 'remove' ? undefined : planDriverChange(device,installed.previous[0],installed,true);
    if (!actions.stillGranted()) return {ok:false,code:'closed'};
    applyDriverChange(device,installed,next,actions.apply);
    return {ok:true,deviceId:device.id,action:input.action,previousVersion:current.version,version:next?.manifest.version,sent:false};
  } catch (error) {
    const message = error instanceof Error ? translate(ctx.language,error.message as MessageKey) : String(error);
    return {ok:false,code:input.action === 'verify' ? 'verification_failed' : 'driver_rejected',message:message.slice(0,512)};
  }
}
