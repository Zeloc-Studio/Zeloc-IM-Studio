import { instrumentIdentityDetails } from './instrumentIdentity';
import { createSessionTiming, type SessionTiming } from './sessionTiming';
import { readBackgroundSettings, type PanelSettings } from './initialInstrumentState';
import { isKeithleyMeterProfile, needsSerialRemote } from './instrumentProfiles';
import { readInstalledDriver, driverHistory } from './driverPackages';
import { resolveDriver, builtinAdapter, bindingFor } from './adapterRegistry';
import { makeAdapterSession, mappedReading, type AdapterSession } from './adapterSession';
import type { Adapter } from './adapterCore';
import { makeSupplyControl, type SupplyControl } from './supplyControl';
import { makeGeneratorService } from './nativeInstrumentService';
import type { GeneratorLibrary } from './generatorLibrary';
import type { GeneratorWriter } from './generatorControl';
import type { identifyGenerator } from './generatorProfiles';
import type { GeneratorReader, GeneratorState } from './generatorPanel';
import { generatorReading } from './generatorReading';
import type { CommandReply } from './engine';
import { bindMeterSupply, makeMeterSettingsService, sampleMeterSupply, nextSampleDelay, supplyInterval,
  type InstrumentPolling, type MeterSettingsService } from './meterSupplyService';
import { forgetScopeCapture, publishScopeCapture } from './useScopeReader';
import type { ScopeProfile } from './scopeProfiles';
import { canRestoreScope, type ScopeSession } from './scopeAcquisition';
import type { PhysicalScopeFrame } from './physicalSignals';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { connectionDraft, instrumentTarget, supportsIviProfile, usbTmcResourceKey } from './connection';
import type { InstrumentEndpoint } from './connection';
import { useLanguage } from './i18n';
import type { MessageKey } from './i18n';
import type { Device, EventLevel } from './model';
import type { IviRequest, IviReply } from './iviControl';
import { runIviOperation } from './iviCapabilities';
import { iviReading, type IviReading } from './iviReadings';
import { useStored } from './storage';
import type { PhysicalDmmReading, PhysicalInstrumentReading, PhysicalSupplyReading } from './widgetData';
import type { PhysicalMeterControls } from './physicalMeterControls';

export type IviSnapshot = {
  iviClass: string; channels: { name: string; values: Record<string, number | boolean> }[];
};

type Target = { driver: ReturnType<typeof resolveDriver>; adapter?: Adapter; iviClass?: string; deviceId: string; endpoint: InstrumentEndpoint; address: string; key: string; revision: string; connectionRevision: string;
  identityQuery?: string | null; iviLogicalName?: string; nativeDmm: boolean; supply2231a: boolean;
  profile: Parameters<typeof bindMeterSupply>[0] };
type ConnectionStatus = 'offline' | 'connecting' | 'connected' | 'reconnecting' | 'disconnecting' | 'error' | 'inUse';
type Snapshot = {
  status: ConnectionStatus; revision: string; generation?: number; identity?: string; reading?: PhysicalInstrumentReading; error?: string; hasPolling?: boolean;
};
type DriverReadings = Record<string, {value: number | string; unit: string; at: number}>;
type Activity = {
  driverReadings?: DriverReadings;
  lease?: symbol; timing: SessionTiming; sampling?: boolean;
  target: Target; identity?: string; polling?: InstrumentPolling; meterProfile?: PhysicalMeterControls; connected: boolean;
  automatic: boolean; expectedIdentity?: string; settingsAt?: number; settings?: PanelSettings; retries: number; timer?: number; nextPollAt?: number;
  pending?: Promise<void>; command?: Promise<unknown>; stopping?: Promise<void>; cleanup?: Promise<unknown>;
  connectionId?: number; reading?: PhysicalInstrumentReading; iviPaused?: boolean;
};

const statuses: Record<ConnectionStatus, MessageKey> = {
  offline: '仪器未连接', connecting: '正在连接仪器…', connected: '实机已连接',
  reconnecting: '仪器通讯中断，正在重连…', disconnecting: '正在断开仪器…',
  error: '仪器连接失败', inUse: '此连接资源已由另一档案占用',
};

function targetFor(device: Device, windows: boolean): Target | undefined {
  const connection = connectionDraft(device.transport, device);
  const target = instrumentTarget(connection, windows);
  if (!target) return undefined;
  const { endpoint, key } = target;
  const { identityQuery, iviLogicalName } = device;
  const iviClass = iviLogicalName ? device.iviClass ?? 'IviDmm' : undefined;
  if ((iviLogicalName !== undefined || device.iviClass !== undefined) && (!windows || !supportsIviProfile(device, connection))) return undefined;
  const driver = resolveDriver(device);
  const adapter = driver.adapter;
  const nativeDmm = driver.type === 'meter';
  const supply2231a = driver.type === 'supply';
  const { kind, vendor, model, meterControls } = device;
  const profile = { kind, vendor, model, meterControls, adapter, iviLogicalName, iviClass };
  const connectionRevision = JSON.stringify([key, identityQuery === undefined ? '*IDN?' : identityQuery, isKeithleyMeterProfile(device),
    ...(endpoint.mode === 'visa' ? [endpoint.backend] : []), ...(iviLogicalName ? [iviClass === 'IviDmm' ? 'ivi-dmm' : iviClass, iviLogicalName] : [])]);
  // 自动连接的存储键维持旧格式，运行中的会话则必须随型号、驱动和资源配置一起失效。
  const revision = JSON.stringify([connectionRevision, endpoint, device.kind, device.vendor, device.model,
    driver.type, adapter, meterControls]);
  return { ...target, driver, adapter, deviceId: device.id, identityQuery, iviLogicalName, iviClass, nativeDmm, supply2231a, profile,
    connectionRevision, revision };
}

