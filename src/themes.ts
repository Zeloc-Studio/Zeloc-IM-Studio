import { accentColors, colorScheme, defaultAppearance, cursorKinds, cursorLineStyles, cursorMarkerStyles, globalColors, instrumentColors, instrumentKinds, readoutPalettes, studioThemeStyles, themeIds, workflowColors } from './appearance';
import type { Appearance, Display, InstrumentAppearance, InterfaceStyle, StudioThemeStyle, Theme } from './appearance';
import { workbenchChartColors, workbenchChartTypes, workbenchDensities, workbenchGridStyles, workbenchIndicatorColors,
  workbenchLayoutColors, workbenchRangeColors, workbenchWidgetColors, workbenchWidgetTypes } from './workbenchAppearance';

export type ThemePalette = Omit<Appearance, 'theme' | 'language' | 'meterReadoutFormat' | 'themeStyle'>;
type ThemePreset = { name: string; palette: ThemePalette };
export type SavedTheme = ThemePreset & { id: string };
type BuiltInTheme = Exclude<Theme, 'custom'>;
export type AppearanceSettings = Appearance & {
  savedThemes?: SavedTheme[]; activeThemeId?: string;
  builtInPalettes?: Partial<Record<BuiltInTheme, ThemePalette>>;
  studioStyle?: InterfaceStyle;
  themeSettingsVersion?: 3 | 4 | 5;
};

const studioScreen = {
  'screen-bg': '#050608', 'screen-border': '#282d36', 'screen-grid': '#181a1f', 'screen-axis': '#3a3f48',
  'screen-muted': '#8c929d', 'screen-text': '#f1f4f8', 'screen-cursor': '#ff7a80',
};
const studioSignals = { a: '#6db4ff', b: '#ff7a80', c: '#c084fc', d: '#6ee7b7' };
const studioChart = { colors: { ...studioScreen, ...studioSignals } };
const studioInstrument: InstrumentAppearance = {
  colors: { ...studioScreen, ch1: studioSignals.a, ch2: studioSignals.b, ch3: studioSignals.c, ch4: studioSignals.d },
  readouts: { vfd: { background: studioScreen['screen-bg'], border: studioScreen['screen-border'] } },
};
const studioPresentation: Pick<ThemePalette, 'instruments' | 'workbench'> = {
  instruments: { dmm: studioInstrument, supply: studioInstrument, scope: studioInstrument, generator: studioInstrument },
  workbench: { charts: { analysis: studioChart, waveform: studioChart, math: studioChart } },
};

// 冷调白的浅色绘图区沿用通用浅色底，动态量程与各通道用饱和度较高的深色。
const coolChannels = { ch1: '#1164c7', ch2: '#bc3151', ch3: '#7442bd', ch4: '#00745f' };
const coolScreen = {
  ...coolChannels, 'screen-text': '#132946', 'screen-muted': '#405673', 'screen-cursor': '#924300',
  'screen-border': '#a0bad6', 'screen-grid': '#d4e3f2', 'screen-axis': '#7592b3',
};
const coolBlueReadout = {
  background: '#e6f1ff', digits: '#123f83', unit: '#1258ad', border: '#94b6e1', glow: '#9fc9fa', inactive: '#cee2fa',
};

