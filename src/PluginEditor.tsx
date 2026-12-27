import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { Dialog } from './Dialog';
import { useLanguage } from './i18n';
import { downloadFile, kindLabel, type Kind, type Transport } from './model';
import { transports } from './connection';
import { extensionCategories, readExtension, type InstalledExtension } from './extensions';
import { compareVersion } from './pluginLifecycle';
import { pluginToolRequest, previewPlugin, runPluginTool } from './desktopPluginTools';
import './pluginReview.css';

function inspectText(text: string) {
  if (new Blob([text]).size > 1024 * 1024) return { error:'文件过大，请选择不超过 1 MiB 的插件清单。' } as const;
  try {
    const parsed = readExtension(JSON.parse(text));
    if (parsed.manifest) return { manifest:parsed.manifest } as const;
    return { error:'参数或命令无效，请检查以下字段。', issues:parsed.issues } as const;
  } catch { return { error:'清单格式错误，请检查标点、引号和括号。' } as const; }
}

export function PluginEditor({ entries, editId, close, review }: {
  entries: InstalledExtension[]; editId?: string; close: () => void; review: (manifest: unknown) => boolean;
}) {
  const { t } = useLanguage();
  const [vendor, setVendor] = useState('');
  const [model, setModel] = useState('');
  const [kind, setKind] = useState<Kind>('generic');
  const [transport, setTransport] = useState<Transport>('USB');
  const [initial] = useState(() => editId ? JSON.stringify(entries.find(e => e.manifest.id === editId)?.manifest, null, 2) ?? '' : '');
  const [text, setText] = useState(initial);
  const [discarding, setDiscarding] = useState(false);
  const dirty = text !== initial;
  const requestClose = () => dirty ? setDiscarding(true) : close();
  const [input, setInput] = useState('1, 2, 3, 4');
  const [badName, setBadName] = useState(false);
  const [generated, setGenerated] = useState(false);
  const [result, setResult] = useState<ReturnType<typeof previewPlugin>>();
  const parsed = useMemo(() => text.trim() ? inspectText(text) : undefined, [text]);
  const manifest = parsed?.manifest;
  const installed = entries.find(e => e.manifest.id === manifest?.id);
  const conflict = manifest && installed && compareVersion(manifest.version, installed.manifest.version) <= 0;
  const samples = input.trim().split(/\s*[,，]\s*|\s+/).map(token => token ? Number(token) : NaN);
  const valid = samples.length <= 1024 && samples.every(Number.isFinite);

  function generate() {
    const proposal = pluginToolRequest.safeParse({ type:'pluginTool', action:'bundle', vendor, model, kind, transport });
    setBadName(!proposal.success);
    if (!proposal.success) return;
    const bundle = runPluginTool(proposal.data, entries);
    if (!bundle.ok || !('manifest' in bundle)) return;
    setText(JSON.stringify(bundle.manifest, null, 2));
    setGenerated(true);
    setResult(undefined);
  }

  return <Dialog title={t(editId ? '编辑清单' : '开发插件')} close={requestClose} className="plugin-editor">
    <div className="plugin-summary" data-exit-draft={dirty ? 'dirty' : undefined}>
      {!editId && !generated && !text && <>
        <p>{t('输入仪器信息，生成命令库、面板、控件和工作流节点。')}</p>
        <div className="plugin-bundle">
          <label>{t('品牌')}<input maxLength={80} value={vendor} onChange={e => setVendor(e.target.value)}/></label>
          <label>{t('型号')}<input maxLength={80} value={model} onChange={e => setModel(e.target.value)}/></label>
          <label>{t('仪器类别')}<select value={kind} onChange={e => setKind(e.target.value as Kind)}>
            {Object.entries(kindLabel).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
          </select></label>
          <label>{t('接口')}<select value={transport} onChange={e => setTransport(e.target.value as Transport)}>
            {transports.map(key => <option key={key}>{key}</option>)}
          </select></label>
        </div>
        <button className="button" type="button" disabled={!vendor.trim() || !model.trim()} onClick={generate}>{t('生成组合模板')}</button>
        {badName && <p role="alert" className="form-error">{t('品牌和型号不能包含逗号或控制字符。')}</p>}
      </>}
      {generated && <p>{t('组合插件已生成。请按手册核对命令并同步修改两处公式。')}</p>}
      <label>{t('插件清单 JSON')}
        <textarea className="mono" rows={12} spellCheck={false} value={text}
          onChange={e => {setText(e.target.value);setResult(undefined);}}/>
      </label>
      {parsed?.error && <div className="form-error" role="alert">{t(parsed.error)}
        {parsed.issues?.map(({path,code},i) => <div className="mono" key={i}>{path} · {code}</div>)}
      </div>}
      {manifest && <>
        <code>{manifest.id} · v{manifest.version}</code>
        {conflict && <p role="alert">{t('升级前请提高版本号。')}</p>}
        <p>{t('未连接仪器。试算使用下方数据，面板只显示清单内样例。')}</p>
        <div className="plugin-controls">
          <label>{t('试算输入（以逗号分隔）')}
            <input className="mono" value={input} maxLength={8192} onChange={e => {setInput(e.target.value);setResult(undefined);}}/>
          </label>
          <button type="button" className="button" disabled={!valid}
            onClick={() => setResult(previewPlugin(manifest, samples))}>{t('离线试运行')}</button>
        </div>
        {!valid && <p role="alert">{t('请输入 1 至 1024 个有限数字。')}</p>}
        {result && <div className="plugin-changes" role="status">
          <strong>{t(result.ok ? '离线检查完成' : '试运行未通过，请检查样本或公式。')}</strong>
          {result.results.map(item => <section key={item.id}>
            <strong>{t(extensionCategories[item.type].label)} · {item.name}</strong>
            {item.mode === 'calculated' ? <output>{item.result.map(x => Number(x.toPrecision(8))).join(', ')}</output>
              : item.mode === 'examples' ? item.actions.map((a,i) => <code key={i}>{a.command} → {a.reply || t('未提供应答样例')}</code>)
              : item.mode === 'failed' ? <div className="form-error">{item.path} · {t('样例计算失败，请检查输入或公式。')}</div>
              : <p>{t('该项仅检查配置')}</p>}
          </section>)}
        </div>}
      </>}
    </div>
    <div className="modal-actions">
      <button className="button" type="button" onClick={requestClose}>{t('关闭')}</button>
      <button className="button" type="button" disabled={!manifest}
        onClick={() => manifest && downloadFile(manifest.id+'.json', JSON.stringify(manifest,null,2)+'\n', 'application/json;charset=utf-8')}>
        <Download size={14}/>{t('导出清单')}
      </button>
      <button type="button" className="button primary" disabled={!manifest || conflict || result?.ok===false}
        onClick={() => manifest && review(manifest)}>{t('预览权限和变更')}</button>
    </div>
    {discarding && <Dialog title={t('放弃修改')} close={() => setDiscarding(false)}>
      <p>{t('关闭后会丢失未导出或未安装的清单。')}</p>
      <div className="modal-actions">
        <button type="button" className="button" onClick={() => setDiscarding(false)}>{t('保留当前清单')}</button>
        <button type="button" className="button" onClick={close}>{t('放弃修改')}</button>
      </div>
    </Dialog>}
  </Dialog>;
}
