import { deviceChannels } from './deviceChannels';
import type { DeviceSetting, Measurement, ScopeSettings } from './instrumentSettings';
import { continuitySettings, defaultSetting } from './instrumentSettings';
import { metricDefinitions, outputLimits } from './model';
import type { Device, Reading } from './model';

export function supplyValues(loadCurrent: number, setting: DeviceSetting) {
  const voltage = setting.output && setting.limit > 0 ? setting.voltage : 0;
  return { voltage, current: Math.min(loadCurrent * voltage / defaultSetting.voltage, setting.limit) };
}

export function simulatedMeterRange(setting: DeviceSetting) {
  return setting.mode === '通断' ? continuitySettings.range : setting.range;
}

export function meterValue(reading: Reading, deviceId: string, setting: DeviceSetting) {
  const reference = deviceId === metricDefinitions.reference.deviceId;
  const baseline = reference ? 5.00276 : 5.00284;
  const value = reference ? reading.reference : reading.voltage;
  const variation = 0.0028 + (value - baseline) / Math.sqrt(Math.max(1, setting.nplc ?? 1))
    + (setting.autoZero === false ? 0.00008 : 0);
  switch (setting.mode) {
    case '交流电压': return 1.25 + variation;
    case '直流电流': return 0.125 + variation / 50;
    case '交流电流': return 0.057 + variation / 30;
    case '电阻': return 997.2 + variation * 100;
    case '四线电阻': return 997.1 + variation * 30;
    case '频率': return 1000 + variation * 20;
    case '周期': return 1 / (1000 + variation * 20);
    case '二极管': return 0.67 + variation / 10;
    case '通断': return 0.24 + (value - baseline);
    case '电压比': return 2 + variation / 10;
    case '温度': return 24.1 + variation * 10;
    case '电容': return 0.0000047 + variation / 1e6;
    default: return baseline + variation - 0.0028;
  }
}

const functions: Record<Measurement, string> = {
  '直流电压': 'VOLT:DC', '交流电压': 'VOLT:AC', '直流电流': 'CURR:DC', '交流电流': 'CURR:AC',
  '电阻': 'RES', '四线电阻': 'FRES', '频率': 'FREQ', '周期': 'PER', '二极管': 'DIOD', '通断': 'CONT',
  '电压比': 'VOLT:DC:RAT', '温度': 'TEMP', '电容': 'CAP',
};

export function measurementFunctionForMode(mode: Measurement) {
  return functions[mode];
}

