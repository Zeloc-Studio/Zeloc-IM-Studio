import {executeWorkflow, type WorkflowRun} from './workflowRunner';
import type {Workflow} from './workflow';
import type {DesktopContext} from './desktopProposals';
import type {useWorkflowSession} from './useWorkflowSession';
import {translate, type MessageKey} from './i18n';

export const desktopAccessMs = 24 * 60 * 60 * 1000;

export function grantActive(epoch:number, current:number, expires:number, expectedSimulation:boolean, simulation:boolean) {
  return epoch===current && Date.now()<expires && expectedSimulation===simulation;
}

type ExecutionContext = DesktopContext & {local:ReturnType<typeof useWorkflowSession>};
type Operation = {
  flow:Workflow;
  debug:boolean;
  context:()=>ExecutionContext;
  active:()=>boolean;
  unchanged:()=>boolean;
  signal:AbortSignal;
  onStart:(preview?:WorkflowRun)=>void;
  onFailure:(failure:string, preview?:WorkflowRun)=>void;
};

// 同一实机任务在预跑前后必须指向完全相同的一组设备、连接代次和参数。票据不传出桌面端。
export async function executeAuthorizedFlow(op:Operation) {
  const {flow,context,active,signal}=op;
  if (!active()) return;
  const initial=context();
  const t=(key:MessageKey)=>translate(initial.language,key);
  let preview:WorkflowRun|undefined;
  const failed=(detail:string)=>op.onFailure(detail,preview);
  const unchanged=()=>active() && !signal.aborted && initial.simulation===context().simulation && op.unchanged();
  let ticket:string|undefined;
  if (!initial.simulation) {
    const before=initial.local.review(flow);
    if (!before.plan) return failed(before.error);
    ticket=before.plan.ticket;
    const deadline=new AbortController();
    const timer=setTimeout(()=>deadline.abort(),120000);
    try {
      preview=await executeWorkflow(flow,initial.devices,AbortSignal.any([signal,deadline.signal]),()=>{});
    } finally { clearTimeout(timer); }
    if (!active()) return;
    if (signal.aborted) return failed(t('预跑已停止，实机未启动。'));
    if (deadline.signal.aborted || preview.status!=='completed') {
      const failed = Object.values(preview.nodeDetails ?? {}).find(node => node.failure)?.failure;
      const hint = failed ? translate(initial.language, failed.key, failed.values) : '';
      return op.onFailure([t('预跑未通过，实机未启动。'), hint].filter(Boolean).join(' '), preview);
    }
    const after=context().local.review(flow);
    if (!after.plan || ticket!==after.plan.ticket) return failed(t('执行目标或会话已变化。'));
  }
  if (!unchanged()) return failed(t('执行目标或会话已变化。'));
  if (!context().local.start(flow,op.debug,'ai',ticket,unchanged))
    return failed(t('任务启动失败，请检查当前操作与设备占用情况。'));
  op.onStart(preview);
}
