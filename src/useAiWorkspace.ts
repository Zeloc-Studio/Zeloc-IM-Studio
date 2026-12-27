import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { aiUiResponseKey, isAiPreview, previewUiResponse } from './aiConnection';
import { appError } from './aiWorkspaceProtocol';
import { useStored } from './storage';
import type { AppAction, AppBridgeResponse, AppBridgeTick, AppJob, AppRead, AppReceipt, AppReply } from './aiWorkspaceProtocol';

export type AiWorkspaceActivity = {
  id: string;
  type: AppAction['type'];
  label?: string;
  detail?: string;
  started: number;
  status: 'running' | 'done' | 'failed';
  code?: string;
  message?: string;
};

function actionDetail(action: AppAction) {
  switch (action.type) {
    case 'device.setting': return Object.entries(action.patch).map(([key, value]) => key + ' = ' + value).join(' · ');
    case 'device.scope': return Object.entries(action.patch).map(([key, value]) => key + ' = ' + value).join(' · ');
    case 'device.command': return action.command;
    case 'navigate': return action.page;
    case 'workflow.control': return action.control;
    case 'widget.add': return action.widgetType;
    default: return undefined;
  }
}

type Adapter = {
  read: (input: AppRead) => AppReply;
  apply: (action: AppAction, follow: boolean) => AppReply | Promise<AppReply>;
};