export type InstrumentConnectionView = {
  exchangeText?:(command:string,query:boolean,timeoutMs:number,wireFormat?:'text'|'block')=>Promise<string>;
  workflowBusy?: boolean;
  settings?: PanelSettings;
  timing?: SessionTiming;
  readOnce?: () => Promise<PhysicalDmmReading | PhysicalSupplyReading>;
  status: ConnectionStatus; label: MessageKey; resource: string; identity?: string;
  transport: InstrumentEndpoint['mode']; showMeterPanel: boolean; reading?: PhysicalDmmReading;
  supplyControl?: SupplyControl;
  showSupplyPanel: boolean; supplyReading?: PhysicalSupplyReading;
  iviDriver: boolean;
  iviReading?: IviReading;
  readIvi?: () => Promise<IviSnapshot>;
  controlIvi?: (control: IviRequest) => Promise<IviReply>;
  iviPaused?: boolean;
  pauseIvi?: (pause: boolean) => void;
  scopeSession?: ScopeSession;
  publishCapture?: (capture: Parameters<typeof publishScopeCapture>[1]) => void;
  mapping?: AdapterSession;
  driverReadings?: DriverReadings;
  meterSettings?: MeterSettingsService;
  physicalChannels?: number;
  mappingMismatch?: boolean;
  scopeProfile?: ScopeProfile;
  generatorProfile?: ReturnType<typeof identifyGenerator>;
  readGenerator?: GeneratorReader;
  writeGenerator?: GeneratorWriter;
  generatorLibrary?: GeneratorLibrary;
  meterIdentityMismatch?: boolean;
  error?: string; simulation: boolean; autoConnect: boolean;
  connectionId?: number;
  connect: () => void; disconnect: () => void; setAutoConnect: (enabled: boolean) => void;
};

const reconnectInterval = 4000;
const maxReconnectInterval = 20000;

type Operation = 'iviControl' | 'connectInstrument' | 'disconnectInstrument' | 'readInstrument' | 'readScopeFrame' | 'exchangeInstrument' | 'uploadGeneratorWave';

function request<T>({ target, timing }: Activity, operation: Operation, extra?: {
  identityQuery?: string | null; command?: string; query?: boolean; timeoutMs?: number; wireFormat?:'text'|'block'; includeRange?: boolean; measurementQuery?: boolean;
  control?: IviRequest; serialRemote?: boolean; channel?: number; name?: string; data?: string;
}) {
  return timing.measure(() => invoke<T>('instrument_session', {
    request: { operation, deviceId: target.deviceId, target: target.endpoint, iviLogicalName: target.iviLogicalName, iviClass: target.iviClass, ...extra },
  }));
}

