import { publishScopeReadback } from './scopeReadback';
import { scopeReadDelay } from './acquisitionTiming';
import type { ScopeProfile } from './scopeProfiles';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { finishBeforeExit } from './DesktopLifecycle';
import { message, useLanguage, type UiMessage } from './i18n';
import type { EventContext, EventLevel } from './model';
import { readScopeGroup, scopeCapture, type ScopeSession } from './scopeAcquisition';
import type { InstrumentConnectionView } from './useInstrumentSessions';

type Capture = ReturnType<typeof scopeCapture>;
export type ScopeLog = (entry: UiMessage, level?: EventLevel, context?: EventContext) => void;
const latest = new Map<string, Capture>();
// 工作台可同时放置多张同一设备的通道卡。并行请求复用同一组帧，按各自的绑定过滤显示。
const inflight = new Map<string, Promise<Capture>>();
function readGroup(id: string, session: ScopeSession, profile: ScopeProfile) {
  const pending = inflight.get(id);
  if (pending) return pending;
  const job = session((send, read, restore) => readScopeGroup(profile, send, read, restore))
    .then(frames => scopeCapture(frames, profile.channels)).finally(() => {
      if (inflight.get(id) === job) inflight.delete(id);
    });
  inflight.set(id, job);
  return job;
}
// 通知只发给同一台示波器的使用者。其他设备不必为每帧波形重算一次快照。
const listeners = new Map<string, Set<() => void>>();
function subscribe(id: string | undefined, listener: () => void) {
  if (!id) return () => {};
  const group = listeners.get(id) ?? new Set<() => void>();
  listeners.set(id, group);
  group.add(listener);
  return () => {
    group.delete(listener);
    if (!group.size) listeners.delete(id);
  };
}

export function publishScopeCapture(id: string, capture: Capture, complete = false) {
  if (latest.get(id) === capture) return;
  latest.set(id, capture);
  publishScopeReadback(id, capture, complete);
  listeners.get(id)?.forEach(listener => listener());
}

export function forgetScopeCapture(id: string) {
  inflight.delete(id);
  publishScopeReadback(id);
  if (latest.delete(id)) listeners.get(id)?.forEach(listener => listener());
}

export function useScopeCapture(id?: string) {
  const observe = useCallback((listener: () => void) => subscribe(id, listener), [id]);
  return useSyncExternalStore(observe, () => id ? latest.get(id) : undefined, () => undefined);
}

