import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { message } from './i18n';
import type { MessageKey, UiMessage } from './i18n';
import type { BenchEvent, EventChannel, EventContext, Transport } from './model';
import { devices as builtInDevices } from './model';
import { productName } from './ProductBrand';

export const eventLogRetentionDays = 30;
export const eventLogLimit = 2000;
export const eventLogLimitRange = { min: 100, max: 20000 } as const;
export function normalizeLogLimit(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(eventLogLimitRange.min, Math.min(eventLogLimitRange.max, Math.trunc(value)))
    : eventLogLimit;
}
const reducedLimit = 200;
const retentionMs = eventLogRetentionDays * 24 * 60 * 60 * 1000;
const flushDelay = 750;
const maxTextLength = 640;
// 日志损坏时可单独恢复，避免阻止加载配置和记录。
const storageKey = 'labdeck.eventLog.v1';
const levels = new Set<BenchEvent['level']>(['info', 'ok', 'command', 'warning', 'error']);
const transportTypes = new Set<Transport>(['USB', 'LAN', 'GPIB', 'RS-232']);
const stableId = /^[A-Za-z0-9_-]{1,96}$/;
const channels = ['app', 'instrument', 'ui', 'workflow'] as const;
const modes = ['simulation', 'physical'] as const;
const operations = ['start', 'stop', 'connect', 'disconnect', 'diagnostics', 'query', 'write', 'read',
  'navigate', 'open', 'close', 'change', 'import', 'export', 'delete', 'run', 'error'] as const;
const pages = ['workspace', 'devices', 'workflow', 'instruments', 'records', 'plugins', 'settings'] as const;
const reasons = ['timeout', 'disconnected', 'driver', 'invalid-config', 'unsupported', 'failed'] as const;
const errorKinds = ['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'URIError', 'EvalError',
  'AbortError', 'NetworkError', 'TimeoutError', 'other'] as const;
const modelHints = new Map(builtInDevices.map(({ model }) => [model.toUpperCase(), model]));

type SharedEvent = Pick<BenchEvent, 'time' | 'level' | 'source' | 'message' | 'transport' | 'context'> & { channel: EventChannel };
type Journal = { clearedAt: number; events: BenchEvent[] };

const sourceKeys = new Set<MessageKey>(['仪器', '仪器管理', '采集记录', '系统', '工作流', '运行日志', '连接诊断']);
const shareableMessageKeys = new Set<MessageKey>([
  '已加载 {count} 台仪器档案', '工作台已启动', '已保存到记录', '采集已保存，{count} 行',
  '已开始记录模拟读数', '已开始记录实机读数', '模拟采集设置已更新', '模拟控制设置已更新',
  '模拟仪器已添加', '仪器档案已添加', '仪器档案已更新', '实机通讯失败', '模拟引擎错误',
  '该指令暂无模拟应答，可在仪器档案中添加。',
  '波形显示已暂停', '波形显示已恢复', '已采集一帧模拟波形',
  '运行日志', '界面异常', '未处理的异步异常', '本次通讯指令已完成', '通讯指令执行失败',
  '通讯超时', '仪器连接中断', '驱动或后端不可用', '连接配置无效', '操作未完成',
  '正在断开仪器…', '仪器未连接', '仪器连接失败', '仪器通讯中断，正在重连…', '实机已连接',
  '正在连接仪器…', '此连接资源已由另一档案占用',
  '工作流执行失败', '工作流执行完成', '工作流已停止', '命令应答', '日志',
  '范围判断未通过', '节点未收到所需的数据。', '输入数据的单位与参数不匹配。', '引用的数值超出仪器参数范围。',
  '幅相计算需要带参考信号的波形。', '幅相计算需要非零的参考和响应幅值。', '示波器采集需要已开启的信号源通道。',
  '数学计算结果超出有效范围。', '请检查数学表达式。', '请检查数学参数。', '幅相计算需要前面的示波器采集。',
  '该节点需要在扫描循环中运行。', '仪器指令未获支持。', '节点执行失败。',
  '收到身份应答', '连接已打开', '连接地址无效', '无法建立 TCP 连接', '所选 VISA 后端不可用', '无法打开 VISA 仪器资源',
  'PyVISA-py 未找到此 USB 仪器', 'PyVISA-py 无法读取 USB 序列号',
  '本机 IVI-C DMM 驱动不可用', '本机 IVI-C 类驱动不可用', '无法建立 IVI 驱动会话', '无法打开 USB 仪器', '无法打开串口', '串口被占用或访问被拒绝', '未找到串口', '上位机正在使用此串口', '发送身份查询失败',
  '读取身份应答失败', '连接或应答超时', '对端已断开连接', '应答不完整', '身份应答格式无效', '无法启动连接诊断',
  '无法读取或写入本地数据。请检查磁盘空间和数据文件后重试。', '模拟引擎没有通过检查。请重试，或检查应用安装。',
  '无法接管窗口关闭请求。请重试。', '界面加载失败。重新打开应用可重试。',
  '切换页面', '打开设置', '关闭设置', '模拟环境已启用', '已切换到实机环境', '已更新存储设置',
  '仪器档案已删除', '已删除采集记录', '工作流开始运行', '开始关闭应用', '会话资源已释放',
]);

