import { isSeries, isWrite, decodedValues, unmanagedWrite } from './workflowCommunication';
import { workflowVirtual, virtualWorkflowIssue, VirtualIssue, type WorkflowVirtualState } from './workflowVirtual';
import { switchMeterMode } from './virtualInstrument';
import { isKeithleySupplyProfile } from './instrumentProfiles';
import { scanValue } from './workflowOutputs';
import type { HardwareRun } from './physicalWorkflow';
import type { OutputState } from './workflowOutputs';
import { engine } from './engine';
import { defaultSetting, measurements } from './instrumentSettings';
import type { DeviceSetting } from './instrumentSettings';
import { message } from './i18n';
import type { MessageKey, UiMessage } from './i18n';
import { outputLimits } from './model';
import type { Device } from './model';
import { meterValue, supplyValues } from './simulatedControls';
import { runAction } from './workflowActions';
import { combine, filtered, LoopResults, outside, readSeries, sampleSpectrum, statistic } from './workflowProcessing';
import type { SampleTable } from './analysis';
import { amplitudeSpectrum } from './spectrum';
import { indexWorkflowEdges, isDataEdge, secondInput, iterationValues, nodeLabels, workflowRunIssue } from './workflow';
import type { Workflow, WorkflowEdge } from './workflow';
import { compileMath } from './workflowMath';
import type { createWorkflowDebugger } from './workflowDebug';

export type RunStatus = 'running' | 'completed' | 'failed' | 'stopped';
export type RunPoint =
  | { kind: 'voltage'; node: string; device: string; seconds: number; voltage: number }
  | { kind: 'iv'; node: string; device: string; voltage: number; current: number }
  | { kind: 'reading'; node: string; device: string; seconds: number; indexed?: boolean; value: number; unit: string }
  | { kind: 'bode'; node: string; device: string; frequency: number; gain: number; phase: number; captureId?: string };
export type RunLog = { node: string; at: number; text: UiMessage; detail?: string };
type Waveform = { device: string; frequency: number; input: string; output: string; reference: number[]; response: number[] };
type WorkflowCapture = Waveform & { node: string; at: number; intervalSeconds: number; independent?: boolean };
export type WorkflowValue =
  | { kind: 'number'; value: number; unit: string }
  | { kind: 'samples'; values: number[]; seconds: number[]; unit: string }
  | { kind: 'waveform'; captureId: string }
  | { kind: 'transfer'; response: ReturnType<typeof compileMath>['complex'] }
  | { kind: 'boolean'; value: boolean };
type WorkflowSpectrum = { unit?: string; captureId: string; channel: string; bins: { x: number; value: number }[] };
export type RunNodeDetails = {
  title?: string; label: MessageKey;
  parameters: Record<string, string | number | boolean | null>;
  input?: string; output?: string; reply?: string; failure?: UiMessage;
};
type DiagnosticStage = 'prepare' | 'execute' | 'cleanup';
type RunDiagnostic = { stage: DiagnosticStage; node?: string; detail: string; hint: UiMessage };

// 原始驱动错误保留在 detail 中，排查建议随界面语言切换。取消和收尾失败互不覆盖。
function diagnosticHint(stage: DiagnosticStage, detail: string): UiMessage {
  if (stage === 'cleanup') return message('请先核对仪器输出和采集状态。若连接已中断，请在仪器上手动确认关断。');
  if (/SESSION_LOST|INSTRUMENT_BUSY|disconnect|连接已变化/i.test(detail))
    return message('请先在仪器上确认输出状态，再核对档案、地址和连接后重新预检。');
  if (/timeout|timed out|超时/i.test(detail))
    return message('请核对响应时间与通信配置。先回读状态，避免重复写入。');
  if (/meter|万用表|档位|overload|量程溢出/i.test(detail))
    return message('请核对接线、档位、量程与读数单位。');
  if (/scope|波形|幅相|capture|amplitude-required|SCOPE_FRAME/i.test(detail))
    return message('请核对通道、触发、时基和输入输出信号。');
  if (/supply|generator|output|电源|信号源|输出|VERIFY|mismatch|hardware-limit/i.test(detail))
    return message('请检查输出、负载、限值和仪器模式，并比对实际回读。');
  return message('请核对失败节点的输入、单位和设备能力。');
}

export type WorkflowRun = {
  outputStates?: OutputState[];
  diagnostics?: RunDiagnostic[];
  physical?: boolean; instruments?: string[]; cleanupFailed?: boolean;
  started: number; status: RunStatus; active?: string; incomingEdge?: string; completed: string[]; failedChecks: string[];
  points: RunPoint[]; log: RunLog[]; saved: boolean; waveforms?: Record<string, Waveform>;
  captures?: Record<string, WorkflowCapture>;
  spectra?: Record<string, WorkflowSpectrum>;
  published?: Record<string, { name: string; source: string; unit: string; x: number[]; y: number[]; logic?: boolean; xUnit: string }>;
  timings?: Record<string, { count: number; lastMs: number; totalMs: number }>;
  nodeDetails?: Record<string, RunNodeDetails>;
  finished?: number;
  paused?: true;
};

function valueSummary(value?: WorkflowValue): string | undefined {
  if (!value) return;
  switch (value.kind) {
    case 'number': return [Number(value.value.toPrecision(8)), value.unit].filter((item) => item !== '').join(' ');
    case 'samples': {
      const last = value.values.at(-1);
      return last === undefined ? '0 pts' : `${value.values.length} pts · ${Number(last.toPrecision(8))} ${value.unit}`.trim();
    }
    case 'waveform': return `#${value.captureId}`;
    case 'transfer': return 'H(f)';
    case 'boolean': return String(value.value);
  }
}

