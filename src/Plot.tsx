import { persistTrace, referencePosition, type PersistenceLayers, type Persistence, type Reference } from './wavePersistence';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { simulateScopeFrame } from './engine';
import type { WidgetPoint } from './widgetData';
import { ScopeCursorOverlay, type ScopeCursorModel } from './ScopeCursors';
import { sampleAt } from './scopeCursorMath';
import { numericLabel } from './physicalSignals';
import { scopeVerticalDivisions } from './model';
import { isLightColor, useAppearance } from './appearance';
import type { TraceStyle } from './appearance';
import { useLanguage } from './i18n';
import { useChartStyle } from './ChartStyle';
import { drawChartTraces } from './chartTrace';
import { chartFont, drawHorizontalTickLabels } from './chartPresentation';
import type { ChartStyle, ChartTrace } from './chartTrace';
import { useChartCursor, useChartCursorLayer, useChartSize } from './chartCursor';
import { visibleTimeWindow, zoomTimeWindow, type TimeWindow } from './chartWindow';

const rightInset = 22;
const top = 14;
const bottomInset = 27;

export type PlotMode = 'waveform' | 'trend';

const defaultVerticalScale = [1, 1];
export type WaveformViewport = { start: number; span: number };
export const fullWaveform: WaveformViewport = { start: 0, span: 1 };
export function waveformViewport(start: number, span: number): WaveformViewport {
  const width = Math.max(1 / 64, Math.min(1, span));
  return { start: Math.max(0, Math.min(1 - width, start)), span: width };
}
interface PlotProps {
  mode: PlotMode;
  channels: boolean[];
  scale: number;
  trend?: { points: WidgetPoint[]; unit: string };
  verticalScale?: number[];
  originSeconds?: number;
  secondsPerDiv?: number;
  verticalOffset?: number | number[];
  scopeFrame?: ReturnType<typeof simulateScopeFrame>;
  triggerSource?: string;
  waveformPreview?: boolean;
  traceStyle?: TraceStyle | ChartStyle;
  previewChannel?: 'a' | 'b';
  chartKey?: string;
  sweeping?: boolean;
  viewport?: WaveformViewport;
  changeViewport?: (view: WaveformViewport) => void;
  cursors?: ScopeCursorModel;
  persistence?: Persistence;
  reference?: Reference;
  markers?: { at: number; label: string }[];
}

export function timeAxisLabel(milliseconds: number, scale: number) {
  if (scale < 0.0001) return numericLabel(milliseconds / 1000, 's');
  const microseconds = scale < 0.01;
  return Number((microseconds ? milliseconds * 1000 : milliseconds).toFixed(2)) + (microseconds ? ' µs' : ' ms');
}

