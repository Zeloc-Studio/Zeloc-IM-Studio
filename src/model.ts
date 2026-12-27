import type { MessageKey, UiMessage } from './i18n';
import type { WorkbenchWidget } from './workbench';
import type { InstrumentAppearance } from './appearance';
import type { DevicePanelLayout } from './devicePanelLayout';
import type { PhysicalMeterControls } from './physicalMeterControls';

export type Kind = 'dmm' | 'supply' | 'scope' | 'generator' | 'generic';
export type Transport = 'LAN' | 'USB' | 'RS-232' | 'GPIB';
export const visaBackends = ['system', 'pyvisa-py', 'pyvisa-ivi'] as const;
export type VisaBackend = typeof visaBackends[number];
export const iviLogicalNamePattern = /^[A-Za-z0-9_.-][A-Za-z0-9_. -]{0,127}$/;
const genericIviClasses = [
  'IviACPwr', 'IviSwtch', 'IviPwrMeter', 'IviSpecAn', 'IviRFSigGen', 'IviCounter',
  'IviDownconverter', 'IviUpconverter', 'IviDigitizer',
] as const;
export const iviClasses = ['IviDmm', 'IviScope', 'IviFgen', 'IviDCPwr', ...genericIviClasses] as const;
export type IviClass = typeof iviClasses[number];
// 编辑、迁移、诊断共用分类，避免把其他类驱动套到专用面板。
export const iviClassesForKind: Record<Kind, readonly IviClass[]> = {
  dmm: ['IviDmm'], scope: ['IviScope'], generator: ['IviFgen'], supply: ['IviDCPwr'], generic: genericIviClasses,
};
export const iviClassLabels: Record<IviClass, MessageKey> = {
  IviDmm: '数字万用表', IviScope: '示波器', IviFgen: '函数发生器', IviDCPwr: '直流电源',
  IviACPwr: '交流电源', IviSwtch: '开关矩阵', IviPwrMeter: '功率计', IviSpecAn: '频谱分析仪',
  IviRFSigGen: '射频信号源', IviCounter: '计数器', IviDownconverter: '下变频器',
  IviUpconverter: '上变频器', IviDigitizer: '数字化仪',
};
export const autoIviDmm6500 = '@dmm6500';
export type Page = 'workspace' | 'devices' | 'workflow' | 'instruments' | 'records' | 'plugins';

export type CommandSet = { mode: 'auto' | 'generic' | 'custom' } | { mode: 'catalog'; profileId: string };
export const identityQueryPattern = /^(?:\*|:)?[a-z][a-z0-9_]*(?::[a-z][a-z0-9_]*)*\?$/i;

export type SerialConnection = {
  transport: 'RS-232';
  port: string;
  baudRate: number;
  dataBits: number;
  parity: 'none' | 'even' | 'odd' | 'mark' | 'space';
  stopBits: number;
  flowControl: 'none' | 'rts-cts' | 'xon-xoff' | 'dtr-high' | 'dtr-dsr';
  terminator: 'lf' | 'cr' | 'crlf' | 'none';
};

export type ConnectionConfig =
  | { transport: 'LAN'; protocol: 'tcp' | 'vxi11' | 'hislip'; host: string; port: number; instrument: string;
    visaBackend?: VisaBackend; visaBoard?: number }
  | SerialConnection
  | { transport: 'USB'; protocol: 'usbtmc' | 'raw'; resource: string; visaBackend?: VisaBackend }
  | { transport: 'GPIB'; board: number; primary: number; secondary?: number; visaBackend?: VisaBackend };

export const outputLimits = {
  supply: { voltage: 30, current: 3 },
  generator: { frequency: 1000, amplitude: 20, offset: 10, phase: 360 },
};
export const scopeVerticalDivisions = 8;

export interface Device {
  id: string;
  model: string;
  vendor: string;
  kind: Kind;
  transport: Transport;
  address: string;
  webUiUrl?: string;
  identity: string;
  identityQuery?: string | null;
  adapter?: import('./adapterCore').Adapter;
  meterControls?: PhysicalMeterControls;
  channelCount?: number;
  iviLogicalName?: string;
  iviClass?: IviClass;
  commands: CommandDefinition[];
  photo?: string;
  panelAppearance?: InstrumentAppearance;
  panelLayout?: DevicePanelLayout;
  catalogId?: string;
  commandSet?: CommandSet;
  connection?: ConnectionConfig;
}

export interface CommandDefinition {
  command: string;
  response: string;
}

export interface Reading {
  voltage: number;
  reference: number;
  current: number;
  frequency: number;
  time: number;
}

