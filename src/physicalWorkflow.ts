import {communicate,external,unmanagedWrite,validLink,linkNames,type Communication} from './workflowCommunication';
import { builtinAdapter } from './adapterRegistry';
import { matchAdapter } from './adapterCore';
import { sameDriverDefinition, driverHistory, driverQuery, readInstalledDriver } from './driverPackages';
import { checkAction, createActionService } from './workflowActionDriver';
import { actionFeature, actionLabels, type WorkflowAction } from './workflowActions';
import type { Device } from './model';
import type { InstrumentConnectionView } from './useInstrumentSessions';
import type { NodeData, Workflow } from './workflow';
import { isDataEdge, iterationValues, workflowRunIssue } from './workflow';
import type { MessageKey, useLanguage } from './i18n';
import { checkInput, createWorkflowInput } from './workflowInputs';
import { checkOutput, createWorkflowOutput, type OutputNode } from './workflowOutputs';

type Translate = ReturnType<typeof useLanguage>['t'];
type Connections = { connectionFor(device: Device): InstrumentConnectionView | undefined };
export type WorkflowSessions = Connections & {
  reserveWorkflow(devices: Device[]): Connections & { release(): void };
};
type Plan = {
  ticket: string; targets: Device[]; instruments: string[]; limits: string[]; changes: string[];
  meter: boolean; scope: boolean; generator: boolean; directWrites: boolean;
};
export type Review = { plan: Plan; error?: never } | { error: string; node?: string; plan?: never };
const key = (device: string, channel: string) => JSON.stringify([device, channel]);
const configured = (data: NodeData) => (data.kind === 'generator' || data.kind === 'output') && (data.enabled || data.configureOnly);
const diagnostic = (error: unknown) => String(error instanceof Error ? error.message : error).slice(0, 500);

// 带增量驱动的档案在运行前重新核对安装记录。标准操作只能绑定到原内置映射，不能信任包自称的品牌或权限。
function endpoint(target: Device, view: InstrumentConnectionView, data: NodeData, running: boolean) {
  const custom = data.kind === 'action' && data.operation === 'read' && data.feature.startsWith('driver.');
  if (custom || !target.adapter) return { device: target, c: view };
  const base = builtinAdapter(target);
  const session = view.mapping;
  if (!session?.custom || session.match !== 'exact' || !base || !readInstalledDriver(target)
    || driverHistory(target)?.original || matchAdapter(base, target, view.identity ?? '') !== 'exact'
    || !sameDriverDefinition(session.adapter, target.adapter) || (running && !session.base))
    throw new Error('SESSION_LOST');
  // 静态核对仅用元数据。预约后必须使用由会话提供、固定到内置命令的独立服务。
  const mapping = running ? session.base : { ...session, adapter: base, custom: false };
  return { device: { ...target, adapter: undefined }, c: { ...view, mapping } };
}