function delay(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', abort, { once: true });
  });
}

const samplesPerCycle = 32;
const angleStep = 2 * Math.PI / samplesPerCycle;

function captureWaveform(setting: DeviceSetting, response?: ReturnType<typeof compileMath>['complex']) {
  if (setting.generator?.shape || setting.wave === '方波' && (setting.generator?.duty ?? 50) !== 50)
    throw new VirtualIssue('Transfer model: SINE / SQUARE (50%) / TRIANGLE');
  const frequency = setting.frequency * 1000;
  const harmonics = (setting.wave === '正弦波' ? [1] : [1, 3, 5, 7, 9, 11, 13]).map((harmonic, order) => ({
    harmonic,
    weight: setting.wave === '方波' ? 4 / (Math.PI * harmonic)
      : setting.wave === '三角波' ? 8 * (-1) ** order / (Math.PI * harmonic) ** 2 : 1,
    ...response?.(harmonic * frequency) ?? { real: 1, imaginary: 0 },
  }));
  const amplitude = setting.amplitude / 2;
  function sample(index: number, throughCircuit: boolean) {
    const angle = index * angleStep + 0.24 + (setting.phase ?? 0) * Math.PI / 180;
    return (setting.offset ?? 0) + amplitude * harmonics.reduce((value, { harmonic, weight, real, imaginary }) => {
      const phase = harmonic * angle;
      const sine = Math.sin(phase);
      return value + weight * (throughCircuit ? real * sine + imaginary * Math.cos(phase) : sine);
    }, 0);
  }
  return {
    frequency, reference: Array.from({ length: 2 * samplesPerCycle }, (_, index) => sample(index, false)),
    response: Array.from({ length: 2 * samplesPerCycle }, (_, index) => sample(index, true)),
  };
}

// 按实际采样间隔拟合正弦、余弦和直流分量，避免非整周期及直流偏置影响幅相。
function fittedFundamental(values: number[], step: number) {
  let ss = 0, cc = 0, sc = 0, sy = 0, cy = 0, sumS = 0, sumC = 0, sumY = 0;
  const n = values.length;
  for (let i = 0; i < n; i++) {
    const s = Math.sin(i * step), c = Math.cos(i * step), y = values[i];
    ss += s * s; cc += c * c; sc += s * c; sy += s * y; cy += c * y;
    sumS += s; sumC += c; sumY += y;
  }
  ss -= sumS * sumS / n; cc -= sumC * sumC / n; sc -= sumS * sumC / n;
  sy -= sumS * sumY / n; cy -= sumC * sumY / n;
  const det = ss * cc - sc * sc;
  if (!(det > 1e-12)) throw new Error('amplitude-required');
  const sine = (cc * sy - sc * cy) / det, cosine = (ss * cy - sc * sy) / det;
  return { amplitude: Math.hypot(sine, cosine), phase: Math.atan2(cosine, sine) };
}

function measureResponse(frame: WorkflowCapture, physical = false) {
  const { reference, response } = frame;
  if (frame.independent) throw new Error('reference-required');
  function fundamental(values: number[]) {
    if (physical) return fittedFundamental(values, 2 * Math.PI * frame.intervalSeconds * frame.frequency);
    let sine = 0;
    let cosine = 0;
    values.forEach((value, index) => {
      sine += value * Math.sin(index * angleStep);
      cosine += value * Math.cos(index * angleStep);
    });
    return { amplitude: Math.hypot(sine, cosine), phase: Math.atan2(cosine, sine) };
  }
  const input = fundamental(reference);
  const output = fundamental(response);
  if (input.amplitude === 0 || output.amplitude === 0) throw new Error('amplitude-required');
  const phase = output.phase - input.phase;
  const gain = 20 * Math.log10(output.amplitude / input.amplitude);
  if (!Number.isFinite(gain)) throw new Error('math-result');
  return {
    gain,
    phase: Math.atan2(Math.sin(phase), Math.cos(phase)) * 180 / Math.PI,
  };
}

