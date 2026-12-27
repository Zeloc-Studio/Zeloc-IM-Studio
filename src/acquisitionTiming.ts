// 按请求开始时间计算周期。慢设备完成后给手动命令留出空隙，不补发过期请求。
export function nextReadDelay(kind: 'meter' | 'serialMeter' | 'scope', elapsedMs: number) {
  const period = kind === 'serialMeter' ? 250 : kind === 'scope' ? 125 : 100;
  const rest = kind === 'scope' ? 50 : 20;
  return Math.max(rest, period - Math.max(0, elapsedMs));
}

// 多通道会冻结采集。SDS 恢复运行后需要重新触发和填充存储，此时不能按单通道节奏立即暂停。
export function scopeReadDelay(elapsedMs: number, frames: { points: number; rate: number }[], siglent: boolean) {
  const normal = nextReadDelay('scope', elapsedMs);
  if (!siglent || frames.length < 2) return normal;
  const sweepMs = frames[0].points * 1000 / frames[0].rate;
  return Math.max(normal, 100, Math.min(2000, Math.ceil(3 * sweepMs + 10)));
}
