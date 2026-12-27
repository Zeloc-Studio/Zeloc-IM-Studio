import { useState } from 'react';
import { version } from '../package.json';
import mpl from '../LICENSE?raw';
import notices from '../THIRD_PARTY_NOTICES.txt?raw';
import { useLanguage } from './i18n';
import { DriverLink as ExternalLink } from './driverEnvironment';

const groups = {
  instruments: '仪器与命令库', engine: '通讯与采集', ui: '界面与 AI 接入',
  desktop: '桌面框架', fonts: '内置字体', tools: '构建工具',
} as const;

// 许可正文和安装目录的声明使用同一份文件，只在用户展开时挂载长文本。
const entries = notices.split(/^@@ /m).slice(1).map(block => {
  const firstLine = block.indexOf('\n');
  const [group, name, license] = block.slice(0, firstLine).trim().split(' | ');
  return { group, name, license, text: block.slice(firstLine).trim() };
});

function License({ name, license, text }: { name: string; license: string; text: string }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{name} <span className="mono">{license}</span></summary>
    {open && <pre>{text}</pre>}
  </details>;
}

export function AboutProject() {
  const { t } = useLanguage();
  const [query, setQuery] = useState('');
  const matches = entries.filter(entry => (entry.name + ' ' + entry.license).toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="about-project">
    <p><strong>载流子 Zeloc</strong> · <ExternalLink address="https://zeloc-studio.com">zeloc-studio.com</ExternalLink></p>
    <License name="Mozilla Public License 2.0" license="MPL-2.0" text={mpl} />
    <p>{t('工作室原创代码采用 MPL 2.0。配套源码与安装包一同提供。')}</p>
    <code>Zeloc-IM-Studio_{version}_source.zip</code>
    <div className="about-credits">
      <h3>{t('致谢与许可')}</h3>
      <p>{t('感谢 Cyclotron 和 Keithley 200X 驱动共同作者 KungFuJosh。命令库收录了 TC-Drivers 中采用 MIT 许可证的设备定义。')}
        {' '}<ExternalLink address="https://github.com/Cyclotronic/TC-Drivers/tree/e54f8759cd7f59bea2043bb18d370ab4d20833a5">TC-Drivers</ExternalLink>
        {' · '}<ExternalLink address="https://github.com/BenchMesh/benchmesh">BenchMesh</ExternalLink>
      </p>
      <p>{t('型号目录收录了 scopehal 文档和发布说明中的仪器参考。')}</p>
      <p>{t('TestController 与 DMM PC-TOOL 提供命令参考。第三方组件、字体与驱动各自保留原许可。')}</p>
      <input type="search" value={query} onChange={event => setQuery(event.currentTarget.value)}
        placeholder={t('搜索项目或许可')} aria-label={t('搜索项目或许可')} />
      {!matches.length && <p role="status">{t('没有匹配的项目。')}</p>}
      {(Object.keys(groups) as (keyof typeof groups)[]).map(group => {
        const rows = matches.filter(entry => entry.group === group);
        if (!rows.length) return null;
        return <section key={group}>
          <h4>{t(groups[group])} · {rows.length}</h4>
          {rows.map(entry => <License key={entry.name} {...entry} />)}
        </section>;
      })}
    </div>
  </div>;
}
