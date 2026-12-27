import { useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, RefObject } from 'react';
import { useAppearance } from './appearance';
import type { CursorAppearance, CursorKind } from './appearance';
import { chartFont, fitChartLabel } from './chartPresentation';

export function useChartSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([{ contentRect }]) => {
      const width = Math.round(contentRect.width);
      const height = Math.round(contentRect.height);
      setSize((current) => current.width === width && current.height === height ? current : { width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

export function useChartCursor() {
  const [position, setPosition] = useState<number | null>(null);
  const [locked, setLocked] = useState(false);
  function setCursor(next: number | null, lock = locked) {
    setPosition(next);
    setLocked(lock);
  }
  function at(clientX: number, left: number, width: number) {
    return width > 0 ? Math.min(1, Math.max(0, (clientX - left) / width)) : null;
  }
  function update(clientX: number, left: number, width: number) {
    if (width > 0) setCursor(at(clientX, left, width));
  }
  function toggle() {
    setCursor(position ?? 0.5, !locked);
  }
  function click(clientX: number, left: number, width: number) {
    setCursor(locked ? position : at(clientX, left, width), !locked);
  }
  function onKeyDown(event: KeyboardEvent) {
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        const delta = event.key === 'ArrowLeft' ? -0.02 : 0.02;
        setCursor(Math.min(1, Math.max(0, (position ?? 0.5) + delta)));
        break;
      }
      case 'Enter':
      case ' ': toggle(); break;
      case 'Escape':
        if (position === null && !locked) return;
        event.stopPropagation();
        setCursor(null, false);
        break;
      default: return;
    }
    event.preventDefault();
  }
  return { position, locked, update,
    leave: () => { if (!locked) setCursor(null); },
    click, onKeyDown,
  };
}

type ChartCursorFrame = {
  kind: CursorKind; x: number; top: number; bottom: number; left: number; right: number;
  dots: number[]; labels: string[]; locked: boolean;
  waveformAt?: (x: number) => { dots: number[]; labels: string[] };
};

type CursorPosition = Pick<ChartCursorFrame, 'x' | 'dots'>;
const cursorDuration = 110;
const cursorDashes = { solid: [], dashed: [5, 3], dotted: [1, 3] };

export function useChartCursorLayer(canvas: RefObject<HTMLCanvasElement | null>, size: { width: number; height: number },
  position: number | null, frame?: ChartCursorFrame) {
  const appearance = useAppearance();
  const previous = useRef<{ position: number | null; size: typeof size; locked?: boolean }>(null);
  const visible = useRef<CursorPosition>(null);
  const motion = useRef<{ from: CursorPosition; start: number }>(null);

  useLayoutEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const before = previous.current;
    previous.current = { position, size, locked: frame?.locked };
    const canEase = frame && visible.current && before?.position != null && before.size === size && before.locked === frame.locked;
    if (!canEase || reduced.matches) motion.current = null;
    else if (before.position !== position && visible.current) motion.current = { from: visible.current, start: performance.now() };

    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    if (!frame) {
      if (visible.current) {
        element.width = 1;
        element.height = 1;
        visible.current = null;
      }
      return;
    }
    const { width, height } = size;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.round(width * dpr);
    const pixelHeight = Math.round(height * dpr);
    if (element.width !== pixelWidth) element.width = pixelWidth;
    if (element.height !== pixelHeight) element.height = pixelHeight;
    const styles = getComputedStyle(element);
    const cursorStyle = appearance.cursors?.[frame.kind];
    const ink = cursorStyle?.color ?? styles.getPropertyValue('--screen-cursor').trim();
    const surface = styles.getPropertyValue('--screen-bg').trim();
    const text = styles.getPropertyValue('--screen-text').trim();
    const rounded = appearance.cornerShape === 'rounded';
    let pending: number | undefined;

    function paint(time: number) {
      if (!context || !frame) return;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, width, height);

      const active = reduced.matches ? null : motion.current;
      const progress = active ? Math.min(1, Math.max(0, (time - active.start) / cursorDuration)) : 1;
      const remaining = (1 - progress) ** 3;
      const x = active ? frame.x + (active.from.x - frame.x) * remaining : frame.x;
      const cursor = frame.waveformAt?.(x) ?? {
        dots: active && frame.dots.length === active.from.dots.length
          ? frame.dots.map((y, index) => y + (active.from.dots[index] - y) * remaining) : frame.dots,
        labels: frame.labels,
      };
      visible.current = { x, dots: cursor.dots };
      context.font = chartFont(styles, 10);
      drawChartCursor(context, { ...frame, ...cursor, x, ink, surface, text }, rounded, cursorStyle);

      if (progress < 1) pending = requestAnimationFrame(paint);
      else motion.current = null;
    }

    paint(performance.now());
    return () => {
      if (pending !== undefined) cancelAnimationFrame(pending);
    };
  });
}

