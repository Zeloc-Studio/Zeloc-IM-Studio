import type { PlotPoint } from './chartTrace';

export type Persistence = { durations: number[]; reset: number; time: number };
export type Reference = { scale: number; origin: number; data: { samples: Float64Array }[]; channels: boolean[] };
type Layer = { canvas: HTMLCanvasElement; signature: string; time: number };

// 每个通道只分配一层固定像素的离屏画布。无限余辉也不会堆积原始采集帧。
export function persistTrace(context: CanvasRenderingContext2D, layers: (Layer | undefined)[], index: number,
  points: (PlotPoint | null)[], ink: string, persistence: Persistence, key: string) {
  const duration = persistence.durations[index] ?? 0;
  if (!duration) { layers[index] = undefined; return; }
  const { width, height } = context.canvas;
  const signature = [key, width, height, duration, persistence.reset, ink].join('/');
  let layer = layers[index];
  if (!layer || signature !== layer.signature || persistence.time < layer.time) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    layer = layers[index] = { canvas, signature, time: -1 };
  }
  const ctx = layer.canvas.getContext('2d');
  if (!ctx) return;
  if (layer.time !== persistence.time) {
    if (duration > 0 && layer.time >= 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.globalAlpha = Math.min(1, (persistence.time - layer.time) / duration);
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }
    ctx.save();
    ctx.setTransform(context.getTransform());
    ctx.strokeStyle = ink;
    ctx.globalAlpha = 0.27;
    ctx.beginPath();
    let previous = false;
    for (const p of points) {
      if (!p) { previous = false; continue; }
      if (!previous) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
      previous = true;
    }
    ctx.stroke();
    ctx.restore();
    layer.time = persistence.time;
  }
  context.save();
  context.resetTransform();
  context.drawImage(layer.canvas, 0, 0);
  context.restore();
}

export type PersistenceLayers = (Layer | undefined)[];

export function referencePosition(fraction: number, reference: Pick<Reference, 'scale' | 'origin'>, scale: number, origin: number) {
  return ((reference.origin - origin) * 100 + fraction * reference.scale) / scale;
}
