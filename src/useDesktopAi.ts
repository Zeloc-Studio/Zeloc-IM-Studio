import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {translate,type MessageKey} from './i18n';
import { closeDesktopBridge, nextDesktopRequest, openDesktopBridge, replyDesktopRequest } from './desktopTransport';
import { desktopRequest, inspectDesktop, prepareProposal, proposalSummary, runSummary, type DesktopContext, type Proposal } from './desktopProposals';
import type { WorkflowRun } from './workflowRunner';
import type { useWorkflowSession } from './useWorkflowSession';
import { useStored } from './storage';
import {invoke} from '@tauri-apps/api/core';
import {readCatalog} from './desktopCatalog';
import {runPluginTool} from './desktopPluginTools';
import {currentPluginControl, type PluginResult} from './desktopPluginControl';
import {workspaceCall,type OwnedTasks,type WorkspaceContext} from './desktopWorkspace';
import {desktopAccessMs,executeAuthorizedFlow,grantActive} from './desktopExecution';
import {appError} from './aiWorkspaceProtocol';
import {runAdapt} from './desktopAdapt';
import {experimentPlan,changeConnection,reportContents} from './desktopExperiment';
import type {LabRecord} from './records';
import type {Device} from './model';
import type { Workflow } from './workflow';

type Options = DesktopContext & {
  local: ReturnType<typeof useWorkflowSession>;
  profiles:Device[];
  applyAdapter:(device:Device,adapter:Device['adapter'])=>boolean;
  records:LabRecord[];
  writeReport:(format:'html'|'csv',started:number,contents:string)=>Promise<string>;
  save: (flow: Workflow) => void;
  workspace: Omit<WorkspaceContext,'editing'|'stillGranted'|'startStored'>;
  stopRecording: () => void;
  executeChange: (p: Exclude<Proposal, {type:'propose'}>, stillGranted:()=>boolean) => Promise<PluginResult>;
  audit: (key: MessageKey, detail?: string) => void;
};
type Task = { proposal:Proposal; stage:'testing'|'running'|'finished'; failure?:string;
  pluginResult?:PluginResult; preview?:WorkflowRun; result?:WorkflowRun };