export async function executeWorkflow(flow: Workflow, devices: Device[], cancellation: AbortSignal, update: (run: WorkflowRun) => void,
  debug?: ReturnType<typeof createWorkflowDebugger>, hardware?: HardwareRun, records: SampleTable[] = [],
  shared?: WorkflowVirtualState, files?: Map<string, string>) {
  // 超时和手动停止都经由同一个取消信号处理，最终关断与核验不能被这个信号跳过。
  const deadline = new AbortController();
  const signal = flow.timeoutSeconds ? AbortSignal.any([cancellation, deadline.signal]) : cancellation;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const virtual = hardware ? undefined : workflowVirtual(devices, shared, files);
  // 实机只缓存已下发的控制量供扫描和波形节点使用，不读取、不写入模拟仪器设置。
  const commands = new Map<string, DeviceSetting>();
  const managed = new Map<string, { id: string; channel: string }>();
  const keyFor = (id: string, channel: string) => JSON.stringify([id, channel]);
  const output = (id: string, channel: string): DeviceSetting => virtual
    ? virtual.getSetting(deviceById.get(id)!, channel)
    : commands.get(keyFor(id, channel)) ?? { ...defaultSetting, channel, output: false };
  const setOutput = (id: string, setting: DeviceSetting) => {
    if (virtual) virtual.changeSetting(deviceById.get(id)!, setting);
    else commands.set(keyFor(id, setting.channel), setting);
  };
  const byId = new Map(flow.nodes.map((node) => [node.id, node]));
  const outgoing = indexWorkflowEdges(flow.edges);
  const deviceById = new Map(devices.map((device) => [device.id, device]));
  const run: WorkflowRun = { started: Date.now(), physical: !!hardware, status: 'running', completed: [], failedChecks: [], points: [], log: [], saved: false };
  if (hardware) {
    run.instruments = hardware.instruments;
  }
  let stage: DiagnosticStage = 'prepare';
  function diagnose(detail: string, node?: string, hint = diagnosticHint(stage, detail)) {
    run.diagnostics = [...(run.diagnostics ?? []), { stage, node, detail: detail.slice(0, 500), hint }];
  }
  const waveforms: Record<string, Waveform> = {};
  const captures: Record<string, WorkflowCapture> = {};
  const spectra: Record<string, WorkflowSpectrum> = {};
  const timings: NonNullable<WorkflowRun['timings']> = {};
  const nodeDetails: NonNullable<WorkflowRun['nodeDetails']> = Object.create(null);
  const links = flow.edges.filter(isDataEdge);
  const inputs = new Map(links.filter(e => !secondInput(e.targetHandle)).map(({ target, source }) => [target, source]));
  const inputB = new Map(links.filter(e => secondInput(e.targetHandle)).map(({ target, source }) => [target, source]));
  const projected = flow.nodes.flatMap(n => n.data.kind === 'publish' ? [{ id: n.id, name: n.data.name, source: inputs.get(n.id) }] : []);
  const totals = new LoopResults();
  let scanStart = 0;
  // 只保留最新预览，完整原始数据由运行记录保存。每次替换快照，避免旧视图被后续采样改写。
  function preview(id: string, source: string, name: string, value: WorkflowValue) {
    const previous = run.published?.[id];
    const scalar = value.kind === 'number' || value.kind === 'boolean';
    if (value.kind === 'transfer') return;
    const frame = value.kind === 'waveform' ? captures[value.captureId] : undefined;
    const unit = value.kind === 'boolean' ? '' : value.kind === 'waveform' ? 'V' : value.unit;
    const y = scalar ? [...(previous?.y ?? []), Number(value.value)] : value.kind === 'samples' ? value.values : frame!.response;
    const x = scalar ? [...(previous?.x ?? []), (Date.now() - run.started) / 1000] : value.kind === 'samples'
      ? value.seconds.length ? value.seconds : y.map((_,i) => i + 1)
      : y.map((_, i) => i * frame!.intervalSeconds);
    const xUnit = value.kind === 'samples' && !value.seconds.length ? '#' : 's';
    run.published = { ...run.published, [id]: { name, source, xUnit, unit, x: x.slice(-8192), y: y.slice(-8192), logic: value.kind === 'boolean' } };
  }
  const values = new Map<string, WorkflowValue>();
  const math = new Map<string, ReturnType<typeof compileMath>>();
  const publish = () => update({ ...run, ...(hardware?.outputStates && { outputStates: hardware.outputStates() }), points: [...run.points], log: [...run.log], completed: [...run.completed],
    failedChecks: [...run.failedChecks], waveforms: { ...waveforms }, captures: { ...captures },
    spectra: { ...spectra }, timings: { ...timings }, nodeDetails: { ...nodeDetails } });
  const log = (text: UiMessage, detail?: string) => {
    run.log.push({ node: run.active ?? '', at: Date.now(), text, detail });
    if (run.log.length > 300) run.log.shift();
  };
  const next = (source: string, handle?: string) =>
    outgoing.get(source)?.find((item) => handle ? item.sourceHandle === handle : item.sourceHandle !== 'fail');
  let node = flow.nodes.find(({ data }) => data.kind === 'start');
  let incoming: WorkflowEdge | undefined;
  let lastVoltage: number[] = [];
  let lastCapture: string | undefined;
  let captureCount = 0;
  let legacyTransfer: ReturnType<typeof compileMath>['complex'] | undefined;
  let scan: { owner: string; values: number[]; index: number; unit: string; produced: Set<string> } | undefined;
  function setValue(id: string, value: WorkflowValue) {
    if ((value.kind === 'number' && !Number.isFinite(value.value))
      || (value.kind === 'samples' && !value.values.every(Number.isFinite))) throw new Error('math-result');
    if (value.kind === 'samples' && run.points.length + value.values.length > 250000
      && !['measure', 'publish'].includes(byId.get(id)!.data.kind)) throw new Error('sample-limit');
    values.set(id, value);
    if (scan) totals.add(id, value);
    if (id !== scan?.owner) scan?.produced.add(id);
  }
  function setPeak(id: string, field: string | undefined, unit: string) {
    const peak = spectra[id].bins.reduce((best, bin) => bin.x > 0 && bin.value > best.value ? bin : best, { x: 0, value: 0 });
    if (!peak.x && links.some(edge => edge.source === id)) throw new Error('no-peak');
    if (peak.x) setValue(id, field === 'amplitude' ? { kind: 'number', value: peak.value, unit }
      : { kind: 'number', value: peak.x, unit: 'Hz' });
  }
  function storeCapture(id: string, frame: WorkflowCapture) {
    lastCapture = String(++captureCount);
    setValue(id, { kind: 'waveform', captureId: lastCapture });
    captures[lastCapture] = frame;
    const { node: _node, at: _at, intervalSeconds: _interval, independent: _independent, ...waveform } = frame;
    waveforms[id] = waveform;
  }
  function parameter(value: WorkflowValue | undefined, unit: string, min: number, max: number) {
    if (value?.kind !== 'number') throw new Error('data-required');
    if (value.unit && value.unit !== unit) throw new Error('unit');
    if (!Number.isFinite(value.value) || value.value < min || value.value > max) throw new Error('parameter-range');
    return value.value;
  }

  try {
    // 独立工具也可以直接调用执行器，因此不能只依赖编辑器事先检查设备绑定。
    const replay = hardware && flow.nodes.find(n => n.data.kind === 'replay');
    const issue = replay ? { node: replay.id, reason: '请切换到模拟环境回放记录。' as const }
      : workflowRunIssue(flow, devices) ?? (virtual && virtualWorkflowIssue(flow, devices));
    if (issue) {
      run.status = 'failed';
      run.active = issue.node;
      log(message(issue.reason));
      if (hardware) diagnose(issue.reason, issue.node);
      node = undefined;
    }
    if (!issue && flow.timeoutSeconds) timeout = setTimeout(() => deadline.abort('workflow-timeout'), flow.timeoutSeconds * 1000);
    if (hardware && !issue) {
      signal.throwIfAborted();
      publish();
      await hardware.prepare(signal);
      log(message('实机检查通过'));
    }
    stage = 'execute';
    while (node) {
      signal.throwIfAborted();
      run.active = node.id;
      run.incomingEdge = incoming?.id;
      const { data } = node;
      const definition = inputs.get(node.id);
      const input = definition === undefined ? undefined : values.get(definition);
      const second = values.get(inputB.get(node.id) ?? '');
      const { kind, ...parameters } = data;
      const detail: RunNodeDetails = { title: node.title, label: nodeLabels[kind], parameters: {}, input: valueSummary(input),
        failure: nodeDetails[node.id]?.failure };
      for (const [key, value] of Object.entries(parameters)) {
        if (hardware && key === 'loadOhms') continue;
        if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
          detail.parameters[key] = typeof value === 'string' && ['device', 'generator', 'source'].includes(key)
            ? deviceById.get(value)?.model ?? value : value;
        }
      }
      if (second) detail.input = [valueSummary(input), valueSummary(second)].join(' / ');
      nodeDetails[node.id] = detail;
      const paused = debug?.pauseBefore(node.id, signal);
      if (paused) {
        run.paused = true;
        publish();
        await paused;
        delete run.paused;
        signal.throwIfAborted();
      }
      const startedStep = performance.now();
      log(message(nodeLabels[data.kind]));
      publish();
      let failed = false;
      let destination = next(node.id);
      switch (data.kind) {
        case 'parameter':
          setValue(node.id, { kind: 'number', value: data.value, unit: data.unit.trim() });
          break;
        case 'action': {
          const device = deviceById.get(data.device)!;
          const result = await runAction(data, device, signal, output, setOutput, hardware, virtual);
          setValue(node.id, result);
          if (result.kind === 'number') run.points.push({ kind: 'reading', node: node.id, device: device.model,
            seconds: (Date.now() - run.started) / 1000, value: result.value, unit: result.unit });
          break;
        }
        case 'replay':
          setValue(node.id, readSeries(data, records));
          break;
        case 'combine':
          setValue(node.id, combine(data, input, second));
          break;
        case 'filter':
          if (input?.kind !== 'samples') throw new Error('data-required');
          setValue(node.id, filtered(data, input));
          break;
        case 'summary':
          setValue(node.id, totals.read(data, data.operation === 'bandwidth' ? run.points.slice(data.sourceId ? 0 : scanStart).filter(p => p.kind === 'bode') : []));
          break;
        case 'publish':
          if (!definition || !input || input.kind !== data.mode) throw new Error('data-required');
          preview(node.id, definition, data.name.trim(), input);
          setValue(node.id, input);
          break;
        case 'output': {
          const source = deviceById.get(data.device)!;
          const setting = output(source.id, data.channel);
          const requested = data.useInput && (data.configureOnly || data.enabled)
            ? parameter(input, 'V', 0, outputLimits.supply.voltage) : data.voltage;
          const voltage = virtual && data.useInput && isKeithleySupplyProfile(source) ? scanValue(requested) : requested;
          if (hardware) await hardware.apply({ ...data, voltage }, signal, node.id);
          setOutput(source.id, data.enabled || data.configureOnly
            ? { ...setting, voltage, limit: data.limit, output: data.configureOnly ? setting.output : true }
            : { ...setting, output: false });
          log(message(data.configureOnly ? '仪器参数已更新' : data.enabled ? '工作流输出已开启' : '输出关闭'),
            source.model + ' · ' + data.channel + (data.enabled || data.configureOnly ? ' · ' + voltage + ' V / ' + data.limit + ' A' : ''));
          break;
        }
        case 'switchOutput': {
          const device = deviceById.get(data.device)!;
          if (hardware) await hardware.apply(data, signal, node.id);
          setOutput(device.id, { ...output(device.id, data.channel), output: data.enabled });
          log(message(data.enabled ? '工作流输出已开启' : '输出关闭'), device.model + ' · ' + data.channel);
          break;
        }
        case 'wait': await delay(data.ms, signal); break;
        case 'measure': {
          const meter = deviceById.get(data.device)!;
          const duration = data.single ? 0 : data.seconds * 1000;
          let origin = performance.now();
          const mode = data.mode ?? '直流电压';
          const samples: number[] = [];
          const seconds: number[] = [];
          const unit = measurements[mode].unit;
          if (mode === '直流电压') lastVoltage = samples;
          // 独立电流读数保持旧行为。显式设置模拟负载时，限流区的端电压也要随 I × R 回落。
          const resistance = !hardware && mode === '直流电流' ? data.loadOhms : undefined;
          const supply = resistance !== undefined ? output(data.source, data.channel) : undefined;
          const iv = supply && resistance !== undefined ? {
            voltage: supply.output ? Math.min(supply.voltage, supply.limit * resistance) : 0,
            current: supply.output ? Math.min(supply.voltage / resistance, supply.limit) : 0,
          } : undefined;
          const previous = output(meter.id, 'CH1');
          const setting = previous.mode === mode ? previous : switchMeterMode(previous, mode);
          if (virtual) {
            virtual.validate(meter, setting);
            if (setting !== previous) virtual.changeSetting(meter, setting);
          }
          const subscribers = projected.filter(item => item.source === node!.id);
          const stream = () => {
            for (const item of subscribers) preview(item.id, node!.id, item.name, { kind: 'samples', seconds, values: samples, unit });
            publish();
          };
          // Schedule against the original clock to avoid adding processing time to every interval.
          for (let scheduled = 0; scheduled === 0 || scheduled < duration; scheduled += data.single ? 1 : data.interval) {
            await delay(Math.max(0, origin + scheduled - performance.now()), signal);
            if (hardware) {
              const pause = scheduled > 0 && debug?.pauseBefore(node.id, signal, true);
              if (pause) {
                const pausedAt = performance.now();
                run.paused = true;
                publish();
                await pause;
                origin += performance.now() - pausedAt;
                delete run.paused;
                publish();
              }
              signal.throwIfAborted();
              if (scheduled > 0 && performance.now() - origin >= duration) break;
              const value = await hardware.measure(node.id, signal);
              signal.throwIfAborted();
              const point = { node: node.id, device: meter.model, seconds: (performance.now() - origin) / 1000 };
              if (mode === '直流电流' && data.source) {
                const voltage = await hardware.voltage(data.source, data.channel);
                signal.throwIfAborted();
                run.points.push({ kind: 'iv', node: node.id, device: meter.model, voltage, current: value });
              } else run.points.push(mode === '直流电压' ? { ...point, kind: 'voltage', voltage: value }
                : { ...point, kind: 'reading', value, unit });
              samples.push(value);
              seconds.push(point.seconds);
              stream();
              // 仪器读数慢于设定间隔时跳过已错过的时刻，避免积压查询。
              if (!data.single) scheduled = Math.max(scheduled, Math.floor((performance.now() - origin) / data.interval) * data.interval);
              continue;
            }
            const reading = engine.read(Date.now());
            const sample = iv ? iv.current : meterValue(reading, meter.id, setting);
            const value = mode === '直流电压' && data.source
              ? supplyValues(reading.current, output(data.source, data.channel)).voltage + (sample - defaultSetting.voltage) / 10
              : sample;
            samples.push(value);
            const point = { node: node.id, device: meter.model, seconds: (performance.now() - origin) / 1000 };
            seconds.push(point.seconds);
            run.points.push(iv ? { kind: 'iv', node: node.id, device: meter.model, ...iv }
              : mode === '直流电压' ? { ...point, kind: 'voltage', voltage: value }
              : { ...point, kind: 'reading', value, unit });
            stream();
          }
          if (!data.single) await delay(Math.max(0, origin + duration - performance.now()), signal);
          setValue(node.id, { kind: 'samples', values: samples, seconds, unit });
          break;
        }
        case 'check': {
          const samples = input?.kind === 'number' ? [input.value] : input?.kind === 'samples' ? input.values : definition || data.explicit ? [] : lastVoltage;
          if (!samples.length) throw new Error('data-required');
          const matches = !samples.some(value => outside(data, value));
          // 比较可以只提供逻辑输入。默认仍按原规则计入结论，并保留实机越限停止。
          failed = !matches && !data.conditionOnly;
          if (!matches && data.conditionOnly) destination = next(node.id, 'fail') ?? destination;
          setValue(node.id, { kind: 'boolean', value: matches });
          const unit = input?.kind === 'number' || input?.kind === 'samples' ? input.unit : 'V';
          const observed = [statistic('min', samples), statistic('max', samples)].map((value) => Number(value.toPrecision(7))).join('–') + ' ' + unit;
          nodeDetails[node.id] = { ...detail, input: observed };
          log(message(data.conditionOnly ? matches ? '条件成立' : '条件不成立' : failed ? '范围判断未通过' : '范围判断通过'), observed + ' / ' + (data.test === 'greater' ? '> ' + data.min : data.test === 'less' ? '< ' + data.max
            : data.min + (data.test === 'tolerance' ? ' ± ' : '–') + data.max) + ' ' + unit);
          break;
        }
        case 'statistics': {
          if (input?.kind !== 'samples' || !input.values.length) throw new Error('data-required');
          const samples = input.values;
          const value = statistic(data.operation, samples);
          setValue(node.id, { kind: 'number', value, unit: input.unit });
          log(message(nodeLabels.statistics), Number(value.toPrecision(7)) + ' ' + input.unit);
          break;
        }
        case 'branch':
          if (input?.kind !== 'boolean') throw new Error('data-required');
          failed = !!data.verdict && !input.value;
          if (!input.value) destination = next(node.id, 'fail') ?? destination;
          break;
        case 'log':
          if (data.text.trim()) log(message('写入日志内容', { text: data.text.trim() }));
          break;
        case 'frequency':
        case 'iterate': {
          totals.begin();
          scanStart = run.points.length;
          scan = { owner: node.id, index: 0, values: iterationValues(data), unit: data.kind === 'frequency' ? 'Hz'
            : data.sequence === 'count' ? '' : data.unit.trim(), produced: new Set() };
          lastCapture = undefined;
          setValue(node.id, { kind: 'number', value: scan.values[0], unit: scan.unit });
          destination = next(node.id, 'each');
          break;
        }
        case 'nextPoint': {
          if (!scan) throw new Error('scan-required');
          await delay(0, signal);
          lastCapture = undefined;
          for (const id of scan.produced) values.delete(id);
          scan.produced.clear();
          scan.index++;
          // The executor owns the loop. The editable graph keeps explicit body and exit branches.
          const finished = scan.index >= scan.values.length;
          destination = next(scan.owner, finished ? 'done' : 'each');
          if (finished) { values.delete(scan.owner); scan = undefined; }
          else setValue(scan.owner, { kind: 'number', value: scan.values[scan.index], unit: scan.unit });
          break;
        }
        case 'generator': {
          const device = deviceById.get(data.device)!;
          const current = output(device.id, data.channel);
          let frequency = data.useInput && (data.enabled || data.configureOnly)
            ? parameter(input, 'Hz', 1, outputLimits.generator.frequency * 1000)
            : data.frequencyMode === 'scan' ? scan?.values[scan.index] : data.frequency;
          if ((data.enabled || data.configureOnly) && frequency === undefined) throw new Error('scan-required');
          if (hardware) {
            if (frequency !== undefined && (data.useInput || data.frequencyMode === 'scan')) frequency = Number(frequency.toPrecision(6));
            await hardware.apply({ ...data, frequency: frequency ?? data.frequency }, signal, node.id);
          }
          setOutput(device.id, (data.enabled || data.configureOnly) && frequency !== undefined
            ? { ...current, frequency: frequency / 1000, amplitude: data.amplitude, wave: data.wave,
              generator: { ...current.generator, shape: undefined, duty: 50, symmetry: 50 },
              offset: 0, phase: 0, output: data.configureOnly ? current.output : true }
            : { ...current, output: false });
          log(message(data.configureOnly ? '仪器参数已更新' : data.enabled ? '工作流输出已开启' : '输出关闭'),
            device.model + ' · ' + data.channel + (data.enabled || data.configureOnly ? ' · ' + Number(frequency?.toPrecision(6)) + ' Hz' : ''));
          break;
        }
        case 'math': {
          const formula = math.get(node.id) ?? compileMath(data);
          math.set(node.id, formula);
          if (data.mode === 'transfer') {
            setValue(node.id, { kind: 'transfer', response: formula.complex });
            if (data.legacyScope) legacyTransfer = formula.complex;
          } else if (data.mode === 'number') {
            if (formula.usesInput && input?.kind !== 'number') throw new Error('data-required');
            const source = input?.kind === 'number' ? input : undefined;
            const value = formula.evaluate({ x: source?.value ?? 0 });
            const unit = data.unit.trim() || source?.unit || '';
            setValue(node.id, { kind: 'number', value, unit });
            run.points.push({ kind: 'reading', node: node.id, device: node.title ?? 'ƒ(x)',
              seconds: (Date.now() - run.started) / 1000, value, unit });
          } else if (data.mode === 'samples' && input?.kind === 'samples') {
            let prev = 0;
            const values = input.values.map((x, i, samples) => prev = formula.evaluate({ x, i, n: samples.length, prev }));
            const unit = data.unit.trim() || input.unit;
            // Preserve acquisition times for viewing and exporting chained formulas alongside their source.
            setValue(node.id, { kind: 'samples', values, seconds: input.seconds, unit });
            for (const [i, value] of values.entries()) {
              run.points.push({ kind: 'reading', node: node.id, device: node.title ?? 'ƒ(x)',
                seconds: input.seconds[i] ?? 0, ...(!input.seconds.length && { indexed: true }), value, unit });
            }
          } else if (data.mode === 'waveform' && input?.kind === 'waveform') {
            const frame = captures[input.captureId];
            let prev = 0;
            const response = frame.response.map((x, i, samples) => prev = formula.evaluate({
              x, ref: frame.reference[i], i, n: samples.length, t: i * frame.intervalSeconds,
              dt: frame.intervalSeconds, f: frame.frequency, prev,
            }));
            storeCapture(node.id, { ...frame, node: node.id, at: Date.now(), response });
          } else throw new Error('data-required');
          break;
        }
        case 'capture': {
          const scope = deviceById.get(data.device)!;
          const source = data.generator ? output(data.generator, data.channel) : undefined;
          if (source && (!source.output || source.frequency <= 0 || source.amplitude <= 0)) throw new Error('source-required');
          if (hardware) {
            const frame = await hardware.capture(node.id, source ? source.frequency * 1000 : undefined, signal);
            storeCapture(node.id, { device: scope.model, input: data.input, output: data.output, ...frame,
              node: node.id, at: Date.now(), ...(!source && { independent: true }) });
            log(message('双通道波形'), scope.model + ' · ' + data.input + '/' + data.output);
            break;
          }
          // 面板使用 ms/div 和 kHz，工作流保存秒和 Hz。采样间隔必须与模拟波形的十格时基一致。
          const scopeState = virtual!.getScope(scope);
          const enabled = (channel: string) => scopeState.channels[Number(channel.slice(2)) - 1];
          if (!enabled(data.input) || !enabled(data.output)) throw Error('channel-disabled');
          const demo = source ? undefined : virtual!.frame(scope, Date.now(), [data.input, data.output]);
          const demoFrame = demo?.wave;
          const demoSignal = source ? captureWaveform(source, input?.kind === 'transfer' ? input.response : legacyTransfer) : {
            frequency: demo!.signal.frequency * 1000, reference: Array.from(demoFrame![Number(data.input.slice(2)) - 1].samples),
            response: Array.from(demoFrame![Number(data.output.slice(2)) - 1].samples),
          };
          const waveform = { device: scope.model, input: data.input, output: data.output, ...demoSignal };
          storeCapture(node.id, { ...waveform, node: node.id, at: Date.now(),
            intervalSeconds: source ? 1 / (waveform.frequency * samplesPerCycle) : scopeState.scale * 10 / 1000 / (waveform.reference.length - 1),
            ...(!source && { independent: true }) });
          log(message('双通道波形'), scope.model + ' · ' + data.input + '/' + data.output);
          break;
        }
        case 'response':
        case 'fft': {
          if (data.kind === 'fft' && data.mode === 'samples') {
            if (input?.kind !== 'samples') throw new Error('data-required');
            const series = sampleSpectrum(input);
            if (series.resampled) log(message('已按采样时间插值对齐。'));
            const bins = amplitudeSpectrum(series.samples, series.intervalSeconds, 'hann', true);
            spectra[node.id] = { captureId: '', channel: definition ?? '', unit: input.unit, bins: bins.map(({x,value}) => ({x,value})) };
            setPeak(node.id, data.output, input.unit);
            break;
          }
          const captureId = input?.kind === 'waveform' ? input.captureId : definition || data.explicit ? undefined : lastCapture;
          if (!captureId) throw new Error('capture-required');
          const frame = captures[captureId];
          if (data.kind === 'fft') {
            const bins = amplitudeSpectrum(Float64Array.from(frame[data.channel]), frame.intervalSeconds, 'hann', true);
            spectra[node.id] = { captureId, channel: data.channel === 'reference' ? frame.input : frame.output,
              bins: bins.map(({ x, value }) => ({ x, value })) };
            setPeak(node.id, data.output, 'V');
          } else {
            const response = measureResponse(frame, !!hardware);
            setValue(node.id, data.output === 'phase' ? { kind: 'number', value: response.phase, unit: '°' }
              : data.output === 'frequency' ? { kind: 'number', value: frame.frequency, unit: 'Hz' }
              : { kind: 'number', value: response.gain, unit: 'dB' });
            run.points.push({ kind: 'bode', node: node.id, device: frame.device, captureId,
              frequency: frame.frequency, ...response });
          }
          break;
        }
        case 'scpi': {
          if (hardware && !data.link) throw Error('command');
          let body = data.body ?? '';
          if (data.useValue) {
            if (input?.kind !== 'number' || !body.includes('{value}')) throw Error('Invalid value binding');
            body = body.replaceAll('{value}', String(input.value));
          }
          // 旧命令与通用节点共用虚拟仪器，示例只在明确标注时作为应答，不参与实机运行。
          const simulated = virtual?.exchange(data, body);
          const reply = hardware ? await hardware.communicate(data, signal, body) : simulated!.text;
          const shown = reply.length > 4096 ? reply.slice(0,4096) + '…' : reply;
          nodeDetails[node.id] = { ...detail, reply: shown };
          const text = simulated?.example ? '使用示例应答' : hardware && isWrite(data) && data.link !== 'ivi-write' && data.link !== 'write-file'
            ? '通信写入已发送，未验证回读。' : '命令应答';
          log(message(text), data.command + ' → ' + shown);
          if (!data.link) break;
          const samples = decodedValues(data, reply);
          const unit = data.unit ?? '';
          if (isSeries(data)) setValue(node.id, {kind:'samples', values:samples, seconds:samples.map((_,i)=>i*data.intervalMs!/1000), unit});
          else if (samples.length) setValue(node.id, {kind:'number',value:samples[0],unit});
          break;
        }
        case 'save': run.saved = true; break;
      }
      if (virtual && (data.kind === 'output' || data.kind === 'generator' || data.kind === 'switchOutput')
        && data.enabled && !('configureOnly' in data && data.configureOnly)) {
        managed.set(keyFor(data.device, data.channel), { id: data.device, channel: data.channel });
      }
      signal.throwIfAborted();
      const produced = values.get(node.id);
      if (produced?.kind === 'number' && ['combine', 'summary', 'statistics', 'scpi'].includes(data.kind)) {
        run.points.push({ kind: 'reading', node: node.id, device: node.title || (data.kind === 'statistics'
            ? ({ min: '最小值', max: '最大值', mean: '平均值', rms: '有效值', peak: '绝对峰值', span: '峰峰值', deviation: '最大绝对偏差' } as const)[data.operation]
            : nodeLabels[data.kind]),
          seconds: (Date.now() - run.started) / 1000, value: produced.value, unit: produced.unit });
      }
      if (produced?.kind === 'samples' && ['filter', 'replay', 'action', 'scpi'].includes(data.kind)) {
        const name = data.kind === 'action' ? deviceById.get(data.device)!.model : node.title || nodeLabels[data.kind];
        for (let i = 0; i < produced.values.length; i++) run.points.push({ kind: 'reading', node: node.id, device: name,
          seconds: produced.seconds[i] ?? 0, ...(!produced.seconds.length && { indexed: true }), value: produced.values[i], unit: produced.unit });
      }
      if (failed && !run.failedChecks.includes(node.id)) {
        run.failedChecks.push(node.id);
        if (hardware && next(node.id, 'fail')) diagnose('hardware-limit', node.id);
      }
      if (hardware && failed && !next(node.id, 'fail')) throw new Error('hardware-limit');
      const lastMs = performance.now() - startedStep;
      const previous = timings[node.id];
      const lastPoint = run.points.at(-1);
      const result = lastPoint?.node === node.id && lastPoint.kind === 'bode'
        ? `${lastPoint.gain.toFixed(3)} dB · ${lastPoint.phase.toFixed(2)}°` : undefined;
      nodeDetails[node.id] = { ...nodeDetails[node.id], output: valueSummary(values.get(node.id)) ?? result,
        ...(failed && { failure: message('范围判断未通过') }) };
      timings[node.id] = { count: (previous?.count ?? 0) + 1, lastMs, totalMs: (previous?.totalMs ?? 0) + lastMs };
      if (!run.completed.includes(node.id)) run.completed.push(node.id);
      if (failed && flow.stopOnFailure) {
        log(message('判定未通过，按流程设置提前结束。'));
        break;
      }
      incoming = failed ? next(node.id, 'fail') ?? destination : destination;
      node = incoming ? byId.get(incoming.target) : undefined;
    }
    if (!issue) run.status = run.failedChecks.length ? 'failed' : 'completed';
  } catch (error) {
    run.status = signal.aborted && signal.reason !== 'workflow-timeout' ? 'stopped' : 'failed';
    if (hardware) {
      if (stage === 'prepare') run.active = hardware.preparingNode?.() ?? run.active;
      if (signal.aborted && signal.reason !== 'workflow-timeout')
        diagnose(signal.reason === 'pause-timeout' ? 'pause-timeout' : 'stopped', run.active,
          message('已停止，请核对收尾结果和实际输出。'));
      else diagnose(signal.aborted ? 'workflow-timeout' : String(error instanceof Error ? error.message : error), run.active);
    }
    if (signal.aborted && signal.reason === 'workflow-timeout') {
      const failure = message('已达到工作流运行时限。');
      if (run.active && nodeDetails[run.active]) nodeDetails[run.active] = { ...nodeDetails[run.active], failure };
      log(failure);
    } else if (signal.aborted && signal.reason !== 'pause-timeout') log(message('工作流已停止'));
    if (signal.aborted && signal.reason === 'pause-timeout') log(message('已超出暂停时间，工作流已停止。'));
    if (!signal.aborted) {
      const key = error instanceof Error ? error.message : '';
      const failure = message(error instanceof VirtualIssue ? '虚拟仪器不支持此操作或参数。'
        : key === 'no-example' ? '没有可用的模拟应答。请补充示例或改用已支持的通信操作。'
        : key === 'file-exists' ? '虚拟文件已存在，本次未写入。'
        : key === 'channel-disabled' ? '虚拟仪器未启用所选通道。'
        : key === 'meter-mode' ? '请先在万用表上选择直流电压档。'
        : key === 'workflow-action-timeout' ? '等待测量条件超时。'
        : key === 'record' ? '请重新选择有效记录和连续的数值列。'
        : key === 'sample-limit' ? '工作流数据量过大，请缩短采样或循环次数。'
        : key === 'sample-time' ? 'FFT 需要至少 8 个带连续采样时间的读数。'
        : key === 'zero' ? '除数不能为零。' : key === 'no-peak' ? '未找到非零频谱峰值。'
        : key === 'bandwidth' ? '请检查频率是否递增，并覆盖低通截止点。'
        : key === 'hardware-limit' ? '范围超出限制，已停止实机运行。' : key === 'data-required' ? '节点未收到所需的数据。'
        : key === 'unit' ? '输入数据的单位与参数不匹配。'
          : key === 'parameter-range' ? '引用的数值超出仪器参数范围。'
            : key === 'reference-required' ? '幅相计算需要带参考信号的波形。'
            : key === 'amplitude-required' ? '幅相计算需要非零的参考和响应幅值。'
        : key === 'source-required' ? '示波器采集需要已开启的信号源通道。'
          : key === 'math-result' ? '数学计算结果超出有效范围。'
          : key === 'expression' ? '请检查数学表达式。'
          : key === 'parameters' ? '请检查数学参数。'
          : key === 'capture-required' ? '幅相计算需要前面的示波器采集。'
            : key === 'scan-required' ? '该节点需要在扫描循环中运行。'
            : key === 'command' ? '仪器指令未获支持。' : hardware ? '实机运行失败'
              : node?.data.kind === 'scpi' ? '模拟参数或应答无效，请检查节点详情。' : '节点执行失败。');
      if (run.active && nodeDetails[run.active]) nodeDetails[run.active] = { ...nodeDetails[run.active], failure };
      log(failure, hardware || error instanceof VirtualIssue || node?.data.kind === 'scpi'
        ? String(error instanceof Error ? error.message : error).slice(0, 500) : undefined);
    }
  } finally {
    clearTimeout(timeout);
    if (hardware) {
      stage = 'cleanup';
      try {
        await hardware.close();
        log(message(flow.nodes.some(n => n.data.kind === 'scpi' && unmanagedWrite(n.data))
          ? '受管操作已完成收尾，请另行核对通用写入的实际状态。' : '实机运行结束，已完成收尾检查。'));
      } catch (error) {
        run.status = 'failed';
        run.cleanupFailed = true;
        if (hardware.cleanupIssues?.length) {
          for (const issue of hardware.cleanupIssues) diagnose(issue.detail, issue.node);
        } else diagnose(String(error));
        log(message('实机收尾失败，请立即在仪器上核对输出和采集状态。'), String(error).slice(0, 500));
      }
      if (hardware.outputStates) run.outputStates = hardware.outputStates();
    } else for (const { id, channel } of managed.values()) {
      // 只关断本次经标准节点开启过的通道，不改变其他通道或单纯读取过的先前状态。
      try {
        const setting = output(id, channel);
        if (setting.output) {
          setOutput(id, { ...setting, output: false });
          log(message('输出关闭'), deviceById.get(id)?.model + ' · ' + setting.channel);
        }
      } catch (error) {
        run.status = 'failed';
        log(message('虚拟仪器不支持此操作或参数。'), String(error));
      }
    }
    run.active = undefined;
    delete run.incomingEdge;
    delete run.paused;
    run.finished = Date.now();
    publish();
  }
  return { ...run, waveforms, captures, spectra, timings, nodeDetails };
}
