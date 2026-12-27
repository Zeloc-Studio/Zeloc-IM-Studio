import { brandLabel } from './brandNames';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useExitCapture } from './DesktopLifecycle';
import type { FormEvent, ReactNode } from 'react';
import { ExternalLink, Palette, Power, RotateCcw } from 'lucide-react';
import { InstrumentAppearanceScope, instrumentCss, useAppearance } from './appearance';
import type { InstrumentAppearance } from './appearance';
import { InstrumentAppearanceFields } from './InstrumentAppearanceFields';
import { DevicePanelLayoutFields, DevicePanelPresets } from './DevicePanelLayoutFields';
import { DevicePanelSections } from './DevicePanelSections';
import type { DevicePanelResize, PanelContent } from './DevicePanelSections';
import { DeviceExtensionPanels } from './DeviceExtensionPanels';
import type { DeviceCommand } from './DeviceExtensionPanels';
import type { ExtensionFor } from './extensions';
import { changePanelSize, resolvePanelLayout } from './devicePanelLayout';
import type { DevicePanelLayout } from './devicePanelLayout';
import { Dialog } from './Dialog';
import { ConnectionDiagnostics } from './ConnectionDiagnostics';
import { BrandLogo } from './BrandLogo';
import { samplePeriod } from './useAcquisition';
import { useVirtualPanel,virtualSupplyReading } from './virtualSession';
import { switchMeterMode,virtualMeterModes } from './virtualInstrument';
import { MeterImpedance, MeterStatistics } from './MeterStatistics';
import { useLanguage } from './i18n';
import type { UiMessage } from './i18n';
import { useSupplyControls } from './SupplyControls';
import { meterSettingPrefix } from './adapterSession';
import { useAdapterControls } from './AdapterControls';
import { deviceChannels } from './deviceChannels';
import { commandTargetMode, DeviceControls, InstrumentTerminal, InterfaceTag, measurements } from './InstrumentPanel';
import type { DeviceSetting, Exchange, ScopeSettings } from './InstrumentPanel';
import { continuitySettings } from './instrumentSettings';
import { useCatalog } from './CatalogContext';
import { devicePluginProfile } from './catalog';
import { kindLabel, makeId } from './model';
import type { Device, EventContext, EventLevel } from './model';
import { supplyTrend, supplySample } from './supplyTrend';
import { Readout } from './Readout';
import { ScopeChart } from './ScopeChart';
import { GeneratorPanel } from './PhysicalSignalPanels';
import { virtualGeneratorConnection } from './virtualSignalSession';
import { AnalysisPanel } from './AnalysisPanel';
import { MeterTools, SupplyTools } from './PanelTools';
import type { SampleTable } from './analysis';
import { meterValue, simulatedMeterRange, supplyValues } from './simulatedControls';
import { formatPhysicalMeterDisplay, meterDisplayRange, physicalMeasurementMode, scalarSeries } from './widgetData';
import type { PhysicalSupplyReading, SimulatedWidgetSample, WidgetSample } from './widgetData';
import { tableRecord } from './records';
import type { LabRecord, RecordTable } from './records';
import type { InstrumentConnectionView } from './useInstrumentSessions';
import { meterSettingsFor } from './physicalMeterControls';
import type { MeterControlChange, MeterControlState, PhysicalMeterControls } from './physicalMeterControls';
import { IviPanel } from './IviPanel';
import { instrumentIdentityDetails, instrumentWebUrl } from './instrumentIdentity';

export type MeterControlView = {
  profile: PhysicalMeterControls;
  state?: MeterControlState;
  pending: boolean;
  error?: string;
  change: (change: MeterControlChange) => void;
  refresh: () => void;
};

interface Props {
  device: Device;
  simulation: boolean;
  virtualSampling?: boolean;
  setVirtualSampling?: (value:boolean|'single')=>void;
  samples: WidgetSample[];
  instrumentConnection?: InstrumentConnectionView;
  meterControl?: MeterControlView;
  scope: ScopeSettings;
  signal?: DeviceSetting;
  signalSources?: { id: string; label: string; channel: string; setting: DeviceSetting }[];
  changeScope: (value: ScopeSettings) => void;
  channel: string;
  getSetting: (channel: string) => DeviceSetting;
  chooseChannel: (channel: string) => void;
  changeSetting: (value: DeviceSetting) => void;
  log: (entry: UiMessage, level?: EventLevel, context?: EventContext) => void;
  exchanges: Exchange[];
  runCommand?: DeviceCommand;
  panelExtensions?: ExtensionFor<'panel'>[];
  editDevice: () => void;
  changePanel: (patch: Partial<Pick<Device, 'panelAppearance' | 'panelLayout'>>) => void;
  revealCommand?: { deviceId: string };
  onCommandRevealed?: () => void;
  saveRecord: (record: LabRecord) => void;
  configActions: ReactNode;
}

function CommunicationTiming({ timing }: { timing: NonNullable<InstrumentConnectionView['timing']> }) {
  const { t } = useLanguage();
  const { count, last, average, max, failed } = useSyncExternalStore(timing.subscribe, timing.current, timing.current);
  const format = (ms: number) => ms.toFixed(ms < 10 ? 1 : 0) + ' ms';
  if (!count) return null;
  const summary = [
    t('通讯请求数') + ' ' + count, t('平均值') + ' ' + format(average), t('最大值') + ' ' + format(max), t('失败') + ' ' + failed,
    t('含仪器处理、等待与数据传输时间，仅统计本次连接。'),
  ].join('\n');
  return <div title={summary}><dt>{t('通讯耗时')}</dt><dd className="mono" aria-description={summary}>{format(last)}</dd></div>;
}

