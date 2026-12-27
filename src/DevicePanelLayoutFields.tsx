import { ArrowDown, ArrowUp, MoveDiagonal2, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { changePanelSize, panelSections, panelSizeLimits, resolvePanelLayout } from './devicePanelLayout';
import type { DevicePanelLayout, PanelSection } from './devicePanelLayout';
import { useLanguage } from './i18n';
import { makeId } from './model';
import type { Device, Kind } from './model';
import { useStored } from './storage';

type PanelPreset = Pick<Device, 'kind' | 'panelLayout' | 'panelAppearance'> & { id: string; name: string };

export function DevicePanelPresets({ device, apply }: { device: Device; apply: (preset: PanelPreset) => void }) {
  const { t } = useLanguage();
  const [presets, setPresets] = useStored<PanelPreset[]>('devicePanelPresets', () => []);
  const [name, setName] = useState('');
  const [id, setId] = useState('');
  const selected = presets.find((preset) => preset.id === id && preset.kind === device.kind);
  const supported = presets.filter(({ kind }) => kind === device.kind);

  return <fieldset className="palette-group">
    <legend>{t('同类仪器面板预设')}</legend>
    <form className="tool-fields" onSubmit={(event) => {
      event.preventDefault();
      if (!name.trim()) return;
      const preset = { id: makeId(), name: name.trim(), kind: device.kind,
        panelLayout: device.panelLayout, panelAppearance: device.panelAppearance };
      setPresets((current) => [...current, preset]);
      setId(preset.id);
      setName('');
    }}>
      <label>{t('预设名称')}<input required maxLength={60} value={name} onChange={(event) => setName(event.target.value)} /></label>
      <button type="submit" className="button" disabled={!name.trim()}>{t('保存为面板预设')}</button>
    </form>
    {supported.length > 0 && <div className="tool-fields">
      <label>{t('选择面板预设')}<select value={selected?.id ?? ''} onChange={(event) => setId(event.target.value)}>
        <option value="" disabled>{t('选择面板预设')}</option>
        {supported.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
      </select></label>
      <button type="button" className="button" disabled={!selected} onClick={() => selected && apply(selected)}>{t('应用预设')}</button>
      <button type="button" className="button" disabled={!selected}
        onClick={() => { setPresets((current) => current.filter((preset) => preset.id !== id)); setId(''); }}>{t('删除预设')}</button>
    </div>}
  </fieldset>;
}

export function DevicePanelLayoutFields({ kind, value, change, startResize }: {
  kind: Kind; value?: DevicePanelLayout; change: (layout?: DevicePanelLayout) => void; startResize: () => void;
}) {
  const { t } = useLanguage();
  const layout = resolvePanelLayout(kind, value);
  const visibleCount = layout.order.length - layout.hidden.length;
  const { columns, minColumns, minHeight, maxHeight } = panelSizeLimits;
  const widths = Array.from({ length: columns - minColumns + 1 }, (_, index) => minColumns + index);

  function move(index: number, offset: number) {
    const order = [...layout.order];
    const other = index + offset;
    [order[index], order[other]] = [order[other], order[index]];
    change({ ...layout, order });
  }

  function toggle(section: PanelSection, visible: boolean) {
    change({ ...layout, hidden: visible ? layout.hidden.filter((item) => item !== section) : [...layout.hidden, section] });
  }

  return <>
    <div className="tool-fields">
      <button type="button" className="button" onClick={startResize}><MoveDiagonal2 size={14} />{t('拖拽调整区块大小')}</button>
    </div>
    <p className="muted device-layout-size-hint">{t('窄窗口中的面板会自动排成单列。')}</p>
    <label className="panel-layout-compact"><input type="checkbox" checked={layout.compact}
      onChange={(event) => change({ ...layout, compact: event.target.checked })} />{t('紧凑布局')}</label>
    <ul className="panel-layout-list" aria-label={t('面板区块')}>
      {layout.order.map((section, index) => {
        const name = t(panelSections[section]);
        const visible = !layout.hidden.includes(section);
        const size = layout.sizes?.[section];
        return <li key={section}>
          <label><input type="checkbox" checked={visible} disabled={visible && visibleCount === 1}
            onChange={(event) => toggle(section, event.target.checked)} />{name}</label>
          <button type="button" className="icon-button" title={t('上移')} aria-label={t('上移「{name}」', { name })}
            disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={14} /></button>
          <button type="button" className="icon-button" title={t('下移')} aria-label={t('下移「{name}」', { name })}
            disabled={index === layout.order.length - 1} onClick={() => move(index, 1)}><ArrowDown size={14} /></button>
          <div className="device-layout-size-fields">
            <label>{t('区块宽度')}<select aria-label={t('「{name}」宽度', { name })} value={size?.width ?? columns}
              onChange={(event) => change(changePanelSize(layout, section, { ...size, width: Number(event.target.value) }))}>
              {widths.map((width) => <option key={width} value={width}>{Math.round(100 * width / columns)}%</option>)}
            </select></label>
            <label>{t('区块高度（px）')}<input aria-label={t('「{name}」高度', { name })} type="number" min={minHeight}
              max={maxHeight} placeholder={t('自动')} key={size?.height ?? 'auto'} defaultValue={size?.height ?? ''}
              onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
              onBlur={(event) => {
                const field = event.currentTarget;
                if (field.validity.badInput) { field.value = String(size?.height ?? ''); return; }
                const height = field.value ? field.valueAsNumber : undefined;
                const next = changePanelSize(layout, section, { ...size, height });
                field.value = String(next.sizes?.[section]?.height ?? '');
                if (next.sizes?.[section]?.height !== size?.height) change(next);
              }} /></label>
            <button type="button" className="text-button" disabled={!size}
              onClick={() => change(changePanelSize(layout, section))}>{t('恢复默认尺寸')}</button>
          </div>
        </li>;
      })}
    </ul>
    <button type="button" className="text-button" disabled={!value} onClick={() => change()}>
      <RotateCcw size={13} />{t('恢复默认布局')}
    </button>
  </>;
}