// 只用当前会话快照做预览。预览不打开连接，也不执行任何查询或设置。
export function reviewWorkflow(flow: Workflow, devices: Device[], sessions: Connections, t: Translate): Review {
  if (new Set(flow.nodes.map(n => n.id)).size !== flow.nodes.length ||
      new Set(devices.map(d => d.id)).size !== devices.length) return { error: t('实机预检未通过') };
  const issue = workflowRunIssue(flow, devices);
  if (issue) return { error: t(issue.reason), node: issue.node };
  // 历史记录只用于离线分析，不允许它的数值或判断路径影响实机控制。
  const replay = flow.nodes.find(n => n.data.kind === 'replay');
  if (replay) return { error: t('请切换到模拟环境回放记录。'), node: replay.id };
  const targets = new Map<string, Device>();
  const instruments: string[] = [], limits: string[] = [], changes: string[] = [];
  const stamps: unknown[] = [];
  const sources = new Set(flow.nodes.flatMap(({ data }) =>
    (data.kind === 'generator' || data.kind === 'output') && configured(data) ? [key(data.device, data.channel)] : []));
  const managed = new Set(flow.nodes.flatMap(({data}) =>
    data.kind === 'generator' || data.kind === 'output' || data.kind === 'switchOutput' ? [data.device] : []));
  let node: string | undefined;
  const fail = (reason: MessageKey) => ({ error: t(reason), node });
  try {
    for (const { id, data } of flow.nodes) {
      node = id;
      if (data.kind === 'scpi' && data.link && external(data.link)) {
        changes.push([t(linkNames[data.link]), data.command, data.body, data.decode, data.timeoutMs+' ms'].filter(Boolean).join(' · '));
        continue;
      }
      if (data.kind === 'scpi' && !data.link) return fail('实机模式不执行原始命令，请改用仪器节点。');
      if (!('device' in data)) continue;
      const target = devices.find(item => item.id === data.device);
      const view = target && sessions.connectionFor(target);
      if (!target || !view) return fail('请连接节点绑定的仪器并核对身份。');
      const { device, c } = endpoint(target, view, data, false);
      if (!device || !c || c.simulation || c.status !== 'connected' || c.connectionId === undefined ||
          c.mappingMismatch || c.meterIdentityMismatch || c.generatorProfile?.mismatch ||
          (!c.identity?.trim() && !c.iviDriver && !(data.kind === 'scpi' && (data.link === 'serial' || data.link === 'tcp') && device.identityQuery === null))) {
        return { error: [device?.model, t('请连接节点绑定的仪器并核对身份。')].filter(Boolean).join(' · '), node };
      }
      if (c.mapping?.match === 'series' || ((device.adapter || c.mapping?.custom) &&
        !(data.kind === 'action' && data.operation === 'read' && data.feature.startsWith('driver.'))))
        return fail('请连接节点绑定的仪器并核对身份。');
      if (!targets.has(device.id)) {
        targets.set(device.id, target);
        instruments.push([device.model, c.resource, c.identity].filter(Boolean).join(' · '));
        stamps.push([device.id, c.connectionId, c.identity, c.resource, target.adapter]);
      }
      if (data.kind === 'scpi') {
        if (!data.link || !!c.iviDriver !== data.link.startsWith('ivi')) return fail('通信类型与仪器驱动不匹配。');
        if (data.link.startsWith('ivi') && (!device.iviLogicalName || !c.controlIvi)) return fail('通信类型与仪器驱动不匹配。');
        // 任意文本操作可能改变活动通道或输出，不能继续依赖受管服务先前核验的状态。
        if (managed.has(data.device) && unmanagedWrite(data)) return fail('通用写入可能改变通道或输出状态，导致关断核验失效。请对同一台仪器只使用一种输出控制方式。');
        changes.push([device.model, device.address, t(linkNames[data.link]), data.channelName, data.command,
          data.body, data.decode, data.timeoutMs+' ms'].filter(Boolean).join(' · '));
        continue;
      }
      if (data.kind === 'action') {
        checkAction(data, device, c);
        const f = actionFeature(data, device)!;
        const detail = data.operation === 'set' ? data.value + ' ' + f.unit + ' · ' + t('执行后保留该设置')
          : data.operation === 'until' ? data.min + ' – ' + data.max + ' ' + f.unit + ' / ' + data.timeout + ' ms' : '';
        changes.push([device.model, device.address, data.channel, t(actionLabels[data.operation]), t(f.label), f.field,
          f.field ? driverQuery(device.adapter!, f.field, Number(data.channel.slice(2))) : '', detail].filter(Boolean).join(' · '));
        continue;
      }
      if (data.kind === 'measure' || data.kind === 'capture') {
        const linked = data.kind === 'capture' ? data.generator : data.mode === '直流电流' ? data.source : '';
        if (linked && !sources.has(key(linked, data.channel))) return fail('请绑定本工作流配置的电源或信号源通道。');
        checkInput(device, c, data);
        changes.push([device.model, device.address, data.channel, data.kind === 'measure' ? t(data.mode ?? '直流电压') : t('采集波形')].join(' · '));
        continue;
      }
      if (data.kind === 'switchOutput' && data.enabled && !sources.has(key(device.id, data.channel)))
        return fail('请先配置同一通道，再开启输出。');
      if (data.kind === 'switchOutput' || !configured(data)) {
        checkOutput(device, c, data);
        if (data.kind === 'switchOutput')
          changes.push([device.model, device.address, data.channel, t(data.enabled ? '开启输出' : '关闭输出')].join(' · '));
        continue;
      }
      const isVoltage = data.kind === 'output';
      const unit = isVoltage ? 'V' : 'Hz';
      let points = [isVoltage ? data.voltage : data.frequency];
      if (data.useInput || (!isVoltage && data.frequencyMode === 'scan')) {
        const edge = flow.edges.find(e => isDataEdge(e) && e.target === id);
        const loops = flow.nodes.filter(n => n.data.kind === 'frequency' || n.data.kind === 'iterate');
        const loop = data.useInput ? loops.find(n => n.id === edge?.source)?.data : loops.length === 1 ? loops[0].data : undefined;
        if (!loop || (loop.kind !== 'iterate' && loop.kind !== 'frequency') ||
            (loop.kind === 'frequency' ? 'Hz' : loop.sequence === 'count' ? '' : loop.unit.trim()) !== unit)
          return fail('实机输出只接受固定值或直接连接的扫描序列。');
        points = iterationValues(loop);
      }
      for (const value of points) checkOutput(device, c, isVoltage ? { ...data, voltage: value } : { ...data, frequency: value });
      const range = points.length === 1 ? String(points[0]) : Math.min(...points) + ' – ' + Math.max(...points) + ' × ' + points.length;
      limits.push([device.model, device.address, data.channel, range + ' ' + unit,
        isVoltage ? data.limit + ' A' : t(data.wave) + ' · ' + data.amplitude + ' Vpp'].join(' · '));
    }
  } catch (error) { return { error: diagnostic(error) || t('实机预检未通过'), node }; }
  if (!targets.size && !flow.nodes.some(n => n.data.kind === 'scpi' && external(n.data.link))) return fail('工作流中没有实机操作。');
  const list = [...targets.values()];
  return { plan: { ticket: JSON.stringify([flow, stamps]), targets: list, instruments, limits, changes,
    directWrites: flow.nodes.some(n => n.data.kind === 'scpi' && unmanagedWrite(n.data)),
    meter: list.some(d => d.kind === 'dmm'), scope: flow.nodes.some(n => n.data.kind === 'capture'),
    generator: flow.nodes.some(n => n.data.kind === 'generator') } };
}

