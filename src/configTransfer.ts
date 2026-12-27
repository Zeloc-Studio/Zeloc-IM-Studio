import {links} from './workflowCommunication';
import { actionSchema } from './workflowActions';
import { channelLimit } from './deviceChannels';
import { z } from 'zod';
import { analysisViews, defaultAnalysis } from './analysis';
import { connectionAddress, supportsIviProfile, transports, validConnection } from './connection';
import { measurements, waves } from './instrumentSettings';
import type { DeviceSetting, ScopeSettings } from './instrumentSettings';
import { autoIviDmm6500, iviClasses, identityQueryPattern, iviLogicalNamePattern, kindLabel, makeId, visaBackends } from './model';
import type { Device, Workbench } from './model';
import { mathOperations } from './mathData';
import type { MathInput } from './mathData';
import { spectrumWindows } from './spectrum';
import { gridColumns, liveColumnKey, widgetTypes, type WorkbenchWidget } from './workbench';
import { bodeTemplate, ivTemplate, restoreWorkflow } from './workflow';
import type { NodeData, StoredWorkflow, Workflow } from './workflow';
import { mathModes } from './workflowMath';
import type { ChartStyle } from './chartTrace';
import type { CatalogProfile } from './catalog';
import { devicePhotoLimit, devicePhotoPattern } from './devicePhoto';
import { isInstrumentAppearance } from './themes';
import type { InstrumentAppearance } from './appearance';
import { panelSections, panelSizeLimits } from './devicePanelLayout';
import type { PanelSection } from './devicePanelLayout';
import { adapterSchema, fitsAdapter } from './adapterCore';
import { physicalMeterControlsSchema } from './physicalMeterControls';
import { validatedInstrumentWebUrl } from './instrumentIdentity';

const string = z.string();
const id = string.min(1).refine((value) => !['__proto__', 'constructor', 'prototype'].includes(value));
const number = z.number();
const draftNumber = number.nullable();
const bool = z.boolean();
const choice = <T extends string>(values: readonly T[]) => z.enum(values);
const command = z.object({ command: string, response: string });
const scope = z.object({ channels: z.array(bool).min(1).max(4), verticalScale: z.array(number.positive()).min(1).max(4),
  source: z.object({ id, channel: z.enum(['CH1', 'CH2']) }).optional(),
  slope: string.optional(), acquisition: string.optional(),
  inputs: z.array(z.object({ coupling: string.optional(), impedance: string.optional(), bandwidth: string.optional(),
    probe: number.positive().optional(), invert: bool.optional(), offset: number.optional() })).max(4).optional(),
  scale: number.positive(), trigger: string, triggerSource: z.string().regex(/^CH[1-4]$/) })
  .refine(value => value.channels.length === value.verticalScale.length && Number(value.triggerSource.slice(2)) <= value.channels.length);
const channel = z.object({ voltage: number, limit: number, output: bool, frequency: number, amplitude: number,
  generator: z.object({
    shape: z.enum(['RAMP', 'PULSE', 'NOISE', 'DC', 'ARB']).optional(),
    load: z.union([z.literal('HZ'), number.positive()]).optional(), polarity: z.enum(['NOR', 'INVT']).optional(),
    duty: number.optional(), symmetry: number.optional(), width: number.optional(), rise: number.optional(), fall: number.optional(),
    stdev: number.optional(), bandEnabled: bool.optional(), bandwidth: number.optional(),
    arb: z.object({ name: string.max(64), samples: z.array(number.min(-1).max(1)).min(24).max(16384) }).optional(),
  }).optional(),
  wave: choice(waves), offset: number.optional(), phase: number.optional(), mode: choice(Object.keys(measurements)),
  range: z.union([number.positive(), z.literal('auto')]), channel: z.string().regex(/^CH[1-4]$/), nplc: number.positive().optional(), autoZero: bool.optional(),
  inputImpedance: z.enum(['auto', '10M']).optional() });
