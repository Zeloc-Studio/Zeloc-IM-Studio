import { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { Display, ReadoutColor } from './appearance';
import { useLanguage } from './i18n';
import type { MessageKey } from './i18n';

export const displayOptions: { id: Display; label: MessageKey }[] = [
  { id: 'vfd', label: 'VFD' }, { id: 'matrix', label: 'OLED' },
  { id: 'oled', label: 'LCD' }, { id: 'nixie', label: '辉光管' },
];

export const readoutFields: [ReadoutColor, MessageKey][] = [
  ['digits', '数字颜色'], ['unit', '单位颜色'], ['background', '读数背景'], ['border', '读数边框'],
  ['glow', '发光颜色'], ['inactive', '未点亮部分'],
];

export function ColorField({ label, value, change, reset }: {
  label: string; value: string; change: (color: string) => void; reset?: () => void;
}) {
  const { t } = useLanguage();
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <div className="color-field">
      <span>{label}</span>
      <input aria-label={label} type="color" value={value} onInput={(event) => change(event.currentTarget.value)} />
      <input aria-label={label + ' HEX'} className="mono color-hex" value={draft} maxLength={7} spellCheck={false}
        onChange={(event) => {
          const next = event.target.value;
          setDraft(next);
          if (/^#[\da-f]{6}$/i.test(next)) change(next.toLowerCase());
        }}
        onBlur={() => setDraft(value)}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
      {reset && <button type="button" className="icon-button color-reset" title={t('跟随主题默认')}
        aria-label={t('恢复「{name}」的主题默认值', { name: label })} onClick={reset}><RotateCcw size={12} /></button>}
    </div>
  );
}
