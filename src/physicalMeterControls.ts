import { isDmm6500Identity, isKeithleyMeterProfile } from './instrumentProfiles';
import { z } from 'zod';
import { continuitySettings, measurements } from './instrumentSettings';
import type { Measurement } from './instrumentSettings';
import type { Device } from './model';
import { measurementFunctionForMode } from './simulatedControls';
import type { PhysicalDmmReading } from './widgetData';

const header = String.raw`(?:\*[a-z][a-z0-9_]*|:?[a-z][a-z0-9_]*(?::[a-z][a-z0-9_]*)*)`;
const readHeader = new RegExp('^' + header + '\\?$', 'i');
const writeMessage = new RegExp('^' + header + '(?: +.+)?$', 'i');
const readCommand = z.string().max(128).refine((command) => command === command.trim() && readHeader.test(command));
const writeCommand = z.string().max(256).refine((command) =>
  command === command.trim() && /^[\x20-\x7e]+$/.test(command) && !command.includes(';') && writeMessage.test(command));
const numericCommand = writeCommand.refine((command) => {
  const argumentsStart = command.indexOf(' ');
  return argumentsStart > 0 && command.slice(argumentsStart).split('{value}').length === 2;
});
const positiveValues = z.array(z.number().finite().positive()).min(1).max(48)
  .refine((values) => new Set(values).size === values.length);
const measurement = z.enum(Object.keys(measurements) as Measurement[]);
const meterToken = z.string().trim().min(1).max(64).regex(/^[\x20-\x7e]+$/);
const meterUnit = z.string().trim().min(1).max(16).refine((unit) => !/[\x00-\x1f\x7f]/.test(unit));
const settingsSchema = z.strictObject({
  mode: measurement,
  range: z.strictObject({ autoQuery: readCommand, rangeQuery: readCommand, autoWrite: writeCommand,
    manualWrite: numericCommand, values: positiveValues, unit: z.string().min(1).max(16).optional() }).optional(),
  nplc: z.strictObject({ query: readCommand, write: numericCommand, values: positiveValues }).optional(),
  inputImpedance: z.strictObject({
    query: readCommand, autoWrite: writeCommand, fixedWrite: writeCommand,
    autoResponse: meterToken, fixedResponse: meterToken,
  }).refine((option) => identifier(option.autoResponse) !== identifier(option.fixedResponse)).optional(),
  autoZero: z.strictObject({ query: readCommand, onWrite: writeCommand, offWrite: writeCommand }).optional(),
});

export const physicalMeterControlsSchema = z.strictObject({
  identity: z.strictObject({
    manufacturer: z.string().trim().min(1).max(96).regex(/^[\x20-\x2b\x2d-\x7e]+$/),
    model: z.string().trim().min(1).max(96).regex(/^[\x20-\x2b\x2d-\x7e]+$/),
  }),
  mode: z.strictObject({
    query: readCommand,
    responseFormat: z.literal('firstToken').optional(),
    options: z.array(z.strictObject({
      mode: measurement,
      response: meterToken,
      write: writeCommand,
      sampling: z.strictObject({
        query: readCommand,
        unit: meterUnit.optional(),
        valueIndex: z.number().int().min(0).max(15).optional(),
        overloadAt: z.number().finite().positive().optional(),
        overloadTokens: z.array(meterToken).min(1).max(16).optional(),
      }).optional(),
    })).min(1).max(Object.keys(measurements).length),
  }),
  settings: z.union([settingsSchema, z.array(settingsSchema).min(1).max(Object.keys(measurements).length)]).optional(),
}).refine(({ mode, settings }) => {
  const options = mode.options;
  const modes = new Set(options.map((option) => option.mode));
  const entries = Array.isArray(settings) ? settings : settings ? [settings] : [];
  const responses = options.map(({ response }) => modeIdentifier(response, mode.responseFormat));
  return modes.size === options.length &&
    responses.every(Boolean) && new Set(responses).size === options.length &&
    new Set(entries.map((entry) => entry.mode)).size === entries.length &&
    entries.every((entry) => modes.has(entry.mode));
});

export type PhysicalMeterControls = z.infer<typeof physicalMeterControlsSchema>;
export type MeterControlState = {
  mode?: Measurement; range?: number | 'auto'; nplc?: number; autoZero?: boolean;
  inputImpedance?: 'auto' | '10M';
};
export type MeterControlChange =
  | { field: 'mode'; value: Measurement }
  | { field: 'range'; value: number | 'auto' }
  | { field: 'nplc'; value: number }
  | { field: 'inputImpedance'; value: 'auto' | '10M' }
  | { field: 'autoZero'; value: boolean };

type Exchange = (command: string, query: boolean, measurement?: boolean) => Promise<string>;

function keithleyRange(mode: Measurement, values: number[], unit?: string) {
  const command = ':' + measurementFunctionForMode(mode) + ':RANG';
  return { autoQuery: command + ':AUTO?', rangeQuery: command + '?',
    autoWrite: command + ':AUTO 1', manualWrite: command + ' {value}', values, unit };
}

