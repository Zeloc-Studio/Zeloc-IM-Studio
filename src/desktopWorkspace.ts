import {z} from 'zod';
import {navigateRequest,appReadSchema,appActionSchema,appError,type AppReply} from './aiWorkspaceProtocol';
import type {Workflow} from './workflow';
import type {createAiWorkspaceAdapter} from './aiWorkspaceAdapter';

export {navigateRequest};
export const workspaceRequest = z.strictObject({
  type:z.literal('workspace'), describe:z.string().min(1).max(80).optional(), read:appReadSchema.optional(), action:appActionSchema.optional(),
}).refine(r => [r.read,r.action,r.describe].filter(Boolean).length===1);
type Request = z.infer<typeof workspaceRequest> | z.infer<typeof navigateRequest>;
type Api = ReturnType<typeof createAiWorkspaceAdapter>;
export type WorkspaceContext = {
  adapter:Api; follow:boolean; simulation:boolean; editing:boolean;
  runId?:string; recordingId?:string;
  stillGranted:()=>boolean;
  directCommand:(deviceId:string,command:string,stillGranted:()=>boolean,generation?:number)=>Promise<AppReply>;
  startStored:(flow:Workflow,revision:string,debug:boolean)=>AppReply;
};
export type OwnedTasks = {workflow?:string; recording?:string};

// 仅模拟设置模型的两种操作不用于实机；实机写入经设备会话或工作流驱动执行。
const simulationActions = ['device.setting','device.scope'];
const common = appActionSchema.options.map(s=>s.shape.type.value).filter(name=>!simulationActions.includes(name));
export function workspaceAccess(simulation:boolean) {
  return { actions:simulation ? [...common,...simulationActions] : common, scopes:appReadSchema.shape.scope.unwrap().options };
}

export function workspaceCall(r: Request, ctx: WorkspaceContext, owned: OwnedTasks): AppReply | Promise<AppReply> {
  const {adapter, simulation, follow} = ctx;
  if (!ctx.stillGranted()) return appError('closed','Session expired or revoked.');
  if (r.type==='workspace' && r.describe) {
    const name=r.describe;
    const schema=name==='read' ? appReadSchema : workspaceAccess(simulation).actions.includes(name)
      ? appActionSchema.options.find(a=>a.shape.type.value===name) : undefined;
    if (!schema) return appError('not_authorized','Check available actions in overview.');
    return {ok:true,data:{schema:z.toJSONSchema(schema,{io:'input',unrepresentable:'any'})}};
  }
  if (r.type==='workspace' && r.read) {
    const answer=adapter.read(r.read);
    if (!answer.ok) return answer;
    const data={...answer.data};
    if (r.read.scope==='overview') Object.assign(data,{followAiActions:follow,...workspaceAccess(simulation)});
    // 设备页的编辑值来自模拟器。实机身份和当前读数通过 inspect 返回，防止把模拟值当成仪器状态。
    if (!simulation && r.read.scope==='device') {
      for (const k of ['channels','scope','readings','online','identity']) delete data[k];
      data.stateSource='Use inspect with deviceId for hardware status and cached readings';
    }
    return {ok:true,data};
  }
  const a=r.type==='navigate'?r:r.action!;
  if (!workspaceAccess(simulation).actions.includes(a.type))
    return appError('not_authorized','This operation is unavailable in the current environment.');
  if (ctx.editing) return appError('human_editing','The local user is editing. Read the target again later.');
  if (!simulation && a.type==='device.command') {
    const target=adapter.read({scope:'device',id:a.id,offset:0,limit:1});
    if (!target.ok) return target;
    if (target.data.revision!==a.revision) return appError('stale','Device or session changed. Read the device again.');
    return ctx.directCommand(a.id,a.command,ctx.stillGranted);
  }
  if (!simulation && a.type==='workflow.start') {
    const target=adapter.read({scope:'workflow',id:a.id,offset:0,limit:1});
    if (!target.ok) return target;
    if (target.data.revision!==a.revision || target.data.runRevision!==a.runRevision)
      return appError('stale','Workflow or run changed. Read the workflow again.');
    return ctx.startStored(target.data.workflow as Workflow,a.revision,!!a.debug);
  }
  if (a.type==='workflow.control' && (owned.workflow!==a.id || ctx.runId!==a.id))
    return appError('not_owner','Only the current session’s run can be controlled.');
  if (a.type==='recording.stop' && (!owned.recording || owned.recording!==ctx.recordingId))
    return appError('not_owner','Only a recording started by this session can be stopped.');
  const result=adapter.apply(a,follow,true);
  if (!(result instanceof Promise) && result.ok) {
    if (a.type==='workflow.start') owned.workflow=a.id;
    if (a.type==='recording.start') owned.recording=a.id;
    if (a.type==='recording.stop') owned.recording=undefined;
  }
  return result;
}
