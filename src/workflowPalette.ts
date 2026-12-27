import {links,linkNames,linkDefaults} from './workflowCommunication';
import type { MessageKey } from './i18n';
import type { Device } from './model';
import { makeId } from './model';
import { appendWorkflowNode, dataInput, dataOutput, dataPort, isDecision, isLoop, nodeDefaults, nodeLabels, workflowNodeHeight, workflowNodeWidth } from './workflow';
import type { NodeData, NodeKind, Workflow, WorkflowEdge, WorkflowNode } from './workflow';
import { actionDefaults, actionLabels } from './workflowActions';
import { mathDefaults } from './workflowMath';

// 预设只决定创建时的参数。存储、运行和插件仍使用相同的节点定义。
export type WorkflowPreset = {
  id: string; kind: NodeKind; group: MessageKey; label: MessageKey; hint: MessageKey; keywords?: string; simulationOnly?: boolean;
};
function preset(group: MessageKey, id: string, kind: NodeKind, label: MessageKey, hint: MessageKey, keywords: string, simulationOnly = false): WorkflowPreset {
  return { id, kind, group, label, hint, keywords, simulationOnly };
}
export const workflowPalette: readonly WorkflowPreset[] = [
  preset('流程控制', 'wait', 'wait', '延时等待', '等待指定时间再执行下一步。', '定时 延迟 delay'),
  preset('流程控制', 'until', 'action', '等待测量达标', '轮询测量值，达到设定范围后继续，超时停止。', '条件等待 timeout'),
  preset('流程控制', 'branch', 'branch', '条件分支', '按上游的真假值选择通过或失败路径。', 'if else 判断'),
  preset('参数与扫描', 'parameter', 'parameter', '输入参数', '定义一个有名称、单位与范围的数值。', '变量 常量 variable'),
  preset('参数与扫描', 'repeat', 'iterate', '固定次数', '依次输出轮次编号，循环体在本轮结束处返回。', '循环 count'),
  preset('参数与扫描', 'list', 'iterate', '数值列表', '逐个使用自定义列表中的数值。', '数组 sequence list'),
  preset('参数与扫描', 'voltage-sweep', 'iterate', '电压扫描', '生成线性电压序列，连接配置电源来设置电压。', '线性 扫压 linear V IV'),
  preset('参数与扫描', 'frequency-sweep', 'iterate', '频率扫描', '生成对数频率序列，连接配置信号源来设置频率。', '对数 扫频 bode log Hz'),
  preset('参数与扫描', 'nextPoint', 'nextPoint', '本轮结束', '新循环自动加入此节点。手动连线时可补上缺失的循环终点。', 'loop 循环'),
  preset('仪器控制', 'read', 'action', '读取设置', '读取仪器当前设置，按所选设备提供的功能选择参数。', '回读 readback'),
  preset('仪器控制', 'set', 'action', '设置参数', '选择仪器、通道和可写参数。', '写入 write'),
  preset('仪器控制', 'output', 'output', '配置电源', '设置电压与电流限制。开启输出需单独添加节点。', '电源 限流 PSU DC'),
  preset('仪器控制', 'generator', 'generator', '配置信号源', '设置波形、频率与幅值。开启输出需单独添加节点。', '函数发生器 AWG frequency'),
  preset('仪器控制', 'enable-output', 'switchOutput', '开启输出', '先选择配置节点，再添加开启输出以沿用其仪器和通道。', '打开 启停 电源 信号源 ON'),
  preset('仪器控制', 'disable-output', 'switchOutput', '关闭输出', '关闭指定仪器的输出，请核对通道。', '关断 启停 电源 信号源 OFF'),
  preset('仪器控制', 'trigger', 'action', '触发测量', '触发一次万用表测量并读取直流电压。', 'trigger'),
  preset('数据采集', 'measure-single', 'measure', '单次读数', '用万用表读取一个测量值，实机运行前请核对档位。', 'DMM 万用表 测量'),
  preset('数据采集', 'measure-timed', 'measure', '定时采样', '按间隔连续读取万用表，输出带时间的采样序列。', 'DMM 万用表 连续采集'),
  preset('数据采集', 'sample', 'action', '读取实测值', '从仪器获取实测值，例如电源通道的实测电压。', '实测 电源'),
  preset('数据采集', 'waveform', 'action', '单通道波形', '采集一条示波器波形，输出采样序列。', '示波器 scope 波形'),
  preset('数据采集', 'capture', 'capture', '双通道采集', '采集参考与响应波形。计算幅相时请选择关联信号源。', '示波器 scope 同帧 多通道 波形'),
  preset('数据采集', 'replay', 'replay', '读取记录', '选择已保存记录中的一列数据，用于离线分析。', '回放 replay 历史数据', true),
  preset('计算与分析', 'math', 'math', '数学表达式', '对标量、采样序列或波形进行公式运算。', '公式 运算 formula'),
  preset('计算与分析', 'combine', 'combine', '双输入运算', '连接两个数值，选择加、减、乘或除。', '加减乘除 arithmetic'),
  preset('计算与分析', 'statistics', 'statistics', '统计计算', '按整批样本计算平均值、极值、有效值等。', '平均值 极值 峰峰值 偏差 mean RMS'),
  preset('计算与分析', 'filter', 'filter', '数据滤波', '对采样序列应用移动平均或中值滤波。', '平滑 median'),
  preset('计算与分析', 'fft', 'fft', '频谱分析 FFT', '计算采样序列或波形的频谱，并输出峰值频率或幅度。', '傅里叶 频域 峰值'),
  preset('计算与分析', 'response', 'response', '幅相计算', '从带参考的双通道波形求增益、相位差或频率。', '波特图 bode'),
  preset('计算与分析', 'summary', 'summary', '循环汇总', '在遍历完成路径上，汇总各轮结果或提取带宽。', '带宽 汇总 bandwidth'),
  preset('测试判定', 'check', 'check', '范围判定', '按输入单位检查上下限，任一样本越界即判为失败。', '上下限 limits'),
  preset('测试判定', 'tolerance', 'check', '容差判定', '按目标值与允许偏差判定是否合格。', '误差 tolerance'),
  preset('测试判定', 'compare', 'check', '阈值比较', '判断输入是否大于或小于阈值。', '大于 小于 threshold'),
  preset('测试判定', 'logic', 'combine', '组合条件', '连接两个判定结果，选择同时满足或任一满足。', '与 或 logic'),
  preset('显示与记录', 'publish', 'publish', '发布到工作台', '把上游结果提供给工作台显示，复用已有读数。', '实时数值 曲线 波形 live'),
  preset('显示与记录', 'save', 'save', '保存结果', '将本次运行结果归档到记录。', '报告 存档 report'),
  preset('显示与记录', 'log', 'log', '写日志', '在运行日志中加入一条自定义说明。', '日志 备注 message'),
  ...links.map(link=>preset('高级与扩展','io-'+link,'scpi',linkNames[link],'按档案或文件配置通信，模拟时使用示例应答。','通信 '+link)),
  preset('高级与扩展', 'scpi', 'scpi', '模拟 SCPI 指令', '仅在模拟环境执行命令，实机请使用仪器控制节点。', '命令 终端 command', true),
  preset('高级与扩展', 'transfer', 'math', '模拟传递函数', '模拟被测对象的幅相响应，实机采集使用仪器数据。', '模型 RC transfer', true),
];