const visaBackend = z.enum(visaBackends).optional();
const connection = z.discriminatedUnion('transport', [
  z.object({ transport: z.literal('LAN'), protocol: z.enum(['tcp', 'vxi11', 'hislip']), host: string, port: number, instrument: string,
    visaBackend, visaBoard: number.optional() }),
  z.object({ transport: z.literal('RS-232'), port: string, baudRate: number, dataBits: number, stopBits: number,
    parity: z.enum(['none', 'even', 'odd', 'mark', 'space']), flowControl: z.enum(['none', 'rts-cts', 'xon-xoff', 'dtr-high', 'dtr-dsr']), terminator: z.enum(['lf', 'cr', 'crlf', 'none']) }),
  z.object({ transport: z.literal('USB'), protocol: z.enum(['usbtmc', 'raw']), resource: string, visaBackend }),
  z.object({ transport: z.literal('GPIB'), board: number, primary: number, secondary: number.optional(), visaBackend }),
]).refine(validConnection);
const panelSection = choice(Object.keys(panelSections) as PanelSection[]);
const panelSizes = z.partialRecord(panelSection, z.object({
  width: number.int().min(panelSizeLimits.minColumns).max(panelSizeLimits.columns).optional(),
  height: number.int().min(panelSizeLimits.minHeight).max(panelSizeLimits.maxHeight).optional(),
}));
const profile = z.object({ id, model: string.min(1), vendor: string.min(1), kind: choice(Object.keys(kindLabel) as Device['kind'][]), transport: choice(transports),
  address: string.min(1), identity: string, identityQuery: z.union([z.string().regex(identityQueryPattern).max(128), z.null()]).optional(),
  webUiUrl: string.refine((value) => Boolean(validatedInstrumentWebUrl(value))).optional(),
  commands: z.array(command), catalogId: string.optional(), connection: connection.optional(),
  channelCount: z.number().int().min(1).max(4).optional(),
  adapter: adapterSchema.optional(),
  meterControls: physicalMeterControlsSchema.optional(),
  iviClass: z.enum(iviClasses).optional(),
  iviLogicalName: z.union([z.literal(autoIviDmm6500), z.string().regex(iviLogicalNamePattern)]).optional(),
  photo: string.max(devicePhotoLimit).regex(devicePhotoPattern).optional(),
  panelAppearance: z.looseObject({}).refine(isInstrumentAppearance).transform((value) => value as InstrumentAppearance).optional(),
  panelLayout: z.object({ order: z.array(panelSection), hidden: z.array(panelSection), compact: bool, sizes: panelSizes.optional() }).optional(),
  commandSet: z.union([z.object({ mode: z.enum(['auto', 'generic', 'custom']) }), z.object({ mode: z.literal('catalog'), profileId: id })]).optional(),
}).refine((device) => !device.connection || device.transport === device.connection.transport)
  .refine(device => !device.channelCount || device.channelCount <= channelLimit(device.kind), { path: ['channelCount'] })
  .refine((device) => !device.adapter || (fitsAdapter(device.adapter, device) && !device.meterControls), { path: ['adapter'] })
  .refine((device) => supportsIviProfile(device), { path: ['iviLogicalName'] });

const source = z.object({ deviceId: id, field: string.min(1), channel: string.optional() });
const liveColumn = z.tuple([id, string.min(1), string.nullable()]);
const mathInput = z.union([z.object({ widgetId: id, channel: string.optional() }), z.object({ device: source }),
  z.object({ recordId: id, column: number.int().nonnegative() })]);
const spectrumWindow = choice(Object.keys(spectrumWindows) as (keyof typeof spectrumWindows)[]);
const analysis = z.object({ source: string, view: choice(Object.keys(analysisViews) as (keyof typeof analysisViews)[]), operation: z.enum(['trend', 'difference', 'ratio']).optional(),
  column: number.int().nonnegative(), second: number.int().nonnegative(), filter: string, windowSize: number,
  from: string, to: string, lower: string, upper: string, temperatureColumn: number.int().nonnegative(), referenceTemperature: number,
  temperatureSourceKey: string.min(1).optional(), comparisonColumns: z.array(string.min(1)).max(3).optional(),
  fft: z.object({ size: number.int().min(0).max(8192), window: spectrumWindow, removeDc: bool, maximumHz: string.optional() }).optional(),
  temperatureCoefficient: number, temperatureShift: number.int(), overlays: z.array(z.object({ id, operation: z.enum(['trend', 'difference', 'ratio']),
    first: number, second: number, filter: z.enum(['raw', 'average', 'outliers']), window: number })),
}).partial().transform((value) => ({ ...defaultAnalysis, ...value }));
const math = z.object({
  formula: z.object({ expression: string.max(1024), parameters: string.max(512), unit: string.max(20) }).optional(),
  operation: choice(Object.keys(mathOperations) as (keyof typeof mathOperations)[]), first: mathInput.optional(), second: mathInput.optional(), third: mathInput.optional(),
  fourth: mathInput.optional(), alignment: z.enum(['auto', 'elapsed', 'index']).optional(),
  independentScale: bool.optional(), hiddenChannels: z.array(number.int().min(0).max(3)).max(4).optional(),
  size: number.int().min(0).max(8192).optional(), window: spectrumWindow.optional(), removeDc: bool.optional(), maximumHz: string.optional(),
  width: number.optional(), lower: string.optional(), upper: string.optional(), referenceTemperature: number.optional(), temperatureCoefficient: number.optional(),
  temperatureShift: number.optional(), from: string.optional(), to: string.optional(), filter: z.enum(['average', 'outliers', 'temperature']).optional(),
  temperature: mathInput.optional() });
