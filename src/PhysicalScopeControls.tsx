import { useContext, useEffect, useRef, useState } from 'react';
import { ScopeRecordContext } from './panelRecording';
import { RefreshCw } from 'lucide-react';
import { Dialog } from './Dialog';
import { message, useLanguage, type MessageKey } from './i18n';
import { numericLabel } from './physicalSignals';
import type { ScopeSession } from './scopeAcquisition';
import { scopeOptions, type ScopeProfile } from './scopeProfiles';
import { makeScopeSettingsService } from './nativeInstrumentService';
import { isUnsupportedSetting, timebases, voltages, type ScopeConfig } from './scopeSettings';
import { finishBeforeExit } from './DesktopLifecycle';
import { scopeConfig, fromScopeConfig, scopeProblem } from './virtualSignal';
import { scopeChanges } from './scopeSettings';
import type { VirtualSignal } from './virtualSignalSession';
import type { ScopeLog } from './useScopeReader';

type Channel = ScopeConfig['channels'][number];
type Setting = 'mode' | 'timebase' | 'edge' | 'slope';

export function PhysicalScopeControls({ session, profile, channelCount, connected, locked, busy, setBusy, log, virtual, live }: {
  live?: ScopeConfig;
  virtual?: VirtualSignal;
  channelCount: number; profile?: ScopeProfile; connected: boolean; session?: ScopeSession; locked: boolean; busy: boolean; setBusy: (value: boolean) => void; log: ScopeLog;
}) {
  const { t } = useLanguage();
  const recordScope = useContext(ScopeRecordContext);
  const options = profile && scopeOptions(profile);
  const [snapshot, setConfig] = useState<ScopeConfig>();
  const config = virtual && profile ? scopeConfig(profile, virtual.scope) : snapshot;
  const [notice, setNotice] = useState('');
  const [confirmChannel, setConfirmChannel] = useState<number>();
  const pending = useRef(false);
  const mounted = useRef(true);
  const disabled = !(session || virtual) || !config || busy || locked;

  async function sync(next?: ScopeConfig, matches?: (actual: ScopeConfig) => boolean) {
    if (!profile || pending.current || locked) return;
    if (virtual && config) {
      setNotice('');
      if (!next) return;
      try {
        scopeChanges(profile, config, next);
        const updated = fromScopeConfig(virtual.scope, next);
        if (scopeProblem(virtual.device, updated)) throw Error('SCOPE_RANGE');
        virtual.changeScope(updated);
      } catch { setNotice(t('超出当前档位、通道或负载允许范围。')); }
      return;
    }
    if (!session) return;
    pending.current = true;
    setBusy(true);
    setNotice('');
    const operation = next ? 'write' : 'read';
    try {
      const settings = makeScopeSettingsService(profile, session);
      const execute = () => next && config ? settings.write(config, next) : settings.read();
      // 从正在采集的工作台切回时，前一组可能还在恢复仪器。仅自动重试读取，不重复写入。
      let retries = 0;
      const readBack = async (): Promise<ScopeConfig> => {
        try { return await execute(); }
        catch (error) {
          if (next || !String(error).includes('INSTRUMENT_BUSY') || ++retries >= 40 || !mounted.current) throw error;
          await new Promise(resolve => setTimeout(resolve, 150));
          if (!mounted.current) throw error;
          return readBack();
        }
      };
      const result = await readBack();
      setConfig(result);
      if (matches && !matches(result)) {
        setNotice(t('仪器回读与设置不一致，已显示实机值。'));
        log(message('仪器回读与设置不一致，已显示实机值。'), 'error', { mode: 'physical', operation });
      } else if (next) {
        log(message('已更新实机设置'), 'ok', { mode: 'physical', operation });
        recordScope?.(config?.timebase !== result.timebase ? result.timebase : undefined);
      }
    } catch (error) {
      if (!mounted.current) return;
      if (next && isUnsupportedSetting(String(error))) {
        setNotice(t('当前示波器不支持「{feature}」。', { feature: t('修改设置') }));
        return;
      }
      setConfig(undefined);
      setNotice(t('设置未能确认，请刷新设置。') + ' · ' + String(error));
      log(message('设置未能确认，请刷新设置。'), 'error', { mode: 'physical', operation, reason: 'failed' });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  // ScopeChart 以连接编号为 key。只在具备实机会话时初始化，避免每次父组件刷新都重新查询。
  const ready = !!session;
  useEffect(() => {
    if (!ready) return;
    mounted.current = true;
    const timer = window.setTimeout(() => void finishBeforeExit(sync()), 0);
    return () => { mounted.current = false; window.clearTimeout(timer); };
  }, [ready]);

  useEffect(() => {
    // 确认框打开时保持用户看到的设置。丢弃本轮结果，避免操作后再应用旧快照。
    if (!live || virtual || pending.current || confirmChannel !== undefined || busy) return;
    setConfig(previous => JSON.stringify(previous) === JSON.stringify(live) ? previous : live);
  }, [live]);

  function edit(key: Setting, value: number | string) {
    if (!disabled && config) void finishBeforeExit(sync({ ...config, [key]: value }, actual => actual[key] === value));
  }
  function editChannel<K extends keyof Channel>(i: number, key: K, value: Channel[K]) {
    if (disabled || !config) return;
    const channels = config.channels.map((item, j) => i === j ? { ...item, [key]: value } : item);
    void finishBeforeExit(sync({ ...config, channels }, actual => actual.channels[i][key] === value));
  }

  function field<T extends number | string>(label: MessageKey, values: T[], value: T | null | undefined,
    change: (value: T) => void, format: (v: T) => string = String, name = '') {
    const fixed = label === '输入阻抗' && profile?.impedance === 'fixed';
    const feature = (name + ' ' + t(label)).trim();
    // 使用可聚焦的说明按钮代替失效下拉框，鼠标和键盘都可查看具体原因。
    if (connected && (!profile || !values.length || config && (value == null || value === ''))) {
      const why = !profile ? t('型号或身份未匹配，未发送指令。请核对仪器档案与身份应答。') :
        fixed ? t('当前示波器不支持「{feature}」。', { feature }) :
        !values.length ? t('当前型号暂未适配「{feature}」，可通过命令终端操作。', { feature }) :
        t('未读取到「{feature}」，请刷新设置或检查仪器应答。', { feature });
      return <div className="property"><span>{t(label)}</span>
        <button type="button" className="button scope-unavailable" title={why} aria-label={feature + ' · ' + t('暂不支持')}
          onClick={() => setNotice(why)}>{fixed ? t('固定 1 MΩ') : t('暂不支持')}</button></div>;
    }
    const choices = value == null ? [] : values.includes(value) ? values : [value, ...values];
    return <label className="property"><span>{t(label)}</span>
      <select className="mono" aria-label={(name + ' ' + t(label)).trim()} disabled={disabled || value == null}
        value={value ?? ''} onChange={event => {
          const selected = values.find(v => String(v) === event.target.value);
          if (selected !== undefined) change(selected);
        }}>
        {!choices.length && <option value="">—</option>}
        {choices.map(v => <option key={v} value={v}>{format(v)}</option>)}
      </select></label>;
  }

  return <div className="physical-controls">
    <div className="scope-view-tools">
      <h3>{t('采集设置')}</h3>
      <button className="button" type="button" disabled={!connected || busy || locked} onClick={() => session || virtual ?
        void finishBeforeExit(sync()) : setNotice(t('型号或身份未匹配，未发送指令。请核对仪器档案与身份应答。'))}>
        <RefreshCw size={13} />{t(busy ? '正在读取…' : '刷新设置')}</button>
      <span className={notice ? "scope-feedback" : "muted"} role="status">{notice || ((session || virtual) && t(locked ? '停止连续读取后可修改设置。' : virtual ? '参数编辑完成后自动应用。' : '修改后自动写入并回读。'))}</span>
    </div>
    <div className="scope-hardware-grid" data-channels={channelCount}>
      <section className="scope-hardware-row scope-timing">
        {field('水平时基', profile ? timebases(profile) : [], config?.timebase, v => edit('timebase', v), v => numericLabel(v, 's/div'))}
        {field('触发方式', options?.modes ?? [], config?.mode, v => edit('mode', v))}
        {field('边沿触发源', options?.edges ?? [], config?.edge, v => edit('edge', v), v => v.replace(/^C([1-4])$/, 'CH$1'))}
        {field('触发沿', options?.slopes ?? [], config?.slope, v => edit('slope', v))}
      </section>
      {Array.from({ length: channelCount }, (_, i) => {
        const item = config?.channels[i];
        const name = 'CH' + (i + 1);
        return <section className={'scope-hardware-row scope-ch' + (i + 1)} key={i} aria-label={name}>
          <div className="scope-hardware-name">
            <strong className="mono">{name}</strong>
            <button type="button" role="switch" className={'switch channel-' + i} aria-checked={!!item?.on}
              aria-label={name + ' ' + t('通道')} disabled={!connected || busy || locked || !!profile && !config}
              onClick={() => !profile ? setNotice(t('型号或身份未匹配，未发送指令。请核对仪器档案与身份应答。')) :
                item?.on == null ? setNotice(t('未读取到「{feature}」，请刷新设置或检查仪器应答。', { feature: name })) :
                editChannel(i, 'on', !item.on)} />
          </div>
          {field('垂直档位', item && profile ? voltages(profile, item) : profile ? [1] : [], item?.volts, v => editChannel(i, 'volts', v),
            v => numericLabel(v, 'V/div'), name)}
          {field('通道耦合', options?.couplings ?? [], item?.coupling, v => editChannel(i, 'coupling', v), String, name)}
          {field('输入阻抗', options?.impedances ?? [], item?.impedance,
            v => v === 'FIFTY' && !virtual ? setConfirmChannel(i) : editChannel(i, 'impedance', v),
            v => v === 'FIFTY' ? '50 Ω' : v === 'ONEMEG' ? '1 MΩ' : v, name)}
          {field('带宽限制', options?.bandwidths ?? [], item?.bandwidth, v => editChannel(i, 'bandwidth', v),
            v => v === 'FULL' ? t('全带宽') : v.replace(/M$/, ' MHz'), name)}
          {field('探头倍率', options?.probes ?? [], item?.probe, v => editChannel(i, 'probe', v), v => v + '×', name)}
          {field('波形反相', ['OFF', 'ON'], item?.invert, v => editChannel(i, 'invert', v), String, name)}
        </section>;
      })}
    </div>
    {confirmChannel !== undefined && <Dialog title={t('切换输入阻抗')} close={() => setConfirmChannel(undefined)}>
      <p>{t('{channel} 将改为 50 Ω 输入，可能改变电路负载。请确认仪器输入端不超过 5 V RMS，且信号源适合该负载。',
        { channel: 'CH' + (confirmChannel + 1) })}</p>
      <div className="modal-actions">
        <button type="button" className="button" onClick={() => setConfirmChannel(undefined)}>{t('取消')}</button>
        <button type="button" className="button primary" disabled={disabled} onClick={() => {
          editChannel(confirmChannel, 'impedance', 'FIFTY');
          setConfirmChannel(undefined);
        }}>{t('切换至 50 Ω')}</button>
      </div>
    </Dialog>}
  </div>;
}
