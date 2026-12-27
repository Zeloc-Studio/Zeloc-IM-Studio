export type PhysicalScopeFrame = {
  channel: number; rate: number; points: number; scale: number; offset: number;
  originSeconds?: number; secondsPerDiv: number; trigger: string; samples: number[]; interval: number;
  stats: { min: number; max: number; mean: number; rms: number; peakToPeak: number; frequency: number | null };
};

// 设备返回的图形和测量数据来自同一帧。显示点可能经过等间隔抽取，时间轴按实际间隔计算。
export function scopeDisplay(frame: PhysicalScopeFrame) {
  const samples = Float64Array.from(frame.samples);
  if (frame.originSeconds !== undefined && !Number.isFinite(frame.originSeconds) || samples.length < 2 || samples.length > 10000 || !samples.every(Number.isFinite) ||
      !Number.isInteger(frame.channel) || frame.channel < 1 || frame.channel > 4 ||
      ![frame.interval, frame.scale, frame.rate, frame.secondsPerDiv].every(n => Number.isFinite(n) && n > 0) ||
      !Number.isFinite(frame.offset)) throw new Error('Invalid waveform');
  return {
    scale: (samples.length - 1) * frame.interval * 100,
    channels: Array.from({ length: 4 }, (_, i) => i === frame.channel - 1),
    traces: Array.from({ length: frame.channel }, (_, i) => ({
      samples: i === frame.channel - 1 ? samples : new Float64Array(), peakToPeak: frame.stats.peakToPeak,
    })),
  };
}

export function numericLabel(value: number | null | undefined, unit: string) {
  if (value == null || !Number.isFinite(value)) return '—';
  const prefixes = ['p', 'n', 'µ', 'm', '', 'k', 'M', 'G'];
  const magnitude = value === 0 ? 0 : Math.max(-4, Math.min(3, Math.floor(Math.log10(Math.abs(value)) / 3)));
  return Number((value / 1000 ** magnitude).toPrecision(5)) + ' ' + prefixes[magnitude + 4] + unit;
}

// SDG 随波形和固件增减字段。仅将键转成大写，保留 mHz 与 MHz 等单位的大小写。
function generatorFields(parts: string[]) {
  const fields = new Map<string, string>();
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const key = parts[i].trim().toUpperCase();
    fields.set(key, parts[i + 1].trim());
  }
  return fields;
}

const generatorUnits = {
  hz: /^([mM]|[kK]|G|[uµμ])?[Hh][Zz]$/,
  seconds: /^([munpµμ])?[Ss]$/,
  volts: /^([muµμ])?[Vv]$/,
  stdev: /^([muµμ])?[Vv](?:[Rr][Mm][Ss])?$/,
  vpp: /^([muµμ])?[Vv](?:[Pp][Pp])?$/,
  ohms: /^([kK])?(?:ohms?|Ω)$/i,
  degrees: /^(?:deg|°)$/i,
  percent: /^%$/,
};
const generatorPrefixes: Record<string, number> = {
  p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, μ: 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9,
};

function generatorNumber(raw: string | undefined, unit: keyof typeof generatorUnits) {
  const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?)\s*(\S*)$/.exec(raw ?? '');
  if (!match) return;
  const suffix = match[2] ? generatorUnits[unit].exec(match[2]) : undefined;
  if (suffix === null) return;
  const value = Number(match[1]) * (suffix?.[1] ? generatorPrefixes[suffix[1]] : 1);
  if (!Number.isFinite(value) || (unit === 'percent' && (value < 0 || value > 100))) return;
  if ((unit === 'ohms' || unit === 'hz' || unit === 'seconds') && value <= 0) return;
  if ((unit === 'vpp' || unit === 'stdev') && value < 0) return;
  return value;
}

export function generatorReadback(channel: number, basic: string, output: string) {
  const waveform = /^C([12]):BSWV[ \t]+(.+)$/i.exec(basic.trim());
  const status = /^C([12]):OUTP[ \t]+(ON|OFF)(?:[ \t]*,(.*))?$/i.exec(output.trim());
  if (!waveform || !status || Number(waveform[1]) !== channel || Number(status[1]) !== channel) {
    throw new Error('Unexpected generator channel');
  }
  const fields = generatorFields(waveform[2].split(','));
  const settings = generatorFields((status[3] ?? '').split(','));
  const wave = fields.get('WVTP')?.toUpperCase();
  if (!wave) throw new Error('Missing waveform type');
  const load = settings.get('LOAD');
  const polarity = settings.get('PLRT')?.toUpperCase();
  const outputPolarity: 'NOR' | 'INVT' | undefined = polarity === 'NOR' || polarity === 'INVT' ? polarity : undefined;
  const band = fields.get('BANDSTATE')?.toUpperCase();
  // NOISE 的中心值和标准差采用 MEAN 与 STDEV。不能把 STDEV 当作峰峰值。
  const shaping: { stdev?: number; bandEnabled?: boolean; bandwidth?: number; rise?: number; fall?: number } = wave === 'NOISE' ? {
    stdev: generatorNumber(fields.get('STDEV'), 'stdev'),
    bandEnabled: band === 'ON' ? true : band === 'OFF' ? false : undefined,
    bandwidth: generatorNumber(fields.get('BANDWIDTH'), 'hz'),
  } : wave === 'PULSE' ? {
    rise: generatorNumber(fields.get('RISE'), 'seconds'),
    fall: generatorNumber(fields.get('FALL'), 'seconds'),
  } : {};
  // AMP 是峰峰值。AMPVRMS、AMPDBM 和 MAX_OUTPUT_AMP 都不能替代它，尤其是只有偏置的 DC 档。
  return {
    ...shaping,
    maxOutputAmplitude: generatorNumber(fields.get('MAX_OUTPUT_AMP'), 'vpp'),
    wave, frequency: generatorNumber(fields.get('FRQ'), 'hz'), amplitude: generatorNumber(fields.get('AMP'), 'vpp'),
    offset: generatorNumber(fields.get(wave === 'NOISE' ? 'MEAN' : 'OFST'), 'volts'), phase: generatorNumber(fields.get('PHSE'), 'degrees'),
    duty: generatorNumber(fields.get('DUTY'), 'percent'), symmetry: generatorNumber(fields.get('SYM'), 'percent'),
    period: generatorNumber(fields.get('PERI'), 'seconds'), width: generatorNumber(fields.get('WIDTH'), 'seconds'),
    high: generatorNumber(fields.get('HLEV'), 'volts'), low: generatorNumber(fields.get('LLEV'), 'volts'),
    output: status[2].toUpperCase() === 'ON',
    load: load?.toUpperCase() === 'HZ' ? 'HZ' as const : generatorNumber(load, 'ohms'),
    polarity: outputPolarity,
  };
}
