import { z } from 'zod';
import { extensionContributions, extensionExample, extensionKinds, readExtension, matchesExtensionPanel,
  type ExtensionItem, type ExtensionManifest, type InstalledExtension } from './extensions';
import { analysisExample, planPlugin, pluginDiff, pluginScope, tryAlgorithm } from './pluginLifecycle';
import { physicalCommandKind } from './terminalScriptModel';
import { kindLabel, makeId, type Device, type Kind } from './model';
import { transports } from './connection';

const categories = [...extensionKinds, 'analysis' as const];
const actions = ['list', 'get', 'create', 'check', 'diff', 'test', 'bundle', 'preview'] as const;
const fields = {
  list: [], get: ['id'], create: ['category'], check: ['manifest'], diff: ['manifest'],
  test: ['algorithm', 'samples'], bundle: ['vendor', 'model', 'kind', 'transport'], preview: [],
} satisfies Record<typeof actions[number], string[]>;

// 先校验每个动作的入参组合，清单内容再由主程序统一校验。禁止忽略错传的档案 ID 或清单。
export const pluginToolRequest = z.strictObject({
  type: z.literal('pluginTool'), action: z.enum(actions),
  id: z.string().min(1).max(64).optional(),
  category: z.enum(categories).optional(),
  vendor: z.string().trim().min(1).max(80).regex(/^[^,\p{Cc}\p{Cf}]+$/u).optional(),
  model: z.string().trim().min(1).max(80).regex(/^[^,\p{Cc}\p{Cf}]+$/u).optional(),
  kind: z.enum(Object.keys(kindLabel) as Kind[]).optional(),
  transport: z.enum(transports).optional(),
  manifest: z.record(z.string(), z.unknown()).optional(),
  algorithm: z.string().min(1).max(105).optional(),
  samples: z.array(z.number()).min(1).max(1024).optional(),
}).superRefine((input, ctx) => {
  const required: string[] = fields[input.action];
  const allowed = new Set(['type', 'action', ...required]);
  const invalid = (key: string) => ctx.addIssue({ code: 'custom', path: [key], message: 'Invalid plugin tool arguments' });
  if (input.action === 'bundle') allowed.add('id');
  if (input.action === 'preview') allowed.add('samples');
  if (input.action === 'test' || input.action === 'preview') {
    allowed.add('manifest');
    allowed.add('id');
    if (!!input.id === !!input.manifest) invalid('manifest');
  }
  for (const key of required) if (input[key as keyof typeof input] === undefined) invalid(key);
  for (const key of Object.keys(input)) if (!allowed.has(key)) invalid(key);
});

function describe(item: ExtensionItem) {
  const c = item.contribution;
  return {
    id: item.id, name: item.name, type: c.type, scope: pluginScope(item),
    ...(c.type === 'panel' && {
      vendor: c.vendor, model: c.model,
      actions: c.actions.map(({ label, command }, index) => ({ index, label, command, kind: physicalCommandKind(command) })),
    }),
    ...(c.type === 'widget' && { base: c.base, operation: c.operation, testable: c.operation === 'formula' }),
    ...(c.type === 'workflow' && c.node.kind === 'math' && { testable: ['number', 'samples'].includes(c.node.mode) }),
  };
}

function summary(manifest: ExtensionManifest) {
  return { id: manifest.id, version: manifest.version, contributions: extensionContributions(manifest).map(describe) };
}

// 生成范例不探测设备，不猜测厂商专用指令。仅使用可手动替换的身份查询和明确标注的模拟应答。
function makeBundle({ id, vendor, model, kind, transport }: Pick<Device, 'vendor'|'model'|'kind'|'transport'> & { id?: string }): ExtensionManifest {
  const formula = { expression: 'prev + alpha * (x - prev)', parameters: 'alpha = 0.5', unit: '' };
  const reply = [vendor, model, 'SIM-ONLY', '0.0'].join(',');
  const command = '*IDN?';
  return {
    schema:'labdeck.extension/v3', id:id ?? 'custom.bundle-' + makeId(), name:(vendor+' '+model).slice(0,80),
    version:'1.0.0', description:'', contributions:[
      { id:'profile', name:model, contribution:{ type:'instrument', vendor, model, kind, transport,
        commands:[{ command, description:'Identity', reply }] } },
      { id:'panel', name:model, contribution:{ type:'panel', vendor, model, actions:[{ label:'IDN', command, reply }] } },
      { id:'trace', name:'EMA', contribution:{ type:'widget', base:'math', operation:'formula', parameters:{formula} } },
      { id:'smooth', name:'EMA', contribution:{ type:'workflow', node:{ kind:'math', mode:'samples', phase:'0', ...formula } } },
    ],
  };
}

