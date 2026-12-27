import type { CSSProperties } from 'react';
import { globalColor, instrumentColor, instrumentCss, contrastText, readoutPalette, traceFor } from './appearance';
import type { Appearance, Display, GlobalColor, Instrument, InstrumentColor, ReadoutColor, instrumentChannelKeys } from './appearance';
import type { ChartStyle } from './chartTrace';
import { widgetTypeKeys } from './workbench';

export const workbenchLayoutColors = {
  canvas: 'background', grid: 'text', sidebar: 'sidebar', inspector: 'sidebar', status: 'bar',
  toolbar: 'bar', text: 'text', muted: 'muted', line: 'line', accent: 'accent',
} as const satisfies Record<string, GlobalColor>;
export const workbenchWidgetColors = {
  background: 'panel', title: 'label', detail: 'control-text', corner: 'control', selected: 'control',
  'button-bg': 'control-bg', 'button-text': 'label', line: 'border',
} as const satisfies Record<string, InstrumentColor>;
export const workbenchChartColors = {
  'screen-bg': '#0b1012', 'screen-border': '#415052', 'screen-text': '#e7eefc', 'screen-muted': '#adbbbe',
  'screen-grid': '#243237', 'screen-axis': '#4b5756', 'screen-cursor': '#e7b65c',
  a: '#f2dc62', b: '#90e174', c: '#79c9ff', d: '#fb93c8',
} as const;
export const workbenchRangeColors = { track: 'background', border: 'line', fill: 'accent', overload: 'danger' } as const satisfies Record<string, GlobalColor>;
export const workbenchIndicatorColors = { on: 'teal', off: 'dim' } as const satisfies Record<string, GlobalColor>;
export const workbenchWidgetTypes = ['all', ...widgetTypeKeys] as const;
export const workbenchChartTypes = ['analysis', 'waveform', 'math'] as const;
export const workbenchGridStyles = ['dots', 'lines', 'none'] as const;
export const workbenchDensities = ['normal', 'compact'] as const;

type Colors<T> = Partial<Record<keyof T, string>>;
export type WorkbenchWidgetType = typeof workbenchWidgetTypes[number];
export type WorkbenchChartType = typeof workbenchChartTypes[number];
export type WorkbenchAppearance = {
  layout?: Colors<typeof workbenchLayoutColors>;
  widgets?: Partial<Record<WorkbenchWidgetType, Colors<typeof workbenchWidgetColors>>>;
  charts?: Partial<Record<WorkbenchChartType, { colors?: Colors<typeof workbenchChartColors>; trace?: Partial<ChartStyle> }>>;
  number?: { display?: Display; readouts?: Partial<Record<Display, Partial<Record<ReadoutColor, string>>>>; range?: Colors<typeof workbenchRangeColors> };
  indicator?: Colors<typeof workbenchIndicatorColors>;
  grid?: typeof workbenchGridStyles[number];
  /** Retained for themes exported before the panel trim changed to a single line. */
  corners?: 'corners' | 'none';
  density?: typeof workbenchDensities[number];
};

export function workbenchLayoutColor(appearance: Appearance, key: keyof typeof workbenchLayoutColors) {
  return appearance.workbench?.layout?.[key] ?? globalColor(appearance, workbenchLayoutColors[key]);
}

export function workbenchLayoutCss(appearance: Appearance, status = false): CSSProperties {
  const { layout, grid, density } = appearance.workbench ?? {};
  const css: Record<string, string> = {};
  for (const [key, value] of Object.entries(layout ?? {})) css['--bench-' + key] = value;
  if (layout?.accent) {
    css['--accent'] = layout.accent;
    css['--accent-solid'] = layout.accent;
    css['--accent-active'] = layout.accent;
    css['--accent-focus'] = layout.accent;
    css['--on-accent'] = contrastText(layout.accent);
    css['--accent-line'] = 'color-mix(in srgb, var(--accent) 42%, var(--line))';
    css['--accent-fill'] = 'color-mix(in srgb, var(--accent) 12%, var(--panel))';
    css['--chassis-mark'] = 'color-mix(in srgb, var(--accent) 62%, var(--strong-line))';
  }
  if (layout?.text) css['--text'] = layout.text;
  if (layout?.muted) css['--muted'] = layout.muted;
  if (layout?.line) css['--line'] = layout.line;
  if (status) return css as CSSProperties;
  if (grid === 'none') css['--bench-grid-image'] = 'none';
  if (grid === 'lines') {
    const line = 'color-mix(in srgb, var(--bench-grid, var(--text)) 9%, transparent)';
    css['--bench-grid-image'] = `linear-gradient(${line} 1px, transparent 1px), linear-gradient(90deg, ${line} 1px, transparent 1px)`;
  }
  if (density === 'compact') css['--bench-widget-padding'] = '4px';
  return css as CSSProperties;
}

const widgetVariables = {
  background: '--panel', title: '--text', detail: '--muted', corner: '--bench-trim', selected: '--bench-selected',
  'button-bg': '--raised', 'button-text': '--bench-button-text', line: '--line',
} as const;

export function workbenchWidgetColor(appearance: Appearance, type: WorkbenchWidgetType, key: keyof typeof workbenchWidgetColors) {
  const options = appearance.workbench;
  const instrument = type === 'waveform' ? 'scope' : 'dmm';
  return options?.widgets?.[type]?.[key] ?? options?.widgets?.all?.[key]
    ?? (key === 'selected' ? workbenchLayoutColor(appearance, 'accent') : instrumentColor(appearance, instrument, workbenchWidgetColors[key]));
}

export function workbenchWidgetCss(appearance: Appearance, type: WorkbenchWidgetType, instrument: Instrument, channel?: typeof instrumentChannelKeys[number]): CSSProperties {
  const options = appearance.workbench;
  const css = { ...instrumentCss(appearance, instrument, channel) } as Record<string, string>;
  const palette = { ...options?.widgets?.all, ...options?.widgets?.[type] };
  for (const [key, value] of Object.entries(palette)) css[widgetVariables[key as keyof typeof widgetVariables]] = value;
  if (palette.line) css['--strong-line'] = palette.line;
  if (type === 'number') {
    for (const [key, value] of Object.entries(options?.number?.range ?? {})) css['--bench-range-' + key] = value;
  }
  if (type === 'indicator') {
    for (const [key, value] of Object.entries(options?.indicator ?? {})) css['--bench-indicator-' + key] = value;
  }
  return css as CSSProperties;
}

export function workbenchChartCss(appearance: Appearance, type: WorkbenchChartType): CSSProperties {
  const colors = appearance.workbench?.charts?.[type]?.colors;
  const css: Record<string, string> = {};
  for (const [key, value] of Object.entries(colors ?? {})) {
    css[key.startsWith('screen-') ? '--' + key : '--screen-' + key] = value;
    if (/^[a-d]$/.test(key)) css['--instrument-ch' + ('abcd'.indexOf(key) + 1)] = value;
  }
  return css as CSSProperties;
}

export function workbenchChartStyle(appearance: Appearance, type: WorkbenchChartType, instrument?: 'scope' | 'generator'): ChartStyle {
  return {
    render: instrument && traceFor(appearance, instrument) === 'dots' ? 'points' : 'vector', sinc: false, mask: false,
    ...appearance.workbench?.charts?.[type]?.trace,
  };
}

export function workbenchReadoutPalette(appearance: Appearance, instrument: Instrument, display: Display) {
  return { ...readoutPalette(appearance, instrument, display), ...appearance.workbench?.number?.readouts?.[display] };
}
