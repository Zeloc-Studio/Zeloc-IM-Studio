import { brandLabel, brandSearch } from './brandNames';
import { ResourceHub } from './ResourceHubView';
import { instrumentIdentityDetails } from './instrumentIdentity';
import { physicalKey, endpointKey, type KnownUnit } from './resourceHub';
import { useStored } from './storage';
import type { InstrumentConnectionView } from './useInstrumentSessions';
import { ModelCapabilityInfo, useModelCapabilities } from './ModelCapabilityInfo';
import { useCatalog } from './CatalogContext';
import { devicePluginProfile } from './catalog';
import { capabilitiesFor, indexModelCapabilities } from './modelCapabilities';
import { useLanguage } from './i18n';
import type { MessageKey, UiMessage } from './i18n';
import { useRef, useState } from 'react';
import { PluginEditor } from './PluginEditor';
import { PluginContents, PluginReviewDialog } from './PluginReviewDialog';
import { analysisExample, compareVersion, type PluginReview } from './pluginLifecycle';
import { ArrowUpRight, BookOpen, Calculator, Cable, Download, Plus, Puzzle, Radio, Settings2, Trash2, Upload } from 'lucide-react';
import { Dialog } from './Dialog';
import { finishBeforeExit } from './DesktopLifecycle';
import { InterfaceTag } from './InstrumentPanel';
import { BrandLogo } from './BrandLogo';
import { BrandMarquee } from './BrandMarquee';
import type { BrandMarqueeOptions } from './useBrandMarquee';
import { downloadFile } from './model';
import type { Device, Kind } from './model';
import { extensionCategories, extensionContributions, extensionExample, extensionKinds, instrumentTools } from './extensions';
import type { ExtensionCategory, ExtensionItem, InstalledExtension, InstrumentTool } from './extensions';

const managementKindLabels: Record<Kind, MessageKey> = {
  dmm: '数字万用表',
  supply: '电源',
  scope: '示波器',
  generator: '信号源',
  generic: '通用仪器',
};

