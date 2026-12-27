import { createContext, useContext, useLayoutEffect, useMemo } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import defaultTheme from './defaultTheme.json';
import type { Language } from './i18n';
import type { WorkbenchAppearance } from './workbenchAppearance';

export const studioThemeStyles = ['studio-dark', 'studio-light'] as const;
export type StudioThemeStyle = typeof studioThemeStyles[number];
export type InterfaceStyle = 'classic' | 'studio';
export const lightThemeIds = ['light', 'studio-light'] as const;
export const themeIds = ['default', 'dark', 'studio-dark', ...lightThemeIds, 'custom'] as const;
export type Theme = typeof themeIds[number];
export type CornerShape = 'square' | 'rounded';
export type InterfaceFontKey = 'chineseFont' | 'latinFont' | 'monoFont';
export type Display = 'vfd' | 'matrix' | 'oled' | 'nixie';
export const instrumentKinds = ['dmm', 'supply', 'scope', 'generator'] as const;
export type Instrument = typeof instrumentKinds[number];
export type TraceStyle = 'line' | 'dots';
export const cursorKinds = ['trend', 'waveform'] as const;
export const cursorLineStyles = ['solid', 'dashed', 'dotted'] as const;
export const cursorMarkerStyles = ['filled', 'hollow'] as const;
export type CursorKind = typeof cursorKinds[number];
export type CursorAppearance = {
  color?: string;
  line?: typeof cursorLineStyles[number];
  marker?: typeof cursorMarkerStyles[number];
};
const legacyFontNames = {
  chinese: { sans: 'Microsoft YaHei UI', song: 'SimSun', kai: 'KaiTi' },
  latin: { inter: 'Inter Variable', arial: 'Arial', georgia: 'Georgia', mono: 'IBM Plex Mono' },
  mono: { mono: 'IBM Plex Mono' },
};
const defaultFonts = { chinese: 'Microsoft YaHei UI', latin: 'Inter Variable', mono: 'IBM Plex Mono' } as const;

export function selectedFont(value: string | undefined, language: keyof typeof legacyFontNames) {
  const selected = (typeof value === 'string' ? value.trim() : '') || defaultFonts[language];
  const knownFamilies: Record<string, string> = legacyFontNames[language];
  return Object.hasOwn(knownFamilies, selected) ? knownFamilies[selected] : selected;
}