const rect = z.object({ x: number.int().min(0), y: number.int().min(0), width: number.int().positive(), height: number.int().positive() })
  .refine(({ x, width }) => x + width <= gridColumns);
const widget = z.object({ id, type: choice(Object.keys(widgetTypes)), rect, title: string.optional(), source: source.optional(),
  secondarySource: source.optional(),
  analysis: analysis.optional(), math: math.optional(), previousSpectrumId: id.optional(), commandDeviceId: id.optional(),
  commandShortcuts: z.array(z.object({ deviceId: id, command: string })).optional(), view: z.enum(['trend', 'analysis', 'spectrum', 'waveform']).optional(),
  spectrum: z.array(z.object({ id, source: source.optional(), fromCurve: bool.optional(), window: spectrumWindow, removeDc: bool })).optional(),
  spectrumEnabled: bool.optional(), curveSpectrum: z.object({ layout: z.enum(['overlay', 'below']), size: number, window: spectrumWindow, removeDc: bool }).optional(),
  spectrumMaximumHz: string.optional() });
const layout = z.object({ id, number: number.int().positive(), name: string.trim().optional(), widgets: z.array(widget), deviceIds: z.array(id).optional(),
  analysisWidgetsMigrated: bool.optional(), statisticsWidgetMigrated: bool.optional(), commandWidgetMigrated: bool.optional(), mathWidgetsMigrated: bool.optional(),
}).refine(({ widgets, deviceIds }) => new Set(widgets.map((item) => item.id)).size === widgets.length
  && (!deviceIds || new Set(deviceIds).size === deviceIds.length));