// 内置预设可单独编辑，界面样式和语言始终跟随应用设置。
const studioPalettes: Record<Exclude<BuiltInTheme, 'light' | 'dark'>, ThemePalette> = {
  'studio-dark': {
    ...studioPresentation,
    background: '#08090b', accent: '#6db4ff',
    workflow: {
      canvas: '#090a0d', grid: studioScreen['screen-grid'], panel: '#131417', node: '#1a1c20',
      border: '#474b54', text: '#f3f4f6', muted: '#bac0ca', edge: '#9aa6b5',
      instrument: studioSignals.a, flow: '#ffcc66', analysis: studioSignals.c, selection: studioSignals.a,
      running: '#ffcc66', success: studioSignals.d, failure: '#ff8a8f', trace: studioSignals.a, 'trace-secondary': studioSignals.b,
    },
    colors: {
      bar: '#0e1014', header: '#111419', sidebar: '#101216', input: '#090c10',
      panel: '#15181d', raised: '#1e232b', text: '#f1f4fa', muted: '#bac4d2', dim: '#98a4b4',
      line: '#303641', 'strong-line': '#535f70', selection: '#213a56',
      teal: '#6ee7b7', sky: '#8cc8ff', amber: '#ffcc66', danger: '#ff8a8f', 'danger-fill': '#321a1e',
    },
  },
  'studio-light': {
    background: '#e9f1f8', accent: '#1258ad',
    colors: {
      bar: '#d8ebef', header: '#f6faff', sidebar: '#d9e7f6', input: '#f3f8fe',
      panel: '#ffffff', raised: '#deebf7', text: '#132946', muted: '#344d68', dim: '#4d6379',
      line: '#afc6dd', 'strong-line': '#6d86a1', selection: '#bbdbff',
      teal: '#006655', sky: '#4f44a4', amber: '#884600', danger: '#ae2d4c', 'danger-fill': '#ffe4eb',
      'accent-active': '#124889', 'accent-focus': '#1164c7',
    },
    workflow: {
      canvas: '#e4edf8', grid: '#a3bddb', panel: '#f5faff', node: '#ffffff',
      border: '#8ba2bd', text: '#132946', muted: '#405673', edge: '#536e8e',
      instrument: coolChannels.ch1, flow: '#984508', analysis: coolChannels.ch3, selection: '#124889',
      running: '#a14602', success: '#006655', failure: '#ae2d4c', trace: coolChannels.ch4, 'trace-secondary': coolChannels.ch2,
    },
    instruments: {
      // 万用表第一条曲线与读数共用绿色，第四条换成蓝色，避免多曲线同色。
      dmm: {
        colors: { ...coolScreen, ch1: coolChannels.ch4, ch4: coolChannels.ch1 },
        readouts: { vfd: { background: '#e0f6f1', digits: '#005e52', unit: '#006655', border: '#85c5bb', inactive: '#c4e9e2' } },
      },
      supply: { colors: coolScreen, readouts: { vfd: coolBlueReadout } },
      scope: { colors: coolScreen },
      generator: { colors: coolScreen, readouts: { vfd: coolBlueReadout } },
    },
    workbench: {
      layout: { inspector: '#eef5fc' },
      // 控件的短线按功能分组，不覆盖数据源通道色及选中状态。
      widgets: {
        number: { corner: coolChannels.ch4 }, indicator: { corner: coolChannels.ch4 },
        waveform: { corner: coolChannels.ch1 }, analysis: { corner: coolChannels.ch1 },
        math: { corner: coolChannels.ch3 }, command: { corner: '#984508' },
      },
      number: { range: { track: '#dcecee', fill: '#007668' } },
    },
  },
  default: appearancePalette(defaultAppearance),
};

function builtInDefaults(theme: BuiltInTheme): ThemePalette {
  if (theme !== 'light' && theme !== 'dark') return studioPalettes[theme];
  const index = theme === 'light' ? 1 : 0;
  return { accent: globalColors.accent[index], background: globalColors.background[index] };
}