// 从打开到撤销只建立一份授权，所有异步任务都捕获发起时的代次，重新打开不能恢复旧任务。
export function useDesktopAi(options: Options) {
  const [lastRequest,setLastRequest]=useState(0);
  // 只保留用户选择的接入方式，不保存授权、端口或临时连接串。
  const [automatic,setAutomatic]=useStored('desktopAutomaticAccess',()=>true,v=>v===true);
  const environment=useRef(options.simulation);
  const owned=useRef<OwnedTasks>({});
  const [session, setSession] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<MessageKey>();
  const [task, render] = useState<Task>();
  const current = useRef<Task>(undefined);
  const latest = useRef(options);
  const active = useRef(0);
  const preflight = useRef<AbortController>(undefined);
  const until = useRef(0);
  function change(next?: Task) {
    current.current = next;
    render(next);
  }
  useLayoutEffect(() => {
    latest.current = options;
    if (owned.current.workflow!==options.workspace.runId) owned.current.workflow=undefined;
    if (owned.current.recording!==options.workspace.recordingId) owned.current.recording=undefined;
    const owner = current.current;
    const local = options.local.session;
    if (owner?.stage === 'running' && owner.proposal.type==='propose' && local?.source==='ai' && local.flowId === owner.proposal.id && local.run.status !== 'running') {
      change({ ...owner, stage: 'finished', result: local.run });
      options.audit('桌面 AI 流程已结束', owner.proposal.name + ' · ' + local.run.status);
    }
  });
  const busy = (item?: Task) => !!item && item.stage!=='finished';
  function stop(item: Task) {
    if (item.proposal.type!=='propose') return false;
    if (item.stage === 'testing') preflight.current?.abort();
    if (item.stage === 'running') {
      return latest.current.local.stopOwned(item.proposal.id);
    }
    return true;
  }
  function close() {
    active.current++;
    const item = current.current;
    if (item && busy(item)) stop(item);
    if (owned.current.workflow) latest.current.local.stopOwned(owned.current.workflow);
    if (owned.current.recording && owned.current.recording===latest.current.workspace.recordingId) latest.current.stopRecording();
    owned.current={};
    change();
    setSession('');
    setLastRequest(0);
    setConnecting(false);
    setError(undefined);
    until.current = 0;
    void closeDesktopBridge().catch(() => setError('桌面通道关闭失败，请退出程序后重试。'));
    latest.current.audit('桌面 AI 已关闭');
  }
  async function open() {
    if (session || connecting) return;
    const expires=Date.now()+desktopAccessMs;
    environment.current = latest.current.simulation;
    const epoch = ++active.current;
    setConnecting(true);
    setError(undefined);
    try {
      const key = await openDesktopBridge(automatic);
      if (epoch !== active.current) return;
      if (latest.current.simulation !== environment.current) { close(); return; }
      until.current = expires;
      setSession(key);
      latest.current.audit('桌面 AI 已开启');
    } catch (cause) {
      if (epoch === active.current) setError(String(cause).includes('local_bridge_busy')
        ? '自动接入通道已被占用，请检查其他实例，或关闭本机自动接入后重试。'
        : String(cause).includes('local_bridge_unavailable')
          ? '无法建立本机通道，请关闭本机自动接入后重试。'
          : '无法启动桌面通道，请重试。');
    } finally { if (epoch === active.current) setConnecting(false); }
  }

  function begin(proposal:Proposal, stillGranted:()=>boolean, storedRevision?:string, debug=false) {
    const ctx=latest.current;
    const summary=proposalSummary(proposal,ctx);
    const item:Task={proposal,stage:proposal.type==='propose' && !ctx.simulation?'testing':'running'};
    const valid=()=>current.current===item && stillGranted();
    const fail=(failure:string, preview?:WorkflowRun)=>{
      if (!valid()) return;
      change({...item,stage:'finished',failure,preview});
      ctx.audit('桌面 AI 操作失败',proposal.name+' · '+failure);
    };
    const exception=(e:unknown)=>fail(String(e instanceof Error?e.message:e).slice(0,400));
    change(item);
    ctx.audit('桌面 AI 自动执行',proposal.name+' · '+proposal.type);
    if (proposal.type==='propose') {
      const controller=new AbortController();
      preflight.current=controller;
      void executeAuthorizedFlow({
        flow:proposal.flow,debug,signal:controller.signal,context:()=>latest.current,
        active:valid,onFailure:fail,
        unchanged:()=>!storedRevision || latest.current.readTarget?.('workflow',proposal.id)?.revision===storedRevision,
        onStart(preview) {
          owned.current.workflow=proposal.id;
          change({...item,stage:'running',preview});
          if (!storedRevision) latest.current.save(proposal.flow);
        },
      }).catch(exception);
    } else {
      if (proposal.type==='pluginManage' && !currentPluginControl(proposal,ctx))
        fail(translate(ctx.language,'执行目标或会话已变化。'));
      else void ctx.executeChange(proposal,valid).then(pluginResult=>{
        if (!valid()) return;
        const failure=pluginResult.ok?undefined:pluginResult.response || translate(ctx.language,'桌面 AI 操作失败');
        change({...item,stage:'finished',pluginResult,failure});
        if (failure) ctx.audit('桌面 AI 操作失败',proposal.name+' · '+failure);
      }).catch(exception);
    }
    return summary;
  }

  function respond(raw: unknown) {
    const ctx = latest.current;
    const epoch=active.current;
    const stillGranted=()=>grantActive(epoch,active.current,until.current,environment.current,latest.current.simulation);
    if (!stillGranted()) return { ok:false, code:'closed' };
    const parsed = desktopRequest.safeParse(raw);
    if (!parsed.success) return { ok:false, code:'invalid', path:parsed.error.issues[0]?.path };
    const request = parsed.data;
    setLastRequest(Date.now());
    if (request.type === 'inspect') return inspectDesktop(request, ctx);
    const item = current.current;
    if (request.type === 'catalog') return readCatalog(request, ctx.devices, text => invoke('parse_vendor_response', { text }));
    if (request.type==='pluginTool') return runPluginTool(request,ctx.extensions,ctx.devices);
    if (request.type==='report') {
      const {contents,format,started,...info}=reportContents(request,ctx.records,ctx.language);
      if (!stillGranted()) return {ok:false,code:'closed'};
      ctx.audit('桌面 AI 工作区操作','report · '+format+' · '+request.recordId);
      return ctx.writeReport(format,started,contents).then(path=>({ok:true,path,format,started,recordId:request.recordId,...info}));
    }
    if (request.type==='adapt' || request.type==='connection') {
      const passive=request.type==='adapt' && ['diagnose','draft','check'].includes(request.action);
      if (!passive && (busy(item) || ctx.local.session?.run.status==='running')) return {ok:false,code:'busy'};
      if (!passive && document.querySelector('dialog[open] [data-exit-draft="dirty"],.modal:not(.ai-status-dialog)'))
        return {ok:false,code:'human_editing'};
      ctx.audit('桌面 AI 工作区操作',request.type+'.'+request.action+' · '+request.deviceId);
      const original={...ctx,devices:ctx.profiles};
      if (request.type==='adapt') return runAdapt(request,original,{stillGranted,
        directCommand:ctx.workspace.directCommand,apply:ctx.applyAdapter});
      const target=ctx.workspace.adapter.read({scope:'device',id:request.deviceId,offset:0,limit:1});
      if (!target.ok) return target;
      return changeConnection(request,original,target.data.revision,stillGranted);
    }
    if (request.type==='experiment') {
      const {draft,...plan}=experimentPlan(request,ctx);
      if (plan.missing.length) return {ok:request.action==='plan',ready:false,code:'missing_inputs',...plan};
      const proposal=prepareProposal({type:'propose',draft,bindings:plan.bindings},ctx);
      if (proposal.type!=='propose') throw Error('Invalid template');
      // 计划只做静态检查，不打开连接。实机执行还会自动预跑，并再次核对连接代次。
      const check=ctx.simulation?undefined:ctx.local.review(proposal.flow);
      if (check && !check.plan) return {ok:request.action==='plan',ready:false,code:'preflight',
        node:check.node,reason:check.error,...plan};
      if (request.action==='plan') return {ok:true,ready:true,...plan,
        changes:check?.plan?.changes,limits:check?.plan?.limits,steps:proposal.flow.nodes.map(n=>({id:n.id,...n.data}))};
      if (busy(item) || ctx.local.session?.run.status==='running') return {ok:false,code:'busy'};
      return {ok:true,...plan,...begin(proposal,stillGranted)};
    }
    if (request.type==='workspace' || request.type==='navigate') {
      const action=request.type==='workspace'?request.action:request;
      if (action && busy(item) && action.type!=='workflow.control') return {ok:false,code:'busy'};
      if (action?.type==='workflow.start' && ctx.local.session?.run.status==='running') return {ok:false,code:'busy'};
      const editing=!!document.querySelector('dialog[open] [data-exit-draft="dirty"],.modal:not(.ai-status-dialog)') ||
        !!document.activeElement?.matches('textarea,input:not([type="checkbox"]):not([type="button"]),[contenteditable=true]');
      if (action) ctx.audit('桌面 AI 工作区操作',action.type);
      return workspaceCall(request,{...ctx.workspace,editing,stillGranted,
        startStored(flow,revision,debug) {
          if (!flow || !stillGranted()) return appError('closed','Session expired or revoked.');
          const proposal:Proposal={type:'propose',name:flow.name||flow.id,id:flow.id,flow};
          // 工作流在预跑期间仍可能被本地编辑，实机执行入口另行检查最新版本。
          return {ok:true,data:begin(proposal,stillGranted,revision,debug)};
        },
      },owned.current);
    }
    if (request.type === 'status' || request.type === 'stop') {
      if (!item || request.id && item.proposal.id !== request.id) return { ok:false, code:'not_found' };
      if (request.type === 'stop') {
        if (!['running','testing'].includes(item.stage) || !stop(item)) return { ok:false, code:'not_running' };
        ctx.audit('桌面 AI 已请求停止', item.proposal.name);
        return { ok:true, id:item.proposal.id, stage:'stopping' };
      }
      const run = item.result ?? (item.stage === 'running' && ctx.local.session?.flowId === item.proposal.id ? ctx.local.session.run : undefined);
      const recordId=run && item.stage==='finished' ? 'run:'+item.proposal.id+':'+run.started : undefined;
      return { ok:true, id:item.proposal.id, stage:item.stage, type:item.proposal.type, failure:item.failure,
        recordId:recordId && ctx.records?.some(record=>record.id===recordId)?recordId:undefined,
        preview:item.preview && runSummary(item.preview), result:item.pluginResult ?? (run && runSummary(run)) };
    }
    if (busy(item) || ctx.local.session?.run.status === 'running') return { ok:false, code:'busy' };
    const proposal = prepareProposal(request, ctx);
    return { ok:true, ...begin(proposal,stillGranted) };
  }

  useEffect(() => {
    if (!session) return;
    if (options.simulation !== environment.current) { close(); return; }
    const epoch = active.current;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (active.current !== epoch) return;
      if (Date.now() >= until.current) { close(); return; }
      try {
        const job = await nextDesktopRequest();
        if (active.current !== epoch) return;
        if (job) {
          let reply;
          try { reply = await respond(job.request); }
          catch (cause) {
            reply = {ok:false, code:'rejected', reason:String(cause instanceof Error ? cause.message : cause).slice(0,400)};
          }
          if (active.current!==epoch) return;
          await replyDesktopRequest(job.id, reply).catch(() => setError('桌面应答未送达，请检查客户端状态。'));
        }
      } catch (cause) {
        if (active.current === epoch) {
          const expired=Date.now()>=until.current || String(cause).includes('session_expired');
          close();
          if (!expired) setError('无法启动桌面通道，请重试。');
        }
        return;
      }
      if (active.current === epoch) timer = setTimeout(poll, 350);
    };
    // 请求可能仍在等待设备响应。到期不依赖轮询完成，也不因近期访问顺延。
    const expiry=setTimeout(()=>{ if (active.current===epoch) close(); },Math.max(0,until.current-Date.now()));
    void poll();
    return () => { clearTimeout(timer); clearTimeout(expiry); };
  }, [session, options.simulation]);
  useEffect(() => () => {
    active.current++;
    preflight.current?.abort();
    if (until.current) void closeDesktopBridge().catch(() => undefined);
  }, []);

  return {lastRequest,automatic,setAutomatic,session,connecting,error,task,simulation:options.simulation,
    open,close,pending:busy(task),stop:()=>task && stop(task),expires:until.current};
}