export function previewPlugin(manifest: ExtensionManifest, samples: number[], devices: Device[] = []) {
  const results = extensionContributions(manifest).map((item,index) => {
    const c = item.contribution;
    const common = { id:item.id, name:item.name, type:c.type,
      path:manifest.schema==='labdeck.extension/v2' ? 'contribution' : 'contributions.'+index+'.contribution' };
    if (c.type === 'panel') return { ...common, mode:'examples' as const,
      matches:devices.filter(d=>matchesExtensionPanel(c,d)).map(d=>d.id),
      actions:c.actions.map(({command,reply})=>({command,kind:physicalCommandKind(command),reply})) };
    try {
      const result = tryAlgorithm(item,samples);
      if (result) return { ...common, mode:'calculated' as const, result };
    } catch { return { ...common, mode:'failed' as const, code:'calculation_failed' }; }
    return { ...common, mode:'configuration' as const };
  });
  return { ok:results.every(r=>r.mode!=='failed'), physical:false, id:manifest.id, results };
}

// 同步纯数据路径。试算只调用工作流数学解释器，不取得设备会话、安装权限或用户记录。
export function runPluginTool(input: z.infer<typeof pluginToolRequest>, entries: InstalledExtension[], devices: Device[] = []) {
  const { action, category, id, algorithm, samples } = input;
  if (action === 'list') {
    const installed = entries.map(({ manifest, enabled, previous }) => ({
      id: manifest.id, name: manifest.name, version: manifest.version, enabled, canRollback: !!previous,
      scopes: [...new Set(extensionContributions(manifest).map(pluginScope))],
    }));
    return { ok: true, actions:[...actions], templates: [...categories], installed, instrumentKinds: Object.keys(kindLabel), transports: [...transports] };
  }
  if (action==='bundle') {
    const { vendor,model,kind,transport }=input;
    if (!vendor || !model || !kind || !transport) return { ok:false, code:'invalid' };
    const parsed=readExtension(makeBundle({id,vendor,model,kind,transport}));
    if (!parsed.manifest) return {ok:false, code:'invalid_template', path:parsed.path, issues:parsed.issues};
    return {ok:true, manifest:parsed.manifest, ...summary(parsed.manifest)};
  }
  if (action === 'create' && category) {
    const template = category === 'analysis' ? analysisExample : JSON.parse(extensionExample(category));
    const parsed = readExtension(template);
    if (!parsed.manifest) return { ok: false, code: 'invalid_template', path: parsed.path };
    return { ok: true, manifest: parsed.manifest, ...summary(parsed.manifest) };
  }
  const entry = id ? entries.find(e => e.manifest.id === id) : undefined;
  if (id && !entry) return { ok: false, code: 'not_found', path: 'id' };
  const parsed = readExtension(entry?.manifest ?? input.manifest);
  if (!parsed.manifest) return { ok: false, code: 'invalid_manifest', path: parsed.path, issues:parsed.issues, valid: false };
  const manifest = parsed.manifest;
  if (action === 'preview') return previewPlugin(manifest, samples ?? [1,2,3,4], devices);
  if (action === 'get' && entry) {
    return { ok: true, manifest, ...summary(manifest), enabled: entry.enabled, canRollback: !!entry.previous };
  }
  if (action === 'test' && samples && algorithm) {
    const item = extensionContributions(manifest).find(c => c.id === algorithm || c.id === manifest.id + ':' + algorithm);
    if (!item) return { ok: false, code: 'not_found', path: 'algorithm' };
    try {
      const result = tryAlgorithm(item, samples);
      if (!result) return { ok: false, code: 'not_testable', path: 'algorithm' };
      if (result.every(Number.isFinite)) return { ok: true, id: manifest.id, algorithm: item.id, result };
    } catch {
      // 除零等定义域错误不能被 JSON 编码为 null 后误报成功。
    }
    return { ok: false, code: 'calculation_failed', path: 'samples' };
  }
  // 已安装版本仍可检查和试算。仅当新版本满足升级规则时才提供提交前差异。
  const plan = planPlugin(entries, manifest);
  const current = entries.find(e => e.manifest.id === manifest.id)?.manifest;
  if (action === 'check') return { ok: true, valid: true, ...summary(manifest), currentVersion: current?.version,
    installable: !('error' in plan), mode: 'error' in plan ? 'version_conflict' : plan.mode };
  if (action !== 'diff') return { ok: false, code: 'invalid', path: 'action' };
  if ('error' in plan) return { ok: false, code: 'version_conflict', path: 'version', currentVersion: current?.version };
  const changes = pluginDiff(manifest, current).map(({ status, item, previous }) => ({
    id: item.id, status, previous: previous && describe(previous), next: status === 'removed' ? undefined : describe(item),
  }));
  return { ok: true, mode: plan.mode, id: manifest.id, version: manifest.version, currentVersion: current?.version, changes };
}