// 目录不依赖 React，供编辑器、AI 和插件共同调用。端口只决定预设，不能绕过运行前校验。
export function createPresetNode(id: string, devices: Device[], anchor?: NodeData, port: string | undefined = anchor && dataOutput(anchor)): NodeData {
  const entry = workflowPalette.find(item => item.id === id);
  if (!entry) throw new Error('Unknown workflow preset: ' + id);
  if (id.startsWith('io-')) return linkDefaults(links.find(l=>'io-'+l===id)!);
  if (entry.kind === 'action') return actionDefaults(devices, id as keyof typeof actionLabels);
  const data = nodeDefaults(entry.kind, devices);
  switch (data.kind) {
    case 'math':
      if (id === 'transfer') return mathDefaults('transfer');
      return mathDefaults(port === 'samples' || port === 'waveform' ? port : 'number');
    case 'measure': return { ...data, single: id === 'measure-single' };
    case 'iterate':
      if (id === 'voltage-sweep') return { ...data, sequence: 'linear', unit: 'V', start: 0, stop: 5, points: 21 };
      if (id === 'frequency-sweep') return { ...data, sequence: 'log', unit: 'Hz', start: 100, stop: 10000, points: 21 };
      return { ...data, sequence: id === 'list' ? 'list' : 'count' };
    case 'switchOutput': {
      const enabled = id === 'enable-output';
      // 未指定来源时不要猜测要操作的仪器，更不能默认打开首台电源。
      if (anchor && (anchor.kind === 'output' || anchor.kind === 'generator' || anchor.kind === 'switchOutput'))
        return { ...data, enabled, device: anchor.device, channel: anchor.channel };
      return { ...data, enabled, device: '' };
    }
    case 'capture':
      if (anchor?.kind === 'generator' || (anchor?.kind === 'switchOutput' && devices.some(d => d.id === anchor.device && d.kind === 'generator')))
        return { ...data, generator: anchor.device, channel: anchor.channel };
      if (port === 'transfer') {
        const source = nodeDefaults('generator', devices);
        if (source.kind === 'generator') return { ...data, generator: source.device };
      }
      return data;
    case 'fft': return { ...data, mode: port === 'samples' ? 'samples' : 'waveform', output: 'frequency' };
    case 'response': return { ...data, output: 'gain' };
    case 'publish': return { ...data, mode: port === 'boolean' || port === 'samples' || port === 'waveform' ? port : 'number' };
    case 'combine': return { ...data, operation: id === 'logic' ? 'and' : 'add' };
    case 'check':
      if (id === 'tolerance') return { ...data, test: 'tolerance', min: 5, max: 0.05 };
      if (id === 'compare') return { ...data, test: 'greater', min: 0 };
      return data;
    default: return data;
  }
}

