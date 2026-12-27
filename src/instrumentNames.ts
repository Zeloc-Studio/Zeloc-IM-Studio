export function normalizeModel(value: string) {
  return value.normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}+]/gu, '');
}

export function catalogVendorKey(value: string) {
  const key = normalizeModel(value).replace(/(?:TECHNOLOGIES|INSTRUMENTS)(?:INC)?$/, '');
  if (['HP', 'AGILENT', 'HEWLETTPACKARD', 'HPAGILENT', 'KEYSIGHT', '安捷伦', '惠普', '是德', '是德科技'].includes(key)) return 'AGILENTHP';
  if (key === '鼎阳' || key === '鼎阳科技') return 'SIGLENT';
  if (['普源', '普源精电'].includes(key)) return 'RIGOL';
  if (key === '泰克') return 'TEKTRONIX';
  if (key === '优利德') return 'UNIT';
  if (key === '吉时利') return 'KEITHLEY';
  return key;
}

export function sameVendor(left: string, right: string) {
  const key = catalogVendorKey(left);
  return !!key && key === catalogVendorKey(right);
}

export function sameModel(left: string, right: string) {
  const key = normalizeModel(left);
  return !!key && key === normalizeModel(right);
}
