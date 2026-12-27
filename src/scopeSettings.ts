import { scopeDialect, scopeOptions, type ScopeProfile } from './scopeProfiles';

type Send = (command: string, query: boolean) => Promise<string>;
export type ScopeConfig = Awaited<ReturnType<typeof readScopeConfig>>;
const slopes = ['RISING', 'FALLING', 'ALTERNATE'];
const switches = ['OFF', 'ON'];
function scales(min: number, max: number) {
  return Array.from({ length: 15 }, (_, i) => i - 10).flatMap(power =>
    [1, 2, 5].map(n => Number(n + 'e' + power))).filter(v => v >= min && v <= max);
}
export function timebases(profile: ScopeProfile) {
  const options = scopeOptions(profile);
  return scales(options.timeMin, options.timeMax);
}
export function voltages(profile: ScopeProfile, channel: ScopeConfig['channels'][number]) {
  const ratio = channel.probe ?? 1;
  return scales(scopeOptions(profile).minVolts, channel.impedance === 'FIFTY' ? 1 : 10)
    .map(n => Number((n * ratio).toPrecision(8)));
}

function positive(text: string) {
  const value = Number(text.replace(/[VSX]$/, ''));
  return Number.isFinite(value) && value > 0 ? value : null;
}
function binary(text: string) {
  if (/^(ON|1)$/.test(text)) return true;
  if (/^(OFF|0)$/.test(text)) return false;
  return null;
}

export function isUnsupportedSetting(detail: string) {
  return /(?:^|\s)-11[34](?:,|\b)|undefined header|unsupported|not supported|unknown command|unrecognized command|不支持/i.test(detail);
}

// 仅查询型号声明的功能。独立处理不支持的字段，真实超时、断线、会话冲突仍由会话层处理。
export async function readScopeConfig(profile: ScopeProfile, send: Send) {
  const dialect = scopeDialect(profile);
  const legacy = profile.family === 'siglentE';
  const options = scopeOptions(profile);
  async function query(command?: string) {
    if (!command) return '';
    try {
      const reply = (await send(command + '?', true)).trim().toUpperCase();
      return isUnsupportedSetting(reply) ? '' : reply.split(/\s+/).at(-1)!;
    } catch (error) {
      if (/SESSION_LOST|INSTRUMENT_BUSY/.test(String(error)) || !isUnsupportedSetting(String(error))) throw error;
      return '';
    }
  }
  const timebase = positive(await query(dialect.timebase));
  const mode = (await query(dialect.mode)).replace(/^NORM$/, 'NORMAL').replace(/^SING$/, 'SINGLE');
  const edgeText = await query(dialect.edge);
  const edge = legacy ? (edgeText.split(',')[2] ?? '') : edgeText.replace(/^CH(?:AN(?:NEL)?)?([1-4])$/, 'C$1');
  const rawSlope = await query(dialect.slope);
  const slope = /^(?:RIS|RISE|RISING|POS|POSITIVE)$/.test(rawSlope) ? 'RISING' :
    /^(?:FALL|FALLING|NEG|NEGATIVE)$/.test(rawSlope) ? 'FALLING' :
    /^(?:ALT|ALTERNATE|ALTERNATION|RFAL|RFALL|EITH|EITHER)$/.test(rawSlope) ? 'ALTERNATE' : '';
  const channels = [];
  const legacyBW = legacy ? (await query('BWL')).split(',') : [];
  for (let i = 1; i <= profile.channels; i++) {
    const cmd = dialect.channel(i);
    const on = binary(await query(cmd.on));
    const volts = positive(await query(cmd.volts));
    const z = profile.impedance === 'switchable' ? await query(cmd.impedance) : '';
    const impedance = profile.impedance === 'fixed' ? 'ONEMEG' :
      /^(ONEM|ONEMEG)$/.test(z) ? 'ONEMEG' : /^(FIFT|FIFTY)$/.test(z) ? 'FIFTY' : '';
    const couplingText = (await query(cmd.coupling)).replace(/^D1M$/, 'DC').replace(/^A1M$/, 'AC');
    const coupling = options.couplings.includes(couplingText) ? couplingText : '';
    const at = legacyBW.indexOf('C' + i);
    const bw = legacy ? at < 0 ? '' : legacyBW[at + 1] : await query(cmd.bandwidth);
    const bandwidth = /^(FULL|FUL|OFF|0)$/.test(bw) ? 'FULL' :
      /^(ON|1|20M|TWE|TWENTY)$/.test(bw) || Number(bw) === 2e7 ? '20M' : '';
    const inverted = binary(await query(cmd.invert));
    const invert = inverted === null ? '' : inverted ? 'ON' : 'OFF';
    const gain = positive((await query(cmd.probe)).split(',').at(-1)!);
    const probe = gain && profile.family === 'tek' ? 1 / gain : gain;
    channels.push({ on, volts, impedance, coupling, bandwidth, invert, probe });
  }
  return { timebase, mode: options.modes.includes(mode) ? mode : '',
    edge: /^(C[1-4]|EX|EX5|EXT|EXT5|EXTERNAL|LINE|ACL|ACLINE|AC|AUX|D\d{1,2})$/.test(edge) ? edge : '', slope, channels };
}

// 先校验型号和当前字段，再把界面值映射为该机型的 SCPI 参数，不从回读文本拼接任意指令。
export function scopeChanges(profile: ScopeProfile, before: ScopeConfig, after: ScopeConfig) {
  const d = scopeDialect(profile);
  const options = scopeOptions(profile);
  const legacy = profile.family === 'siglentE';
  const commands: string[] = [];
  function change<T extends number | string | boolean>(command: string | undefined, a: T | null, b: T | null,
    allowed: T[], format: (value: T) => string = String) {
    if (a === b) return;
    if (!command || a == null || a === '' || b == null || !allowed.includes(b)) throw new Error('UNSUPPORTED ' + command);
    commands.push(command + ' ' + format(b));
  }
  if (before.channels.length !== profile.channels || after.channels.length !== profile.channels) throw new Error('UNSUPPORTED_CHANNEL');
  change(d.timebase, before.timebase, after.timebase, timebases(profile));
  before.channels.forEach((item, i) => {
    const c = d.channel(i + 1);
    const next = after.channels[i];
    change(c.on, item.on, next.on, [true, false], d.switchValue);
    change(c.volts, item.volts, next.volts, voltages(profile, item));
    change(c.impedance, item.impedance, next.impedance, options.impedances);
    change(c.coupling, item.coupling, next.coupling, options.couplings,
      value => legacy && value !== 'GND' ? value[0] + '1M' : value);
    change(c.bandwidth, item.bandwidth, next.bandwidth, options.bandwidths,
      value => (legacy ? 'C' + (i + 1) + ',' : '') + d.bandwidthValues[options.bandwidths.indexOf(value)]);
    change(c.invert, item.invert, next.invert, switches, value => d.switchValue(value === 'ON'));
    change(c.probe, item.probe, next.probe, options.probes, d.probeValue);
  });
  change(d.edge, before.edge, after.edge, options.edges, value => legacy ?
    'EDGE,SR,' + value + ',HT,OFF' : d.source(Number(value[1])));
  change(d.slope, before.slope, after.slope, options.slopes, value => d.slopeValues[slopes.indexOf(value)]);
  change(d.mode, before.mode, after.mode, options.modes, d.modeValue);
  return commands;
}