export function useAiWorkspace(simulation: boolean, adapter: Adapter) {
  const [access, setAccess] = useState(false);
  const [follow, setFollow] = useStored(aiUiResponseKey, () => true, (stored) => {
    const fromLink = isAiPreview() ? previewUiResponse(window.location.hash) : undefined;
    return fromLink ?? (stored !== false);
  });
  const [state, setState] = useState<AppBridgeResponse['state'] | 'connecting' | 'offline'>('off');
  const [history, setHistory] = useState<AiWorkspaceActivity[]>([]);
  const accessRef = useRef(false);
  const simulationRef = useRef(simulation);
  const followRef = useRef(follow);
  const adapterRef = useRef(adapter);
  const client = useRef<string>(undefined);
  useLayoutEffect(() => {
    simulationRef.current = simulation;
    adapterRef.current = adapter;
  });

  useEffect(() => {
    if (!isAiPreview()) return;
    function applyPreviewLink() {
      const requested = previewUiResponse(window.location.hash);
      if (requested === undefined) return;
      followRef.current = requested;
      setFollow(requested);
      // 消费一次模式参数，避免刷新时覆盖稍后在界面手动选定的值。
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    }
    applyPreviewLink();
    window.addEventListener('hashchange', applyPreviewLink);
    return () => window.removeEventListener('hashchange', applyPreviewLink);
  }, [setFollow]);

  useEffect(() => {
    if (!isAiPreview()) return;
    const controller = new AbortController();
    const clientId = client.current ??= crypto.randomUUID();
    let timer: ReturnType<typeof setTimeout>;
    let receipt: AppReceipt | undefined;
    let lastJobId: string | undefined;
    let linked = false;
    let lastInputAt = 0;
    const pointers = new Set<number>();
    const startPointer = (event: PointerEvent) => pointers.add(event.pointerId);
    const endPointer = (event: PointerEvent) => pointers.delete(event.pointerId);
    const clearPointers = () => pointers.clear();
    const markInput = () => { lastInputAt = Date.now(); };
    function humanEditing() {
      const focused = document.activeElement;
      const textField = focused?.matches('textarea, [contenteditable="true"], input:not([type="checkbox"], [type="radio"], [type="button"], [type="file"])');
      const unsubmitted = focused instanceof HTMLInputElement && focused.value !== focused.defaultValue;
      return pointers.size > 0 || (textField && (unsubmitted || Date.now() - lastInputAt < 1500))
        || !!document.querySelector('dialog[open] [data-exit-draft="dirty"]');
    }

    async function runJob(job: AppJob): Promise<AppReply> {
      if (!accessRef.current) return appError('paused', 'App access was paused in the interface.');
      if (!simulationRef.current) return appError('simulation_off', 'Turn on simulation in the interface.');
      if (Date.now() >= job.deadline) return appError('timeout', 'The app received the request after its deadline.');
      try {
        if ('read' in job.request) {
          const reply = adapterRef.current.read(job.request.read);
          return reply.ok && job.request.read.scope === 'overview'
            ? { ...reply, data: { ...reply.data, followAiActions: followRef.current } } : reply;
        }
        const { action } = job.request;
        const entry: AiWorkspaceActivity = { id: job.id, type: action.type, label: 'id' in action ? action.id : undefined,
          detail: actionDetail(action), started: Date.now(), status: 'running' };
        // Commit the shared state before allowing the next request to observe it.
        const result = flushSync(() => {
          setHistory((previous) => [entry, ...previous].slice(0, 16));
          return humanEditing()
            ? appError('human_editing', 'A person is editing the interface. Wait for them to finish, then read the affected state again.')
            : adapterRef.current.apply(action, followRef.current);
        });
        const reply = await result;
        const completed: AiWorkspaceActivity = reply.ok
          ? { ...entry, status: 'done', label: typeof reply.data.label === 'string' ? reply.data.label : entry.label }
          : { ...entry, status: 'failed', code: reply.code, message: reply.message };
        setHistory((previous) => previous.map((item) => item.id === job.id ? completed : item));
        return reply;
      } catch (error) {
        const reply = appError('invalid_action', error instanceof Error ? error.message : 'The app rejected this request.');
        setHistory((previous) => previous.map((item) => item.id === job.id ? { ...item,
          status: 'failed', code: reply.code, message: reply.message,
        } : item));
        return reply;
      }
    }

    async function tick() {
      if (controller.signal.aborted) return;
      try {
        if (!accessRef.current && !linked && !receipt) return;
        const body: AppBridgeTick = { client: clientId, enabled: accessRef.current, simulation: simulationRef.current, receipt };
        const response = await fetch('/api/ai/app', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]),
        });
        if (!response.ok) throw new Error('App bridge unavailable.');
        const update: AppBridgeResponse = await response.json();
        if (controller.signal.aborted) return;
        receipt = undefined;
        linked = update.state === 'ready' || update.state === 'suspended';
        setState(accessRef.current ? update.state : 'off');
        const job = update.job;
        if (!job || job.id === lastJobId) return;
        lastJobId = job.id;
        receipt = { id: job.id, reply: await runJob(job) };
      } catch {
        if (!controller.signal.aborted) setState(accessRef.current ? 'offline' : 'off');
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(tick, receipt ? 50 : accessRef.current ? 350 : 600);
      }
    }

    void tick();
    const release = () => {
      if (!accessRef.current) return;
      // 浏览器可能缓存离开的页面。返回时保留模式偏好，重新授权后才可操作。
      accessRef.current = false;
      setAccess(false);
      setState('off');
      const body: AppBridgeTick = { client: clientId, enabled: false, simulation: simulationRef.current, receipt };
      navigator.sendBeacon('/api/ai/app', new Blob([JSON.stringify(body)], { type: 'application/json' }));
    };
    window.addEventListener('pagehide', release);
    window.addEventListener('pointerdown', startPointer, true);
    window.addEventListener('pointerup', endPointer, true);
    window.addEventListener('pointercancel', endPointer, true);
    window.addEventListener('blur', clearPointers);
    window.addEventListener('focusin', markInput);
    window.addEventListener('input', markInput);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener('pagehide', release);
      window.removeEventListener('pointerdown', startPointer, true);
      window.removeEventListener('pointerup', endPointer, true);
      window.removeEventListener('pointercancel', endPointer, true);
      window.removeEventListener('blur', clearPointers);
      window.removeEventListener('focusin', markInput);
      window.removeEventListener('input', markInput);
    };
  }, []);

  return {
    state, access, follow, history,
    setAccess(enabled: boolean) {
      accessRef.current = enabled;
      setState(enabled ? 'connecting' : 'off');
      setAccess(enabled);
    },
    setFollow(enabled: boolean) {
      followRef.current = enabled;
      setFollow(enabled);
    },
  };
}