// v4 曾把预设的全部色值存入设置，即使用户只改了字体。只更新与当时默认值相同的字段。
const previousCoolWhite = {
  background: '#f8fafc', accent: '#3f73b3',
  workflow: {
    canvas: '#edf3f9', grid: '#c4cfdf', panel: '#ffffff', node: '#f8fafc',
    border: '#9aa6b5', text: '#171a1f', muted: '#4c5665', edge: '#64748b',
    instrument: '#2e65a7', flow: '#8a6410', analysis: '#6546a0', selection: '#2e65a7',
    running: '#8a6410', success: '#2c7a6b', failure: '#a5535e', trace: '#3f73b3', 'trace-secondary': '#a5535e',
  },
  colors: {
    bar: '#ffffff', header: '#ffffff', sidebar: '#f6f8fb', input: '#ffffff',
    panel: '#ffffff', raised: '#f0f3f8', text: '#171a1f', muted: '#4c5665', dim: '#606e81',
    line: '#cbd6e5', 'strong-line': '#879bb5', selection: '#cee2fa',
    teal: '#2c7a6b', sky: '#3f73b3', amber: '#8a6410', danger: '#a5535e', 'danger-fill': '#f7e3e5',
    'accent-active': '#2e65a7', 'accent-focus': '#4b82c4',
  },
};

function refreshCoolWhite(palette: ThemePalette): ThemePalette {
  const next = studioPalettes['studio-light'];
  function merge<T extends Record<string, string | undefined>>(current: T | undefined, old: T, defaults: T | undefined) {
    if (!current) return defaults;
    // “恢复联动配色”会移除独立的强调色项，保持这些项缺省，使它们继续跟随主强调色。
    return Object.fromEntries(Object.entries(current).map(([key, value]) =>
      [key, value === old[key] ? defaults?.[key] ?? value : value]));
  }
  return {
    ...palette,
    background: palette.background === previousCoolWhite.background ? next.background : palette.background,
    accent: palette.accent === previousCoolWhite.accent ? next.accent : palette.accent,
    colors: merge(palette.colors, previousCoolWhite.colors, next.colors),
    workflow: merge(palette.workflow, previousCoolWhite.workflow, next.workflow),
    instruments: { ...next.instruments, ...palette.instruments },
    workbench: { ...next.workbench, ...palette.workbench },
  };
}

// 旧的冷调白将整套深空黑屏幕色写进了设置，即使用户只改过字体。
// 仅清理该内置预设里与旧默认值相同的字段，保留用户改色、另存主题和设备覆盖。
function migrateCoolWhite(palette: ThemePalette): ThemePalette {
  function overrides<T extends Record<string, string | undefined>>(colors: T | undefined, original: T | undefined) {
    return Object.fromEntries(Object.entries(colors ?? {}).filter(([key, value]) => value !== original?.[key]));
  }
  const instruments = { ...palette.instruments };
  for (const kind of instrumentKinds) {
    const options = instruments[kind];
    if (!options) continue;
    const readouts = { ...options.readouts };
    if (readouts.vfd) readouts.vfd = overrides(readouts.vfd, studioInstrument.readouts?.vfd);
    instruments[kind] = { ...options, colors: overrides(options.colors, studioInstrument.colors), readouts };
  }
  const charts = { ...palette.workbench?.charts };
  for (const type of workbenchChartTypes) {
    const chart = charts[type];
    if (chart) charts[type] = { ...chart, colors: overrides(chart.colors, studioChart.colors) };
  }
  return { ...palette, instruments, workbench: { ...palette.workbench, charts } };
}