export const workflowNodeSchema = z.discriminatedUnion('kind', [
  actionSchema,
  z.object({ kind: z.literal('parameter'), name: string.max(80), value: draftNumber, min: draftNumber, max: draftNumber, unit: string.max(20) }),
  z.object({ kind: z.literal('replay'), recordId: string, column: number.int().nonnegative() }),
  z.object({ kind: z.literal('filter'), operation: z.enum(['mean', 'median']), size: draftNumber }),
  z.object({ kind: z.literal('combine'), operation: z.enum(['add','subtract','multiply','divide','and','or']) }),
  z.object({ kind: z.literal('summary'), sourceId: string, operation: z.enum(['mean','min','max','span','bandwidth']) }),
  z.object({ kind: z.literal('publish'), mode: z.enum(['number','samples','boolean','waveform']), name: string.max(80) }),
  z.object({ kind: z.enum(['start', 'end', 'save', 'nextPoint']) }),
  z.object({ kind: z.literal('branch'), verdict: bool.optional() }),
  z.object({ kind: z.literal('response'), output: z.enum(['gain','phase','frequency']).optional(), explicit: bool.optional() }),
  z.object({ kind: z.literal('output'), device: string, channel: string, voltage: draftNumber, limit: draftNumber, enabled: bool,
    configureOnly: bool.optional(), useInput: bool.optional() }),
  z.object({ kind: z.literal('switchOutput'), device: string, channel: string, enabled: bool }),
  z.object({ kind: z.literal('wait'), ms: draftNumber }),
  z.object({ kind: z.literal('measure'), device: string, source: string, channel: string, seconds: draftNumber, interval: draftNumber,
    mode: choice(Object.keys(measurements)).optional(), single: bool.optional(), loadOhms: draftNumber.optional() }),
  z.object({ kind: z.literal('check'), conditionOnly: bool.optional(), test: z.enum(['range','tolerance','greater','less']).optional(), min: draftNumber, max: draftNumber, explicit: bool.optional() }),
  z.object({ kind: z.literal('frequency'), start: draftNumber, stop: draftNumber, points: draftNumber, spacing: z.enum(['log', 'linear']) }),
  z.object({ kind: z.literal('iterate'), sequence: z.enum(['count', 'list', 'linear', 'log']), start: draftNumber, stop: draftNumber,
    points: draftNumber, list: string.max(4000), unit: string.max(20) }),
  z.object({ kind: z.literal('statistics'), operation: z.enum(['mean', 'min', 'max', 'rms', 'span', 'peak', 'deviation']) }),
  z.object({ kind: z.literal('log'), text: string.max(256) }),
  z.object({ kind: z.literal('generator'), device: string, channel: string, enabled: bool, frequencyMode: z.enum(['fixed', 'scan']),
    frequency: draftNumber, amplitude: draftNumber, wave: choice(waves), configureOnly: bool.optional(), useInput: bool.optional() }),
  z.object({ kind: z.literal('capture'), device: string, generator: string, channel: string, input: string, output: string }),
  z.object({ kind: z.literal('rcModel'), cutoff: draftNumber }),
  z.object({ kind: z.literal('math'), mode: z.enum(mathModes), expression: string.max(1024), phase: string.max(1024),
    parameters: string.max(512), unit: string.max(20), legacyScope: z.literal(true).optional() }),
  z.object({ kind: z.literal('sweep'), device: string, generator: string, channel: string, input: string, output: string,
    start: draftNumber, stop: draftNumber, points: draftNumber, cutoff: draftNumber, amplitude: draftNumber, settle: draftNumber }),
  z.object({ kind: z.literal('fft'), mode: z.enum(['waveform','samples']).optional(), output: z.enum(['frequency','amplitude']).optional(), channel: z.enum(['reference', 'response']), explicit: bool.optional() }),
  z.object({ kind: z.literal('scpi'), device: string, command: string, link:z.enum(links).optional(),
    body:z.string().max(16384).optional(),channelName:z.string().max(256).optional(),
    decode:z.enum(['text','number','list','byte','i16le','i16be','f32le','f32be']).optional(),
    unit:z.string().max(24).optional(),field:z.number().optional(),timeoutMs:z.number().optional(),
    receive:z.boolean().optional(),mock:z.string().max(4096).optional(),intervalMs:z.number().optional(),useValue:z.boolean().optional() }),
]);
const workflow = z.object({ version: z.literal(1), id, timeoutSeconds: draftNumber.optional(), stopOnFailure: bool.optional(), name: string.optional(), template: z.enum(['电源电压趋势', 'RC 低通波特图', ivTemplate, bodeTemplate, '电压稳定性']).optional(),
  simulation: z.object({ rcCutoffHz: draftNumber }).optional(),
  nodes: z.array(z.object({ id, position: z.object({ x: number, y: number }), data: workflowNodeSchema, reverse: bool.optional(), title: string.optional(),
    group: string.max(40).optional(), breakpoint: bool.optional() })),
  edges: z.array(z.object({ id, source: id, target: id, sourceHandle: string.nullish(), targetHandle: string.nullish() })),
}).refine(({ nodes, edges }) => {
  const ids = new Set(nodes.map((item) => item.id));
  return ids.size === nodes.length && new Set(edges.map((item) => item.id)).size === edges.length
    && nodes.filter(({ data }) => data.kind === 'start').length === 1 && nodes.filter(({ data }) => data.kind === 'end').length === 1
    && edges.every((edge) => ids.has(edge.source) && ids.has(edge.target));
});
export { channel as channelConfigSchema, scope as scopeConfigSchema, widget as widgetConfigSchema, workflow as workflowConfigSchema, profile as deviceConfigSchema };
const styles = z.record(id, z.object({ render: z.enum(['vector', 'points']).optional(), sinc: bool.optional(), mask: bool.optional() }));
const deviceConfig = z.object({ device: profile, channels: z.record(z.string().regex(/^CH[1-4]$/), channel).optional(),
  scope: scope.optional(), selectedChannel: z.string().regex(/^CH[1-4]$/).optional() });
