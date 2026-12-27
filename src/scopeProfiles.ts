// 指令集依据各型号编程手册及内置 BenchMesh 型号定义。仅在实机身份匹配后启用。
// 同厂的不同系列也可能使用完全不同的命令，不能通过试写命令来推测能力。
import { catalogVendorKey } from './instrumentNames';

export type ScopeFamily = 'siglent' | 'siglentE' | 'rigol' | 'keysight' | 'tek' | 'unit' | 'gw';
export type ScopeProfile = {
  family: ScopeFamily;
  model: string;
  channels: 2 | 4;
  waveform: boolean;
  impedance: 'switchable' | 'fixed' | 'unknown';
};

const manufacturers: Record<ScopeFamily, RegExp> = {
  siglent: /^SIGLENT TECHNOLOGIES$/, siglentE: /^SIGLENT TECHNOLOGIES$/,
  rigol: /^RIGOL TECHNOLOGIES$/, keysight: /^(?:KEYSIGHT|AGILENT) TECHNOLOGIES$/,
  tek: /^TEKTRONIX$/, unit: /^UNI-T TECHNOLOGIES$/, gw: /^(?:GW|GW INSTEK)$/,
};

export function scopeProfileForModel(name: string): ScopeProfile | undefined {
  const model = name.trim().toUpperCase().replace(/\s+/g, '').replace(/^([DM]SO)-X/, '$1X');
  const make = (family: ScopeFamily, waveform: boolean, impedance: ScopeProfile['impedance'] = 'unknown'): ScopeProfile =>
    ({ model, family, channels: /2(?:X(?:HD|PLUS|-E)|Z-E|CS|[ABCGT](?:-S)?)$/.test(model) || /^(?:DHO|MSO5)\d+2$/.test(model) ? 2 : 4,
      waveform, impedance });
  if (/^SDS(?:804|814|824|1102|1104|1202|1204|2104|2204|2354|2504)XHD$/.test(model)
      || /^SDS(?:2102|2104|2202|2204|2354)XPLUS$/.test(model)) {
    return make('siglent', true, model.startsWith('SDS8') ? 'fixed' : /^SDS1\d{3}XHD$/.test(model) ? 'switchable' : 'unknown');
  }
  if (/^SDS(?:1052|1102|1104|1202|1204)X-E$/.test(model)) return make('siglentE', false, 'fixed');
  if (/^(?:DS1054Z|DS(?:1074|1104)Z(?:-S)?(?:PLUS)?|MSO(?:1074|1104)Z(?:-S)?|DS1[12]02Z-E)$/.test(model)) {
    return make('rigol', true, 'fixed');
  }
  if (/^(?:DHO(?:8[01][24]|9[12]4S?|1(?:07|10|20)[24]|4[248]04)|MSO5(?:07[24]|10[24]|204|354)|DS2[123]02A|MSO2[123]02A(?:-S)?)$/.test(model)) {
    return make('rigol', true, /^DHO[89]/.test(model) ? 'fixed' : 'unknown');
  }
  if (/^(?:EDUX10[05]2[AG]|DSOX(?:1102|120[24])[AG]|[DM]SOX(?:20[012][24]A|30[1-9][24]T))$/.test(model)) {
    return make('keysight', true);
  }
  if (/^TBS(?:1052|1072|1102|1202)C$/.test(model)) return make('tek', false, 'fixed');
  if (/^(?:UPO2072|(?:UPO|MSO)210[24])CS$/.test(model)) return make('unit', true);
  if (/^GDS-(?:1054|107[24]|110[24])B$/.test(model)) return make('gw', false);
}

const scopeVendors: Record<ScopeFamily, readonly string[]> = {
  siglent: ['SIGLENT'], siglentE: ['SIGLENT'], rigol: ['RIGOL'], keysight: ['AGILENTHP'],
  tek: ['TEKTRONIX'], unit: ['UNIT'], gw: ['GW', 'GWINSTEK'],
};

export function scopeProfileForDevice(model: string, vendor: string) {
  const profile = scopeProfileForModel(model);
  if (profile && scopeVendors[profile.family].includes(catalogVendorKey(vendor))) return profile;
}

export function identifyScope(model: string, identity?: string, savedVendor?: string) {
  const [vendor, reported] = (identity ?? '').split(',').map(part => part.trim().toUpperCase());
  const profile = reported && scopeProfileForModel(reported);
  if (!profile || !manufacturers[profile.family].test(vendor)) return;
  if (vendor === 'AGILENT TECHNOLOGIES' && !/^[DM]SOX[23]/.test(profile.model)) return;
  const saved = savedVendor === undefined ? scopeProfileForModel(model) : scopeProfileForDevice(model, savedVendor);
  if (saved?.model !== profile.model) return;
  return profile;
}

