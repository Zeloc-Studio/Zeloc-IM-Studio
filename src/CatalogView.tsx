import { ModelCapabilityInfo, useModelCapabilities } from './ModelCapabilityInfo';
import { indexModelCapabilities } from './modelCapabilities';
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy, FilePlus2, Plus, Search, Upload } from 'lucide-react';
import { catalogModelKey, catalogSourceFilters, catalogSourceGroup, catalogSources,
  catalogVendorKey, normalizeModel, pluginCategories, pluginCategoryKey } from './catalog';
import type { CatalogProfile } from './catalog';
import { CatalogEditor } from './CatalogEditor';
import { useCatalog } from './CatalogContext';
import { finishBeforeExit } from './DesktopLifecycle';
import { useLanguage } from './i18n';
import type { MessageKey } from './i18n';
import { kindLabel } from './model';
import type { Kind } from './model';
import { browserProfiles, modelChoices, browseCommands, listingKind, hasCommand, type ModelChoice } from './catalogBrowser';
import { reviewedInfo } from './reviewedCatalog';
import { CommandTemplate } from './CommandTemplate';
import { VendorSdkView } from './VendorSdkView';
import { commandSection, commandVariants } from './catalogPresentation';
import { isBundledReference } from './modelReferences';

const PAGE_SIZE = 40;
const connectionFields: Partial<Record<string, MessageKey>> = {
  port: '接口或端口',
  baudrate: '串口波特率',
  driver: '驱动标识',
  subdriver: '子驱动标识',
  eol: '发送结束符',
  rxeol: '接收结束符',
  notes: '型号说明',
  optional: '选配接口',
};
const commandHelp: Partial<Record<string, MessageKey>> = {
  '*IDN?': '读取品牌、型号等身份信息。',
  '*OPC?': '等待前面的操作完成后返回结果。',
  'SYST:ERR?': '读取仪器报告的错误。',
  'READ?': '触发测量并返回读数。',
  'FETCH?': '读取仪器已采集的数据。',
  'FUNC?': '读取当前测量功能。',
  'MEAS:VOLT:DC?': '执行直流电压测量并返回读数。',
  'MEAS:CURR:DC?': '执行直流电流测量并返回读数。',
};