function keithleyNplc(mode: Measurement) {
  const command = ':' + measurementFunctionForMode(mode) + ':NPLC';
  return { query: command + '?', write: command + ' {value}', values: [0.01, 0.1, 1, 5, 10] };
}

function keithleyAutoZero(mode: Measurement) {
  const command = ':SENS:' + measurementFunctionForMode(mode) + ':AZERO';
  return { query: command + '?', onWrite: command + ' 1', offWrite: command + ' 0' };
}

const dcVoltageRanges = [0.1, 1, 10, 100, 1000];
const resistanceRanges = [10, 100, 1000, 10000, 100000, 1000000, 10000000, 100000000];

const dmm6500Controls = physicalMeterControlsSchema.parse({
  identity: { manufacturer: 'KEITHLEY INSTRUMENTS', model: 'MODEL DMM6500' },
  mode: { query: ':SENS:FUNC?', options: (Object.keys(measurements) as Measurement[]).map((mode) => {
    const response = measurementFunctionForMode(mode);
    return { mode, response, write: ':SENS:FUNC:ON "' + response + '"' };
  }) },
  settings: [
    { mode: '直流电压', range: keithleyRange('直流电压', dcVoltageRanges),
      nplc: keithleyNplc('直流电压'), autoZero: keithleyAutoZero('直流电压'),
      // AUTO 由仪器按量程选择输入阻抗，不表示所有量程都处于高阻状态。
      inputImpedance: { query: ':SENS:VOLT:DC:INP?', autoWrite: ':SENS:VOLT:DC:INP AUTO',
        fixedWrite: ':SENS:VOLT:DC:INP MOHM10', autoResponse: 'AUTO', fixedResponse: 'MOHM10' } },
    { mode: '交流电压', range: keithleyRange('交流电压', [0.1, 1, 10, 100, 750], 'V') },
    { mode: '电阻', range: keithleyRange('电阻', resistanceRanges), nplc: keithleyNplc('电阻') },
    { mode: '四线电阻', range: keithleyRange('四线电阻', [1, ...resistanceRanges]), nplc: keithleyNplc('四线电阻') },
    { mode: '直流电流', range: keithleyRange('直流电流', [0.00001, 0.0001, 0.001, 0.01, 0.1, 1, 3]),
      nplc: keithleyNplc('直流电流'), autoZero: keithleyAutoZero('直流电流') },
    { mode: '交流电流', range: keithleyRange('交流电流', [0.0001, 0.001, 0.01, 0.1, 1, 3]) },
    { mode: '二极管', autoZero: keithleyAutoZero('二极管') },
    { mode: '电压比', range: keithleyRange('电压比', dcVoltageRanges, 'V'), autoZero: keithleyAutoZero('电压比') },
    { mode: '温度', nplc: keithleyNplc('温度'), autoZero: keithleyAutoZero('温度') },
    { mode: '电容', range: keithleyRange('电容', [1e-9, 1e-8, 1e-7, 1e-6, 1e-5, 1e-4]) },
  ],
});

function identifier(value: string) {
  return value.trim().replace(/^"([^"]*)"$/, '$1').trim().toUpperCase();
}

function modeIdentifier(value: string, format?: 'firstToken') {
  const response = identifier(value);
  return format === 'firstToken' ? identifier(response.split(/[\s,]+/, 1)[0]) : response;
}

export function meterSettingsFor(profile: PhysicalMeterControls, mode: Measurement | undefined) {
  const settings = profile.settings;
  if (Array.isArray(settings)) return settings.find((entry) => entry.mode === mode);
  return settings?.mode === mode ? settings : undefined;
}

// 依据档案选择可用的控制定义。实机仍必须通过下方的身份核验才能启用。
export function meterProfileForDevice(device: Pick<Device,'kind'|'meterControls'> & Partial<Pick<Device,'vendor'|'model'>>) {
  if (device.kind !== 'dmm') return;
  if (device.meterControls !== undefined) return physicalMeterControlsSchema.safeParse(device.meterControls).data;
  if (isKeithleyMeterProfile(device)) return dmm6500Controls;
}

export function resolvePhysicalMeterControls(device: Pick<Device, 'kind' | 'meterControls'> & Partial<Pick<Device, 'vendor' | 'model'>>,
  identity: string): PhysicalMeterControls | undefined {
  if (device.kind !== 'dmm') return;
  const [manufacturer, model] = identity.split(',').map(identifier);
  if (!manufacturer || !model) return;
  const profile = meterProfileForDevice(device);
  if (!profile) return;
  if (profile === dmm6500Controls) return isDmm6500Identity(identity) ? profile : undefined;
  if (identifier(profile.identity.manufacturer) === manufacturer && identifier(profile.identity.model) === model)
    return profile;
}

function readNumber(value: string) {
  const response = value.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(response)) return;
  const number = Number(response);
  return Number.isFinite(number) ? number : undefined;
}

function readPositiveNumber(value: string) {
  const number = readNumber(value);
  return number !== undefined && number > 0 ? number : undefined;
}

function readSwitch(value: string) {
  const response = identifier(value);
  if (response === '1' || response === 'ON') return true;
  if (response === '0' || response === 'OFF') return false;
  return undefined;
}