export function restoreAppearanceSettings(settings: AppearanceSettings): AppearanceSettings {
  if (settings === defaultAppearance) return { ...settings, studioStyle: 'studio', themeSettingsVersion: 5 };
  // 下线的预设回到默认主题。若改过该预设的颜色，保留为自定义配色。
  if (settings && !themeIds.includes(settings.theme)) {
    const edited = settings.builtInPalettes?.[settings.theme as BuiltInTheme];
    settings = edited ? { ...settings, ...edited, theme: 'custom' } : { ...settings, theme: 'default' };
  }
  if (settings?.builtInPalettes && Object.keys(settings.builtInPalettes).some(key => !themeIds.includes(key as Theme))) {
    const kept = Object.entries(settings.builtInPalettes).filter(([key]) => themeIds.includes(key as Theme));
    settings = { ...settings, builtInPalettes: Object.fromEntries(kept) };
  }
  // 从旧机迁移时可能只保存了主题和语言。自定义预览也需要完整的基础配色。
  if (!settings?.background || !settings.accent) {
    settings = { ...settings, theme: settings?.theme ?? 'default', language: settings?.language ?? 'zh-CN', background: settings?.background || defaultAppearance.background,
      accent: settings?.accent || defaultAppearance.accent };
  }
  if (settings.themeSettingsVersion === 5) return settings;
  const coolWhite = settings.builtInPalettes?.['studio-light'];
  const builtInPalettes = coolWhite
    ? { ...settings.builtInPalettes, 'studio-light': refreshCoolWhite(settings.themeSettingsVersion === 4 ? coolWhite : migrateCoolWhite(coolWhite)) }
    : settings.builtInPalettes;
  if (settings.themeSettingsVersion === 4 || (settings.themeSettingsVersion === 3
    && (settings.studioStyle === 'classic' || settings.studioStyle === 'studio'))) {
    return { ...settings, builtInPalettes, themeSettingsVersion: 5 };
  }
  const presentation = themePresentation(settings);
  function withoutLegacyStyle(palette: ThemePalette | undefined): ThemePalette | undefined {
    if (!palette) return undefined;
    const { themeStyle: _legacyStyle, ...rest } = palette as ThemePalette & { themeStyle?: StudioThemeStyle };
    return rest;
  }
  function migrateBuiltIn(theme: BuiltInTheme): ThemePalette {
    const palette = settings.builtInPalettes?.[theme] ?? {
      ...builtInDefaults(theme),
      display: settings.display, instruments: settings.instruments, workflow: settings.workflow,
    };
    return { ...presentation, ...withoutLegacyStyle(palette)! };
  }
  return {
    ...settings,
    studioStyle: settings.studioStyle === 'classic' ? 'classic' : 'studio',
    themeSettingsVersion: 5,
    builtInPalettes: { ...builtInPalettes, light: migrateBuiltIn('light'), dark: migrateBuiltIn('dark') },
    savedThemes: settings.savedThemes?.map((saved) => ({
      ...saved, palette: { ...presentation, ...withoutLegacyStyle(saved.palette)! },
    })),
  };
}

function themePresentation({ cornerShape, chineseFont, latinFont, monoFont, fontsByCorner, headerWaveform }: Appearance) {
  return { cornerShape, chineseFont, latinFont, monoFont, fontsByCorner, headerWaveform };
}

function applicationPreferences(settings: AppearanceSettings): Pick<Appearance, 'language' | 'meterReadoutFormat'> {
  return {
    language: settings.language,
    meterReadoutFormat: settings.meterReadoutFormat === 'range' ? 'range' : 'engineering',
  };
}

export function builtInAppearance(settings: AppearanceSettings, theme: BuiltInTheme): Appearance {
  const defaults = builtInDefaults(theme);
  const palette = { ...defaults, ...settings.builtInPalettes?.[theme], theme };
  return { ...palette, themeStyle: interfaceThemeStyle(settings.studioStyle, palette), ...applicationPreferences(settings) };
}

function interfaceThemeStyle(style: InterfaceStyle | undefined, appearance: Pick<Appearance, 'theme' | 'baseScheme' | 'background'>) {
  if (style === 'classic') return undefined;
  return colorScheme(appearance) === 'light' ? 'studio-light' : 'studio-dark';
}

export function resolveAppearance(settings: AppearanceSettings): Appearance {
  const saved = settings.savedThemes?.find(({ id }) => id === settings.activeThemeId);
  if (!saved && settings.theme !== 'custom') return builtInAppearance(settings, settings.theme);
  const palette = saved ? { ...saved.palette, theme: 'custom' as const } : settings;
  return { ...palette, themeStyle: interfaceThemeStyle(settings.studioStyle, palette), ...applicationPreferences(settings) };
}

const themeFormat = 'labdeck.theme';
export const themeNameLimit = 80;