export function DeviceLibrary({ sessionView, simulation, recent, usage, preset, devices, brandMarquee, add, open, openCatalog, edit, remove }: {
  sessionView:(device:Device)=>InstrumentConnectionView|undefined; simulation:boolean;
  recent:Record<string,KnownUnit>; usage:(id:string)=>string[];
  preset:(config:import('./model').ConnectionConfig,d?:Device)=>void;
  devices: Device[]; add: (kind?: Kind) => void; open: (id: string) => void;
  brandMarquee: BrandMarqueeOptions;
  openCatalog: (kind?: Kind) => void; edit: (device: Device) => void; remove: (device: Device) => void;
}) {
  const { t } = useLanguage();
  const { profiles } = useCatalog();
  const capabilities = useModelCapabilities();
  const [selectedKind, setSelectedKind] = useState<Kind>();
  const [search,setSearch]=useState('');
  const [tab,setTab]=useState('saved');
  const [aliases,setAliases]=useStored<Record<string,string>>('hub.aliases',()=>({}),raw=>
    Object.fromEntries(Object.entries(raw && typeof raw==='object'?raw:{}).filter(([,v])=>typeof v==='string')));
  const identity=(d:Device)=>sessionView(d)?.identity || (recent[d.id]?.address===d.address?recent[d.id]?.identity:undefined);
  const shown=devices.filter(d=>(!selectedKind||d.kind===selectedKind)
    && (tab!=='recent'||recent[d.id]) && (tab!=='offline'||sessionView(d)?.status!=='connected')
    && [aliases[d.id],d.vendor,d.model,d.address,identity(d),d.iviLogicalName,brandSearch(d.vendor)].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  if(tab==='recent') shown.sort((a,b)=>recent[b.id].at-recent[a.id].at);
  const categories = Object.entries(managementKindLabels) as [Kind, MessageKey][];
  return (
    <section className="library-page">
      <div className="page-heading centered-page-heading"><div><h1>{t('管理')}</h1><p>{t('在仪器卡片里编辑连接。想查某个型号的命令，可打开仪器命令库。')}</p></div>
        <BrandMarquee {...brandMarquee} />
        <div className="heading-actions"><button className="button" onClick={() => openCatalog(selectedKind)}><BookOpen size={16} />{t('仪器命令库')}</button>
          <button className="button primary" onClick={() => add(selectedKind)}><Plus size={16} />{t('添加仪器')}</button></div>
      </div>
      <nav className="device-kind-tabs hub-nav" aria-label={t('仪器资源中心')}>
        {([['saved','已添加仪器'],['discover','发现与驱动'],['recent','最近连接'],['offline','实机离线']] as const).map(([id,label])=>
          <button key={id} aria-pressed={tab===id} onClick={()=>setTab(id)}>{t(label)}</button>)}
        {tab!=='discover' && <label className="search"><input type="search" placeholder={t('查找别名、型号、序列号或地址')} aria-label={t('查找别名、型号、序列号或地址')} value={search} onChange={e=>setSearch(e.target.value)}/></label>}
      </nav>
      {tab==='discover'?<ResourceHub key={String(simulation)} devices={devices} open={open} preset={preset} sessionView={sessionView}
        simulation={simulation} recent={recent}/>:<>
      <nav className="device-kind-tabs"  aria-label={t('仪器分类')}>
        <button type="button" aria-pressed={!selectedKind} onClick={() => setSelectedKind(undefined)}>
          {t('全部仪器')} <span>{devices.length}</span>
        </button>
        {categories.map(([kind, label]) => <button type="button" key={kind}
          aria-pressed={selectedKind === kind} onClick={() => setSelectedKind(kind)}>
          {t(label)} <span>{devices.filter((device) => device.kind === kind).length}</span>
        </button>)}
      </nav>
      {shown.length === 0 ? <div className="empty-card"><Radio size={24} /><h2>{t('当前分类暂无仪器')}</h2></div>
        : <div className="device-library">
        {shown.map((device) => {
          const plugin = devicePluginProfile(device, profiles);
          const v=sessionView(device), idn=identity(device);
          const {serial,firmware}=instrumentIdentityDetails(idn,device);
          const key=physicalKey(device,idn), ep=endpointKey(device);
          const repeats=devices.filter(d=>d.id!==device.id && (ep&&ep===endpointKey(d)||key&&key===physicalKey(d,identity(d))));
          const linked=usage(device.id);
          const last=recent[device.id];
          return (
          <article className="library-card" key={device.id}>
            <div className="library-device-title"><BrandLogo vendor={device.vendor} photo={device.photo} /><div><h2>{aliases[device.id] || device.model}</h2><p>{brandLabel(device.vendor)} {aliases[device.id]&&device.model} · {plugin?.categoryName ?? t(managementKindLabels[device.kind])}</p></div></div>
            <ModelCapabilityInfo compact info={capabilitiesFor(plugin ? indexModelCapabilities([plugin]) : capabilities, device)} />
            <div className="library-connection"><InterfaceTag transport={device.transport} /><span className="mono">{device.address}</span></div>
            <div className="hub-line">
              <b>{simulation?t('模拟环境'):t(v?.label??'仪器未连接')}</b>
              {v?.workflowBusy&&<strong>{t('工作流使用中')}</strong>}
              {!simulation && v && !v.workflowBusy && <button className="text-button" disabled={['disconnecting','connecting','inUse'].includes(v.status)}
                onClick={v.status==='connected'||v.status==='reconnecting'?v.disconnect:v.connect}>{t(v.status==='connected'||v.status==='reconnecting'?'断开':'连接仪器')}</button>}
            </div>
            {(serial||firmware)&&<small>{!v?.identity && t('上次连接')+' · '}{t('序列号')} {serial||'—'} · {t('固件版本')} {firmware||'—'}</small>}
            {!!repeats.length && <p className="hub-alert">{t('可能重复的档案')} · {repeats.map(d=>d.model+' '+d.address).join(' / ')}</p>}
            {!!v?.error&&<p className="hub-alert">{v.error}</p>}
            <details className="hub-info"><summary>{t('别名与使用情况')}</summary>
              <label>{t('仪器别名')} <input maxLength={48} placeholder={device.model} value={aliases[device.id]??''}
                onChange={e=>setAliases({...aliases,[device.id]:e.target.value})}/></label>
              <p>{t('工作台')} · {linked.join(' / ')||'—'}</p>
              <p>{t('上次连接')} · {last?new Date(last.at).toLocaleString()+' · '+last.address:'—'}</p>
              <p>{device.iviLogicalName||'SCPI'} · {v?.resource??device.address}</p>
            </details>
            <div className="card-actions">
              <button className="button" type="button" onClick={() => edit(device)}>{t('编辑档案')}</button>
              <button className="text-button" type="button" onClick={() => open(device.id)}>{t('打开面板')}<ArrowUpRight size={14} /></button>
              <button className="button icon-button sidebar-delete" type="button" title={t('删除仪器')}
                aria-label={t('删除仪器 {name}', { name: device.model })} aria-haspopup="dialog"
                onClick={() => remove(device)}><Trash2 size={14} /></button>
            </div>
          </article>
          );
        })}
      </div>}</>}
    </section>
  );
}

export function ExtensionLibrary({ extensions, notice, review, confirmReview, dismissReview, importExtension, invalidJson, setEnabled, remove, clearNotice,
  disabledTools, removedTools, setToolEnabled, setToolInstalled, openTool, useExtension, rename }: {
  extensions: InstalledExtension[]; notice?: { entry: UiMessage; error?: boolean };
  importExtension: (data: unknown, rollback?: boolean) => boolean; invalidJson: () => void;
  review?: PluginReview; confirmReview: () => ExtensionCategory | undefined; dismissReview: () => void;
  setEnabled: (id: string, enabled: boolean) => void;
  remove: (id: string) => void; clearNotice: () => void;
  disabledTools: InstrumentTool[]; removedTools: InstrumentTool[];
  setToolEnabled: (id: InstrumentTool, enabled: boolean) => void;
  setToolInstalled: (id: InstrumentTool, installed: boolean) => void;
  openTool: (id: InstrumentTool) => void;
  useExtension: (entry: ExtensionItem) => void;
  rename: (id: string, name: string) => void;
}) {
  const { t, localized } = useLanguage();
  const input = useRef<HTMLInputElement>(null);
  const [category, setCategory] = useState<ExtensionCategory>('widget');
  const [tooLarge, setTooLarge] = useState(false);
  const [editor, setEditor] = useState<{id?:string}>();
  const [configuring, setConfiguring] = useState<string>();
  const [deleteTarget, setDeleteTarget] = useState<{ type: 'builtin'; id: InstrumentTool } | { type: 'extension'; id: string }>();
  const installedTools = instrumentTools.filter(({ id }) => !removedTools.includes(id));
  const packages = extensions.map((entry) => ({ ...entry, items: extensionContributions(entry.manifest) }));
  const byCategory = packages.flatMap(({ manifest, enabled, items }) => {
    const matching = items.filter(({ contribution }) => contribution.type === category);
    return matching.length ? [{ manifest, enabled, items: matching }] : [];
  });
  const configured = extensions.find(({ manifest }) => manifest.id === configuring);
  const configuredTool = installedTools.find(({ id }) => id === configuring);
  const deleteTool = deleteTarget?.type === 'builtin' ? installedTools.find(({ id }) => id === deleteTarget.id) : undefined;
  const deleteExtension = deleteTarget?.type === 'extension' ? extensions.find(({ manifest }) => manifest.id === deleteTarget.id) : undefined;
  const deleteName = deleteTool ? t(deleteTool.name) : deleteExtension?.manifest.name;
  function extensionButton(item: ExtensionItem, enabled: boolean, labelled = false) {
    const type = item.contribution.type;
    const Icon = type === 'widget' || type === 'workflow' ? Plus : ArrowUpRight;
    const label = t(type === 'widget' ? '添加到工作台' : type === 'workflow' ? '添加到工作流'
      : type === 'panel' ? '打开面板' : '打开命令库');
    return <button className="button" key={item.id} type="button" disabled={!enabled} aria-label={labelled ? label + ' · ' + item.name : undefined}
      onClick={() => useExtension(item)}><Icon size={14} />{label}</button>;
  }
  return (
    <section className="library-page extension-page">
      {editor && <PluginEditor entries={extensions} editId={editor.id} close={() => setEditor(undefined)} review={importExtension} />}
      {review && <PluginReviewDialog review={review} close={dismissReview} confirm={() => {
        const installed = confirmReview();
        if (installed) { setCategory(installed); setEditor(undefined); }
      }} />}
      <div className="page-heading"><div><h1>{t('已安装插件')}</h1></div></div>
      {installedTools.length === 0 && extensions.length === 0 && <p className="inline-note">{t('暂无可用插件。')}</p>}
      <div className="installed-extensions">
        {installedTools.map(({ id, name, description }) => {
          const Icon = id === 'scanner' ? Cable : Calculator;
          const enabled = !disabledTools.includes(id);
          return <article className="panel installed-extension" key={id}>
            <Icon size={19} className="installed-extension-icon" />
            <div><h2>{t(name)}</h2><p>{t(description)}</p></div>
            <div className="installed-extension-actions">
              <button className="button" type="button" disabled={!enabled} onClick={() => openTool(id)}><ArrowUpRight size={14} />{t('打开插件')}</button>
              <button className="icon-button" type="button" title={t('配置插件')} aria-label={t('配置插件') + ' · ' + t(name)}
                onClick={() => setConfiguring(id)}><Settings2 size={15} /></button>
              <button className="text-button" type="button" aria-haspopup="dialog" aria-label={t('删除插件 {name}', { name: t(name) })}
                onClick={() => setDeleteTarget({ type: 'builtin', id })}><Trash2 size={14} />{t('删除插件')}</button>
            </div>
          </article>;
        })}
        {packages.map(({ manifest, enabled, items }) => {
          const legacy = manifest.schema === 'labdeck.extension/v2';
          const categoryLabels = [...new Set(items.map(({ contribution }) => t(extensionCategories[contribution.type].label)))];
          return <article className="panel installed-extension" key={manifest.id}>
            <Puzzle size={19} className="installed-extension-icon" />
            <div><h2>{manifest.name} · v{manifest.version}</h2><p>{manifest.description || categoryLabels.join(' · ')}</p>
              {!legacy && items.map((item) => <div className="extension-route installed-extension-contribution" key={item.id}>
                <strong>{item.name}</strong>
                {extensionButton(item, enabled, true)}
              </div>)}
            </div>
            <div className="installed-extension-actions">
              {legacy && items.map((item) => extensionButton(item, enabled))}
              <button className="icon-button" type="button" title={t('配置插件')} aria-label={t('配置插件') + ' · ' + manifest.name}
                onClick={() => setConfiguring(manifest.id)}><Settings2 size={15} /></button>
              <button className="text-button" type="button" aria-haspopup="dialog" aria-label={t('删除插件 {name}', { name: manifest.name })}
                onClick={() => setDeleteTarget({ type: 'extension', id: manifest.id })}><Trash2 size={14} />{t('删除插件')}</button>
            </div>
          </article>;
        })}
      </div>
      <div className="page-heading extension-manager-heading"><div><h2>{t('插件管理')}</h2>
        <p>{t('扩展按贡献类型注册，并遵循 Zeloc I&M Studio 清单规范。')}</p></div>
        <div className="heading-actions">
          <button className="button" type="button" onClick={() => setEditor({})}><Puzzle size={16}/>{t('开发插件')}</button>
          <button className="button" onClick={() => downloadFile('labdeck-' + category + '-example.json', extensionExample(category), 'application/json;charset=utf-8')}>
            <Download size={16} />{t('下载扩展示例')}
          </button>
          <button className="button" onClick={() => downloadFile('analysis-example.json', JSON.stringify(analysisExample, null, 2), 'application/json;charset=utf-8')}>
            <Calculator size={16} />{t('下载算法示例')}
          </button>
          <button className="button primary" onClick={() => input.current?.click()}><Upload size={16} />{t('安装或升级插件')}</button>
        </div>
      </div>
      <input ref={input} type="file" accept=".json,application/json" className="sr-only" aria-label={t('选择扩展文件')}
        onChange={async (event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (!file) return;
          clearNotice();
          setTooLarge(file.size > 1024 * 1024);
          if (file.size > 1024 * 1024) return;
          try {
            await finishBeforeExit(file.text().then(contents => importExtension(JSON.parse(contents.replace(/^\uFEFF/, '')))));
          } catch { invalidJson(); }
        }} />
      {tooLarge && <p role="alert" className="form-error">{t('文件过大，请选择不超过 1 MiB 的插件清单。')}</p>}
      {notice && <div className={'inline-note' + (notice.error ? ' form-error' : '')} role={notice.error ? 'alert' : 'status'}>
        <span>{localized(notice.entry)}</span>
        <button className="icon-button" aria-label={t('关闭提示')} onClick={clearNotice}>×</button>
      </div>}
      <div className="extension-layout">
        <nav className="panel extension-categories" aria-label={t('扩展类型')}>
          {extensionKinds.map((type) => <button key={type} aria-current={category === type ? 'page' : undefined}
            onClick={() => setCategory(type)}>
            <strong>{t(extensionCategories[type].label)}</strong>
            <small>{t(extensionCategories[type].destination)}</small>
          </button>)}
        </nav>
        <section className="extension-details" aria-label={t(extensionCategories[category].label)}>
          <div className="panel extension-rules">
            <div><h2>{t(extensionCategories[category].label)}</h2>
              <p>{t(extensionCategories[category].description)}</p>
            </div>
            <strong className="extension-contract mono">Zeloc I&M Studio Extension · v2 / v3</strong>
          </div>
          {category === 'instrument' && <div className="extension-list">
            <h3 className="extension-list-heading">{t('内置工具')}</h3>
            {instrumentTools.map(({ id, name }) => {
              const enabled = !disabledTools.includes(id);
              return <div className="panel extension-card extension-card-head" key={id}><strong>{t(name)}</strong>
                {removedTools.includes(id) ? <button className="button" type="button" onClick={() => setToolInstalled(id, true)}>
                  {t('恢复插件')}</button> : <label className="extension-toggle"><input type="checkbox" checked={enabled}
                  aria-label={t(name) + ' · ' + t('启用插件')} onChange={(event) => setToolEnabled(id, event.target.checked)} />
                  {t(enabled ? '已启用' : '未启用')}</label>}
              </div>;
            })}
          </div>}
          <h3 className="extension-list-heading">{t('已安装扩展')} <span>{byCategory.length}</span></h3>
          {byCategory.length === 0
            ? <div className="panel extension-empty"><Puzzle size={23} /><span>{t('此类型暂无扩展。下载示例清单可开始编写。')}</span></div>
            : <div className="extension-list">{byCategory.map(({ manifest, enabled, items }) => {
              const legacy = manifest.schema === 'labdeck.extension/v2';
              return <article key={manifest.id} className="panel extension-card">
                <div className="extension-card-head"><div><h2>{manifest.name}</h2>
                  <p>{manifest.id} · v{manifest.version}</p></div>
                  <label className="extension-toggle"><input type="checkbox" aria-label={manifest.name + ' · ' + t(enabled ? '已启用' : '未启用')} checked={enabled}
                    onChange={(event) => setEnabled(manifest.id, event.target.checked)} />{t(enabled ? '已启用' : '未启用')}</label>
                </div>
                <p>{manifest.description}</p>
                {items.map((item) => <div className="extension-route" key={item.id}>
                  <span>{legacy ? t('使用入口') : item.name}</span>
                  <strong>{t(extensionCategories[item.contribution.type].destination)}</strong>
                </div>)}
                <div className="card-actions"><button className="text-button" onClick={() => downloadFile(manifest.id + '.json',
                  JSON.stringify(manifest, null, 2) + '\n', 'application/json;charset=utf-8')}>
                  <Download size={14} />{t('导出清单')}</button>
                  <button className="text-button" type="button" aria-haspopup="dialog"
                    onClick={() => setDeleteTarget({ type: 'extension', id: manifest.id })}><Trash2 size={14} />{t('删除插件')}</button>
                </div>
              </article>;
            })}</div>}
        </section>
      </div>
      {(configured || configuredTool) && <Dialog title={t('配置插件') + ' · ' + (configuredTool ? t(configuredTool.name) : configured?.manifest.name)}
        close={() => setConfiguring(undefined)}>
        <form className="extension-config-fields" onSubmit={(event) => {
          event.preventDefault();
          const name = new FormData(event.currentTarget).get('name');
          if (configured && typeof name === 'string' && name.trim()) rename(configured.manifest.id, name.trim());
          setConfiguring(undefined);
        }}>
          <label className="extension-toggle"><input type="checkbox"
            checked={configuredTool ? !disabledTools.includes(configuredTool.id) : configured?.enabled ?? false}
            onChange={(event) => {
              if (configuredTool) setToolEnabled(configuredTool.id, event.target.checked);
              else if (configured) setEnabled(configured.manifest.id, event.target.checked);
            }} />{t('启用插件')}</label>
          {configured && <div className="tool-fields"><label>{t('插件名称')}<input name="name" type="text" required
            maxLength={80} defaultValue={configured.manifest.name} /></label></div>}
          {configured && <>
            <div className="plugin-controls">
              <button type="button" className="button" onClick={() => {
                setConfiguring(undefined);
                setEditor({id:configured.manifest.id});
              }}>{t('编辑清单')}</button>
              <button type="button" className="button" onClick={() => downloadFile(configured.manifest.id + '.json',
                JSON.stringify(configured.manifest, null, 2), 'application/json;charset=utf-8')}><Download size={14}/>{t('导出插件')}</button>
              {configured.previous && <button type="button" className="button" onClick={() => {
                if (importExtension(configured.previous, true)) setConfiguring(undefined);
              }}>{t(compareVersion(configured.previous.version, configured.manifest.version) < 0 ? '回退至 {version}' : '切回 {version}',
                { version: configured.previous.version })}</button>}
            </div>
            <details className="plugin-scope"><summary>{t('插件权限')}</summary><PluginContents manifest={configured.manifest} /></details>
          </>}
          <div className="modal-actions"><button type="submit" className="button primary">{t(configured ? '应用设置' : '关闭')}</button></div>
        </form>
      </Dialog>}
      {deleteTarget && deleteName && <Dialog title={t('删除插件 {name}', { name: deleteName })} close={() => setDeleteTarget(undefined)}>
        <p>{t(deleteTool ? '删除后可在「设备仪器 → 内置工具」恢复此插件。' : '删除此插件及其本地回退副本，已添加的控件和节点会保留。')}</p>
        <div className="modal-actions">
          <button className="button" type="button" onClick={() => setDeleteTarget(undefined)}>{t('取消')}</button>
          <button className="button danger-button" type="button" onClick={() => {
            if (deleteTarget.type === 'builtin') {
              setToolInstalled(deleteTarget.id, false);
              setCategory('instrument');
            } else remove(deleteTarget.id);
            setDeleteTarget(undefined);
          }}>{t('确认删除')}</button>
        </div>
      </Dialog>}
    </section>
  );
}
