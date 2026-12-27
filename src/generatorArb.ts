// SDG1000X Plus 编程手册 §3.8、§3.33、§5.1.5。列表来自当前仪器，各系列索引并不通用。
export type ArbWave = { name: string; index?: number };
export type ArbSource = 'builtin' | 'user';
type Query = (command: string) => Promise<string>;
type Send = (command: string, query: boolean) => Promise<string>;

const listError = 'GENERATOR_ARB_LIST';
const sampleError = 'GENERATOR_ARB_SAMPLES';

function prefix(channel: 1 | 2) {
  if (channel !== 1 && channel !== 2) throw new Error('GENERATOR_VERIFY');
  return 'C' + channel + ':ARWV';
}

function cleanName(token: string) {
  const name = token.replace(/^"([^"]+)"$/, '$1');
  if (!name || /[^\x20-\x7e]|[;",]/.test(name)) throw new Error(listError);
  return name;
}

// 仅限制新建文件名。仪器可能已有较长的历史名称，不能因显示过滤而漏掉重名文件。
export function validArbName(name: string) {
  return /^[A-Za-z][A-Za-z0-9_]{0,15}$/.test(name) && !/^EMPTY$/i.test(name);
}

export async function listArbWaves(source: ArbSource, query: Query): Promise<ArbWave[]> {
  if (source !== 'builtin' && source !== 'user') throw new Error(listError);
  // BUILDIN 是仪器的实际拼写。用户列表在不同固件上可能是 STLWVNM 或 STL WVNM。
  const raw = (await query(source === 'builtin' ? 'STL? BUILDIN' : 'STL? USER')).trim();
  if (/^(?:STL\s*)?EMPTY,?$/i.test(raw)) return [];
  const header = source === 'builtin' ? /^STL\s*(?=M\d+,)/i : /^STL\s*WVNM\s*,\s*/i;
  if (!header.test(raw)) throw new Error(listError);
  const data = raw.replace(header, '').replace(/,$/, '');
  if (/^EMPTY$/i.test(data)) return [];
  const tokens = data.split(',').map(value => value.trim());
  if (source === 'user') return tokens.map(value => ({ name: cleanName(value) }));
  const result: ArbWave[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < tokens.length; i += 2) {
    const key = /^M(\d+)$/i.exec(tokens[i]);
    const index = Number(key?.[1]);
    if (!Number.isSafeInteger(index) || seen.has(index) || !tokens[i + 1]) throw new Error(listError);
    seen.add(index);
    const name = cleanName(tokens[i + 1]);
    if (!/^EMPTY$/i.test(name)) result.push({ index, name });
  }
  return result.sort((a, b) => a.index! - b.index!);
}

export async function readArbWave(channel: 1 | 2, query: Query): Promise<ArbWave> {
  const raw = (await query(prefix(channel) + '?')).trim();
  const reply = /^C([12]):ARWV\s+(?:INDEX\s*,\s*(-?\d+)\s*,\s*)?NAME\s*,\s*([^,]+)$/i.exec(raw);
  if (!reply || Number(reply[1]) !== channel) throw new Error('GENERATOR_VERIFY');
  const name = cleanName(reply[3]);
  const index = Number(reply[2]);
  return Number.isSafeInteger(index) && index >= 0 ? { index, name } : { name };
}

// 调用方先核对型号和输出状态，并负责在同一独占会话内切入 ARB 及回读通道设置。
export async function selectArbWave(channel: 1 | 2, wave: ArbWave, send: Send): Promise<ArbWave> {
  const command = prefix(channel);
  const query = (cmd: string) => send(cmd, true);
  const user = wave.index == null;
  const list = await listArbWaves(user ? 'user' : 'builtin', query);
  const entry = list.find(item => item.index === wave.index && item.name === wave.name);
  if (!entry) throw new Error(listError);
  // 只允许当前用户列表中的本机波形名，不接受目录、外部路径或复合指令。
  const name = entry.name;
  if (user && (!/^[A-Za-z0-9_][A-Za-z0-9_. -]{0,126}$/.test(name) || name.includes('..'))) {
    throw new Error('GENERATOR_ARB_NAME');
  }
  const argument = user ? 'NAME,' + (name.includes(' ') ? '"' + name + '"' : name) : 'INDEX,' + entry.index;
  await send(command + ' ' + argument, false);
  await new Promise(resolve => setTimeout(resolve, 50));
  const actual = await readArbWave(channel, query);
  if ((!user && actual.index !== entry.index) || actual.name.toLowerCase() !== name.toLowerCase()) {
    throw new Error('GENERATOR_VERIFY');
  }
  return actual;
}

// 24 点是 Plus 系列 TrueArb 最短记录。编辑器暂以 16 Ki 点封顶，避免对输入静默重采样。
function checkCount(length: number) {
  if (!Number.isInteger(length) || length < 24 || length > 16384) throw new Error(sampleError);
}

function checkSample(value: number) {
  if (!Number.isFinite(value) || Math.abs(value) > 1) throw new Error(sampleError);
  return value;
}

export function parseArbSamples(text: string): number[] {
  if (text.length > 1024 * 1024) throw new Error(sampleError);
  const fields = text.trim().split(/\s*,\s*|\s+/, 16385);
  checkCount(fields.length);
  return fields.map(field => {
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(field)) throw new Error(sampleError);
    return checkSample(Number(field));
  });
}

// WVDT 的 WAVEDATA 字段是小端有符号 16 位原始字节，不是可打印的逗号分隔文本。
export function encodeArbSamples(points: readonly number[]): Uint8Array {
  checkCount(points.length);
  const bytes = new Uint8Array(points.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < points.length; i++) {
    const value = checkSample(points[i]);
    const code = Math.sign(value) * Math.round(Math.abs(value) * 32767);
    view.setInt16(i * 2, code, true);
  }
  return bytes;
}