async function readModeOption(profile: PhysicalMeterControls, exchange: Exchange) {
  const { query, options, responseFormat } = profile.mode;
  let response = modeIdentifier(await exchange(query, true), responseFormat);
  if (profile === dmm6500Controls) {
    response = response.replace(/^(FREQ|PER):(?:VOLT|CURR)$/, '$1').replace(/^VOLTAGE:DC$/, 'VOLT:DC');
  }
  return options.find((option) => modeIdentifier(option.response, responseFormat) === response);
}

const linearRangeUnits = new Set(['V', 'A', 'Ω', 'F', 'Hz', 's']);

export async function readConfiguredMeter(profile: PhysicalMeterControls, exchange: Exchange, includeRange: boolean): Promise<PhysicalDmmReading> {
  const option = await readModeOption(profile, exchange);
  const reading: PhysicalDmmReading = { function: option ? measurementFunctionForMode(option.mode) : '', value: null, quality: 'unavailable' };
  if (!option?.sampling) return reading;

  const { query, valueIndex, overloadTokens, overloadAt } = option.sampling;
  const baseUnit = measurements[option.mode].unit;
  const unit = option.sampling.unit ?? baseUnit;
  reading.unit = unit;
  const reply = await exchange(query, true, true);
  const field = valueIndex === undefined ? reply : reply.split(',')[valueIndex];
  if (field === undefined) return reading;
  if (overloadTokens?.some((token) => identifier(token) === identifier(field))) {
    return { ...reading, quality: 'overload' };
  }
  const value = readNumber(field);
  if (value === undefined) return reading;
  if (overloadAt !== undefined && Math.abs(value) >= overloadAt) {
    return { ...reading, quality: 'overload' };
  }

  const range = includeRange && linearRangeUnits.has(unit) ? meterSettingsFor(profile, option.mode)?.range : undefined;
  const measured: PhysicalDmmReading = { ...reading, value, quality: 'ok' };
  if (range && (range.unit ?? baseUnit) === unit) {
    const actualRange = readPositiveNumber(await exchange(range.rangeQuery, true));
    if (actualRange !== undefined) measured.range = actualRange;
  }
  return measured;
}

export async function readMeterControls(profile: PhysicalMeterControls, exchange: Exchange): Promise<MeterControlState> {
  const mode = (await readModeOption(profile, exchange))?.mode;
  if (profile === dmm6500Controls && mode === '通断') return { mode, ...continuitySettings };
  const state: MeterControlState = { mode };
  const settings = meterSettingsFor(profile, mode);
  if (!settings) return state;

  if (settings.range) {
    const auto = readSwitch(await exchange(settings.range.autoQuery, true));
    state.range = auto ? 'auto' : auto === false ? readPositiveNumber(await exchange(settings.range.rangeQuery, true)) : undefined;
  }
  if (settings.nplc) state.nplc = readPositiveNumber(await exchange(settings.nplc.query, true));
  if (settings.autoZero) state.autoZero = readSwitch(await exchange(settings.autoZero.query, true));
  if (settings.inputImpedance) {
    const option = settings.inputImpedance;
    const reply = identifier(await exchange(option.query, true));
    if (reply === identifier(option.autoResponse)) state.inputImpedance = 'auto';
    if (reply === identifier(option.fixedResponse)) state.inputImpedance = '10M';
  }
  return state;
}

async function commandFor(profile: PhysicalMeterControls, change: MeterControlChange, exchange: Exchange,
  expectedMode?: Measurement) {
  if (change.field === 'mode') return profile.mode.options.find((option) => option.mode === change.value)?.write;

  // The front panel or an earlier terminal command may have changed the instrument's mode.
  const mode = (await readModeOption(profile, exchange))?.mode;
  if (expectedMode && mode !== expectedMode) return;
  const settings = meterSettingsFor(profile, mode);
  if (!settings) return;

  switch (change.field) {
    case 'range': {
      const range = settings.range;
      if (!range) return;
      if (change.value === 'auto') return range.autoWrite;
      return range.values.includes(change.value) ? range.manualWrite.replace('{value}', String(change.value)) : undefined;
    }
    case 'nplc': return settings.nplc?.values.includes(change.value)
      ? settings.nplc.write.replace('{value}', String(change.value)) : undefined;
    case 'inputImpedance': return change.value === 'auto' ? settings.inputImpedance?.autoWrite
      : change.value === '10M' ? settings.inputImpedance?.fixedWrite : undefined;
    case 'autoZero': return typeof change.value === 'boolean'
      ? (change.value ? settings.autoZero?.onWrite : settings.autoZero?.offWrite) : undefined;
  }
}

export async function writeMeterControl(profile: PhysicalMeterControls, change: MeterControlChange, exchange: Exchange,
  expectedMode?: Measurement) {
  const command = await commandFor(profile, change, exchange, expectedMode);
  if (!command) throw new Error('Unsupported meter setting or measurement mode.');
  await exchange(command, false);
  return readMeterControls(profile, exchange);
}