export type MetricId = keyof Omit<Reading, 'time'>;
export interface Workbench {
  id: string;
  number: number;
  name?: string;
  // Undefined keeps the legacy behavior of including all registered devices.
  deviceIds?: string[];
  metrics?: MetricId[];
  widgets?: WorkbenchWidget[];
  analysisWidgetsMigrated?: boolean;
  statisticsWidgetMigrated?: boolean;
  commandWidgetMigrated?: boolean;
  mathWidgetsMigrated?: boolean;
  sequence?: SequencePlan;
}

export interface SequenceStep {
  id: string;
  deviceId: string;
  command: string;
  delay: number;
}

export interface SequencePlan {
  steps: SequenceStep[];
  repeat: number;
  stopOnError: boolean;
  sweep?: { start: number; end: number; count: number };
}

export const defaultMetrics: MetricId[] = ['voltage', 'current', 'frequency'];
export type EventLevel = 'info' | 'ok' | 'command' | 'warning' | 'error';
export type EventChannel = 'app' | 'instrument' | 'ui' | 'workflow';
export type EventContext = {
  mode?: 'simulation' | 'physical';
  modelHint?: string;
  operation?: 'start' | 'stop' | 'connect' | 'disconnect' | 'diagnostics' | 'query' | 'write' | 'read' |
    'navigate' | 'open' | 'close' | 'change' | 'import' | 'export' | 'delete' | 'run' | 'error';
  page?: Page | 'settings';
  elapsedMs?: number;
  reason?: 'timeout' | 'disconnected' | 'driver' | 'invalid-config' | 'unsupported' | 'failed';
  errorKind?: 'Error' | 'TypeError' | 'RangeError' | 'ReferenceError' | 'SyntaxError' | 'URIError' | 'EvalError' |
    'AbortError' | 'NetworkError' | 'TimeoutError' | 'other';
};
export interface BenchEvent {
  id: string;
  time: number;
  source: string | UiMessage;
  deviceId?: string;
  transport?: Transport;
  channel?: EventChannel;
  context?: EventContext;
  level: EventLevel;
  message: string | UiMessage;
}

export interface Recording {
  id: string;
  name: string;
  started: number;
  readings: Reading[];
}

export const kindLabel: Record<Kind, MessageKey> = {
  dmm: '数字万用表',
  supply: '直流电源',
  scope: '数字示波器',
  generator: '任意波形发生器',
  generic: '通用仪器',
};

// 历史命令库用这些 ID 定位 builtin:*，旧记录也引用原型号。此表不再决定首次启动的设备列表。
export const devices: Device[] = [
  { id: 'agilent', model: '34401A', vendor: 'Agilent', kind: 'dmm', transport: 'RS-232', address: 'COM3', identity: 'HEWLETT-PACKARD,34401A,0,11-5-3', commands: [] },
  { id: 'keithley', model: 'DMM6500', vendor: 'Keithley', kind: 'dmm', transport: 'USB', address: 'USBTMC', identity: 'KEITHLEY INSTRUMENTS,MODEL DMM6500,SIM-6500,1.7', commands: [] },
  { id: 'supply', model: '2231A-30-3', vendor: 'Keithley', kind: 'supply', transport: 'RS-232', address: 'COM4', identity: 'KEITHLEY INSTRUMENTS,2231A-30-3,SIM-2231,1.0', commands: [] },
  { id: 'scope', model: 'SDS1204X HD', vendor: 'SIGLENT', kind: 'scope', transport: 'LAN', address: '192.168.1.120:5025', identity: 'Siglent Technologies,SDS1204X HD,SIM-1204,1.1', commands: [] },
  { id: 'generator', model: 'SDG1024X Plus', vendor: 'SIGLENT', kind: 'generator', transport: 'LAN', address: '192.168.1.124:5025', identity: 'Siglent Technologies,SDG1024X Plus,SIM-1024,1.0', commands: [] },
];

export const metricDefinitions: Record<MetricId, { label: MessageKey; unit: string; deviceId: string; channel?: string; precision: number }> = {
  voltage: { label: '直流电压', unit: 'V', deviceId: 'keithley', precision: 5 },
  current: { label: '输出电流', unit: 'A', deviceId: 'supply', channel: 'CH1', precision: 4 },
  frequency: { label: '信号频率', unit: 'kHz', deviceId: 'generator', channel: 'CH1', precision: 3 },
  reference: { label: '参考电压', unit: 'V', deviceId: 'agilent', precision: 5 },
};

const timeFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
export function timeLabel(time: number) { return timeFormat.format(time); }

export function makeEvent(source: BenchEvent['source'], level: EventLevel, message: BenchEvent['message']): BenchEvent {
  return { id: makeId(), time: Date.now(), source, level, message };
}

export function makeId() {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function downloadFile(name: string, contents: string, type = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
