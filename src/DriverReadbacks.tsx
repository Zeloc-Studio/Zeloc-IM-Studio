import { useState } from 'react';
import type { Device } from './model';
import { useLanguage } from './i18n';
import type { InstrumentConnectionView } from './useInstrumentSessions';
import { readInstalledDriver, sameDriverDefinition } from './driverPackages';

type Props = { devices: Device[]; connectionFor: (d: Device) => InstrumentConnectionView | undefined };

// 只展示加入本工作台且身份精确匹配的档案。手动刷新复用会话锁，不增加后台轮询。
export function DriverReadbacks({ devices, connectionFor }: Props) {
  return <>{devices.filter(d => d.adapter).map(device => {
    const view = connectionFor(device);
    if (!view?.mapping?.custom || view.mapping.match !== 'exact' || view.status !== 'connected' ||
      view.simulation || view.mappingMismatch || view.connectionId === undefined ||
      !sameDriverDefinition(view.mapping.adapter, device.adapter)) return null;
    const pack = readInstalledDriver(device);
    return pack && <Readback key={device.id + ':' + view.connectionId}
      view={view} pack={pack} device={device} />;
  })}</>;
}

function Readback({ view, pack, device }: {view:InstrumentConnectionView; device:Device;
  pack: NonNullable<ReturnType<typeof readInstalledDriver>>}) {
  const {t} = useLanguage();
  const [channel, select] = useState(1);
  const [key, choose] = useState(pack.fields[0].key);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const field = pack.fields.find(f => f.key === key)!;
  const channels = view.mapping!.adapter.channels;
  const ch = field.global ? 1 : channel;
  const id = 'CH' + ch + '.' + key;
  const last = view.driverReadings?.[id];
  async function refresh() {
    if (busy || view.workflowBusy || !view.mapping) return;
    setBusy(true);
    setFailure('');
    try { await view.mapping.readFeature(ch, key); }
    catch { setFailure(id); }
    finally { setBusy(false); }
  }
  return <section className="driver-readback">
    <strong>{t('扩展读数')} · {device.model} · {device.address}</strong>
    <select aria-label={t('扩展字段')} value={key} disabled={busy} onChange={e=>choose(e.target.value)}>
      {pack.fields.map(f=><option value={f.key} key={f.key}>{f.key}</option>)}
    </select>
    {!field.global && channels > 1 && <select aria-label={t('通道')} value={ch} disabled={busy}
      onChange={e=>select(Number(e.target.value))}>
      {Array.from({length:channels},(_,i)=><option key={i} value={i+1}>CH{i+1}</option>)}
    </select>}
    <button className="button" disabled={busy || view.workflowBusy} onClick={refresh}>{t('重新读取')}</button>
    <output className="mono">{last ? [last.value,last.unit,'·',new Date(last.at).toLocaleTimeString()].join(' ') : t('未读取')}</output>
    {failure === id && <span role="alert">{t('扩展读取失败，请核对连接和命令。')}</span>}
  </section>;
}
