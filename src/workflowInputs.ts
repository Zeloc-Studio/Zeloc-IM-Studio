import { fieldUnit, type Send } from './adapterCore';
import { mappedReading } from './adapterSession';
import { measurements, type Measurement } from './instrumentSettings';
import type { Device } from './model';
import type { PhysicalScopeFrame } from './physicalSignals';
import { readScopeGroup, scopeCapture } from './scopeAcquisition';
import { scopeDialect, type ScopeProfile } from './scopeProfiles';
import { timebases } from './scopeSettings';
import { measurementFunctionForMode, measurementModeForFunction } from './simulatedControls';
import type { InstrumentConnectionView } from './useInstrumentSessions';
import type { PhysicalDmmReading } from './widgetData';
import type { NodeData } from './workflow';

export type InputNode = Extract<NodeData, { kind: 'measure' | 'capture' }>;
type CaptureNode = Extract<InputNode, { kind: 'capture' }>;
type View = InstrumentConnectionView;

const meterError = '当前连接不支持指定档位的工作流读数 / Meter mode unavailable for workflows';
const scopeError = '当前连接不支持双通道同帧采集 / Synchronous capture unavailable';
const scopeState = '请开启所选通道，使用自动或正常触发并运行示波器 / Enable selected channels and run in Auto or Normal mode';
const badFrame = '波形与扫描频率不符，请检查信号、触发和量程 / Check sweep frequency, trigger and vertical range';
const badUnit = '万用表单位与工作流不符 / Unexpected meter unit';
const badReading = '万用表读数无效或过量程 / Invalid or overloaded meter reading';

// 预检只读已绑定会话的能力。严禁通过命令终端、自定义查询或同系列猜测来补足缺失的操作。
export function checkInput(device: Device, connection: View, data: InputNode) {
  if (device.id !== data.device || connection.simulation || connection.status !== 'connected' ||
      connection.connectionId === undefined || connection.mappingMismatch || connection.meterIdentityMismatch)
    throw new Error('请先连接并核实仪器身份 / Connect and verify the instrument first');
  if (data.kind === 'measure') {
    const mode = data.mode ?? '直流电压';
    if (device.kind !== 'dmm' || !Object.hasOwn(measurements, mode) || device.meterControls || device.adapter)
      throw new Error(meterError);
    const { mapping } = connection;
    if (mapping) {
      const code = measurementFunctionForMode(mode);
      const { fields } = mapping.adapter;
      const modes = fields.find(f => f.key === 'mode')?.choices;
      const reading = fields.find(f => f.key === 'reading');
      if (mapping.match !== 'exact' || mapping.custom || mapping.adapter.kind !== 'dmm' ||
          !modes || !Object.hasOwn(modes, code) || reading?.type !== 'number' ||
          reading.readRequires?.mode && !reading.readRequires.mode.includes(code)) throw new Error(meterError);
      if (fieldUnit(reading, { mode: code }) !== measurements[mode].unit) throw new Error(badUnit);
    } else if (!connection.readOnce || (!connection.meterSettings && !connection.iviDriver) || connection.iviPaused)
      throw new Error(meterError);
    return;
  }
  const profile = connection.scopeProfile;
  if (device.kind !== 'scope' || !profile?.waveform || !connection.scopeSession || connection.transport === 'serial' ||
      data.input === data.output || ![data.input, data.output].every(ch => /^CH[1-4]$/.test(ch) && Number(ch[2]) <= profile.channels))
    throw new Error(scopeError);
}

function verifyMode(expected: Measurement, actual?: Measurement) {
  if (actual !== expected) throw new Error('请先在万用表核对接线与档位 / Check leads and select ' + measurements[expected].symbol);
}

function meterValue(mode: Measurement, reading: PhysicalDmmReading | undefined) {
  if (!reading) throw new Error(badReading);
  verifyMode(mode, measurementModeForFunction(reading.function));
  if (reading.quality !== 'ok' || reading.value === null || !Number.isFinite(reading.value)) throw new Error(badReading);
  if (reading.unit !== measurements[mode].unit) throw new Error(badUnit);
  return reading.value;
}