export function DeviceView({ device, simulation, virtualSampling=true, setVirtualSampling, samples, scope, signal, signalSources, changeScope, channel, getSetting, chooseChannel, changeSetting,
  log, exchanges, runCommand, panelExtensions, editDevice, changePanel, saveRecord, configActions,
  revealCommand, onCommandRevealed, instrumentConnection, meterControl }: Props) {
  const { t } = useLanguage();
  const { profiles } = useCatalog();
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [resizing, setResizing] = useState(false);
  const [failedWebUrl, setFailedWebUrl] = useState<string>();
  const [panelTab, setPanelTab] = useState<'appearance' | 'layout'>('appearance');
  const terminal = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!revealCommand) return;
    if (terminal.current) {
      terminal.current.open = true;
      terminal.current.scrollIntoView({ block: 'nearest' });
    }
    onCommandRevealed?.();
  }, [revealCommand, onCommandRevealed]);
  // 面板由档案类型决定。地址未配置时也保留实机面板，避免误用模拟读数或输出开关。
  const physical: InstrumentConnectionView | undefined = simulation ? undefined : instrumentConnection ?? {
    status: 'offline', label: '仪器未连接', resource: '', transport: 'visa', simulation: false,
    showMeterPanel: false, showSupplyPanel: false, iviDriver: false, autoConnect: false,
    connect: editDevice, disconnect: () => {}, setAutoConnect: () => {},
  };
  const targetMode = commandTargetMode(simulation, { connected: physical?.status === 'connected', canSendCommands: Boolean(runCommand) });
  const identity = simulation ? device.identity : physical?.status === 'connected' &&
    (physical.iviDriver || device.identityQuery === undefined || device.identityQuery?.trim().toUpperCase() === '*IDN?')
    ? physical.identity : undefined;
  const { serial, firmware } = instrumentIdentityDetails(identity, device);
  const firmwareLabel = firmware ?? (!simulation && identity !== undefined ? t('读取失败') : '—');
  const webUrl = simulation ? undefined : instrumentWebUrl(device);
  const simulatedSamples = useMemo(() => samples.filter((sample): sample is SimulatedWidgetSample => !sample.physical), [samples]);
  const physicalSamples = useMemo(() => samples.filter((sample) => !!sample.physical), [samples]);
  const kind = device.kind;
  const showMeter = kind === 'dmm';
  const showSupply = kind === 'supply';
  const simulated = useVirtualPanel(simulation && (showMeter || showSupply),device,getSetting,changeSetting);
  const virtualMapping = simulated.driver?.mapping;
  const mapping = physical?.mapping ?? (virtualMapping && showMeter && setVirtualSampling &&
    virtualMapping.adapter.fields.some(f=>f.key==='reading') ? {
      ...virtualMapping, sampling:virtualSampling, sampleContinuously:setVirtualSampling,
      async read(ch:number,sample=false) {
        const result=await virtualMapping.read(ch,sample);
        if (sample && !result.errors.reading) setVirtualSampling('single');
        return result;
      }
    } : virtualMapping);
  const supplyReading = simulation && showSupply
    ? virtualSupplyReading(device,getSetting,simulatedSamples.at(-1)?.reading.current??0)
    : showSupply && physical?.status === 'connected' ? physical.supplyReading : undefined;
  const outputs = deviceChannels(physical?.status === 'connected' && physical.physicalChannels
    ? { ...device, channelCount: physical.physicalChannels } : device);
  const selectedOutput = outputs.find(name => name === channel) ?? outputs[0];
  const setting = getSetting(selectedOutput);
  const controls = useAdapterControls(!physical?.workflowBusy && (showMeter || showSupply) ? mapping : undefined,
    showSupply ? outputs.indexOf(selectedOutput) + 1 : 1, physical?.connectionId);
  const supply = useSupplyControls(physical?.supplyControl ?? simulated.driver?.supply, supplyReading, selectedOutput, physical?.connectionId,simulation);
  const canDisconnect = instrumentConnection?.status === 'connected' || instrumentConnection?.status === 'connecting' ||
    instrumentConnection?.status === 'reconnecting';
  const save = (table: RecordTable) => {
    const started = table.capturedAt ?? (table.offsetsSeconds ? Date.now() : table.timestamps?.[0] ?? Date.now());
    saveRecord(tableRecord('device', { ...table, name: device.model + ' · ' + table.name }, started, device.id,simulation?'simulation':'physical'));
  };

  const layout = resolvePanelLayout(kind, device.panelLayout);
  const shared: PanelContent = {
    terminal: <details ref={terminal} className="panel instrument-terminal" open={kind === 'generic' || undefined}>
      <summary>{t('命令终端')}</summary>
      <InstrumentTerminal device={device} exchanges={exchanges} runCommand={runCommand} manageScripts connectionId={physical?.connectionId}
        targetMode={targetMode}
        saveHistory={(entries) => saveRecord({
          id: makeId(), kind: 'commands', source: 'device', name: device.model + ' · ' + t('命令应答记录'),
          started: entries[0].time, target: device.id, entries,
        })} />
    </details>,
    channels: showSupply ? (
      <div className="instrument-channel-grid" role="group" aria-label={t('输出通道')}>
        {outputs.map((name) => (
          <OutputChannel key={name} kind="supply" setting={getSetting(name)} selected={name === selectedOutput}
            toggle={mapping && controls.canSwitch && !controls.busy
              ? () => controls.toggleOutput(outputs.indexOf(name) + 1, supplyReading?.channels[name]?.output) : supply.toggle(name)}
            physical={physical || mapping || simulated.driver?.supply ? supplyReading?.channels[name] ?? {} : undefined}
            choose={() => chooseChannel(name)} change={changeSetting} />
        ))}
      </div>
    ) : undefined,
  };
  const resize: DevicePanelResize | undefined = resizing
    ? (section, size) => changePanel({ panelLayout: changePanelSize(layout, section, size) }) : undefined;
  const sections = { layout, shared, resize, mapped: controls.controls, modeButtons: controls.modeButtons };
  const signalKey = JSON.stringify([device.id, device.vendor, device.model, device.channelCount, physical?.resource, physical?.connectionId]);
  const virtual = simulation && (kind === 'generator' || kind === 'scope')
    ? { device, scope, changeScope, get: getSetting, change: changeSetting } : undefined;
  const unmapped = !physical?.iviDriver && physical?.status === 'connected' && (showMeter && !physical.showMeterPanel && !meterControl
    || showSupply && !physical.showSupplyPanel);
  const panel = (
    <main className={'workspace instrument-view instrument-' + kind} data-compact={layout.compact}>
      <div className="instrument-heading">
        <BrandLogo vendor={device.vendor} photo={device.photo} />
        <div className="instrument-identity">
          <h1>{device.model}</h1>
          <p className="instrument-subtitle">
            <span>{brandLabel(device.vendor)} · {devicePluginProfile(device, profiles)?.categoryName ?? t(kindLabel[kind])}</span>
            {physical && <span className="instrument-link-state" role="status" title={physical.identity}>
              <span className="status-dot" data-status={physical.status === 'connected' ? 'online'
                : ['error', 'reconnecting', 'inUse'].includes(physical.status) ? 'error' : 'offline'} />
              {t(physical.status === 'connected' ? '已连接' : physical.label)}
            </span>}
          </p>
          <dl className="instrument-identifiers" aria-label={t('仪器身份')}>
            <div><dt>{t('序列号')}</dt><dd className="mono">{serial ?? '—'}</dd></div>
            <div><dt>{t('固件版本')}</dt><dd className="mono">{firmwareLabel}</dd></div>
            {physical?.timing && <CommunicationTiming timing={physical.timing} />}
            {simulation && (serial || firmware) && <div><dt>{t('数据来源')}</dt><dd>{t('模拟环境')}</dd></div>}
          </dl>
        </div>
        <div className="instrument-heading-actions">
          <div className="instrument-link-row">
            <span className="instrument-resource">
              <InterfaceTag transport={device.transport} />
              <span className="mono ellipsis" title={device.address}>{device.address}</span>
            </span>
            {instrumentConnection && <div className="instrument-link-controls">
              {!!physical?.resource && <label className="usb-auto-connect">
                <input id="usb-auto-connect" type="checkbox" checked={physical.autoConnect} disabled={physical.workflowBusy}
                  onChange={(event) => physical.setAutoConnect(event.currentTarget.checked)} />
                {t('自动连接')}
              </label>}
              <button className="button" type="button"
                disabled={instrumentConnection.workflowBusy || instrumentConnection.simulation || instrumentConnection.status === 'disconnecting' || instrumentConnection.status === 'inUse'}
                onClick={canDisconnect ? instrumentConnection.disconnect : instrumentConnection.connect}>
                <Power size={14} />{t(canDisconnect ? '断开' : '连接仪器')}
              </button>
            </div>}
          </div>
          <div className="instrument-tools">
            {simulation ? <button className="button" type="button" disabled title={t('退出模拟后可测试真实连接。')}>{t('连接诊断')}</button> : <ConnectionDiagnostics device={device} editDevice={editDevice} log={log} connection={physical} />}
            {webUrl && <a className="button" href={webUrl} target="_blank" rel="noopener noreferrer" title={webUrl} onClick={(event) => {
              if (!isTauri()) return;
              event.preventDefault();
              setFailedWebUrl(undefined);
              void invoke('open_instrument_web_ui', { address: webUrl }).catch(() => setFailedWebUrl(webUrl));
            }}><ExternalLink size={14} />{t('打开仪器 Web 界面')}</a>}
            {kind !== 'generic' && (resizing
              ? <button className="button primary" type="button" onClick={() => setResizing(false)}>{t('完成布局')}</button>
              : <button className="button" type="button" aria-haspopup="dialog" onClick={() => setAppearanceOpen(true)}>
                <Palette size={14} />{t('自定义面板')}
              </button>)}
            <button className="button" type="button" disabled={physical?.workflowBusy} onClick={editDevice}>{t('编辑档案')}</button>
            {configActions}
          </div>
        </div>
      </div>
      {webUrl && failedWebUrl === webUrl && <p role="alert" className="form-error">
        {t('无法打开浏览器，请复制此地址到浏览器。')} <span className="mono">{webUrl}</span>
      </p>}

      {resizing && <p className="muted device-panel-resize-hint">{t('拖动区块右下角调整大小，聚焦手柄后也可用方向键。松开后保存。')}</p>}
      {instrumentConnection?.simulation && <p className="muted instrument-default-hint">{t('关闭模拟环境后可连接实机。')}</p>}
      {physical?.mappingMismatch && <p className="form-error" role="alert">
        {t('已连接，但仪器身份与功能映射不匹配。请核对品牌、型号和身份查询应答。')}
      </p>}
      {simulation && (showSupply || showMeter) && !mapping && !simulated.control && !simulated.driver?.supply &&
        <p className="muted instrument-default-hint">{t('通用演示能力，实际功能以连接后识别的驱动为准。')}</p>}
      {unmapped && !physical?.mappingMismatch && <p className="muted instrument-default-hint" role="status">
        {t(physical.meterIdentityMismatch ? '仪器身份与档案不匹配，自动采集未启用。' : '此档案尚未配置自动采集，可以通过命令终端查询实机。')}
      </p>}
      {physical?.error && <p className="form-error instrument-link-error" role="alert">{physical.error}</p>}
      {physical?.workflowBusy ? <p className="muted instrument-default-hint" role="status">
        {t('工作流正在使用此仪器。请先停止工作流再操作设备。')}
      </p> : <>
      {physical?.iviDriver && (kind === 'generic' || kind === 'dmm'
        ? <IviPanel key={signalKey} connection={physical} driver={device.iviClass ?? 'IviDmm'} />
        : <details className="signal-ivi panel"><summary>{t('高级 IVI 操作')} · {device.iviClass}</summary>
          <IviPanel key={signalKey} connection={physical} driver={device.iviClass ?? 'IviDmm'} />
        </details>)}
      {showMeter && <MeterView {...sections} virtualSampling={virtualSampling} mappedSettings={controls.data} device={device} samples={physical ? physicalSamples : simulatedSamples}
        setting={setting} changeSetting={changeSetting} save={save} physical={physical} meterControl={physical ? meterControl : simulated.control} />}
      {kind === 'scope' && <ScopeChart signal={signal} signalSources={signalSources} virtual={virtual} key={(simulation ? 'demo:' : 'live:') + signalKey} physical={physical} deviceId={device.id}
        chartKey={'device:' + device.id + ':waveform'} scope={scope} changeScope={changeScope} log={log} save={save} {...sections}
      />}
      {showSupply && <SupplyView {...sections} device={device} samples={physical ? physicalSamples : simulatedSamples}
        setting={setting} changeSetting={changeSetting} save={save} physical={physical} physicalReading={supplyReading}
        nativeControls={supply.controls} master={supply.master} />}
      {supply.dialog}
      {kind === 'generator' && <GeneratorPanel key={(simulation ? 'demo:' : 'live:') + signalKey} {...sections} device={device}
        connection={physical ?? virtualGeneratorConnection(virtual!)} editDevice={editDevice} save={save}
        selected={selectedOutput} chooseChannel={chooseChannel} virtual={virtual} />}
      {kind === 'generic' && <DevicePanelSections layout={layout} content={shared} resize={resize} />}
      {panelExtensions && panelExtensions.length > 0 && <DeviceExtensionPanels
        key={JSON.stringify([device.id, device.vendor, device.model, device.address, device.connection,
          device.identityQuery, device.iviLogicalName, physical?.resource, physical?.identity, physical?.connectionId,
          targetMode, Boolean(runCommand), panelExtensions.map(({ id, contribution }) => [id, contribution.actions])])}
        panels={panelExtensions} device={device} runCommand={runCommand} targetMode={targetMode}
        identity={physical?.identity} resource={physical?.resource} />}
      </>}
    </main>
  );
  if (kind === 'generic') return panel;
  return <InstrumentAppearanceScope instrument={kind} overrides={device.panelAppearance}>
    {panel}
    {appearanceOpen && <Dialog title={t('自定义面板') + ' · ' + device.model}
      className="device-appearance-dialog" close={() => setAppearanceOpen(false)}>
      <div className="appearance-body">
        <p className="muted instrument-default-hint">{t('仅应用到这台仪器。未修改的项目会跟随当前主题。')}</p>
        <div className="segmented panel-custom-tabs" role="group" aria-label={t('自定义面板')}>
          <button type="button" aria-pressed={panelTab === 'appearance'} onClick={() => setPanelTab('appearance')}>{t('设备外观')}</button>
          <button type="button" aria-pressed={panelTab === 'layout'} onClick={() => setPanelTab('layout')}>{t('面板布局')}</button>
        </div>
        {panelTab === 'layout' ? <>
          <DevicePanelLayoutFields kind={kind} value={device.panelLayout} change={(panelLayout) => changePanel({ panelLayout })}
            startResize={() => { setAppearanceOpen(false); setResizing(true); }} />
          <DevicePanelPresets device={device} apply={({ panelLayout, panelAppearance }) => changePanel({ panelLayout, panelAppearance })} />
        </> : <InstrumentAppearanceFields instrument={kind} options={device.panelAppearance ?? {}} overrides change={(next) => {
            // Drop empty maps so restoring every field removes the override.
            const colors = Object.keys(next.colors ?? {}).length ? next.colors : undefined;
            const readouts = Object.fromEntries(Object.entries(next.readouts ?? {}).filter(([, palette]) => Object.keys(palette).length));
            const hasReadouts = Object.keys(readouts).length > 0;
            const panelAppearance: InstrumentAppearance | undefined = next.display || next.trace || colors || hasReadouts ? {
              display: next.display, trace: next.trace, colors, readouts: hasReadouts ? readouts : undefined,
            } : undefined;
            changePanel({ panelAppearance });
          }} />}
      </div>
      <div className="modal-actions">
        {panelTab === 'appearance' && <button type="button" className="button" disabled={!device.panelAppearance} onClick={() => changePanel({ panelAppearance: undefined })}>
          <RotateCcw size={14} />{t('全部恢复主题默认')}
        </button>}
        <button type="button" className="button primary" onClick={() => setAppearanceOpen(false)}>{t('关闭')}</button>
      </div>
    </Dialog>}
  </InstrumentAppearanceScope>;
}