export function scopeOptions(profile: ScopeProfile) {
  const { family, channels, impedance, model } = profile;
  const isZ = family === 'rigol' && model.includes('Z');
  return {
    edges: Array.from({ length: channels }, (_, i) => 'C' + (i + 1)),
    couplings: ['keysight', 'tek'].includes(family) ? ['DC', 'AC'] : ['DC', 'AC', 'GND'],
    slopes: ['tek', 'siglentE'].includes(family) ? ['RISING', 'FALLING'] : ['RISING', 'FALLING', 'ALTERNATE'],
    bandwidths: ['FULL', '20M'],
    impedances: impedance === 'switchable' ? ['ONEMEG', 'FIFTY'] : [],
    modes: ['keysight', 'tek', 'gw'].includes(family) ? ['AUTO', 'NORMAL'] : ['AUTO', 'NORMAL', 'SINGLE'],
    probes: family === 'tek' ? [1, 10, 100, 1000] : [0.1, 1, 10, 100, 1000],
    timeMin: family === 'rigol' ? 5e-9 : family === 'tek' || /^SDS8[01]4/.test(model) ? 2e-9 : 1e-9,
    timeMax: isZ ? 50 : family === 'siglent' || family === 'rigol' ? 1000 : 100,
    minVolts: isZ ? 0.001 : family === 'gw' ? 0.002 : 0.0005,
  };
}

// 显示使用统一词汇，传输时转换为该系列接受的命令头与参数。
export function scopeDialect({ family }: ScopeProfile) {
  const sig = family === 'siglent';
  const legacy = family === 'siglentE';
  const tek = family === 'tek';
  const gw = family === 'gw';
  const rigol = family === 'rigol';
  const keys = family === 'keysight';
  const unit = family === 'unit';
  const prefix = sig || legacy ? 'C' : tek || gw ? 'CH' : 'CHAN';
  return {
    timebase: legacy ? 'TDIV' : tek ? 'HORizontal:MAIn:SCAle' : rigol ? ':TIMebase:MAIN:SCALe' : ':TIMebase:SCALe',
    mode: legacy ? 'TRMD' : tek ? 'TRIGger:A:MODe' : sig || gw ? ':TRIGger:MODE' : ':TRIGger:SWEep',
    edge: legacy ? 'TRSE' : tek ? 'TRIGger:A:EDGE:SOUrce' : gw || unit ? ':TRIGger:SOURce' : ':TRIGger:EDGE:SOURce',
    slope: legacy ? undefined : tek ? 'TRIGger:A:EDGE:SLOpe' : gw ? ':TRIGger:EDGe:SLOP' : ':TRIGger:EDGE:SLOPe',
    run: sig ? ':TRIGger:RUN' : ':RUN',
    stop: sig ? ':TRIGger:STOP' : ':STOP',
    status: keys ? ':OPERegister:CONDition' : ':TRIGger:STATus',
    source: (ch: number) => prefix + ch,
    modeValue: (v: string) => v === 'NORMAL' && legacy ? 'NORM' : v,
    slopeValues: sig ? ['RISING','FALLING','ALTERNATE'] : tek || gw ? ['RISE','FALL','EITHER']
      : ['POS','NEG', keys ? 'EITH' : unit ? 'ALT' : 'RFAL'],
    bandwidthValues: legacy || unit ? ['OFF','ON'] : tek ? ['FULL','TWENTY'] : gw ? ['FULL','2.000E+07']
      : keys ? ['0','1'] : [sig ? 'FULL' : 'OFF','20M'],
    switchValue: (on: boolean) => sig || legacy || tek || gw ? on ? 'ON' : 'OFF' : on ? '1' : '0',
    probeValue: (v: number) => sig ? 'VALue,' + v.toExponential(2).toUpperCase() : unit ? v + 'X' : String(tek ? 1 / v : v),
    channel(ch: number) {
      const base = ':CHANnel' + ch;
      return {
        on: legacy ? 'C' + ch + ':TRA' : tek ? 'SELect:CH' + ch : base + (sig ? ':SWITch' : ':DISPlay'),
        volts: legacy ? 'C' + ch + ':VDIV' : tek ? 'CH' + ch + ':SCAle' : base + ':SCALe',
        coupling: legacy ? 'C' + ch + ':CPL' : tek ? 'CH' + ch + ':COUPling' : base + ':COUPling',
        impedance: base + ':IMPedance',
        bandwidth: legacy ? 'BWL' : tek ? 'CH' + ch + ':BANdwidth' : base + ':BWLimit',
        invert: legacy ? 'C' + ch + ':INVS' : tek ? 'CH' + ch + ':INVert' : base + ':INVert',
        probe: legacy ? 'C' + ch + ':ATTN' : tek ? 'CH' + ch + ':PRObe:GAIN' : base + (gw ? ':PROBe:RATio' : ':PROBe'),
      };
    },
  };
}