export function Plot({ mode, channels, scale, originSeconds, secondsPerDiv, trend, verticalScale = defaultVerticalScale, verticalOffset, scopeFrame, triggerSource = 'CH1', waveformPreview = false, traceStyle = 'line', previewChannel = 'a', chartKey, sweeping = false,
  viewport: controlledViewport, changeViewport, cursors, markers, persistence, reference }: PlotProps) {
  const layers = useRef<PersistenceLayers>([]);
  const appearance = useAppearance();
  const { render, sinc, mask } = useChartStyle(chartKey, traceStyle);
  const { t } = useLanguage();
  // scale 是整个显示帧时长的十分之一。不同厂家的采样起点由各自波形前言给出。
  const timeAt = (fraction: number) => (originSeconds == null ? -scale * 5 : originSeconds * 1000) + fraction * 10 * scale;
  const divisions = secondsPerDiv && Math.round(scale / (100 * secondsPerDiv));
  const divisionCount = divisions && [10, 12, 14, 16].includes(divisions) ? divisions : 10;
  const area = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const size = useChartSize(area);
  const hasData = mode === 'waveform' ? scopeFrame?.some(({ samples }, i) => channels[i] && samples.length) : !!trend?.points.length;
  // 独立波形使用本地视窗；设备面板分图时沿用调用方传入的同一帧视窗。
  const [localViewport, setLocalViewport] = useState(fullWaveform);
  const viewport = controlledViewport ?? localViewport;
  const setViewport = changeViewport ?? setLocalViewport;
  const [trendWindow, setTrendWindow] = useState<TimeWindow>();
  const pan = useRef<{ x: number; view: WaveformViewport }>(null);
  const offsetAt = (index: number) => Array.isArray(verticalOffset) ? verticalOffset[index] ?? 0 : verticalOffset ?? 0;
  const single = channels.filter(Boolean).length === 1 ? channels.indexOf(true) : -1;
  const left = Math.min(verticalOffset == null ? 42 : 68, Math.max(28, Math.floor(size.width / 3)));
  const right = size.width - rightInset;
  const bottom = size.height - bottomInset;
  const plotWidth = right - left;
  const plotHeight = bottom - top;
  const lastTime = trend?.points.at(-1)?.time ?? 0;
  const firstTime = Math.min(trend?.points[0]?.time ?? 0, lastTime - 60_000);
  const zoom = mode === 'trend' && hasData ? visibleTimeWindow(trendWindow, firstTime, lastTime) : undefined;
  useEffect(() => { if (!zoom && trendWindow) setTrendWindow(undefined); }, [zoom, trendWindow]);
  const trendStart = zoom?.min ?? firstTime;
  const trendEnd = zoom?.max ?? lastTime;
  const trendDuration = trendEnd - trendStart;
  const cursor = useChartCursor();
  const { position, locked } = cursor;
  const targetTime = position === null ? null : trendStart + position * trendDuration;
  const nearest = targetTime === null || targetTime < (trend?.points[0]?.time ?? 0) || targetTime > lastTime ? undefined
    : trend?.points.reduce<WidgetPoint | undefined>((best, point) => point.time < trendStart || point.time > trendEnd ? best
      : !best || Math.abs(point.time - targetTime) < Math.abs(best.time - targetTime) ? point : best, undefined);
  const [low, span] = useMemo(() => {
    const values = trend?.points.flatMap(({ value }) => value === null ? [] : [value]) ?? [];
    const min = values.length ? Math.min(...values) : 0;
    const max = values.length ? Math.max(...values) : 1;
    const padding = (max - min) / 10 || Math.abs(min) / 100 || 0.1;
    return [min - padding, max - min + 2 * padding];
  }, [trend]);
  const y = (normalized: number) => bottom - normalized * plotHeight;
  const waveformY = (value: number, index: number) => y(0.5 + (value + offsetAt(index)) / (scopeVerticalDivisions * (verticalScale[index] ?? 1)));
  const waveformAt = (x: number) => {
    const fraction = viewport.start + viewport.span * Math.min(1, Math.max(0, (x - left) / plotWidth));
    const values = fraction < 0 || fraction > 1 ? [] : scopeFrame?.flatMap(({ samples }, index) => {
      const value = sampleAt(samples, fraction);
      return channels[index] && Number.isFinite(value) ? [{ index, value }] : [];
    }) ?? [];
    return {
      dots: values.map(({ value, index }) => waveformY(value, index)),
      labels: [timeAxisLabel(timeAt(fraction), scale), ...values.map(({ index, value }) =>
        (waveformPreview ? '' : 'CH' + (index + 1) + ' ') + Number(value.toPrecision(4)) + ' V')],
    };
  };
  const normalized = position !== null && mode === 'trend' && nearest ? (nearest.time - trendStart) / trendDuration : position;
  const cursorX = normalized === null ? left : left + normalized * plotWidth;
  const cursorData = cursors || position === null || plotWidth <= 0 ? undefined : mode === 'waveform' ? waveformAt(cursorX) : {
    dots: nearest?.value == null ? [] : [y((nearest.value - low) / span)],
    labels: [Number((((nearest?.time ?? targetTime ?? trendEnd) - lastTime) / 1000).toPrecision(5)) + ' s',
      nearest?.value == null ? '' : Number(nearest.value.toPrecision(7)) + ' ' + trend?.unit].filter(Boolean),
  };
  useChartCursorLayer(overlay, size, position, cursorData && plotHeight > 0 ? {
    ...cursorData, kind: mode, x: cursorX, left, right, top, bottom, locked,
    waveformAt: mode === 'waveform' ? waveformAt : undefined,
  } : undefined);

  useEffect(() => {
    const element = area.current;
    if (!element || !hasData) return;
    function zoom(event: WheelEvent) {
      if (!element || plotWidth <= 0 || (!changeViewport && !event.ctrlKey && !event.metaKey)) return;
      event.preventDefault();
      const anchor = Math.max(0, Math.min(1, (event.clientX - element.getBoundingClientRect().left - left) / plotWidth));
      if (mode === 'trend') {
        setTrendWindow(zoomTimeWindow({ min: trendStart, max: trendEnd }, { min: firstTime, max: lastTime },
          anchor, event.deltaY > 0 ? 1.25 : 0.8));
        return;
      }
      const span = waveformViewport(0, viewport.span * (event.deltaY > 0 ? 1.25 : 0.8)).span;
      setViewport(waveformViewport(viewport.start + anchor * (viewport.span - span), span));
    }
    element.addEventListener('wheel', zoom, { passive: false });
    return () => element.removeEventListener('wheel', zoom);
  }, [changeViewport, setViewport, mode, left, plotWidth, viewport, hasData, trendStart, trendEnd, firstTime, lastTime]);

  useEffect(() => {
    draw();
    document.fonts.addEventListener('loadingdone', draw);
    return () => document.fonts.removeEventListener('loadingdone', draw);
  }, [size, left, right, bottom, plotWidth, plotHeight, low, span, mode, trend, trendStart, trendDuration, channels, scale, originSeconds, divisionCount, verticalScale, verticalOffset,
    scopeFrame, triggerSource, waveformPreview, appearance, previewChannel, render, sinc, mask, viewport, persistence, reference]);

  function draw() {
    const context = canvas.current?.getContext('2d');
    const { width, height } = size;
    if (!context || !width || !height) return;
    const palette = getComputedStyle(context.canvas);
    const color = (token: string) => palette.getPropertyValue('--screen-' + token).trim();
    const primary = color('a');
    const secondary = color('b');
    const channelInk = [primary, secondary, color('c'), color('d')];
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    // Draw in CSS pixels while matching the display's backing resolution.
    context.canvas.width = Math.round(width * dpr);
    context.canvas.height = Math.round(height * dpr);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (right <= left || bottom <= top) return;
    const verticalDivisions = scopeVerticalDivisions;
    const mid = (top + bottom) / 2;
    const x = (normalized: number) => left + normalized * plotWidth;
    const y = (normalized: number) => bottom - normalized * plotHeight;

    context.font = chartFont(palette, 10);
    context.lineWidth = 1;
    context.textAlign = 'right';
    context.textBaseline = 'middle';

    for (let row = 0; row <= verticalDivisions; row++) {
      const py = Math.round(y(row / verticalDivisions)) + 0.5;
      context.strokeStyle = color(row === verticalDivisions / 2 ? 'axis' : 'grid');
      context.setLineDash(row === verticalDivisions / 2 ? [4, 4] : []);
      context.beginPath();
      context.moveTo(left, py);
      context.lineTo(right, py);
      context.stroke();
      if (row % 2 === 0) {
        let label = String(row - 4);
        if (verticalOffset != null) label = single < 0 ? (row - verticalDivisions / 2) + ' div'
          : numericLabel((row - verticalDivisions / 2) * verticalScale[single] - offsetAt(single), 'V');
        if (waveformPreview) label = Number(((row - 4) * verticalScale[0]).toPrecision(3)) + ' V';
        if (mode === 'trend') label = Number((low + span * row / verticalDivisions).toPrecision(7)).toString();
        context.fillStyle = color('muted');
        context.fillText(label, left - 5, py, left - 8);
      }
    }

    const ticks: { x: number; text: string }[] = [];
    for (let column = 0; column <= divisionCount; column++) {
      const px = Math.round(x(column / divisionCount)) + 0.5;
      context.strokeStyle = color(column === divisionCount / 2 ? 'axis' : 'grid');
      context.setLineDash(column === divisionCount / 2 ? [4, 4] : []);
      context.beginPath();
      context.moveTo(px, top);
      context.lineTo(px, bottom);
      context.stroke();
      if (column % 2 === 0) {
        const text = mode === 'waveform' ? timeAxisLabel(timeAt(viewport.start + column / divisionCount * viewport.span), scale * viewport.span)
          : Number(((trendStart + column / divisionCount * trendDuration - lastTime) / 1000).toPrecision(4)) + ' s';
        ticks.push({ x: px, text });
      }
    }
    context.fillStyle = color('muted');
    drawHorizontalTickLabels(context, ticks, bottom + 10, width);
    context.setLineDash([]);
    const trigger = (0.5 - viewport.start) / viewport.span;
    if (mode === 'waveform' && verticalOffset == null && !waveformPreview && trigger >= 0 && trigger <= 1) {
      const center = x(trigger);
      context.fillStyle = channelInk[Number(triggerSource.slice(2)) - 1] ?? primary;
      context.beginPath();
      context.moveTo(center - 5, top - 6);
      context.lineTo(center + 5, top - 6);
      context.lineTo(center, top + 2);
      context.closePath();
      context.fill();
    }
    context.save();
    context.beginPath();
    context.rect(left, top - 1, plotWidth + 1, plotHeight + 2);
    context.clip();

    const style = { render, sinc, mask };
    const waveformY = (value: number, index: number) => y(0.5 + (value + offsetAt(index)) / (verticalDivisions * (verticalScale[index] ?? 1)));
    if (mode === 'waveform' && scopeFrame) {
      const traces: ChartTrace[] = [];
      if (!persistence) layers.current = [];
      // 浅底上的暗色阴影容易糊成一条粗线，按实际屏幕底色决定是否发光。
      const glow = !isLightColor(color('bg'));
      channels.forEach((enabled, index) => {
        if (!enabled || !scopeFrame[index]) return;
        const ink = waveformPreview ? color(previewChannel) : channelInk[index];
        const { samples } = scopeFrame[index];
        const zero = verticalOffset != null ? waveformY(0, index) : waveformPreview ? mid : mid + (index - 1.5) * 4;
        context.fillStyle = ink;
        context.beginPath();
        context.moveTo(left, zero - 4);
        context.lineTo(left + 6, zero);
        context.lineTo(left, zero + 4);
        context.fill();
        const intervals = Math.max(1, samples.length - 1);
        const first = Math.max(0, Math.floor(viewport.start * intervals));
        const end = Math.min(samples.length - 1, Math.ceil((viewport.start + viewport.span) * intervals));
        const points = Array.from(samples.subarray(first, end + 1), (value, sample) => Number.isFinite(value)
          ? { x: x(((sample + first) / intervals - viewport.start) / viewport.span), y: waveformY(value, index) } : null);
        if (persistence) persistTrace(context, layers.current, index, points, ink, persistence,
          [originSeconds, scale, verticalScale[index], offsetAt(index), viewport.start, viewport.span, samples.length, triggerSource].join('/'));
        if (reference?.channels[index] && reference.data[index]?.samples.length > 1) {
          const ref = reference.data[index].samples;
          const origin = originSeconds ?? -scale / 200;
          // 参考帧用时间和伏特对齐到当前坐标，不能按各自画面宽度直接拉伸。
          const overlay = Array.from(ref, (value, i) => {
            const ratio = referencePosition(i / (ref.length - 1), reference, scale, origin);
            return { x: x((ratio - viewport.start) / viewport.span), y: waveformY(value, index) };
          });
          context.save();
          context.globalAlpha = 0.82;
          drawChartTraces(context, [{ points: overlay, color: ink, dashed: true }],
            { render: 'vector', sinc: false, mask: false }, bottom);
          context.restore();
        }
        traces.push({ points, color: ink, glow });
      });
      drawChartTraces(context, traces, style, bottom);
    } else if (mode === 'trend') {
      const toY = (value: number) => y((value - low) / span);
      const points = (trend?.points ?? []).map(({ time, value }) => value === null
        ? null : { x: x((time - trendStart) / trendDuration), y: toY(value) });
      drawChartTraces(context, [{ points, color: primary }], style, bottom);
    }
    context.restore();
  }

  // 实机面板的电压轴比模拟面板宽，游标和事件标记必须跟随实际绘图区。
  const guideBounds = { left, right: rightInset, top, bottom: bottomInset };

  return (
    <div
      className="plot-area"
      ref={area}
      title={cursors ? undefined : t('点击锁定或解除游标，方向键移动，Esc 清除。')}
      onPointerMove={(event) => {
        const start = event.currentTarget.getBoundingClientRect().left + left;
        if (pan.current && plotWidth > 0) {
          const { x, view } = pan.current;
          const start = view.start - (event.clientX - x) / plotWidth * view.span;
          setViewport(waveformViewport(start, view.span));
        } else if (!cursors && !locked) cursor.update(event.clientX, start, plotWidth);
      }}
      onPointerDown={(event) => {
        if (mode !== 'waveform' || viewport.span === 1 || event.button !== 1) return;
        event.preventDefault();
        pan.current = { x: event.clientX, view: viewport };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerUp={() => { pan.current = null; }}
      onLostPointerCapture={() => { pan.current = null; }}
      onPointerLeave={() => { cursor.leave(); }}
      onClick={(event) => {
        if (!cursors) cursor.click(event.clientX, event.currentTarget.getBoundingClientRect().left + left, plotWidth);
      }}
    >
      <canvas ref={canvas} role="img" tabIndex={cursors ? undefined : 0}
        aria-label={t(mode === 'waveform' ? (waveformPreview ? '输出波形预览' : verticalOffset == null ? '示波器模拟波形' : '示波器实机波形') : '趋势曲线')}
        aria-description={cursors ? undefined : t('点击锁定或解除游标，方向键移动，Esc 清除。')}
        onKeyDown={cursors ? undefined : cursor.onKeyDown} />
      {mode === 'waveform' && sweeping && scopeFrame && channels.some(Boolean) && !locked &&
        <div className="waveform-sweep" style={guideBounds} aria-hidden="true" />}
      <canvas className="chart-cursor-layer" ref={overlay} width={1} height={1} aria-hidden="true" />
      {(zoom || !changeViewport && viewport.span < 1) && <button className="text-button chart-reset-window" type="button" onClick={(event) => {
        event.stopPropagation();
        if (zoom) setTrendWindow(undefined);
        else setLocalViewport(fullWaveform);
      }}>{t('重置缩放')}</button>}
      {(cursors || !!markers?.length) && plotWidth > 0 && plotHeight > 0 && <div className="waveform-guides" style={guideBounds}>
        {markers?.map(({ at, label }, index) => {
          const normalized = (at - viewport.start) / viewport.span;
          return normalized >= 0 && normalized <= 1 && <span key={index} className="waveform-event"
            style={{ left: normalized * 100 + '%' }} title={label}>{label}</span>;
        })}
        {cursors && <ScopeCursorOverlay overlay={cursors} channels={channels} viewport={viewport} />}
      </div>}
      {cursorData && <span className="chart-cursor-feedback" role="status">{locked ? t('游标已锁定') + ' · ' : ''}{cursorData.labels.join(' · ')}</span>}
    </div>
  );
}

