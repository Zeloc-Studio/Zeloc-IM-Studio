import * as z from 'zod/mini';
import { sameModel, sameVendor } from './catalog';
import type { CatalogProfile } from './catalog';
import { transports } from './connection';
import { mathOperations, sampleFormula } from './mathData';
import { fftPointCounts, spectrumWindows } from './spectrum';
import { devices as exampleDevices, kindLabel, makeId } from './model';
import { widgetTypeKeys } from './workbench';
import { dataInput, dataOutput, dataPorts, nodeDefaults, validNode } from './workflow';
import { workflowNodeSchema } from './configTransfer';
import { createPresetNode, workflowPalette } from './workflowPalette';
import type { Device } from './model';
import type { NodeData } from './workflow';
import { compileMath, mathModes } from './workflowMath';
import type { WorkflowMath } from './workflowMath';
import { invalidPhysicalScriptLine } from './terminalScriptModel';
import { replyKey } from './terminalSyntax';

export const extensionCategories = {
  widget: { label: '工作台控件', destination: '工作台 → 添加控件', description: '为工作台注册带名称和默认参数的控件。' },
  instrument: { label: '设备仪器', destination: '管理 → 仪器命令库', description: '为命令库注册仪器型号、接口和命令定义。' },
  workflow: { label: '工作流节点', destination: '工作流 → 添加节点', description: '为节点面板注册可配置的测试步骤。' },
  panel: { label: '仪器面板', destination: '设备 → 仪器面板', description: '为指定型号添加命令按钮并显示仪器应答。' },
} as const;
export type ExtensionCategory = keyof typeof extensionCategories;
export const extensionKinds = Object.keys(extensionCategories) as ExtensionCategory[];

export const instrumentTools = [
  { id: 'scanner', name: '四线扫描', description: '按万用表档案轮询四线电阻，支持平均与参考补偿。' },
  { id: 'drift', name: '电阻温漂计算', description: '单只、串联及并联电阻的温漂计算' },
] as const;
export type InstrumentTool = typeof instrumentTools[number]['id'];

const schemaV2 = 'labdeck.extension/v2';
const schemaV3 = 'labdeck.extension/v3';
const name = z.string().check(z.trim(), z.minLength(1), z.maxLength(80));
const text = (max: number) => z.string().check(z.trim(), z.maxLength(max));
const bounded = (min: number, max: number) => z.number().check(z.minimum(min), z.maximum(max));
const query = z.string().check(z.trim(), z.maxLength(128), z.regex(/^(?:\*[A-Z][A-Z0-9]*|:?[A-Z][A-Z0-9]*(?::[A-Z][A-Z0-9]*)*)\?$/i));
const commands = z.array(z.strictObject({
  command: z.string().check(z.trim(), z.minLength(1), z.maxLength(128), z.regex(/^[\x20-\x7e]+$/)),
  description: z.optional(text(180)),
  reply: z.optional(text(1024)),
})).check(z.minLength(1), z.maxLength(100), z.refine((items) =>
  new Set(items.map(({ command }) => replyKey(command))).size === items.length));

// 工作台算法包只声明计算参数，数据源与仪器绑定始终由当前用户选择。
const widgetParameters = z.union([
  z.strictObject({ formula: z.strictObject({
    expression: text(1024), parameters: text(512), unit: text(20),
  }).check(z.superRefine((formula, ctx) => {
    try { sampleFormula(formula); }
    catch (e) {
      const path = e instanceof Error && e.message === 'parameters' ? 'parameters' : 'expression';
      ctx.addIssue({ code: 'custom', message: 'Invalid sample formula', path: [path] });
    }
  })) }),
  z.strictObject({ width: z.number().check(z.int(), z.minimum(1), z.maximum(100)) }),
  z.strictObject({ size: z.number().check(z.refine(n => n === 0 || fftPointCounts.some(x => x === n))),
    window: z.enum(Object.keys(spectrumWindows) as (keyof typeof spectrumWindows)[]), removeDc: z.boolean() }),
]);