function errorDetail(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

// 对比上一轮真实身份，不以模拟档案里的示例序列号作依据。无设备序列号时不自动接管。
function recoveryIdentity(identity?: string) {
  const serial = instrumentIdentityDetails(identity).serial;
  if (!serial || /^0+$/.test(serial)) return;
  return identity?.trim().split(',').map(field => field.trim()).join(',');
}

function unfinishedSerial(target: Target, detail: string) {
  return target.endpoint.mode === 'serial' && /Serial response timed out|Previous serial query did not complete/i.test(detail);
}

type AutomaticPreference = string | { connection: string; identity: string };

function automaticFor(target: Target, stored?: AutomaticPreference) {
  if (stored && typeof stored === 'object') return stored.connection === target.connectionRevision &&
    typeof stored.identity === 'string';
  if (typeof stored !== 'string') return false;
  if (stored === target.connectionRevision) return true;
  // Older versions stored the resource key and always used the default identification query.
  return !target.iviLogicalName && target.endpoint.mode === 'usb' && (target.identityQuery === undefined || target.identityQuery === '*IDN?') &&
    Boolean(stored && usbTmcResourceKey(stored) === target.key);
}

export function useInstrumentSessions(devices: Device[], simulation: boolean, rangeDevices: true | ReadonlySet<string>,
  logConnection?: (deviceId: string, label: MessageKey, level: EventLevel, detail?: string) => void,
  recordExchange?: (device: Device, command: string, reply: CommandReply, elapsedMs: number) => void,
  panelDeviceId?: string | null) {
  const { t } = useLanguage();
  const [autoConnect, setAutoConnect] = useStored<Record<string, AutomaticPreference>>('usbAutoConnect', () => ({}));
  const [snapshots, setSnapshots] = useState<Record<string, Snapshot>>({});
  const [released, setReleased] = useState(0);
  const active = useRef(new Map<string, Activity>()).current;
  const manuallyStopped = useRef(new Map<string, string>()).current;
  // 失联时 active 中的会话会移除，但同组其他通道可能仍在关断，资源必须保留到工作流释放。
  const reserved = useRef(new Map<string, string>()).current;
  const closing = useRef(false);
  const nextConnectionId = useRef(0);
  const targets = useMemo(() => {
    if (!isTauri()) return new Map<string, Target>();
    const windows = navigator.userAgent.includes('Windows');
    const configured = new Map<string, Target>();
    for (const device of devices) {
      const target = targetFor(device, windows);
      if (target) configured.set(target.deviceId, target);
    }
    return configured;
  }, [devices]);
  // 最新读数与趋势在同一轮更新，避免数值和曲线各自等待一轮定时器。
  const onReading = useRef<(() => void) | null>(null);
  const currentConfig = useRef({ targets, simulation, rangeDevices, devices, panelDeviceId });

  function update({ deviceId, revision }: Target, status: ConnectionStatus, fields: Omit<Snapshot, 'status' | 'revision'> = {}) {
    const generation = status === 'connected' ? active.get(deviceId)?.connectionId : undefined;
    setSnapshots((current) => ({ ...current, [deviceId]: { status, revision, generation, ...fields } }));
    if (!fields.reading) {
      logConnection?.(deviceId, statuses[status], status === 'error' ? 'error' : status === 'reconnecting' || status === 'inUse'
        ? 'warning' : status === 'connected' ? 'ok' : 'info', fields.error);
    }
  }

  // 升级旧版自动连接记录。只保存有效 IDN，不复制整份仪器档案或测量内容。
  function rememberIdentity(activity: Activity) {
    const { target } = activity;
    const identity = recoveryIdentity(activity.identity);
    if (!activity.automatic || !identity) return;
    activity.expectedIdentity = identity;
    setAutoConnect(previous => {
      const stored = previous[target.deviceId];
      if (!automaticFor(target, stored) || (typeof stored !== 'string' && stored.identity === identity)) return previous;
      return { ...previous, [target.deviceId]: { connection: target.connectionRevision, identity } };
    });
  }

  function ownsResource(target: Target) {
    const owner = reserved.get(target.key);
    if (owner && owner !== target.deviceId) return true;
    for (const { target: other } of active.values()) {
      if (other.key === target.key && other.deviceId !== target.deviceId) return true;
    }
    return false;
  }

  function release(activity: Activity) {
    activity.cleanup ??= request(activity, 'disconnectInstrument');
    return activity.cleanup;
  }

  async function handleLoss(activity: Activity, error: unknown) {
    if (activity.stopping || active.get(activity.target.deviceId) !== activity) return;
    const target = activity.target;
    activity.connected = false;
    activity.settings = undefined;
    activity.settingsAt = undefined;
    forgetScopeCapture(target.deviceId);
    activity.reading = undefined;
    onReading.current?.();
    window.clearTimeout(activity.timer);
    const detail = errorDetail(error).replace(/^SESSION_LOST: /, '');
    // 仪器可能仍在等待 DSR，立即重连发送身份查询会打断上一条应答（-410）。
    const pendingSerial = unfinishedSerial(target, detail);
    // 端口被别的程序占用时反复创建通讯进程无益，保持原自动连接偏好，允许手动重试。
    const pauseRetry = !!activity.lease || pendingSerial || manuallyStopped.get(target.deviceId) === target.key ||
      (activity.connectionId !== undefined && !recoveryIdentity(activity.identity)) || (target.endpoint.mode === 'serial' && detail.startsWith('SERIAL_BUSY:'));
    if (pauseRetry) manuallyStopped.set(target.deviceId, target.key);
    const willRetry = !pauseRetry && activity.automatic;
    if (willRetry) update(target, 'reconnecting', { error: detail });
    // The backend also releases lost sessions. Closing here is idempotent.
    await release(activity).catch(console.error);
    if (activity.stopping) return;
    if (willRetry) {
      const delay = Math.min(reconnectInterval * 2 ** Math.min(activity.retries++, 3), maxReconnectInterval);
      activity.timer = window.setTimeout(() => run(activity, true), delay);
    } else {
      active.delete(target.deviceId);
      setReleased((count) => count + 1);
      update(target, 'error', { error: detail });
    }
  }

  function schedulePoll(activity: Activity) {
    if (activity.lease || activity.sampling || !activity.connected || activity.iviPaused || activity.stopping || activity.command) return;
    window.clearTimeout(activity.timer);
    const now = performance.now();
    const period = refreshPeriod(activity);
    if (period) activity.settingsAt ??= now + period;
    else activity.settingsAt = undefined;
    const sampleAt = activity.polling ? activity.nextPollAt ?? now + supplyInterval : Infinity;
    const settingsAt = activity.settingsAt ?? Infinity;
    const due = Math.min(sampleAt, settingsAt);
    if (Number.isFinite(due)) {
      activity.timer = window.setTimeout(() => run(activity, false, settingsAt <= sampleAt), Math.max(0, due - now));
    }
  }

  function refreshPeriod({ target, identity, meterProfile }: Activity) {
    const { panelDeviceId } = currentConfig.current;
    const { driver, profile, deviceId, endpoint } = target;
    // 离开面板后只有工作台依赖的信号源继续低速同步。原生电源本身每轮已回读所有通道。
    if (panelDeviceId === undefined || (deviceId !== panelDeviceId && profile.kind !== 'generator')) return;
    if (driver.type === 'mapped') {
      if (!identity ||
          currentConfig.current.devices.find(item => item.id === deviceId)?.adapter ||
          bindingFor(driver.adapter, profile, identity)?.match !== 'exact') return;
    } else if (driver.type === 'generator') {
      const generator = driver.identify(identity);
      if (!generator || generator.mismatch) return;
    } else if (driver.type === 'scope') {
      if (!driver.identify(identity)) return;
    } else if (driver.type !== 'meter' || !meterProfile) return;
    return endpoint.mode === 'serial' ? 12000 : profile.kind === 'scope' ? 8000 : deviceId !== panelDeviceId ? 6000 : 4000;
  }

  // 低优先级刷新与采样共用一个定时器。当前应答完整读完后即让位给用户或工作流。
  async function refreshSettings(activity: Activity) {
    const { target, connectionId, identity } = activity;
    const device = currentConfig.current.devices.find(item => item.id === target.deviceId);
    const period = refreshPeriod(activity);
    if (!device || !period || connectionId === undefined || !identity) return;
    const settings: PanelSettings = {};
    const started = performance.now();
    const valid = () => activity.connected && !activity.command && !activity.lease && !activity.stopping &&
      activity.connectionId === connectionId && !currentConfig.current.simulation &&
      currentConfig.current.targets.get(device.id)?.revision === target.revision;
    const interrupted = new Error('REFRESH_INTERRUPTED');
    try {
      const reading = await readBackgroundSettings(device, target.driver, identity, connectionId, activity.meterProfile,
        async (command, query) => {
          if (!valid() || !query) throw interrupted;
          return exchangeOnActivity(activity, command, true);
        }, async () => { throw interrupted; }, valid, settings);
      if (!valid()) return;
      activity.settings = settings;
      // 设置查询没有触发测量，不用空值覆盖万用表读数，也不为历史曲线虚构采样点。
      if (reading && !('function' in reading) && !(activity.polling && 'channels' in reading)) {
        activity.reading = reading;
        onReading.current?.();
        update(target, 'connected', { identity, reading, hasPolling: !!activity.polling });
      } else {
        setSnapshots(previous => ({ ...previous }));
      }
    } catch (error) {
      if (error === interrupted) return;
      const detail = errorDetail(error);
      if (/SESSION_LOST/.test(detail) || unfinishedSerial(target, detail)) throw error;
      logConnection?.(device.id, '读取仪器设置失败', 'warning', detail);
      activity.settingsAt = performance.now() + period * 3;
    } finally {
      const now = performance.now();
      activity.settingsAt = Math.max(activity.settingsAt ?? 0, now + Math.max(period, (now - started) * 4));
    }
  }

  // 单次测量和周期采样共享档案校验、最新值发布及节拍计算，不能把界面缓存当作本次测量。
  async function sample(activity: Activity, polling: InstrumentPolling) {
    const { target } = activity;
    const started = performance.now();
    const requested = currentConfig.current.rangeDevices;
    const includeRange = requested === true || requested.has(target.deviceId);
    const generation = activity.connectionId;
    const reading = await sampleMeterSupply(polling, includeRange, {
      readInstrument: range => request<PhysicalDmmReading | PhysicalSupplyReading>(activity, 'readInstrument', { includeRange: range }),
      exchange: (command, query, measurement) => exchangeOnActivity(activity, command, query, measurement),
      active: () => activity.connected && !activity.stopping && activity.polling === polling &&
        activity.connectionId === generation && active.get(target.deviceId) === activity &&
        !currentConfig.current.simulation && currentConfig.current.targets.get(target.deviceId)?.revision === target.revision,
    });
    if (!reading || activity.stopping || activity.polling !== polling) return;
    activity.reading = reading;
    const now = performance.now();
    activity.nextPollAt = now + nextSampleDelay(polling, target.endpoint.mode === 'serial', now - started);
    onReading.current?.();
    update(target, 'connected', { identity: activity.identity, hasPolling: true, reading });
    return reading;
  }

  function run(activity: Activity, open: boolean, settingsOnly = false) {
    const target = activity.target;
    if (activity.stopping || activity.lease || activity.sampling || active.get(target.deviceId) !== activity ||
        (open && activity.connected) ||
        (!open && (!activity.connected || activity.command))) return;
    activity.pending = (async () => {
      try {
        if (open) {
          activity.cleanup = undefined;
          activity.timing = createSessionTiming();
          const { identity } = await request<{ identity: string }>(activity, 'connectInstrument', {
            identityQuery: target.identityQuery, serialRemote: target.endpoint.mode === 'serial' && needsSerialRemote(target.profile),
          });
          if (activity.stopping) return;
          // 重连先比对身份，必须在任何采样、设置查询和 connected 发布之前拦截换机。
          if (activity.expectedIdentity !== undefined && (!recoveryIdentity(identity) ||
              recoveryIdentity(identity) !== activity.expectedIdentity)) {
            manuallyStopped.set(target.deviceId, target.key);
            throw new Error(t('当前档案与实机身份不匹配，请核对仪器档案。'));
          }
          const { polling, profile } = bindMeterSupply(target.profile, target.driver, identity);
          activity.meterProfile = profile;
          if (activity.polling?.kind === 'mapped') activity.polling = undefined;
          if (activity.polling && !polling) {
            throw new Error('The instrument identity no longer matches the profile.');
          }
          activity.identity = identity;
          rememberIdentity(activity);
          activity.connectionId = ++nextConnectionId.current;
          activity.driverReadings = undefined;
          activity.connected = true;
          activity.polling = polling;
          // 前台由面板自行读取。后台在发布 connected 之前读取，避免和首轮采样或用户命令并发。
          const config = currentConfig.current;
          const device = config.devices.find(item => item.id === target.deviceId);
          if (device && config.panelDeviceId !== undefined && config.panelDeviceId !== device.id) {
            activity.sampling = true;
            const valid = () => activity.connected && !activity.stopping && !currentConfig.current.simulation &&
              currentConfig.current.targets.get(device.id)?.revision === target.revision;
            try {
              activity.reading = await readBackgroundSettings(device, target.driver, identity, activity.connectionId, profile,
                async (command, query) => {
                  const started = performance.now();
                  const response = await exchangeOnActivity(activity, command, query);
                  recordExchange?.(device, command, { response, supported: true, physical: true }, performance.now() - started);
                  return response;
                }, () => request<IviSnapshot>(activity, 'readInstrument'), valid);
            } catch (error) {
              if (!valid()) return;
              if (/SESSION_LOST|Serial response timed out/.test(errorDetail(error))) throw error;
              logConnection?.(device.id, '读取仪器设置失败', 'warning', errorDetail(error));
            } finally {
              activity.sampling = false;
            }
            if (!valid()) return;
            if (activity.reading) onReading.current?.();
          }
          update(target, 'connected', { identity, hasPolling: !!polling, reading: activity.reading });
        }
        if (settingsOnly) {
          activity.sampling = true;
          try {
            await refreshSettings(activity);
          } finally {
            activity.sampling = false;
          }
        } else if (activity.polling && !activity.iviPaused) {
          activity.sampling = true;
          try {
            await sample(activity, activity.polling);
          } finally {
            activity.sampling = false;
          }
        }
        activity.retries = 0;
        schedulePoll(activity);
      } catch (error) {
        await handleLoss(activity, error);
      }
    })();
  }

  function start(target: Target, auto: boolean) {
    const config = currentConfig.current;
    if (config.simulation || config.targets.get(target.deviceId)?.revision !== target.revision ||
        closing.current || reserved.has(target.key) || active.has(target.deviceId) || ownsResource(target)) return;
    const stored = autoConnect[target.deviceId];
    const expectedIdentity = auto && stored && typeof stored !== 'string' ? stored.identity : undefined;
    const activity: Activity = { target, timing: createSessionTiming(), retries: 0, automatic: auto, connected: false, expectedIdentity };
    active.set(target.deviceId, activity);
    update(target, 'connecting');
    run(activity, true);
  }

  function stop(activity: Activity) {
    if (activity.stopping) return activity.stopping;
    const { target } = activity;
    window.clearTimeout(activity.timer);
    activity.connected = false;
    activity.settings = undefined;
    activity.settingsAt = undefined;
    forgetScopeCapture(target.deviceId);
    activity.reading = undefined;
    onReading.current?.();
    update(target, 'disconnecting');
    activity.stopping = (async () => {
      await Promise.allSettled([activity.pending, activity.command]);
      try {
        await release(activity);
        update(target, 'offline');
      } catch (error) {
        update(target, 'error', { error: String(error) });
      } finally {
        active.delete(target.deviceId);
        setReleased((count) => count + 1);
      }
    })();
    return activity.stopping;
  }

  // Reconcile before paint when a profile is edited or simulation is enabled.
  useLayoutEffect(() => {
    const panelChanged = currentConfig.current.panelDeviceId !== panelDeviceId;
    currentConfig.current = { targets, simulation, rangeDevices, devices, panelDeviceId };
    for (const activity of active.values()) {
      const current = targets.get(activity.target.deviceId);
      if (simulation || current?.revision !== activity.target.revision) void stop(activity);
      else if (panelChanged && activity.connectionId !== undefined) schedulePoll(activity);
    }
  }, [simulation, targets, rangeDevices, devices, panelDeviceId]);

  useEffect(() => {
    const removed = Object.keys(autoConnect).filter((id) => {
      const target = targets.get(id);
      return !target || !automaticFor(target, autoConnect[id]);
    });
    if (removed.length === 0 || !isTauri()) return;
    setAutoConnect((previous) => {
      const next = { ...previous };
      for (const id of removed) {
        const target = targets.get(id);
        if (!target || !automaticFor(target, next[id])) delete next[id];
      }
      return next;
    });
  }, [targets, autoConnect]);

  useEffect(() => {
    if (simulation || closing.current) return;
    // Deferring also avoids opening a native session during a StrictMode test mount.
    const timer = window.setTimeout(() => {
      for (const target of targets.values()) {
        if (automaticFor(target, autoConnect[target.deviceId]) && manuallyStopped.get(target.deviceId) !== target.key) {
          start(target, true);
        }
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [simulation, targets, autoConnect, released]);

  function connectionFor(device: Device): InstrumentConnectionView | undefined {
    return view(device);
  }

  function view(device: Device, lease?: symbol): InstrumentConnectionView | undefined {
    const target = targets.get(device.id);
    if (!target) return undefined;
    const snapshot = snapshots[device.id];
    const current = !simulation && snapshot?.revision === target.revision ? snapshot : undefined;
    const status = !simulation && ownsResource(target) ? 'inUse' : current?.status ?? 'offline';
    const automatic = Boolean(automaticFor(target, autoConnect[device.id]));
    const connectionId = status === 'connected' ? current?.generation : undefined;
    const selected = active.get(device.id);
    const workflowBusy = !lease && reserved.has(target.key);
    const transaction = <T,>(task: (send: (command: string, query: boolean) => Promise<string>) => Promise<T>) =>
      transact(device, task, lease, connectionId);
    const binding = status === 'connected' && target.adapter ? bindingFor(target.adapter, device, current?.identity ?? '') : undefined;
    const generatorProfile = status === 'connected' && target.driver.type === 'generator'
      ? target.driver.identify(current?.identity) : undefined;
    const scopeProfile = status === 'connected' && target.driver.type === 'scope'
      ? target.driver.identify(current?.identity) : undefined;
    // 读写共用同一个会话锁。每条命令都核对当前档案，防止重新连接或改档后继续旧操作。
    type Binary = { channel: 1 | 2; name: string; data: string };
    const panelTransaction = <T,>(run: (send: (command: string, query: boolean, binary?: Binary) => Promise<string>) => Promise<T>) => {
      return transaction(send => run(async (command, query, binary) => {
        const activity = active.get(device.id);
        const saved = currentConfig.current.devices.find(item => item.id === device.id);
        if (!activity?.connected || activity.lease !== lease || activity.stopping || currentConfig.current.simulation || activity.target.revision !== target.revision ||
            activity.connectionId !== connectionId || activity.identity !== current?.identity ||
            !saved || saved.kind !== device.kind || device.vendor !== saved.vendor || device.model !== saved.model) {
          throw new Error('SESSION_LOST');
        }
        const started = performance.now();
        try {
          if (binary && !generator.generatorLibrary?.canUpload) throw new Error('GENERATOR_UNSUPPORTED');
          const response = binary
            ? (await request<{ response: string }>(activity, 'uploadGeneratorWave', binary)).response
            : binding && query && /^:?READ\?$/i.test(command)
              ? await exchangeOnActivity(activity, command, true, true)
              : await send(command, query);
          recordExchange?.(device, command, { response, supported: true, physical: true }, performance.now() - started);
          return response;
        } catch (error) {
          recordExchange?.(device, command, { response: errorDetail(error), supported: false, physical: true, error: true },
            performance.now() - started);
          throw error;
        }
      }));
    };
    const meterProfile = status === 'connected' ? active.get(device.id)?.meterProfile : undefined;
    const meterSettings = meterProfile && makeMeterSettingsService(meterProfile, panelTransaction);
    const supplyControl = target.driver.type === 'supply' && status === 'connected' && current?.hasPolling &&
      target.driver.accepts(current.identity ?? '') ? makeSupplyControl(panelTransaction, async command => {
        // 停机仍允许在原会话内恢复选中的通道，不允许借恢复路径改动电压或输出。
        const activity = active.get(device.id);
        if (!activity || activity.connectionId !== connectionId || activity.target.revision !== target.revision ||
            !/^INST:NSEL [123]$/.test(command)) throw new Error('SESSION_LOST');
        await request(activity, 'exchangeInstrument', { command, query: false });
      }, () => {
        const activity = active.get(device.id);
        if (activity?.connected && !activity.stopping && activity.connectionId === connectionId)
          activity.nextPollAt = performance.now();
      }) : undefined;
    const generator = makeGeneratorService(generatorProfile, target.endpoint, panelTransaction);
    // 面板与工作台共用一次回读，不另起轮询，也不把发送成功当作已核实的设置。
    const publishGenerator = (channel: number, state: GeneratorState) => {
      const activity = active.get(device.id);
      if (!activity?.connected || activity.lease !== lease || activity.stopping || activity.connectionId !== connectionId ||
          currentConfig.current.targets.get(device.id)?.revision !== target.revision || currentConfig.current.simulation)
        throw new Error('SESSION_LOST');
      if (generatorProfile?.mismatch) return state;
      activity.reading = generatorReading(channel, state, activity.reading, connectionId);
      onReading.current?.();
      update(target, 'connected', { identity: activity.identity, reading: activity.reading });
      return state;
    };
    const mappedTransaction: Parameters<typeof makeAdapterSession>[3] = (ch, task, publish) =>
      panelTransaction(async send => {
        const result = await task(send);
        const activity = active.get(device.id);
        if (!activity?.connected || activity.lease !== lease || activity.stopping || activity.connectionId !== connectionId ||
            currentConfig.current.targets.get(device.id)?.revision !== target.revision) throw new Error('SESSION_LOST');
        // 工作流已读到的测量值直接分发给工作台，预检与仅核对设置的查询不覆盖实时测量值。
        if (!binding) throw new Error('SESSION_LOST');
        // 增量字段仅缓存本次连接的实际应答。查询失败时清掉该字段，不污染万用表等实时测量。
        if (device.adapter) {
          const fields = readInstalledDriver(device)?.fields;
          let changed = false;
          for (const field of fields ?? []) {
            if (!(field.key in result.data || field.key in result.errors)) continue;
            const key = 'CH' + (field.global ? 1 : ch) + '.' + field.key;
            const value = result.data[field.key];
            const cache = activity.driverReadings ??= {};
            if (result.errors[field.key] || value === undefined) delete cache[key];
            else cache[key] = {value, unit: field.unit ?? '', at: Date.now()};
            changed = true;
          }
          if (changed) setSnapshots(previous => ({ ...previous }));
        }
        const live = lease && (binding.adapter.kind === 'dmm' ? 'reading' in result.data || 'reading' in result.errors
          : binding.adapter.kind === 'supply' && 'voltage' in result.data);
        if (!publish && !live) return result;
        const previous = activity.reading;
        // 仅查询万用表设置时不触发测量，也不以空值覆盖同档位最近的真实读数。
        const reading = mappedReading(binding.adapter, ch, result, previous, connectionId);
        if (reading && 'function' in reading && !('reading' in result.data) && !('reading' in result.errors) &&
            previous && 'function' in previous && result.data.mode === previous.function) {
          reading.value = previous.value;
          reading.quality = previous.quality;
        }
        if (reading) {
          activity.reading = reading;
          onReading.current?.();
          update(target, 'connected', { identity: activity.identity, reading });
        }
        return result;
      });
    const mapping = binding && makeAdapterSession(binding.adapter, binding.match, !!device.adapter, mappedTransaction);
    if (mapping && !workflowBusy && !lease) mapping.settings = selected?.settings?.mapped;
    // 扩展读和原厂控制走同一个事务锁。控制路径只拿内置表，新增查询不会被混入写后核对。
    if (lease && mapping?.custom && mapping.match === 'exact' && readInstalledDriver(device) && !driverHistory(device)?.original) {
      const base = builtinAdapter(device);
      if (base && bindingFor(base, device, current?.identity ?? '')?.match === 'exact')
        mapping.base = makeAdapterSession(base, 'exact', false, mappedTransaction);
    }
    if (mapping && ['supply', 'dmm'].includes(mapping.adapter.kind)) {
      mapping.sampling = active.get(device.id)?.polling?.kind === 'mapped';
      mapping.sampleContinuously = enabled => {
        if (lease) return;
        const activity = active.get(device.id);
        if (!activity?.connected || activity.lease !== lease || activity.stopping || activity.connectionId !== connectionId ||
            currentConfig.current.targets.get(device.id)?.revision !== target.revision) return;
        window.clearTimeout(activity.timer);
        activity.polling = enabled ? { kind: 'mapped', adapter: mapping.adapter } : undefined;
        activity.nextPollAt = performance.now();
        schedulePoll(activity);
        setSnapshots(previous => ({ ...previous }));
      };
    }
    return {
      exchangeText: lease && !target.iviLogicalName && connectionId!==undefined ?
        (command,query,ms,format)=>transact(device,send=>send(command,query,ms,format),lease,connectionId):undefined,
      driverReadings: connectionId !== undefined ? active.get(device.id)?.driverReadings : undefined,
      physicalChannels: mapping?.adapter.channels ?? scopeProfile?.channels ?? (generatorProfile ? 2 : undefined) ??
        (target.driver.type === 'supply' && current?.hasPolling ? target.driver.channels : undefined),
      mapping, mappingMismatch: (target.driver.type === 'invalid' || !!target.adapter) && status === 'connected' && !binding,
      ...current, status, label: statuses[status], resource: target.address, transport: target.endpoint.mode,
      error: current?.error?.startsWith('PyVISA-py USB serial unreadable:')
        ? t('已发现同型号 USBTMC 设备，但当前驱动无法读取 USB 序列号以匹配目标，尚未查询固件。可在「编辑仪器档案」中选择可用的「系统 VISA」或「PyVISA（系统库）」并保存。')
        : current?.error?.startsWith('SERIAL_BUSY:')
          ? t('串口被占用或访问被拒绝') + ' · ' + t('请先退出占用串口的其他上位机窗口或串口工具，再重试。若仍失败，请检查访问权限。')
        : current?.error?.startsWith('SERIAL_MISSING:')
          ? t('未找到串口') + ' · ' + t('请检查转接器是否已插入，刷新仪器资源后重新选择 COM 口。')
        : target.endpoint.mode === 'serial' && current?.error && /Serial response timed out|Previous serial query did not complete/i.test(current.error)
          ? t('串口应答未完成，已暂停自动重连。请检查通讯参数和握手线后手动连接。') : current?.error,
      settings: connectionId !== undefined && !workflowBusy && !lease ? selected?.settings : undefined,
      connectionId, workflowBusy, timing: status === 'connected' ? selected?.timing : undefined,
      readOnce: connectionId !== undefined && selected?.polling && selected.polling.kind !== 'mapped'
        ? () => transaction(async () => {
          const route = selected.polling;
          if (!route || route.kind === 'mapped' || selected.lease !== lease || selected.connectionId !== connectionId)
            throw new Error('SESSION_LOST');
          const reading = await sample(selected, route);
          if (!reading) throw new Error('SESSION_LOST');
          return reading;
        }) : undefined,
      simulation, autoConnect: automatic,
      meterSettings: workflowBusy ? undefined : meterSettings, supplyControl,
      showMeterPanel: Boolean(mapping?.adapter.kind === 'dmm' || (target.iviClass === 'IviDmm' || target.nativeDmm || target.driver.type === 'configured') && (status !== 'connected' || current?.hasPolling)),
      iviDriver: Boolean(target.iviLogicalName),
      iviReading: current?.reading && 'ivi' in current.reading ? current.reading : undefined,
      iviPaused: active.get(device.id)?.iviPaused,
      pauseIvi: target.iviClass === 'IviDmm' && status === 'connected' ? pause => {
        const activity = active.get(device.id);
        if (!activity?.connected || activity.lease || lease || activity.connectionId !== connectionId || activity.stopping) return;
        activity.iviPaused = pause;
        window.clearTimeout(activity.timer);
        if (!pause && !activity.command) void Promise.resolve(activity.pending).then(() => schedulePoll(activity));
        setSnapshots(previous => ({ ...previous }));
      } : undefined,
      controlIvi: target.iviClass && status === 'connected' ? operation => transaction(() => {
        if (!target.iviClass) throw new Error('SESSION_LOST');
        return runIviOperation(target.iviClass, operation, async control => {
          const activity = active.get(device.id);
          if (!activity?.connected || activity.lease !== lease || activity.stopping || activity.connectionId !== connectionId ||
              activity.target.revision !== target.revision || currentConfig.current.simulation ||
              currentConfig.current.targets.get(device.id)?.revision !== target.revision) throw new Error('SESSION_LOST');
          const start = performance.now();
          const command = [target.iviClass, control.op, control.key, control.channel].filter(Boolean).join(' ');
          try {
            const reply = await request<IviReply>(activity, 'iviControl', { control });
            // 日志只记录属性和简短回执，避免波形和大数组挤占用户的日志空间。
            if (control.op !== 'catalog' && control.op !== 'names') recordExchange?.(device, command,
              { response: String(reply.warning ?? reply.value ?? 'OK').slice(0, 256), supported: true, physical: true },
              performance.now() - start);
            return reply;
          } catch (error) {
            recordExchange?.(device, command, { response: errorDetail(error), supported: false, physical: true, error: true },
              performance.now() - start);
            throw error;
          }
        });
      }) : undefined,
      readIvi: target.iviClass && ['IviScope', 'IviFgen', 'IviDCPwr'].includes(target.iviClass) && status === 'connected'
        ? () => transaction(async () => {
          const activity = active.get(device.id);
          const valid = () => activity?.connected && !activity.stopping && activity.connectionId === connectionId &&
            activity.target.revision === target.revision && !currentConfig.current.simulation &&
            currentConfig.current.targets.get(device.id)?.revision === target.revision;
          if (!activity || !target.iviClass || connectionId === undefined || !valid()) throw new Error('SESSION_LOST');
          const started = performance.now();
          const command = target.iviClass + ' · readInstrument';
          try {
            const snapshot = await request<IviSnapshot>(activity, 'readInstrument');
            if (!valid()) throw new Error('SESSION_LOST');
            const reading = iviReading(snapshot, target.iviClass, connectionId);
            activity.reading = reading;
            onReading.current?.();
            update(target, 'connected', { identity: activity.identity, reading });
            recordExchange?.(device, command, { response: snapshot.channels.length + ' ch', supported: true,
              physical: true }, performance.now() - started);
            return snapshot;
          } catch (error) {
            if (valid()) {
              // 不将读取失败前的设置继续作为当前值发布。
              activity.reading = undefined;
              onReading.current?.();
              setSnapshots(previous => ({ ...previous, [device.id]: { ...previous[device.id], reading: undefined } }));
              recordExchange?.(device, command, { response: errorDetail(error), supported: false,
                physical: true, error: true }, performance.now() - started);
            }
            throw error;
          }
        }) : undefined,
      showSupplyPanel: mapping?.adapter.kind === 'supply' || target.supply2231a && (status !== 'connected' || !!current?.hasPolling),
      reading: current?.reading && 'function' in current.reading ? current.reading : undefined,
      supplyReading: current?.reading && 'channels' in current.reading ? current.reading : undefined,
      // 型号档案与实机身份同时匹配才启用专用控制。串口能控制参数，但不能读取二进制波形。
      generatorProfile,
      generatorLibrary: generator.generatorLibrary,
      readGenerator: generator.readGenerator && (async channel =>
        publishGenerator(channel, await generator.readGenerator!(channel))),
      writeGenerator: generator.writeGenerator && (async (channel, expected, action, signal) =>
        publishGenerator(channel, await generator.writeGenerator!(channel, expected, action, signal))),
      scopeProfile,
      publishCapture: lease && scopeProfile ? capture => {
        const current = active.get(device.id);
        if (current?.lease === lease && current.connected && current.connectionId === connectionId)
          publishScopeCapture(device.id, capture);
      } : undefined,
      scopeSession: scopeProfile
        ? (run) => transaction(async (send) => {
          const activity = active.get(device.id);
          if (!activity?.connected || activity.lease !== lease || activity.stopping || activity.connectionId !== connectionId ||
              activity.target.revision !== target.revision || currentConfig.current.simulation) throw new Error('SESSION_LOST');
          const result = await run(send, () => {
            if (!activity.connected || activity.lease !== lease || activity.stopping || currentConfig.current.simulation ||
                currentConfig.current.targets.get(device.id)?.revision !== target.revision) throw new Error('SESSION_LOST');
            if (!scopeProfile.waveform || target.endpoint.mode === 'serial') throw new Error('UNSUPPORTED_WAVEFORM');
            return request<PhysicalScopeFrame>(activity, 'readScopeFrame');
          }, async (command, query) => {
            // stop 会等待本次事务完成再释放原连接。只允许恢复原波形源与采集状态，不能向新会话发送。
            if (active.get(device.id) !== activity || activity.lease !== lease || activity.connectionId !== connectionId ||
                !canRestoreScope(scopeProfile, command, query)) throw new Error('SESSION_LOST');
            return (await request<{ response: string }>(activity, 'exchangeInstrument', { command, query })).response;
          });
          if (!activity.connected || activity.stopping || currentConfig.current.simulation) throw new Error('SESSION_LOST');
          return result;
        }) : undefined,
      meterIdentityMismatch: Boolean((target.nativeDmm || target.driver.type === 'configured' || target.supply2231a) && status === 'connected' && !meterSettings && !current?.hasPolling),
      connect: () => {
        if (lease || reserved.has(target.key)) return;
        manuallyStopped.delete(device.id);
        start(target, automatic);
      },
      disconnect: () => {
        if (lease || reserved.has(target.key)) return;
        manuallyStopped.set(device.id, target.key);
        const activity = active.get(device.id);
        if (activity) void stop(activity);
      },
      setAutoConnect: (enabled) => {
        if (lease || reserved.has(target.key)) return;
        if (enabled) manuallyStopped.delete(device.id);
        const activity = active.get(device.id);
        if (activity) {
          const cancel = !enabled && activity.automatic && !activity.connected;
          activity.automatic = enabled;
          activity.expectedIdentity = enabled ? recoveryIdentity(activity.identity) : undefined;
          if (cancel) void stop(activity);
        }
        setAutoConnect((previous) => {
          if (enabled) {
            const identity = activity?.connected ? recoveryIdentity(activity.identity) : undefined;
            return { ...previous, [device.id]: identity ? { connection: target.connectionRevision, identity } : target.connectionRevision };
          }
          const next = { ...previous };
          delete next[device.id];
          return next;
        });
      },
    };
  }

  async function exchangeOnActivity(activity: Activity, command: string, query: boolean, measurementQuery?: boolean, timeoutMs?:number,wireFormat?:'text'|'block') {
    const target = activity.target;
    if (target.iviLogicalName) throw new Error('Raw SCPI is unavailable in an IVI driver session.');
    const latest = currentConfig.current;
    if (!activity.connected || activity.stopping || latest.simulation ||
        latest.targets.get(target.deviceId)?.revision !== target.revision) throw new Error('SESSION_LOST');
    const reply = await request<{ response: string }>(activity, 'exchangeInstrument', { command, query, measurementQuery, timeoutMs, wireFormat });
    return reply.response;
  }

  async function transact<T>(device: Device, run: (exchange: (command: string, query: boolean, timeoutMs?:number,wireFormat?:'text'|'block') => Promise<string>) => Promise<T>,
    lease?: symbol, generation?: number) {
    const config = currentConfig.current;
    const target = config.targets.get(device.id);
    const activity = active.get(device.id);
    if (!target || config.simulation || !activity?.connected || activity.stopping || closing.current ||
        activity.target.revision !== target.revision) throw new Error('SESSION_LOST');
    if ((lease && activity.lease !== lease) || (generation !== undefined && activity.connectionId !== generation))
      throw new Error('SESSION_LOST');
    if (activity.lease !== lease || activity.command) throw new Error('INSTRUMENT_BUSY');
    window.clearTimeout(activity.timer);
    // 前台事务可能修改参数。禁止后续重新挂载的面板读到事务前的缓存。
    activity.settings = undefined;
    const command = (async () => {
      // 已经发出的轮询需完整接收应答，再次检查归属后才可执行工作流第一条命令。
      await activity.pending;
      if (!activity.connected || activity.stopping || activity.lease !== lease || active.get(device.id) !== activity)
        throw new Error('SESSION_LOST');
      const currentCommand = activity.command;
      try {
        return await run((command, query, timeoutMs, wireFormat) => {
          if (activity.lease !== lease || activity.command !== currentCommand) throw new Error('SESSION_LOST');
          return exchangeOnActivity(activity, command, query, undefined, timeoutMs, wireFormat);
        });
      } catch (error) {
        if (activity.connected && (errorDetail(error).startsWith('SESSION_LOST: ') || unfinishedSerial(target, errorDetail(error)))) await handleLoss(activity, error);
        throw error;
      }
    })();
    activity.command = command;
    try {
      return await command;
    } finally {
      activity.command = undefined;
      schedulePoll(activity);
    }
  }

  // 整组核对后再同步加锁。失去任一连接时不能将执行权转交给重连后的同名设备。
  function reserveWorkflow(instruments: Device[]) {
    const config = currentConfig.current;
    if (simulation || config.simulation || closing.current) throw new Error('SESSION_LOST');
    const locked = new Map<string, Activity>();
    for (const device of instruments) {
      const activity = active.get(device.id);
      const target = config.targets.get(device.id);
      const snapshot = snapshots[device.id];
      if (!activity?.connected || activity.stopping || !target || activity.target.revision !== target.revision ||
          target.revision !== targetFor(device, navigator.userAgent.includes('Windows'))?.revision ||
          targets.get(device.id)?.revision !== target.revision || snapshot?.revision !== target.revision ||
          snapshot.status !== 'connected' || activity.connectionId !== snapshot.generation || activity.identity !== snapshot.identity) throw new Error('SESSION_LOST');
      if (activity.lease || activity.command) throw new Error('INSTRUMENT_BUSY');
      locked.set(device.id, activity);
    }
    const lease = Symbol();
    const views = new Map<string, InstrumentConnectionView>();
    for (const device of instruments) {
      const connection = view(device, lease);
      if (!connection || connection.status !== 'connected') throw new Error('SESSION_LOST');
      views.set(device.id, connection);
    }
    for (const activity of locked.values()) {
      activity.lease = lease;
      reserved.set(activity.target.key, activity.target.deviceId);
      window.clearTimeout(activity.timer);
    }
    setSnapshots(previous => ({ ...previous }));
    return {
      connectionFor(device: Device) {
        const activity = locked.get(device.id);
        if (activity?.lease !== lease || active.get(device.id) !== activity || !activity.connected ||
            activity.stopping || activity.target.revision !== currentConfig.current.targets.get(device.id)?.revision) return;
        return views.get(device.id);
      },
      release() {
        if (!locked.size) return;
        for (const activity of locked.values()) {
          if (activity.lease !== lease) continue;
          activity.lease = undefined;
          activity.settings = undefined;
          activity.settingsAt = performance.now() + 250;
          reserved.delete(activity.target.key);
          schedulePoll(activity);
        }
        locked.clear();
        views.clear();
        setReleased(count => count + 1);
      },
    };
  }

  function exchange(device: Device, command: string, query: boolean) {
    return transact(device, (send) => send(command, query));
  }

  async function close() {
    closing.current = true;
    for (const target of targets.values()) manuallyStopped.set(target.deviceId, target.key);
    try {
      await Promise.all([...active.values()].map(stop));
    } finally {
      // If app exit is aborted by another save failure, manual connection remains available.
      closing.current = false;
    }
  }

  function captureReadings(): Record<string, PhysicalInstrumentReading> {
    const config = currentConfig.current;
    const readings: Record<string, PhysicalInstrumentReading> = {};
    if (config.simulation) return readings;
    for (const [id, activity] of active) {
      if (activity.connected && activity.reading && config.targets.get(id)?.revision === activity.target.revision) {
        readings[id] = activity.reading;
      }
    }
    return readings;
  }

  return { connectionFor, reserveWorkflow, captureReadings, onReading, close, exchange, transact };
}
