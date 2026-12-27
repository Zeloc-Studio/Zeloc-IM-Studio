import { connectionAddress as discoveredAddress } from './connection';
import { useRecentUnits } from './useRecentUnits';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { Blocks, CircuitBoard, Database, FlaskConical, LayoutDashboard, ListChecks, Network, Pencil, Plus, Puzzle, Radio, Search,
  Settings, SlidersHorizontal, Table2, Trash2, Workflow as WorkflowIcon, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { commandTargetMode, InstrumentTerminal, InterfaceTag, defaultScope } from './InstrumentPanel';
import { brandLabel, brandSearch } from './brandNames';
import { BrandLogo } from './BrandLogo';
import type { DeviceSetting, Exchange, ScopeSettings } from './InstrumentPanel';
import { DeviceLibrary, ExtensionLibrary } from './Library';
import { useBrandMarquee } from './useBrandMarquee';
import { RecordLibrary } from './RecordLibrary';
import { encodeRecords, recordTable, runRecord, tableRecord } from './records';
import { mergeRecordArchives, useRecordArchive } from './recordArchive';
import { useDataStorage } from './dataStorage';
import type { DataStoragePreferences } from './DataStorageSettings';
import type { LabRecord, RecordTable } from './records';
import { PanelFlowContext } from './panelFlowContext';
import { ScopeRecordContext } from './panelRecording';
import { usePanelHistory } from './PanelHistory';
import { DeviceEditor } from './DeviceEditor';
import { Workspace } from './Workspace';
import { MeterScanner } from './MeterScanner';
import { DriftPanel } from './DriftPanel';
import { DeviceView } from './DeviceView';
import { DeviceActivityContext, deviceLightOpacity, useDeviceActivity } from './deviceActivity';
import { CatalogView } from './CatalogView';
import { commandProfileFor, profileTemplate, withProfileReplies } from './catalog';
import type { CatalogProfile } from './catalog';
import { CatalogProvider, useCatalog } from './CatalogContext';
import { Dialog } from './Dialog';
import { DriverReadbacks } from './DriverReadbacks';
import { DriverStudio } from './DriverStudio';
import { applyDriverChange, driverHistory, driverQuery, planDriverChange } from './driverPackages';
import { desktopDeviceCommand } from './desktopDeviceCommand';
import { matchAdapter } from './adapterCore';
import { useDesktopAi } from './useDesktopAi';
import { AiStatus } from './AiStatus';
import { useAiWorkspace } from './useAiWorkspace';
import { createAppRevisions } from './aiWorkspaceState';
import { createAiWorkspaceAdapter } from './aiWorkspaceAdapter';
import { StatusLog } from './StatusLog';
import { logErrorKind, useEventLog } from './eventLog';
import { restoreVirtualSetting, virtualExchange } from './virtualInstrument';
import { AppearanceProvider, defaultAppearance, useAppearance } from './appearance';
import { workbenchLayoutCss } from './workbenchAppearance';
import { ChartStyleProvider, useChartStyleTransfer } from './ChartStyle';
import { ChartDataProvider } from './ChartData';
import { ConfigActions } from './ConfigActions';
import { decodeConfig, encodeConfig, liveColumnDeviceId, mathInputDeviceId, restoreConfig, restoreCustomCatalog } from './configTransfer';
import type { LabConfig } from './configTransfer';
import { downloadFile } from './model';
import { SettingsDialog } from './SettingsDialog';
import { defaultButtonSound, restoreButtonSound, useButtonSounds } from './buttonSounds';
import type { ButtonSound } from './buttonSounds';
import type { AppearanceSettings } from './themes';
import { resolveAppearance, restoreAppearanceSettings } from './themes';
import { LanguageContext, message, useLanguage } from './i18n';
import type { MessageKey, UiMessage } from './i18n';
import { defaultDevices } from './defaultDevices';
import { createDefaultWorkbench, createDefaultChannels, createDefaultSelection, createDefaultScopes, createDefaultFlows } from './defaultWorkspace';
import { kindLabel, makeEvent, makeId, timeLabel } from './model';
import type { BenchEvent, Device, EventContext, EventLevel, Kind, Page, Transport, Workbench } from './model';
import { duplicateWidget, isAnalysisWidget, moveStackedWidget, newWidget, placeWidget, restoreBuiltInWidgets, workbenchLayout } from './workbench';
import type { GridRect, WidgetType, WorkbenchWidget, WidgetSource, WidgetConfiguration } from './workbench';
import { deviceChannels, scopeForDevice } from './deviceChannels';
import type { PhysicalDeviceStatus } from './widgetData';
import { WorkbenchReadback } from './WorkbenchReadback';
import { workbenchCapabilities } from './workbenchCapabilities';
import { analysisSources, workspaceDevices, physicalGeneratorReading, channelSetting, scopeSignal, simulatedGeneratorId } from './widgetData';
import { setWorkbenchDeviceSelection, switchWorkbenchSource, workbenchDeviceUsage } from './workbenchBindings';
import { planPlugin, applyPluginReview, type PluginReview } from './pluginLifecycle';
import { extensionContributions, extensionsFor, instrumentTools, legacyExtensionNotice, matchesExtensionPanel,
  nodeFromExtension, restoreExtensions, restoreLegacyExtensions } from './extensions';
import type { ExtensionItem, InstalledExtension, InstrumentTool } from './extensions';
import type { ChannelSettings } from './widgetData';
import { readStored, useStored } from './storage';
import { useAcquisition } from './useAcquisition';
import { useInstrumentSessions } from './useInstrumentSessions';
import { usePhysicalMeterControls } from './usePhysicalMeterControls';
import { physicalCommandIssue, physicalCommandKind } from './terminalScriptModel';
import { isReadCommand } from './terminalSyntax';
import type { CommandReply } from './engine';
import { useWorkflowSession } from './useWorkflowSession';
import type { SampleTable } from './analysis';
import { WorkflowFeed } from './WorkflowFeed';
import { recordDatasets } from './recordDatasets';
import { WorkflowPage } from './WorkflowPage';
import { WindowControls } from './WindowControls';
import { DesktopExit, finishBeforeExit, useExitCancellation } from './DesktopLifecycle';
import { appendWorkflowNode, initialWorkflows, restoreWorkflow } from './workflow';
import type { StoredWorkflow, Workflow } from './workflow';
import type { WorkflowRun } from './workflowRunner';
import { TerminalWaveform } from './TerminalWaveform';
import { StudioBackdrop, StudioDock } from './StudioDecor';
import { ProductBrand, productName, productNameZh } from './ProductBrand';

const navigation: { id: Page; label: MessageKey; icon: LucideIcon; squareIcon?: LucideIcon }[] = [
  { id: 'devices', label: '设备', icon: Radio, squareIcon: CircuitBoard },
  { id: 'workspace', label: '工作台', icon: LayoutDashboard },
  { id: 'workflow', label: '工作流', icon: WorkflowIcon, squareIcon: Network },
  { id: 'instruments', label: '管理', icon: ListChecks },
  { id: 'records', label: '记录', icon: Database, squareIcon: Table2 },
  { id: 'plugins', label: '插件', icon: Puzzle, squareIcon: Blocks },
];

const noDevices: Device[] = [];
const commandEncoder = new TextEncoder();
const customWindowFrame = isTauri() && navigator.userAgent.includes('Windows');

function initialEvents(devices: Device[]): BenchEvent[] {
  const now = Date.now();
  return [
    { ...makeEvent(message('仪器管理'), 'ok', message('已加载 {count} 台仪器档案', { count: devices.length })), time: now - 1300 },
    { ...makeEvent(productName, 'info', message('工作台已启动')), time: now - 2000 },
  ];
}

function instrumentErrorMessage(detail: string): MessageKey {
  if (detail.includes('SERIAL_BUSY:')) return '串口被占用或访问被拒绝';
  if (detail.includes('SERIAL_MISSING:')) return '未找到串口';
  if (/instrument_busy|仪器正在处理另一条指令|instrument is processing another command/i.test(detail)) {
    return '仪器正在处理另一条指令，请稍后重试。';
  }
  if (/timed out|timeout|VI_ERROR_TMO|超时/i.test(detail)) return '通讯超时';
  if (/session_lost|disconnected|connection (?:lost|reset)|broken pipe|连接中断/i.test(detail)) return '仪器连接中断';
  if (/(?:backend|driver|visa|library|dll).*(?:missing|not found|unavailable|could not|unable|not installed)/i.test(detail)) return '驱动或后端不可用';
  if (/invalid (?:address|resource|configuration|port|target)|identity no longer matches|unsupported (?:transport|protocol)/i.test(detail)) return '连接配置无效';
  return '操作未完成';
}

function logReason(key?: MessageKey): EventContext['reason'] {
  switch (key) {
    case '通讯超时': return 'timeout';
    case '仪器连接中断': return 'disconnected';
    case '驱动或后端不可用': return 'driver';
    case '连接配置无效': return 'invalid-config';
    default: return 'failed';
  }
}

export function App() {
  const [appearanceSettings, setAppearanceSettings] = useStored<AppearanceSettings>('appearance', () => defaultAppearance, restoreAppearanceSettings);
  const [customProfiles, setCustomProfiles] = useStored<CatalogProfile[]>('customCatalog', () => [], restoreCustomCatalog);
  const [extensions, setExtensions] = useStored<InstalledExtension[]>('extensions', () => [], restoreExtensions);
  const appearance = resolveAppearance(appearanceSettings);
  useEffect(() => {
    document.documentElement.lang = appearance.language;
    document.title = appearance.language === 'en' ? productName : productName + ' · ' + productNameZh;
  }, [appearance.language]);

  return (
    <LanguageContext.Provider value={appearance.language}>
      <AppearanceProvider appearance={appearance}>
        <CatalogProvider custom={customProfiles} extensions={extensions} save={(profile) => setCustomProfiles((current) =>
          current.some(({ id }) => id === profile.id)
            ? current.map((item) => item.id === profile.id ? profile : item)
            : [...current, profile])}>
          <ChartStyleProvider><ChartDataProvider>
            <LabDeck appearanceSettings={appearanceSettings} setAppearanceSettings={setAppearanceSettings}
              extensions={extensions} setExtensions={setExtensions} />
          </ChartDataProvider></ChartStyleProvider>
        </CatalogProvider>
      </AppearanceProvider>
    </LanguageContext.Provider>
  );
}

function LabDeck({ appearanceSettings, setAppearanceSettings, extensions, setExtensions }: {
  appearanceSettings: AppearanceSettings;
  setAppearanceSettings: Dispatch<SetStateAction<AppearanceSettings>>;
  extensions: InstalledExtension[];
  setExtensions: Dispatch<SetStateAction<InstalledExtension[]>>;
}) {
  const { t, language } = useLanguage();
  const appearance = useAppearance();
  const [buttonSound, setButtonSound] = useStored<ButtonSound>('buttonSound', () => defaultButtonSound, restoreButtonSound);
  useButtonSounds(buttonSound);
  const chartStyles = useChartStyleTransfer();
  const { profiles, models, save: saveCommandProfile } = useCatalog();
  const [simulationEnabled, setSimulationEnabled] = useStored('simulationEnabled', () => true);
  const brandMarquee = useBrandMarquee();
  const simulationSession = useRef(0);
  const [devices, setDevices] = useStored('devices', () => structuredClone(defaultDevices));
  const dataStorage = useDataStorage((kind, contents): void => {
    if (kind === 'logs') { if (contents !== null) journal.mergeSnapshot(contents); }
    else recordArchive.restore(contents);
  }, (kind): string => kind === 'logs' ? journal.snapshot() : storedRecordText);
  const recordArchive = useRecordArchive(dataStorage.preferences.recordLimit);
  const { archive, setArchive } = recordArchive;
  const storedRecordText = useMemo(() => dataStorage.desktop ? encodeRecords(archive) : '', [archive, dataStorage.desktop]);
  const journal = useEventLog(() => initialEvents(devices), {
    limit: dataStorage.preferences.logLimit, onSnapshot: dataStorage.schedule,
  });
  const { events, append, clear: clearEventLog, persistent: eventLogPersistent } = journal;
  useLayoutEffect(() => dataStorage.schedule(), [archive, events, dataStorage.schedule]);
  const log = useCallback((source: BenchEvent['source'], level: EventLevel, entry: BenchEvent['message'],
    deviceId?: string, transport?: Transport, context?: EventContext, channel?: BenchEvent['channel']) => {
    append({ ...makeEvent(source, level, entry), deviceId, transport, context, channel });
  }, [append]);
  useEffect(() => {
    const last = new Map<MessageKey, number>();
    function capture(key: MessageKey, error: unknown) {
      const now = Date.now();
      if (now - (last.get(key) ?? 0) < 5000) return;
      last.set(key, now);
      log(message('系统'), 'error', message(key), undefined, undefined,
        { errorKind: logErrorKind(error), operation: 'error' }, 'ui');
    }
    const captureError = (event: ErrorEvent) => capture('界面异常', event.error);
    const captureRejection = (event: PromiseRejectionEvent) => capture('未处理的异步异常', event.reason);
    window.addEventListener('error', captureError);
    window.addEventListener('unhandledrejection', captureRejection);
    return () => {
      window.removeEventListener('error', captureError);
      window.removeEventListener('unhandledrejection', captureRejection);
    };
  }, [log]);
  const lastConnectionStates = useRef(new Map<string, string>());
  const logConnection = useCallback((id: string, label: MessageKey, level: EventLevel, detail?: string) => {
    const category = detail ? instrumentErrorMessage(detail) : undefined;
    const stamp = label + (category ?? '');
    if (lastConnectionStates.current.get(id) === stamp) return;
    lastConnectionStates.current.set(id, stamp);
    const device = devices.find((item) => item.id === id);
    const connectionContext: EventContext = { mode: 'physical', operation: label === '正在断开仪器…' || label === '仪器未连接'
      ? 'disconnect' : 'connect', reason: detail ? logReason(category) : undefined };
    log(device?.model ?? message('仪器'), level, message(label), id, device?.transport, connectionContext, 'instrument');
    if (category && category !== '操作未完成') log(device?.model ?? message('仪器'), level, message(category), id, device?.transport, connectionContext, 'instrument');
  }, [devices, log]);
  const [workflowResults, setWorkflowResults] = useStored<Record<string, WorkflowRun>>('workflowResults', () => ({}));
  const [savedWorkflows, setWorkflows] = useStored<StoredWorkflow[]>('workflows',
    () => createDefaultFlows(devices), (saved) => initialWorkflows(devices, saved, workflowResults));
  const workflows = useMemo(() => savedWorkflows.map(restoreWorkflow), [savedWorkflows]);
  const workflowDevices = useMemo(() => devices.map((device) => withProfileReplies(device, profiles, models)), [devices, profiles, models]);
  const [selectedWorkflow, setSelectedWorkflow] = useState(workflows[0]?.id ?? '');
  const [savedPlugins] = useState(() => restoreLegacyExtensions(readStored<unknown>('plugins', () => [])));
  const [workbenches, setWorkbenches] = useStored<Workbench[]>('workbenches',
    () => [createDefaultWorkbench(devices, readStored('metrics', () => undefined))],
    (stored) => restoreBuiltInWidgets(stored, savedPlugins));
  const [widgetHistory, setWidgetHistory] = useState<Record<string, { past: WorkbenchWidget[][]; future: WorkbenchWidget[][] }>>({});
  const [workbenchId, setWorkbenchId] = useStored('workbenchId', () => workbenches[0]?.id ?? 'default');
  const [page, setPage] = useState<Page>('devices');
  const workbench = workbenches.find((item) => item.id === workbenchId) ?? workbenches[0];
  const widgets = useMemo(() => workbench ? workbenchLayout(workbench) : [], [workbench]);
  const rangeDevices = useMemo(() => {
    if (appearance.meterReadoutFormat === 'range') return true;
    const ids = new Set<string>();
    if (page === 'workspace') {
      for (const { type, source } of widgets) {
        if (type === 'number' && source?.field === 'measurement' &&
            (!workbench?.deviceIds || workbench.deviceIds.includes(source.deviceId))) ids.add(source.deviceId);
      }
    }
    return ids;
  }, [appearance.meterReadoutFormat, page, widgets, workbench?.deviceIds]);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [benchPanel,setBenchPanel] = useState<string>();
  const benchDevice = page === 'workspace' && benchPanel ? devices.find(d=>d.id===benchPanel) : undefined;
  useEffect(()=>{if(page!=='workspace')setBenchPanel(undefined);},[page]);
  const openedDevice = page === 'devices' ? devices.find((device) => device.id === deviceId) ?? devices[0] : undefined;
  const instrumentSessions = useInstrumentSessions(devices, simulationEnabled, rangeDevices, logConnection, recordExchange, (openedDevice ?? benchDevice)?.id ?? null);
  // 回放只按记录和数据集标识查找。进入回放或编辑工作流时才展开历史波形。
  const workflowTables = useMemo(() => {
    if (page !== 'workflow' && !workflows.some(flow => flow.nodes.some(n => n.data.kind === 'replay'))) return [];
    return archive.flatMap(record => {
      if (record.kind === 'table') return [recordTable(record)!];
      return recordDatasets(record, t).map(dataset => {
        const id = JSON.stringify([record.id, dataset.id]);
        // 数据集可能含大量原始帧。下拉框仅需名称，在选列或执行时再读取。
        let cached: SampleTable | undefined;
        const read = () => cached ??= dataset.read();
        return { id, name: record.name + ' · ' + dataset.name, get columns() { return read().columns; },
          get units() { return read().units; }, get offsetsSeconds() { return read().offsetsSeconds; },
          get rows() { return read().rows; } };
      });
    });
  }, [archive, page, workflows, t]);
  const workflowSession = useWorkflowSession(simulationEnabled, workflowDevices, (flow, run) => {
    if (run.cleanupFailed) {
      setWorkflowWarning('实机收尾失败，请立即在仪器上核对输出和采集状态。');
      log(message('工作流'), 'error', message('实机收尾失败，请立即在仪器上核对输出和采集状态。'),
        undefined, undefined, { mode: 'physical', operation: 'stop' }, 'workflow');
    }
    if (run.saved) setWorkflowResults((current) => ({ ...current, [flow.id]: run }));
    saveRecord(runRecord(flow.id, flow.name || t(flow.template ?? '未命名工作流'), run));
    if (run.status === 'failed') {
      log(message('工作流'), 'error', message('工作流执行失败'));
      const failed = Object.values(run.nodeDetails ?? {}).map(({ failure }) => failure).filter((entry) => entry !== undefined);
      for (const cause of new Map(failed.map((entry) => [entry.key, entry])).values()) log(message('工作流'), 'error', cause);
    } else if (run.status === 'completed') log(message('工作流'), 'ok', message('工作流执行完成'));
    else if (run.status === 'stopped') log(message('工作流'), 'info', message('工作流已停止'));
  }, () => log(message('工作流'), 'info', message('工作流开始运行'), undefined, undefined,
    { mode: simulationEnabled ? 'simulation' : 'physical', operation: 'run' }, 'workflow'), isTauri() ? instrumentSessions : undefined, workflowTables, {
      getSetting: (device, channel) => channelSetting(readingsSettings.current,device.id,channel),
      getScope: device => readingsScopes.current[device.id] ?? scopeForDevice(device), changeSetting, changeScope,
    });
  useExitCancellation(() => { void workflowSession.stop(); });
  const physicalRunning = !!workflowSession.session?.run.physical && workflowSession.session.run.status === 'running';
  const [workflowWarning, setWorkflowWarning] = useState<MessageKey>();

  const pageBody = useRef<HTMLDivElement>(null);
  const statusBar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const footer = statusBar.current;
    const app = footer?.parentElement;
    if (!footer || !app) return;
    const syncHeight = () => app.style.setProperty('--status-height', footer.getBoundingClientRect().height + 'px');
    const observer = new ResizeObserver(syncHeight);
    observer.observe(footer);
    syncHeight();
    return () => {
      observer.disconnect();
      app.style.removeProperty('--status-height');
    };
  }, []);
  const logPage = useRef(page);
  useEffect(() => {
    if (logPage.current === page) return;
    logPage.current = page;
    log(message('系统'), 'info', message('切换页面'), undefined, undefined, { operation: 'navigate', page }, 'ui');
  }, [log, page]);
  const previousPage = useRef(page);
  useLayoutEffect(() => {
    if (previousPage.current === page) return;
    previousPage.current = page;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const motion = pageBody.current?.animate(
      [{ opacity: 0.55 }, { opacity: 1 }],
      { duration: 180, easing: 'ease-out' },
    );
    return () => motion?.cancel();
  }, [page]);
  const [selectedWidget, setSelectedWidget] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [workbenchFilter, setWorkbenchFilter] = useState('');
  const [renamingWorkbench, setRenamingWorkbench] = useState<{ id: string; name: string } | null>(null);
  const workbenchNameInput = useRef<HTMLInputElement>(null);
  const [storedScopes, setScopeSettings] = useStored<Record<string, ScopeSettings>>('scopeSettings', () => createDefaultScopes(devices));
  const [storedSettings, setDeviceSettings] = useStored<ChannelSettings>('channelSettings', () => createDefaultChannels(devices));
  const deviceSettings = useMemo(() => {
    const result = { ...storedSettings };
    for (const d of devices) {
      if (!result[d.id] || !['supply','dmm'].includes(d.kind)) continue;
      result[d.id] = Object.fromEntries(Object.entries(result[d.id]).map(([ch,s]) =>
        [ch, restoreVirtualSetting(d,{...s,channel:ch})]));
    }
    return result;
  }, [devices,storedSettings]);
  const [storedChannels, setSelectedChannels] = useStored<Record<string, string>>('selectedChannels', () => createDefaultSelection(devices));
  const scopeSettings = useMemo(() => {
    const next = { ...storedScopes };
    for (const device of devices) {
      if (device.kind === 'scope') next[device.id] = scopeForDevice(device, storedScopes[device.id]);
    }
    return next;
  }, [devices, storedScopes]);
  const selectedChannels = useMemo(() => {
    const next = { ...storedChannels };
    for (const device of devices) {
      if (next[device.id] && !deviceChannels(device).some(name => name === next[device.id])) next[device.id] = 'CH1';
    }
    return next;
  }, [devices, storedChannels]);
  const [editor, setEditor] = useState<Device | { initialKind?: Kind; preset?: import('./model').ConnectionConfig } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'workbench' | 'device'; id: string; name: string } | null>(null);
  const [catalogOpen, setCatalogOpen] = useState<{ kind?: Kind; profileId?: string } | null>(null);
  const [disabledTools, setDisabledTools] = useStored<InstrumentTool[]>('disabledInstrumentTools', () => []);
  const [removedTools, setRemovedTools] = useStored<InstrumentTool[]>('removedInstrumentTools', () => []);
  const [openTool, setOpenTool] = useState<InstrumentTool>();
  const [scanDeviceId, setScanDeviceId] = useStored('scanDeviceId', () => '');
  const [extensionToAdd, setExtensionToAdd] = useState<ExtensionItem>();
  const [extensionTarget, setExtensionTarget] = useState('');
  const [selectedWorkflowNode, setSelectedWorkflowNode] = useState<string>();
  const [aiFlowView, setAiFlowView] = useState<{ node?: string; results: boolean }>();
  const [aiCommandReveal, setAiCommandReveal] = useState<{ deviceId: string }>();
  const [openedRecordId, setOpenedRecordId] = useState<string>();
  const [revisionFor] = useState(createAppRevisions);
  useEffect(() => {
    if (page !== 'records') setOpenedRecordId(undefined);
  }, [page]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const previousSettingsOpen = useRef(settingsOpen);
  useEffect(() => {
    if (previousSettingsOpen.current === settingsOpen) return;
    previousSettingsOpen.current = settingsOpen;
    log(message('系统'), 'info', message(settingsOpen ? '打开设置' : '关闭设置'), undefined, undefined,
      { operation: settingsOpen ? 'open' : 'close', page: 'settings' }, 'ui');
  }, [log, settingsOpen]);
  const [driverStudio, setDriverStudio] = useState<{ deviceId: string }>();
  const [pluginReview, setPluginReview] = useState<PluginReview>();
  const [extensionNotice, setExtensionNotice] = useState<{ entry: UiMessage; error?: boolean }>();
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const unsavedExchanges = useRef<Exchange[]>([]);
  const [deviceErrors, setDeviceErrors] = useState<ReadonlySet<string>>(() => new Set());
  // The interval callback and SCPI readback need the newest settings before React commits.
  const readingsSettings = useRef(deviceSettings);
  const readingsScopes = useRef(scopeSettings);
  useLayoutEffect(()=>{readingsSettings.current=deviceSettings;},[deviceSettings]);
  // 改型号和导入档案都可能改变通道数，采样定时器和命令终端必须读到同一份有效配置。
  useLayoutEffect(() => { readingsScopes.current = scopeSettings; }, [scopeSettings]);
  const { pausedMeters, meterSampling, clockTime, samples, activeRecording, longCapture, toggleRecording, startRecording, stopRecording } =
    useAcquisition(simulationEnabled, deviceSettings, scopeSettings, readingsSettings, readingsScopes, log, saveRecord,
      instrumentSessions.captureReadings, instrumentSessions.onReading, devices, dataStorage.preferences.recordDirectory);
  const archiveSaved = recordArchive.saved && !dataStorage.recordError;
  const { rates: deviceDataRates, recordBytes: recordDeviceBytes } = useDeviceActivity(devices,
    simulationEnabled ? samples.at(-1)?.reading.time : Math.max(clockTime, samples.at(-1)?.reading.time ?? 0),
    simulationEnabled ? undefined : samples.at(-1)?.physical ?? {});
  const recordStarted = activeRecording?.started ?? null;
  const recordingDeviceIds = useMemo(() => new Set(analysisSources(activeRecording?.devices ?? noDevices).map(({ deviceId }) => deviceId)), [activeRecording]);
  const allRecords = archive;
  const savedTables = useMemo(() => allRecords.flatMap((record) => recordTable(record,simulationEnabled?'simulation':'physical') ?? []), [allRecords,simulationEnabled]);
  const workbenchUsage = useMemo(() => new Map(workbenches.map((item) => [item.id, workbenchDeviceUsage(item, devices, savedTables)])),
    [devices, workbenches, savedTables]);
  const meters = devices.filter(({ kind }) => kind === 'dmm');
  const scanDevice = meters.find(({ id }) => id === scanDeviceId) ?? meters[0];
  const tool = instrumentTools.find(({ id }) => id === openTool && !disabledTools.includes(id) && !removedTools.includes(id));
  const selectedDeviceIds = workbench?.deviceIds;
  const workbenchDevices = workbench ? workbenchUsage.get(workbench.id)!.selected : noDevices;
  const defaultWorkbenchName = ({ number }: Workbench) => t('工作台 {number}', { number });
  const labelForWorkbench = (item: Workbench) => item.name?.trim() || defaultWorkbenchName(item);
  const workbenchName = workbench ? labelForWorkbench(workbench) : '';
  const workbenchQuery = workbenchFilter.trim().toLowerCase();
  const matchesWorkbench = (item: Workbench) => [labelForWorkbench(item), defaultWorkbenchName(item)]
    .some((label) => label.toLowerCase().includes(workbenchQuery));
  const shownWorkbenches = workbenches.filter(matchesWorkbench);
  const panelExtensions = useMemo(() => extensionsFor(extensions, 'panel'), [extensions]);
  const panelTarget = extensionToAdd?.contribution.type === 'panel' ? extensionToAdd.contribution : undefined;
  const panelTargets = panelTarget ? devices.filter((device) => matchesExtensionPanel(panelTarget, device)) : [];
  const shownDevices = useMemo(() => {
    const query = filter.trim().toLowerCase();
    return devices.filter((device) => {
      const name = [device.model, brandSearch(device.vendor), kindLabel[device.kind], t(kindLabel[device.kind]), device.transport, device.address].join(' ');
      return name.toLowerCase().includes(query);
    });
  }, [devices, filter, t]);

  function importRecords(incoming: LabRecord[]) {
    setArchive((current) => mergeRecordArchives(current, incoming, dataStorage.preferences.recordLimit));
  }

  function saveRecord(record: LabRecord) {
    if (record.kind === 'commands') {
      const saved = new Set(record.entries.map(({ id }) => id));
      unsavedExchanges.current = unsavedExchanges.current.filter(({ id }) => !saved.has(id));
    }
    importRecords([record]);
    log(message('采集记录'), 'ok', message('已保存到记录'));
  }

  function deleteRecord(id: string) {
    setArchive((current) => current.filter((record) => record.id !== id));
    setOpenedRecordId((current) => current === id ? undefined : current);
    log(message('采集记录'), 'info', message('已删除采集记录'), undefined, undefined, { operation: 'delete', page: 'records' }, 'ui');
  }

  async function saveStorage(preferences: DataStoragePreferences) {
    if (longCapture.busy && preferences.recordDirectory !== dataStorage.preferences.recordDirectory) throw new Error(t('请先停止工作台记录再更改记录目录。'));
    await finishBeforeExit(dataStorage.save(preferences));
    log(message('系统'), 'ok', message('已更新存储设置'), undefined, undefined, { operation: 'change', page: 'settings' }, 'app');
  }

  async function prepareExit() {
    log(message('系统'), 'info', message('开始关闭应用'), undefined, undefined, { operation: 'close' }, 'app');
    await stopRecording(t);
    // 工作流可能还要通过当前连接关闭输出，先等待收尾，再断开会话。
    await workflowSession.stop();
    await instrumentSessions.close();
    log(message('系统'), 'ok', message('会话资源已释放'), undefined, undefined, { operation: 'stop' }, 'app');
    const groups = new Map<string, Exchange[]>();
    for (const entry of unsavedExchanges.current) {
      const group = groups.get(entry.device);
      if (group) group.push(entry);
      else groups.set(entry.device, [entry]);
    }
    for (const [target, entries] of groups) {
      const name = devices.find(({ id }) => id === target)?.model ?? target;
      saveRecord({ id: makeId(), kind: 'commands', source: 'device', target, entries,
        started: entries[0].time, name: name + ' · ' + t('命令应答记录') });
    }
  }

  function saveWorkbenchTable(table: RecordTable) {
    if (!workbench) return;
    const started = table.offsetsSeconds ? Date.now() : table.timestamps?.[0] ?? Date.now();
    saveRecord(tableRecord('workbench', { ...table, name: workbenchName + ' · ' + table.name }, started, workbench.id,simulationEnabled?'simulation':'physical'));
  }

  function deviceConfigs(items: Device[]) {
    return items.map((device) => ({ device, channels: deviceSettings[device.id], scope: scopeSettings[device.id], selectedChannel: selectedChannels[device.id] }));
  }

  function exportConfiguration(config: LabConfig) {
    const commandProfiles = new Map<string, CatalogProfile>();
    const devices = config.devices.map((item) => {
      const profile = commandProfileFor(item.device, profiles, models);
      if (!profile || (profile.source !== 'user' && profile.source !== 'extension')) return item;
      commandProfiles.set(profile.id, { ...profile, source: 'user', file: undefined });
      return { ...item, device: { ...item.device, commandSet: { mode: 'catalog' as const, profileId: profile.id } } };
    });
    downloadFile('labdeck-' + config.kind + '.json', encodeConfig({ ...config, devices, commandProfiles: [...commandProfiles.values()] }), 'application/json');
  }

  function scopedStyles(prefixes: string[]) {
    return Object.fromEntries(Object.entries(chartStyles.styles).filter(([key]) => prefixes.some((prefix) => key.startsWith(prefix))));
  }

  function exportWorkbench() {
    if (!workbench) return;
    // Include the profiles behind inactive bindings so they can be restored on another machine.
    const ids = new Set(workbenchDevices.map(({ id }) => id));
    for (const widget of widgets) {
      if (widget.source) ids.add(widget.source.deviceId);
      if (widget.secondarySource) ids.add(widget.secondarySource.deviceId);
      if (widget.commandDeviceId) ids.add(widget.commandDeviceId);
      for (const entry of widget.commandShortcuts ?? []) ids.add(entry.deviceId);
      for (const trace of widget.spectrum ?? []) if (trace.source) ids.add(trace.source.deviceId);
      for (const key of [widget.analysis?.temperatureSourceKey, ...(widget.analysis?.comparisonColumns ?? [])]) {
        const deviceId = liveColumnDeviceId(key);
        if (deviceId) ids.add(deviceId);
      }
      for (const input of [widget.math?.first, widget.math?.second, widget.math?.third, widget.math?.fourth, widget.math?.temperature]) {
        const deviceId = mathInputDeviceId(input);
        if (deviceId) ids.add(deviceId);
      }
    }
    exportConfiguration({ kind: 'workbench', workbench: { ...workbench, widgets }, devices: deviceConfigs(devices.filter(({ id }) => ids.has(id))),
      styles: scopedStyles(['widget:' + workbench.id + ':']) });
  }

  function exportWorkflow(flow: Workflow) {
    const ids = new Set<string>();
    for (const { data } of flow.nodes) {
      if ('device' in data) ids.add(data.device);
      if ('source' in data) ids.add(data.source);
      if ('generator' in data) ids.add(data.generator);
    }
    exportConfiguration({ kind: 'workflow', workflow: flow, devices: deviceConfigs(devices.filter(({ id }) => ids.has(id))) });
  }

  function importConfiguration(contents: string, kind: LabConfig['kind']) {
    const restored = restoreConfig(decodeConfig(contents, kind), deviceConfigs(devices), Math.max(0, ...workbenches.map(({ number }) => number)) + 1, profiles);
    for (const profile of restored.commandProfiles) saveCommandProfile(profile);
    if (restored.devices.length) {
      setDevices((current) => [...current, ...restored.devices.map(({ device }) => device)]);
      const settings = { ...readingsSettings.current };
      const scopes = { ...storedScopes };
      const selected = { ...selectedChannels };
      for (const { device, channels, scope, selectedChannel } of restored.devices) {
        if (channels) settings[device.id] = channels;
        if (scope) scopes[device.id] = scope;
        if (selectedChannel) selected[device.id] = selectedChannel;
      }
      readingsSettings.current = settings;
      readingsScopes.current = scopes;
      setDeviceSettings(settings);
      setScopeSettings(scopes);
      setSelectedChannels(selected);
    }
    for (const [key, style] of Object.entries(restored.styles ?? {})) chartStyles.update(key, style);
    if (restored.workbench) {
      const imported = restoreBuiltInWidgets([restored.workbench], [])[0];
      setWorkbenches((current) => [...current, imported]);
      if (!matchesWorkbench(imported)) setWorkbenchFilter('');
      openWorkbench(imported.id);
    } else if (restored.workflow) {
      saveWorkflow(restored.workflow);
    } else if (restored.devices[0]) openDevice(restored.devices[0].device.id);
    return restored.workflow?.id;
  }

  function changeScope(device: Device, value: ScopeSettings) {
    const updated = { ...readingsScopes.current, [device.id]: value };
    readingsScopes.current = updated;
    setScopeSettings(current => ({ ...current, [device.id]: value }));
    log(device.model, 'info', message('模拟采集设置已更新'), device.id);
  }

  function chooseChannel(device: Device, channel: string) {
    setSelectedChannels((current) => ({ ...current, [device.id]: channel }));
  }

  function changeSetting(device: Device, value: DeviceSetting) {
    const current = readingsSettings.current;
    const updated = {
      ...current, [device.id]: { ...current[device.id], [value.channel]: value },
    };
    readingsSettings.current = updated;
    setDeviceSettings(updated);
    log(device.model, 'info', message('模拟控制设置已更新'), device.id);
  }

  function openDevice(id: string) {
    setDeviceId(id);
    setPage('devices');
  }

  function openWorkbench(id = workbench?.id ?? '') {
    if (id !== workbench?.id) setSelectedWidget(null);
    setWorkbenchId(id);
    setPage('workspace');
  }

  function addWorkbench(name?: string, reveal = true) {
    const id = makeId();
    setWorkbenches((current) => [...current, {
      id, name, number: Math.max(0, ...current.map((item) => item.number)) + 1, deviceIds: [], widgets: [],
      analysisWidgetsMigrated: true, statisticsWidgetMigrated: true, commandWidgetMigrated: true, mathWidgetsMigrated: true,
    }]);
    if (reveal) {
      setWorkbenchFilter('');
      openWorkbench(id);
    }
    return id;
  }

  function renameWorkbench() {
    if (!renamingWorkbench) return;
    const item = workbenches.find(({ id }) => id === renamingWorkbench.id);
    const name = renamingWorkbench.name.trim();
    if (!item || !name) return;
    if (name !== labelForWorkbench(item)) {
      const updated = { ...item, name };
      setWorkbenchName(item.id, name);
      if (!matchesWorkbench(updated)) setWorkbenchFilter('');
    }
    setRenamingWorkbench(null);
  }

  function setWorkbenchName(id: string, name: string) {
    setWorkbenches((current) => current.map((item) => item.id === id ? { ...item, name } : item));
  }

  function chooseWorkbenchDevices(deviceIds?: string[], target = workbench?.id) {
    const selected = workbenchUsage.get(target ?? '')?.selected ?? noDevices;
    setWorkbenches((current) => current.map((item) => item.id === target
      ? setWorkbenchDeviceSelection(item, selected, deviceIds) : item));
  }

  function switchSource(from: string, to: string) {
    if (!workbench || simulationEnabled || activeRecording || !physicalDeviceStatus(to).connected) return;
    const next = switchWorkbenchSource(workbench, workbenchDevices, from, to);
    updateWidgets(() => next.widgets);
    setWorkbenches(current => current.map(item => item.id === workbench.id ? { ...item, deviceIds: next.deviceIds } : item));
  }

  function requestInstrumentDelete(device: Device) {
    if (physicalRunning) { setWorkflowWarning('请先停止实机工作流。'); return; }
    setDeleteTarget({ kind: 'device', id: device.id, name: device.model });
  }

  function confirmDelete() {
    if (!deleteTarget) return;
    const { kind, id } = deleteTarget;
    if (kind === 'workbench') {
      const remaining = workbenches.filter((item) => item.id !== id);
      setWorkbenches(remaining);
      setWidgetHistory(({ [id]: _deleted, ...remainingHistory }) => remainingHistory);
      if (workbench?.id === id) openWorkbench(remaining[0]?.id ?? '');
    } else {
      const remaining = devices.filter((device) => device.id !== id);
      setDevices((current) => current.filter((device) => device.id !== id));
      setWorkbenches((current) => current.map((item) => {
        if (item.deviceIds && !item.deviceIds.includes(id)) return item;
        const previousSelection = workbenchUsage.get(item.id)?.selected ?? noDevices;
        return setWorkbenchDeviceSelection(item, previousSelection, item.deviceIds?.filter((deviceId) => deviceId !== id));
      }));
      log(message('仪器管理'), 'info', message('仪器档案已删除'), id, undefined, { operation: 'delete', page: 'instruments' }, 'ui');
      if (deviceId === id) setDeviceId(remaining[0]?.id ?? null);
      setEditor((current) => current && 'id' in current && current.id === id ? null : current);

      const { [id]: _channels, ...channels } = readingsSettings.current;
      const { [id]: _scope, ...scopes } = storedScopes;
      readingsSettings.current = channels;
      readingsScopes.current = scopes;
      setDeviceSettings(channels);
      setScopeSettings(scopes);
      setSelectedChannels(({ [id]: _selected, ...selected }) => selected);
      setDeviceErrors((current) => new Set([...current].filter((deviceId) => deviceId !== id)));
      // Keep widget and workflow bindings so users can identify and reassign the missing instrument.
    }
    setDeleteTarget(null);
  }

  function replaceWidgets(id: string, widgets: WorkbenchWidget[]) {
    setWorkbenches((current) => current.map((item) => item.id === id ? { ...item, widgets } : item));
  }

  function updateWidgets(change: (widgets: WorkbenchWidget[]) => WorkbenchWidget[], target = workbench?.id) {
    const bench = workbenches.find(({ id }) => id === target);
    if (!bench) return;
    const before = workbenchLayout(bench);
    const next = change(before);
    if (next === before) return;
    replaceWidgets(bench.id, next);
    setWidgetHistory((current) => ({ ...current, [bench.id]: {
      past: [...(current[bench.id]?.past ?? []).slice(-49), before], future: [],
    } }));
  }

  function stepWidgetHistory(direction: 'undo' | 'redo') {
    if (!workbench) return;
    const history = widgetHistory[workbench.id];
    const next = direction === 'undo' ? history?.past.at(-1) : history?.future.at(-1);
    if (!next) return;
    replaceWidgets(workbench.id, next);
    if (!next.some(({ id }) => id === selectedWidget)) setSelectedWidget(null);
    setWidgetHistory((current) => ({ ...current, [workbench.id]: direction === 'undo'
      ? { past: history.past.slice(0, -1), future: [...history.future, widgets] }
      : { past: [...history.past, widgets], future: history.future.slice(0, -1) },
    }));
  }

  function copyWidget(sourceId: string) {
    if (!workbench) return;
    const source = widgets.find(({ id }) => id === sourceId);
    if (!source) return;
    const id = makeId();
    const prefix = `widget:${workbench.id}:`;
    updateWidgets((current) => [...current, duplicateWidget(source, id, current)]);
    const oldKey = prefix + sourceId;
    for (const [key, style] of Object.entries(chartStyles.styles)) {
      if (key === oldKey || key.startsWith(oldKey + ':')) chartStyles.update(prefix + id + key.slice(oldKey.length), style);
    }
    if (source.previousSpectrumId) {
      const legacyStyle = chartStyles.styles[prefix + source.previousSpectrumId + ':spectrum'];
      if (legacyStyle) chartStyles.update(prefix + id, legacyStyle);
    }
    setSelectedWidget(id);
  }

  function addWidget(type: WidgetType, target = workbench?.id, source?: WidgetSource, reveal = true) {
    const id = makeId();
    updateWidgets((current) => [...current, newWidget(id, type, current, source)], target);
    if (reveal) setSelectedWidget(id);
    return id;
  }

  function addExtensionWidget(extensionId: string, target = workbench?.id, reveal = true) {
    const entry = extensionsFor(extensions, 'widget').find(({ id }) => id === extensionId);
    if (!target || !entry) return;
    const { contribution, name } = entry;
    const id = makeId();
    updateWidgets((widgets) => [...widgets, {
      ...newWidget(id, contribution.base, widgets), title: name,
      math: contribution.operation ? { operation: contribution.operation, ...contribution.parameters } : undefined,
    }], target);
    if (reveal) { openWorkbench(target); setSelectedWidget(id); }
    return id;
  }

  function useExtension(entry: ExtensionItem) {
    if (!extensions.some(({ enabled, manifest }) => enabled && manifest.id === entry.packageId)) return;
    const { id, contribution } = entry;
    if (contribution.type === 'instrument') {
      setCatalogOpen({ profileId: 'extension:' + id });
      return;
    }
    if (contribution.type === 'panel') {
      const matches = devices.filter((device) => matchesExtensionPanel(contribution, device));
      if (matches.length === 0) {
        const { vendor, model } = contribution;
        setExtensionNotice({ error: true, entry: message('请先添加 {vendor} {model} 的设备档案。', { vendor, model }) });
        return;
      }
      if (matches.length === 1) {
        openDevice(matches[0].id);
        return;
      }
      setExtensionToAdd(entry);
      setExtensionTarget(matches[0].id);
      return;
    }
    setExtensionToAdd(entry);
    setExtensionTarget(contribution.type === 'widget' ? workbench?.id ?? ''
      : (workflows.find(({ id }) => id === selectedWorkflow)?.id ?? workflows[0]?.id ?? ''));
  }

  function addPluginContribution() {
    if (!extensionToAdd || !extensions.some(({ enabled, manifest }) => enabled && manifest.id === extensionToAdd.packageId)) return;
    const { contribution, id, name } = extensionToAdd;
    if (contribution.type === 'widget') addExtensionWidget(id, extensionTarget);
    if (contribution.type === 'panel' && panelTargets.some(({ id }) => id === extensionTarget)) openDevice(extensionTarget);
    if (contribution.type === 'workflow') {
      const flow = workflows.find(({ id }) => id === extensionTarget);
      const run = workflowSession.session;
      if (!flow || (run?.flowId === flow.id && run.run.status === 'running')) return;
      const added = appendWorkflowNode(flow, nodeFromExtension(contribution, workflowDevices), name);
      saveWorkflow(added.flow);
      setSelectedWorkflow(added.flow.id);
      setSelectedWorkflowNode(added.id);
      setPage('workflow');
    }
    setExtensionToAdd(undefined);
  }

  function previewExtension(data: unknown, rollback = false): boolean {
    if (pluginReview) return false;
    const legacy = legacyExtensionNotice(data);
    if (legacy) {
      setExtensionNotice({ entry: message(legacy) });
      return false;
    }
    const result = planPlugin(extensions, data, rollback);
    if ('error' in result) {
      setExtensionNotice({ error: true, entry: message(result.error, { path: result.path ?? 'JSON' }) });
      return false;
    }
    setExtensionNotice(undefined);
    setPluginReview(result);
    return true;
  }

  function confirmExtension() {
    const review = pluginReview;
    if (!review) return;
    setPluginReview(undefined);
    return commitExtension(review);
  }

  function commitExtension(review: PluginReview) {
    if (!applyPluginReview(extensions, review)) {
      setExtensionNotice({ error: true, entry: message('插件已发生变化，请重新预览。') });
      return;
    }
    setExtensions(current => applyPluginReview(current, review) ?? current);
    const manifest = review.manifest;
    setExtensionToAdd(current => current?.packageId === manifest.id ? undefined : current);
    setExtensionNotice({ entry: message(review.mode === 'rollback' ? '插件已回退至 {name}'
      : review.mode === 'update' ? '插件已升级至 {name}' : '扩展已安装：{name}', { name: manifest.name + ' v' + manifest.version }) });
    return extensionContributions(manifest)[0]?.contribution.type;
  }

  function setExtensionEnabled(id: string, enabled: boolean) {
    setExtensions((current) => current.map((entry) => entry.manifest.id === id ? { ...entry, enabled } : entry));
  }

  function removeExtension(id: string) {
    setExtensions((current) => current.filter((entry) => entry.manifest.id !== id));
    setExtensionToAdd((current) => current?.packageId === id ? undefined : current);
    setExtensionNotice({ entry: message('扩展已移除。') });
  }

  function setToolInstalled(id: InstrumentTool, installed: boolean) {
    setRemovedTools((current) => installed ? current.filter((item) => item !== id) : [...new Set([...current, id])]);
    if (!installed) setOpenTool((current) => current === id ? undefined : current);
    setExtensionNotice({ entry: message(installed ? '内置插件已恢复。' : '内置插件已删除，可在「内置工具」恢复。') });
  }

  function positionWidget(id: string, rect: GridRect) {
    updateWidgets((current) => placeWidget(current, id, rect));
  }

  function reorderWidget(id: string, beforeId: string | null) {
    updateWidgets((current) => moveStackedWidget(current, id, beforeId));
  }

  function removeWidget(id: string, target = workbench?.id) {
    if (target === workbench?.id && selectedWidget === id) setSelectedWidget(null);
    updateWidgets((current) => current.filter((item) => id !== item.id), target);
  }

  function bindWidget(source?: WidgetSource) {
    updateWidgets((current) => current.map((item) => item.id === selectedWidget
      ? { ...item, source, analysis: isAnalysisWidget(item.type) && item.analysis
        ? { ...item.analysis, source: 'live', column: 0 } : item.analysis } : item));
  }

  function configureAnalysisWidget(id: string, config: WidgetConfiguration) {
    updateWidgets((current) => current.map((item) => item.id === id ? { ...item, ...config } : item));
  }

  function chooseCommandDevice(id: string, commandDeviceId?: string) {
    updateWidgets((current) => current.map((item) => item.id === id ? { ...item, commandDeviceId } : item));
  }

  useEffect(() => {
    if (selectedWidget && page === 'workspace' && window.matchMedia('(max-width: 930px)').matches) {
      document.getElementById('widget-properties')?.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedWidget, page]);

  function saveWorkflow(flow: Workflow) {
    setWorkflows((current) => current.some((item) => item.id === flow.id)
      ? current.map((item) => item.id === flow.id ? flow : item)
      : [...current, flow]);
  }

  function saveDevice(device: Device, reveal = true) {
    const isNew = !devices.some((current) => current.id === device.id);
    if (physicalRunning && !isNew) { setWorkflowWarning('请先停止实机工作流。'); return; }
    setDevices((current) => isNew ? [...current, device] : current.map((item) => item.id === device.id ? device : item));
    log(device.model, 'ok', message(isNew ? '仪器档案已添加' : '仪器档案已更新'), device.id);
    if (reveal) {
      setEditor(null);
      openDevice(device.id);
    }
  }

  function applyDeviceDriver(device: Device, adapter: Device['adapter']) {
    const view = instrumentSessions.connectionFor(device);
    if (physicalRunning || devices.find(d => d.id === device.id) !== device ||
      (!simulationEnabled && view && (view.workflowBusy || !['offline','error'].includes(view.status)))) return false;
    saveDevice({ ...device, adapter }, false);
    log(device.model, 'info', message('驱动映射已更新'), device.id);
    return true;
  }

  function changePanel(id: string, patch: Partial<Pick<Device, 'panelAppearance' | 'panelLayout'>>) {
    setDevices((current) => current.map((device) => device.id === id ? { ...device, ...patch } : device));
  }

  function toggleSimulation() {
    if (physicalRunning) return;
    setBenchPanel(undefined);
    simulationSession.current += 1;
    stopRecording(t);
    if (simulationEnabled) {
      workflowSession.stop();
      setDeviceErrors(new Set());
    }
    setSimulationEnabled(!simulationEnabled);
    log(message('系统'), 'info', message(simulationEnabled ? '已切换到实机环境' : '模拟环境已启用'),
      undefined, undefined, { mode: simulationEnabled ? 'physical' : 'simulation', operation: 'change' }, 'app');
  }

  async function runCommand(device: Device, command: string, simulatedReply?: string) {
    if (!simulationEnabled) return { response: t('仪器未连接'), supported: false };
    const started = performance.now();
    const session = simulationSession.current;
    const configured = withProfileReplies(device, profiles, models);
    const get = (channel?:string) => channelSetting(readingsSettings.current,device.id,channel);
    const result = virtualExchange(configured,command,get,readingsScopes.current[device.id]??defaultScope);
    if (session !== simulationSession.current) return { response: t('仪器未连接'), supported: false };
    // 插件样例只能补足未实现的查询。写入必须由同一虚拟仪器执行并可供回读。
    const reply:CommandReply = !result.reply.supported && simulatedReply !== undefined && isReadCommand(command)
      ? {response:simulatedReply,supported:true,physical:false}
      : {...result.reply, physical:false};
    if (reply.supported && !reply.error) {
      for(const next of result.settings ?? (result.setting?[result.setting]:[])) changeSetting(device,next);
      if(result.scope)changeScope(device,result.scope);
    } else if (reply.response==='Unsupported virtual command') reply.response=t('模拟指令未实现或参数不适用');
    setDeviceErrors(current=>{
      if(!current.has(device.id))return current;
      const next=new Set(current);next.delete(device.id);return next;
    });
    recordExchange(device, command, reply, performance.now() - started);
    return reply;
  }

  async function runPhysicalCommand(device: Device, command: string, connectionId?: number, stillGranted?: () => boolean, timeoutMs?: number) {
    const started = performance.now();
    const operation = physicalCommandKind(command);
    if (!operation) return { response: t(physicalCommandIssue(command)), supported: false, error: true, physical: true };
    const query = operation === 'query';
    const reply = await instrumentSessions.transact(device, async send => {
      // 等待进行中的仪器采样后再检查授权，已撤销的请求不能继续发给实机。
      if (stillGranted && !stillGranted()) throw new Error('AI_ACCESS_REVOKED');
      return send(command.trim(), query,timeoutMs);
    }, undefined, connectionId)
      .then((response) => ({ response: query ? response : t('写入已发送，等待仪器回读确认。'), supported: true, physical: true as const }))
      .catch((error: unknown) => {
        const detail = error instanceof Error ? error.message : String(error);
        if (detail === 'INSTRUMENT_BUSY') {
          return { response: t('仪器正在处理另一条指令，请稍后重试。'), supported: false, error: true, physical: true as const };
        }
        return { response: detail.replace(/^SESSION_LOST:\s*/, ''), supported: false, error: true, physical: true as const };
      });
    recordExchange(device, command, reply, performance.now() - started);
    return reply;
  }

  function recordExchange(device: Device, command: string, reply: CommandReply, elapsedMs: number) {
    const replyBytes = reply.supported && !reply.error ? commandEncoder.encode(reply.response).byteLength : 0;
    recordDeviceBytes(device.id, commandEncoder.encode(command).byteLength + replyBytes);
    const entry = { id: makeId(), device: device.id, time: Date.now(), command, reply };
    if (isTauri()) unsavedExchanges.current.push(entry);
    setExchanges((current) => [...current.slice(-79), entry]);
    const mode = reply.physical ? 'physical' : 'simulation';
    const operation = reply.physical ? physicalCommandKind(command) : isReadCommand(command) ? 'query' : 'write';
    const context: EventContext = { mode, operation, elapsedMs };
    if (reply.error) {
      const reason = reply.physical ? instrumentErrorMessage(reply.response) : '模拟引擎错误';
      log(device.model, 'error', message(reason === '操作未完成' ? '通讯指令执行失败' : reason), device.id, device.transport, { ...context, reason: logReason(reason) }, 'instrument');
    } else {
      log(device.model, reply.supported ? 'command' : 'warning', message(reply.supported ? '本次通讯指令已完成'
        : '该指令暂无模拟应答，可在仪器档案中添加。'), device.id, device.transport, { ...context, reason: reply.supported ? undefined : 'unsupported' }, 'instrument');
    }
  }

  function instrumentControls(source: WidgetSource) {
    const device = workbenchDevices.find(({ id }) => id === source.deviceId);
    if (!device) return null;
    const connection = !simulationEnabled ? instrumentSessions.connectionFor(device) : undefined;

    const channel = source.channel === 'all' ? undefined : source.channel;
    return <>
      {connection && (device.kind === 'generator' || connection.mapping) &&
        <WorkbenchReadback key={[device.id, connection.connectionId, channel, source.field].join(':')}
          field={source.field} connection={connection} channel={channel}
          time={channel ? physicalGeneratorReading(samples.at(-1), device.id, channel)?.time : undefined} />}
      <details className="widget-source-controls" key={device.id + ':' + (channel ?? '')}>
        <summary>{t('仪器控制')} · {device.model}</summary>
        <div className="widget-source-device">
          <InterfaceTag transport={device.transport} /><span className="mono ellipsis" title={device.address}>{device.address}</span>
          <button type="button" className="text-button" onClick={() => setEditor(device)}>{t('编辑档案')}</button>
        </div>
        <button className="button" type="button" aria-haspopup="dialog" onClick={()=>{
          if(channel)chooseChannel(device,channel);
          setBenchPanel(device.id);
        }}>{t('在工作台打开仪器面板')}</button>
        <details className="widget-source-terminal">
          <summary>{t('命令终端')}</summary>
          <InstrumentTerminal device={device} exchanges={exchanges}
            targetMode={commandTargetMode(simulationEnabled, physicalDeviceStatus(device.id))}
            runCommand={commandFor(device.id)} />
        </details>
      </details>
    </>;
  }

  const liveSeconds = recordStarted === null ? 0 : Math.max(0, Math.floor((clockTime - recordStarted) / 1000));
  const elapsed = String(Math.floor(liveSeconds / 60)).padStart(2, '0') + ':' + String(liveSeconds % 60).padStart(2, '0');
  const splitPage = page === 'workspace' || page === 'devices';
  const statusTime = new Date(clockTime);
  // 同一帧共用会话快照，避免侧栏、全局计数、候选列表反复解析同一个档案。
  const sessionViews = new Map<string, ReturnType<typeof instrumentSessions.connectionFor>>();
  function sessionView(device: Device) {
    if (!sessionViews.has(device.id)) sessionViews.set(device.id, instrumentSessions.connectionFor(device));
    return sessionViews.get(device.id);
  }
  function deviceStatus(device: Device) {
    if (simulationEnabled) return deviceErrors.has(device.id)
      ? { state: 'error', label: t('通讯异常') }
      : { state: 'online', label: t('模拟已连接') };
    const usb = sessionView(device);
    const state = usb?.status === 'connected' ? 'online'
      : usb?.status === 'error' || usb?.status === 'reconnecting' ? 'error' : 'offline';
    return { state, label: t(usb?.label ?? '仪器未连接') };
  }
  // 同一轮渲染的控件复用连接视图，避免每张图表重复解析档案。下次渲染重新核对会话。
  const benchStatus = new Map<string, ReturnType<PhysicalDeviceStatus>>();
  function physicalDeviceStatus(deviceId: string) {
    const cached = benchStatus.get(deviceId);
    if (cached) return cached;
    const device = devices.find(({ id }) => id === deviceId);
    const connection = device && sessionView(device);
    const connected = connection?.status === 'connected';
    const status = {
      capabilities: device && workbenchCapabilities(device, connection), mappedChannels: connection?.physicalChannels,
      ivi: connection?.readIvi ? connection : undefined,
      scope: device?.kind === 'scope' ? connection : undefined, supply: connection?.showSupplyPanel,
      connected, canSendCommands: connected && !connection?.iviDriver, label: connection?.label ?? '仪器未连接' as const,
    };
    benchStatus.set(deviceId, status);
    return status;
  }
  const sendSimulatedCommand = simulationEnabled
    ? (device: Device, command: string, simulatedReply?: string) => finishBeforeExit(runCommand(device, command, simulatedReply)) : undefined;
  const sendCommand = sendSimulatedCommand ?? ((device: Device, command: string, _reply?:string, ms?:number, generation?:number) => finishBeforeExit(runPhysicalCommand(device, command, generation,undefined,ms)));
  function commandFor(deviceId: string) {
    return simulationEnabled || physicalDeviceStatus(deviceId).canSendCommands ? sendCommand : undefined;
  }
  const recentUnits = useRecentUnits(devices,simulationEnabled,sessionView);
  const panelDevice = openedDevice ?? benchDevice;
  const panelConnection = panelDevice ? instrumentSessions.connectionFor(panelDevice) : undefined;
  function publishFlow(flow: Workflow) {
    saveWorkflow(flow);
    setSelectedWorkflow(flow.id);
    setPage('workflow');
    setBenchPanel(undefined);
  }
  const panelHistory = usePanelHistory(devices, simulationEnabled, panelDevice && {
    d: panelDevice, sim: simulationEnabled, view: panelConnection,
    get: ch => channelSetting(readingsSettings.current, panelDevice.id, ch),
    scope: scopeSettings[panelDevice.id] ?? defaultScope,
    put: value => changeSetting(panelDevice, value), putScope: value => changeScope(panelDevice, value),
  }, workflowSession.session?.run.status === 'running', publishFlow, panelDevice && commandFor(panelDevice.id));
  const meterControl = usePhysicalMeterControls(panelDevice, panelHistory.panel,
    (device, operation, elapsedMs, issue) => {
      const reason = issue ? instrumentErrorMessage(issue) : undefined;
      log(device.model, issue ? 'error' : 'ok', message(reason ?? '本次通讯指令已完成'), device.id, device.transport,
        { mode: 'physical', operation, elapsedMs, reason: reason ? logReason(reason) : undefined }, 'instrument');
    });
  useEffect(() => {
    if (panelHistory.revision) meterControl?.refresh();
  }, [panelHistory.revision]);
  function renderInstrument(openedDevice: Device) {
    return (
      <PanelFlowContext.Provider value={publishFlow}>
        <ScopeRecordContext.Provider value={panelHistory.recordScope}>
              <DeviceView
                key={'view-' + openedDevice.id+':'+simulationEnabled+':'+panelHistory.revision} device={openedDevice} samples={samples}
                panelExtensions={panelExtensions.filter(({ contribution }) => matchesExtensionPanel(contribution, openedDevice))}
                virtualSampling={!pausedMeters.has(openedDevice.id)}
                setVirtualSampling={value=>meterSampling(openedDevice.id,value)}
                instrumentConnection={panelHistory.panel} meterControl={meterControl} simulation={simulationEnabled}
                signal={scopeSignal(deviceSettings, simulatedGeneratorId(devices),scopeSettings[openedDevice.id])}
                signalSources={devices.filter(d=>d.kind==='generator').flatMap(d=>deviceChannels(d).map(channel=>({
                  id:d.id,label:d.model,channel,setting:channelSetting(deviceSettings,d.id,channel)
                })))}
                scope={scopeSettings[openedDevice.id] ?? defaultScope}
                changeScope={panelHistory.scope}
                channel={selectedChannels[openedDevice.id] ?? 'CH1'} getSetting={(channel) => channelSetting(deviceSettings, openedDevice.id, channel)}
                chooseChannel={(channel) => chooseChannel(openedDevice, channel)}
                changeSetting={panelHistory.setting}
                log={(entry, level = 'info', context) => log(openedDevice.model, level, entry, openedDevice.id, openedDevice.transport, context, 'instrument')}
                exchanges={exchanges} runCommand={panelHistory.command}
                editDevice={() => setEditor(openedDevice)} saveRecord={saveRecord}
                revealCommand={aiWorkspace.follow && aiCommandReveal?.deviceId === openedDevice.id ? aiCommandReveal : undefined}
                onCommandRevealed={() => setAiCommandReveal(undefined)}
                changePanel={(patch) => changePanel(openedDevice.id, patch)}
                configActions={<>{panelHistory.button}<ConfigActions exportConfig={() => exportConfiguration({ kind: 'device', devices: deviceConfigs([openedDevice]),
                  styles: scopedStyles(['device:' + openedDevice.id + ':']) })} importConfig={(contents) => importConfiguration(contents, 'device')} /></>}
              />
        </ScopeRecordContext.Provider>
      </PanelFlowContext.Provider>
    );
  }
  const squareCorners = appearance.cornerShape !== 'rounded';
  const animatedHeader = appearance.headerWaveform !== 'static';
  const SettingsIcon = squareCorners ? SlidersHorizontal : Settings;

  const workspaceAdapter = createAiWorkspaceAdapter({
    workbenchStatus: simulationEnabled ? undefined : physicalDeviceStatus,
    deviceGeneration: (d: Device) => instrumentSessions.connectionFor(d)?.connectionId,
    page, settingsOpen, openedDevice, workbench, selectedWidget, selectedWorkflow, openedRecordId,
    simulationEnabled, devices, workbenches, workflows, allRecords, activeRecording, workflowSession,
    extensions, appearanceSettings, language, buttonSound, chartStyles, deviceSettings, scopeSettings,
    selectedChannels, profiles, models, samples, deviceErrors, workbenchUsage, workflowDevices, workflowResults, revisionFor,
  }, {
    t, setSettingsOpen, setOpenedRecordId, saveDevice, changeSetting, changeScope, changePanel,
    sendCommand: sendSimulatedCommand, addWorkbench, chooseWorkbenchDevices, setWorkbenchName, labelForWorkbench,
    addWidget, removeWidget, updateWidgets, startRecording, stopRecording, saveWorkflow,
    setAppearanceSettings, setButtonSound, setExtensionEnabled,
    reveal: {
      page: setPage,
      device(device, channel) {
        if (channel && (device.kind === 'supply' || device.kind === 'generator')) chooseChannel(device, channel);
        setFilter('');
        openDevice(device.id);
      },
      workbench(id, widgetId) {
        setWorkbenchFilter('');
        openWorkbench(id);
        if (widgetId) setSelectedWidget(widgetId);
      },
      workflow(id, node, results = false, reset = false) {
        if (page !== 'workflow' || selectedWorkflow !== id || node || results || reset) setAiFlowView({ node, results });
        setSelectedWorkflow(id);
        setPage('workflow');
      },
      terminal(deviceId) { setAiCommandReveal({ deviceId }); },
    },
  });
  const aiWorkspace = useAiWorkspace(simulationEnabled,workspaceAdapter);

  function directCommand(deviceId: string, command: string, stillGranted: () => boolean, generation?: number) {
    return desktopDeviceCommand({
      devices, simulation: simulationEnabled, connectionFor: instrumentSessions.connectionFor,
      send: (device, text, connectionId, access) => finishBeforeExit(runPhysicalCommand(device, text, connectionId, access)),
    }, deviceId, command, stillGranted, generation);
  }

  const desktop = useDesktopAi({
    profiles:devices,applyAdapter:applyDeviceDriver,records:allRecords,
    writeReport:(format,started,contents)=>finishBeforeExit(invoke<string>('export_workflow_file',{
      directory:dataStorage.preferences.recordDirectory || null,format,started,contents,
    })),
    workspace:{adapter:workspaceAdapter,follow:aiWorkspace.follow,simulation:simulationEnabled,directCommand,
      runId:workflowSession.session?.run.status==='running' && workflowSession.session.source==='ai' ? workflowSession.session.flowId : undefined,
      recordingId:activeRecording?.target},
    readTarget(scope,id) {
      const result=workspaceAdapter.read({scope,id,offset:0,limit:1});
      if (!result.ok || typeof result.data.revision!=='string') return;
      const name=scope==='workflow'?workflows.find(f=>f.id===id)?.name:result.data.name;
      return {name:String(name||id),revision:result.data.revision};
    },
    stopRecording:()=>stopRecording(t),
    async executeChange(p, stillGranted) {
      const failed = { ok:false, response:t('操作未执行，请检查连接及当前任务。') };
      if (!stillGranted() || physicalRunning || pluginReview || driverStudio) return failed;
      if (p.type === 'driver') {
        // 重新从原始档案取得目标，避免把用于工作流的合并模拟应答写回档案。
        const matches = devices.filter(d => d.id === p.deviceId);
        if (matches.length !== 1) return failed;
        const device = matches[0];
        const installed = driverHistory(device);
        const next = planDriverChange(device, p.manifest, installed);
        applyDriverChange(device, installed, next, applyDeviceDriver);
        return { ok:true, response:t('驱动已保存。重新连接后生效。') };
      }
      if (p.type === 'pluginManage' && (!extensions.includes(p.entry) || p.simulation !== simulationEnabled)) return failed;
      if (p.type === 'plugin' || p.request.action === 'rollback') {
        const rollback = p.type === 'pluginManage';
        const manifest = rollback ? p.entry.previous : p.manifest;
        if (!manifest) return failed;
        const plan = planPlugin(extensions, manifest, rollback);
        if ('error' in plan) return { ok:false, response:t(plan.error, {path:plan.path ?? 'JSON'}) };
        if (!commitExtension(plan)) return failed;
        if (aiWorkspace.follow) setPage('plugins');
        return { ok:true, response:manifest.id + ' · v' + manifest.version };
      }
      const {action,id,target}=p.request;
      switch(action) {
        case 'enable': case 'disable':
          setExtensionEnabled(id,action==='enable');
          return {ok:true,response:''};
        case 'remove':
          removeExtension(id);
          return {ok:true,response:''};
        case 'invoke': {
          const device=devices.find(d=>d.id===p.request.deviceId);
          if (!device || !p.command) return failed;
          if (simulationEnabled) {
            const reply=await sendSimulatedCommand!(device,p.command,p.reply);
            return {ok:reply.supported && !('error' in reply && reply.error), physical:false, response:reply.response.slice(0,16384)};
          }
          if (p.connectionId===undefined) return failed;
          const result=await directCommand(device.id,p.command,stillGranted,p.connectionId);
          if (!result.ok) return {ok:false, physical:true, response:result.message};
          const reply=result.data.reply;
          return {ok:true, physical:true, response:reply.response.slice(0,16384)};
        }
        case 'add': {
          const item=extensionContributions(p.manifest).find(c=>c.id===p.request.item);
          if (!item || !target) return failed;
          if (item.contribution.type==='widget') {
            const added=addExtensionWidget(item.id,target,aiWorkspace.follow);
            return {ok:!!added,response:added??''};
          }
          const flow=workflows.find(f=>f.id===target);
          if (!flow || item.contribution.type!=='workflow') return failed;
          const added=appendWorkflowNode(flow,nodeFromExtension(item.contribution,workflowDevices),item.name);
          saveWorkflow(added.flow);
          if (aiWorkspace.follow) {
            setSelectedWorkflow(target);
            setSelectedWorkflowNode(added.id);
            setPage('workflow');
          }
          return {ok:true,response:added.id};
        }
      }
      return failed;
    },
    devices: workflowDevices, extensions, language, simulation: simulationEnabled, sessions: instrumentSessions, local: workflowSession,
    save(flow) {
      saveWorkflow(flow);
      if (aiWorkspace.follow) { setSelectedWorkflow(flow.id); setPage('workflow'); }
    },
    audit(key, detail) { log('AI', 'info', detail ? t(key) + ' · ' + detail : message(key), undefined, undefined, undefined, 'app'); },
  });

  useEffect(() => {
    if (aiWorkspace.follow) return;
    setAiFlowView(undefined);
    setAiCommandReveal(undefined);
  }, [aiWorkspace.follow]);

  return (
    <DeviceActivityContext.Provider value={recordDeviceBytes}><div className={customWindowFrame ? 'app desktop-shell' : 'app'}>
      <header className="topbar" data-tauri-drag-region={customWindowFrame ? '' : undefined}>
        <ProductBrand subtitle={language === 'en' ? 'Instrumentation & Measurement' : productNameZh} />
        <TerminalWaveform animated={animatedHeader} />
        <nav className="navigation" aria-label={t('主导航')}>
          {navigation.map(({ id, label, icon, squareIcon }) => {
            const Icon = squareCorners ? squareIcon ?? icon : icon;
            return <button key={id} className="nav-button" aria-current={id === page ? 'page' : undefined} onClick={() => setPage(id)}>
              <Icon size={16} /><span>{t(label)}</span>
            </button>;
          })}
          <button className="nav-button settings-button" aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}>
            <SettingsIcon size={16} /><span>{t('设置')}</span>
          </button>
        </nav>
        {customWindowFrame && <WindowControls />}
      </header>

      <div ref={pageBody} className={splitPage ? 'app-body split-page split-page-' + page : 'app-body'}
        style={page === 'workspace' ? workbenchLayoutCss(appearance) : undefined}>
        {appearance.themeStyle && <StudioBackdrop animated={animatedHeader} />}
        {splitPage ? (
          <>
            {page === 'workspace' ? (
              <aside className="device-sidebar" aria-label={t('工作台列表')}>
                <div className="sidebar-heading">
                  <h2>{t('工作台')}</h2>
                  <div className="sidebar-heading-actions">
                    <button className="button icon-button" type="button" aria-label={t('重命名当前工作台')} title={t('重命名当前工作台')}
                      aria-haspopup="dialog" disabled={!workbench} onClick={() => workbench && setRenamingWorkbench({ id: workbench.id, name: workbenchName })}>
                      <Pencil size={14} />
                    </button>
                    <button className="button icon-button" type="button" aria-label={t('添加工作台')} title={t('添加工作台')} onClick={() => addWorkbench()}><Plus size={16} /></button>
                    <button className="button icon-button sidebar-delete" type="button" aria-label={t('删除当前工作台')} title={t('删除当前工作台')}
                      aria-haspopup="dialog" disabled={!workbench} onClick={() => workbench && setDeleteTarget({
                        kind: 'workbench', id: workbench.id, name: workbenchName,
                      })}><Trash2 size={14} /></button>
                  </div>
                </div>
                <label className="search">
                  <Search size={15} /><input aria-label={t('搜索工作台')} value={workbenchFilter} placeholder={t('搜索工作台…')} onChange={(event) => setWorkbenchFilter(event.target.value)} />
                  {workbenchFilter && <button type="button" className="icon-button" aria-label={t('清空搜索')} onClick={() => setWorkbenchFilter('')}><X size={13} /></button>}
                </label>
                <div className="sidebar-workbenches">
                  {shownWorkbenches.map((item) => {
                    const name = labelForWorkbench(item);
                    const { selected, used } = workbenchUsage.get(item.id)!;
                    const lightsId = selected.length ? `workbench-lights-${item.id}` : undefined;
                    return <button type="button" key={item.id} className="workbench-link" title={name} aria-label={name}
                      aria-describedby={lightsId} aria-current={item.id === workbench?.id ? 'page' : undefined} onClick={() => openWorkbench(item.id)}>
                      <LayoutDashboard size={16} /><span className="ellipsis">{name}</span>
                      {lightsId && <span id={lightsId} className="workbench-device-lights">
                        {selected.map((device) => {
                          const { id, model, address } = device;
                          const inUse = used.has(id) || (activeRecording?.target === item.id && recordingDeviceIds.has(id));
                          const connection = deviceStatus(device);
                          const state = simulationEnabled && !inUse ? 'idle' : connection.state;
                          const status = state === 'idle' ? t('已选入，未使用') : connection.label;
                          const label = [model, address, status].join(' · ');
                          return <span className="workbench-device-light" data-status={state} key={id} title={label}
                            style={state === 'online' ? { opacity: deviceLightOpacity(deviceDataRates.get(id)) } : undefined}>
                            <span className="sr-only">{label}</span>
                          </span>;
                        })}
                      </span>}
                    </button>;
                  })}
                  {shownWorkbenches.length === 0 && workbenchQuery && <p className="sidebar-empty" role="status">{t('没有匹配的工作台')}</p>}
                </div>
                {appearance.themeStyle && <StudioDock animated={animatedHeader} />}
              </aside>
            ) : (
              <aside className="device-sidebar" aria-label={t('设备列表')}>
                <div className="sidebar-heading">
                  <h2>{t('设备')} <span className="sidebar-count mono">{shownDevices.length}</span></h2>
                  <div className="sidebar-heading-actions">
                    <button className="button icon-button" type="button" aria-label={t('添加仪器')} title={t('添加仪器')} onClick={() => setEditor({})}><Plus size={16} /></button>
                    <button className="button icon-button sidebar-delete" type="button" aria-label={t('删除当前仪器')} title={t('删除当前仪器')}
                      aria-haspopup="dialog" disabled={!openedDevice} onClick={() => openedDevice && requestInstrumentDelete(openedDevice)}><Trash2 size={14} /></button>
                  </div>
                </div>
                <label className="search"><Search size={15} /><input aria-label={t('搜索仪器')} value={filter} placeholder={t('搜索仪器…')} onChange={(event) => setFilter(event.target.value)} />{filter && <button className="icon-button" aria-label={t('清空搜索')} onClick={() => setFilter('')}><X size={13} /></button>}</label>
                <div className="device-list">
                  {shownDevices.map((device) => {
                    const status = deviceStatus(device);
                    return (
                      <button type="button" key={device.id} className={'device-card' + (openedDevice?.id === device.id ? ' selected' : '')} aria-current={openedDevice?.id === device.id ? 'page' : undefined} onClick={() => openDevice(device.id)}>
                        <BrandLogo vendor={device.vendor} photo={device.photo} />
                        <span className="device-summary">
                          <span className="device-name"><strong title={device.model}>{device.model}</strong><span className="status-dot"
                            data-status={status.state} title={status.label} /></span>
                          <span className="device-details">
                            <span title={brandLabel(device.vendor) + ' · ' + t(kindLabel[device.kind])}>{brandLabel(device.vendor)} · {t(kindLabel[device.kind])}</span>
                            <span className="mono">{device.transport}</span>
                          </span>
                        </span>
                      </button>
                    );
                  })}
                  {shownDevices.length === 0 && <p className="sidebar-empty">{t('没有匹配的仪器')}</p>}
                </div>
                {appearance.themeStyle && <StudioDock animated={animatedHeader} />}
              </aside>
            )}
            {page === 'workspace' ? workbench ? (
              <Workspace
                workflowFeed={<>
                  {!simulationEnabled && <DriverReadbacks devices={workbenchDevices} connectionFor={instrumentSessions.connectionFor} />}
                  {workflowSession.session && (workflowSession.session.source !== 'ai' || aiWorkspace.follow || workflowSession.session.run.status !== 'running')
                  && !!workflowSession.session.run.physical !== simulationEnabled &&
                  <WorkflowFeed run={workflowSession.session.run} flow={workflows.find(f => f.id === workflowSession.session?.flowId)} />}
                </>}
                key={workbench.id} id={workbench.id} name={workbenchName} widgets={widgets} samples={samples}
                physicalDeviceStatus={simulationEnabled ? undefined : physicalDeviceStatus}
                devices={workbenchDevices} availableDevices={devices} selectedDeviceIds={selectedDeviceIds}
                chooseDevices={chooseWorkbenchDevices} switchSource={switchSource} selectedWidget={selectedWidget} selectWidget={setSelectedWidget}
                addWidget={addWidget} positionWidget={positionWidget} reorderWidget={reorderWidget}
                copyWidget={copyWidget} undoWidgets={widgetHistory[workbench.id]?.past.length ? () => stepWidgetHistory('undo') : undefined}
                redoWidgets={widgetHistory[workbench.id]?.future.length ? () => stepWidgetHistory('redo') : undefined}
                addExtensionWidget={addExtensionWidget} widgetExtensions={extensionsFor(extensions, 'widget')}
                removeWidget={removeWidget} configureAnalysisWidget={configureAnalysisWidget}
                bindWidget={bindWidget} instrumentControls={instrumentControls}
                recordingTime={recordStarted === null ? null : elapsed}
                toggleRecording={() => toggleRecording(workbenchName, workbench.id,
                  workspaceDevices(workbenchDevices, simulationEnabled ? undefined : physicalDeviceStatus), t)}
                configActions={<ConfigActions exportConfig={exportWorkbench} importConfig={(contents) => importConfiguration(contents, 'workbench')} />}
                records={savedTables} saveToRecords={saveWorkbenchTable} runCommand={sendCommand} exchanges={exchanges} chooseCommandDevice={chooseCommandDevice}
              />
            ) : (
              <main className="workspace">
                <div className="workspace-heading">
                  <h1>{t('尚未添加工作台')}</h1>
                  <div className="heading-actions">
                    {recordStarted !== null && <button className="button record-button recording" type="button" onClick={() => toggleRecording(workbenchName, '', devices, t)}>{t('停止记录')}</button>}
                    <button className="button primary" type="button" onClick={() => addWorkbench()}><Plus size={15} />{t('添加工作台')}</button>
                    <ConfigActions exportConfig={undefined} importConfig={(contents) => importConfiguration(contents, 'workbench')} />
                  </div>
                </div>
              </main>
            ) : openedDevice ? (
              renderInstrument(openedDevice)
            ) : (
              <main className="workspace">
                <div className="workspace-heading">
                  <h1>{t('尚未添加设备')}</h1>
                  <div className="heading-actions">
                    <button className="button primary" onClick={() => setEditor({})}><Plus size={15} />{t('添加仪器')}</button>
                    <ConfigActions exportConfig={undefined} importConfig={(contents) => importConfiguration(contents, 'device')} />
                  </div>
                </div>
              </main>
            )}
          </>
        ) : page === 'instruments' ? (
          <DeviceLibrary devices={devices} sessionView={sessionView} simulation={simulationEnabled} recent={recentUnits}
            usage={id=>workbenches.filter(w=>workbenchUsage.get(w.id)?.used.has(id)).map(labelForWorkbench)}
            preset={(connection,d)=>setEditor(d?{...d,connection,transport:connection.transport,address:discoveredAddress(connection)}:{preset:connection})} brandMarquee={brandMarquee} add={(initialKind) => setEditor({ initialKind })} openCatalog={(kind) => setCatalogOpen({ kind })}
            open={openDevice} edit={setEditor} remove={requestInstrumentDelete} />
        ) : page === 'records' ? (
          <RecordLibrary longCapture={longCapture} records={allRecords} clockTime={clockTime} recording={recordStarted !== null} archiveSaved={archiveSaved} addRecords={importRecords}
            removeRecord={deleteRecord} openedId={openedRecordId} setOpenedId={setOpenedRecordId} />
        ) : page === 'workflow' ? (
          <WorkflowPage workflowTables={workflowTables} devices={workflowDevices} workflows={workflows} save={saveWorkflow} results={workflowResults}
            initialNode={selectedWorkflowNode} onInitialNodeOpened={() => setSelectedWorkflowNode(undefined)}
            followAi={aiWorkspace.follow}
            aiView={aiWorkspace.follow ? aiFlowView : undefined} onAiViewOpened={() => setAiFlowView(undefined)}
            selectedFlow={selectedWorkflow} chooseFlow={setSelectedWorkflow} localSession={workflowSession}
            nodeExtensions={extensionsFor(extensions, 'workflow')} saveRecord={saveRecord} exportConfig={exportWorkflow}
            importConfig={(contents) => importConfiguration(contents, 'workflow')} />
        ) : (
          <ExtensionLibrary extensions={extensions} notice={extensionNotice} importExtension={previewExtension}
            review={pluginReview} dismissReview={() => setPluginReview(undefined)} confirmReview={confirmExtension}
            disabledTools={disabledTools} removedTools={removedTools} setToolInstalled={setToolInstalled}
            openTool={setOpenTool} useExtension={useExtension}
            rename={(id, name) => setExtensions((entries) => entries.map((entry) =>
              entry.manifest.id === id ? { ...entry, manifest: { ...entry.manifest, name } } : entry))}
            setToolEnabled={(id, enabled) => setDisabledTools((current) =>
              enabled ? current.filter((item) => item !== id) : [...new Set([...current, id])])}
            invalidJson={() => setExtensionNotice({ error: true, entry: message('无法读取此 JSON 文件。') })}
            setEnabled={setExtensionEnabled} remove={removeExtension} clearNotice={() => setExtensionNotice(undefined)} />
        )}
      </div>
      {driverStudio && <DriverStudio devices={devices} {...driverStudio} close={() => setDriverStudio(undefined)}
        onApply={applyDeviceDriver}
        verificationStamp={device => {
          const view = instrumentSessions.connectionFor(device);
          return JSON.stringify([device.id, device.address, device.adapter, view?.connectionId, view?.identity]);
        }}
        onVerify={simulationEnabled ? undefined : async (device, adapter, field, channel) => {
          const view = instrumentSessions.connectionFor(device);
          if (!view || view.status !== 'connected' || view.simulation || view.iviDriver || view.workflowBusy ||
            view.connectionId === undefined || view.mappingMismatch || view.generatorProfile?.mismatch || view.meterIdentityMismatch ||
            matchAdapter(adapter, device, view.identity ?? '') !== 'exact')
            throw new Error(t('当前操作需要已连接且身份匹配的实机。'));
          const command = driverQuery(adapter, field, channel);
          const reply = await instrumentSessions.transact(device, send => send(command, true), undefined, view.connectionId);
          log(device.model, 'info', t('实机只读应答') + ' · ' + command, device.id, device.transport, undefined, 'instrument');
          return reply;
        }} />}
      <footer ref={statusBar} className={'statusbar' + (page === 'workspace' ? ' workbench-statusbar' : '')}
        style={page === 'workspace' ? workbenchLayoutCss(appearance, true) : undefined}>
        <AiStatus workspace={aiWorkspace} desktop={desktop} />
        <span className="status-divider" />
        <label className="simulation-status" htmlFor="simulation-switch">
          <FlaskConical size={13} aria-hidden="true" /><span>{t('模拟环境')}</span>
          <button id="simulation-switch" className="switch" type="button" role="switch" aria-checked={simulationEnabled} disabled={physicalRunning} onClick={toggleSimulation} />
        </label>
        {panelHistory.status}
        {physicalRunning && <button type="button" className="text-button" disabled={workflowSession.stopping}
          onClick={() => void workflowSession.stop()}>{t(workflowSession.stopping ? '正在停止并核对输出' : '停止工作流')}</button>}
        <div className="statusbar-right">
          <time className="status-date mono" dateTime={statusTime.toISOString()}>{statusTime.toLocaleDateString(language)}</time>
          <time className="status-clock mono" dateTime={statusTime.toISOString()}>{timeLabel(statusTime.getTime())}</time>
          <StatusLog key={openedDevice?.id ?? page} events={events} persistent={eventLogPersistent && !dataStorage.logError} limit={dataStorage.preferences.logLimit}
            initialDeviceId={openedDevice?.id} simulation={simulationEnabled} clear={clearEventLog} />
        </div>
      </footer>

      {panelHistory.dialog}
      {benchDevice && <Dialog title={t('仪器控制')} className="unified-instrument-dialog" close={()=>setBenchPanel(undefined)}>
        {renderInstrument(benchDevice)}
      </Dialog>}
      {page === 'plugins' && tool && <Dialog title={t(tool.name)} className="instrument-tool-dialog" close={() => setOpenTool(undefined)}>
        {tool.id === 'scanner' ? <MeterScanner key={String(simulationEnabled)} meters={meters} initialId={scanDevice?.id}
          choose={setScanDeviceId} simulation={simulationEnabled} samples={samples} status={simulationEnabled?undefined:physicalDeviceStatus}
          saveToRecords={(table,id)=>saveRecord(tableRecord('device',table,table.timestamps?.[0],id,simulationEnabled?'simulation':'physical'))} /> : <DriftPanel />}
      </Dialog>}
      {page === 'plugins' && extensionToAdd && <Dialog title={extensionToAdd.name} close={() => setExtensionToAdd(undefined)}>
        <form className="extension-config-fields" onSubmit={(event) => { event.preventDefault(); addPluginContribution(); }}>
          <div className="tool-fields"><label>{t(panelTarget ? '选择仪器' : extensionToAdd.contribution.type === 'widget' ? '选择工作台' : '选择工作流')}
            <select value={extensionTarget} onChange={(event) => setExtensionTarget(event.target.value)}>
              {panelTarget ? panelTargets.map(({ id, model, address }) => <option key={id} value={id}>{model} · {address}</option>)
                : extensionToAdd.contribution.type === 'widget'
                ? workbenches.map((item) => <option key={item.id} value={item.id}>{labelForWorkbench(item)}</option>)
                : workflows.map(({ id, name, template }) => <option key={id} value={id}
                  disabled={workflowSession.session?.flowId === id && workflowSession.session.run.status === 'running'}>
                  {name || t(template ?? '未命名工作流')}
                </option>)}
            </select></label></div>
          <div className="modal-actions">
            <button className="button" type="button" onClick={() => setExtensionToAdd(undefined)}>{t('取消')}</button>
            <button className="button primary" type="submit" disabled={!extensionTarget || (panelTarget && !panelTargets.some(({ id }) => id === extensionTarget))
              || (extensionToAdd.contribution.type === 'workflow'
              && workflowSession.session?.flowId === extensionTarget && workflowSession.session.run.status === 'running')}>
              {panelTarget ? t('打开面板') : <><Plus size={14} />{t(extensionToAdd.contribution.type === 'widget' ? '添加到工作台' : '添加到工作流')}</>}
            </button>
          </div>
        </form>
      </Dialog>}
      {catalogOpen && <Dialog title={t('仪器命令库')} close={() => setCatalogOpen(null)} className="catalog-dialog">
        <CatalogView initialKind={catalogOpen.kind} profiles={catalogOpen.profileId ? profiles.filter(({ id }) => id === catalogOpen.profileId) : undefined}
          useProfile={(profile, alias) => {
          setCatalogOpen(null);
          setEditor({ ...profileTemplate(profile, alias), id: makeId() });
        }} />
      </Dialog>}
      {editor !== null && <DeviceEditor sessionView={sessionView} device={'id' in editor ? editor : undefined} savedDevices={devices}
        preset={'id' in editor ? undefined : editor.preset} initialKind={'id' in editor ? undefined : editor.initialKind}
        remove={'id' in editor ? () => requestInstrumentDelete(editor) : undefined}
        isNew={!('id' in editor) || !devices.some(({ id }) => id === editor.id)} close={() => setEditor(null)} save={saveDevice} />}
      {renamingWorkbench && <Dialog title={t('重命名工作台')} className="editor" initialFocus={workbenchNameInput} close={() => setRenamingWorkbench(null)}>
        <form data-exit-draft={renamingWorkbench.name !== workbenchName ? 'dirty' : undefined}
          onSubmit={(event) => { event.preventDefault(); renameWorkbench(); }}>
          <div className="form-grid">
            <label className="span-two">{t('工作台名称')}
              <input type="text" required ref={workbenchNameInput} value={renamingWorkbench.name} onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => setRenamingWorkbench({ ...renamingWorkbench, name: event.target.value })} />
            </label>
          </div>
          <div className="modal-actions">
            <button type="button" className="button" onClick={() => setRenamingWorkbench(null)}>{t('取消')}</button>
            <button type="submit" className="button primary" disabled={!renamingWorkbench.name.trim()}>{t('保存名称')}</button>
          </div>
        </form>
      </Dialog>}
      {deleteTarget && <Dialog title={t(deleteTarget.kind === 'workbench' ? '删除工作台「{name}」？' : '删除仪器「{name}」？', { name: deleteTarget.name })}
        className="sidebar-delete-dialog" close={() => setDeleteTarget(null)}>
        <p>{t(deleteTarget.kind === 'workbench' ? '该工作台的控件和布局将被删除。' : '引用该仪器的控件和工作流节点需要重新绑定。已保存的测量记录会保留。')}</p>
        <div className="modal-actions">
          <button type="button" className="button" autoFocus onClick={() => setDeleteTarget(null)}>{t('取消')}</button>
          <button type="button" className="button danger-button" onClick={confirmDelete}>{t('确认删除')}</button>
        </div>
      </Dialog>}
      {workflowWarning && <Dialog title={t('实机工作流')} close={() => setWorkflowWarning(undefined)}>
        <p role="alert" className="form-error">{t(workflowWarning)}</p>
      </Dialog>}
      {settingsOpen && <SettingsDialog devices={devices} manageDriver={deviceId => setDriverStudio({ deviceId })} settings={appearanceSettings} update={setAppearanceSettings} dataStorage={{ ...dataStorage, save: saveStorage }}
        buttonSound={buttonSound} changeButtonSound={setButtonSound}
        brandMarquee={brandMarquee}
        initialSection={page === 'workflow' ? 'workflow' : 'appearance'} close={() => setSettingsOpen(false)} />}
      <DesktopExit prepare={prepareExit} flushData={async () => { journal.flush(); return dataStorage.flush(); }} />
    </div></DeviceActivityContext.Provider>
  );
}
