import type { browseCommands } from './catalogBrowser';

type Entry = ReturnType<typeof browseCommands>[number];

// 只按首个命令头提供浏览分组。遇到厂商私有语法归入其他，不据此推断读写权限或适配能力。
const sections = [
  ['测量与读取', /^(?:MEAS(?:URE)?|READ|FETC(?:H)?|SENS(?:E)?|CONF(?:IGURE)?|DMM)$/],
  ['输出与信号', /^(?:SOUR(?:CE)?|OUTP(?:UT)?|VOLT(?:AGE)?|CURR(?:ENT)?|POW(?:ER)?|FREQ(?:UENCY)?|APPL(?:Y)?|FUNC(?:TION)?|AFG|LIST|PULS(?:E)?|BSWV)$/],
  ['通道与输入', /^(?:CHAN(?:NEL)?|C|INP(?:UT)?|ROUT(?:E)?|BUS|COUP(?:LING)?|PROB(?:E)?)$/],
  ['触发与采集', /^(?:TRIG(?:GER)?|ACQ(?:UIRE)?|SAMP(?:LE)?|INIT(?:IATE)?|ABOR(?:T)?|ARM|RUN|STOP|SING(?:LE)?|DIG(?:ITIZE)?|REC(?:ORD)?)$/],
  ['波形与显示', /^(?:WAV(?:EFORM)?|WFM\w*|DISP(?:LAY)?|TIM(?:EBASE)?|HOR(?:IZONTAL)?|CURS(?:OR)?|ZOOM|DATA|TRAC(?:E)?)$/],
  ['计算与分析', /^(?:CALC(?:ULATE)?|MATH|FFT|HIST(?:OGRAM)?|STATISTICS|ANAL(?:YSIS)?|SEAR(?:CH)?|JITT(?:ER)?)$/],
  ['系统与状态', /^(?:\*\w+|SYST(?:EM)?|STAT(?:US)?|MEM(?:ORY)?|MMEM(?:ORY)?|INST(?:RUMENT)?|LAN|COMM(?:UNICATION)?|CAL(?:IBRATION)?)$/],
] as const;

export function commandSection(command: string): typeof sections[number][0] | '其他命令' {
  const header = command.trim().match(/^:?([*]?[a-z]+)/i)?.[1].toUpperCase() ?? '';
  return sections.find(([, pattern]) => pattern.test(header))?.[0] ?? '其他命令';
}

// 只折叠界面上完全一致的项。按整行保留参数和应答的对应关系，原始记录仍由桌面接口提供。
export function commandVariants(rows: Entry['rows']) {
  const seen = new Set<string>();
  return rows.filter(({ command, label, parameters, response, responses }) => {
    const key = JSON.stringify([command, label, parameters, response, responses]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