function drawChartCursor(context: CanvasRenderingContext2D, options: ChartCursorFrame & { ink: string; surface: string; text: string },
  rounded: boolean, style?: CursorAppearance) {
  const { kind, x, top, bottom, left, right, dots, labels, ink, surface, text, locked } = options;
  const width = right - left;
  if (!Number.isFinite(x) || width < 20) return;
  const lineHeight = 14;
  const maxRows = Math.max(0, Math.floor((bottom - top - 10) / lineHeight));
  const rows = cursorRows(context, labels, width - 14, maxRows);
  const labelWidth = Math.max(0, ...rows.map((label) => context.measureText(label).width)) + 14;
  const labelHeight = rows.length * lineHeight + 6;
  const labelX = Math.max(left, Math.min(right - labelWidth, x + 16));
  const preferredY = kind === 'trend' ? (dots[0] ?? top) - labelHeight - 8 : top + 4;
  const labelY = Math.max(top + 2, Math.min(bottom - labelHeight - 2, preferredY));
  context.save();
  context.strokeStyle = ink;
  context.fillStyle = ink;
  context.lineWidth = 1;
  context.setLineDash(style?.line ? cursorDashes[style.line] ?? [] :
    (kind === 'waveform' || !dots.length) ? (locked ? [5, 3] : [3, 4]) : []);
  context.beginPath();
  if (kind === 'waveform' || !dots.length || !rows.length) {
    context.moveTo(x + 0.5, top);
    context.lineTo(x + 0.5, bottom);
  } else {
    context.moveTo(x, dots[0]);
    context.lineTo(labelX >= x ? labelX : labelX + labelWidth, labelY + labelHeight - 3);
  }
  context.stroke();
  context.setLineDash([]);
  for (const y of dots) {
    if (y < top || y > bottom) continue;
    context.beginPath();
    if (rounded) context.arc(x, y, 3.2, 0, Math.PI * 2);
    else context.rect(x - 3, y - 3, 6, 6);
    if (style?.marker === 'hollow') context.stroke();
    else context.fill();
  }
  if (rows.length) {
    context.beginPath();
    context.roundRect(labelX + 0.5, labelY + 0.5, labelWidth - 1, labelHeight - 1, rounded ? 5 : 0);
    context.fillStyle = surface;
    context.fill();
    context.stroke();
    context.fillStyle = text;
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    rows.forEach((label, index) => context.fillText(label, labelX + 7, labelY + 3 + lineHeight * (index + 0.5)));
  }
  context.restore();
}

function cursorRows(context: CanvasRenderingContext2D, labels: string[], width: number, maxRows: number) {
  if (!maxRows) return [];
  const rows: string[] = [];
  for (const label of labels) {
    const last = rows[rows.length - 1];
    const combined = last ? last + ' · ' + label : label;
    if (last && context.measureText(combined).width <= width) rows[rows.length - 1] = combined;
    else rows.push(label);
  }
  if (rows.length <= maxRows) return rows.map((row) => fitChartLabel(context, row, width)).filter(Boolean);
  const visible = rows.slice(0, maxRows);
  visible[maxRows - 1] += '…';
  return visible.map((row) => fitChartLabel(context, row, width)).filter(Boolean);
}