type SectionProps = { modeButtons?: ReturnType<typeof useAdapterControls>['modeButtons']; mapped?: ReactNode; layout: DevicePanelLayout; shared: PanelContent; resize?: DevicePanelResize };

// 仅消费最近一次新读数。采样间隔比仪器轮询短时保留空行，不额外发起硬件查询。
function useTimedAcquisition(sampleKey:string, sourceReading:object | undefined, values:(number|null)[] | undefined,
  {name,columns,units}: SampleTable, save:(table:RecordTable)=>void) {
  const { t } = useLanguage();
  const [interval, setIntervalMs] = useState(1000);
  const [sampleCount, setSampleCount] = useState(30);
  const [capture, setCapture] = useState<(SampleTable & { targetCount: number; timestamps: number[] }) | null>(null);
  const [job, setJob] = useState<{ period:number;count:number;key:string;width:number } | null>(null);
  const [savedCapture, setSavedCapture] = useState<SampleTable>();
  function saveCapture() {
    if (!capture?.rows.length || capture === savedCapture) return;
    save(capture);
    setSavedCapture(capture);
  }

  useExitCapture(() => {
    setJob(null);
    saveCapture();
  });
  const latest = useRef({key:sampleKey,reading:sourceReading,values});
  latest.current = {key:sampleKey,reading:sourceReading,values};
  useEffect(()=>{
    if(!job)return;
    if(job.key!==sampleKey){setJob(null);return;}
    let remaining=job.count;
    let previous=latest.current.reading;
    const timer=window.setInterval(()=>{
      const next=latest.current;
      if(next.key!==job.key){setJob(null);return;}
      const row=next.reading && next.reading!==previous && next.values ? next.values : Array(job.width).fill(null);
      previous=next.reading;
      const now=Date.now();
      setCapture(prev=>prev?{...prev,rows:[...prev.rows,row],timestamps:[...prev.timestamps,now]}:prev);
      if(--remaining===0)setJob(null);
    },job.period);
    return ()=>window.clearInterval(timer);
  },[job,sampleKey]);

  function toggleCapture(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (job) {
      setJob(null);
      return;
    }
    setCapture({ name: t('定时采样与保存') + ' · ' + name, columns, units,
      rows: [], timestamps: [], targetCount: sampleCount });
    setJob({ period: interval, count: sampleCount, key:sampleKey, width:columns.length });
  }

  return <details className="analysis-options">
    <summary>{t('定时采样与保存')}{capture && <span className="mono" role="status">{capture.rows.length} / {capture.targetCount}</span>}</summary>
    <p className="muted">{t(!sourceReading?'请先启动仪器采集。':'按间隔取新读数。没有新数据的时段留空。')}</p>
    <form className="tool-fields" onSubmit={toggleCapture}>
      <label>{t('采样间隔')} (ms)<input type="number" min={100} max={60000} value={interval} required disabled={!!job} onChange={(event) => setIntervalMs(Number(event.target.value))} /></label>
      <label>{t('采样数量')}<input type="number" min={1} max={1000} value={sampleCount} required disabled={!!job} onChange={(event) => setSampleCount(Number(event.target.value))} /></label>
      <button className="button" type="submit" disabled={!job&&!sourceReading}>{t(job ? '停止采样' : '开始采样')}</button>
      {capture && <span className="muted">{capture.name}</span>}
      {capture && <button className="button" type="button" onClick={saveCapture}
        disabled={!!job || !capture.rows.length || capture === savedCapture}>
        {t(capture === savedCapture ? '已保存到记录' : '保存到记录')}
      </button>}
    </form>
  </details>;
}

