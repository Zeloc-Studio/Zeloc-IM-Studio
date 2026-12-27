import { MoveDiagonal2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { panelSections, panelSizeLimits } from './devicePanelLayout';
import type { DevicePanelLayout, PanelSection, PanelSize } from './devicePanelLayout';
import { useLanguage } from './i18n';
import './devicePanelLayout.css';

export type PanelContent = Partial<Record<PanelSection, ReactNode>>;
export type DevicePanelResize = (section: PanelSection, size: PanelSize) => void;

const narrowScreen = '(max-width: 930px)';
const { columns, minColumns, minHeight, maxHeight, heightStep } = panelSizeLimits;
type ResizePreview = { section: PanelSection; size: PanelSize };
type ResizeGesture = {
  section: PanelSection;
  pointer: number;
  x: number;
  y: number;
  columnSize: number;
  startSize: PanelSize;
  measuredHeight: number;
};

function resized(size: PanelSize, measuredHeight: number, dx: number, dy: number): PanelSize {
  const width = Math.min(columns, Math.max(minColumns, (size.width ?? columns) + dx));
  return {
    width: width < columns ? width : undefined,
    height: dy ? Math.min(maxHeight, Math.max(minHeight, Math.round((size.height ?? measuredHeight) + dy))) : size.height,
  };
}

export function DevicePanelSections({ layout, content, resize }: {
  layout: DevicePanelLayout; content: PanelContent; resize?: DevicePanelResize;
}) {
  const { t } = useLanguage();
  const surface = useRef<HTMLDivElement>(null);
  const gesture = useRef<ResizeGesture>(null);
  const [preview, setPreview] = useState<ResizePreview>();
  const editing = Boolean(resize);
  useEffect(() => {
    if (editing) surface.current?.querySelector<HTMLButtonElement>('.device-panel-resize-handle')?.focus({ preventScroll: true });
    else {
      gesture.current = null;
      setPreview(undefined);
    }
  }, [editing]);

  function start(event: PointerEvent<HTMLButtonElement>, section: PanelSection, size: PanelSize) {
    const grid = surface.current;
    const item = event.currentTarget.closest('.device-panel-section');
    if (!grid || !item || event.button !== 0 || gesture.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const gap = parseFloat(getComputedStyle(grid).columnGap);
    gesture.current = { section, pointer: event.pointerId, x: event.clientX, y: event.clientY, startSize: size,
      measuredHeight: item.getBoundingClientRect().height,
      columnSize: window.matchMedia(narrowScreen).matches ? Infinity : (grid.clientWidth + gap) / columns };
  }
  function fromPointer(event: PointerEvent<HTMLButtonElement>): ResizePreview | undefined {
    const drag = gesture.current;
    if (!drag || event.pointerId !== drag.pointer) return;
    const dx = Math.round((event.clientX - drag.x) / drag.columnSize);
    const dy = Math.round((event.clientY - drag.y) / heightStep) * heightStep;
    return { section: drag.section, size: resized(drag.startSize, drag.measuredHeight, dx, dy) };
  }
  function stop(event: PointerEvent<HTMLButtonElement>) {
    if (event.pointerId !== gesture.current?.pointer) return;
    gesture.current = null;
    setPreview(undefined);
  }
  function finish(event: PointerEvent<HTMLButtonElement>) {
    const change = fromPointer(event);
    const original = gesture.current?.startSize;
    if (change && (change.size.width !== original?.width || change.size.height !== original?.height)) {
      resize?.(change.section, change.size);
    }
    stop(event);
  }
  function adjust(event: KeyboardEvent<HTMLButtonElement>, section: PanelSection, size: PanelSize) {
    if (event.key === 'Escape' && gesture.current) {
      const pointer = gesture.current.pointer;
      gesture.current = null;
      setPreview(undefined);
      if (event.currentTarget.hasPointerCapture(pointer)) event.currentTarget.releasePointerCapture(pointer);
      return;
    }
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -heightStep], ArrowDown: [0, heightStep] }[event.key];
    if (!delta || delta[0] && window.matchMedia(narrowScreen).matches) return;
    event.preventDefault();
    const item = event.currentTarget.closest('.device-panel-section');
    if (item) {
      const next = resized(size, item.getBoundingClientRect().height, delta[0], delta[1]);
      if (next.width !== size.width || next.height !== size.height) resize?.(section, next);
    }
  }

  return <div className="device-panel-grid" style={{ '--device-panel-columns': columns } as CSSProperties}
    ref={surface} data-editing={editing}>
    {layout.order.filter((section) => content[section] != null).map((section) => {
      const size = (preview?.section === section ? preview.size : layout.sizes?.[section]) ?? {};
      const name = t(panelSections[section]);
      return <div className="device-panel-section" key={section} data-section={section}
        data-custom-width={size.width !== undefined && size.width < columns} data-custom-height={size.height !== undefined}
        hidden={layout.hidden.includes(section)}
        style={{ '--device-panel-span': size.width ?? columns, '--device-panel-height': size.height && size.height + 'px' } as CSSProperties}>
        <div className="device-panel-content">{content[section]}</div>
        {resize && <button className="button icon-button device-panel-resize-handle" type="button"
          title={t('调整控件大小')} aria-label={t('调整「{name}」大小', { name })}
          onPointerDown={(event) => start(event, section, size)}
          onPointerMove={(event) => { if (event.pointerId === gesture.current?.pointer) setPreview(fromPointer(event)); }}
          onPointerUp={finish} onPointerCancel={stop} onLostPointerCapture={stop}
          onKeyDown={(event) => adjust(event, section, size)}>
          <MoveDiagonal2 size={15} aria-hidden="true" />
        </button>}
      </div>;
    })}
  </div>;
}