export function useScopeReader(id: string, connection: InstrumentConnectionView | undefined,
  remember?: (frame: Capture) => void, log?: ScopeLog) {
  const { t } = useLanguage();
  const capture = useScopeCapture(connection?.scopeSession ? id : undefined);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const timer = useRef<number | undefined>(undefined);
  const generation = useRef(0);
  const pending = useRef(false);
  const [timing, setTiming] = useState('');
  const session = connection?.scopeSession;
  const profile = connection?.scopeProfile;
  const canRead = !!profile?.waveform && connection?.transport !== 'serial';
  const hint = connection?.workflowBusy ? t('工作流正在使用此仪器。请先停止工作流再操作设备。')
    : connection?.status !== 'connected' ? t('连接仪器后可读取数据。') : !session || !canRead
    ? t('当前型号或连接方式尚未适配波形读取，请使用命令终端或仪器 Web 界面。')
    : t('自动读取已开启通道。多通道会暂停实机采集，读取同一帧后恢复原状态。');

  useEffect(() => {
    setTiming('');
    setError('');
    setRunning(false);
    return () => {
      generation.current++;
      window.clearTimeout(timer.current);
    };
  }, [id, connection?.connectionId, connection?.workflowBusy]);

  function stop() {
    generation.current++;
    window.clearTimeout(timer.current);
    setRunning(false);
  }

  function start(repeat: boolean) {
    if (!session || !profile || !canRead) {
      setError(t('当前示波器或连接方式暂不支持波形采集，请检查档案型号与实机身份。'));
      return;
    }
    if (pending.current || running) return;
    const token = ++generation.current;
    let lastEnd = 0;
    let lastLog = 0;
    let emptyFrames = 0;
    let lastFrame: Capture | undefined;
    setTiming('');
    setRunning(repeat);
    setError('');
    // 一次请求完全结束后再安排下一帧，避免长记录传输积压。停止时仍等待本轮恢复波形源。
    async function next() {
      if (token !== generation.current || !session || !profile) return;
      pending.current = true;
      setBusy(true);
      const started = performance.now();
      try {
        // 连续采集的控件若错开了一帧，直接消费同机其他控件刚收到的新帧。
        // 单次读取和每个控件的首帧仍发起实时查询，禁止拿历史帧充当本次测量。
        const shared = repeat && lastFrame && latest.get(id);
        const frame = shared && shared !== lastFrame ? shared : await readGroup(id, session, profile);
        lastFrame = frame;
        if (token !== generation.current) return;
        emptyFrames = 0;
        publishScopeCapture(id, frame, true);
        remember?.(frame);
        const end = performance.now();
        const elapsedMs = Math.round(end - started);
        setTiming(t('读取 {ms} ms', { ms: elapsedMs }) + (lastEnd ? ' · ' + (1000 / (end - lastEnd)).toFixed(1) + ' FPS' : ''));
        // 连续采集仅记录首帧和周期性成功消息，保留每次单次采集及所有异常。
        if (!lastEnd || end - lastLog >= 30_000) {
          log?.(message('已读取实机波形 · {channels}', { channels: frame.frames.map(f => 'CH' + f.channel).join(' / ') }), 'ok',
            { mode: 'physical', operation: 'read', elapsedMs });
          lastLog = end;
        }
        lastEnd = end;
        if (repeat) timer.current = window.setTimeout(() => void finishBeforeExit(next()), scopeReadDelay(
          end - started, frame.frames, profile.family === 'siglent'));
      } catch (reason) {
        const detail = String(reason);
        const restore = /RESTORE_SOURCE|RESTORE_RUN/.test(detail);
        if (token !== generation.current && !restore) return;
        // 此时事务的 finally 已还原运行状态。重试整组，不能把两次冻结的通道拼在一起。
        const notReady = detail.includes('SCOPE_FRAME_NOT_READY');
        if (repeat && notReady && !restore && !detail.includes('SESSION_LOST') && emptyFrames < 2) {
          timer.current = window.setTimeout(() => void finishBeforeExit(next()), 450 * ++emptyFrames);
          return;
        }
        setError(restore ? t('未能恢复原波形源或采集状态，请检查仪器。') + ' · ' + detail :
          notReady ? t('示波器尚未采集到完整波形，请检查触发条件或等待采集完成后重试。') :
          detail.includes('WAIT_FOR_STOP') ? t('请等待单次触发完成，或在示波器上停止采集后重试。') :
          /STOP_TIMEOUT|CAPTURE_RESUMED|TRIGGER_STATUS/.test(detail) ? t('无法确认同帧采集，请在示波器上停止采集后重试。') :
          detail.includes('NO_ACTIVE_CHANNEL') ? t('请先开启所选通道。') :
          detail.includes('KEYSIGHT_WAVEFORM_CLIPPED') ? t('波形存在无效或削顶点，请调整量程后重试。') :
          detail.includes('SIGLENT_WAVEFORM_FORMAT') ? t('当前波形格式暂不支持，请检查仪器位宽和采集模式。') :
          detail.includes('KEYSIGHT_WAVEFORM_FORMAT') ? t('请选择普通模式、BYTE 格式和无符号传输。') :
          detail.includes('WAVEFORM_FORMAT') ? t('当前传输格式暂不支持，请选择普通模式和 BYTE 波形格式。') :
          /UNSUPPORTED|not supported|undefined header/i.test(detail) ? t('当前示波器或连接方式暂不支持波形采集，请检查档案型号与实机身份。') :
          detail.includes('16 MiB') ? t('采集深度过大，请在仪器上降低采集深度后重试。') :
          detail.includes('INSTRUMENT_BUSY') ? t('仪器正在处理另一条指令，请稍后重试。') :
          detail.includes('TIMEBASE_MISMATCH') ? t('各通道时间轴不一致，请检查时基后重试。') :
          t('实机波形读取失败') + ' · ' + detail);
        setRunning(false);
        log?.(message(restore ? '未能恢复原波形源或采集状态，请检查仪器。' : '实机波形读取失败'), 'error', { mode: 'physical', operation: 'read', reason: 'failed' });
      } finally {
        pending.current = false;
        setBusy(false);
      }
    }
    void finishBeforeExit(next());
  }
  return { capture, start, stop, running, busy, hint, error, timing, canRead, available: !connection?.workflowBusy && connection?.status === 'connected' };
}