const commandProfile = z.object({ id, source: z.literal('user'), name: string.min(1), model: string.optional(), vendor: string.optional(),
  kind: choice(Object.keys(kindLabel) as CatalogProfile['kind'][]), aliases: z.array(z.tuple([string, string])), connection: z.record(id, z.array(string)),
  commands: z.array(z.union([z.tuple([string, string]), z.tuple([string, string, number])])), replies: z.array(command).optional() });
const commandProfiles = z.array(commandProfile).optional();

export function restoreCustomCatalog(saved: unknown): CatalogProfile[] {
  if (!Array.isArray(saved)) return [];
  const profiles = new Map<string, CatalogProfile>();
  for (const item of saved) {
    const value = commandProfile.safeParse(item);
    if (value.success && !profiles.has(value.data.id)) profiles.set(value.data.id, value.data);
  }
  return [...profiles.values()];
}

const data = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('workbench'), workbench: layout, devices: z.array(deviceConfig), styles: styles.optional(), commandProfiles }),
  z.object({ kind: z.literal('device'), devices: z.array(deviceConfig).min(1), styles: styles.optional(), commandProfiles }),
  z.object({ kind: z.literal('workflow'), workflow, devices: z.array(deviceConfig), commandProfiles }),
]);
const bundle = z.object({ format: z.literal('labdeck.config'), version: z.literal(1), data });

type Styled = { styles?: Record<string, Partial<ChartStyle>> };
export type DeviceConfig = { device: Device; channels?: Record<string, DeviceSetting>; scope?: ScopeSettings; selectedChannel?: string };
export type LabConfig = { devices: DeviceConfig[]; commandProfiles?: CatalogProfile[] } & (
  ({ kind: 'workbench'; workbench: Workbench } & Styled) | ({ kind: 'device' } & Styled) | { kind: 'workflow'; workflow: Workflow });

export function readLiveColumn(channel?: string) {
  if (!channel?.startsWith('live:')) return;
  try {
    return liveColumn.parse(JSON.parse(channel.slice(5)));
  } catch {
    return undefined;
  }
}

export function mathInputDeviceId(input?: MathInput) {
  if (!input || 'recordId' in input) return;
  return 'device' in input ? input.device.deviceId : liveColumnDeviceId(input.channel);
}

export function liveColumnDeviceId(key?: string) {
  return readLiveColumn(key)?.[0];
}

export function encodeConfig(data: LabConfig) {
  return JSON.stringify({ format: 'labdeck.config', version: 1, data }, null, 2);
}

export function decodeConfig(contents: string, kind: LabConfig['kind']): LabConfig {
  const parsed = bundle.parse(JSON.parse(contents)).data as Exclude<LabConfig, { kind: 'workflow' }>
    | (Omit<Extract<LabConfig, { kind: 'workflow' }>, 'workflow'> & { workflow: StoredWorkflow });
  const profiles = parsed.commandProfiles ?? [];
  if (parsed.kind !== kind || new Set(parsed.devices.map(({ device }) => device.id)).size !== parsed.devices.length
    || new Set(profiles.map(({ id }) => id)).size !== profiles.length) throw new Error('Invalid configuration');
  return parsed.kind === 'workflow' ? { ...parsed, workflow: restoreWorkflow(parsed.workflow) } : parsed;
}