export function appearancePalette(appearance: Appearance): ThemePalette {
  const { accent, background, colors, display, instruments, workflow, workbench, cursors, baseScheme } = appearance;
  return { accent, background, colors, display, instruments, workflow, workbench, cursors,
    baseScheme, ...themePresentation(appearance) };
}

export function themePalette(appearance: Appearance): ThemePalette {
  return { ...appearancePalette(appearance), baseScheme: appearance.theme === 'custom' ? appearance.baseScheme : colorScheme(appearance) };
}

// 编辑自定义主题从切换前实际显示的外观开始，避免把首选项或主题库本身复制进调色板。
export function chooseTheme(settings: AppearanceSettings, theme: Theme, activeThemeId?: string): AppearanceSettings {
  const palette = theme === 'custom' && !activeThemeId ? structuredClone(themePalette(resolveAppearance(settings))) : {};
  return { ...settings, ...palette, theme, activeThemeId };
}

export function uniqueThemeName(name: string, themes: Pick<SavedTheme, 'name'>[]) {
  const used = new Set(themes.map((theme) => theme.name));
  let candidate = name;
  for (let number = 2; used.has(candidate); number++) {
    const suffix = ` (${number})`;
    candidate = name.slice(0, themeNameLimit - suffix.length).trimEnd() + suffix;
  }
  return candidate;
}

