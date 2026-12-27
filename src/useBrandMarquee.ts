import { useMemo, useState } from 'react';
import { instrumentBrands, restoreCustomBrandLogos } from './instrumentBrands';
import type { CustomBrandLogo } from './instrumentBrands';
import { useStored } from './storage';

// 只记录被移除的内置品牌，新增内置品牌默认参与轮播，仪器档案的 Logo 独立保留。
function restoreHiddenBrands(stored: unknown): string[] {
  if (!Array.isArray(stored)) return [];
  return instrumentBrands.map(({ id }) => id).filter((id) => stored.includes(id));
}

export function useBrandMarquee() {
  const [logosSaved, setLogosSaved] = useState(true);
  const [selectionSaved, setSelectionSaved] = useState(true);
  const [brands, setBrands] = useStored<CustomBrandLogo[]>('customBrandLogos', () => [], restoreCustomBrandLogos, setLogosSaved);
  const [hidden, setHidden] = useStored<string[]>('hiddenMarqueeBrands', () => [], restoreHiddenBrands, setSelectionSaved);

  return useMemo(() => ({
    brands, hidden, saved: logosSaved && selectionSaved,
    add: (brand: CustomBrandLogo) => setBrands((current) => [...current, brand]),
    remove: (id: string) => setBrands((current) => current.filter((brand) => brand.id !== id)),
    toggle: (id: string) => setHidden((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]),
    restoreAll: () => setHidden([]),
  }), [brands, hidden, logosSaved, selectionSaved, setBrands, setHidden]);
}

export type BrandMarqueeOptions = ReturnType<typeof useBrandMarquee>;
