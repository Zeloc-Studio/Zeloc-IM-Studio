import { useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import type { ProbeResult } from './ConnectionDiagnostics';
import { discoveryConnection, discoveryRequest } from './discover507';
import { DiscoveryPreview } from './DiscoveryPreview';
import { finishBeforeExit } from './DesktopLifecycle';
import { backendName, ConnectionFields } from './ConnectionFields';
import { connectionVisaBackend } from './connection';
import type { InstrumentConnectionView } from './useInstrumentSessions';
import { discoverInstrumentResources, type InstrumentResources } from './instrumentResources';
import { useLanguage } from './i18n';
import { detectedEndpoints,endpointKey, type KnownUnit } from './resourceHub';
import type { ConnectionConfig, Device } from './model';

export function ResourceHub({ devices, preset, open, sessionView, simulation, recent }: {
  simulation: boolean; recent: Record<string, KnownUnit>; sessionView: (d: Device) => InstrumentConnectionView | undefined;
  devices: Device[]; preset:(config:ConnectionConfig,device?:Device)=>void; open:(id:string)=>void;
}) {
  const {t}=useLanguage();
  const [resources,setResources]=useState<InstrumentResources>();
  const [state,setState]=useState('');
  const [category,setCategory]=useState('');
  const [match,setMatch]=useState('');
  const [serial, setSerial] = useState<Record<string, ConnectionConfig>>({});
  const [attempt, setAttempt] = useState<{ key: string; config: ConnectionConfig; result?: ProbeResult }>();
  const querying = useRef(false);
  const pending = !!attempt && !attempt.result;
  function busy(device: Device) {
    const view = sessionView(device);
    return !simulation && !!view && (!!view.workflowBusy || !['offline', 'error'].includes(view.status));
  }
  async function identify(key: string, config: ConnectionConfig) {
    const args = discoveryRequest(config, navigator.userAgent.includes('Windows'), simulation,
      devices.some(d => endpointKey(d) === key && busy(d)));
    if (!args || querying.current || !isTauri()) return;
    querying.current = true;
    setAttempt({ key, config });
    try {
      const result = await finishBeforeExit(invoke<ProbeResult>('probe_instrument', args));
      setAttempt({ key, config, result });
    } catch (error) {
      setAttempt({ key, config, result: { status: 'unavailable', detail: String(error), sent: false, elapsedMs: 0, response: '' } });
    } finally { querying.current = false; }
  }
  async function discover(lan:boolean) {
    setAttempt(undefined);
    setSerial({});
    setResources(undefined);
    setState('busy');
    try { setResources(await discoverInstrumentResources(lan)); setState('ready'); }
    catch {setResources(undefined);setState('error');}
  }
  const rows=resources?detectedEndpoints(resources):[];
  const filtered=rows.filter(r=>!category||r.config.transport===category);
  const rebind=devices.find(d=>d.id===match);
  return <section className="hub-discover">
    <div className="tool-fields">
      <button className="button" disabled={!isTauri()||pending||state==='busy'} onClick={()=>void discover(false)}>{t('刷新本机资源')}</button>
      <button className="button" disabled={!isTauri()||pending||state==='busy'} onClick={()=>void discover(true)}>{t('同时发现局域网仪器')}</button>
      <label>{t('接口')}<select value={category} onChange={e=>setCategory(e.target.value)}>
        <option value="">{t('全部')}</option>{['USB','LAN','GPIB','RS-232'].map(x=><option key={x}>{x}</option>)}
      </select></label>
      <label>{t('使用发现的地址')}<select value={match} disabled={pending} onChange={e=>{setMatch(e.target.value);setAttempt(undefined);setSerial({});}}>
        <option value="">{t('新建档案')}</option>{devices.map(d=><option value={d.id} key={d.id}>{d.model} · {d.address}</option>)}
      </select></label>
    </div>
    <p className="muted" role="status">{!isTauri()?t('资源发现需桌面客户端。'):state==='busy'?t('正在枚举仪器资源…'):state==='error'?t('资源发现失败，请检查驱动。')
      : !resources ? t('发现只列出候选地址。请核对仪器，保存档案后地址才生效。')
      : t(simulation ? '关闭模拟环境后才可识别实机。' : '只向选中的地址发送一次 *IDN?，请先核对仪器和串口参数。保存档案后才会变更配置。')}</p>
    {resources && <>
      <div className="hub-providers">{Object.entries(resources.visa).map(([name,item])=>
        <span key={name}>{name} · {item.available?(item.implementations?.join(' / ')||'✓'):'—'}</span>)}
        <span>IVI · {resources.ivi.logicalNames.join(' / ')||'—'}</span>
        <span>LAN · {resources.lan.map(n=>n.address).join(' / ')||'—'}</span>
      </div>
      {(!category||category==='USB') && resources.usb.filter(u=>!u.resource).map((u,i)=>
        <p key={i}>{u.name} · {t('未获得 VISA 地址')} {u.problem??''} {u.driverService}</p>)}
      <div className="hub-results">
      {filtered.map(r=>{
        const bound=devices.filter(d=>endpointKey(d)===r.key);
        const config = serial[r.key] ?? discoveryConnection(r, resources, bound[0] ?? rebind);
        const backend = connectionVisaBackend(config);
        const current = attempt?.key === r.key ? attempt : undefined;
        const occupied = bound.some(busy);
        const available = discoveryRequest(config, navigator.userAgent.includes('Windows'), simulation, occupied);
        return <div key={r.key}>
          <strong>{r.config.transport}</strong>
          <span>{r.label} <code>{r.address}</code>
            {backend && <small> · {t('推荐连接')} {backendName(t, backend)}</small>}
            {config.transport === 'RS-232' && <small> · {config.baudRate} {config.dataBits}{config.parity[0].toUpperCase()}{config.stopBits} {config.terminator.toUpperCase()}</small>}
          </span>
          <button className="button" disabled={pending || !available} onClick={() => void identify(r.key, config)}>
            {t(occupied ? '正在使用中' : current && pending ? '识别中…' : '只读识别')}</button>
          {bound.length?bound.map(d=><button key={d.id} className="button" onClick={()=>open(d.id)}>{d.model} ↗</button>):
            current?.result?.status !== 'success' && <button className="button" disabled={pending || !!rebind && busy(rebind)}
              onClick={()=>preset(config,rebind)}>{t(rebind?'重新绑定地址':'手动填写')}</button>}
          {config.transport === 'RS-232' && <details className="hub-serial">
            <summary>{t('串口参数')}</summary>
            <fieldset disabled={pending} className="tool-fields">
              <ConnectionFields fixedPort config={config} savedLanResources={[]} change={next => {
                setSerial(old => ({ ...old, [r.key]: next })); setAttempt(undefined);
              }} />
            </fieldset>
          </details>}
          {current?.result && !simulation && <DiscoveryPreview result={current.result} config={current.config}
            addressKey={r.key} resources={resources} devices={devices} recent={recent} selected={rebind}
            busy={busy} preset={preset} manual={!bound.length ? () => preset(config) : undefined} />}
        </div>;
      })}
      {!filtered.length&&<p>{t('当前筛选没有可用地址。')}</p>}
      </div>
    </>}
  </section>;
}