const widget = z.strictObject({
  type: z.literal('widget'),
  base: z.enum(widgetTypeKeys),
  operation: z.optional(z.enum(Object.keys(mathOperations) as (keyof typeof mathOperations)[])),
  parameters: z.optional(widgetParameters),
}).check(z.refine(({ operation, base }) => !operation || base === 'math', { path: ['operation'] }),
  z.refine(({ parameters, operation }) => {
    if (!parameters) return operation !== 'formula';
    if ('formula' in parameters) return operation === 'formula';
    return 'width' in parameters ? operation === 'average' : operation === 'fft';
  }, { path: ['parameters'] }));

const instrument = z.strictObject({
  type: z.literal('instrument'),
  kind: z.enum(Object.keys(kindLabel) as (keyof typeof kindLabel)[]),
  categoryName: z.optional(z.string().check(z.trim(), z.minLength(1), z.maxLength(32), z.regex(/^[^\p{Cc}\p{Cf}]+$/u))),
  vendor: name,
  model: name,
  transport: z.enum(transports),
  commands,
});

// 节点预设复用界面、导入与执行器的类型。清单只提供参数，不能重定义端口、执行范围或绑定本机档案。
const presetNode = z.strictObject({
  kind: z.literal('preset'), preset: name,
  parameters: z.optional(z.record(z.string().check(z.regex(/^[a-zA-Z][a-zA-Z0-9]*$/)),
    z.union([z.number(), z.boolean(), text(4000)]))),
  scope: z.enum(['simulation', 'local']),
  inputs: z.array(z.enum(dataPorts)).check(z.maxLength(dataPorts.length)),
  outputs: z.array(z.enum(dataPorts)).check(z.maxLength(1)),
});
type PresetNode = z.infer<typeof presetNode>;

export function nodeContract(data: NodeData) {
  const output = dataOutput(data);
  const simulation = data.kind === 'replay' || data.kind === 'scpi' || data.kind === 'math' && data.mode === 'transfer';
  return { inputs: [...dataInput(data)], outputs: output ? [output] : [], scope: simulation ? 'simulation' : 'local' };
}

// 导入格式可容纳不完整草稿；预设不能吞掉未知参数，也不能把“仅配置”改为开启输出。
export function presetParameters(base: NodeData, parameters: Record<string, string | number | boolean> = {}) {
  const blocked = new Set(['kind', 'configureOnly', 'enabled', 'explicit', 'legacyScope', 'constructor', 'prototype']);
  if (base.kind === 'action') blocked.add('operation');
  if (Object.keys(parameters).some(key => blocked.has(key))) throw new Error('Invalid preset override.');
  const parsed = workflowNodeSchema.safeParse({ ...base, ...parameters });
  if (!parsed.success || Object.keys(parameters).some(key => !Object.hasOwn(parsed.data, key))) throw new Error('Invalid preset parameters.');
  const data = parsed.data as NodeData;
  if (data.kind === 'math') compileMath(data);
  return data;
}

export function supportsPresetExtension(id: string) {
  const preset = workflowPalette.find(p => p.id === id);
  return !!preset && !['output', 'generator', 'switchOutput', 'scpi', 'replay', 'summary'].includes(preset.kind)
    && !['set', 'trigger'].includes(id);
}

function presetProblem(node: PresetNode) {
  const preset = workflowPalette.find(p => p.id === node.preset);
  // 档案选择、原始命令和输出启停保留在本地编辑器。旧版只读查询插件继续按 query 校验。
  if (!preset || !supportsPresetExtension(node.preset)) return 'preset';
  const forbidden = ['device', 'source', 'generator', 'recordId', 'sourceId', 'command'];
  if (Object.keys(node.parameters ?? {}).some(k => forbidden.includes(k))) return 'parameters';
  try {
    const base = createPresetNode(node.preset, exampleDevices);
    const data = presetParameters(base, node.parameters);
    const contract = nodeContract(data);
    if (contract.scope !== node.scope || node.scope !== (preset.simulationOnly ? 'simulation' : 'local')) return 'scope';
    if (contract.inputs.join() !== node.inputs.join()) return 'inputs';
    if (contract.outputs.join() !== node.outputs.join()) return 'outputs';
    // 只验证字段与某一同类的模拟档案兼容；不把示例档案写入安装结果。
    const valid = data.kind === 'action' ? exampleDevices.some(d => validNode({ ...data, device: d.id }, exampleDevices))
      : validNode(data, exampleDevices);
    if (!valid) return 'parameters';
  } catch { return 'parameters'; }
}

