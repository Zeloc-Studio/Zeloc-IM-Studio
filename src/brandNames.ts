// 仅作展示与搜索。设备档案、驱动选择、*IDN? 和命令去重始终使用原品牌字段。
// 依据见 docs/0.5.5-品牌双语.md。只按完整名称或已登记的别名查表。
const brands: [string, string, ...string[]][] = [
  ['ACTIONPOWER', '爱科赛博'],
  ['Advantest', '爱德万测试'],
  ['Agilent', '安捷伦', 'Agilent Technologies'],
  ['Agilent/HP', '安捷伦 / 惠普'],
  ['HP / Agilent', '惠普 / 安捷伦'],
  ['Agitek', '安泰测试'],
  ['Ainuo', '艾诺'],
  ['Alientek', '正点原子'],
  ['ANBAI', '安柏'],
  ['Anritsu', '安立'],
  ['Applent', '安柏'],
  ['CEM', '华盛昌'],
  ['Ceyear', '电科思仪'],
  ['Chroma', '致茂'],
  ['DreamSource Lab', '梦源科技'],
  ['Ebyte', '亿佰特'],
  ['EVERFINE', '远方光电'],
  ['Faith', '费思', 'Faithtech'],
  ['FeelTech', '丰易', 'FeelElec'],
  ['Fluke', '福禄克'],
  ['GOSSEN-METRAWATT', '高美'],
  ['GW Instek', '固纬', 'GW-Instek'],
  ['Hantek', '汉泰'],
  ['Hioki', '日置'],
  ['HOPETECH', '和普'],
  ['HP', '惠普', 'Hewlett-Packard'],
  ['ITECH', '艾德克斯', 'ITECH Ltd'],
  ['JYTEK', '简仪科技'],
  ['Keithley', '吉时利', 'Keithley Instruments'],
  ['Kewell', '科威尔'],
  ['Keysight', '是德科技', 'Keysight Technologies'],
  ['Kikusui', '菊水'],
  ['Kollmorgen', '科尔摩根'],
  ['KORAD', '科睿源'],
  ['Kunkin', '广勤'],
  ['Maynuo', '美尔诺', 'Maynuo Electronic'],
  ['Micsig', '麦科信'],
  ['NGI', '恩智'],
  ['OWON', '利利普'],
  ['Philips', '飞利浦'],
  ['Preen', '鎰福'],
  ['ProsKit', '宝工'],
  ['Qingzhi', '青智'],
  ['RIGOL', '普源精电', 'Rigol Technologies'],
  ['Rohde & Schwarz', '罗德与施瓦茨', 'R&S'],
  ['Semight', '联讯仪器'],
  ['SIGLENT', '鼎阳科技', 'Siglent Technologies'],
  ['Stanford Research Systems', '斯坦福', 'SRS', '斯坦福(SRS)'],
  ['Tektronix', '泰克'],
  ['Teledyne LeCroy', '力科', 'LeCroy'],
  ['Tonghui', '同惠'],
  ['TRANSCOM', '创远信科'],
  ['UNI-T', '优利德', 'Uni-Trend', 'UNI_T'],
  ['Waveshare', '微雪电子'],
  ['Yokogawa', '横河'],
  ['ZLG', '致远电子'],
];

const key = (text: string) => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const index = new Map<string, string[]>();
for (const names of brands) {
  for (const name of names) {
    const existing = index.get(key(name));
    // 同一中文名可能对应多个拼写，中文搜索同时列出，不合并设备或型号。
    if (existing) index.set(key(name), [...new Set([...existing, ...names])]);
    else index.set(key(name), names);
  }
}

function counterpart(vendor: string) {
  const text = key(vendor);
  const names = index.get(text);
  if (!names) return '';
  const [english, chinese] = names;
  if (text === key(chinese)) return english;
  return text.includes(key(chinese)) ? '' : chinese;
}

export function brandLabel(vendor = '') {
  const other = counterpart(vendor);
  return other ? vendor + ' · ' + other : vendor;
}

export function brandSearch(vendor = '') {
  const names = index.get(key(vendor));
  return names ? [vendor, ...names].join(' ') : vendor;
}

export function modelTitle(name: string, vendor = '') {
  const other = counterpart(vendor);
  if (!other || key(name).includes(key(other))) return name;
  return name + ' · ' + other;
}

// 只解析本次输入且唯一匹配的译名。已有设备、明确选择的品牌以及自定义输入原样保留。
export function resolveBrandInput(input: string, vendors: string[]) {
  const text = key(input);
  if (!text || vendors.some(v => key(v) === text)) return input;
  const matches = vendors.filter(v => {
    const other = counterpart(v);
    return other && (key(other) === text || key(v + ' · ' + other) === text);
  });
  return matches.length === 1 ? matches[0] : input;
}
