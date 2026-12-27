import { useRef, useState } from 'react';
import { useAppearance } from './appearance';
import { useLanguage } from './i18n';
import { numericLabel } from './physicalSignals';
import type { WaveformViewport } from './Plot';
import { centerPair, clampPosition, cursorFraction, measureCursors, sampleAt, visibleChannel } from './scopeCursorMath';
import type { CursorAxis, CursorPair } from './scopeCursorMath';

export type ScopeCursorModel = {
  x: boolean; y: boolean; follow: boolean; channel: number;
  measure: NonNullable<ReturnType<typeof measureCursors>>;
  move: (axis: CursorAxis, index: 0 | 1, next: number) => void;
};

const initialY: CursorPair = [0.25, 0.75];
const volts = (value: number) => numericLabel(value, 'V');
const time = (seconds: number) => numericLabel(seconds, 's');

export function useScopeCursors(frame: { samples: Float64Array }[], channels: boolean[], scaleMs: number,
  verticalScale: number[], offsets: number[] | undefined, viewport: WaveformViewport, originSeconds?: number) {
  const { t } = useLanguage();
  const [x, setX] = useState(false);
  const [y, setY] = useState(false);
  const [follow, setFollow] = useState(false);
  const [pairX, setPairX] = useState<CursorPair>([0.25, 0.75]);
  const [pairY, setPairY] = useState<CursorPair>(initialY);
  const [selected, setSelected] = useState(0);
  const channel = visibleChannel(channels, selected);
  const enabled = x || y || follow;
  const sample = frame[channel]?.samples;
  const measure = enabled && sample && measureCursors(sample, pairX, pairY, follow, scaleMs, verticalScale[channel], offsets?.[channel] ?? 0, viewport, originSeconds);
  function move(axis: CursorAxis, index: 0 | 1, next: number) {
    const update = axis === 'x' ? setPairX : setPairY;
    update(current => index ? [current[0], next] : [next, current[1]]);
  }
  const overlay = measure ? { x: x || follow, y: y || follow, follow, channel, measure, move } : undefined;

  function center() {
    setPairX(centerPair(viewport));
    setPairY(initialY);
  }
  function ensureVisible() {
    if (pairX.some(at => at < viewport.start || at > viewport.start + viewport.span)) setPairX(centerPair(viewport));
  }
  const controls = <>
    <button className="button" type="button" aria-pressed={x} aria-label={t('双游标')} title={t('拖动垂直线测量时间差。')}
      onClick={() => { setFollow(false); setX(!x); ensureVisible(); }}>{t('X 游标')}</button>
    <button className="button" type="button" aria-pressed={y} title={t('拖动水平线测量电压差。')}
      onClick={() => { setFollow(false); setY(!y); }}>{t('Y 游标')}</button>
    <button className="button" type="button" aria-pressed={follow} title={t('拖动 A、B 选择时间，电压自动跟随所选波形。')}
      onClick={() => { setX(false); setY(false); setFollow(!follow); ensureVisible(); }}>{t('自动 XY')}</button>
    {(y || follow) && channel >= 0 && <label className="scope-cursor-channel">{t('游标通道')}
      <select value={channel} onChange={event => setSelected(Number(event.target.value))}>
        {channels.map((visible, index) => visible && <option key={index} value={index}>CH{index + 1}</option>)}
      </select></label>}
    {enabled && <button className="button" type="button" onClick={center}>{t('重置游标')}</button>}
  </>;

  const feedback = overlay && <div className="scope-cursor-readout mono" aria-live="off">
    {follow && <span className="muted">{t('拖动 A、B 选择时间，电压自动跟随所选波形。')}</span>}
    {overlay.x && <div><strong>Δt {time(overlay.measure.dt)}</strong>
      <span>A {time(overlay.measure.points[0].seconds)}</span><span>B {time(overlay.measure.points[1].seconds)}</span>
      {overlay.measure.dt !== 0 && <span>1/|Δt| {numericLabel(1 / Math.abs(overlay.measure.dt), 'Hz')}</span>}
    </div>}
    {overlay.y && <div className={'scope-ch' + (channel + 1)}>
      <strong>CH{channel + 1} · ΔV {volts(overlay.measure.dv)}</strong>
      <span>A {volts(overlay.measure.points[0].volts)}</span><span>B {volts(overlay.measure.points[1].volts)}</span>
    </div>}
    {x && !y && <div>{frame.map(({ samples }, index) => {
      if (!channels[index] || !samples.length) return null;
      const a = sampleAt(samples, pairX[0]);
      const b = sampleAt(samples, pairX[1]);
      return <span key={index}>CH{index + 1} · A {volts(a)} · B {volts(b)} · ΔV {volts(b - a)}</span>;
    })}</div>}
  </div>;

  return { controls, feedback, overlay, marker: overlay?.x ? overlay.measure.points[0].fraction : viewport.start + viewport.span / 2 };
}

