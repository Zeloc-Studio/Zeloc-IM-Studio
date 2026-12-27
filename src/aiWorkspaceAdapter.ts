import { connectionAddress, supportsIviProfile } from './connection';
import { describeForAi } from './instrumentCapabilities';
import { workflowCapabilities } from './workflowCapabilities';
import { deviceChannels, scopeForDevice } from './deviceChannels';
import { commandProfileFor, deviceCommandList } from './catalog';
import type { CatalogProfile } from './catalog';
import { appData, appRecordData, appRecordSummary, appRunData, staleRevision, workflowRunSummary } from './aiWorkspaceState';
import type { createAppRevisions } from './aiWorkspaceState';
import { appError } from './aiWorkspaceProtocol';
import type { AppAction, AppRead, AppReply } from './aiWorkspaceProtocol';
import { resolvePanelLayout } from './devicePanelLayout';
import type { CommandReply } from './engine';
import { virtualMeterModes,virtualSettingProblem,switchMeterMode } from './virtualInstrument';
import {scopeProblem} from './virtualSignal';
import { timebaseOptions, verticalScaleOptions } from './InstrumentPanel';
import type { DeviceSetting, ScopeSettings } from './instrumentSettings';
import type { Language, MessageKey } from './i18n';
import { makeId, type Device, type Page, type Workbench } from './model';
import { chooseTheme, type AppearanceSettings } from './themes';
import type { ButtonSound } from './buttonSounds';
import type { useChartStyleTransfer } from './ChartStyle';
import type { InstalledExtension } from './extensions';
import type { LabRecord } from './records';
import type { useAcquisition } from './useAcquisition';
import type { useWorkflowSession } from './useWorkflowSession';
import { recordEnvironment } from './records';
import { analysisSources, workspaceCapability, workspaceDevices, hasPhysicalValues, type PhysicalDeviceStatus, channelSetting, resolveField, scalarSeries, sourceFields, supportsLiveSource, waveformChannels } from './widgetData';
import type { ChannelSettings, WidgetSample } from './widgetData';
import type { workbenchDeviceUsage } from './workbenchBindings';
import { producesMathSeries } from './mathData';
import { isAnalysisWidget, placeWidget, workbenchLayout, widgetTypes } from './workbench';
import type { WidgetType, WorkbenchWidget, WidgetSource } from './workbench';
import { prepareWorkflow, workflowCatalog } from './aiWorkflowDraft';
import { nodeDefaults, nodeLabels, restoreWorkflow, workflowRunIssue } from './workflow';
import type { NodeKind, StoredWorkflow, Workflow } from './workflow';
import type { WorkflowRun } from './workflowRunner';
import type { Dispatch, SetStateAction } from 'react';

type State = {
  workbenchStatus?: PhysicalDeviceStatus;
  deviceGeneration?: (device:Device) => number | undefined;
  page: Page; settingsOpen: boolean; openedDevice?: Device; workbench?: Workbench;
  selectedWidget: string | null; selectedWorkflow: string; openedRecordId?: string; simulationEnabled: boolean;
  devices: Device[]; workbenches: Workbench[]; workflows: Workflow[]; allRecords: LabRecord[];
  activeRecording: ReturnType<typeof useAcquisition>['activeRecording'];
  workflowSession: ReturnType<typeof useWorkflowSession>; extensions: InstalledExtension[];
  appearanceSettings: AppearanceSettings; language: Language; buttonSound: ButtonSound;
  chartStyles: ReturnType<typeof useChartStyleTransfer>;
  deviceSettings: ChannelSettings; scopeSettings: Record<string, ScopeSettings>; selectedChannels: Record<string, string>;
  profiles: CatalogProfile[]; models: Parameters<typeof commandProfileFor>[2];
  samples: WidgetSample[]; deviceErrors: ReadonlySet<string>;
  workbenchUsage: ReadonlyMap<string, ReturnType<typeof workbenchDeviceUsage>>;
  workflowDevices: Device[]; workflowResults: Record<string, WorkflowRun>; revisionFor: ReturnType<typeof createAppRevisions>;
};

