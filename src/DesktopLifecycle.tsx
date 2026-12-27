import { Component, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ProductBrand, productName } from './ProductBrand';
import { Dialog } from './Dialog';
import { message, translate, useLanguage } from './i18n';
import { logErrorKind, persistLogEvent } from './eventLog';
import { makeEvent } from './model';
import type { Language, MessageKey } from './i18n';
import { checkLocalStorage, readStored, retryStoredWrites } from './storage';

const isDesktop = isTauri();
const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
const animationLength = (ms: number) => matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms;

async function within<T>(task: Promise<T>) {
  let timer: number | undefined;
  try {
    return await Promise.race([task, new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(new Error('Operation timed out')), 12000);
    })]);
  } finally {
    window.clearTimeout(timer);
  }
}

const pending = new Set<Promise<unknown>>();
const captureSavers = new Set<() => void>();
const exitCancellations = new Set<() => void>();
let requestExit: (() => void) | undefined;

export function finishBeforeExit<T>(task: Promise<T>): Promise<T> {
  if (!isDesktop) return task;
  const tracked = task.finally(() => pending.delete(tracked));
  pending.add(tracked);
  return tracked;
}

export function useExitCancellation(cancel: () => void) {
  useLayoutEffect(() => {
    if (!isDesktop) return;
    exitCancellations.add(cancel);
    return () => { exitCancellations.delete(cancel); };
  }, [cancel]);
}

// Panels own their temporary capture until it is archived or the panel is closed.
export function useExitCapture(save: () => void) {
  useLayoutEffect(() => {
    if (!isDesktop) return;
    captureSavers.add(save);
    return () => { captureSavers.delete(save); };
  }, [save]);
}

type StartupError = 'storage' | 'engine' | 'window' | 'interface';
type ExitPhase = 'confirm' | 'saving' | 'checking' | 'saved' | 'storage' | 'error';
const startupErrors: Record<StartupError, MessageKey> = {
  storage: '无法读取或写入本地数据。请检查磁盘空间和数据文件后重试。',
  engine: '模拟引擎没有通过检查。请重试，或检查应用安装。',
  window: '无法接管窗口关闭请求。请重试。',
  interface: '界面加载失败。重新打开应用可重试。',
};

class StartupBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) {
    persistLogEvent({ ...makeEvent(message('系统'), 'error', message('界面异常')),
      channel: 'ui', context: { operation: 'error', errorKind: logErrorKind(error) } });
  }
  render() {
    return this.state.failed ? <StartupScreen error="interface" /> : this.props.children;
  }
}

function StartupScreen({ error, engine, retry }: { error?: StartupError; engine?: boolean; retry?: () => void }) {
  const savedLanguage = readStored<{ language?: Language }>('appearance', () => ({}))?.language;
  const t = (key: MessageKey) => translate(savedLanguage === 'en' ? 'en' : 'zh-CN', key);
  return <main className="desktop-startup">
    <section className="desktop-startup-panel">
      <ProductBrand startup />
      <div className="desktop-startup-line" data-error={Boolean(error)} aria-hidden="true" />
      <p role={error ? 'alert' : 'status'}>{t(error ? startupErrors[error] : engine
        ? '正在检查模拟引擎…' : '正在检查本地配置和记录…')}</p>
      {error && <div className="modal-actions">
        <button className="button" type="button" onClick={() => void getCurrentWindow().destroy().catch(console.error)}>{t('关闭窗口')}</button>
        <button className="button primary" type="button" onClick={retry ?? (() => location.reload())}>{t('重试启动')}</button>
      </div>}
    </section>
  </main>;
}

