import { extensionContributions, readExtension } from './extensions';
import type { ExtensionItem, ExtensionManifest, InstalledExtension } from './extensions';
import { workflowPalette } from './workflowPalette';
import { isReadCommand } from './terminalSyntax';
import { sampleFormula } from './mathData';
import { compileMath } from './workflowMath';

export type PluginReview = {
  manifest: ExtensionManifest;
  current?: InstalledExtension;
  mode: 'install' | 'update' | 'rollback';
};
type Problem = { error: '插件文件不符合扩展规范 · {path}' | '此版本已安装或低于当前版本。请导入更高版本或使用回退。' | '插件已发生变化，请重新预览。'; path?: string };

export function compareVersion(a: string, b: string) {
  // 主、次、修订号由清单保证无前导零。按数字长度比较，不受 JS 整数精度影响。
  const parts = b.split('.');
  for (const [i, x] of a.split('.').entries()) {
    const y = parts[i];
    if (x !== y) return x.length === y.length ? x > y ? 1 : -1 : x.length - y.length;
  }
  return 0;
}

export function planPlugin(entries: InstalledExtension[], data: unknown, rollback = false): PluginReview | Problem {
  const parsed = readExtension(data);
  if (!parsed.manifest) return { error: '插件文件不符合扩展规范 · {path}', path: parsed.path };
  const manifest = parsed.manifest;
  const current = entries.find(e => e.manifest.id === manifest.id);
  if (rollback) {
    // 仅可切回本机记录的完整清单。外部提交不能用回退标志绕开版本检查。
    if (!current?.previous || JSON.stringify(current.previous) !== JSON.stringify(manifest))
      return { error: '插件已发生变化，请重新预览。' };
    return { mode: 'rollback', current, manifest };
  }
  if (current && compareVersion(manifest.version, current.manifest.version) <= 0)
    return { error: '此版本已安装或低于当前版本。请导入更高版本或使用回退。' };
  return { mode: current ? 'update' : 'install', current, manifest };
}

export function applyPluginReview(entries: InstalledExtension[], review: PluginReview): InstalledExtension[] | undefined {
  const fresh = planPlugin(entries, review.manifest, review.mode === 'rollback');
  if ('error' in fresh || fresh.mode !== review.mode || fresh.current !== review.current) return;
  const { current, manifest } = fresh;
  if (!current) return [...entries, { manifest, enabled: true }];
  return entries.map(entry => entry === current ? { manifest, enabled: entry.enabled, previous: entry.manifest } : entry);
}

export function pluginScope(item: ExtensionItem) {
  const c = item.contribution;
  if (c.type === 'panel') return c.actions.every(a => isReadCommand(a.command)) ? 'panelQuery' : 'panelControl';
  if (c.type === 'instrument') return 'catalog';
  if (c.type === 'widget') return c.base === 'command' ? 'commandWidget' : 'widget';
  if (c.node.kind === 'scpi' || c.node.kind === 'math' && c.node.mode === 'transfer'
      || c.node.kind === 'preset' && c.node.scope === 'simulation') return 'simulation';
  const node = c.node;
  const kind = node.kind === 'preset' ? workflowPalette.find(p => p.id === node.preset)?.kind : node.kind;
  if (kind === 'measure' || kind === 'action' || kind === 'capture') return 'measurement';
  return 'processing';
}

export function pluginDiff(manifest: ExtensionManifest, original?: ExtensionManifest) {
  const old = new Map((original ? extensionContributions(original) : []).map(item => [item.id, item]));
  const incoming = extensionContributions(manifest);
  return [...incoming.map(item => {
    const previous = old.get(item.id);
    old.delete(item.id);
    const status: 'added' | 'changed' | 'unchanged' = !previous ? 'added' : previous.name === item.name
      && JSON.stringify(previous.contribution) === JSON.stringify(item.contribution) ? 'unchanged' : 'changed';
    return { status, item, previous };
  }), ...Array.from(old.values(), item => ({ status: 'removed' as const, item, previous: item }))];
}

// 与工作流执行器相同的逐点表达式。只用输入样例，不访问会话、记录或文件。
export function tryAlgorithm(item: ExtensionItem, samples: number[]) {
  const c = item.contribution;
  if (!samples.length || samples.length > 1024 || !samples.every(Number.isFinite)) throw new Error('Invalid samples');
  if (c.type === 'widget' && c.operation === 'formula' && c.parameters && 'formula' in c.parameters) {
    const step = sampleFormula(c.parameters.formula);
    return samples.map((x, i) => step(x, i, samples.length));
  }
  if (c.type !== 'workflow' || c.node.kind !== 'math' || !['number','samples'].includes(c.node.mode)) return;
  const formula = compileMath(c.node);
  const scalar = c.node.mode === 'number';
  let prev = 0;
  return samples.map((x, i) => prev = formula.evaluate(scalar ? { x } : { x, i, n: samples.length, prev }));
}

export const analysisExample: ExtensionManifest = {
  schema: 'labdeck.extension/v3', id: 'example.analysis', name: 'Signal analysis', version: '1.0.0',
  description: 'FFT and sample-by-sample exponential smoothing.',
  contributions: [
    { id: 'fft', name: 'FFT 1024', contribution: { type: 'widget', base: 'math', operation: 'fft',
      parameters: { size: 1024, window: 'hann', removeDc: true } } },
    { id: 'ema', name: 'Exponential moving average', contribution: { type: 'workflow',
      node: { kind: 'math', mode: 'samples', expression: 'prev + alpha * (x - prev)', parameters: 'alpha = 0.5', phase: '0', unit: '' } } },
  ],
};