export function CatalogView({ profiles: scoped, target, initialKind, useProfile, loadCommand }: {
  profiles?: CatalogProfile[];
  target?: { kind: Kind; model: string; vendor: string };
  initialKind?: Kind;
  useProfile?: (profile: CatalogProfile, alias: number) => void;
  loadCommand?: (command: string) => void;
}) {
  const { t } = useLanguage();
  const { profiles: allProfiles, localReferences, importLocalReferences, clearLocalReferences } = useCatalog();
  const capabilities = useModelCapabilities();
  const manageReferences = Boolean(useProfile) && !scoped;
  const profiles = useMemo(() => scoped ?? browserProfiles(allProfiles, localReferences), [scoped, allProfiles, localReferences]);
  const [tab, setTab] = useState<'models' | 'tools'>('models');
  const [reverse, setReverse] = useState('');
  const [visible, setVisible] = useState(40);
  const filter = reverse.trim().toLowerCase();
  const [editor, setEditor] = useState<CatalogProfile | 'new'>();
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<keyof typeof catalogSourceFilters | ''>('');
  const [kind, setKind] = useState<Kind | ''>(initialKind ?? '');
  const categories = useMemo(() => pluginCategories(profiles), [profiles]);
  const [category, setCategory] = useState('');
  const group = categories.get(category);
  const [selection, setSelection] = useState('');
  const [commandQuery, setCommandQuery] = useState('');
  const [section, setSection] = useState('');
  const [commandType, setCommandType] = useState('');
  const [page, setPage] = useState(0);
  const [clipboard, setClipboard] = useState<{ command: string; success: boolean }>();
  const [importing, setImporting] = useState(false);
  const [referenceStatus, setReferenceStatus] = useState<MessageKey>();
  const targetKey = target && catalogModelKey(target);
  const choices = useMemo(() => modelChoices(profiles, targetKey), [profiles, targetKey]);
  const matches = useMemo(() => {
    const words = query.normalize('NFKC').trim().toLowerCase().split(/\s+/).filter(Boolean)
      .map(word => ({ word, vendor: catalogVendorKey(word), model: normalizeModel(word) }));
    const results = choices.filter(item => {
      const { profile, searchable, vendorKey, modelSearch } = item;
      return (!source || source === catalogSourceGroup(profile.source)) && (group ? pluginCategoryKey(profile) === category : !kind || kind === profile.kind)
        && words.every(({ word, vendor, model }) => searchable.includes(word) || !!vendor && vendorKey === vendor
          || model.length >= 3 && modelSearch.includes(model)) && hasCommand(item, filter);
    });
    if (!scoped) {
      const value = normalizeModel(query.trim());
      const rank = (item: typeof results[number]) => Number(item.modelSearch === value && !!value) * 4
        + Number([...item.profiles].some(p => p.commands.length)) * 2 + Number(listingKind(item.profile) !== 'series');
      results.sort((a, b) => rank(b) - rank(a));
    }
    return results;
  }, [choices, query, source, kind, scoped, category, group, filter]);
  const choice = matches.find(item => item.id === selection) ?? matches[0];
  const profile = choice?.profile;
  const referenceOnly = profile && (profile.source === 'local' || profile.source === 'reference');
  const seriesCount = useMemo(() => matches.filter(({ profile }) => listingKind(profile) === 'series').length, [matches]);
  const commandRows = useMemo(() => {
    if (!choice) return [];
    return browseCommands(choice).map(row => {
      const help = commandHelp[row.key];
      const label = row.caption || (help ? t(help) : '');
      const section = commandSection(row.command);
      const variants = commandVariants(row.rows);
      const searchable = [t(section), label, ...variants.flatMap(r =>
        [r.command, r.label, r.parameters, r.response, ...r.responses])].join(' ').toLowerCase();
      return { ...row, label, searchable, section, variants };
    });
  }, [choice, t]);
  const sections = useMemo(() => [...new Set(commandRows.map(row => row.section))], [commandRows]);
  const commands = useMemo(() => {
    const search = commandQuery.trim().toLowerCase();
    return commandRows.filter(({ searchable, isQuery, status, section: group, variants, formatsDiffer, repliesDiffer }) =>
      (!section || group === section) &&
      (!commandType || (commandType === 'template' ? status === 'template' :
        commandType === 'multi' ? variants.length > 1 :
        commandType === 'diff' ? formatsDiffer || repliesDiffer : isQuery === (commandType === 'query')))
      && searchable.includes(search) && searchable.includes(filter));
  }, [commandRows, commandQuery, commandType, section, filter]);
  const finalPage = Math.max(0, Math.ceil(commands.length / PAGE_SIZE) - 1);
  const currentPage = Math.min(page, finalPage);
  const connection = Object.entries(profile?.connection ?? {}).filter(([key, values]) => connectionFields[key] && values.some(Boolean));
  const modelInfo = (item: ModelChoice) => {
    const info = (pluginCategoryKey(item.profile) ? indexModelCapabilities([item.profile]) : capabilities).get(item.modelKey);
    return info && item === choice ? { ...info, count: commandRows.length } : info;
  };
  const queries = commandRows.filter(item => item.isQuery).length;

  function resetCommands() {
    setVisible(40); setPage(0); setCommandQuery(''); setCommandType(''); setSection(''); setClipboard(undefined);
  }

  async function importReference(file: File) {
    setImporting(true);
    setReferenceStatus(undefined);
    try {
      const result = await finishBeforeExit(importLocalReferences(file));
      const messages = {
        imported: '已导入本地命令索引。',
        tooLarge: '索引文件太大。',
        invalid: '无法识别命令索引。请选择有效的命令索引 JSON 文件。',
        unreadable: '无法读取该索引文件。',
        storage: '无法保存本地命令索引，请检查应用存储空间。',
      } as const;
      setReferenceStatus(messages[result]);
      if (result === 'imported') {
        setSource(''); setQuery(''); setKind(''); setCategory(''); setSelection(''); setReverse(''); setTab('models'); resetCommands();
      }
    } finally {
      setImporting(false);
    }
  }

  async function chooseCommand(command: string) {
    if (loadCommand) {
      loadCommand(command);
      return;
    }
    try {
      await navigator.clipboard.writeText(command);
      setClipboard({ command, success: true });
    } catch {
      setClipboard({ command, success: false });
    }
  }

  if (editor) return <CatalogEditor profile={editor === 'new' ? undefined : editor}
    cancel={() => setEditor(undefined)} done={(id) => {
      setEditor(undefined); setTab('models'); setCategory(''); setReverse(''); setQuery(''); setSource(''); setKind(''); setSelection(id + '/-1');
      resetCommands();
    }} />;

  return (
    <div className="catalog-content instrument-catalog">
      {!scoped && <div className="catalog-toolbar">
        <nav className="library-tabs">
          {([['models', '命令检索'], ['tools', '厂商 Python 库']] as const).map(([key, title]) =>
            <button key={key} className="button" aria-pressed={tab === key} onClick={() => setTab(key)}>{t(title)}</button>)}
        </nav>
        {useProfile && <button className="button" type="button" onClick={() => setEditor('new')}><Plus size={15} />{t('新建仪器定义')}</button>}
      </div>}
      {tab === 'tools' ? <VendorSdkView /> : <>
      {!scoped && (
        <section className="catalog-section">
          <div className="tool-fields">
            <label className="search"><Search size={15} /><input aria-label={t('搜索品牌或型号')} placeholder={t('搜索品牌或型号')} value={query} onChange={(event) => {
              setQuery(event.target.value); setSelection(''); resetCommands();
            }} /></label>
            <label className="search"><Search size={15} /><input aria-label={t('按命令反查型号')} placeholder={t('按命令反查型号')} value={reverse} onChange={event => {
              setReverse(event.target.value); setSelection(''); resetCommands();
            }} /></label>
            <label>{t('命令集')}<select value={source} onChange={(event) => {
              setSource(event.target.value as typeof source); setSelection(''); resetCommands();
            }}><option value="">{t('全部')}</option>{Object.entries(catalogSourceFilters)
              .map(([key, value]) => <option key={key} value={key}>{t(value)}</option>)}</select></label>
            <label>{t('仪器类别')}<select value={group ? category : kind} onChange={(event) => {
              const key = event.target.value;
              const plugin = categories.get(key);
              setCategory(plugin ? key : '');
              setKind(plugin?.kind ?? key as typeof kind);
              if (plugin && source && source !== 'extension') setSource('');
              setSelection(''); resetCommands();
            }}><option value="">{t('全部仪器')}</option>
              {Object.entries(kindLabel).map(([key, value]) => <option key={key} value={key}>{t(value)}</option>)}
              {categories.size > 0 && <optgroup label={t('插件仪器类别')}>
                {[...categories].map(([key, item]) => <option key={key} value={key}>{item.name} · {t(kindLabel[item.kind])}</option>)}
              </optgroup>}
            </select></label>
            <button className="button" onClick={() => {
              setQuery(''); setReverse(''); setCategory(''); setKind(''); setSource(''); setSelection(''); resetCommands();
            }}>{t('重置筛选')}</button>
          </div>
          {manageReferences && <details className="catalog-details">
            <summary>{t('本地命令索引')}</summary>
            <p className="catalog-help">{t('导入 JSON 文件可添加型号和命令。再次导入将替换上次导入的索引。')}</p>
            <div className="tool-fields">
              <label className="button file-button"><Upload size={14} />{t(importing ? '正在导入命令索引…' : '导入命令索引')}
                <input type="file" accept=".json,application/json" aria-label={t('导入命令索引')} disabled={importing} onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = '';
                  if (file) void importReference(file);
                }} />
              </label>
              {localReferences.length > 0 && <button type="button" className="button" disabled={importing} onClick={() => {
                if (clearLocalReferences()) {
                  setSelection(''); resetCommands();
                  setReferenceStatus('已清除本地命令索引。');
                } else setReferenceStatus('无法保存本地命令索引，请检查应用存储空间。');
              }}>{t('清除本地索引')}</button>}
            </div>
            {referenceStatus && <p role="status" className="catalog-help">{t(referenceStatus)}</p>}
          </details>}
        </section>
      )}
      {matches.length === 0 && <p className="catalog-help" role="status">{t('未找到匹配的仪器。请检查品牌、型号或重置筛选。')}</p>}
      <div className="library-browser" data-list={!scoped || matches.length > 1}>
      {(!scoped || matches.length > 1) && matches.length > 0 && <aside className="library-models">
        <p className="catalog-help" aria-live="polite">{t('当前显示 {models} 个型号或别名、{series} 个系列。', {
          models: matches.length - seriesCount, series: seriesCount,
        })}</p>
        <div className="library-list" key={query + filter + source + kind + category}>
          {matches.slice(0, Math.max(visible, matches.indexOf(choice) + 1)).map(item => {
            const series = listingKind(item.profile) === 'series';
            return <button key={item.id} type="button" aria-pressed={item === choice} onClick={() => {
              setSelection(item.id); setPage(0); setCommandQuery(''); setCommandType(''); setSection(''); setClipboard(undefined);
            }}>
              <strong>{item.title}</strong>
              <small>{item.profile.categoryName ?? t(kindLabel[item.profile.kind])} · {series ? t('系列') : t(catalogSources[item.profile.source])}
                {' · '}{t('{count} 条命令', { count: series || catalogSourceGroup(item.profile.source) !== 'builtin'
                  ? item.profile.commands.length : modelInfo(item)?.count ?? item.profile.commands.length })}</small>
            </button>;
          })}
          {visible < matches.length && <button className="button" onClick={() => setVisible(n => n + 40)}>{t('显示更多型号')}</button>}
        </div>
      </aside>}
      {profile && (
        <div className="library-detail" key={choice.id}>
          <section className="catalog-section">
            <div className="catalog-toolbar">
              <h3>{choice?.title ?? profile.name}</h3>
              <span className="catalog-help">{profile.categoryName ?? t(kindLabel[profile.kind])} · {t(catalogSources[profile.source])}</span>
            </div>
            {listingKind(profile) !== 'series' ? <ModelCapabilityInfo info={modelInfo(choice)} />
              : <p className="catalog-help">{t('系列命令仅供查阅，不自动匹配具体型号。')}</p>}
            <p className="catalog-help">{t('查询')} {queries}　{t('设置与操作')} {commandRows.length - queries}</p>
            {profile.aliases.length > 1 && <p className="catalog-help">{t('多个型号共用此命令集，部分命令仅适用于特定型号。')}</p>}
            {useProfile && !referenceOnly && <details className="catalog-details">
              <summary>{t('模拟试用与命令编辑')}</summary>
              <p className="catalog-help">{t('可按此型号添加模拟仪器。连接实机前，请在设备档案中填写接口和地址。')}</p>
              <div className="tool-fields">
                <button className="button" type="button" onClick={() => useProfile(profile, choice?.alias ?? -1)}>
                  <FilePlus2 size={16} />{t('从定义添加模拟仪器')}
                </button>
                {profile.source === 'user' && <button type="button" className="button" onClick={() => setEditor(profile)}>{t('编辑自建定义')}</button>}
              </div>
            </details>}
            {commandRows.length > 0 && <>
              <div className="tool-fields">
                <label className="search"><Search size={14} /><input aria-label={t('搜索功能、命令、参数或应答')} placeholder={t('搜索功能、命令、参数或应答')} value={commandQuery} onChange={(event) => {
                  setCommandQuery(event.target.value); setPage(0);
                }} /></label>
                <label>{t('功能分组')}<select value={section} onChange={event => {
                  setSection(event.target.value); setPage(0);
                }}>
                  <option value="">{t('全部功能')}</option>
                  {sections.map(name => <option key={name} value={name}>{t(name)}</option>)}
                </select></label>
                <label>{t('命令类型')}<select value={commandType} onChange={(event) => {
                  setCommandType(event.target.value); setPage(0);
                }}><option value="">{t('全部命令')}</option><option value="query">{t('查询')}</option><option value="write">{t('设置与操作')}</option>
                  <option value="template">{t('参数模板')}</option><option value="multi">{t('多种用法')}</option>
                  <option value="diff">{t('参数或应答有差异')}</option></select></label>
              </div>
              <p className="catalog-help">{t('匹配 {count} 条命令', { count: commands.length })}　{t('发送前请核对型号、固件、协议和参数。')}</p>
              {commands.length === 0 && <p className="catalog-help" role="status">{t('当前型号没有符合筛选条件的命令。')}</p>}
            </>}
            {commandRows.length === 0 && <p className="catalog-help">{t(isBundledReference(profile) || profile.referenceSource === 'scopehal'
              ? '此型号暂无文本命令。请按仪器手册配置接口，再进行连接诊断。'
              : profile.source === 'user' ? '此定义尚无命令。' : '此型号暂无可显示的文本命令。')}</p>}
            {commands.length > 0 && <div className="catalog-commands" key={currentPage + commandType + section + commandQuery + filter}>
              {commands.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map(({ key, command, label, isQuery, status, rows, variants, formatsDiffer, repliesDiffer, descriptionsDiffer }) => (
                <div className="catalog-command" key={key}>
                  <div>
                    <span className="catalog-command-title">
                      <code>{command}</code>
                      <small>{t(isQuery ? '查询' : '设置与操作')}</small>
                    </span>
                    {label && <small>{label}</small>}
                    {variants.length === 1 && <CommandFields entry={variants[0]} />}
                    {formatsDiffer && <strong>{t('参数或应答有差异')}</strong>}
                    {repliesDiffer && <strong>{t('模拟应答存在差异，请核对当前定义。')}</strong>}
                    {status !== 'reference' && <strong>{t(status === 'template' ? '参数模板 · 请先替换占位符'
                      : status === 'chain' ? '命令链片段 · 请核对完整执行顺序' : '仅供查阅 · 请对照仪器手册核对协议和完整语法')}</strong>}
                    {status === 'template' && reviewedInfo(rows[0].profile) && <CommandTemplate command={command}
                      parameters={[...new Set(rows.map(row => row.parameters).filter(Boolean))]} terminal={!!loadCommand} choose={chooseCommand} />}
                    {variants.length > 1 && <details className="catalog-evidence">
                      <summary>{t('对照 {count} 种用法', { count: variants.length })}{descriptionsDiffer && ' · ' + t('说明有差异')}</summary>
                      {variants.map((entry, i) => <div key={i}>
                        <small><code>{entry.command}</code>　{entry.label}</small>
                        <CommandFields entry={entry} />
                      </div>)}
                    </details>}
                  </div>
                  {status === 'template' && !loadCommand && <button className="button" type="button" onClick={() => void chooseCommand(command)}><Copy size={14} />{t('复制模板')}</button>}
                  {status === 'reference' && (!loadCommand || listingKind(profile) !== 'series') && <button className="button" type="button" onClick={() => void chooseCommand(command)} aria-label={t(loadCommand ? '填入终端' : '复制指令') + ' ' + command}>
                    <Copy size={14} />{t(loadCommand ? '填入终端' : '复制指令')}
                  </button>}
                </div>
              ))}
            </div>}
            {finalPage > 0 && <div className="catalog-pagination">
              <button className="button icon-button" aria-label={t('上一页')} disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={16} /></button>
              <span className="mono">{currentPage + 1} / {finalPage + 1}</span>
              <button className="button icon-button" aria-label={t('下一页')} disabled={currentPage === finalPage} onClick={() => setPage(currentPage + 1)}><ChevronRight size={16} /></button>
            </div>}
            {clipboard && <p className="catalog-help" role="status">{t(clipboard.success ? '已复制指令' : '无法自动复制，请手动复制这条命令。')} <code>{clipboard.command}</code></p>}
          </section>
          {connection.length > 0 && <details className="catalog-details">
            <summary>{t('接口与通讯参数')}</summary>
            <p className="catalog-help">{t('请在设备档案中配置实机地址、VISA 后端和 IVI 驱动。')}</p>
            <dl className="catalog-connection">{connection.map(([key, values]) =>
              <div key={key}><dt>{t(connectionFields[key]!)}</dt><dd>{values.filter(Boolean).join(' · ')}</dd></div>
            )}</dl>
          </details>}
        </div>
      )}
      </div>
      </>}
    </div>
  );
}

function CommandFields({ entry }: { entry: ReturnType<typeof commandVariants>[number] }) {
  const { t } = useLanguage();
  return <>
    {entry.parameters && <small><b>{t('命令参数')}</b>　{entry.parameters}</small>}
    {entry.response && <small><b>{t('返回格式')}</b>　{entry.response}</small>}
    {entry.responses.map(value => <small key={value}><b>{t('模拟应答')}</b>　{value}</small>)}
  </>;
}
