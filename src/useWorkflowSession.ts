import { useEffect, useRef, useState } from 'react';
import type { Device } from './model';
import { workflowIssue } from './workflow';
import type { Workflow } from './workflow';
import { executeWorkflow } from './workflowRunner';
import type { WorkflowRun } from './workflowRunner';
import { createWorkflowDebugger } from './workflowDebug';
import { openWorkflow, reviewWorkflow, type WorkflowSessions, type HardwareRun, type Review } from './physicalWorkflow';
import type { SampleTable } from './analysis';
import { useLanguage } from './i18n';
import { executeSequence, planSequence, type Sequence, type SequenceState } from './workflowSequence';
import type { WorkflowVirtualState } from './workflowVirtual';

export function useWorkflowSession(enabled: boolean, devices: Device[], saveResult: (flow: Workflow, run: WorkflowRun) => void,
  onStart?: () => void, hardware?: WorkflowSessions, records: SampleTable[] = [], shared?: WorkflowVirtualState) {
  const { t } = useLanguage();
  const owner = useRef<string | undefined>(undefined);
  const controller = useRef<AbortController | null>(null);
  const completion = useRef<Promise<void> | undefined>(undefined);
  const debuggerRef = useRef<ReturnType<typeof createWorkflowDebugger> | undefined>(undefined);
  const [session, setSession] = useState<{ flowId: string; source: 'manual' | 'ai'; run: WorkflowRun }>();
  const [pausing, setPausing] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState('');
  const [sequenceState, setSequenceState] = useState<SequenceState>();
  useEffect(() => () => controller.current?.abort(), []);

  function review(flow: Workflow): Review {
    return hardware && !enabled ? reviewWorkflow(flow, devices, hardware, t) : { error: t('请在桌面版中连接仪器后运行。') };
  }

  function start(flow: Workflow, debug = false, source: 'manual' | 'ai' = 'manual', ticket?: string, desktopGrant?: () => boolean) {
    if (controller.current || workflowIssue(flow, devices)) return false;
    let physical: HardwareRun | undefined;
    // 仅本机手动执行或桌面授权入口可以提交当前预检票据，浏览器模拟入口无法取得实机会话。
    if (!enabled) {
      if ((source === 'ai' && !desktopGrant?.()) || !hardware || !ticket) return false;
      try { physical = openWorkflow(flow, devices, hardware, ticket, t); }
      catch (cause) {
        const detail = cause instanceof Error ? cause.message : String(cause);
        setError(detail === 'INSTRUMENT_BUSY' ? t('仪器忙，请稍后重试。')
          : detail === 'SESSION_LOST' ? t('实机参数或连接已变化，请重新确认。') : detail);
        return false;
      }
    } else if (ticket) return false;
    const active = new AbortController();
    controller.current = active;
    owner.current = flow.id;
    setError('');
    setSequenceState(undefined);
    if (!physical) onStart?.();
    debuggerRef.current = createWorkflowDebugger(debug ? flow.nodes.filter(n => n.breakpoint).map(n => n.id) : [], debug);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let announced = false;
    const task = executeWorkflow(flow, devices, active.signal, run => {
      if (physical && !announced) {
        announced = true;
        onStart?.();
      }
      clearTimeout(timeout);
      if (run.paused) {
        setPausing(false);
        if (physical) timeout = setTimeout(() => active.abort('pause-timeout'), 60000);
      }
      setSession({ flowId: flow.id, source, run });
    }, debuggerRef.current, physical, records, enabled ? shared : undefined)
      .then(run => saveResult(flow, run))
      .finally(() => {
        clearTimeout(timeout);
        controller.current = null;
        owner.current = undefined;
        completion.current = undefined;
        debuggerRef.current = undefined;
        setStopping(false);
        setPausing(false);
      });
    completion.current = task;
    void task.catch(console.error);
    return true;
  }

  function reviewSequence(sequence: Sequence, workflows: Workflow[]) {
    return planSequence(sequence, workflows, devices, records, t, !enabled, hardware);
  }

  function startSequence(sequence: Sequence, workflows: Workflow[], ticket: string) {
    if (controller.current) return false;
    const checked = reviewSequence(sequence, workflows);
    if (!checked.plan || checked.plan.ticket !== ticket) {
      setError(checked.error || t('实机参数或连接已变化，请重新确认。'));
      return false;
    }
    const active = new AbortController();
    const flow: Workflow = { version: 1, id: 'sequence:' + sequence.id, name: sequence.name, nodes: [], edges: [] };
    controller.current = active;
    owner.current = flow.id;
    setError('');
    onStart?.();
    // 与普通执行共用停止、切换环境及退出等待机制。最终记录有单独 ID，不覆盖引用的工作流。
    const task = executeSequence(checked.plan, devices, records, active.signal, t, (state, run) => {
      setSequenceState(state);
      setSession({ flowId: flow.id, source: 'manual', run });
    }, hardware, enabled ? shared : undefined).then(run => {
      setSession({ flowId: flow.id, source: 'manual', run });
      saveResult(flow, run);
    }).catch(cause => {
      setError(cause instanceof Error ? cause.message : String(cause));
      setSession(previous => previous && { ...previous, run: { ...previous.run, status: 'failed', finished: Date.now() } });
    }).finally(() => {
      controller.current = null;
      owner.current = undefined;
      completion.current = undefined;
      setStopping(false);
    });
    completion.current = task;
    return true;
  }

  function connected(device: Device) {
    const c = hardware?.connectionFor(device);
    return !!c && !c.simulation && c.status === 'connected' && !c.meterIdentityMismatch &&
      !c.mappingMismatch && !c.generatorProfile?.mismatch;
  }

  // 第一帧刷新前也可以精确撤销，不会中断随后启动的手动任务。
  function stopOwned(id: string) {
    if (!controller.current || owner.current !== id) return false;
    setStopping(true);
    controller.current.abort();
    return true;
  }
  return { enabled, session, start, review, sequenceState, reviewSequence, startSequence,
    stopOwned, connected, error, clearError: () => setError(''), pausing, stopping, pause: () => {
    if (debuggerRef.current) { setPausing(true); debuggerRef.current.pause(); }
  }, resume: (step: boolean) => debuggerRef.current?.resume(step), stop: () => {
    if (controller.current) setStopping(true);
    controller.current?.abort();
    return completion.current;
  } };
}
