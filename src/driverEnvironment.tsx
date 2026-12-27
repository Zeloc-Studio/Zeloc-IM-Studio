import { useEffect, useState, type ReactNode } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useLanguage, type MessageKey } from './i18n';
import { discoverInstrumentResources, type InstrumentResources } from './instrumentResources';

declare const __BUNDLED_IVI__: boolean;
const bundled = typeof __BUNDLED_IVI__ !== 'undefined' && __BUNDLED_IVI__;

export const driverSites = {
  visa: 'https://www.ni.com/en/support/downloads/drivers/download.ni-visa.html',
  shared: 'https://www.ivifoundation.org/Shared-Components/default.html',
  classes: 'https://www.ni.com/en/support/downloads/drivers/download.ivi-compliance-package.html',
  vendors: 'https://driverregistry.ivifoundation.org/driver-registry/',
};

// 桌面宿主显式调用系统浏览器，避免下载页面替换当前工作台。
export function DriverLink({ address, children }: { address: string; children: ReactNode }) {
  const { t } = useLanguage();
  const [failed, setFailed] = useState(false);
  return <>
    <a href={address} target="_blank" rel="noreferrer" onClick={event => {
      if (!isTauri()) return;
      event.preventDefault();
      setFailed(false);
      void invoke('open_instrument_web_ui', { address }).catch(() => setFailed(true));
    }}>{children}</a>
    {failed && <small className="form-error" role="alert">{t('无法打开浏览器，请复制以下网址。')} {address}</small>}
  </>;
}

// 两个设置页共用检测和安装入口。枚举本机资源，不探测局域网，不发送仪器命令。
export function useDriverEnvironment() {
  const { t } = useLanguage();
  const [revision, refresh] = useState(0);
  const [state, setState] = useState<InstrumentResources>();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<MessageKey>();
  const desktop = typeof window !== 'undefined' && isTauri() && navigator.userAgent.includes('Windows');
  useEffect(() => {
    if (!desktop) return;
    let active = true;
    setError(false);
    setNotice(undefined);
    setState(undefined);
    void discoverInstrumentResources(false).then(next => {
      if (active && next?.ivi && next.visa?.system) setState(next);
      else if (active) setError(true);
    }, () => { if (active) setError(true); });
    return () => { active = false; };
  }, [revision, desktop]);

  async function open(component: string) {
    if (busy || !bundled) return;
    setBusy(true);
    setNotice(undefined);
    try {
      await invoke('open_ivi_component', { component });
      if (component === 'usb') setNotice('已请求打开 USBTMC 驱动工具。完成后请重新插拔仪器并点击重新检测。');
      if (['base', 'net', 'core'].includes(component)) setNotice('已请求打开原厂安装程序。完成后请重新检测。');
    } catch (err) {
      setNotice(String(err) === 'invalid_checksum' ? '文件校验失败，已阻止打开。请重新安装完整版本。'
        : '无法打开离线文件，请确认使用完整安装包，或查看官方来源。');
    } finally { setBusy(false); }
  }

  const data = state?.ivi;
  const status = (found: boolean) => !data ? '—' : t(found ? '已检测到' : '未检测到');

  const header = <>
    <div className="catalog-toolbar">
      <h3>{t('本机驱动环境')} · Windows x64</h3>
      {desktop && <button type="button" className="button" onClick={() => refresh(x => x + 1)} disabled={!state && !error}>
        {t(state || error ? '重新检测' : '正在检测…')}</button>}
    </div>
    {!desktop && <p>{t('请在 Windows 桌面版检测本机驱动。')}</p>}
    {error && <p className="form-error" role="alert">{t('读取驱动环境失败，请重新检测。')}</p>}
    {notice && <p className="ivi-notice" role="status">{t(notice)}</p>}
  </>;
  return { state, data, header, desktop, busy, open, status, offline: desktop && bundled };
}