export function restoreConfig(config: LabConfig, existing: DeviceConfig[], nextNumber: number, existingProfiles: CatalogProfile[] = []) {
  const profileIds = new Map<string, string>();
  const commandProfiles = (config.commandProfiles ?? []).flatMap((item) => {
    const current = existingProfiles.find(({ id }) => id === item.id);
    const parsed = commandProfile.safeParse(current && { ...current, source: 'user' });
    const same = parsed.success && JSON.stringify(parsed.data) === JSON.stringify(item);
    if (same) return [];
    const id = current ? 'user:' + makeId() : item.id;
    profileIds.set(item.id, id);
    return [{ ...item, id }];
  });
  const map = new Map<string, string>();
  const devices = config.devices.flatMap((item) => {
    const { commandSet, catalogId } = item.device;
    const device = { ...item.device,
      catalogId: catalogId && (profileIds.get(catalogId) ?? catalogId),
      commandSet: commandSet?.mode === 'catalog' ? { ...commandSet, profileId: profileIds.get(commandSet.profileId) ?? commandSet.profileId } : commandSet };
    // Reuse only equivalent profiles when restoring references from another configuration.
    const current = existing.find((entry) => entry.device.id === device.id);
    const parsedCurrent = deviceConfig.safeParse(current);
    const parsedIncoming = deviceConfig.parse({ ...item, device });
    const same = config.kind !== 'device' && parsedCurrent.success && JSON.stringify(parsedCurrent.data) === JSON.stringify(parsedIncoming);
    const id = config.kind === 'device' || (current && !same) ? makeId() : device.id;
    map.set(device.id, id);
    if (same) return [];
    return [{ ...item, device: { ...device, id, address: device.connection ? connectionAddress(device.connection) : device.address } }];
  });
  const remap = (id: string) => map.get(id) ?? id;
  if (config.kind === 'device') return { devices, commandProfiles, styles: remapStyles(config.styles, map, 'device') };
  if (config.kind === 'workflow') {
    const flow = config.workflow;
    const workflow = { ...flow, id: makeId(), nodes: flow.nodes.map((item) => {
      const data: NodeData = { ...item.data };
      if ('device' in data) data.device = remap(data.device);
      if ('source' in data) data.source = remap(data.source);
      if ('generator' in data) data.generator = remap(data.generator);
      return { ...item, data };
    }) };
    return { devices, commandProfiles, workflow };
  }
  const workbench = { ...config.workbench, id: makeId(), number: nextNumber, deviceIds: config.workbench.deviceIds?.map(remap),
    widgets: config.workbench.widgets && remapWidgetSources(config.workbench.widgets, remap, true) };
  return { devices, commandProfiles, workbench, styles: remapStyles(config.styles, new Map([[config.workbench.id, workbench.id]]), 'widget') };
}

// 配置导入需要迁移整套档案。工作台换源只改实时读数，绝不能顺带转移控制指令。
export function remapWidgetSources(widgets: WorkbenchWidget[], remap: (id: string) => string, includeCommands = false) {
  const remapLiveColumn = (key: string) => {
    const column = readLiveColumn(key);
    if (!column) return key;
    const [deviceId, field, channel] = column;
    return liveColumnKey({ deviceId: remap(deviceId), field, channel: channel ?? undefined });
  };
  return widgets.map((item) => {
    if (!includeCommands && (item.type === 'command' || item.analysis?.source?.startsWith('saved:'))) return item;
    const remapSource = (source: typeof item.source) => source && { ...source, deviceId: remap(source.deviceId) };
    const remapMath = (input?: MathInput): MathInput | undefined => {
      if (!input || 'recordId' in input) return input;
      if ('device' in input) return { device: { ...input.device, deviceId: remap(input.device.deviceId) } };
      return input.channel ? { ...input, channel: remapLiveColumn(input.channel) } : input;
    };
    const { analysis, math } = item;
    return { ...item, source: remapSource(item.source), secondarySource: remapSource(item.secondarySource),
      analysis: analysis && { ...analysis, comparisonColumns: analysis.comparisonColumns?.map(remapLiveColumn),
        temperatureSourceKey: analysis.temperatureSourceKey && remapLiveColumn(analysis.temperatureSourceKey) },
      commandDeviceId: includeCommands && item.commandDeviceId ? remap(item.commandDeviceId) : item.commandDeviceId,
      commandShortcuts: includeCommands ? item.commandShortcuts?.map((entry) => ({ ...entry, deviceId: remap(entry.deviceId) })) : item.commandShortcuts,
      spectrum: item.spectrum?.map((trace) => ({ ...trace, source: remapSource(trace.source) })),
      math: math && { ...math, first: remapMath(math.first), second: remapMath(math.second), third: remapMath(math.third),
        fourth: remapMath(math.fourth), temperature: remapMath(math.temperature) } };
  });
}

function remapStyles(styles: Styled['styles'], ids: Map<string, string>, prefix: string) {
  const output: NonNullable<Styled['styles']> = {};
  for (const [oldId, newId] of ids) {
    const oldPrefix = `${prefix}:${oldId}:`;
    for (const [key, style] of Object.entries(styles ?? {})) {
      if (key.startsWith(oldPrefix)) output[`${prefix}:${newId}:${key.slice(oldPrefix.length)}`] = style;
    }
  }
  return output;
}
