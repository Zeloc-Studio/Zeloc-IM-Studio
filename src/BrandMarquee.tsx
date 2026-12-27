import { memo, useLayoutEffect, useRef, useState } from 'react';
import { Settings2 } from 'lucide-react';
import { Dialog } from './Dialog';
import { BrandMarqueeSettings } from './BrandMarqueeSettings';
import type { CSSProperties } from 'react';
import { instrumentBrands } from './instrumentBrands';
import type { BrandMarqueeOptions } from './useBrandMarquee';
import { useLanguage } from './i18n';

export const BrandMarquee = memo(function BrandMarquee(options: BrandMarqueeOptions) {
  const { t, language } = useLanguage();
  const [editing, setEditing] = useState(false);
  const [scrolling, setScrolling] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const group = useRef<HTMLUListElement>(null);
  const logos = [...instrumentBrands.filter(({ id }) => !options.hidden.includes(id)), ...options.brands].map((brand) => ({ ...brand,
    label: language === 'zh-CN' && 'chinese' in brand && brand.chinese !== brand.name ? `${brand.chinese} · ${brand.name}` : brand.name,
  }));

  // 容得下全部品牌时只展示一组，避免短列表循环重复或留下空白。
  useLayoutEffect(() => {
    const view = viewport.current;
    const list = group.current;
    if (!view || !list) return;
    const measure = () => setScrolling(list.offsetWidth > view.clientWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(view);
    observer.observe(list);
    measure();
    return () => observer.disconnect();
  }, []);

  return <section className="brand-marquee" aria-label={t('仪器品牌轮播')}>
    <div className="brand-marquee-viewport" ref={viewport} data-scroll={scrolling}
      tabIndex={scrolling ? 0 : undefined} aria-label={t('仪器品牌')} role="group">
      <div className="brand-marquee-track" style={{ '--brand-marquee-duration': `${logos.length * 1.8}s` } as CSSProperties}>
        {(scrolling ? [false, true] : [false]).map((duplicate) => <ul className="brand-marquee-group" ref={duplicate ? undefined : group}
          aria-hidden={duplicate || undefined} key={String(duplicate)}>
          {logos.map(({ id, label, image, surface }) => <li key={id}>
            <span className="brand-marquee-logo" data-surface={surface} title={label}>
              <img src={image} alt={duplicate ? '' : label} draggable={false} />
            </span>
          </li>)}
        </ul>)}
      </div>
    </div>
    <button type="button" className={logos.length ? 'icon-button' : 'button'} aria-haspopup="dialog"
      aria-label={t('管理轮播品牌')} title={t('管理轮播品牌')} onClick={() => setEditing(true)}>
      <Settings2 size={15} />{!logos.length && t('管理轮播品牌')}
    </button>
    {editing && <Dialog title={t('管理轮播品牌')} close={() => setEditing(false)} className="brand-marquee-dialog">
      <div className="appearance-body"><BrandMarqueeSettings {...options} /></div>
    </Dialog>}
  </section>;
});