// 手动执行和已授权桌面任务共用此入口。绑定一次性连接编号，禁止断线后对新的会话继续旧序列。
export function openWorkflow(flow: Workflow, devices: Device[], sessions: WorkflowSessions, ticket: string, t: Translate) {
  const checked = reviewWorkflow(flow, devices, sessions, t);
  if (!checked.plan || checked.plan.ticket !== ticket) throw new Error(checked.error || t('实机参数或连接已变化，请重新确认。'));
  const { targets, instruments } = checked.plan;
  const lock = sessions.reserveWorkflow(targets);
  const outputs = new Map<string, ReturnType<typeof createWorkflowOutput>>();
  const inputs = new Map<string, ReturnType<typeof createWorkflowInput>>();
  const actions = new Map<string, ReturnType<typeof createActionService>>();
  const configuredChannels = new Set<string>();
  const serviceNodes = new Map<object, string>();
  const generations = new Map<string, [number | undefined, string | undefined, string | undefined]>();
  let preparing: string | undefined;
  const cleanupIssues: { node?: string; detail: string }[] = [];
  let released = false;
  function connection(device: Device) {
    const c = lock.connectionFor(device);
    const anchor = generations.get(device.id);
    if (!c || c.status !== 'connected' || c.simulation || c.connectionId === undefined ||
        c.mappingMismatch || c.meterIdentityMismatch || c.generatorProfile?.mismatch ||
        (anchor && (anchor[0] !== c.connectionId || anchor[1] !== c.identity || anchor[2] !== c.resource)))
      throw new Error('SESSION_LOST');
    return c;
  }
  function checkGroup() {
    if (released) throw new Error('SESSION_LOST');
    for (const device of targets) connection(device);
  }
  return {
    instruments,
    preparingNode: () => preparing,
    async communicate(data: Communication, signal: AbortSignal, body: string) {
      signal.throwIfAborted();
      checkGroup();
      const target = targets.find(item => item.id === data.device);
      if (!data.link || !validLink(data, target) || !flow.nodes.some(n => n.data === data))
        throw new Error('SESSION_LOST');
      const result = await communicate(data, target ? connection(target) : undefined, signal, body);
      checkGroup();
      signal.throwIfAborted();
      return result;
    },
    cleanupIssues,
    outputStates: () => [...outputs.values()].map(output => output.snapshot()),
    async prepare(signal: AbortSignal) {
      signal.throwIfAborted();
      const recheck = reviewWorkflow(flow, devices, lock, t);
      preparing = recheck.plan ? undefined : recheck.node;
      if (recheck.plan?.ticket !== ticket) throw new Error(recheck.error || t('实机参数或连接已变化，请重新确认。'));
      for (const target of targets) {
        const c = connection(target);
        generations.set(target.id, [c.connectionId, c.identity, c.resource]);
      }
      for (const { id, data } of flow.nodes) {
        preparing = id;
        if (!('device' in data) || data.kind === 'scpi') continue;
        const target = targets.find(d => d.id === data.device)!;
        const { device, c } = endpoint(target, connection(target), data, true);
        if (data.kind === 'action') {
          const k = JSON.stringify(data);
          if (!actions.has(k)) {
            const service = createActionService({ ...data }, device, c);
            actions.set(k, service);
            serviceNodes.set(service, id);
          }
        } else if (data.kind === 'measure' || data.kind === 'capture') {
          const service = createWorkflowInput(device, c, data);
          inputs.set(id, service);
          serviceNodes.set(service, id);
        } else {
          const k = key(device.id, data.channel);
          if (!outputs.has(k)) {
            const service = createWorkflowOutput(device, c, data.channel);
            outputs.set(k, service);
            serviceNodes.set(service, id);
          }
        }
      }
      for (const service of [...inputs.values(), ...actions.values(), ...outputs.values()]) {
        preparing = serviceNodes.get(service);
        signal.throwIfAborted();
        checkGroup();
        await service.prepare();
      }
      preparing = undefined;
    },
    async action(data: WorkflowAction, signal: AbortSignal) {
      signal.throwIfAborted();
      const service = actions.get(JSON.stringify(data));
      if (!service || released) throw new Error('SESSION_LOST');
      checkGroup();
      const result = await service.perform(signal);
      checkGroup();
      return result;
    },
    async apply(data: OutputNode, signal: AbortSignal, node?: string) {
      signal.throwIfAborted();
      const k = key(data.device, data.channel);
      if (data.kind === 'switchOutput' && data.enabled && !configuredChannels.has(k))
        throw new Error(t('请先配置同一通道，再开启输出。'));
      // 每次开启前复核全组连接。任何一台掉线都不应继续给被测件施加激励。
      checkGroup();
      const target = targets.find(d => d.id === data.device)!;
      const { device, c } = endpoint(target, connection(target), data, true);
      checkOutput(device, c, data);
      const service = outputs.get(k)!;
      if (node) serviceNodes.set(service, node);
      await service.apply(data, signal);
      checkGroup();
      if (configured(data)) configuredChannels.add(k);
    },
    async measure(id: string, signal: AbortSignal) {
      checkGroup();
      const value = await inputs.get(id)!.measure(signal);
      checkGroup();
      if (!Number.isFinite(value)) throw new Error('math-result');
      return value;
    },
    async voltage(device: string, channel: string) {
      checkGroup();
      const value = await outputs.get(key(device, channel))?.voltage?.();
      checkGroup();
      if (value === undefined || !Number.isFinite(value)) throw new Error(t('实机运行失败') + ' · V');
      return value;
    },
    async capture(id: string, frequency: number | undefined, signal: AbortSignal) {
      checkGroup();
      const frame = await inputs.get(id)!.capture(frequency, signal);
      checkGroup();
      return frame;
    },
    async close() {
      if (released) return;
      released = true;
      // 关断不能沿用已取消的信号。一台失败也必须尝试其余通道，最后才释放预约。
      try {
        for (const service of [...outputs.values(), ...inputs.values(), ...actions.values()]) {
          try {
            if ('snapshot' in service) {
              const state = service.snapshot();
              // 只能在本次预约到的旧会话关断，严禁向重连后的同名设备发送指令。
              if (state.attempted && state.state !== 'off') {
                const target = targets.find(d => d.id === state.device)!;
                try {
                  connection(target);
                  await service.close();
                  connection(target);
                } catch (error) {
                  service.invalidate();
                  throw error;
                }
                continue;
              }
            }
            await service.close();
          } catch (error) {
            cleanupIssues.push({ node: serviceNodes.get(service), detail: diagnostic(error) });
          }
        }
      } finally { lock.release(); }
      if (cleanupIssues.length) throw new Error(cleanupIssues.map(issue => issue.detail).join(' · '));
    },
  };
}
export type HardwareRun = ReturnType<typeof openWorkflow>;
