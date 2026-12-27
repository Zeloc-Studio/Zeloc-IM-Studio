import { channelNames, deviceChannels } from './deviceChannels';
import { describeInstrument, type CapabilityReport } from './instrumentCapabilities';
import type { Device, Kind } from './model';
import { actionFeature } from './workflowActions';
import type { WorkflowNode } from './workflow';

type Requirement = { key: string; need: 'read' | 'write' };
type Problem = 'missingDevice' | 'invalidChannel' | 'invalidProfile' | 'ivi' | 'manual';
type Check = {
  nodeId: string;
  deviceId: string;
  role: 'instrument' | 'simulationSource';
  channels: string[];
  problem?: Problem;
  fields: (Requirement & { status: 'declared' | 'readOnly' | 'unsupported' | 'unmapped' | 'unknown' })[];
};

const write = (...keys: string[]): Requirement[] => keys.map(key => ({ key, need: 'write' }));
const read = (...keys: string[]): Requirement[] => keys.map(key => ({ key, need: 'read' }));

// 这里只比对档案。不能在检查时触发仪器查询，也不能用检查结果授权实机执行或拦截模拟运行。
export function workflowCapabilities(nodes: readonly WorkflowNode[], devices: readonly Device[]): Check[] {
  const byId = new Map(devices.map(d => [d.id, d]));
  const reports = new Map<string, CapabilityReport>();
  const result: Check[] = [];
  for (const { id: nodeId, data } of nodes) {
    const check = (deviceId: string, kinds: Kind[], channels: string[], requirements: Requirement[],
      role: Check['role'] = 'instrument') => {
      const row: Check = { nodeId, deviceId, role, channels, fields: [] };
      result.push(row);
      const device = byId.get(deviceId);
      if (!device || (kinds.length && !kinds.includes(device.kind))) { row.problem = 'missingDevice'; return; }
      const report = reports.get(deviceId) ?? describeInstrument(device);
      reports.set(deviceId, report);
      const available = report.channels ? channelNames.slice(0, report.channels) : deviceChannels(device);
      if (new Set(channels).size !== channels.length || channels.some(ch => !available.some(name => name === ch))) {
        row.problem = 'invalidChannel'; return;
      }
      if (role === 'simulationSource') return;
      if (report.driver === 'invalid') { row.problem = 'invalidProfile'; return; }
      if (data.kind === 'scpi' && data.link && data.link.startsWith('ivi') === (report.driver === 'ivi')) return;
      if (report.driver === 'ivi') { row.problem = 'ivi'; return; }
      if (data.kind === 'scpi') { row.problem = 'manual'; return; }
      for (const { key, need } of requirements) {
        const access = report.features.find(f => f.key === key)?.access;
        const status = access === 'readWrite' ? 'declared'
          : access === 'read' ? need === 'read' ? 'declared' : 'readOnly'
          : access === 'unsupported' || access === 'unmapped' ? access : 'unknown';
        row.fields.push({ key, need, status });
      }
    };
    switch (data.kind) {
      case 'action': {
        const f = actionFeature(data, byId.get(data.device));
        if (!f) break;
        const report = byId.get(data.device);
        const nativeNplc = f.key === 'dcVoltageNplc' && report &&
          describeInstrument(report).features.some(item => item.key === 'nplc' && ['read','readWrite'].includes(item.access));
        const key = f.field ?? (nativeNplc ? 'nplc' : f.kind === 'scope' && f.key !== 'timebase' ? 'waveform' : f.key);
        const requirements = data.operation === 'set' ? write(key) : read(key);
        if (!f.field && f.kind === 'dmm') requirements.unshift(...read('mode'));
        check(data.device, [f.kind], f.kind === 'dmm' || f.key === 'timebase' ? [] : [data.channel], requirements);
        break;
      }
      case 'output':
      case 'generator': {
        const supply = data.kind === 'output';
        const fields = data.configureOnly || data.enabled
          ? supply ? write('setVoltage', 'currentLimit') : write('waveform', 'frequency', 'amplitude')
          : [];
        if (!data.configureOnly) fields.push(...write('output'));
        check(data.device, [supply ? 'supply' : 'generator'], [data.channel], fields);
        break;
      }
      case 'switchOutput':
        check(data.device, ['supply', 'generator'], [data.channel], write('output'));
        break;
      case 'measure':
        // 当前档位是否需要切换只能在执行前确认。channel 属于模拟电源。
        check(data.device, ['dmm'], [], read('mode', 'reading'));
        if (data.source && (!data.mode || data.mode === '直流电压' ||
            (data.mode === '直流电流' && data.loadOhms !== undefined))) {
          check(data.source, ['supply'], [data.channel], [], 'simulationSource');
        }
        break;
      case 'capture':
        check(data.device, ['scope'], [data.input, data.output], read('waveform'));
        if (data.generator) check(data.generator, ['generator'], [data.channel], [], 'simulationSource');
        break;
      case 'scpi':
        if (data.link && !data.device) break;
        check(data.device, [], [], []);
        break;
    }
  }
  return result;
}