export function ScopeCursorOverlay({ overlay, channels, viewport }: {
  overlay: ScopeCursorModel; channels: boolean[]; viewport: WaveformViewport;
}) {
  const { t } = useLanguage();
  const style = useAppearance().cursors?.waveform;
  const layer = useRef<HTMLDivElement>(null);
  const drag = useRef<{ index: 0 | 1; pointer: number; axis: CursorAxis }>(null);
  const { x, y, channel, follow, measure, move } = overlay;
  const showY = y && channels[channel];
  const pairX = measure.points.map(({ fraction }) => (fraction - viewport.start) / viewport.span);
  const visible = (position: number) => position >= 0 && position <= 1;
  const closeX = Math.abs(pairX[0] - pairX[1]) < 0.055;
  const closeY = Math.abs(measure.points[0].level - measure.points[1].level) < 0.16;
  return <div className="scope-cursor-layer" ref={layer}
    onLostPointerCapture={() => { drag.current = null; }}
    onPointerMove={event => {
      const moving = drag.current;
      if (!moving || event.pointerId !== moving.pointer) return;
      const box = event.currentTarget.getBoundingClientRect();
      const horizontal = moving.axis === 'x';
      const position = horizontal ? (event.clientX - box.left) / box.width : (event.clientY - box.top) / box.height;
      move(moving.axis, moving.index, cursorFraction(moving.axis, position, viewport));
    }}>
    {x && <span className="waveform-cursor-band" style={{ color: style?.color,
      left: clampPosition(Math.min(...pairX)) * 100 + '%', right: (1 - clampPosition(Math.max(...pairX))) * 100 + '%' }} />}
    {([0, 1] as const).map(index => {
      const { level, seconds, volts: value } = measure.points[index];
      const color = index ? 'var(--screen-c)' : style?.color;
      const name = index ? 'B' : 'A';
      function handle(axis: CursorAxis) {
        const isX = axis === 'x';
        const position = isX ? pairX[index] : level;
        if (!visible(position)) return null;
        const automatic = !isX && follow;
        const placement = isX ? { left: position * 100 + '%' } : { bottom: position * 100 + '%' };
        if (automatic) return <span className="scope-auto-level" data-line={style?.line} style={{ ...placement, color }} />;
        return <button type="button" className={isX ? 'waveform-cursor-handle' : 'scope-level-handle'} role="slider"
          aria-label={axis.toUpperCase() + ' · ' + t(index ? '游标 B' : '游标 A')}
          aria-orientation={isX ? 'horizontal' : 'vertical'} aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.round(position * 100)} aria-valuetext={isX ? time(seconds) : volts(value)}
          data-line={style?.line} data-flip={!!index && (isX ? closeX : closeY)} style={{ ...placement, color }}
          onKeyDown={event => {
            const direction = event.key === (isX ? 'ArrowRight' : 'ArrowUp') ? 1 :
              event.key === (isX ? 'ArrowLeft' : 'ArrowDown') ? -1 : 0;
            if (!direction) return;
            event.preventDefault();
            // 自动吸附时方向键至少移动一个采样间隔，否则放大后会一直停在原采样点。
            const step = follow ? measure.step / viewport.span : 0.01;
            const next = clampPosition(position + direction * step * (event.shiftKey ? 10 : 1));
            move(axis, index, isX ? cursorFraction('x', next, viewport) : next);
          }}
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.focus({ preventScroll: true });
            drag.current = { index, axis, pointer: event.pointerId };
            layer.current?.setPointerCapture(event.pointerId);
          }}><span>{name}</span></button>;
      }
      return <div key={name} className="scope-cursor-pair">
        {showY && (!follow || visible(pairX[index])) && handle('y')}
        {x && handle('x')}
        {follow && showY && visible(pairX[index]) && visible(level) &&
          <span className="scope-xy-dot" data-marker={style?.marker}
            style={{ left: pairX[index] * 100 + '%', bottom: level * 100 + '%', color }} />}
      </div>;
    })}
  </div>;
}
