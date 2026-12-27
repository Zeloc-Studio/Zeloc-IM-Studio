import { encodeArbSamples, listArbWaves, selectArbWave, validArbName, type ArbSource, type ArbWave } from './generatorArb';
import { sameState } from './generatorControl';
import { queryGenerator, type GeneratorChannel, type GeneratorState } from './generatorPanel';

type Send = (command: string, query: boolean) => Promise<string>;
type Upload = (channel: GeneratorChannel, name: string, data: string) => Promise<void>;
type Choice = { wave: ArbWave } | { name: string; samples: number[] };
export type GeneratorLibrary = {
  canUpload: boolean;
  list: (source: ArbSource) => Promise<ArbWave[]>;
  apply: (channel: GeneratorChannel, expected: GeneratorState, choice: Choice) => Promise<void>;
};

// 点列走专用 USB 二进制操作，不能经过会附加换行的 SCPI 文本终端。
export async function applyArb(channel: GeneratorChannel, expected: GeneratorState, choice: Choice, send: Send, upload?: Upload) {
  const query = (cmd: string) => send(cmd, true);
  const read = () => queryGenerator(channel, query);
  const stored = () => listArbWaves('user', query);
  const custom = 'samples' in choice;
  let target = custom ? { name: choice.name } : choice.wave;
  const sameFile = (item: ArbWave) => item.name.toLowerCase().replace(/\.bin$/, '') === target.name.toLowerCase();
  const matches = (item?: ArbWave) => item?.name.toLowerCase() === target.name.toLowerCase() &&
    (target.index == null || item?.index === target.index);
  if (expected.output) throw new Error('GENERATOR_OUTPUT_ACTIVE');
  let data: string | undefined;
  if (custom) {
    if (!upload) throw new Error('GENERATOR_UNSUPPORTED');
    if (!validArbName(choice.name)) throw new Error('GENERATOR_ARB_NAME');
    data = btoa(String.fromCharCode(...encodeArbSamples(choice.samples)));
    if ((await stored()).some(sameFile) || (await listArbWaves('builtin', query)).some(matches)) throw new Error('GENERATOR_ARB_EXISTS');
  } else {
    const list = await listArbWaves(target.index == null ? 'user' : 'builtin', query);
    if (!list.some(matches)) throw new Error('GENERATOR_ARB_LIST');
  }
  const before = await read();
  if (!sameState(before, expected)) throw new Error('GENERATOR_STALE');
  function verify(state: GeneratorState) {
    if (state.output || state.load !== before.load || state.polarity !== before.polarity) throw new Error('GENERATOR_VERIFY');
  }
  let current = before;
  if (data && upload) {
    await upload(channel, target.name, data);
    if (!/^\+?1$/.test((await query('*OPC?')).trim())) throw new Error('GENERATOR_VERIFY');
    const saved = (await stored()).find(sameFile);
    if (!saved) throw new Error('GENERATOR_VERIFY');
    target = saved;
    current = await read();
    verify(current);
  }
  if (current.wave !== 'ARB') {
    await send('C' + channel + ':BSWV WVTP,ARB', false);
    await new Promise(resolve => setTimeout(resolve, 50));
    current = await read();
    verify(current);
    if (current.wave !== 'ARB') throw new Error('GENERATOR_VERIFY');
  }
  if (!matches(current.arb)) {
    await selectArbWave(channel, target, async (cmd, isQuery) => {
      if (!isQuery) {
        const check = await read();
        if (!sameState(check, current)) throw new Error('GENERATOR_VERIFY');
      }
      return send(cmd, isQuery);
    });
  }
  const actual = await read();
  verify(actual);
  if (actual.wave !== 'ARB' || !matches(actual.arb)) throw new Error('GENERATOR_VERIFY');
}

// 一个周期的归一化点列。扫频、谐波等模板在本地算出并可逐点修改。
export function designWave(shape: 'chirp' | 'harmonics' | 'burst' | 'stairs', count: number, cycles: number, ratio: number) {
  if (!Number.isInteger(count) || count < 24 || count > 16384 || !Number.isInteger(cycles) ||
      cycles < 2 || cycles > Math.min(64, count / 2 - 1) || !(ratio >= 0 && ratio <= 1)) throw new Error('GENERATOR_ARB_DESIGN');
  return Array.from({ length: count }, (_, i) => {
    const x = i / count;
    const phase = 2 * Math.PI * x;
    const y = shape === 'chirp' ? Math.sin(phase * (1 + (cycles - 1) * x / 2)) :
      shape === 'burst' ? Math.sin(phase * cycles) * Math.sin(Math.PI * x) ** 2 :
      shape === 'stairs' ? 2 * Math.floor(x * cycles) / (cycles - 1) - 1 :
      (Math.sin(phase) + ratio * Math.sin(phase * cycles)) / (1 + ratio);
    return Number(y.toFixed(7));
  });
}
