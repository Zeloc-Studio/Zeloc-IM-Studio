export type TimeWindow = { min: number; max: number };

// 实时缓冲区完全滚出旧视窗时，恢复跟随新数据，避免留下空白图。
export function visibleTimeWindow(window: TimeWindow | undefined, min: number, max: number) {
  if (window && window.max >= min && window.min <= max) return window;
}

export function zoomTimeWindow(window: TimeWindow, available: TimeWindow, anchor: number, scale: number): TimeWindow | undefined {
  const total = available.max - available.min;
  if (total <= 0) return;
  const width = window.max - window.min;
  const nextWidth = Math.min(total, Math.max(total / 1024, width * scale));
  // 缩回全图时取消固定窗口，让实时曲线继续跟随新采样。
  if (nextWidth >= total) return;
  const min = Math.min(available.max - nextWidth, Math.max(available.min, window.min + anchor * (width - nextWidth)));
  return { min, max: min + nextWidth };
}