const workflow = z.strictObject({
  type: z.literal('workflow'),
  node: z.discriminatedUnion('kind', [
    presetNode.check(z.superRefine((node, context) => {
      const path = presetProblem(node);
      if (path) context.addIssue({ code: 'custom', message: 'Invalid workflow preset', path: [path] });
    })),
    z.strictObject({ kind: z.literal('wait'), ms: bounded(0, 60000) }),
    z.strictObject({ kind: z.literal('check'), min: z.number(), max: z.number() })
      .check(z.refine(({ min, max }) => min <= max, { path: ['max'] })),
    z.strictObject({ kind: z.literal('measure'), seconds: bounded(0.1, 120), interval: bounded(100, 10000) })
      .check(z.refine(({ seconds, interval }) => interval <= seconds * 1000, { path: ['interval'] })),
    z.strictObject({ kind: z.literal('scpi'), command: query }),
    z.strictObject({ kind: z.literal('math'), mode: z.enum(mathModes), expression: text(1024),
      phase: text(1024), parameters: text(512), unit: text(20) })
      .check(z.superRefine((node, ctx) => {
        try { compileMath(node); }
        catch (e) {
          const path = e instanceof Error && e.message === 'parameters' ? 'parameters' : 'expression';
          ctx.addIssue({ code: 'custom', message: 'Invalid workflow formula', path: [path] });
        }
      })),
  ]),
});

const panelCommand = z.string().check(z.regex(/^[\x20-\x7e]+$/), z.trim(), z.minLength(1), z.maxLength(128),
  z.refine((command) => !invalidPhysicalScriptLine([{ line: 1, command }])));
const panel = z.strictObject({
  type: z.literal('panel'),
  vendor: name,
  model: name,
  actions: z.array(z.strictObject({ label: name, command: panelCommand, reply: z.optional(text(1024)) }))
    .check(z.minLength(1), z.maxLength(24)),
});

const packageFields = {
  id: z.string().check(z.regex(/^[a-z][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)+$/), z.maxLength(64),
    z.refine((id) => !id.startsWith('labdeck.'))),
  name,
  version: z.string().check(z.maxLength(24), z.regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)),
  description: text(300),
};
const manifestV2 = z.strictObject({
  ...packageFields,
  schema: z.literal(schemaV2),
  contribution: z.discriminatedUnion('type', [widget, instrument, workflow]),
});
const contributionSchema = z.discriminatedUnion('type', [widget, instrument, workflow, panel]);
const manifestV3 = z.strictObject({
  ...packageFields,
  schema: z.literal(schemaV3),
  contributions: z.array(z.strictObject({
    id: z.string().check(z.regex(/^[a-z][a-z0-9-]*$/), z.maxLength(40)),
    name,
    contribution: contributionSchema,
  })).check(z.minLength(1), z.maxLength(32),
    z.refine((entries) => new Set(entries.map(({ id }) => id)).size === entries.length)),
});
const manifest = z.discriminatedUnion('schema', [manifestV2, manifestV3]);

type ExtensionManifestV2 = z.infer<typeof manifestV2>;
export type ExtensionManifest = z.infer<typeof manifest>;
export type InstalledExtension = { manifest: ExtensionManifest; enabled: boolean; previous?: ExtensionManifest };
type Contribution = z.infer<typeof contributionSchema>;
export type ExtensionItem = Pick<ExtensionManifest, 'id' | 'name' | 'description' | 'version'> & {
  packageId: string;
  contribution: Contribution;
};
export type ExtensionFor<Category extends ExtensionCategory> = Omit<ExtensionItem, 'contribution'> & {
  contribution: Extract<Contribution, { type: Category }>;
};