type Reveal = {
  page: (page: Page) => void;
  device: (device: Device, channel?: string) => void;
  workbench: (id: string, widgetId?: string) => void;
  workflow: (id: string, node?: string, results?: boolean, reset?: boolean) => void;
  terminal: (id: string) => void;
};
const ignoreReveal: Reveal = { page() {}, device() {}, workbench() {}, workflow() {}, terminal() {} };
const noDevices: Device[] = [];

type Controls = {
  t: (key: MessageKey) => string;
  setSettingsOpen: (open: boolean) => void; setOpenedRecordId: (id: string) => void;
  saveDevice: (device: Device, reveal: boolean) => void;
  changeSetting: (device: Device, setting: DeviceSetting) => void;
  changeScope: (device: Device, scope: ScopeSettings) => void;
  changePanel: (id: string, patch: Partial<Pick<Device, 'panelAppearance' | 'panelLayout'>>) => void;
  sendCommand?: (device: Device, command: string) => Promise<CommandReply>;
  addWorkbench: (name?: string, reveal?: boolean) => string;
  chooseWorkbenchDevices: (ids?: string[], workbenchId?: string) => void;
  setWorkbenchName: (id: string, name: string) => void;
  labelForWorkbench: (bench: Workbench) => string;
  addWidget: (type: WidgetType, target?: string, source?: WidgetSource, reveal?: boolean) => string;
  removeWidget: (id: string, target?: string) => void;
  updateWidgets: (change: (widgets: WorkbenchWidget[]) => WorkbenchWidget[], target?: string) => void;
  startRecording: ReturnType<typeof useAcquisition>['startRecording'];
  stopRecording: ReturnType<typeof useAcquisition>['stopRecording'];
  saveWorkflow: (flow: Workflow) => void;
  setAppearanceSettings: Dispatch<SetStateAction<AppearanceSettings>>;
  setButtonSound: (effect: ButtonSound) => void;
  setExtensionEnabled: (id: string, enabled: boolean) => void;
  reveal: Reveal;
};