function pickEnum<T extends string>(values: readonly T[], value: unknown): T | undefined {
  return values.find((candidate) => candidate === value);
}

function eventContext(raw: unknown, instrumentSource?: string): EventContext | undefined {
  const value = isRecord(raw) ? raw : {};
  const elapsedMs = value.elapsedMs;
  const model = typeof value.modelHint === 'string' ? value.modelHint : instrumentSource;
  const context: EventContext = {
    mode: pickEnum(modes, value.mode),
    modelHint: model && modelHints.get(model.trim().toUpperCase()) || undefined,
    operation: pickEnum(operations, value.operation),
    page: pickEnum(pages, value.page),
    elapsedMs: typeof elapsedMs === 'number' && Number.isFinite(elapsedMs) && elapsedMs >= 0 && elapsedMs <= retentionMs
      ? Math.round(elapsedMs * 10) / 10 : undefined,
    reason: pickEnum(reasons, value.reason),
    errorKind: pickEnum(errorKinds, value.errorKind),
  };
  return Object.values(context).some((field) => field !== undefined) ? context : undefined;
}

export function eventLogChannel(event: BenchEvent): EventChannel {
  const declared = pickEnum(channels, event.channel);
  if (declared) return declared;
  const source = typeof event.source === 'string' ? event.source : event.source.key;
  const key = typeof event.message === 'string' ? event.message : event.message.key;
  if (key === '界面异常' || key === '未处理的异步异常' || key === '界面加载失败。重新打开应用可重试。') return 'ui';
  if (source === '工作流' || source === '运行日志') return 'workflow';
  if (event.deviceId || event.transport || event.level === 'command' || source === '仪器' || source === '连接诊断') return 'instrument';
  return 'app';
}

export function logErrorKind(error: unknown): NonNullable<EventContext['errorKind']> {
  return isRecord(error) ? pickEnum(errorKinds, error.name) ?? 'other' : 'other';
}

