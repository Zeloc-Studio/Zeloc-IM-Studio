import { deviceChannels, scopeForDevice } from './deviceChannels';
import { channelSetting, defaultSetting, type DeviceSetting, type Measurement, type ScopeSettings } from './instrumentSettings';
import { parseIviValue, type IviField } from './iviControl';
import { iviClassesForKind, scopeVerticalDivisions, type Device } from './model';
import { switchMeterMode, virtualExchange, virtualMeterModes, virtualSettingProblem } from './virtualInstrument';
import { scopeProblem } from './virtualSignal';
import { virtualScopeFrame } from './virtualWave';
import { physicalCommandKind } from './terminalScriptModel';
import { isWrite, type Communication } from './workflowCommunication';
import { isDataEdge, iterationValues, type Workflow } from './workflow';
import { isKeithleySupplyProfile } from './instrumentProfiles';
import { scanValue } from './workflowOutputs';
import type { MessageKey } from './i18n';

// 只包含虚拟设置回调，不暴露实机收发、Tauri 宿主或连接对象。
export type WorkflowVirtualState = {
  getSetting(device: Device, channel?: string): DeviceSetting;
  getScope(device: Device): ScopeSettings;
  changeSetting(device: Device, value: DeviceSetting): void;
  changeScope(device: Device, value: ScopeSettings): void;
};

// 独立运行与 AI 实机预跑每次分配新状态。已有面板的模拟运行始终从面板回调读取。
export function isolatedWorkflowState(): WorkflowVirtualState {
  const settings = new Map<string, DeviceSetting>();
  const scopes = new Map<string, ScopeSettings>();
  const key = (id: string, ch: string) => JSON.stringify([id, ch]);
  return {
    getSetting: (d, ch = 'CH1') => settings.get(key(d.id, ch)) ?? { ...channelSetting({}, d.id, ch), output: false },
    getScope: d => scopes.get(d.id) ?? scopeForDevice(d),
    changeSetting: (d, value) => settings.set(key(d.id, value.channel), value),
    changeScope: (d, scope) => scopes.set(d.id, scope),
  };
}

export class VirtualIssue extends Error {}

// 编号与 engine/ivi_attributes.json 保持一致。没有对应状态的属性不猜值。
const dmmModes = new Map<number, Measurement>([
  [1, '直流电压'], [2, '交流电压'], [3, '直流电流'], [4, '交流电流'], [5, '电阻'],
  [101, '四线电阻'], [104, '频率'], [105, '周期'], [108, '温度'],
]);
const waves = new Map<number, DeviceSetting['wave']>([[1, '正弦波'], [2, '方波'], [3, '三角波']]);
export const virtualIviKeys = {
  IviDCPwr: ['VOLTAGE_LEVEL', 'CURRENT_LIMIT', 'OUTPUT_ENABLED'],
  IviFgen: ['FUNC_FREQUENCY', 'FUNC_AMPLITUDE', 'FUNC_DC_OFFSET', 'FUNC_START_PHASE', 'FUNC_WAVEFORM', 'OUTPUT_ENABLED'],
  IviScope: ['HORZ_TIME_PER_RECORD', 'CHANNEL_ENABLED', 'VERTICAL_RANGE'],
  IviDmm: ['FUNCTION', 'RANGE', 'AUTO_ZERO'],
};
export const virtualIviClass = (d: Device) => d.iviClass ?? (d.kind === 'generic' ? undefined : iviClassesForKind[d.kind][0]);

// 只提前判断不随前序命令改变的约束。动态输入、负载和档位等仍在写入前按当前状态检查。
export function virtualWorkflowIssue(flow: Workflow, devices: Device[]): { node: string; reason: MessageKey } | undefined {
  const byId = new Map(devices.map(d => [d.id, d]));
  for (const { id: node, data } of flow.nodes) {
    if (!('device' in data)) continue;
    const d = byId.get(data.device);
    if (!d) continue;
    if (data.kind === 'output' && !data.useInput && (data.enabled || data.configureOnly)) {
      // 两项数值均由节点指定，校验不依赖现有输出是否开启。
      if (virtualSettingProblem(d, { ...defaultSetting, channel: data.channel, voltage: data.voltage, limit: data.limit }))
        return { node, reason: '请核对虚拟电源所选通道的电压和电流限制。' };
    }
    if (data.kind === 'output' && data.useInput && (data.enabled || data.configureOnly)) {
      const edge = flow.edges.find(e => isDataEdge(e) && e.target === node);
      const scan = flow.nodes.find(n => n.id === edge?.source)?.data;
      if (scan?.kind === 'iterate' && scan.sequence !== 'count' && scan.unit.trim() === 'V') {
        for (const point of iterationValues(scan)) {
          const voltage = isKeithleySupplyProfile(d) ? scanValue(point) : point;
          if (virtualSettingProblem(d,{...defaultSetting,channel:data.channel,voltage,limit:data.limit}))
            return {node,reason:'请核对通道范围和扫描步长，确保每个点都符合仪器分辨率。'};
        }
      }
    }
    if (data.kind === 'measure' && !virtualMeterModes(d).some(m => m.mode === (data.mode ?? '直流电压')))
      return { node, reason: '虚拟仪器不支持此操作或参数。' };
    if (data.kind === 'action' && data.operation === 'set') {
      if (data.feature === 'dcVoltageNplc' && !virtualMeterModes(d).find(m => m.mode === '直流电压')?.nplc.includes(data.value))
        return { node, reason: '请核对该型号支持的直流电压积分时间。' };
      if (data.feature === 'timebase' && scopeProblem(d, { ...scopeForDevice(d), scale: data.value * 1000 }))
        return { node, reason: '请核对该型号支持的示波器时基。' };
    }
  }
}