export function extensionContributions(manifest: ExtensionManifest): ExtensionItem[] {
  const { id: packageId, description, version } = manifest;
  if (manifest.schema === schemaV2) {
    const { name, contribution } = manifest;
    return [{ id: packageId, packageId, name, description, version, contribution }];
  }
  return manifest.contributions.map(({ id, name, contribution }) =>
    ({ id: packageId + ':' + id, packageId, name, description, version, contribution }));
}

export function extensionsFor<Category extends ExtensionCategory>(extensions: InstalledExtension[], category: Category) {
  return extensions.flatMap(({ enabled, manifest }) => enabled ? extensionContributions(manifest)
    .filter((entry): entry is ExtensionFor<Category> => entry.contribution.type === category) : []);
}

export function matchesExtensionPanel({ vendor, model }: ExtensionFor<'panel'>['contribution'], device: Pick<Device, 'vendor' | 'model'>) {
  return Boolean(device.vendor.trim() && device.model.trim() && sameVendor(vendor, device.vendor) && sameModel(model, device.model));
}

export function readExtension(data: unknown) {
  const result = z.safeParse(manifest, data);
  if (result.success) return { manifest: result.data } as const;
  const issues = result.error.issues.slice(0, 12).map(issue => ({
    path: issue.path.join('.') || 'JSON', code: issue.code, message: issue.message.slice(0, 256),
  }));
  return { path: issues[0].path, issues } as const;
}

export function restoreExtensions(saved: unknown): InstalledExtension[] {
  if (!Array.isArray(saved)) return [];
  const found = new Map<string, InstalledExtension>();
  for (const entry of saved) {
    const parsed = readExtension(entry?.manifest);
    if (parsed.manifest && typeof entry?.enabled === 'boolean') {
      // 回退副本独立复核，存储损坏不能影响当前可用版本。
      const previous = entry.previous && readExtension(entry.previous).manifest;
      const keep = previous && previous.id === parsed.manifest.id && previous.version !== parsed.manifest.version;
      found.set(parsed.manifest.id, { manifest: parsed.manifest, enabled: entry.enabled, ...(keep && { previous }) });
    }
  }
  return [...found.values()];
}

export function extensionProfiles(extensions: InstalledExtension[]): CatalogProfile[] {
  return extensionsFor(extensions, 'instrument').map(({ id, contribution }) => {
    const { vendor, model, kind, transport, commands, categoryName } = contribution;
    return {
      id: 'extension:' + id, name: vendor + ' ' + model, vendor, model, kind, categoryName, source: 'extension',
      aliases: [], connection: { port: [transport === 'RS-232' ? 'com' : transport.toLowerCase()] },
      commands: commands.map(({ command, description }) => [command, description ?? '']),
      replies: commands.flatMap(({ command, reply }) => reply ? [{ command, response: reply }] : []),
    };
  });
}

export function nodeFromExtension({ node }: ExtensionFor<'workflow'>['contribution'], devices: Device[]): NodeData {
  if (node.kind === 'preset') {
    // 清单默认设置与验证时保持一致，换工作区时不能把读电压替换成读取其他类型仪器。
    const base = createPresetNode(node.preset, devices);
    const data = presetParameters(base.kind === 'action' ? createPresetNode(node.preset, exampleDevices) : base, node.parameters);
    if (data.kind === 'action') {
      const choices = devices.filter(d => validNode({ ...data, device: d.id }, devices));
      return { ...data, device: choices.length === 1 ? choices[0].id : '' };
    }
    return data;
  }
  // 插件的定时采样也使用普通节点的仪器默认值。模拟电源仍由用户在工作流中选择。
  if (node.kind === 'measure') return { ...nodeDefaults('measure', devices), ...node, single: false } as NodeData;
  // 新建判定节点要求显式连接数据，避免沿用旧流程隐式保存的上次直流读数。
  return { ...nodeDefaults(node.kind, devices), ...node } as NodeData;
}