function MeterView({ device, virtualSampling, mappedSettings, samples, setting, changeSetting, save, layout, shared, resize, mapped, modeButtons, physical, meterControl }: SectionProps & {
  virtualSampling:boolean;
  mappedSettings: ReturnType<typeof useAdapterControls>['data'];
  device: Device;
  samples: WidgetSample[];
  setting: DeviceSetting;
  changeSetting: Props['changeSetting'];
  save: (table: RecordTable) => void;
  physical?: InstrumentConnectionView;
  meterControl?: MeterControlView;
}) {
  const { t } = useLanguage();
  const appearance = useAppearance();

  const [physicalRelative, setPhysicalRelative] = useState<{ scope: string; value: number }>();
  const isPhysical = Boolean(physical);
  const mode = measurements[setting.mode];

  const trend = useMemo(() => samples.length ? scalarSeries({ deviceId: device.id, field: 'measurement' }, samples) : undefined,
    [samples, device.id]);
  const sample = samples.at(-1);
  const connected = !isPhysical || physical?.status === 'connected';
  const modeOptions = meterControl?.profile.mode.options ?? [];
  const latestReading = connected ? physical?.reading : undefined;
  const knownFunction = latestReading?.function;
  const observedMode = physicalMeasurementMode(knownFunction);
  const actualMode = connected ? (meterControl?.state?.mode ?? observedMode) : undefined;
  const activeMode = isPhysical ? actualMode : setting.mode;
  const actualSettings = connected && meterControl?.state?.mode === actualMode ? meterControl?.state : undefined;
  const settingsMap = meterControl && actualSettings?.mode ? meterSettingsFor(meterControl.profile, actualSettings.mode) : undefined;
  // 连续采样为提速可只读测量值。保留同档位的设置快照，跨档位不沿用旧量程。
  const prefix = meterSettingPrefix(knownFunction);
  const mappedValue = (suffix: string) => prefix && mappedSettings.mode === knownFunction ? mappedSettings[prefix + suffix] : undefined;
  const range = mappedValue('Range');
  const mappedRange = mappedValue('AutoRange') === 'ON' ? 'auto' : latestReading?.range ?? (typeof range === 'number' ? range : undefined);
  const nplc = mappedValue('Nplc');
  const activeRange = isPhysical ? (physical?.mapping ? mappedRange : physical?.iviDriver ? latestReading?.range : actualSettings?.range) : simulatedMeterRange(setting);
  const activeNplc = isPhysical ? actualSettings?.nplc ?? (typeof nplc === 'number' ? nplc : undefined) : setting.mode === '通断' ? continuitySettings.nplc : setting.nplc;
  const controlsReady = connected && meterControl != null && !meterControl.pending;
  // 数显、相对基准和统计都取同一条最新读数。切档后的旧读数不能进入新档位。
  const combined = physical?.iviDriver && (knownFunction === 'VOLT:ACDC' || knownFunction === 'CURR:ACDC');
  const currentSample = (combined || (actualMode && observedMode === actualMode)) ? latestReading : undefined;
  const readoutUnit = isPhysical ? currentSample?.unit : mode.unit;
  const rangeUnit = settingsMap?.range?.unit ?? (activeMode ? measurements[activeMode].unit : '');
  // 停止时保留同一档位最后一次读数。统计和定时采集以对象标识去重。
  const latestMeterSample = !isPhysical && !virtualSampling
    ? samples.reduceRight<WidgetSample|undefined>((last,s)=>last ?? (!s.physical && !s.pausedMeters?.has(device.id)?s:undefined),undefined) : sample;
  const virtualReading = latestMeterSample && !latestMeterSample.physical &&
    !latestMeterSample.pausedMeters?.has(device.id) && (virtualSampling ||
      (latestMeterSample.settings[device.id]?.CH1?.mode ?? '直流电压') === setting.mode)
    ? latestMeterSample.reading : undefined;
  const raw = isPhysical ? (currentSample?.quality === 'ok' ? currentSample.value : undefined)
    : virtualReading ? meterValue(virtualReading, device.id, setting) : undefined;
  const relativeUnit = currentSample?.unit;
  const relativeScope = !isPhysical ? JSON.stringify([device.id,setting.mode,mode.unit]) : connected && physical?.connectionId !== undefined && actualMode && relativeUnit
    ? JSON.stringify([device.id, physical.connectionId, actualMode, relativeUnit]) : undefined;
  const physicalRelativeActive = !!relativeScope && physicalRelative?.scope === relativeScope;
  const offset = physicalRelativeActive ? physicalRelative.value : 0;
  const value = raw == null ? undefined : raw - offset;
  const overload = isPhysical ? actualMode === observedMode && latestReading?.quality === 'overload'
    : typeof raw === 'number' && typeof activeRange === 'number' && Math.abs(raw) > activeRange;
  const currentTrend = !isPhysical || !connected ||
    ((!actualMode || trend?.label === actualMode) && (!latestReading?.unit || trend?.unit === latestReading.unit)) ? trend : undefined;
  const points = currentTrend?.points;
  const trendUnit = isPhysical ? currentTrend?.unit || latestReading?.unit || '' : mode.unit;
  const seriesMode = connected || !isPhysical ? activeMode : undefined;
  const precision = currentTrend?.precision ?? (activeMode ? measurements[activeMode].precision : mode.precision);
  const fixedReadout = appearance.meterReadoutFormat === 'range';
  const displayRange = fixedReadout ? (isPhysical ? currentSample?.range : meterDisplayRange(device, sample, raw)) ?? 0 : undefined;
  const displayed = value === undefined ? { value: '---', unit: readoutUnit }
    : formatPhysicalMeterDisplay(value, readoutUnit ?? '', precision, displayRange, fixedReadout);
  const seriesSymbol = seriesMode ? measurements[seriesMode].symbol : currentTrend?.label ? t(currentTrend.label) : t('实时读数');
  const seriesLabel = (physicalRelativeActive ? t('相对测量') + ' · ' : '') + seriesSymbol + (trendUnit ? ' (' + trendUnit + ')' : '');
  const trendKey = 'device:' + device.id + ':trend:' + (seriesMode ?? currentTrend?.label ?? '');
  const visibleModes = new Set(modeButtons ? modeButtons.entries.flatMap(x => x.mode ? [x.mode] : []) : isPhysical
    ? [...modeOptions.map(({ mode }) => mode), ...(activeMode ? [activeMode] : [])]
    : virtualMeterModes(device).map(({ mode }) => mode));
  const live = useMemo<SampleTable>(() => ({
    name: t('实时读数'), columns: [seriesLabel], units: [trendUnit], environment: isPhysical ? 'physical' : 'simulation',
    rows: points?.map(({ value }) => [value === null ? null : value - offset]) ?? [],
    timestamps: points?.map(({ time }) => time) ?? [],
  }), [seriesLabel, trendUnit, points, offset, t, isPhysical]);

  // 两种环境都从实时读数采样。轮询慢于记录时钟时保留空值，不复制旧样本。
  const sampleKey=JSON.stringify([relativeScope,activeMode,readoutUnit,offset,physical?.connectionId,connected]);
  useEffect(() => {
    setPhysicalRelative((reference) => reference?.scope === relativeScope ? reference : undefined);
  }, [relativeScope]);

  const sourceReading = isPhysical ? currentSample : virtualReading;
  const acquisition = useTimedAcquisition(sampleKey,sourceReading,[overload ? null : value ?? null],live,save);
  const relativeButton = <button className="button" type="button" aria-pressed={physicalRelativeActive}
          disabled={!physicalRelativeActive && (!relativeScope || raw == null || overload)}
          onClick={() => {
            if (physicalRelativeActive) setPhysicalRelative(undefined);
            else if (relativeScope && raw != null) setPhysicalRelative({ scope: relativeScope, value: raw });
          }}>{t(physicalRelativeActive ? '清除相对值' : '相对测量')}</button>;
  const meter = <section className="panel meter-console instrument-themed"
      style={instrumentCss(appearance, 'dmm')} aria-label={t('测量读数')}>
      <div className="instrument-screen meter-screen">
        <div className="instrument-screen-bar">
          <span className="mono">{activeMode ? measurements[activeMode].symbol + ' · ' + t(activeMode)
            : knownFunction ? t('当前功能：{function}', { function: knownFunction }) : '—'}</span>
          <span>{t('量程')} <strong>{activeRange === 'auto' ? t('自动') : activeRange === undefined || !activeMode ? '—'
            : isPhysical ? formatMeterRange(activeRange, rangeUnit) : [activeRange, rangeUnit].filter(Boolean).join(' ')}</strong></span>
        </div>
        <div className="instrument-main-reading">
          {overload
            ? <span className="meter-overload mono" role="status" aria-label={t('超量程')}>OL <small>{t('超量程')}</small></span>
            : <Readout value={displayed.value} unit={displayed.unit} instrument="dmm" />}
        </div>
        <div className="instrument-screen-bar">
          {physical ? <>
            {activeNplc !== undefined && <span className="mono">NPLC {activeNplc}</span>}
            {connected && (physical.showMeterPanel || meterControl) && <span className="mono">{physical.iviPaused ? t('已暂停') : physical.mapping && !physical.mapping.sampling
              ? t(!physical.mapping.custom && !overload && currentSample?.value == null ? '已连接，点击「单次测量」或「连续采集」获取读数。' : '测量已暂停') : latestReading?.quality === 'unavailable' ? t('当前档位暂无读数。')
              : t(currentSample ? '采集中' : '等待读数')}</span>}
          </> : <>
            <span className="instrument-screen-state">{virtualSampling && <span className="status-dot" />}{t(virtualSampling?'采集中':'测量已暂停')}</span>
            {activeNplc !== undefined && <span className="mono">NPLC {activeNplc}</span>}
            {virtualSampling && <span className="mono">{1000 / samplePeriod} Sa/s</span>}
          </>}
        </div>
      </div>
      {(!mapped || modeButtons) && <div className="meter-mode-keys" role="group" aria-label={t('测量功能')}>
        {[...visibleModes].map((key) => (
          <button type="button" className="button" aria-pressed={key === activeMode} key={key}
            disabled={modeButtons ? modeButtons.disabled : isPhysical && (!controlsReady || !modeOptions.some(({ mode }) => mode === key))}
            onClick={() => {
              if (key === activeMode) return;
              if (modeButtons) {
                const entry = modeButtons.entries.find(e => e.mode === key);
                if (entry) modeButtons.select(entry.value);
              } else if (meterControl) meterControl.change({ field: 'mode', value: key });
              else if (!physical) changeSetting(switchMeterMode(setting,key));
            }}>
            <strong className="mono">{measurements[key].symbol}</strong><span>{t(key)}</span>
          </button>
        ))}
      </div>}
      {mapped ? <>{mapped}<div className="meter-measurement-actions">{relativeButton}</div></> : (physical || meterControl ? <PhysicalMeterSettings control={meterControl} settings={settingsMap} state={actualSettings} connected={connected}
        unit={rangeUnit} relativeActive={physicalRelativeActive}
        relativeAction={relativeButton} />
        : <DeviceControls device={device} setting={setting} update={changeSetting} showMode={false}>
        <MeterImpedance available={setting.mode === '直流电压'} value={setting.inputImpedance ?? 'auto'}
          change={(inputImpedance) => changeSetting({ ...setting, inputImpedance })} />
        <div className="meter-measurement-actions">
        {relativeButton}
        </div>
      </DeviceControls>)}
      <MeterStatistics physical={isPhysical} key={JSON.stringify([device.id, isPhysical, physical?.connectionId, activeMode,
        readoutUnit ?? (activeMode && measurements[activeMode].unit), physicalRelativeActive, offset])}
        reading={sourceReading} unit={readoutUnit ?? ''}
        value={overload ? undefined : value} />
    </section>;
  const trendPanel = <AnalysisPanel live={live} fixedSource
    engineeringUnits meterRangeReference={displayRange} saveToRecords={save}
    deviceTrend={{ chartKey: trendKey, acquisition, instrument:'dmm',
      tools: source => <MeterTools key={sampleKey} live={source} save={save} connected={connected}/> }} />;
  return <DevicePanelSections layout={layout} resize={resize} content={{ ...shared, meter, trend: trendPanel }} />;
}

