import { useState } from 'react';
import { DriverLink, driverSites, useDriverEnvironment } from './driverEnvironment';
import { useLanguage, type MessageKey } from './i18n';
import { iviClasses, iviClassLabels, iviClassesForKind } from './model';
import standards from './iviStandards.json';
import './ivi.css';

const components: [string, string, MessageKey][] = [
  ['base', 'IVI Shared Components 3.0.3', '基础组件，包含配置服务与 IVI-C 公共接口。使用经典 IVI 驱动时先检查此项。'],
  ['net', 'IVI.NET CS 3.1.1', '传统 IVI.NET 可配置设置组件。先安装基础组件，再按厂商要求选装。'],
  ['core', 'IVI.NET DriverCore 1.1.0', '新一代 .NET 驱动共享组件。仅在具体驱动要求时安装。'],
];
const groups = ['全部', '仪器类', '架构与术语', '语言与代际', '协议与接口'] as const;
function section(id: string) {
  return id.startsWith('IVI-4.') ? 1 : /^IVI-[35]\./.test(id) ? 2 : /^IVI( Driver|-20)/.test(id) ? 3 : 4;
}
const aliases: Record<string, string> = {
  'IVI-2014': 'IVI-C IVI-COM IVI.NET',
  'IVI Driver ANSI-C': 'IVI ANSI-C IVI-C',
  'IVI Driver Python': 'IVI-Python IVI Python',
  'IVI Driver .NET': 'IVI.NET IVI .NET',
};
const site = 'https://www.ivifoundation.org/';
export function IviSettings() {
  const { t } = useLanguage();
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState(0);
  const { data, header, offline, busy, open, status } = useDriverEnvironment();
  function classLabel(title: string) {
    const name = iviClasses.find(id => title.split(' ')[0] === id);
    return name ? t(iviClassLabels[name]) : '';
  }
  const rows = standards.filter(s => (!group || section(s.id) === group) &&
    [s.id, s.title, s.file, aliases[s.id], classLabel(s.title)]
      .join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="ivi-settings">
    {header}
    <dl className="catalog-connection">
      <div><dt>{t('IVI 公共组件')}</dt><dd>{status(!!data?.sharedFiles)}</dd></div>
      <div><dt>{t('IVI 配置库')}</dt><dd>{status(!!data?.configuration)}</dd></div>
      <div><dt>{t('类驱动文件')}</dt><dd>{data ? Object.keys(data.classes ?? {}).length : '—'} / {iviClasses.length}</dd></div>
      <div><dt>{t('IVI 逻辑名称')}</dt><dd>{data?.logicalNames.length ?? '—'}</dd></div>
    </dl>
    <p>{t('先装厂商 VISA，再检查共享组件、类驱动和型号驱动。在 NI MAX 等工具中把逻辑名称绑定到实际地址，最后在设备档案选择系统 VISA 和对应的 IVI-C 类。')}</p>
    <details open>
      <summary>{t('仪器类与支持范围')}</summary>
      <p>{t('在设备档案中选择系统 VISA。专用类别使用对应类驱动，其他类别请在「通用仪器」的「仪器驱动」中选择。实际可读写的属性和操作取决于型号驱动。')}</p>
      {iviClasses.map(name => {
        const file = data?.classes?.[name];
        return <div key={name} className="ivi-row">
          <div><b>{name}</b> · {t(iviClassLabels[name])}<small>{file ?? status(false)}</small></div>
          <span>{t(iviClassesForKind.generic.includes(name) ? '通用仪器' : '专用类别')}</span>
        </div>;
      })}
      <p>{t('检测到类库文件不代表型号驱动已经可用。IVI-C 以外的语言接口仅提供规范与组件参考。')}</p>
    </details>
    <details>
      <summary>{t('型号驱动与逻辑名称')} · {data?.modules?.length ?? 0}</summary>
      {data?.modules?.map((m, i) => <div key={i} className="ivi-row">
        <div><b>{m.name}</b>　{m.classes.join(' / ')}<small>{m.models || '—'}</small></div>
        <span>{m.apis.join(' / ')} {m.registered64 && ' · x64'}</span>
      </div>)}
      {data?.logicalNames.map(name => <div key={name} className="ivi-row">
        <div><b>{name}</b><small>{data.logicalResources?.[name]}</small></div>
        <span>{data.logicalClasses?.[name]?.join(' / ')}</span>
      </div>)}
      <p>{t('这里列出配置库登记信息。地址可能离线，未登记的厂商驱动不会显示。')}</p>
    </details>
    <details>
      <summary>{t(offline ? '共享组件与离线安装' : '共享组件与官方下载')}</summary>
      <p>{t('请按型号驱动要求选择组件。原厂安装程序会显示许可条款。VISA 和 VISA.NET 共享组件由厂商 VISA 安装程序提供。')}</p>
      {components.map(([key, title, note]) => <div className="ivi-row" key={key}>
        <div><b>{offline ? title : title.replace(/ \d+\.\d+\.\d+$/, '')}</b><small>{t(note)}</small></div>
        {offline && <button type="button" className="button" disabled={busy} onClick={() => void open(key)}>{t('打开原厂安装程序')}</button>}
      </div>)}
      <div className="tool-fields">
        {offline && <button className="text-button" type="button" disabled={busy} onClick={() => void open('license')}>{t('查看组件许可')}</button>}
        <DriverLink address={driverSites.shared}>IVI Foundation</DriverLink>
      </div>
      <h4>{t('本机组件登记与文件')}</h4>
      {data?.packages?.map((p, i) => <small key={i}>{p.name} · {p.version}</small>)}
      <small>{data?.components?.join(' · ') || '—'}</small>
    </details>
    <div className="catalog-toolbar"><h3>{t('规范资料')} · {rows.length} / {standards.length}</h3>
      <DriverLink address={site + 'specifications/default.html'}>{t('官方规范目录')}</DriverLink>
    </div>
    <p>{t('经典 IVI-C、IVI-COM 和 IVI.NET 请查阅 IVI-3.x 与 IVI-4.x。新一代 IVI ANSI-C、IVI Python 和 .NET 请查阅 Driver Core 及对应语言规范。PyVISA 是通信库。')}</p>
    <div className="tool-fields">
      <label>{t('分类')}<select value={group} onChange={e => setGroup(Number(e.target.value))}>
        {groups.map((g, i) => <option value={i} key={g}>{t(g)}</option>)}</select></label>
      <label className="search">{t('搜索规范')}<input type="search" value={query} onChange={e => setQuery(e.target.value)}
        placeholder="IviScope / IVI-3.5 / Python" /></label>
    </div>
    {rows.map(s => <div key={s.file} className="ivi-row">
      <div><b>{s.id}</b> · {s.pages} p.<small>{s.title === s.id ? s.file : s.title}</small></div>
      <div className="tool-fields">
        {offline && <button type="button" className="button" disabled={busy} onClick={() => void open('spec:' + s.file)}>{t('离线 PDF')}</button>}
        <DriverLink address={s.source}>{t('原文')}</DriverLink>
      </div>
    </div>)}
  </div>;
}