export function nodeTaskLabel(data: NodeData): MessageKey {
  switch (data.kind) {
    case 'action': return actionLabels[data.operation];
    case 'measure': return data.single ? '单次读数' : '定时采样';
    case 'switchOutput': return data.enabled ? '开启输出' : '关闭输出';
    case 'iterate':
      if (data.sequence === 'count') return '固定次数';
      if (data.sequence === 'list') return '数值列表';
      if (data.unit.trim() === 'V') return '电压扫描';
      if (data.unit.trim() === 'Hz') return '频率扫描';
      return nodeLabels.iterate;
    case 'check': return data.test === 'tolerance' ? '容差判定' : data.test === 'less' || data.test === 'greater' ? '阈值比较' : nodeLabels.check;
    case 'combine': return data.operation === 'and' || data.operation === 'or' ? '组合条件' : '双输入运算';
    case 'math': return data.mode === 'transfer' ? '模拟传递函数' : nodeLabels.math;
    case 'scpi': return data.link ? linkNames[data.link] : '模拟 SCPI 指令';
    default: return nodeLabels[data.kind];
  }
}

export function matchingPort(source: NodeData | undefined, target: NodeData, physical = false) {
  if (!source) return;
  const port = dataOutput(source);
  if (!port || !dataInput(target).includes(port)) return;
  if (target.kind === 'output' || target.kind === 'generator') {
    const unit = target.kind === 'output' ? 'V' : 'Hz';
    // 不把上一测量值猜成输出设定值。实机只接已知单位的直接扫描序列。
    if (source.kind === 'frequency') return unit === 'Hz' ? port : undefined;
    if (source.kind === 'iterate') return source.sequence !== 'count' && source.unit.trim() === unit ? port : undefined;
    if (source.kind === 'parameter' && !physical && source.unit.trim() === unit) return port;
    return;
  }
  if (target.kind === 'response' && source.kind === 'capture' && !source.generator) return;
  return port;
}

