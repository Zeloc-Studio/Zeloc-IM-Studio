import { useRef, useState } from 'react';
import { ImagePlus, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { brandNameLimit, instrumentBrands } from './instrumentBrands';
import type { BrandMarqueeOptions } from './useBrandMarquee';
import { readDevicePhoto } from './devicePhoto';
import { finishBeforeExit } from './DesktopLifecycle';
import { useLanguage } from './i18n';
import { makeId } from './model';

export function BrandMarqueeSettings({ brands, hidden, saved, add, remove, toggle, restoreAll }: BrandMarqueeOptions) {
  const { t, language } = useLanguage();
  const form = useRef<HTMLFormElement>(null);
  const [fileName, setFileName] = useState('');
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function addLogo(data: FormData) {
    const name = data.get('name');
    const file = data.get('logo');
    if (pending || typeof name !== 'string' || !name.trim() || !(file instanceof File) || !file.size) return;
    setPending(true);
    setFailed(false);
    try {
      await finishBeforeExit(readDevicePhoto(file).then((image) => {
        add({ id: 'custom-' + makeId(), name: name.trim().slice(0, brandNameLimit), image,
          surface: data.get('surface') === 'dark' ? 'dark' : 'light' });
      }));
      form.current?.reset();
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return <fieldset className="palette-group brand-marquee-settings">
    <legend>{t('仪器品牌轮播')}</legend>
    <div className="brand-marquee-section">
      <strong>{t('内置品牌')} · {instrumentBrands.length - hidden.length}/{instrumentBrands.length}</strong>
      {hidden.length > 0 && <button type="button" className="text-button" onClick={restoreAll}>
        <RotateCcw size={13} />{t('恢复全部内置品牌')}
      </button>}
    </div>
    <ul className="brand-marquee-list" aria-label={t('内置品牌')}>
      {instrumentBrands.map(({ id, name, chinese, image, surface }) => {
        const removed = hidden.includes(id);
        const label = language === 'zh-CN' && chinese !== name ? `${chinese} · ${name}` : name;
        const action = t(removed ? '恢复品牌「{name}」' : '移除品牌「{name}」', { name: label });
        return <li key={id} data-removed={removed}>
          <span className="brand-marquee-logo" data-surface={surface}><img src={image} alt="" /></span>
          <span className="ellipsis" title={label}>{language === 'zh-CN' ? chinese : name}</span>
          <button type="button" className="icon-button" aria-label={action} title={action} onClick={() => toggle(id)}>
            {removed ? <RotateCcw size={14} /> : <Trash2 size={14} />}
          </button>
        </li>;
      })}
    </ul>
    <div className="brand-marquee-section"><strong>{t('自定义品牌')} · {brands.length}</strong></div>
    <form ref={form} onReset={() => setFileName('')} onSubmit={(event) => { event.preventDefault(); void addLogo(new FormData(event.currentTarget)); }}>
      <div className="tool-fields">
        <label>{t('品牌名称')}<input name="name" required pattern=".*\S.*" maxLength={brandNameLimit} /></label>
        <label>{t('Logo 背景')}<select name="surface"><option value="light">{t('浅色')}</option><option value="dark">{t('深色')}</option></select></label>
      </div>
      <div className="tool-fields brand-marquee-file">
        <label className="brand-logo-field">
          {t('Logo 图片（PNG、JPEG 或 WebP）')}
          <span className="file-button brand-logo-picker" data-selected={!!fileName} title={fileName || undefined}>
            <span className="brand-logo-picker-action" aria-hidden="true">
              <ImagePlus size={15} />{t(fileName ? '更换图片' : '选择图片')}
            </span>
            <span className="ellipsis brand-logo-filename" aria-hidden="true">{fileName || t('未选择图片')}</span>
            <input name="logo" type="file" accept="image/png,image/jpeg,image/webp" required onChange={(event) => {
              setFileName(event.currentTarget.files?.[0]?.name ?? '');
              setFailed(false);
            }} />
          </span>
        </label>
        <button type="submit" className="button" disabled={pending}><Plus size={14} />{t('添加到轮播')}</button>
      </div>
    </form>
    {failed && <p className="form-error" role="alert">{t('无法读取 Logo。请选择 PNG、JPEG 或 WebP 图片。')}</p>}
    {!saved && <p className="form-error" role="alert">{t('本地存储无法保存品牌轮播设置。')}</p>}
    {!!brands.length && <ul className="brand-marquee-list brand-marquee-custom-list" aria-label={t('自定义品牌')}>
      {brands.map(({ id, name, image, surface }) => <li key={id}>
        <span className="brand-marquee-logo" data-surface={surface}><img src={image} alt="" /></span>
        <span className="ellipsis" title={name}>{name}</span>
        <button type="button" className="icon-button" aria-label={t('移除品牌「{name}」', { name })} title={t('移除品牌「{name}」', { name })}
          onClick={() => remove(id)}><Trash2 size={14} /></button>
      </li>)}
    </ul>}
  </fieldset>;
}