export function shareableEvent(event: BenchEvent): SharedEvent {
  const { time, level, source, message: entry, transport, context } = event;
  const channel = eventLogChannel(event);
  const shareSource = source === productName ? productName : typeof source !== 'string' && sourceKeys.has(source.key)
    ? message(source.key) : message(channel === 'instrument' ? '仪器' : channel === 'workflow' ? '工作流' : '系统');
  let shareMessage: UiMessage;
  if (typeof entry !== 'string' && shareableMessageKeys.has(entry.key)) {
    const count = entry.values?.count;
    shareMessage = message(entry.key, entry.key.includes('{count}') && typeof count === 'number' && Number.isSafeInteger(count) && count >= 0
      ? { count } : undefined);
  } else {
    shareMessage = message(level === 'command' ? '命令应答' : level === 'error' || level === 'warning' ? '操作未完成' : '日志');
  }
  return { time, level, source: shareSource, message: shareMessage,
    transport: transport && transportTypes.has(transport) ? transport : undefined, channel,
    context: eventContext(context, channel === 'instrument' && typeof source === 'string' ? source : undefined) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function shortText(value: string, max = maxTextLength) {
  return value.slice(0, max).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
}

function validateText(value: unknown): BenchEvent['message'] | undefined {
  if (typeof value === 'string') return shortText(value);
  if (!isRecord(value) || typeof value.key !== 'string' || !value.key || value.key.length > maxTextLength) return;
  const values = isRecord(value.values)
    ? Object.fromEntries(Object.entries(value.values).slice(0, 12).flatMap<[string, string | number]>(([key, parameter]) =>
      typeof parameter === 'number' && Number.isFinite(parameter) ? [[key.slice(0, 48), parameter]]
        : typeof parameter === 'string' ? [[key.slice(0, 48), shortText(parameter)]] : [])) : undefined;
  return { key: value.key as MessageKey, values };
}

function validateEvent(value: unknown): BenchEvent | undefined {
  if (!isRecord(value) || typeof value.id !== 'string' || !stableId.test(value.id)
    || typeof value.time !== 'number' || !Number.isFinite(value.time)
    || !levels.has(value.level as BenchEvent['level'])) return;
  const source = validateText(value.source);
  const entry = validateText(value.message);
  if (source === undefined || entry === undefined) return;
  const event: BenchEvent = { id: value.id, time: value.time, level: value.level as BenchEvent['level'], source, message: entry,
    transport: transportTypes.has(value.transport as Transport) ? value.transport as Transport : undefined,
    channel: pickEnum(channels, value.channel),
    context: eventContext(value.context),
    deviceId: typeof value.deviceId === 'string' ? shortText(value.deviceId, 256) : undefined };
  return { ...event, channel: eventLogChannel(event) };
}

function privateEvent({ id, deviceId, ...event }: BenchEvent): BenchEvent {
  return { id, deviceId: deviceId && stableId.test(deviceId) ? deviceId : undefined, ...shareableEvent({ id, deviceId, ...event }) };
}

function mergeEvents(preferred: BenchEvent[], fallback: BenchEvent[], clearedAt: number, now: number, limit = eventLogLimit) {
  const start = Math.max(now - retentionMs, clearedAt);
  const byId = new Map<string, BenchEvent>();
  for (const event of [...preferred, ...fallback]) {
    if (event.time < start || event.time > now + 5 * 60 * 1000 || byId.has(event.id)) continue;
    byId.set(event.id, event);
  }
  const chronological = [...byId.values()].sort((a, b) => b.time - a.time);
  if (chronological.length <= limit) return chronological;
  // 普通通讯很频繁，容量接近上限时给近期故障和警告保留位置。
  const important = chronological.filter(({ level }) => level === 'error' || level === 'warning').slice(0, limit / 10);
  const kept = new Set(important.map(({ id }) => id));
  const newest = chronological.filter(({ id }) => !kept.has(id)).slice(0, limit - kept.size);
  return [...important, ...newest].sort((a, b) => b.time - a.time);
}

export function decodeEventLog(text: string | null, now = Date.now(), limit = eventLogLimit): Journal {
  let journal: unknown;
  try { journal = text === null ? null : JSON.parse(text); } catch { journal = null; }
  if (!isRecord(journal) || !Array.isArray(journal.events)) return { clearedAt: 0, events: [] };
  const clearedAt = typeof journal.clearedAt === 'number' && journal.clearedAt > 0 && journal.clearedAt <= now + 5 * 60 * 1000 ? journal.clearedAt : 0;
  const entries = journal.events.slice(0, eventLogLimitRange.max).flatMap((value) => {
    const event = validateEvent(value);
    return event ? [privateEvent(event)] : [];
  });
  return { clearedAt, events: mergeEvents(entries, [], clearedAt, now, normalizeLogLimit(limit)) };
}

function loadJournal(limit: number = eventLogLimitRange.max): Journal {
  try { return decodeEventLog(localStorage.getItem(storageKey), Date.now(), limit); }
  catch { return { clearedAt: 0, events: [] }; }
}

function combineJournal(entries: BenchEvent[], limit: number, clearRequest = 0, observedClear?: number): Journal {
  const saved = loadJournal();
  const clearedAt = Math.max(saved.clearedAt, clearRequest, observedClear ?? 0);
  const existing = clearRequest > 0 && clearRequest >= saved.clearedAt ? [] : saved.events;
  const pending = observedClear !== undefined && saved.clearedAt > Math.max(observedClear, clearRequest)
    ? entries.filter(({ time }) => time > saved.clearedAt) : entries;
  return { clearedAt, events: mergeEvents(pending, existing, clearedAt, Date.now(), limit) };
}

function journalText({ events, clearedAt }: Journal) {
  return JSON.stringify({ clearedAt, events: events.map(privateEvent) });
}

function persistJournal(journal: Journal, limit: number, contents = journalText(journal)) {
  try { localStorage.setItem(storageKey, contents); }
  catch (error) {
    // 站点配额接近耗尽时优先保留最新活动与故障。
    if (!(error instanceof DOMException) || error.name !== 'QuotaExceededError') throw error;
    const events = mergeEvents(journal.events, [], journal.clearedAt, Date.now(), Math.min(limit, reducedLimit));
    localStorage.setItem(storageKey, journalText({ ...journal, events }));
  }
}

function storedLogLimit() {
  try {
    const settings: unknown = JSON.parse(localStorage.getItem('labdeck.v1.dataStorage') ?? 'null');
    return normalizeLogLimit(isRecord(settings) ? settings.logLimit : undefined);
  } catch {
    return eventLogLimit;
  }
}

export function persistLogEvent(value: BenchEvent) {
  const event = validateEvent(value);
  if (!event) return false;
  try {
    const limit = storedLogLimit();
    persistJournal(combineJournal([event], limit), limit);
    return true;
  } catch {
    return false;
  }
}

type EventLogOptions = { limit?: number; onSnapshot?: (snapshot: string) => void };

export function useEventLog(initial: () => BenchEvent[], options: EventLogOptions = {}) {
  const [seed] = useState(() => initial().flatMap((value) => {
    const event = validateEvent(value);
    return event ? [event] : [];
  }));
  const limit = normalizeLogLimit(options.limit);
  const [initialJournal] = useState(() => loadJournal(limit));
  const [events, setEvents] = useState(() => mergeEvents(seed, initialJournal.events, initialJournal.clearedAt, Date.now(), limit));
  const [persistent, setPersistent] = useState(true);
  const history = useRef(events);
  const observedClear = useRef(initialJournal.clearedAt);
  const clearTime = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const configuredLimit = useRef(limit);
  const encoded = useRef<{ journal: Journal; contents: string } | undefined>(undefined);
  const onSnapshot = useRef(options.onSnapshot);
  useLayoutEffect(() => { onSnapshot.current = options.onSnapshot; }, [options.onSnapshot]);

  const showHistory = useCallback((next: BenchEvent[]) => {
    history.current = next;
    setEvents(next);
  }, []);

  const snapshot = useCallback(() => {
    const clearedAt = Math.max(observedClear.current, clearTime.current);
    const cached = encoded.current;
    if (cached?.journal.events === history.current && cached.journal.clearedAt === clearedAt) return cached.contents;
    const journal = { clearedAt, events: history.current };
    const contents = journalText(journal);
    encoded.current = { journal, contents };
    return contents;
  }, []);

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const limit = configuredLimit.current;
    const journal = combineJournal(history.current, limit, clearTime.current, observedClear.current);
    observedClear.current = journal.clearedAt;
    if (journal.events.length !== history.current.length || journal.events.some((event, i) => event !== history.current[i])) {
      showHistory(journal.events);
    }
    const contents = snapshot();
    try {
      persistJournal(journal, limit, contents);
      clearTime.current = 0;
      setPersistent(true);
    } catch {
      setPersistent(false);
    }
    onSnapshot.current?.(contents);
  }, [showHistory, snapshot]);

  const append = useCallback((value: BenchEvent) => {
    const event = validateEvent(value);
    if (!event) return;
    const now = Date.now();
    const clearedAt = Math.max(clearTime.current, observedClear.current);
    showHistory(mergeEvents([event], history.current, clearedAt, now, configuredLimit.current));
    if (event.level === 'error' || event.level === 'warning') flush();
    else if (timer.current === undefined) timer.current = window.setTimeout(flush, flushDelay);
  }, [flush, showHistory]);

  const clear = useCallback(() => {
    clearTime.current = Date.now();
    showHistory([]);
    flush();
  }, [flush, showHistory]);

  const mergeFrom = useCallback((raw: string | null) => {
    const now = Date.now();
    const limit = configuredLimit.current;
    const { clearedAt, events: incoming } = decodeEventLog(raw, now, limit);
    const latestClear = Math.max(observedClear.current, clearTime.current, clearedAt);
    const local = clearedAt > observedClear.current ? history.current.filter(({ time }) => time > clearedAt) : history.current;
    observedClear.current = latestClear;
    showHistory(mergeEvents(local, incoming, latestClear, now, limit));
  }, [showHistory]);

  const mergeSnapshot = useCallback((raw: string) => {
    mergeFrom(raw);
    flush();
  }, [flush, mergeFrom]);

  useLayoutEffect(() => {
    configuredLimit.current = limit;
    flush();
  }, [limit, flush]);

  useLayoutEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== storageKey && event.key !== null) return;
      mergeFrom(event.newValue);
    }
    function onVisibility() {
      if (document.visibilityState === 'hidden') flush();
    }
    const pruneTimer = window.setInterval(flush, 60 * 60 * 1000);
    window.addEventListener('storage', onStorage);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(pruneTimer);
      if (timer.current !== undefined || clearTime.current) flush();
    };
  }, [flush, mergeFrom]);

  return { events, append, clear, persistent, snapshot, mergeSnapshot, flush };
}
