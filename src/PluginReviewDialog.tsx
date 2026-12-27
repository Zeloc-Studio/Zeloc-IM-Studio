import { useState } from 'react';
import { Dialog } from './Dialog';
import { useLanguage } from './i18n';
import { extensionCategories } from './extensions';
import type { ExtensionItem, ExtensionManifest } from './extensions';
import { pluginDiff, pluginScope, tryAlgorithm } from './pluginLifecycle';
import type { PluginReview } from './pluginLifecycle';
import './pluginReview.css';

const scopeLabels = {
  panelQuery: '面板查询命令，使用前核对命令及目标仪器。',
  panelControl: '面板含控制命令，可能更改仪器设置或输出。',
  catalog: '命令库资料，使用前核对适用型号与命令。',
  widget: '工作台控件，数据源由用户选择。',
  commandWidget: '工作台命令控件，需另行配置目标及命令。',
  simulation: '仅在模拟环境使用。',
  measurement: '工作流测量，实机运行前检查绑定并确认。',
  processing: '工作流本地计算或流程控制。',
} as const;
const statusLabels = { added: '插件新增', changed: '插件变更', removed: '插件移除', unchanged: '插件未变' } as const;

function Example({ item }: { item: ExtensionItem }) {
  const [text, setText] = useState('1, 2, 3, 4');
  const { t } = useLanguage();
  let values;
  try {
    values = tryAlgorithm(item, text.trim() ? text.trim().split(/\s*[,，]\s*|\s+/).map(s => s ? Number(s) : NaN) : []);
    if (!values) return null;
  } catch { values = undefined; }
  return <label>{t('试算输入（以逗号分隔）')}
    <input className="mono" value={text} maxLength={256} onChange={e => setText(e.target.value)} />
    <output className="mono">{values ? values.map(x => Number(x.toPrecision(8))).join(', ') : t('样例计算失败，请检查输入或公式。')}</output>
  </label>;
}

export function PluginContents({ manifest, original }: { manifest: ExtensionManifest; original?: ExtensionManifest }) {
  const { t } = useLanguage();
  return <div className="plugin-changes">
    {pluginDiff(manifest, original).map(({ item, status, previous }) => {
      const c = item.contribution;
      return <section key={item.id}>
        <strong>{original && t(statusLabels[status]) + ' · '}{t(extensionCategories[c.type].label)} · {item.name}</strong>
        <p>{t(scopeLabels[pluginScope(item)])}</p>
        {(c.type === 'panel' || c.type === 'instrument') && <code>{c.vendor} {c.model} · {
          (c.type === 'panel' ? c.actions : c.commands).map(a => a.command).join(' · ')}</code>}
        {status !== 'removed' && <Example item={item} />}
        <details><summary>{t('预览权限和变更')}</summary>
          {previous && status === 'changed' && <><strong>{t('当前定义')} · {previous.name}</strong>
            <pre>{JSON.stringify(previous.contribution, null, 2)}</pre><strong>{t('新定义')}</strong></>}
          <pre>{JSON.stringify(c, null, 2)}</pre>
        </details>
      </section>;
    })}
  </div>;
}

export function PluginReviewDialog({ review: { current, manifest, mode }, confirm, close }: {
  review: PluginReview; confirm: () => void; close: () => void;
}) {
  const { t } = useLanguage();
  return <Dialog title={t(mode === 'install' ? '预览插件安装' : mode === 'update' ? '预览插件升级' : '预览版本回退')}
    className="plugin-review" close={close}>
    <div className="plugin-summary">
      <strong>{manifest.name}</strong>
      <code>{manifest.id} · {current && 'v' + current.manifest.version + ' → '}v{manifest.version}</code>
      {manifest.description && <p>{manifest.description}</p>}
      <p>{t('仅安装声明式配置，安装时不发送命令。已授权的 AI 可直接调用面板动作。')}</p>
      {current && <p>{t('只保留上一个版本。已经添加的控件和工作流节点保留原配置。')}
        {!current.enabled && t('将保留停用状态。')}</p>}
    </div>
    <PluginContents manifest={manifest} original={current?.manifest} />
    <div className="modal-actions"><button className="button" type="button" onClick={close}>{t('取消')}</button>
      <button className="button primary" type="button" onClick={confirm}>
        {t(mode === 'install' ? '确认安装插件' : mode === 'update' ? '确认升级插件' : '确认回退插件')}
      </button>
    </div>
  </Dialog>;
}
