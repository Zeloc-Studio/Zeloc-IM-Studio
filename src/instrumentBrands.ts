import { devicePhotoLimit, devicePhotoPattern } from './devicePhoto';

type BrandSurface = 'light' | 'dark';
export type CustomBrandLogo = { id: string; name: string; image: string; surface: BrandSurface };
export const brandNameLimit = 60;

const assets = import.meta.glob<string>('./assets/brands/*.png', { eager: true, import: 'default', query: '?inline' });
const brands: [id: string, name: string, chinese: string, surface?: BrandSurface][] = [
  ['agilent', 'Agilent', '安捷伦', 'dark'],
  ['keysight', 'Keysight', '是德科技'], // keysight.com/content/dam/keysight/en/img/gnav/keysight-logo.svg
  ['keithley', 'Keithley', '吉时利', 'dark'],
  ['tektronix', 'Tektronix', '泰克'], // ralliant.com/our-work
  ['fluke', 'Fluke', '福禄克'], // fluke.com/themes/igc/logo.png
  ['rohde', 'Rohde & Schwarz', '罗德与施瓦茨', 'dark'], // rohde-schwarz.com, site logo
  ['lecroy', 'Teledyne LeCroy', '力科', 'dark'], // teledynelecroy.com, site logo
  ['advantest', 'Advantest', '爱德万'], // advantest.com/img/common/logo-advantest.svg
  ['siglent', 'SIGLENT', '鼎阳', 'dark'],
  ['rigol', 'RIGOL', '普源精电'], // rigolna.com/assets/img/RIGOL-logotype.svg
  ['unit', 'UNI-T', '优利德', 'dark'], // uni-trend.com/wp-content/uploads/2021/10/UNIT.png
  ['gwinstek', 'GW Instek', '固纬'], // gwinstek.com/template/images/gwinstek_logo.png
  ['itech', 'ITECH', '艾德克斯'], // itechate.com.cn/web/resource/affordable/images/logo-new.png
  ['hioki', 'HIOKI', '日置'], // hioki.cn, site logo
  ['yokogawa', 'Yokogawa', '横河'], // cdn.worldvectorlogo.com/logos/yokogawa.svg
  ['anritsu', 'Anritsu', '安立'], // cdn.worldvectorlogo.com/logos/anritsu.svg
  ['pico', 'Pico Technology', '比克科技'], // picotech.com/images/pico-logo.png
  ['aimtti', 'Aim-TTi', 'Aim-TTi'], // aimtti.com, site logo
  ['chroma', 'Chroma', '致茂', 'dark'], // chromaate.com/images/all/logo.svg
  ['bkprecision', 'B&K Precision', 'B&K Precision', 'dark'], // bkprecision.com, site logo
  ['srs', 'Stanford Research Systems', '斯坦福研究系统', 'dark'], // thinksrs.com, site logo
];

export const instrumentBrands = brands.map(([id, name, chinese, surface = 'light']) => ({
  id, name, chinese, surface, image: assets[`./assets/brands/${id}.png`],
}));

export function restoreCustomBrandLogos(stored: unknown): CustomBrandLogo[] {
  if (!Array.isArray(stored)) return [];
  const seen = new Set<string>();
  return stored.filter((value): value is CustomBrandLogo => {
    if (!value || typeof value !== 'object') return false;
    const { id, name, image, surface } = value as Partial<CustomBrandLogo>;
    if (typeof id !== 'string' || !id.startsWith('custom-') || seen.has(id) || typeof name !== 'string' || !name.trim()
      || name.length > brandNameLimit || typeof image !== 'string' || image.length > devicePhotoLimit
      || !devicePhotoPattern.test(image) || (surface !== 'light' && surface !== 'dark')) return false;
    seen.add(id);
    return true;
  });
}
