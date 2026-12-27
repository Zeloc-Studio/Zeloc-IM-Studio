export interface PlotPoint { x: number; y: number }
export interface ChartStyle {
  render: 'vector' | 'points';
  sinc: boolean;
  mask: boolean;
}

export interface ChartTrace {
  points: (PlotPoint | null)[];
  color: string;
  width?: number;
  dashed?: boolean;
  glow?: boolean;
}

const sincRadius = 4;

function sinc(value: number) {
  if (Math.abs(value) < 1e-8) return 1;
  const angle = Math.PI * value;
  return Math.sin(angle) / angle;
}

// A windowed sinc kernel in sample-index space. Each continuous run is interpolated independently.
const sincSteps = 4;
const sincWeights = Array.from({ length: sincSteps - 1 }, (_, step) =>
  Array.from({ length: 2 * sincRadius }, (_, slot) => {
    const distance = (step + 1) / sincSteps - (slot - sincRadius + 1);
    return sinc(distance) * sinc(distance / sincRadius);
  }));

function drawInterpolated(lineTo: (x: number, y: number) => void, run: PlotPoint[], index: number) {
  const first = run[index];
  const second = run[index + 1];
  const spacing = Math.abs(second.x - first.x);
  // Denser data needs fewer intermediate vertices at the displayed resolution.
  if (spacing < 0.5) return;
  const stepSize = spacing < 1.5 ? 2 : 1;
  for (let step = stepSize - 1; step < sincWeights.length; step += stepSize) {
    const weights = sincWeights[step];
    let weighted = 0;
    let weightSum = 0;
    const start = index - sincRadius + 1;
    for (let slot = Math.max(0, -start); slot < Math.min(weights.length, run.length - start); slot++) {
      weighted += run[start + slot].y * weights[slot];
      weightSum += weights[slot];
    }
    const fraction = (step + 1) / sincSteps;
    lineTo(first.x + fraction * (second.x - first.x),
      weightSum ? weighted / weightSum : first.y + fraction * (second.y - first.y));
  }
}

export function drawChartTraces(context: CanvasRenderingContext2D, traces: ChartTrace[], style: ChartStyle, bottom: number) {
  context.save();
  const paths = style.render === 'vector' || style.mask
    ? traces.map((trace) => ({ trace, ...tracePaths(trace.points, style, bottom) })) : [];
  if (style.mask) {
    context.save();
    context.globalAlpha *= 0.22;
    for (const { trace, area } of paths) {
      if (!area) continue;
      context.fillStyle = trace.color;
      context.fill(area);
    }
    context.restore();
  }
  if (style.render === 'points') {
    for (const { points, color } of traces) {
      context.fillStyle = color;
      let previous: PlotPoint | null = null;
      for (const point of points) {
        if (!point) {
          previous = null;
          continue;
        }
        // Keep dense points visually distinct while drawing only actual samples.
        if (previous && Math.abs(point.x - previous.x) < 3 && Math.abs(point.y - previous.y) < 3) continue;
        context.fillRect(point.x - 1, point.y - 1, 2, 2);
        previous = point;
      }
    }
  } else {
    context.lineJoin = 'round';
    for (const { trace, line, singles } of paths) {
      const { color, width = 1.65, glow, dashed } = trace;
      context.fillStyle = context.strokeStyle = color;
      context.lineWidth = width;
      context.setLineDash(dashed ? [6, 3] : []);
      context.shadowColor = color;
      context.shadowBlur = glow ? 3 : 0;
      if (line) context.stroke(line);
      for (const point of singles) context.fillRect(point.x - 1, point.y - 1, 2, 2);
    }
  }
  context.restore();
}

function tracePaths(points: ChartTrace['points'], { render, sinc, mask }: ChartStyle, bottom: number) {
  const line = render === 'vector' ? new Path2D() : undefined;
  const area = mask ? new Path2D() : undefined;
  const singles: PlotPoint[] = [];
  let run: PlotPoint[] = [];
  for (const point of points) {
    if (point) run.push(point);
    else if (run.length) { drawRun(); run = []; }
  }
  if (run.length) drawRun();
  return { line, area, singles };

  function lineTo(x: number, y: number) {
    line?.lineTo(x, y);
    area?.lineTo(x, y);
  }

  function drawRun() {
    const first = run[0];
    if (run.length === 1) {
      singles.push(first);
      return;
    }
    line?.moveTo(first.x, first.y);
    area?.moveTo(first.x, first.y);
    for (let index = 1; index < run.length; index++) {
      if (sinc && line) drawInterpolated(lineTo, run, index - 1);
      lineTo(run[index].x, run[index].y);
    }
    if (area) {
      area.lineTo(run[run.length - 1].x, bottom);
      area.lineTo(first.x, bottom);
      area.closePath();
    }
  }
}