function quoteFont(family: string) {
  return `"${family.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

const chineseRanges = 'U+2E80-2FFF,U+3000-303F,U+3100-312F,U+31A0-31EF,U+3400-4DBF,U+4E00-9FFF,U+F900-FAFF,U+FE10-FE1F,U+FE30-FE4F,U+FF00-FFEF,U+20000-323AF';

export interface Appearance {
  theme: Theme;
  language: Language;
  baseScheme?: 'light' | 'dark';
  themeStyle?: StudioThemeStyle;
  cornerShape?: CornerShape;
  chineseFont?: string;
  latinFont?: string;
  monoFont?: string;
  fontsByCorner?: Partial<Record<CornerShape, Pick<Appearance, InterfaceFontKey>>>;
  headerWaveform?: 'cycle' | 'static';
  meterReadoutFormat?: 'engineering' | 'range';
  display?: Display;
  accent: string;
  background: string;
  colors?: Partial<Record<GlobalColor, string>>;
  instruments?: Partial<Record<Instrument, InstrumentAppearance>>;
  workflow?: Partial<Record<WorkflowColor, string>>;
  workbench?: WorkbenchAppearance;
  cursors?: Partial<Record<CursorKind, CursorAppearance>>;
}

export type InstrumentAppearance = {
  display?: Display;
  trace?: TraceStyle;
  colors?: Partial<Record<InstrumentColor, string>>;
  readouts?: Partial<Record<Display, Partial<Record<ReadoutColor, string>>>>;
};

export const globalColors = {
  background: ['#24282c', '#e5e8e9'], bar: ['#30363b', '#edf0f1'],
  header: ['#2c3339', '#f7f9fa'], sidebar: ['#2a3137', '#f0f4f5'], input: ['#20272d', '#ffffff'],
  panel: ['#323a41', '#fafbfc'], raised: ['#3e4952', '#eaf0f2'],
  text: ['#f3f6f7', '#233037'], muted: ['#c8d0d4', '#3f5059'], dim: ['#aebbc1', '#50616a'],
  line: ['#4c5963', '#c2cfd5'], 'strong-line': ['#788995', '#81959e'],
  accent: ['#a6d3ed', '#185c80'], selection: ['#315c77', '#c4deeb'],
  teal: ['#a3dc8b', '#216d39'], sky: ['#a4c1ed', '#3658ab'],
  amber: ['#f0d676', '#7a5b00'], danger: ['#ff9ba9', '#a03932'],
  'danger-fill': ['#682139', '#85352d'],
} as const;
export const accentColors = {
  'accent-solid': null,
  'accent-active': null,
  'accent-focus': null,
  'accent-line': ['line', 0.42],
  'accent-fill': ['panel', 0.12],
  'accent-trim': ['strong-line', 0.62],
} as const;
export type AccentColor = keyof typeof accentColors;
export type GlobalColor = keyof typeof globalColors | AccentColor;

function isAccentColor(key: GlobalColor): key is AccentColor {
  return Object.hasOwn(accentColors, key);
}

function mixHex(accent: string, base: string, weight: number) {
  return '#' + [1, 3, 5].map((offset) => {
    const a = Number.parseInt(accent.slice(offset, offset + 2), 16);
    const b = Number.parseInt(base.slice(offset, offset + 2), 16);
    return Math.round(a * weight + b * (1 - weight)).toString(16).padStart(2, '0');
  }).join('');
}

export const workflowColors = {
  canvas: ['#171e25', '#e7edf1'],
  grid: ['#465561', '#aab7c2'],
  panel: ['#28323b', '#f4f7f9'],
  node: ['#303c46', '#ffffff'],
  border: ['#566676', '#9eabb6'],
  text: ['#eef4f9', '#253341'],
  muted: ['#b5c5d2', '#526477'],
  instrument: ['#7ad5f0', '#14718b'],
  flow: ['#f0c375', '#8b5a0f'],
  analysis: ['#c4acff', '#644bb1'],
  edge: ['#92a8bb', '#647a90'],
  selection: ['#9dd9ff', '#075f9b'],
  running: ['#ffd081', '#8b520b'],
  success: ['#a3df9e', '#287443'],
  failure: ['#ff9ba9', '#ac3545'],
  trace: ['#76d9c0', '#127964'],
  'trace-secondary': ['#e7b87b', '#8d541d'],
} as const;
export type WorkflowColor = keyof typeof workflowColors;

const darkScreen = {
  'screen-bg': '#0b1012', 'screen-border': '#415052',
  'screen-muted': '#adbbbe', 'screen-text': '#e7eefc',
  'screen-grid': '#243237', 'screen-axis': '#4b5756', 'screen-cursor': '#e7b65c',
  ch1: '#f2dc62', ch2: '#90e174', ch3: '#79c9ff', ch4: '#fb93c8',
} as const;
const lightScreen = {
  'screen-bg': '#f8fbfd', 'screen-border': '#bfced8',
  'screen-muted': '#455e70', 'screen-text': '#1d3345',
  'screen-grid': '#dce6ed', 'screen-axis': '#849aaa', 'screen-cursor': '#994700',
  ch1: '#155cb0', ch2: '#b7374a', ch3: '#7041b0', ch4: '#006e5e',
} as const satisfies Record<keyof typeof darkScreen, string>;
export const instrumentColors = {
  panel: '', border: '', label: '', control: '', 'control-bg': '', 'control-text': '',
  ...darkScreen,
} as const;
export type InstrumentColor = keyof typeof instrumentColors;
export const instrumentChannelKeys = ['ch1', 'ch2', 'ch3', 'ch4'] as const;

export const readoutPalettes = {
  vfd: { digits: '#b0f7a0', background: '#0d1511', border: '#435a4d', unit: '#b0f7a0', glow: '#75d67e', inactive: '#203d2b' },
  matrix: { digits: '#ffff88', background: '#140f08', border: '#5c502a', unit: '#ffff8e', glow: '#ffff00', inactive: '#403817' },
  oled: { digits: '#e7f5ff', background: '#07111b', border: '#465e78', unit: '#e7f5ff', glow: '#92caef', inactive: '#182638' },
  nixie: { digits: '#ffb45d', background: '#140d09', border: '#604531', unit: '#ffc093', glow: '#ff5417', inactive: '#382015' },
} as const;
export type ReadoutColor = keyof typeof readoutPalettes.vfd;
// 浅色读数降低未点亮段和光晕的对比度，保留各读数样式自身的色相。
const lightReadouts = {
  vfd: { digits: '#005b4a', background: '#eef8f4', border: '#b1d1c6', unit: '#006353', glow: '#a7dacc', inactive: '#d7ebe4' },
  matrix: { digits: '#6a4a04', background: '#fffaeb', border: '#dccb9e', unit: '#745307', glow: '#f2d996', inactive: '#f1e9d3' },
  oled: { digits: '#163d6a', background: '#eef5ff', border: '#bbcfe4', unit: '#1d5186', glow: '#a6c9ed', inactive: '#dae7f5' },
  nixie: { digits: '#892c0a', background: '#fff6ee', border: '#e8bea8', unit: '#903408', glow: '#f4ad77', inactive: '#f3e2d7' },
} as const satisfies Record<Display, Record<ReadoutColor, string>>;
const channelColors = {
  dmm: ['#b0f7a0', '#90e174'],
  supply: ['#a6d3ed', '#90e174', '#79c9ff'],
  scope: [instrumentColors.ch1, instrumentColors.ch2, instrumentColors.ch3, instrumentColors.ch4],
  generator: ['#f2dc62', '#90e174'],
} as const;

// 内置预设与导出的 v2 主题文件使用相同格式，字段完整性由主题往返测试检查。
export const defaultAppearance: Appearance = {
  ...defaultTheme.palette as Omit<Appearance, 'language' | 'theme' | 'meterReadoutFormat'>,
  theme: 'default',
  language: 'zh-CN',
  meterReadoutFormat: 'engineering',
};

const Context = createContext(defaultAppearance);
export const useAppearance = () => useContext(Context);

function relativeLuminance(hex: string) {
  const [r, g, b] = (hex.match(/[\da-f]{2}/gi) ?? ['00', '00', '00']).map((value) => {
    const channel = Number.parseInt(value, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}

export function isLightColor(hex: string) {
  return relativeLuminance(hex) > 0.179;
}

export function contrastText(background: string) {
  const luminance = relativeLuminance(background) + 0.05;
  const darkInk = '#11232d';
  const darkContrast = luminance / (relativeLuminance(darkInk) + 0.05);
  const lightContrast = 1.05 / luminance;
  if (darkContrast >= lightContrast && darkContrast >= 4.5) return darkInk;
  return lightContrast >= 4.5 ? '#ffffff' : '#000000';
}

export function colorScheme(appearance: Pick<Appearance, 'theme' | 'baseScheme' | 'background'>) {
  return appearance.theme === 'custom'
    ? appearance.baseScheme ?? (isLightColor(appearance.background) ? 'light' : 'dark')
    : lightThemeIds.some((id) => id === appearance.theme) ? 'light' : 'dark';
}

export function globalColor(appearance: Appearance, key: GlobalColor): string {
  if (key === 'accent' || key === 'background') return appearance[key];
  const override = appearance.colors?.[key];
  if (override) return override;
  if (isAccentColor(key)) {
    const mix = accentColors[key];
    return mix ? mixHex(appearance.accent, globalColor(appearance, mix[0]), mix[1]) : appearance.accent;
  }
  return globalColors[key][colorScheme(appearance) === 'light' ? 1 : 0];
}

export function workflowColor(appearance: Appearance, key: WorkflowColor) {
  return appearance.workflow?.[key] ?? workflowColors[key][colorScheme(appearance) === 'light' ? 1 : 0];
}

export function workflowCss(appearance: Appearance): CSSProperties {
  return Object.fromEntries((Object.keys(workflowColors) as WorkflowColor[]).map((key) =>
    ['--workflow-' + key, workflowColor(appearance, key)])) as CSSProperties;
}

export function instrumentColor(appearance: Appearance, instrument: Instrument, key: InstrumentColor): string {
  const override = appearance.instruments?.[instrument]?.colors?.[key];
  if (override) return override;
  if (key === 'panel') return globalColor(appearance, 'panel');
  if (key === 'border') return globalColor(appearance, 'line');
  if (key === 'label') return globalColor(appearance, 'text');
  if (key === 'control') return globalColor(appearance, 'accent');
  if (key === 'control-bg') return globalColor(appearance, 'raised');
  if (key === 'control-text') return globalColor(appearance, 'muted');
  if (colorScheme(appearance) === 'light') {
    // 万用表主曲线沿用读数的绿色，第四条曲线改用蓝色，避免同窗重色。
    if (instrument === 'dmm' && key === 'ch1') return lightScreen.ch4;
    if (instrument === 'dmm' && key === 'ch4') return lightScreen.ch1;
    return lightScreen[key];
  }
  if (/^ch[1-4]$/.test(key)) return channelColors[instrument][Number(key[2]) - 1] ?? instrumentColors[key];
  return instrumentColors[key];
}

export function instrumentCss(appearance: Appearance, instrument: Instrument, traceChannel: typeof instrumentChannelKeys[number] = 'ch1'): CSSProperties {
  const options = appearance.instruments?.[instrument]?.colors;
  const colors: Record<string, string> = {};
  for (const [key, value] of Object.entries(options ?? {})) {
    colors[key.startsWith('screen-') ? '--' + key : '--instrument-' + key] = value;
  }
  if (options?.panel) colors['--panel'] = options.panel;
  if (options?.border) {
    colors['--line'] = options.border;
    colors['--strong-line'] = options.border;
  }
  if (options?.label) colors['--text'] = options.label;
  if (options?.['control-bg']) colors['--raised'] = options['control-bg'];
  if (options?.['control-text']) colors['--muted'] = options['control-text'];
  if (options?.control) {
    colors['--accent'] = options.control;
    colors['--accent-solid'] = options.control;
    colors['--accent-active'] = options.control;
    colors['--accent-focus'] = options.control;
    colors['--accent-line'] = options.control;
    colors['--accent-fill'] = 'color-mix(in srgb, ' + options.control + ' 12%, ' + instrumentColor(appearance, instrument, 'panel') + ')';
    colors['--on-accent'] = contrastText(options.control);
  }
  instrumentChannelKeys.forEach((key, index) => {
    const color = instrumentColor(appearance, instrument, key);
    colors['--instrument-' + key] = color;
    colors['--screen-' + 'abcd'[index]] = color;
  });
  colors['--trace'] = instrumentColor(appearance, instrument, traceChannel);
  return colors as CSSProperties;
}

export function displayFor(appearance: Appearance, instrument: Instrument) {
  return appearance.instruments?.[instrument]?.display ?? appearance.display ?? 'vfd';
}

export function traceFor(appearance: Appearance, instrument: Instrument): TraceStyle {
  const legacyDots = (instrument === 'scope' || instrument === 'generator') && appearance.display === 'matrix';
  return appearance.instruments?.[instrument]?.trace ?? (legacyDots ? 'dots' : 'line');
}

export function readoutPalette(appearance: Appearance, instrument: Instrument, display: Display) {
  const palettes = colorScheme(appearance) === 'light' ? lightReadouts : readoutPalettes;
  return { ...palettes[display], ...appearance.instruments?.[instrument]?.readouts?.[display] };
}

export function resolveInstrumentAppearance(appearance: Appearance, instrument: Instrument, overrides: InstrumentAppearance): Appearance {
  const defaults = appearance.instruments?.[instrument];
  const readouts = { ...defaults?.readouts };
  for (const display of Object.keys(overrides.readouts ?? {}) as Display[]) {
    readouts[display] = { ...readouts[display], ...overrides.readouts?.[display] };
  }
  // Merge individual fields so an override never copies unrelated theme defaults.
  const cursorColor = overrides.colors?.['screen-cursor'];
  return {
    ...appearance,
    instruments: { ...appearance.instruments, [instrument]: {
      display: overrides.display ?? defaults?.display,
      trace: overrides.trace ?? defaults?.trace,
      colors: { ...defaults?.colors, ...overrides.colors },
      readouts,
    } },
    cursors: cursorColor ? {
      trend: { ...appearance.cursors?.trend, color: cursorColor },
      waveform: { ...appearance.cursors?.waveform, color: cursorColor },
    } : appearance.cursors,
  };
}

export function InstrumentAppearanceScope({ instrument, overrides, children }: {
  instrument: Instrument; overrides?: InstrumentAppearance; children: ReactNode;
}) {
  const appearance = useAppearance();
  const resolved = useMemo(() => overrides ? resolveInstrumentAppearance(appearance, instrument, overrides) : appearance,
    [appearance, instrument, overrides]);
  return <Context.Provider value={resolved}>{children}</Context.Provider>;
}

export function AppearanceProvider({ appearance, children }: { appearance: Appearance; children: ReactNode }) {
  const scheme = colorScheme(appearance);
  const fonts = appearance.fontsByCorner?.[appearance.cornerShape ?? 'square'];
  const chinese = selectedFont(fonts?.chineseFont?.trim() || appearance.chineseFont, 'chinese');
  const latin = selectedFont(fonts?.latinFont?.trim() || appearance.latinFont, 'latin');
  const mono = selectedFont(fonts?.monoFont?.trim() || appearance.monoFont, 'mono');

  useLayoutEffect(() => {
    // Maple 使用随包字体，避免本机安装的同名字体覆盖内置版本。
    if (chinese === 'Maple Mono NF CN') return;
    const face = new FontFace('LabDeck CJK', `local(${quoteFont(chinese)}), local(${quoteFont(chinese + ' Regular')})`, {
      unicodeRange: chineseRanges,
    });
    document.fonts.add(face);
    return () => { document.fonts.delete(face); };
  }, [chinese]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = appearance.theme;
    root.dataset.scheme = scheme;
    // 无设备归属的记录图、终端装饰和分析图从根节点继承，设备及工作台仍可逐项覆盖。
    const screen = scheme === 'light' ? lightScreen : darkScreen;
    for (const [key, value] of Object.entries(screen)) {
      if (key.startsWith('screen-')) root.style.setProperty('--' + key, value);
    }
    instrumentChannelKeys.forEach((key, index) => root.style.setProperty('--screen-' + 'abcd'[index], screen[key]));
    root.style.setProperty('--screen-e', scheme === 'light' ? '#995402' : '#ffa978');
    if (appearance.themeStyle) root.dataset.themeStyle = appearance.themeStyle;
    else delete root.dataset.themeStyle;
    root.dataset.cornerShape = appearance.cornerShape === 'rounded' ? 'rounded' : 'square';
    root.style.setProperty('--custom-accent', appearance.accent);
    root.style.setProperty('--custom-background', appearance.background);
    root.style.setProperty('--ui-font-zh', quoteFont(chinese));
    root.style.setProperty('--ui-font-en', quoteFont(latin));
    root.style.setProperty('--ui-font-mono', quoteFont(mono));
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', appearance.background);
    root.style.setProperty('--custom-on-accent', contrastText(globalColor(appearance, 'accent-solid')));
    root.style.setProperty('--on-selection', contrastText(globalColor(appearance, 'selection')));
    root.style.setProperty('--on-danger', contrastText(globalColor(appearance, 'danger-fill')));
    for (const key of Object.keys(globalColors) as (keyof typeof globalColors)[]) {
      if (key === 'accent' || key === 'background') continue;
      root.style.setProperty('--custom-' + key, globalColor(appearance, key));
    }
    // An unset accent role keeps its local CSS fallback, including workbench and instrument colors.
    for (const key of Object.keys(accentColors) as AccentColor[]) {
      root.style.setProperty('--custom-' + key, appearance.colors?.[key] ?? '');
    }
  }, [appearance, scheme, chinese, latin, mono]);

  return <Context.Provider value={appearance}>{children}</Context.Provider>;
}