export function measurementModeForFunction(functionName?: string): Measurement | undefined {
  const code = functionName?.trim().toUpperCase().replace(/^[:"]+|"+$/g, '');
  return (Object.keys(functions) as Measurement[]).find((mode) => functions[mode] === code);
}

export function simulatedGeneratorWrite(command: string, getSetting: (channel: string) => DeviceSetting, device: Device) {
  const normalized = command.trim().toUpperCase();
  if (device.kind !== 'generator') return;
  const supported = (index: string) => deviceChannels(device).some((name) => name === 'CH' + index);
  const output = /^:?C(\d+):OUTP\s+(?:STATE,)?(ON|OFF)$/.exec(normalized);
  if (output && supported(output[1])) return { ...getSetting('CH' + output[1]), output: output[2] === 'ON' };
  const match = /^:?C(\d+):BSWV\s+(FRQ|AMP),([+\-]?(?:\d+(?:\.\d*)?|\.\d+)(?:E[+\-]?\d+)?)(HZ|V)?$/.exec(normalized);
  if (!match || !supported(match[1])) return;
  const setting = getSetting('CH' + match[1]);
  const value = Number(match[3]);
  if (match[2] === 'FRQ' && (!match[4] || match[4] === 'HZ') && value >= 0 && value <= outputLimits.generator.frequency * 1000) return { ...setting, frequency: value / 1000 };
  if (match[2] === 'AMP' && (!match[4] || match[4] === 'V') && value >= 0 && value <= outputLimits.generator.amplitude) return { ...setting, amplitude: value };
}

export function simulatedReadback(device: Device, command: string, reading: Reading, scope: ScopeSettings, getSetting: (channel?: string) => DeviceSetting) {
  const normalized = command.trim().toUpperCase().replace(/^:/, '');
  if (device.kind === 'dmm') {
    const configured = getSetting();
    const setting = configured.mode === '通断' ? { ...configured, ...continuitySettings } : configured;
    const currentFunction = functions[setting.mode];
    if (['FUNC?', 'CONF?', 'SENS:FUNC?', 'SENSE:FUNCTION?'].includes(normalized)) return '"' + currentFunction + '"';
    if (normalized === 'READ?' || normalized === 'FETCH?' || normalized === 'FETC?') {
      const value = meterValue(reading, device.id, setting);
      return setting.range !== 'auto' && Math.abs(value) > setting.range ? '9.9E37' : value.toExponential(6);
    }
    const measurement = /^(?:MEAS|MEASURE):([A-Z:]+)\?$/.exec(normalized)?.[1];
    const measuredMode = measurement === 'VOLT' ? '直流电压' : measurement === 'CURR' ? '直流电流'
      : measurementModeForFunction(measurement);
    if (measuredMode) return meterValue(reading, device.id, { ...setting, mode: measuredMode }).toExponential(6);
    const property = /^(?:SENS:)?([A-Z:]+):(NPLC|RANG|RANG:AUTO|AZERO)\?$/.exec(normalized);
    if (property && (property[1] === currentFunction || property[1] === currentFunction.split(':')[0])) {
      if (property[2] === 'NPLC') return String(setting.nplc ?? 1);
      if (property[2] === 'AZERO') return setting.autoZero === false ? '0' : '1';
      if (property[2] === 'RANG:AUTO') return setting.range === 'auto' ? '1' : '0';
      if (setting.range !== 'auto') return String(setting.range);
    }
    if (setting.mode === '直流电压' && /^(?:SENS:)?VOLT:DC:INP\?$/.test(normalized)) {
      return setting.inputImpedance === '10M' ? 'MOHM10' : 'AUTO';
    }
    if (normalized === 'ZERO:AUTO?') return setting.autoZero === false ? '0' : '1';
  }
  if (device.kind === 'supply') {
    // 电源查询与面板共用输出状态和限流模型，避免关闭输出后依然返回固定的模拟电压。
    const query = /^MEAS:(VOLT|CURR)\?(?:\s+(CH\d+))?$/.exec(normalized);
    if (query && (!query[2] || deviceChannels(device).some((name) => name === query[2]))) {
      const values = supplyValues(reading.current, getSetting(query[2]));
      return (query[1] === 'VOLT' ? values.voltage : values.current).toExponential(6);
    }
  }
  if (device.kind === 'generator') {
    const query = /^C(\d+):(BSWV|OUTP)\?$/.exec(normalized);
    if (query && deviceChannels(device).some((name) => name === 'CH' + query[1])) {
      const setting = getSetting('CH' + query[1]);
      if (query[2] === 'OUTP') return 'C' + query[1] + ':OUTP ' + (setting.output ? 'ON' : 'OFF');
      const shape = { '正弦波': 'SINE', '方波': 'SQUARE', '三角波': 'TRIANGLE' }[setting.wave];
      const phase = setting.phase === undefined ? '' : ',PHSE,' + setting.phase;
      return 'C' + query[1] + ':BSWV WVTP,' + shape + ',FRQ,' + (setting.frequency * 1000)
        + 'HZ,AMP,' + setting.amplitude + 'V,OFST,' + (setting.offset ?? 0) + 'V' + phase;
    }
  }
  if (device.kind === 'scope') {
    if (normalized === 'WAV:SOUR?') {
      const first = deviceChannels(device).findIndex((_, index) => scope.channels[index]);
      return first >= 0 ? 'C' + (first + 1) : 'OFF';
    }
    const query = /^C(\d+):(VDIV|TRA)\?$/.exec(normalized);
    if (query && deviceChannels(device).some((name) => name === 'CH' + query[1])) {
      const channel = Number(query[1]) - 1;
      return query[2] === 'TRA' ? (scope.channels[channel] ? 'ON' : 'OFF') : String(scope.verticalScale[channel]);
    }
    if (normalized === 'TDIV?') return String(scope.scale / 1000);
  }
}