async function readMeter(view: View, mode: Measurement) {
  if (view.mapping) {
    const snapshot = await view.mapping.readFeatures(1, ['mode', 'reading']);
    const reading = mappedReading(view.mapping.adapter, 1, snapshot);
    return meterValue(mode, reading && 'function' in reading && reading.function !== undefined ? reading : undefined);
  }
  const reading = await view.readOnce!();
  return meterValue(mode, 'function' in reading ? reading : undefined);
}

async function query(send: Send, command: string) {
  return (await send(command + '?', true)).trim().toUpperCase().split(/\s+/).at(-1)!;
}

export async function verifyScopeChannels(send: Send, profile: ScopeProfile, channels: string[]) {
  const d = scopeDialect(profile);
  for (const channel of channels) {
    if (!/^(ON|1)$/.test(await query(send, d.channel(Number(channel[2])).on))) throw new Error(scopeState);
  }
  if (!/^(AUTO|NORM|NORMAL)$/.test(await query(send, d.mode))) throw new Error(scopeState);
  const state = await query(send, d.status);
  const running = d.status === ':OPERegister:CONDition' ? /^\+?\d+$/.test(state) && (Number(state) & 8) !== 0
    : /^(ARM|ARMED|READY|AUTO|TRIG'D|TRIG|TRIGGERED|TRIGED|TD|RUN|ROLL|WAIT|SCAN)$/.test(state);
  if (!running) throw new Error(scopeState);
}

async function timebase(send: Send, command: string) {
  const seconds = Number((await query(send, command)).replace(/S$/, ''));
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('无法回读示波器时基 / Invalid timebase');
  return seconds;
}

const matches = (actual: number, expected: number) => Math.abs(actual / expected - 1) < 1e-6;

function waveform(frames: PhysicalScopeFrame[], data: CaptureNode, channels: number, hz?: number) {
  // 验证采样点数、时间原点和间隔一致；双通道使用同一序列位置，不能按返回顺序推测通道。
  const snapshot = scopeCapture(frames, channels);
  const ref = frames.find(frame => 'CH' + frame.channel === data.input);
  const out = frames.find(frame => 'CH' + frame.channel === data.output);
  if (!ref || !out) throw new Error(scopeState);
  const measured = ref.stats.frequency;
  if (hz === undefined) return {
    snapshot, reference: ref.samples, response: out.samples, intervalSeconds: ref.interval,
    frequency: measured && Number.isFinite(measured) && measured > 0 ? measured : 0,
  };
  // Python 用原记录估算频率；显示波形可能已抽点，实际有效点率必须用 interval 核算。
  if (!measured || !Number.isFinite(measured) || Math.abs(measured / hz - 1) > 0.03 ||
      !(out.stats.peakToPeak > 0) || (ref.samples.length - 1) * ref.interval * hz < 3 || ref.interval * hz > 1 / 8)
    throw new Error(badFrame);
  const stride = Math.max(1, Math.min(Math.ceil(ref.samples.length / 1024), Math.floor(1 / (16 * ref.interval * hz))));
  const sample = (frame: PhysicalScopeFrame) => frame.samples.filter((_, i) => i % stride === 0);
  return { snapshot, frequency: hz, reference: sample(ref), response: sample(out), intervalSeconds: ref.interval * stride };
}

async function settle(ms: number, signal: AbortSignal) {
  const end = performance.now() + ms;
  do {
    signal.throwIfAborted();
    await new Promise(resolve => setTimeout(resolve, Math.min(50, Math.max(1, end - performance.now()))));
  } while (performance.now() < end);
  signal.throwIfAborted();
}

async function readCapture(view: View, data: CaptureNode, hz: number | undefined, signal: AbortSignal) {
  const profile = view.scopeProfile!;
  if (hz !== undefined && !(Number.isFinite(hz) && hz > 0)) throw new Error(badFrame);
  return view.scopeSession!(async (send, read, restore) => {
    await verifyScopeChannels(send, profile, [data.input, data.output]);
    const command = scopeDialect(profile).timebase;
    const original = await timebase(send, command);
    // 扫频时按 1/2/5 档选择每格约半个周期，独立采集完全保留用户时基。
    const target = hz === undefined ? original : timebases(profile).find(s => s * hz >= 0.45);
    if (!target || (hz !== undefined && target * hz > 3)) throw new Error(badFrame);
    const change = !matches(original, target);
    let failure: unknown;
    signal.throwIfAborted();
    try {
      if (change) {
        await send(command + ' ' + target, false);
        if (!matches(await timebase(send, command), target)) throw new Error(badFrame);
      }
      if (hz !== undefined) await settle(Math.max(120, target * 16000), signal);
      for (let attempt = 0; ; attempt++) {
        signal.throwIfAborted();
        try {
          const frames = await readScopeGroup(profile, send, async () => {
            signal.throwIfAborted();
            return read();
          }, restore);
          signal.throwIfAborted();
          if (frames.some(frame => !matches(frame.secondsPerDiv, target))) throw new Error(badFrame);
          return waveform(frames, data, profile.channels, hz);
        } catch (error) {
          // 仅在示波器明确返回空帧且恢复成功时重试整组；不能拼接不同次冻结的波形。
          const detail = String(error);
          if (attempt || !detail.includes('SCOPE_FRAME_NOT_READY') || /RESTORE_|SESSION_LOST/.test(detail)) throw error;
          await settle(450, signal);
          await verifyScopeChannels(send, profile, [data.input, data.output]);
        }
      }
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      if (change) {
        try {
          await send(command + ' ' + original, false);
          if (!matches(await timebase(send, command), original)) throw new Error('TIMEBASE_MISMATCH');
        } catch (error) {
          const detail = [failure, error].filter(Boolean).map(String).join(' · ');
          throw new Error((detail.includes('SESSION_LOST:') ? 'SESSION_LOST: ' : '') +
            'RESTORE_TIMEBASE · 请检查示波器时基 / Check scope timebase · ' + detail);
        }
      }
    }
  });
}

export function createWorkflowInput(device: Device, connection: View, data: InputNode) {
  checkInput(device, connection, data);
  let ready = false;
  let restoration: Error | undefined;
  return {
    async prepare() {
      ready = false;
      if (data.kind === 'measure') {
        const mode = data.mode ?? '直流电压';
        if (connection.mapping) {
          const value = await connection.mapping.readFeature(1, 'mode');
          verifyMode(mode, measurementModeForFunction(String(value)));
        } else if (connection.meterSettings) verifyMode(mode, (await connection.meterSettings.read()).mode);
        else await readMeter(connection, mode); // IVI DMM 以包含档位和单位的独立读数核对，不能复用作首个采样点。
      } else {
        await connection.scopeSession!(async send => {
          await verifyScopeChannels(send, connection.scopeProfile!, [data.input, data.output]);
          await timebase(send, scopeDialect(connection.scopeProfile!).timebase);
        });
      }
      ready = true;
    },
    async close() {
      ready = false;
      // 用户点击停止可能覆盖主异常；无法恢复的状态仍须通过收尾结果明确报告。
      if (restoration) throw restoration;
    },
    async measure(signal: AbortSignal) {
      signal.throwIfAborted();
      if (!ready || data.kind !== 'measure') throw new Error(meterError);
      const value = await readMeter(connection, data.mode ?? '直流电压');
      signal.throwIfAborted();
      return value;
    },
    async capture(frequencyHz: number | undefined, signal: AbortSignal) {
      signal.throwIfAborted();
      if (!ready || data.kind !== 'capture') throw new Error(scopeError);
      try {
        const { snapshot, ...frame } = await readCapture(connection, data, frequencyHz, signal);
        connection.publishCapture?.(snapshot);
        return frame;
      } catch (error) {
        if (/RESTORE_(RUN|SOURCE|TIMEBASE)/.test(String(error))) {
          ready = false;
          restoration = error instanceof Error ? error : new Error(String(error));
        }
        throw error;
      }
    },
  };
}