function formatMeterRange(value: number, unit: string) {
  const formatted = formatPhysicalMeterDisplay(value, unit, 9);
  return [formatted.value, formatted.unit].filter(Boolean).join(' ');
}

function PhysicalMeterSettings({ control, settings, state, connected, unit, relativeActive, relativeAction }: {
  control?: MeterControlView; settings?: ReturnType<typeof meterSettingsFor>; state?: MeterControlState; connected: boolean;
  unit: string; relativeActive: boolean; relativeAction: ReactNode;
}) {
  const { t } = useLanguage();
  const canWrite = connected && !control?.pending;
  const range = state?.range;
  const rangeOptions = settings?.range?.values ?? [];
  const nplc = state?.nplc;
  const nplcOptions = settings?.nplc?.values ?? [];
  const autoZero = state?.autoZero;
  return <section className="inspector-section usb-meter-settings" aria-busy={control?.pending || undefined}>
    <h3>{t('测量设置')}</h3>
    <label className="property"><span>{t('量程')}</span>
      <select value={range ?? ''} disabled={!canWrite || !settings?.range} onChange={(event) => {
        const selected = event.currentTarget.value;
        if (selected) control?.change({ field: 'range', value: selected === 'auto' ? 'auto' : Number(selected) });
      }}>
        <option value="" disabled>—</option>
        {settings?.range && <option value="auto">{t('自动')}</option>}
        {typeof range === 'number' && !rangeOptions.includes(range) && <option disabled value={range}>{formatMeterRange(range, unit)}</option>}
        {rangeOptions.map((option) => <option value={option} key={option}>{formatMeterRange(option, unit)}</option>)}
      </select>
    </label>
    <label className="property"><span>NPLC</span>
      <select className="mono" value={nplc ?? ''} disabled={!canWrite || !settings?.nplc} onChange={(event) => {
        if (event.currentTarget.value) control?.change({ field: 'nplc', value: Number(event.currentTarget.value) });
      }}>
        <option value="" disabled>—</option>
        {nplc !== undefined && !nplcOptions.includes(nplc) && <option disabled value={nplc}>{nplc}</option>}
        {nplcOptions.map((option) => <option value={option} key={option}>{option}</option>)}
      </select>
    </label>
    <div className="property"><span>{t('自动调零')}</span>
      {autoZero === undefined ? <button className="button" type="button" disabled aria-label={t('自动调零')}>—</button>
        : <button className="switch channel-1" type="button" role="switch" aria-label={t('自动调零')} aria-checked={autoZero}
          disabled={!canWrite || !settings?.autoZero} onClick={() => control?.change({ field: 'autoZero', value: !autoZero })} />}
    </div>
    <MeterImpedance available={!!settings?.inputImpedance} value={state?.inputImpedance} disabled={!canWrite}
      change={(value) => control?.change({ field: 'inputImpedance', value })} />
    <div className="meter-measurement-actions">
      {relativeAction}
      {control && <button className="button" type="button" disabled={!canWrite} onClick={control.refresh}>
        {t('读取仪器设置')}
      </button>}
    </div>
    {relativeActive && <p className="muted">{t('相对测量由上位机计算。')}</p>}
    {control?.pending && <p className="muted" role="status">{t('正在与仪器同步…')}</p>}
    {!control?.pending && !settings && state?.range === undefined &&
      <p className="muted instrument-default-hint">{t('实机参数请在仪器上调整。')}</p>}
    {control?.error && <p className="mono muted" role="alert">{t('仪器设置通讯失败')} · {control.error}</p>}
  </section>;
}

