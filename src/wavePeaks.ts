import type { SamplePoint } from './analysis';
import { numericLabel } from './physicalSignals';

// 使用显示频带的非直流局部峰。平顶只计一次，极低的数值舍入残差不计。
export function spectrumPeaks(points: SamplePoint[], count = 5) {
  if (points.length < 2) return [];
  const candidates = points.filter((p, i) => p.x > 0 && Number.isFinite(p.value) && p.value > 0
    && (points[i - 1]?.x === 0 || p.value > (points[i - 1]?.value ?? 0))
    && p.value >= (points[i + 1]?.value ?? 0));
  candidates.sort((a, b) => b.value - a.value);
  const main = candidates[0];
  if (!main) return [];
  const step = points[1].x - points[0].x;
  return candidates.slice(0, count).filter(p => p.value > main.value * 1e-10).map(p => {
    const n = Math.round(p.x / main.x);
    return { ...p, relativeDb: 20 * Math.log10(p.value / main.value),
      harmonic: p === main ? 1 : n >= 2 && n <= 10 && Math.abs(p.x - n * main.x) <= step * 1.01 ? n : 0 };
  });
}

// 只对均匀 FFT 网格估算。功率相加时跳过直流和窗主瓣保护带，最多计入 10 次谐波。
export function toneMetrics(points: SamplePoint[], radius = 2) {
  const main = spectrumPeaks(points, 1)[0];
  const step = points[1]?.x;
  if (!main || !step || points[0].x !== 0 || main.index <= 2 * radius + 1
    || main.index * 2 + radius >= points.length) return;
  const orders = Math.min(10, Math.floor((points.length - 1 - radius) / main.index));
  let signal = 0, distortion = 0, noise = 0;
  for (let i = radius + 1; i < points.length; i++) {
    const power = points[i].value ** 2;
    const n = Math.round(i / main.index);
    if (Math.abs(i - main.index) <= radius) signal += power;
    else if (n > 1 && n <= orders && Math.abs(i - main.index * n) <= radius) distortion += power;
    else noise += power;
  }
  if (!signal) return;
  const ratio = (rest: number) => rest > 0 ? 10 * Math.log10(signal / rest) : undefined;
  return { thd: Math.sqrt(distortion / signal) * 100, orders, snr: ratio(noise), sinad: ratio(noise + distortion) };
}

export function drawPeakLabels(context: CanvasRenderingContext2D, points: SamplePoint[],
  x: (n: number) => number, y: (n: number) => number, color: string, left: number, right: number, top: number, bottom: number) {
  const boxes: { x: number; y: number; w: number }[] = [];
  context.save();
  context.fillStyle = color;
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  for (const p of spectrumPeaks(points)) {
    const px = x(p.x), py = y(p.value);
    if (px < left || px > right || py < top || py > bottom) continue;
    context.fillRect(px - 2, py - 2, 4, 4);
    const text = numericLabel(p.x, 'Hz');
    const w = context.measureText(text).width;
    const lx = Math.max(left + 2, Math.min(right - w - 2, px + 5));
    const ly = Math.min(bottom - 7, py - 12 < top + 7 ? py + 13 : py - 12);
    if (w > right - left - 4 || boxes.some(b => Math.abs(b.y - ly) < 14 && lx < b.x + b.w + 4 && b.x < lx + w + 4)) continue;
    context.fillText(text, lx, ly);
    boxes.push({ x: lx, y: ly, w });
  }
  context.restore();
}
