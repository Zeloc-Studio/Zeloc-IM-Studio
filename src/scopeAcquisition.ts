import { scopeDialect, type ScopeProfile } from './scopeProfiles';
import { scopeDisplay, type PhysicalScopeFrame } from './physicalSignals';

type Send = (command: string, query: boolean) => Promise<string>;
// 断开请求会立即禁止普通收发，但当前会话在事务结束前仍可执行波形源还原。
type ReadFrame = () => Promise<PhysicalScopeFrame>;
export type ScopeSession = <T>(run: (send: Send, read: ReadFrame, restore: Send) => Promise<T>) => Promise<T>;

async function ask(send: Send, command: string) {
  return (await send(command + '?', true)).trim().toUpperCase().split(/\s+/).at(-1)!;
}

type Dialect = ReturnType<typeof scopeDialect>;
async function enabled(send: Send, channel: number, dialect: Dialect) {
  const state = await ask(send, dialect.channel(channel).on);
  if (!/^(ON|OFF|1|0)$/.test(state)) throw new Error('CH' + channel + ' · ' + state);
  return state === 'ON' || state === '1';
}

const waveSource = ':WAVeform:SOURce';

async function stopped(send: Send, dialect: Dialect) {
  const status = await ask(send, dialect.status);
  if (dialect.status === ':OPERegister:CONDition' && /^\+?\d+$/.test(status)) {
    const bits = Number(status);
    if (!(bits & 8)) return true;
    // 等待状态无法区分单次与普通触发，避免打断等待中的单次采集。
    if (bits & 32) throw new Error('WAIT_FOR_STOP');
    return false;
  }
  if (/^(STOP|STOPPED|REPLAY)$/.test(status)) return true;
  if (!/^(ARM|ARMED|READY|AUTO|TRIG'D|TRIG|TRIGGERED|TRIGED|TD|RUN|ROLL|WAIT|SCAN)$/.test(status)) {
    throw new Error('TRIGGER_STATUS ' + status);
  }
  return false;
}

async function waitForStop(send: Send, dialect: Dialect) {
  for (let attempt = 0; attempt < 16; attempt++) {
    if (await stopped(send, dialect)) return;
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw new Error('STOP_TIMEOUT');
}

function validWaveSource(profile: ScopeProfile, value: string) {
  const d = scopeDialect(profile);
  for (let ch = 1; ch <= profile.channels; ch++) if (value === d.source(ch)) return true;
  return profile.family === 'siglent' && /^(?:F[1-4]|D(?:[0-9]|1[0-5]))$/.test(value);
}

// 断开过程中只可向同一个旧会话还原运行状态和波形源。
export function canRestoreScope(profile: ScopeProfile, command: string, query: boolean) {
  if (!profile.waveform) return false;
  const d = scopeDialect(profile);
  if (query) return command === waveSource + '?' || command === d.status + '?';
  return command === d.run || command.startsWith(waveSource + ' ') && validWaveSource(profile, command.slice(waveSource.length + 1));
}

// 设备一次只能传输一路。先冻结同一份记录，逐路读取后再恢复，绝不把多次运行中的帧拼成一组。
export async function readScopeGroup(profile: ScopeProfile, send: Send, read: ReadFrame, restore: Send = send, onlyChannel?: number) {
  if (!profile.waveform) throw new Error('UNSUPPORTED_WAVEFORM');
  const dialect = scopeDialect(profile);
  const channels: number[] = [];
  // 工作流单通道采集只读指定波形，不冻结其他通道。默认仍采集同帧的全部已开启通道。
  for (let ch = 1; ch <= profile.channels; ch++) {
    if ((onlyChannel === undefined || onlyChannel === ch) && await enabled(send, ch, dialect)) channels.push(ch);
  }
  if (!channels.length) throw new Error('NO_ACTIVE_CHANNEL');
  const original = (await ask(send, waveSource)).replace(/^CHANNEL/, 'CHAN');
  if (!validWaveSource(profile, original)) throw new Error('WAV:SOUR ' + original);
  let source = original;
  let resume = false;
  let issue: unknown;
  const frames: PhysicalScopeFrame[] = [];
  try {
    if (channels.length > 1 && !await stopped(send, dialect)) {
      const mode = await ask(send, dialect.mode);
      // 不打断正在等待的单次触发，也不把未知模式误恢复为连续运行。
      if (!/^(AUTO|NORM|NORMAL)$/.test(mode)) throw new Error('WAIT_FOR_STOP ' + mode);
      resume = true;
      await send(dialect.stop, false);
      await waitForStop(send, dialect);
    }
    for (const ch of channels) {
      if (source !== dialect.source(ch)) {
        source = dialect.source(ch);
        await send(waveSource + ' ' + source, false);
      }
      const frame = await read();
      if (frame.channel !== ch) throw new Error('WAV:SOUR ≠ C' + ch);
      if (channels.length > 1 && !/^STOP(PED)?$/i.test(frame.trigger.trim())) throw new Error('CAPTURE_RESUMED');
      frames.push(frame);
    }
    if (channels.length > 1 && !await stopped(send, dialect)) throw new Error('CAPTURE_RESUMED');
    return frames;
  } catch (error) {
    issue = error;
    throw error;
  } finally {
    const failures: string[] = [];
    if (source !== original) {
      try {
        await restore(waveSource + ' ' + original, false);
        if ((await ask(restore, waveSource)).replace(/^CHANNEL/, 'CHAN') !== original) throw new Error(original);
      } catch (error) {
        failures.push('RESTORE_SOURCE ' + original + ' · ' + String(error));
      }
    }
    // 即便还原波形源失败，也独立尝试恢复原先的采集状态。
    if (resume) {
      try {
        await restore(dialect.run, false);
        if (await stopped(restore, dialect)) {
          await new Promise(resolve => setTimeout(resolve, 100));
          if (await stopped(restore, dialect)) throw new Error('STOP');
        }
      } catch (error) {
        failures.push('RESTORE_RUN · ' + String(error));
      }
    }
    if (failures.length) {
      const detail = [issue, ...failures].filter(Boolean).map(String).join(' · ');
      throw new Error((detail.includes('SESSION_LOST:') ? 'SESSION_LOST: ' : '') + detail);
    }
  }
}

export function scopeCapture(frames: PhysicalScopeFrame[], count = 4) {
  const first = frames[0];
  const data = Array.from({ length: count }, () => ({ samples: new Float64Array(), peakToPeak: 0 }));
  const channels = Array<boolean>(count).fill(false);
  const verticalScale = Array<number>(count).fill(1);
  const offsets = Array<number>(count).fill(0);
  let scale = 1;
  for (const frame of frames) {
    const index = frame.channel - 1;
    const view = scopeDisplay(frame);
    if (index >= count || channels[index] || frame.originSeconds !== first.originSeconds || frame.rate !== first.rate || frame.interval !== first.interval || frame.samples.length !== first.samples.length ||
        frame.secondsPerDiv !== first.secondsPerDiv || frame.points !== first.points) throw new Error('TIMEBASE_MISMATCH');
    data[index] = view.traces[index];
    channels[index] = true;
    verticalScale[index] = frame.scale;
    offsets[index] = frame.offset;
    scale = view.scale;
  }
  // 波形来源与触发源是独立参数，只有触发状态随波形返回。
  return { time: first ? Date.now() : 0, frames, data, offsets,
    settings: { channels, verticalScale, scale, trigger: first?.trigger ?? '—', triggerSource: '' } };
}