function OutputChannel({ kind, setting, selected, choose, change, physical, toggle }: {
  toggle?: () => void;
  kind: 'supply' | 'generator';
  setting: DeviceSetting;
  selected: boolean;
  choose: () => void;
  change: Props['changeSetting'];
  physical?: { voltage?: number | null; output?: boolean };
}) {
  const { t } = useLanguage();
  const appearance = useAppearance();
  const voltage = physical ? physical.voltage : setting.voltage;
  const value = kind === 'supply' ? (voltage?.toFixed(2) ?? '---') + ' V' : setting.frequency.toFixed(3) + ' kHz';
  return (
    <div className={'panel output-channel instrument-themed output-' + setting.channel.toLowerCase()} style={instrumentCss(appearance, kind)} data-selected={selected}>
      <button type="button" className="output-channel-select" aria-pressed={selected} onClick={choose}>
        <span className="mono">{setting.channel}</span><strong className="mono">{value}</strong>
      </button>
      {physical ? <button className="output-channel-power icon-button" type="button" disabled={!toggle || physical.output === undefined} onClick={toggle}
        role="switch" aria-checked={physical.output} title={t(!toggle ? '实机输出设置请在仪器上调整。' : physical.output ? '关闭输出' : '开启输出')}
        aria-label={setting.channel + ' · ' + t(physical.output === undefined ? '等待读数' : physical.output ? '已开启' : '已关闭')}><Power size={16} /></button>
        : <button className="output-channel-power icon-button" type="button" role="switch" aria-checked={setting.output}
          aria-label={setting.channel + ' ' + t('模拟输出')} title={t(setting.output ? '输出开启' : '输出关闭')}
          onClick={() => change({ ...setting, output: !setting.output })}><Power size={16} /></button>}
    </div>
  );
}