// The adapter validates requests against the app's current state and calls the same controls as the UI.
export function createAiWorkspaceAdapter(state: State, controls: Controls) {
  const {
    page, settingsOpen, openedDevice, workbench, selectedWidget, selectedWorkflow, openedRecordId,
    simulationEnabled, devices, workbenches, workflows, allRecords, activeRecording, workflowSession,
    extensions, appearanceSettings, language, buttonSound, chartStyles, deviceSettings, scopeSettings,
    selectedChannels, profiles, models, samples, deviceErrors, workbenchUsage, workflowDevices, workflowResults, revisionFor,
  } = state;
  const {
    t, setSettingsOpen, setOpenedRecordId, saveDevice, changeSetting, changeScope, changePanel,
    sendCommand, addWorkbench, chooseWorkbenchDevices, setWorkbenchName, labelForWorkbench, addWidget, removeWidget,
    updateWidgets, startRecording, stopRecording, saveWorkflow, setAppearanceSettings, setButtonSound, setExtensionEnabled, reveal,
  } = controls;
  const environment = simulationEnabled ? 'simulation' : 'physical';
  const project = (items: Device[]) => workspaceDevices(items, simulationEnabled ? undefined : state.workbenchStatus);
  const supported = (type: WidgetType, device: Device) => supportsLiveSource(type, device, !simulationEnabled);
  const session = workflowSession.session;
  const runState = session ? { id: session.flowId, started: session.run.started, status: session.run.status,
    pausedAtNode: session.run.paused ? session.run.active : undefined,
    lastPauseLog: session.run.paused ? session.run.log.at(-1) : undefined } : null;
  const recordingState = activeRecording ? { id: activeRecording.target, started: activeRecording.started } : null;
  const settingsState = { theme: appearanceSettings.theme, themeId: appearanceSettings.activeThemeId, language, buttonSound,
    savedThemes: appearanceSettings.savedThemes?.map(({ id, name }) => ({ id, name })), chartStyles: chartStyles.styles };
  const deviceRevision = (device: Device) => revisionFor('device:' + device.id, [device, deviceSettings[device.id],
    scopeSettings[device.id], commandProfileFor(device, profiles, models)?.replies, !simulationEnabled && state.deviceGeneration?.(device)]);
  const benchRevision = (bench: Workbench) => revisionFor('bench:' + bench.id, [bench, environment,
    project(workbenchUsage.get(bench.id)?.selected ?? []).map(d => [d.id, workspaceCapability(d)])]);
  const flowRevision = (flow: Workflow) => revisionFor('flow:' + flow.id, flow);
  const missing = (kind: string) => appError('not_found', 'Unknown ' + kind + ' ID.');

  function read(input: AppRead): AppReply {
    const { scope, id, offset, limit } = input;
    const recordingRevision = revisionFor('recording', recordingState);
    const workflowRunRevision = revisionFor('run', runState);
    switch (scope) {
      case 'overview': return appData({
        page: settingsOpen ? 'settings' : page, deviceId: openedDevice?.id, workbenchId: workbench?.id,
        widgetId: selectedWidget, workflowId: selectedWorkflow, recordId: openedRecordId, simulationEnabled,
        devices: devices.map(({ id, kind, model, vendor }) => ({ id, kind, model, vendor })),
        workbenches: workbenches.map((bench) => ({ id: bench.id, name: labelForWorkbench(bench) })),
        workflows: workflows.map(({ id, name, template }) => ({ id, name: name || t(template ?? '未命名工作流') })),
        records: allRecords.slice(offset, offset + limit).map(appRecordSummary), recordCount: allRecords.length, offset,
        recording: recordingState, recordingRevision, workflowRun: session && { id: session.flowId, ...workflowRunSummary(session.run) },
        workflowRunRevision, plugins: extensions.map(({ manifest, enabled }) => ({
          id: manifest.id, name: manifest.name, enabled, revision: revisionFor('plugin:' + manifest.id, [manifest, enabled]),
        })),
      });
      case 'device': {
        const device = devices.find((item) => item.id === id);
        if (!device) return missing('device');
        const profile = commandProfileFor(device, profiles, models);
        const { photo: _photo, ...deviceInfo } = device;
        const [liveDevice] = project([device]);
        const channels = deviceChannels(liveDevice);
        return appData({ ...deviceInfo, revision: deviceRevision(device),
          physicalProfileCapabilities: describeForAi(device, simulationEnabled),
          selectedChannel: channels.find((name) => name === selectedChannels[device.id]) ?? channels[0],
          channels: simulationEnabled ? channels.map((channel) => channelSetting(deviceSettings, device.id, channel)) : undefined,
          scope: simulationEnabled && device.kind === 'scope' ? scopeForDevice(device, scopeSettings[device.id]) : undefined,
          modes: simulationEnabled && device.kind === 'dmm' ? virtualMeterModes(device) : undefined,
          commands: device.commands.slice(offset, offset + limit),
          catalogCommands: profile?.commands.slice(offset, offset + limit),
          supportedCommands: deviceCommandList(device, profile).slice(offset, offset + limit),
          scopeOptions: simulationEnabled && device.kind === 'scope' ? { timebase: timebaseOptions, verticalScale: verticalScaleOptions } : undefined,
          workbenchEnvironment: environment,
          workbenchConnected: simulationEnabled ? !deviceErrors.has(device.id) : state.workbenchStatus?.(device.id).connected,
          workbenchUnavailable: workspaceCapability(liveDevice)?.reason,
          sources: Object.fromEntries((['number', 'waveform', 'indicator', 'trend', 'spectrum'] as const).map((type) =>
            [type, supported(type, liveDevice) ? sourceFields(type, liveDevice) : []])),
          readings: samples.length && supported('trend', liveDevice) ? analysisSources([liveDevice]).map((source) => {
            const reading = scalarSeries(source, samples.slice(-1));
            return { ...source, ...reading.points[0], unit: reading.unit };
          }) : [],
          online: simulationEnabled ? !deviceErrors.has(device.id) : state.workbenchStatus?.(device.id).connected,
        });
      }
      case 'workbench': {
        const bench = workbenches.find((item) => item.id === id);
        return bench ? appData({ id, name: labelForWorkbench(bench), revision: benchRevision(bench), widgets: workbenchLayout(bench),
          deviceIds: bench.deviceIds ?? null, selectedDeviceIds: workbenchUsage.get(bench.id)?.selected.map((device) => device.id),
          environment, recording: recordingState, recordingRevision }) : missing('workbench');
      }
      case 'workflowCatalog': {
        const catalog = workflowCatalog(workflowDevices, extensions, language);
        const presets = catalog.presets.filter(item => !id || item.id === id);
        return appData({ ...catalog, offset, total: presets.length, presets: presets.slice(offset, offset + limit) });
      }
      case 'workflowDraft': {
        const flow = id ? workflows.find(item => item.id === id) : undefined;
        if (id && !flow) return missing('workflow');
        try {
          const draft = prepareWorkflow(input.draft ?? {}, workflowDevices, extensions, language, flow);
          return appData({ ...draft, revision: flow && flowRevision(flow), saved: false });
        } catch (error) {
          return appError('invalid_workflow', error instanceof Error ? error.message : 'Invalid workflow draft.');
        }
      }
      case 'workflow': {
        const flow = workflows.find((item) => item.id === id);
        if (!flow) return missing('workflow');
        const issue = workflowRunIssue(flow, workflowDevices);
        return appData({ workflow: flow, revision: flowRevision(flow), runRevision: workflowRunRevision, issue,
          physicalProfileChecks: { source: 'staticProfile', grantsControl: false, simulationOnly: true,
            checks: workflowCapabilities(flow.nodes, workflowDevices) },
          nodeDefaults: Object.fromEntries((Object.keys(nodeLabels) as NodeKind[]).map((kind) => [kind, nodeDefaults(kind, workflowDevices)])) });
      }
      case 'workflowRun': {
        const active = session && (id === undefined || session.flowId === id);
        const run = active ? session.run : id ? workflowResults[id] : undefined;
        const data = run ? appRunData(run, input, t) : undefined;
        return data && !data.ok ? data : appData({ id: active ? session.flowId : id, run: data?.data ?? null, revision: workflowRunRevision });
      }
      case 'record': {
        const record = allRecords.find((item) => item.id === id);
        return record ? appRecordData(record, input, t) : missing('record');
      }
      case 'settings': return appData({ ...settingsState, revision: revisionFor('settings', [appearanceSettings, settingsState]) });
    }
  }

  function apply(action: AppAction, follow: boolean, desktop = false): AppReply | Promise<AppReply> {
    const { page: showPage, device: showDevice, workbench: showWorkbench, workflow: showWorkflow, terminal: showTerminal } =
      follow ? reveal : ignoreReveal;
    const ok = (id?: string, label?: string, more?: Record<string, unknown>) => appData({ id, label, ...more });

    if (desktop && session?.run.physical && session.run.status==='running' &&
      ['device.profile','plugin.enable'].includes(action.type)) return appError('busy','A hardware workflow is running.');
    switch (action.type) {
      case 'navigate': {
        const { page: destination, id, widgetId, nodeId, results } = action;
        if (!follow) return appError('follow_off', 'Interface response is off. Continue in the background without navigating.');
        if (destination === 'settings') {
          if (id || widgetId || nodeId || results !== undefined) return appError('invalid_target', 'Settings has no navigation target.');
          setSettingsOpen(true);
        } else if (destination === 'devices' && id) {
          const device = devices.find((item) => item.id === id);
          if (!device) return missing('device');
          showDevice(device);
        } else if (destination === 'workspace' && id) {
          const bench = workbenches.find((item) => item.id === id);
          if (!bench || (widgetId && !workbenchLayout(bench).some((widget) => widget.id === widgetId))) return missing('workbench or widget');
          showWorkbench(id, widgetId);
        } else if (destination === 'workflow' && id) {
          const flow = workflows.find((item) => item.id === id);
          if (!flow || (nodeId && !flow.nodes.some((node) => node.id === nodeId))) return missing('workflow or node');
          showWorkflow(id, nodeId, results, true);
        } else if (destination === 'records' && id) {
          if (!allRecords.some((item) => item.id === id)) return missing('record');
          setOpenedRecordId(id);
          showPage('records');
        } else if (id || widgetId || nodeId || results !== undefined) return appError('invalid_target', 'This page does not accept those target options.');
        else showPage(destination);
        return ok(id);
      }
      case 'device.add':
        if (devices.some(({ id }) => id === action.profile.id)) return appError('exists', 'A device already uses this ID.');
        saveDevice(action.profile, false);
        showDevice(action.profile);
        return ok(action.profile.id, action.profile.model);
      case 'device.profile':
      case 'device.setting':
      case 'device.scope':
      case 'device.panel':
      case 'device.command': {
        const device = devices.find(({ id }) => id === action.id);
        if (!device) return missing('device');
        const stale = staleRevision(action.revision, deviceRevision(device));
        if (stale) return stale;
        if (action.type === 'device.profile') {
          if (action.profile.id !== device.id || action.profile.kind !== device.kind) {
            return appError('invalid_target', 'Keep the original device ID and kind when editing a profile.');
          }
          // 更换型号时不能把原仪器的专用控制、IVI 驱动与通道覆盖项隐式复制给新仪器。
          const changed = device.model.trim().toUpperCase() !== action.profile.model.trim().toUpperCase()
            || device.vendor.trim().toUpperCase() !== action.profile.vendor.trim().toUpperCase();
          const reset = changed ? { adapter: undefined, meterControls: undefined, channelCount: undefined, iviLogicalName: undefined, iviClass: undefined,
            catalogId: undefined, commandSet: undefined, identityQuery: undefined } : {};
          const next = { ...device, ...reset, ...action.profile };
          if (device.iviLogicalName || action.profile.iviLogicalName) {
            // 同型号换地址也可能指向另一台仪器。不能让旧 connection 覆盖新地址，或沿用旧逻辑名。
            const address = action.profile.connection ? connectionAddress(action.profile.connection) : next.address;
            if (device.transport !== next.transport || device.address !== address || action.profile.iviLogicalName) {
              next.connection = action.profile.connection;
              next.iviLogicalName = action.profile.iviLogicalName;
              next.iviClass = action.profile.iviClass;
            }
            if (next.connection) next.address = connectionAddress(next.connection);
            if (!supportsIviProfile(next)) {
              return appError('invalid_target', 'Check the IVI class, logical name and System VISA address.');
            }
          }
          saveDevice(next, false);
        } else if (action.type === 'device.setting') {
          const allowed: string[] = {
            dmm: ['mode', 'range', 'nplc', 'autoZero', 'inputImpedance'], supply: ['voltage', 'limit', 'output'],
            generator: ['wave', 'frequency', 'amplitude', 'output', 'offset', 'phase'], scope: [], generic: [],
          }[device.kind];
          if (!deviceChannels(device).includes(action.channel) || Object.keys(action.patch).some((key) => !allowed.includes(key))) {
            return appError('invalid_setting', 'This instrument does not support that channel or setting.');
          }
          const current = channelSetting(deviceSettings, device.id, action.channel);
          const next: DeviceSetting = { ...(action.patch.mode && action.patch.mode!==current.mode ? switchMeterMode(current,action.patch.mode):current), ...action.patch };
          if (device.kind === 'dmm') {
            if (action.patch.inputImpedance !== undefined && next.mode !== '直流电压') {
              return appError('invalid_setting', 'Input impedance requires DC voltage mode.');
            }
            const mode = virtualMeterModes(device).find((item) => item.mode === next.mode);
            if (!mode) return appError('invalid_setting', 'This meter does not support that measurement mode.');
            if (next.mode !== current.mode && action.patch.range === undefined) next.range = 'auto';
            if (action.patch.range !== undefined && next.range !== 'auto' && !mode.ranges.some((range) => range === next.range)) {
              return appError('invalid_setting', 'Select a supported range for this mode.');
            }
          }
          const problem=virtualSettingProblem(device,next);
          if(problem)return appError('invalid_setting',problem);
          changeSetting(device, next);
          showDevice(device, action.channel);
          return ok(device.id, device.model + ' · ' + action.channel, { setting: next });
        } else if (action.type === 'device.scope') {
          if (device.kind !== 'scope') return appError('invalid_setting', 'Scope configuration requires an oscilloscope.');
          const { channel, enabled, verticalScale, ...patch } = action.patch;
          const channels = deviceChannels(device);
          if ((channel && !channels.includes(channel)) || (patch.triggerSource && !channels.includes(patch.triggerSource))) {
            return appError('invalid_setting', 'This oscilloscope does not support that channel.');
          }
          if ((patch.scale !== undefined && !timebaseOptions.includes(patch.scale))
            || (verticalScale !== undefined && !verticalScaleOptions.includes(verticalScale))) {
            return appError('invalid_setting', 'Select a timebase or vertical scale from the supported options.');
          }
          const current = scopeForDevice(device, scopeSettings[device.id]);
          const index = channel ? Number(channel.slice(2)) - 1 : -1;
          const next = { ...current, ...patch, channels: [...current.channels], verticalScale: [...current.verticalScale] };
          if (enabled !== undefined) next.channels[index] = enabled;
          if (verticalScale !== undefined) next.verticalScale[index] = verticalScale;
          const problem=scopeProblem(device,next);
          if(problem)return appError('invalid_setting',problem);
          changeScope(device, next);
        } else if (action.type === 'device.panel') {
          const layout = resolvePanelLayout(device.kind, device.panelLayout);
          const view = { ...device.panelAppearance, display: action.display === null ? undefined : action.display ?? device.panelAppearance?.display };
          changePanel(device.id, { panelAppearance: view,
            panelLayout: resolvePanelLayout(device.kind, { ...layout, order: action.order ?? layout.order,
              hidden: action.hidden ?? layout.hidden, compact: action.compact ?? layout.compact }),
          });
        } else if (action.type === 'device.command') {
          if (!sendCommand) return appError('simulation_off', 'Turn on the simulation in the interface.');
          showDevice(device);
          showTerminal(device.id);
          return sendCommand(device, action.command).then((reply) => reply.supported && !reply.error
            ? ok(device.id, device.model, { reply })
            : { ...appError('command_failed', reply.response), details: { reply } });
        }
        showDevice(device);
        return ok(device.id, action.type === 'device.profile' ? action.profile.model : device.model);
      }
      case 'workbench.add': return ok(addWorkbench(action.name, follow), action.name);
      case 'workbench.configure':
      case 'widget.add':
      case 'widget.update':
      case 'widget.remove':
      case 'recording.start': {
        const bench = workbenches.find(({ id }) => id === action.id);
        if (!bench) return missing('workbench');
        const stale = staleRevision(action.revision, benchRevision(bench));
        if (stale) return stale;
        const available = project(workbenchUsage.get(bench.id)?.selected ?? noDevices);
        const checkSource = (type: WidgetType, source: WidgetSource) => available.some((device) =>
          device.id === source.deviceId && supported(type, device) && resolveField(type, device, source));
        let widgetId: string | undefined;
        if (action.type === 'workbench.configure') {
          if (action.deviceIds?.some((id) => !devices.some((device) => device.id === id))) return missing('device');
          if (action.deviceIds !== undefined) chooseWorkbenchDevices(action.deviceIds ? [...new Set(action.deviceIds)] : undefined, bench.id);
          const name = action.name;
          if (name !== undefined) setWorkbenchName(bench.id, name);
        } else if (action.type === 'recording.start') {
          const stale = staleRevision(action.recordingRevision, revisionFor('recording', recordingState));
          if (stale) return stale;
          if (recordingState) return appError('busy', 'A recording is already running.');
          const measurable = available.filter((device) => supported('trend', device));
          if (!analysisSources(measurable).length) return appError('invalid_source', 'Select at least one device with a measurable source.');
          if (!simulationEnabled && !measurable.some(d => (!state.workbenchStatus || state.workbenchStatus(d.id).connected) && hasPhysicalValues(samples.at(-1), d.id)))
            return appError('invalid_source', 'No current instrument reading. Read settings or acquire a frame before recording.');
          if (!startRecording(labelForWorkbench(bench), bench.id, measurable)) return appError('busy', 'A recording is already running.');
        } else if (action.type === 'widget.add') {
          if (action.source && !checkSource(action.widgetType, action.source)) return appError('invalid_source', 'Select a compatible device source in this workbench.');
          widgetId = addWidget(action.widgetType, bench.id, action.source, false);
        } else {
          const layout = workbenchLayout(bench);
          const widget = layout.find(({ id }) => id === action.widgetId);
          if (!widget) return missing('widget');
          if (action.type === 'widget.remove') {
            removeWidget(widget.id, bench.id);
          } else {
            const { rect, source, secondarySource, commandDeviceId, math, ...patch } = action.patch;
            if (patch.analysis?.source.startsWith('saved:') && !allRecords.some(record =>
              'saved:' + record.id === patch.analysis?.source && record.kind === 'table' && recordEnvironment(record) === environment))
              return appError('invalid_source', 'Select a recording from the current environment.');
            if ([source, secondarySource].some((input) => input && !checkSource(widget.type, input))
              || (commandDeviceId && !available.some(({ id }) => id === commandDeviceId))) {
              return appError('invalid_source', 'Select a compatible device source in this workbench.');
            }
            if (rect && (rect.width < widgetTypes[widget.type].minWidth || rect.height < widgetTypes[widget.type].minHeight || rect.y > 1000 || rect.height > 100)) {
              return appError('invalid_layout', 'Use the widget’s minimum size, a height of at most 100 grid rows and a starting row between 0 and 1000.');
            }
            // 与工作台的数学来源选择器保持一致，尤其不能把整组波形当作单条曲线读取。
            const validWidgetInput = (id: string, channel?: string) => {
              const input = layout.find((item) => item.id === id);
              if (!input || input === widget) return false;
              if (isAnalysisWidget(input.type)) return true;
              if (input.type === 'math') return !channel && layout.indexOf(input) < layout.indexOf(widget)
                && producesMathSeries(input.math?.operation);
              if (input.type !== 'waveform' || !input.source || !channel) return false;
              const device = available.find((item) => item.id === input.source?.deviceId);
              return !!device && supported('waveform', device) && waveformChannels(device, input.source).includes(channel);
            };
            if (math && (widget.type !== 'math' || [math.first, math.second, math.third, math.fourth, math.temperature].some((input) => input && (
              'recordId' in input ? !allRecords.some((record) => record.id === input.recordId && record.kind === 'table' && recordEnvironment(record) === environment
                && Number.isInteger(input.column) && input.column >= 0 && input.column < record.table.columns.length)
              : 'widgetId' in input ? !validWidgetInput(input.widgetId, input.channel)
                : !checkSource(input.device.field === 'waveform' ? 'spectrum' : 'trend', input.device))))) {
              return appError('invalid_source', 'Select valid math inputs from this workbench.');
            }
            updateWidgets((current) => {
              const updated = current.map((item) => item.id === widget.id ? { ...item, ...patch,
                ...(source !== undefined ? { source: source ?? undefined } : {}),
                ...(secondarySource !== undefined ? { secondarySource: secondarySource ?? undefined } : {}),
                ...(commandDeviceId !== undefined ? { commandDeviceId: commandDeviceId ?? undefined } : {}), ...(math ? { math } : {}),
              } : item);
              return rect ? placeWidget(updated, widget.id, rect) : updated;
            }, bench.id);
            widgetId = widget.id;
          }
        }
        showWorkbench(bench.id, widgetId);
        return ok(bench.id, labelForWorkbench(bench), { widgetId });
      }
      case 'recording.stop': {
        const stale = staleRevision(action.revision, revisionFor('recording', recordingState));
        if (stale) return stale;
        if (recordingState?.id !== action.id) return missing('active recording');
        stopRecording(t);
        if (workbenches.some(({ id }) => id === action.id)) showWorkbench(action.id);
        return ok(action.id);
      }
      case 'workflow.add': {
        if (!simulationEnabled && !desktop) return appError('simulation_off', 'AI editing is limited to the simulation preview.');
        let flow: Workflow;
        try {
          const draft = prepareWorkflow({ template: action.template, workflow: action.workflow, name: action.name },
            workflowDevices, extensions, language);
          if (action.workflow && !draft.valid) return { ...appError('workflow_invalid', 'Fix draft issues before saving.'), details: { issues: draft.issues } };
          // “新建”永远不使用外部提供的 ID 覆盖已保存的流程。
          flow = action.workflow ? { ...draft.workflow, id: makeId() } : draft.workflow;
        } catch (error) {
          return appError('invalid_workflow', error instanceof Error ? error.message : 'Invalid workflow draft.');
        }
        saveWorkflow(flow);
        showWorkflow(flow.id);
        return ok(flow.id, flow.name || t(flow.template ?? '未命名工作流'));
      }
      case 'workflow.update':
      case 'workflow.start':
      case 'workflow.control': {
        if (!simulationEnabled && (!desktop || action.type==='workflow.start')) return appError('simulation_off', 'Use the desktop execution service for real instruments.');
        const flow = workflows.find(({ id }) => id === action.id);
        if (!flow) return missing('workflow');
        const running = session?.run.status === 'running';
        if (running && session.run.physical && (!desktop || action.type!=='workflow.control')) return appError('busy', 'A hardware workflow is running.');
        const stale = staleRevision(action.revision, action.type === 'workflow.control' ? revisionFor('run', runState) : flowRevision(flow));
        if (stale) return stale;
        if (action.type === 'workflow.update') {
          if (running && session?.flowId === flow.id) return appError('busy', 'Stop the running workflow before editing it.');
          if (action.workflow.id !== flow.id || action.workflow.nodes.length > 200 || action.workflow.edges.length > 500) {
            return appError('invalid_workflow', 'Keep the original workflow ID and use up to 200 nodes and 500 edges per edit.');
          }
          saveWorkflow(restoreWorkflow(action.workflow as StoredWorkflow));
        } else if (action.type === 'workflow.start') {
          const staleRun = staleRevision(action.runRevision, revisionFor('run', runState));
          if (staleRun) return staleRun;
          if (running) return appError('busy', 'Another workflow is running.');
          const issue = workflowRunIssue(flow, workflowDevices);
          if (issue) {
            showWorkflow(flow.id, issue.node);
            return { ...appError('workflow_invalid', t(issue.reason)), details: { nodeId: issue.node, reason: issue.reason } };
          }
          if (!workflowSession.start(flow, action.debug, 'ai')) return appError('busy', 'The workflow could not start. Read the current run and retry.');
        } else {
          if (!running || session?.flowId !== flow.id) return missing('active workflow');
          if (action.control === 'stop') void workflowSession.stop();
          else {
            if (!session.run.paused) return appError('not_paused', 'The workflow is not paused at a breakpoint.');
            workflowSession.resume(action.control === 'step');
          }
        }
        showWorkflow(flow.id, undefined, false, true);
        return ok(flow.id, flow.name || t(flow.template ?? '未命名工作流'));
      }
      case 'settings.update':
      case 'settings.chart': {
        const stale = staleRevision(action.revision, revisionFor('settings', [appearanceSettings, settingsState]));
        if (stale) return stale;
        if (action.type === 'settings.chart') chartStyles.update(action.key, action.style);
        else {
          const { theme, themeId, language, buttonSound } = action;
          if (themeId && ((theme && theme !== 'custom') || !appearanceSettings.savedThemes?.some(({ id }) => id === themeId))) return missing('saved theme');
          setAppearanceSettings((current) => {
            const next = themeId || theme ? chooseTheme(current, theme ?? 'custom', themeId) : current;
            return { ...next, language: language ?? current.language };
          });
          if (buttonSound !== undefined) setButtonSound(buttonSound);
        }
        return ok();
      }
      case 'plugin.enable': {
        const entry = extensions.find(({ manifest }) => manifest.id === action.id);
        if (!entry) return missing('plugin');
        const stale = staleRevision(action.revision, revisionFor('plugin:' + action.id, [entry.manifest, entry.enabled]));
        if (stale) return stale;
        setExtensionEnabled(action.id, action.enabled);
        showPage('plugins');
        return ok(action.id, entry.manifest.name);
      }
    }
  }
  return { read, apply };
}