export function encodeTheme({ name, palette }: ThemePreset) {
  return JSON.stringify({ format: themeFormat, version: 2, name, palette }, null, 2);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isHex(value: unknown): value is string {
  return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
}

function isColorMap(value: unknown, allowed: object) {
  return value === undefined || (isRecord(value) && Object.entries(value).every(([key, color]) =>
    Object.hasOwn(allowed, key) && isHex(color)));
}

function isDisplay(value: unknown): value is Display {
  return typeof value === 'string' && Object.hasOwn(readoutPalettes, value);
}

export function isInstrumentAppearance(value: unknown): value is InstrumentAppearance {
  return isRecord(value)
    && Object.keys(value).every((key) => ['display', 'trace', 'colors', 'readouts'].includes(key))
    && (value.display === undefined || isDisplay(value.display))
    && (value.trace === undefined || value.trace === 'line' || value.trace === 'dots')
    && isColorMap(value.colors, instrumentColors)
    && (value.readouts === undefined || (isRecord(value.readouts) && Object.entries(value.readouts).every(
      ([display, colors]) => isDisplay(display) && isColorMap(colors, readoutPalettes[display]),
    )));
}

function isOptionalRecord(value: unknown, validate: (record: Record<string, unknown>) => boolean) {
  return value === undefined || (isRecord(value) && validate(value));
}

function isFontName(value: unknown) {
  return value === undefined || typeof value === 'string';
}

function isWorkbenchAppearance(value: unknown) {
  return isOptionalRecord(value, (options) =>
    Object.keys(options).every((key) => ['layout', 'widgets', 'charts', 'number', 'indicator', 'grid', 'corners', 'density'].includes(key))
    && isColorMap(options.layout, workbenchLayoutColors)
    && isColorMap(options.indicator, workbenchIndicatorColors)
    && (options.grid === undefined || workbenchGridStyles.some((style) => style === options.grid))
    && (options.corners === undefined || options.corners === 'corners' || options.corners === 'none')
    && (options.density === undefined || workbenchDensities.some((density) => density === options.density))
    && isOptionalRecord(options.widgets, (widgets) => Object.entries(widgets).every(([key, palette]) =>
      workbenchWidgetTypes.some((type) => type === key) && isColorMap(palette, workbenchWidgetColors)))
    && isOptionalRecord(options.charts, (charts) => Object.entries(charts).every(([key, chart]) =>
      workbenchChartTypes.some((type) => type === key) && isRecord(chart)
      && Object.keys(chart).every((field) => field === 'colors' || field === 'trace') && isColorMap(chart.colors, workbenchChartColors)
      && isOptionalRecord(chart.trace, (trace) => Object.entries(trace).every(([field, val]) =>
        field === 'render' ? val === 'vector' || val === 'points' : ['sinc', 'mask'].includes(field) && typeof val === 'boolean'))))
    && isOptionalRecord(options.number, (number) => Object.keys(number).every((key) => ['display', 'readouts', 'range'].includes(key))
      && (number.display === undefined || isDisplay(number.display)) && isColorMap(number.range, workbenchRangeColors)
      && isOptionalRecord(number.readouts, (readouts) => Object.entries(readouts).every(([display, colors]) =>
        isDisplay(display) && isColorMap(colors, readoutPalettes[display])))));
}

function isThemePalette(value: unknown): value is ThemePalette {
  return isRecord(value)
    && Object.keys(value).every((key) => ['background', 'accent', 'colors', 'display', 'instruments', 'workflow', 'workbench', 'cursors',
      'baseScheme', 'themeStyle', 'cornerShape', 'chineseFont', 'latinFont', 'monoFont', 'fontsByCorner', 'headerWaveform'].includes(key))
    && isHex(value.background) && isHex(value.accent)
    && (value.baseScheme === undefined || value.baseScheme === 'light' || value.baseScheme === 'dark')
    && (value.themeStyle === undefined || studioThemeStyles.some((style) => style === value.themeStyle))
    && (value.cornerShape === undefined || value.cornerShape === 'square' || value.cornerShape === 'rounded')
    && (value.headerWaveform === undefined || value.headerWaveform === 'cycle' || value.headerWaveform === 'static')
    && isFontName(value.chineseFont) && isFontName(value.latinFont) && isFontName(value.monoFont)
    && isOptionalRecord(value.fontsByCorner, (shapes) => Object.entries(shapes).every(([shape, fonts]) =>
      (shape === 'square' || shape === 'rounded') && isRecord(fonts)
      && Object.entries(fonts).every(([key, font]) => (key === 'chineseFont' || key === 'latinFont' || key === 'monoFont') && isFontName(font))))
    && isColorMap(value.colors, { ...globalColors, ...accentColors })
    && isColorMap(value.workflow, workflowColors)
    && isWorkbenchAppearance(value.workbench)
    && isOptionalRecord(value.cursors, (cursors) => Object.entries(cursors).every(([kind, cursor]) =>
      cursorKinds.some((item) => item === kind) && isRecord(cursor)
      && Object.keys(cursor).every((key) => ['color', 'line', 'marker'].includes(key))
      && (cursor.color === undefined || isHex(cursor.color))
      && (cursor.line === undefined || cursorLineStyles.some((line) => line === cursor.line))
      && (cursor.marker === undefined || cursorMarkerStyles.some((marker) => marker === cursor.marker))))
    && (value.display === undefined || isDisplay(value.display))
    && (value.instruments === undefined || (isRecord(value.instruments) && Object.entries(value.instruments).every(
      ([kind, options]) => instrumentKinds.some((instrument) => instrument === kind) && isInstrumentAppearance(options),
    )));
}

export function decodeTheme(contents: string, currentAppearance?: Appearance): ThemePreset {
  // Imported palettes feed CSS variables. Accept only recognized palette keys and hex values.
  const file: unknown = JSON.parse(contents);
  if (!isRecord(file) || file.format !== themeFormat || (file.version !== 1 && file.version !== 2) || !isThemePalette(file.palette)
    || typeof file.name !== 'string' || !file.name.trim() || file.name.trim().length > themeNameLimit) {
    throw new Error('Invalid Zeloc I&M Studio theme');
  }
  // Version 1 theme files used the application's active font, corner and waveform preferences.
  const palette = file.version === 1 && currentAppearance
    ? { ...themePresentation(currentAppearance), ...file.palette }
    : file.palette;
  const { themeStyle: _legacyStyle, ...portablePalette } = palette as ThemePalette & { themeStyle?: StudioThemeStyle };
  return { name: file.name.trim(), palette: portablePalette };
}