function SupplyView({ device, samples, setting, changeSetting, save, layout, shared, resize, mapped, physical, physicalReading, nativeControls, master }: SectionProps & {
  device: Device; samples: WidgetSample[]; setting: DeviceSetting; changeSetting: Props['changeSetting']; save: (table: RecordTable) => void;
  physical?: InstrumentConnectionView;
  physicalReading?: PhysicalSupplyReading;
  nativeControls?: ReactNode;
  master?: ReactNode;
}) {
  const { t } = useLanguage();
  const appearance = useAppearance();
  const sample = samples.at(-1);
  const channelReading = physicalReading?.channels[setting.channel];
  const values = physical ? channelReading : sample && !sample.physical ? supplyValues(sample.reading.current, setting) : undefined;
  const setVoltage = physical ? channelReading?.setVoltage : setting.voltage;
  const currentLimit = physical ? channelReading?.currentLimit : setting.limit;
  const outputStatus = (enabled?: boolean) => t(enabled === undefined ? '等待读数' : enabled ? '已开启' : '已关闭');
  const chartKey = 'device:' + device.id + ':trend:' + setting.channel;
  const offline = !!physical && physical.status !== 'connected';
  const live = useMemo(() => supplyTrend(offline ? [] : samples, device.id, setting.channel,
    setting.channel + ' · ' + t('输出趋势'),
    [t('输出电压'), t('输出电流'), t('输出功率')].map(label => setting.channel + ' · ' + label)),
  [samples, device.id, setting.channel, t, offline]);
  const current = offline ? undefined : supplySample(sample, device.id, setting.channel);
  const acquisition = useTimedAcquisition(JSON.stringify([chartKey,physical?.connectionId,physical?.status]),
    current?.reading,current?.row,live,save);
  const colors = instrumentCss(appearance, 'supply');
  // 总控随通道概览移动。自定义布局隐藏概览时，将总控放到读数上方，保持全部关闭可用。
  const separateMaster = master && layout.hidden.includes('channels');
  const channels = master && !separateMaster
    ? <div className="supply-overview">{shared.channels}{master}</div> : shared.channels;
  const output = <section className="panel supply-console instrument-themed" style={colors} aria-label={t('输出')}>
      {separateMaster && master}
      <div className="instrument-screen">
        <div className="instrument-screen-bar">
          <strong className="mono">{setting.channel}</strong>
          {!master && physicalReading?.output !== undefined && <span>{t('总输出')} · {outputStatus(physicalReading.output)}</span>}
          {physical ? <span>{t('通道输出')} · {outputStatus(channelReading?.output)}</span>
            : <span>{t(setting.output ? '输出开启' : '输出关闭')}</span>}
        </div>
        <div className="supply-readings">
          <div><h2>{t('输出电压')}</h2><Readout value={values?.voltage?.toFixed(3) ?? '---'} unit="V" instrument="supply" /></div>
          <div><h2>{t('输出电流')}</h2><Readout value={values?.current?.toFixed(4) ?? '---'} unit="A" instrument="supply" /></div>
        </div>
        <div className="instrument-screen-bar">
          <span>{t('设定电压')} <strong className="mono">{setVoltage?.toFixed(3) ?? '---'} V</strong></span>
          <span>{t('电流限制')} <strong className="mono">{currentLimit?.toFixed(3) ?? '---'} A</strong></span>
        </div>
      </div>
      {mapped ?? nativeControls ?? (physical ? <p className="muted supply-hint">
        {t(physical.status === 'connected' ? '已连接的驱动暂不支持输出控制。' : '连接仪器后读取设置。')}
      </p> : <DeviceControls key={setting.channel} device={device} setting={setting} update={changeSetting} showPower={false} />)}
    </section>;
  const trendPanel = <AnalysisPanel live={live} fixedSource engineeringUnits saveToRecords={save}
    deviceTrend={{ chartKey, acquisition, instrument:'supply',
      tools: source => <SupplyTools key={chartKey} device={device} channel={setting.channel} live={source}/> }} />;
  return <DevicePanelSections layout={layout} resize={resize} content={{ ...shared, channels, output, trend: trendPanel }} />;
}