const legacyWidgets = ['statistics', 'sequence', 'scanner', 'drift', 'analysis', 'spectrum'] as const;
const legacyManifest = z.object({
  schema: z.literal('labdeck.extension/v1'),
  widget: z.enum(legacyWidgets),
});
const legacyStored = z.object({ id: z.string().check(z.minLength(1)), widget: z.enum(legacyWidgets), enabled: z.boolean() });
export type LegacyExtension = { id: string; widget: typeof legacyWidgets[number]; enabled: boolean };

export function restoreLegacyExtensions(saved: unknown): LegacyExtension[] {
  if (!Array.isArray(saved)) return [];
  return saved.flatMap((entry) => {
    const result = z.safeParse(legacyStored, entry);
    return result.success ? [result.data] : [];
  });
}

export function legacyExtensionNotice(data: unknown) {
  const result = z.safeParse(legacyManifest, data);
  if (!result.success) return;
  switch (result.data.widget) {
    case 'statistics':
    case 'spectrum': return '旧版统计与频谱已迁入数学控件。';
    case 'sequence': return '测试序列已改为「工作台 → 添加控件 → 命令」。';
    case 'analysis': return '旧版采样分析已迁入曲线图与数学控件。';
    default: return '四线扫描与电阻温漂可从「插件 → 已安装插件」打开。';
  }
}

const examples: Record<ExtensionCategory, ExtensionManifest> = {
  widget: {
    schema: schemaV2, id: 'example.rms-widget', name: 'RMS Monitor', version: '1.0.0', description: 'Start with an RMS calculation.',
    contribution: { type: 'widget', base: 'math', operation: 'rms' },
  },
  instrument: {
    schema: schemaV2, id: 'example.demo-meter', name: 'Demo DMM Profile', version: '1.0.0', description: 'Simulated digital multimeter.',
    contribution: { type: 'instrument', kind: 'dmm', vendor: 'Example Labs', model: 'Demo DMM', transport: 'USB',
      commands: [{ command: 'MEAS:VOLT:DC?', description: 'Read DC voltage', reply: '5.00123' }] },
  },
  workflow: {
    schema: schemaV2, id: 'example.settle-node', name: 'Settling delay', version: '1.0.0', description: 'Wait 250 ms for the signal to settle.',
    contribution: { type: 'workflow', node: { kind: 'wait', ms: 250 } },
  },
  panel: {
    schema: schemaV3, id: 'example.dmm6500-bench', name: 'DMM6500 Bench Tools', version: '1.0.0',
    description: 'Instrument panel, RMS widget and settling delay for a DMM6500 bench.',
    contributions: [
      { id: 'diagnostics', name: 'DMM6500 Diagnostics', contribution: { type: 'panel', vendor: 'Keithley', model: 'DMM6500',
        actions: [{ label: 'Read identity', command: '*IDN?' }] } },
      { id: 'rms', name: 'RMS Monitor', contribution: { type: 'widget', base: 'math', operation: 'rms' } },
      { id: 'settling-delay', name: 'Settling delay', contribution: { type: 'workflow', node: { kind: 'wait', ms: 250 } } },
    ],
  },
};

export function extensionExample(category: ExtensionCategory) {
  return JSON.stringify(examples[category], null, 2) + '\n';
}

export function mathNodeExtension(name: string, data: WorkflowMath): ExtensionManifestV2 {
  return {
    schema: schemaV2, id: 'custom.math-' + makeId(), name: name.trim(), version: '1.0.0', description: '',
    contribution: { type: 'workflow', node: { kind: 'math', mode: data.mode, expression: data.expression,
      phase: data.phase, parameters: data.parameters, unit: data.unit } },
  };
}
