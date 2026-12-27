import { useMemo, useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { Dialog } from './Dialog';
import { useLanguage, type MessageKey } from './i18n';
import { downloadFile, type Device } from './model';
import { parseResponse, type Adapter } from './adapterCore';
import {
  applyDriverChange, detachDriverHistory, driverByteLimit, driverHistory, driverQuery, matchesInstall, planDriverChange, utgSweepExample,
  type DriverInstall, type DriverPackage,
} from './driverPackages';
import './driverStudio.css';

type Props = {
  devices: Device[]; deviceId?: string; draft?: unknown; close: () => void;
  onApply: (device: Device, adapter: Adapter | undefined) => boolean;
  verificationStamp?: (device: Device) => string;
  onVerify?: (device: Device, adapter: Adapter, field: string, channel: number) => Promise<string>;
};
const format = (value: unknown) => JSON.stringify(value, null, 2);
const exportPackage = (manifest: DriverPackage) => downloadFile(manifest.id + '-' + manifest.version + '.json', format(manifest), 'application/json');

export function DriverStudio({ devices, deviceId, draft, close, onApply, onVerify, verificationStamp }: Props) {
  const targetStamp = useRef('');
  const { t } = useLanguage();
  const [selected, select] = useState(deviceId ?? devices[0]?.id ?? '');
  const device = devices.find(d => d.id === selected);
  const [text, setText] = useState(() => draft === undefined ? '' : typeof draft === 'string' ? draft : format(draft));
  const [refresh, reload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [verify, setVerify] = useState('');
  const [channel, setChannel] = useState(1);
  const [confirm, setConfirm] = useState<'install'|'remove'|'rollback'|'verify'|'detach'>();
  const fileRevision = useRef(0);
  const displayError = (e: unknown) => e instanceof SyntaxError ? t('JSON 格式有误，请检查引号、逗号和括号。')
    : e instanceof Error && e.message ? t(e.message as MessageKey) : t('无法读取映射文件。');

  const state = useMemo(() => {
    let installed: DriverInstall | undefined;
    if (!device) return {};
    try {
      installed = driverHistory(device);
      if (installed && !matchesInstall(device, installed)) return { installed, conflict: true, error: new Error('档案已被手工修改，不能覆盖。') };
      if (!text.trim()) return { installed };
      if (new TextEncoder().encode(text).length > driverByteLimit) throw new Error('映射大小不能超过 128 KiB。');
      return { installed, plan: planDriverChange(device, JSON.parse(text.replace(/^\uFEFF/, '')), installed) };
    } catch (error) { return { installed, error }; }
  }, [device, text, refresh]);
  const { installed, plan } = state;
  const current = plan ?? (!text.trim() && !state.conflict ? installed : undefined);
  const field = current?.manifest.fields.find(f => f.key === verify) ?? current?.manifest.fields[0];
  const ch = field?.global ? 1 : Math.min(channel, current?.applied.channels ?? 1);
  const command = current && field ? field.query.replaceAll('{ch}', String(ch)) : '';
  function reset(value: string) {
    fileRevision.current++;
    setText(value); setNotice(''); setVerify(''); setChannel(1); setConfirm(undefined);
  }
  async function readFile(file: File) {
    reset('');
    const ticket = fileRevision.current;
    if (file.size > driverByteLimit) return setNotice(t('映射大小不能超过 128 KiB。'));
    try {
      const contents = await file.text();
      if (ticket === fileRevision.current) {
        if (contents.trim()) reset(contents);
        else setNotice(t('无法读取映射文件。'));
      }
    } catch { if (ticket === fileRevision.current) setNotice(t('无法读取映射文件。')); }
  }
  async function commit() {
    if (!device || busy || !confirm) return;
    setBusy(true);
    setConfirm(undefined);
    setNotice('');
    try {
      if (confirm === 'detach' && installed) {
        detachDriverHistory(device, installed);
        reset('');
        reload(n => n + 1);
        setNotice(t('已解除历史关联，档案未修改。'));
        return;
      }
      if (confirm === 'verify') {
        if (!onVerify || !current || !field) return;
        if (verificationStamp && targetStamp.current !== verificationStamp(device)) {
          setNotice(t('实机参数或连接已变化，请重新确认。'));
          return;
        }
        driverQuery(current.applied, field.key, ch);
        const reply = await onVerify(device, current.applied, field.key, ch);
        let value;
        try { value = parseResponse(field, reply); }
        catch { setNotice(t('应答与解析规则不符。') + ' ' + reply.slice(0,256)); return; }
        setNotice([t('实机只读应答'), command, reply.slice(0,256), '→', value, field.unit].join(' '));
        return;
      }
      const next = confirm === 'remove' ? undefined : confirm === 'rollback'
        ? planDriverChange(device, installed?.previous[0], installed, true) : plan;
      if (confirm !== 'remove' && !next || confirm === 'remove' && !installed) return;
      applyDriverChange(device, installed, next, onApply);
      reset('');
      reload(n => n + 1);
      setNotice(t(next ? '驱动已保存。重新连接后生效。' : '已卸载驱动包并恢复原映射。'));
    } catch (e) { setNotice(displayError(e)); }
    finally { setBusy(false); }
  }
  const previous = installed?.previous[0];
  const diff = plan && installed ? installed.manifest.fields.filter(f => !plan.manifest.fields.some(p => p.key === f.key)) : [];
  return <Dialog className="driver-studio" title={t('型号驱动包')} close={busy ? undefined : close}>
    <fieldset disabled={busy || !!confirm}>
      <label>{t('选择仪器')}
        <select value={selected} onChange={e => { select(e.target.value); reset(text); }}>
          {!device && <option value="">{t('选择仪器')}</option>}
          {devices.map(d => <option key={d.id} value={d.id}>{d.vendor} · {d.model} · {d.address}</option>)}
        </select>
      </label>
      {!device && <p>{t('请先添加或选择一个仪器档案。')}</p>}
      {installed && <div className="driver-package">
        <strong>{t('已启用的驱动包')} · {installed.manifest.name} · {installed.manifest.version}</strong>
        <div className="driver-tools">
          <button type="button" className="button" onClick={() => exportPackage(installed.manifest)}><Download size={14}/>{t('导出驱动包')}</button>
          {previous && <button type="button" className="button" disabled={state.conflict} onClick={() => setConfirm('rollback')}>{t('回滚到')} {previous.version}</button>}
          {state.conflict
            ? <button type="button" className="button" onClick={() => setConfirm('detach')}>{t('解除历史关联')}</button>
            : <button type="button" className="button" onClick={() => setConfirm('remove')}>{t('卸载并恢复原映射')}</button>}
        </div>
      </div>}
      <div className="driver-tools">
        <label className="button file-button"><Upload size={14}/>{t('导入驱动包')}
          <input type="file" accept=".json,application/json" aria-label={t('导入驱动包')} onChange={e => {
            const file = e.target.files?.[0]; e.target.value = ''; if (file) void readFile(file);
          }}/>
        </label>
        <button type="button" className="button" onClick={() => reset(format(utgSweepExample))}>{t('载入扫频示例')} · UTG1022X</button>
        {text && <button type="button" className="text-button" onClick={() => reset('')}>{t('清空草稿')}</button>}
      </div>
      <details open={!!text && !plan}>
        <summary>{t('驱动草稿')} · {t('粘贴 JSON')}</summary>
        <textarea rows={8} className="mono" aria-label={t('驱动草稿')} spellCheck={false} value={text}
          onChange={e => reset(e.target.value)} />
      </details>
      {!!state.error && <p className="form-error" role="alert">{displayError(state.error)}</p>}
      {current && <section className="driver-package">
        <strong>{current.manifest.name} · {current.manifest.version} · {current.manifest.id}</strong>
        <p>{current.manifest.source}</p>
        <p>{t('离线应答校验通过，仅验证解析规则。')} · {current.manifest.samples.length}</p>
        {current.manifest.fields.map(f => {
          const old = installed?.manifest.fields.find(item => item.key === f.key);
          const sample = current.manifest.samples.find(item => item.key === f.key);
          return <div key={f.key} className="driver-row">
            <strong>{plan && (!old ? '+ ' : format(old) !== format(f) ? '↻ ' : '= ')}{f.key}</strong>
            <code>{f.query}</code>
            <span>{sample?.response} → {sample?.expected} {f.unit}</span>
          </div>;
        })}
        {!!diff.length && <p>{t('升级后移除的字段')} · {diff.map(f => f.key).join(', ')}</p>}
        {onVerify && field && <div className="driver-tools">
          <select aria-label={t('驱动字段')} value={field.key} onChange={e => { setVerify(e.target.value); setNotice(''); }}>
            {current.manifest.fields.map(f => <option key={f.key}>{f.key}</option>)}
          </select>
          {!field.global && <select aria-label={t('通道')} value={ch} onChange={e => { setChannel(Number(e.target.value)); setNotice(''); }}>
            {Array.from({length:current.applied.channels},(_,i)=><option key={i} value={i+1}>CH{i+1}</option>)}
          </select>}
          <button className="button" type="button" onClick={() => { if (device) targetStamp.current = verificationStamp?.(device) ?? ''; setConfirm('verify'); }}>{t('验证一条实机查询')}</button>
        </div>}
        {plan && <div className="driver-tools">
          <button className="button" type="button" onClick={() => exportPackage(plan.manifest)}>{t('导出驱动包')}</button>
          <button className="button primary" type="button" onClick={() => setConfirm('install')}>{t(installed ? '升级驱动包' : '安装并启用')}</button>
        </div>}
      </section>}
      <p>{t('只新增只读参数。请核对命令和手册，切换驱动前先断开目标仪器。')}</p>
    </fieldset>
    {!!confirm && device && <div className="driver-confirm">
      <strong>{device.vendor} · {device.model} · {device.address}</strong>
      {confirm === 'detach' ? <p>{t('保留手工修改，永久删除此档案的历史版本与回退记录？')}</p>
        : confirm === 'verify' ? <p>{t('确认向已连接的目标仪器发送一次以下查询？')} <code>{command}</code></p>
        : <p>{t('只修改所选档案，确认继续？')} · {confirm === 'remove' ? t('卸载并恢复原映射') : confirm === 'rollback'
          ? t('回滚到') + ' ' + previous?.version : plan?.manifest.name + ' ' + plan?.manifest.version}</p>}
      <div className="driver-tools">
        <button type="button" className="button" onClick={() => setConfirm(undefined)}>{t('取消')}</button>
        <button type="button" className="button primary" onClick={() => void commit()}>{t(confirm === 'verify' ? '确认查询' : '确认修改驱动')}</button>
      </div>
    </div>}
    {(busy || notice) && <p role="status">{busy ? t('正在核验驱动…') : notice}</p>}
  </Dialog>;
}
