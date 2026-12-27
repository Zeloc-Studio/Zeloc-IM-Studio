import { useState } from 'react';
import { Check, Package, Search } from 'lucide-react';
import { type MessageKey, useLanguage } from './i18n';
import { InstallerDrivers } from './InstallerDrivers';
import { IviSettings } from './IviSettings';
import { type Device } from './model';
import { type CapabilityReport, describeInstrument } from './instrumentCapabilities';
import { acceptsDriverPackage, driverHistory, readInstalledDriver } from './driverPackages';

type Props = { devices: Device[]; manageDriver: (id: string) => void };
const sections = ['仪器驱动', 'IVI 组件与规范', '型号驱动包'] as const;

export function DriverManagement(props: Props) {
  const { t } = useLanguage();
  const [active, select] = useState<typeof sections[number]>('仪器驱动');

  return <section className="driver-management">
    <div className="driver-pages" role="group" aria-label={t('驱动管理')}>
      {sections.map(name => <button key={name} type="button" aria-pressed={name === active}
        onClick={() => select(name)}>{t(name)}</button>)}
    </div>
    {active === '仪器驱动' ? <InstallerDrivers /> :
      active === 'IVI 组件与规范' ? <IviSettings /> : <PackageList {...props} />}
  </section>;
}

const labels: Record<CapabilityReport['driver'], MessageKey> = {
  mapped: '内置映射', custom: '自定义映射', configured: '自定义万用表', native: '专用驱动',
  ivi: 'IVI 逻辑名称', invalid: '映射无效', terminal: '仅命令终端',
};

// 驱动包只扩展指定档案。即使当前已不允许覆盖，也保留冲突历史的查看与处理入口。
export function packageStatus(device: Device) {
  const label = labels[describeInstrument(device).driver];
  try {
    const history = driverHistory(device);
    const current = history && readInstalledDriver(device);
    if (current) return { label, current, action: '管理驱动包' } as const;
    if (history || device.adapter?.id?.startsWith('zeloc-driver.'))
      return { label, action: '核对驱动包' } as const;
  } catch {
    return { label, action: '核对驱动包' } as const;
  }
  return { label, action: acceptsDriverPackage(device) ? '导入驱动包' : undefined } as const;
}

export function PackageList({ devices, manageDriver }: Props) {
  const { t } = useLanguage();
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const rows = devices.filter(d => [d.vendor, d.model, d.address].some(v => v?.toLowerCase().includes(term)));
  return <div className="model-packages">
    <div className="model-packages-intro">
      <Package size={20} aria-hidden="true" />
      <div>
        <strong>{t('为仪器档案添加只读查询。设备无法连接时，请先检查「仪器驱动」。')}</strong>
        <p>{t('驱动包只影响所选档案。断开仪器后可导入、升级或回退 JSON 驱动包。')}</p>
      </div>
    </div>
    {devices.length > 0 && <label className="search">
      <Search size={15} />
      <input type="search" value={query} placeholder={t('搜索品牌、型号或地址')} aria-label={t('搜索品牌、型号或地址')}
        onChange={e => setQuery(e.target.value)} />
    </label>}
    {!rows.length && <p role="status">{t(devices.length ? '没有匹配的仪器档案。' : '请先添加或选择一个仪器档案。')}</p>}
    {rows.map(device => {
      const { label, current, action } = packageStatus(device);
      return <div className="model-package-row" key={device.id}>
        <div><strong>{device.vendor} · {device.model}</strong><p className="mono">{device.address}</p></div>
        <div>{current ? <span className="model-package-installed"><Check size={14} />
          {current.name} · {current.version}</span> : t(label)}
          {device.iviLogicalName && <p>{device.iviLogicalName}</p>}
        </div>
        {action ? <button type="button" className="button" aria-haspopup="dialog"
          onClick={() => manageDriver(device.id)}>{t(action)}</button> :
          <span className="muted" title={t('此档案使用专用驱动、IVI 或无效映射，不能用增量包覆盖。')}>{t('此档案不接受驱动包')}</span>}
      </div>;
    })}
  </div>;
}