export function DesktopStartup({ children }: { children: ReactNode }) {
  const [attempt, setAttempt] = useState(0);
  const [engine, setEngine] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<StartupError>();

  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    async function initialize() {
      let stage: StartupError = 'window';
      try {
        unlisten = await getCurrentWindow().onCloseRequested((event) => {
          event.preventDefault();
          if (requestExit) requestExit();
          else void getCurrentWindow().destroy().catch(console.error);
        });
        if (!active) { unlisten(); return; }
        stage = 'storage';
        checkLocalStorage();
        stage = 'engine';
        setEngine(true);
        const [reply] = await Promise.all([within(invoke<{ supported: boolean; response: string }>('query_demo', {
          request: { deviceId: 'startup', identity: productName, commands: [], command: '*IDN?' },
        })), wait(animationLength(330))]);
        if (!reply.supported || reply.response !== productName) throw new Error('Engine readback failed');
        if (active) setReady(true);
      } catch (cause) {
        console.error(cause);
        if (active) {
          persistLogEvent(makeEvent(message('系统'), 'error', message(startupErrors[stage])));
          setError(stage);
        }
      }
    }
    void initialize();
    return () => { active = false; unlisten?.(); };
  }, [attempt]);

  if (!isDesktop) return children;
  if (ready) return <StartupBoundary><div className="desktop-ready">{children}</div></StartupBoundary>;
  return <StartupScreen error={error} engine={engine} retry={() => {
    setEngine(false);
    setError(undefined);
    setAttempt((current) => current + 1);
  }} />;
}

export function DesktopExit({ prepare, flushData }: { prepare: () => Promise<void>; flushData?: () => Promise<boolean> }) {
  const { t } = useLanguage();
  const [phase, setPhase] = useState<ExitPhase>();
  const phaseRef = useRef<ExitPhase | undefined>(undefined);
  const commit = useRef<(() => void) | undefined>(undefined);
  const prepareRef = useRef(prepare);
  useLayoutEffect(() => { prepareRef.current = prepare; }, [prepare]);
  function transition(next?: ExitPhase) {
    phaseRef.current = next;
    setPhase(next);
  }
  useEffect(() => {
    if (phase === 'checking') commit.current?.();
  }, [phase]);

  async function closeApp() {
    flushSync(() => transition('saving'));
    try {
      for (const cancel of exitCancellations) cancel();
      await within(Promise.allSettled([...pending]));
      await within(prepareRef.current());
      flushSync(() => { for (const save of captureSavers) save(); });
      // Check after React has committed ordinary updates from imports and run completion.
      await new Promise<void>((resolve) => {
        commit.current = resolve;
        transition('checking');
      });
      commit.current = undefined;
      if (!retryStoredWrites() || flushData && !await within(flushData())) { transition('storage'); return; }
      flushSync(() => transition('saved'));
      await wait(animationLength(270));
      await getCurrentWindow().destroy();
    } catch (cause) {
      console.error(cause);
      transition('error');
    }
  }

  useLayoutEffect(() => {
    if (!isDesktop) return;
    requestExit = () => {
      if (phaseRef.current) return;
      if (document.querySelector('[data-exit-draft="dirty"]')) transition('confirm');
      else void closeApp();
    };
    return () => { requestExit = undefined; };
  }, []);

  if (!phase) return null;
  const busy = phase === 'saving' || phase === 'checking' || phase === 'saved';
  const confirm = phase === 'confirm';
  const title = t(confirm ? '确认退出' : phase === 'saved' ? '数据已保存' : busy ? '正在保存并关闭…' : '保存未完成');
  return <Dialog title={title} className="desktop-exit-dialog" close={busy ? undefined : () => transition()}>
    {phase !== 'saved' && <p role={busy ? 'status' : 'alert'}>{t(confirm ? '有尚未提交的编辑。返回保存后再退出，或放弃这些编辑。'
      : phase === 'storage' ? '无法写入本地数据。当前数据仍在内存中，可返回记录页导出，或释放空间后重试。'
      : phase === 'error' ? '后台任务尚未结束，或窗口无法关闭。请返回应用后重试。'
      : '正在归档采集数据并等待后台任务结束。')}</p>}
    {busy ? <div className="desktop-startup-line" data-saved={phase === 'saved'} role="status" aria-label={title} /> : <div className="modal-actions">
      <button type="button" className="button" autoFocus onClick={() => transition()}>{t('返回应用')}</button>
      <button type="button" className="button" onClick={() => void closeApp()}>{t(confirm ? '放弃编辑并退出' : '重试关闭')}</button>
    </div>}
  </Dialog>;
}