function ivi(state: WorkflowVirtualState, device: Device, c: Communication, body: string) {
  const cls = virtualIviClass(device);
  const key = c.command.trim();
  const unsupported = (): never => { throw new VirtualIssue('IVI: ' + cls + ' / ' + key); };
  if (!cls || !iviClassesForKind[device.kind].includes(cls) || !Object.hasOwn(virtualIviKeys, cls)
    || !virtualIviKeys[cls as keyof typeof virtualIviKeys].includes(key)) return unsupported();
  const write = c.link === 'ivi-write';
  const selector = c.channelName?.trim().toUpperCase() || '';
  const channel = /^\d+$/.test(selector) ? 'CH' + selector : selector || 'CH1';
  if (!deviceChannels(device).some(name => name === channel)) return unsupported();
  const i = Number(channel.slice(2)) - 1;
  const read = () => state.getSetting(device, channel);
  const set = (patch: Partial<DeviceSetting>) => state.changeSetting(device, { ...read(), ...patch });
  const type = ['CHANNEL_ENABLED', 'OUTPUT_ENABLED'].includes(key) ? 'Boolean'
    : ['FUNCTION', 'FUNC_WAVEFORM', 'AUTO_ZERO'].includes(key) ? 'Int32' : 'Real64';
  const spec: IviField = { type, key, scope: '', write: true };
  const value = write ? parseIviValue(spec, body.trim()) : undefined;
  if (write && value === undefined) return unsupported();
  const num = Number(value);
  switch (key) {
    case 'OUTPUT_ENABLED':
      if (write) set({ output: Boolean(value) });
      return String(read().output);
    case 'VOLTAGE_LEVEL': case 'CURRENT_LIMIT': case 'FUNC_FREQUENCY': case 'FUNC_AMPLITUDE':
    case 'FUNC_DC_OFFSET': case 'FUNC_START_PHASE': {
      const field = ({ VOLTAGE_LEVEL: 'voltage', CURRENT_LIMIT: 'limit', FUNC_FREQUENCY: 'frequency',
        FUNC_AMPLITUDE: 'amplitude', FUNC_DC_OFFSET: 'offset', FUNC_START_PHASE: 'phase' } as const)[key];
      const ratio = field === 'frequency' ? 1000 : 1;
      const shape = read().generator?.shape;
      if ((shape === 'DC' || shape === 'NOISE') && (field === 'frequency' || field === 'phase' || field === 'amplitude' && shape === 'DC')) return unsupported();
      if (write) set({ [field]: num / ratio });
      return String((read()[field] ?? 0) * ratio);
    }
    case 'FUNC_WAVEFORM':
      if (write) set({ wave: waves.get(num) ?? unsupported(), generator: { ...read().generator, shape: undefined } });
      if (read().generator?.shape) return unsupported();
      return String([...waves].find(([, item]) => item === read().wave)?.[0] ?? unsupported());
    case 'FUNCTION':
      if (write) set(switchMeterMode(read(), dmmModes.get(num) ?? unsupported()));
      return String([...dmmModes].find(([, item]) => item === read().mode)?.[0] ?? unsupported());
    case 'RANGE':
      if (write) set({ range: num === -1 ? 'auto' : num > 0 ? num : unsupported() });
      return String(read().range === 'auto' ? -1 : read().range);
    case 'AUTO_ZERO':
      if (!virtualMeterModes(device).find(x => x.mode === read().mode)?.autoZero) return unsupported();
      if (write) set({ autoZero: num === 0 ? false : num === 1 ? true : unsupported() });
      return String(read().autoZero === false ? 0 : 1);
    case 'HORZ_TIME_PER_RECORD': case 'CHANNEL_ENABLED': case 'VERTICAL_RANGE': {
      const scope = state.getScope(device);
      if (write) {
        if (key === 'HORZ_TIME_PER_RECORD') state.changeScope(device, { ...scope, scale: num * 100 });
        if (key === 'VERTICAL_RANGE') state.changeScope(device, { ...scope,
          verticalScale: scope.verticalScale.map((v, j) => i === j ? num / scopeVerticalDivisions : v) });
        if (key === 'CHANNEL_ENABLED') state.changeScope(device, { ...scope,
          channels: scope.channels.map((v, j) => i === j ? Boolean(value) : v) });
      }
      const current = state.getScope(device);
      return String(key === 'HORZ_TIME_PER_RECORD' ? current.scale / 100 : key === 'CHANNEL_ENABLED'
        ? current.channels[i] : current.verticalScale[i] * scopeVerticalDivisions);
    }
    default: return unsupported();
  }
}

