import { Cable, Cpu, ExternalLink, PackageOpen, Usb } from 'lucide-react';
import { useLanguage } from './i18n';
import { DriverLink, driverSites, useDriverEnvironment } from './driverEnvironment';
import { iviClasses } from './model';
import './ivi.css';

export function InstallerDrivers() {
  const environment = useDriverEnvironment();
  return <InstallerDriverCards {...environment} />;
}

export function InstallerDriverCards({ state, data, header, desktop, offline, busy, open, status }: ReturnType<typeof useDriverEnvironment>) {
  const { t } = useLanguage();
  const visa = state?.visa.system;
  const usb = state?.usb?.filter(item => item.usbProtocol) ?? [];
  const sharedReady = data?.sharedFiles && data.configuration;
  const dmm = data?.classes?.IviDmm;

  return <div className="ivi-settings installer-drivers">
    {header}
    <p>{t('根据接口和控制方式选装。PyVISA-py 已随桌面版提供。')}</p>
    <div className="driver-cards">
      <section>
        <div>
          <h4><Cable size={16} />{t('系统 VISA')}
            <span data-ready={visa?.available}>{visa?.libraryFound && !visa.available ?
              t('已找到库文件，资源管理器不可用') : status(!!visa?.available)}</span>
          </h4>
          <p>{t('USB、GPIB 和 LAN 可使用系统 VISA。已有可用的 VISA 时无需重复安装。')}</p>
          {!!visa?.implementations?.length && <small>{visa.implementations.join(' · ')}</small>}
        </div>
        <div className="driver-actions">
          <DriverLink address={driverSites.visa}>{t('NI-VISA 官网')} <ExternalLink size={12} /></DriverLink>
        </div>
      </section>
      <section>
        <div>
          <h4><Usb size={16} />{t('USBTMC 驱动')}
          </h4>
          <p>{t(offline ? '适用于标准 USBTMC 和 USB488 接口。设备管理器报告代码 28 时，可离线安装。' : '代码 28 表示缺少驱动。请安装支持 USB 的厂商 VISA，再重新插拔仪器并检测。')}</p>
          {state && !usb.length && <small>{t('未发现标准 USBTMC 或 USB488 接口。')}</small>}
          {usb.map((item, i) => <small key={i} className={item.problem ? 'form-error' : undefined}>{item.name} · {item.usbProtocol}
            {item.driverService ? ' · ' + item.driverService : ''}
            {item.problem ? ' · ' + t('设备错误代码') + ' ' + item.problem : ''}
          </small>)}
        </div>
        <div className="driver-actions">
          {offline ? <button type="button" className="button" disabled={busy} onClick={() => void open('usb')}>
            {t('检测与离线安装')}
          </button> : <DriverLink address={driverSites.visa}>{t('NI-VISA 官网')} <ExternalLink size={12} /></DriverLink>}
        </div>
      </section>
      <section>
        <div>
          <h4><PackageOpen size={16} />{t('IVI 公共组件')}
            <span data-ready={sharedReady}>{data?.sharedFiles && !data.configuration ?
              t('已找到组件，配置库无法读取') : status(!!sharedReady)}</span>
          </h4>
          <p>{t('仅使用 SCPI 直连时无需安装。IVI 类驱动和厂商驱动通常需要这些组件。')}</p>
          {!sharedReady && <small>{t(offline ? '未安装时可使用随附的离线安装程序，许可条款以原厂安装程序为准。' : '如需安装，请在 IVI 基金会官网下载共享组件。')}</small>}
        </div>
        <div className="driver-actions">
          {offline && <button type="button" className="button" disabled={busy || !!sharedReady}
            onClick={() => void open('base')}>{t('打开官方安装程序')}</button>}
          <DriverLink address={driverSites.shared}>{t('IVI 基金会官网')} <ExternalLink size={12} /></DriverLink>
        </div>
      </section>
      <section>
        <div>
          <h4><Cpu size={16} />{t('IVI-C 类驱动与厂商驱动')}
            <span>{data ? Object.keys(data.classes ?? {}).length : '—'} / {iviClasses.length}</span>
          </h4>
          <p>{t('选择仪器类别对应的类驱动和支持该型号的 Windows x64 厂商驱动，在 NI MAX 等工具中绑定逻辑名称。')}</p>
          <small>{t('万用表类驱动')} · {status(!!dmm)}{dmm && ' · ' + dmm}</small>
        </div>
        <div className="driver-actions">
          <DriverLink address={driverSites.classes}>{t('NI IVI 类驱动官网')} <ExternalLink size={12} /></DriverLink>
          <DriverLink address={driverSites.vendors}>{t('查找厂商驱动')} <ExternalLink size={12} /></DriverLink>
        </div>
      </section>
    </div>
    {desktop && <p>{t('驱动检查只反映本机环境。安装完成后请重新检测。')}</p>}
  </div>;
}
