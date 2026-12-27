import type { MessageKey } from './i18n';
import type { Kind } from './model';

export const panelSections = {
  meter: '测量读数', trend: '曲线图', channels: '输出通道', output: '输出',
  waveform: '波形', acquisition: '采集设置', measurements: '测量数据', generator: '信号参数',
  generatorSettings: '输出设置', terminal: '命令终端',
} satisfies Record<string, MessageKey>;

export type PanelSection = keyof typeof panelSections;
export const defaultPanelOrder: Record<Kind, readonly PanelSection[]> = {
  dmm: ['meter', 'trend', 'terminal'],
  supply: ['channels', 'output', 'trend', 'terminal'],
  scope: ['waveform', 'acquisition', 'measurements', 'terminal'],
  generator: ['channels', 'generator', 'waveform', 'generatorSettings', 'terminal'],
  generic: ['terminal'],
};

export const panelSizeLimits = { columns: 12, minColumns: 3, minHeight: 120, maxHeight: 1200, heightStep: 24 } as const;
export type PanelSize = { width?: number; height?: number };
export type PanelSizes = Partial<Record<PanelSection, PanelSize>>;
export type DevicePanelLayout = { order: PanelSection[]; hidden: PanelSection[]; compact: boolean; sizes?: PanelSizes };

function constrainSize(size?: PanelSize): PanelSize | undefined {
  const { columns, minColumns, minHeight, maxHeight } = panelSizeLimits;
  const width = typeof size?.width === 'number' && Number.isFinite(size.width)
    ? Math.max(minColumns, Math.min(columns, Math.round(size.width))) : columns;
  const height = typeof size?.height === 'number' && Number.isFinite(size.height)
    ? Math.max(minHeight, Math.min(maxHeight, Math.round(size.height))) : undefined;
  if (width < columns || height !== undefined) return { ...(width < columns ? { width } : {}), ...(height !== undefined ? { height } : {}) };
}

export function changePanelSize(layout: DevicePanelLayout, section: PanelSection, size?: PanelSize): DevicePanelLayout {
  const sizes = { ...layout.sizes };
  const normalized = constrainSize(size);
  if (normalized && layout.order.includes(section)) sizes[section] = normalized;
  else delete sizes[section];
  return { order: layout.order, hidden: layout.hidden, compact: layout.compact, ...(Object.keys(sizes).length ? { sizes } : {}) };
}

export function resolvePanelLayout(kind: Kind, layout?: DevicePanelLayout): DevicePanelLayout {
  const supported = defaultPanelOrder[kind];
  const order = [...new Set([...(layout?.order ?? []), ...supported])].filter((section) => supported.includes(section));
  const hidden = [...new Set(layout?.hidden)].filter((section) => supported.includes(section));
  const sizes: PanelSizes = {};
  for (const section of supported) {
    const size = constrainSize(layout?.sizes?.[section]);
    if (size) sizes[section] = size;
  }
  return { order, hidden: hidden.length === order.length ? [] : hidden, compact: layout?.compact === true,
    ...(Object.keys(sizes).length ? { sizes } : {}) };
}