export function workflowVirtual(devices: Device[], shared = isolatedWorkflowState(), files = new Map<string, string>()) {
  const generators = devices.filter(d => d.kind === 'generator');
  const validate = (d: Device, value: DeviceSetting) => {
    const issue = virtualSettingProblem(d, value);
    if (issue) throw new VirtualIssue(d.model + ' · ' + value.channel + ' · ' + issue);
  };
  const state: WorkflowVirtualState = {
    getSetting: (device, channel) => shared.getSetting(device, channel),
    getScope: device => shared.getScope(device),
    changeSetting(device, value) {
      validate(device, value);
      shared.changeSetting(device, value);
    },
    changeScope(device, value) {
      const issue = scopeProblem(device, value);
      if (issue) throw new VirtualIssue(device.model + ' · ' + issue);
      shared.changeScope(device, value);
    },
  };
  function frame(device: Device, time: number, channels: string[]) {
    const scope = state.getScope(device);
    if (channels.some(ch => !scope.channels[Number(ch.slice(2)) - 1])) throw Error('channel-disabled');
    // 与独立示波器面板一致。没有唯一接线时只显示示波器内部演示信号。
    const bound = scope.source;
    const source = bound ? generators.find(d => d.id === bound.id) : generators.length === 1 ? generators[0] : undefined;
    if (bound && (!source || !deviceChannels(source).some(ch => ch === bound.channel))) throw Error('source-required');
    const signal = source ? state.getSetting(source, bound?.channel ?? 'CH1') : defaultSetting;
    const wave = virtualScopeFrame(time, scope, signal);
    return { wave, signal, scope };
  }
  function exchange(c: Communication, body: string): { text: string; example?: boolean } {
    const command = c.command.trim();
    const device = devices.find(d => d.id === c.device);
    const example = () => {
      if (!c.mock?.trim()) throw Error('no-example');
      return { text: c.mock, example: true };
    };
    switch (c.link) {
      case 'parse': return { text: c.command };
      case 'get': case 'post': case 'block': return example();
      case 'write-file':
        if (files.has(command)) throw Error('file-exists');
        files.set(command, body);
        return { text: command + ' · ' + new TextEncoder().encode(body).byteLength + ' B' };
      case 'read': return files.has(command) ? { text: files.get(command)! } : example();
    }
    if (!device) throw new VirtualIssue('Missing instrument');
    if (c.link === 'ivi-write' || c.link === 'ivi-read') {
      return { text: ivi(state, device, c, body) };
    }
    const write = isWrite(c) || physicalCommandKind(command) === 'write';
    const result = virtualExchange(device, command, ch => state.getSetting(device, ch), state.getScope(device));
    if (!result.reply.supported || result.reply.error) {
      if (!write && c.mock?.trim() && ['Unsupported virtual command', 'UNSUPPORTED'].includes(result.reply.response)) return example();
      throw new VirtualIssue(result.reply.response || command);
    }
    const changes = [...(result.settings ?? []), ...(result.setting ? [result.setting] : [])];
    if (write && !changes.length && !result.scope) throw new VirtualIssue(command);
    for (const setting of changes) validate(device, setting);
    if (result.scope) state.changeScope(device, result.scope);
    for (const setting of changes) state.changeSetting(device, setting);
    if (!write && !result.reply.response.trim()) throw Error('no-example');
    return { text: result.reply.response };
  }
  return { ...state, frame, exchange, validate };
}
export type VirtualWorkflow = ReturnType<typeof workflowVirtual>;
