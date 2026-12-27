import type { PhysicalScopeFrame } from './physicalSignals';

export type ScopeReadback = { scopePeaks: Record<string, number>; capturedAt: number; complete: boolean };

// 数值历史仅缓存当前帧标量，避免每个样本持有整帧原始数组。没有数据的通道不得补零。
const readings = new Map<string, ScopeReadback>();
const listeners = new Set<() => void>();
export function publishScopeReadback(id: string, capture?: { time: number; frames: PhysicalScopeFrame[] }, complete = false) {
  if (capture) {
    const peaks = Object.fromEntries(capture.frames.flatMap(frame => Number.isFinite(frame.stats.peakToPeak)
      ? [['CH' + frame.channel, frame.stats.peakToPeak]] : []));
    readings.set(id, { scopePeaks: peaks, capturedAt: capture.time, complete });
  } else if (!readings.delete(id)) return;
  listeners.forEach(listener => listener());
}
export function readScopeValues() { return Object.fromEntries(readings); }
export function subscribeScopeValues(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