// 点击与拖线共用同一入口。保留原有后继路径，新建循环时同时补足每轮的终点。
export function appendPresetNode(flow: Workflow, data: NodeData, title?: string, selectedId?: string,
  visiblePosition?: WorkflowNode['position'], fromHandle?: string | null, physical = false) {
  const blank = flow.nodes.length === 2 && flow.edges.length === 1;
  const anchor = flow.nodes.find(n => selectedId ? n.id === selectedId : blank && n.data.kind === 'start');
  const { id, flow: placed } = appendWorkflowNode(flow, data, title, anchor?.id, visiblePosition);
  const node = placed.nodes[placed.nodes.length - 1];
  if (visiblePosition && fromHandle !== undefined) node.position = { ...visiblePosition };
  const edges: WorkflowEdge[] = [...flow.edges];
  if (anchor && anchor.data.kind !== 'end' && anchor.data.kind !== 'nextPoint') {
    const origin = anchor.data;
    const loop = isLoop(origin.kind);
    const exit = loop && (fromHandle === 'done' || (fromHandle === undefined && data.kind === 'summary'));
    const handle = loop ? exit ? 'done' : 'each' : isDecision(origin.kind) ? fromHandle === 'fail' ? 'fail' : 'next' : undefined;
    const previous = edges.find(e => e.source === anchor.id && ((e.sourceHandle ?? undefined) === handle || (handle === 'next' && !e.sourceHandle)));
    if (!previous || data.kind !== 'nextPoint') {
      node.group = anchor.group;
      if (previous) edges.splice(edges.indexOf(previous), 1, { ...previous, source: id,
        sourceHandle: isLoop(data.kind) ? 'done' : isDecision(data.kind) ? 'next' : undefined });
      edges.push({ id: makeId(), source: anchor.id, target: id, sourceHandle: handle });
      const port = !exit && matchingPort(origin, data, physical);
      if (port && (!dataPort(fromHandle) || fromHandle === port)) {
        edges.push({ id: makeId(), source: anchor.id, target: id, sourceHandle: port, targetHandle: port });
        if (data.kind === 'generator' || data.kind === 'output') node.data = { ...data, useInput: true };
      }
    }
  }
  if (isLoop(data.kind)) {
    const end = makeId();
    const position = { x: node.position.x + workflowNodeWidth + 64, y: node.position.y };
    while (placed.nodes.some(n => Math.abs(n.position.x - position.x) < workflowNodeWidth + 16
      && Math.abs(n.position.y - position.y) < workflowNodeHeight + 16)) position.y += workflowNodeHeight + 32;
    placed.nodes.push({ id: end, data: { kind: 'nextPoint' }, position, group: node.group });
    edges.push({ id: makeId(), source: id, target: end, sourceHandle: 'each' });
  }
  return { id, flow: { ...placed, edges } };
}

// 只列出必定先执行的上游，跳过可被旁路的分支和已结束的循环。
export function sourceChoices(flow: Workflow, target: WorkflowNode, physical = false) {
  if (!dataInput(target.data).length) return [];
  const parents = new Map<string, string[]>();
  for (const edge of flow.edges) {
    if (dataPort(edge.sourceHandle)) continue;
    const links = parents.get(edge.target) ?? [];
    links.push(edge.source);
    parents.set(edge.target, links);
  }
  const start = flow.nodes.find(n => n.data.kind === 'start')?.id;
  function upstream(skip?: string) {
    const visited = new Set<string>();
    const pending = [target.id];
    while (pending.length) {
      const current = pending.pop()!;
      if (visited.has(current) || current === skip) continue;
      visited.add(current);
      pending.push(...parents.get(current) ?? []);
    }
    return visited;
  }
  const before = upstream();
  return flow.nodes.flatMap(source => {
    if (!start || !before.has(start) || !before.has(source.id) || source.id === target.id) return [];
    const port = matchingPort(source.data, target.data, physical);
    if (!port || upstream(source.id).has(start)) return [];
    if (isLoop(source.data.kind) && flow.edges.some(e => e.source === source.id && e.sourceHandle === 'done' && before.has(e.target))) return [];
    return [{ source, port }];
  });
}
