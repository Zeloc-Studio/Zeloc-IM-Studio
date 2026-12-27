import { featureLabels as labels } from './featureLabels';
import { useLayoutEffect, useRef, useState } from 'react';
import { Cable, RefreshCw, Waves } from 'lucide-react';
import { AdapterError, blockedBy, fieldUnit, maximum, type Value, type Field, type ChannelSnapshot } from './adapterCore';
import { outputParameters, type AdapterSession } from './adapterSession';
import { useLanguage, type MessageKey } from './i18n';
import { measurementModeForFunction } from './simulatedControls';
import { readAdapterSettings } from './adapterSnapshots';
import { commitOnBlur, parameterKey } from './generatorEdit';
import { confirmEdit, editedValue } from './adapterEdit';
import { Dialog } from './Dialog';
import { finishBeforeExit } from './DesktopLifecycle';
import './adapterControls.css';

const tokens: Record<string, MessageKey> = {
  ON: '已开启', OFF: '已关闭', SIN: '正弦波', SQU: '方波', RAMP: '斜坡波', PULS: '脉冲波', NOIS: '噪声',
  ARB: '任意波形', CONT: '连续', 'VOLT:DC': '直流电压', 'VOLT:AC': '交流电压', 'CURR:DC': '直流电流',
  'CURR:AC': '交流电流', RES: '电阻', FRES: '四线电阻', DIOD: '二极管', FREQ: '频率', PER: '周期', CAP: '电容',
};
const errorKeys: Record<AdapterError['code'], MessageKey> = {
  invalid: '无法识别仪器应答', range: '超出当前档位、通道或负载允许范围。', verify: '写入后回读不一致，请核对仪器。',
  readonly: '仅可读取', condition: '仪器状态已改变，请刷新参数。', overload: '超量程', unsupported: '暂不支持',
};

// 通道缓存仅属于当前连接。多路按顺序读取，同一仪器不能并行发命令。
export function useAdapterControls(session: AdapterSession | undefined, channel: number, id?: number) {
  const { t } = useLanguage();
  const [snapshots, setSnapshots] = useState<Record<number, ChannelSnapshot>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState<{ ch: number; field: Field; value: Value }>();
  const generation = useRef(0);
  const active = useRef(false);
  const a = session?.adapter;
  const kind = a?.kind;
  const all = kind === 'generator' || kind === 'supply' || (kind === 'scope' && !session?.custom);
  const label = (key: string) => Object.hasOwn(labels, key) ? t(labels[key]) : key;
  function show(value: Value | undefined) {
    if (value === undefined) return '—';
    if (value === 'CONT' && kind === 'dmm') return t('通断');
    return Object.hasOwn(tokens, value) ? t(tokens[value]) : String(value);
  }
  async function perform(ch: number, op?: { field: Field; value: Value }, sample = false, both = false) {
    if (!session || active.current) return;
    const start = generation.current;
    active.current = true;
    setBusy(true);
    setNotice('');
    const valid = () => start === generation.current;
    const publish = (n: number, result: ChannelSnapshot) => {
      if (valid()) setSnapshots(prev => ({ ...prev, [n]: result }));
    };
    try {
      if (op) {
        const result = await session.write(ch, op.field.key, op.value, snapshots[ch]?.data);
        publish(ch, result);
        // 全局设置变动后同步其余已经读取的通道，不能把旧时基留在相邻通道。
        if (kind === 'scope' && valid()) {
          const globals = session.adapter.fields.filter(f => f.global);
          setSnapshots(prev => Object.fromEntries(Object.entries(prev).map(([n, row]) => {
            const data = { ...row.data }, errors = { ...row.errors };
            for (const { key } of globals) {
              delete data[key]; delete errors[key];
              if (result.data[key] !== undefined) data[key] = result.data[key];
              if (result.errors[key]) errors[key] = result.errors[key];
            }
            return [n, { data, errors }];
          })));
        }
      } else if (sample) publish(ch, await session.read(ch, true));
      else await readAdapterSettings(session, ch, both, valid, publish);
      if (valid()) setDraft({});
    } catch (e) {
      if (start !== generation.current) return;
      if ((e instanceof Error ? e.message : String(e)) === 'INSTRUMENT_BUSY') {
        // 会话正由其他入口占用，尚未发出指令。保留已读设置，不自动重试写入。
        setNotice(t('仪器正在处理另一条指令，请稍后重试。'));
        if (op?.field.type === 'enum' || op?.field.values) setDraft({});
        return;
      }
      setNotice(e instanceof AdapterError ? label(e.field) + ' · ' + t(errorKeys[e.code]) +
        (e.actual === undefined ? '' : ' · ' + show(e.actual)) :
        (e instanceof Error ? e.message : String(e)));
      if (op) setDraft({});
      if (op && !(e instanceof AdapterError && e.code === 'range')) {
        publish(ch, { data: {}, errors: {} });
        // 只有已消费完整响应的校验错误可以再次读取。通讯超时可能有迟到的回复，不能补发。
        if (e instanceof AdapterError && !session.custom && valid()) {
          try { publish(ch, await session.read(ch)); }
          catch { /* 保留首个错误提示，等待用户重新连接或读取。 */ }
        }
      }
    } finally {
      if (start === generation.current) { active.current = false; setBusy(false); }
    }
  }
  const initial = all ? Math.min(channel, a?.channels ?? 1) : 1;
  const dirty = Object.keys(draft).some(k => draft[k] !== String(snapshots[channel]?.data[k] ?? ''));
  useLayoutEffect(() => {
    setSnapshots({}); setConfirm(undefined); setDraft({}); setNotice(''); setBusy(false);
    if (!a) return;
    const timer = window.setTimeout(() => {
      if (!session?.custom) void perform(initial, undefined, false, all);
    }, 0);
    return () => { generation.current++; active.current = false; window.clearTimeout(timer); };
  // 自定义适配表会在解析后生成新对象。虚拟会话按内容判定变化，避免重复清空编辑框。
  }, [id, session?.virtual ? JSON.stringify(a) : a, session?.virtual, session?.virtualRevision]);
  useLayoutEffect(() => { setConfirm(undefined); setDraft({}); }, [channel]);
  const live = session?.settings;
  useLayoutEffect(() => {
    if (!live || active.current || dirty || confirm) return;
    setSnapshots(previous => JSON.stringify(previous) === JSON.stringify(live) ? previous : live);
  }, [live]);
  const current = snapshots[channel];
  const data = current?.data ?? {};
  const locked = session?.match !== 'exact';
  function apply(ch: number, field: Field, value: Value) {
    if (!session || locked || busy || active.current || confirm) return;
    if (dirty && draft[field.key] === undefined && !(field.key === 'output' && value === 'OFF')) {
      setNotice(t('请先完成或撤销参数编辑。')); return;
    }
    if (!session.virtual && confirmEdit(session.adapter.kind, session.custom, field.key, value, snapshots[ch]?.data ?? {})) setConfirm({ ch, field, value });
    else void finishBeforeExit(perform(ch, { field, value }));
  }
  const output = a?.fields.find(f => f.key === 'output');
  function toggleOutput(n: number, live?: boolean) {
    const state = live === undefined ? snapshots[n]?.data.output : live ? 'ON' : 'OFF';
    if (output?.write && (state === 'ON' || state === 'OFF')) apply(n, output, state === 'ON' ? 'OFF' : 'ON');
  }
  const mode = kind === 'dmm' && a?.fields.find(f => f.key === 'mode');
  const meterModes = mode && mode.choices ? Object.keys(mode.choices).map(value =>
    ({ value, mode: measurementModeForFunction(value) })) : [];
  const standardModes = meterModes.length > 0 && meterModes.every(entry => entry.mode);
  function renderField(f: Field) {
    const k = f.key;
    if ((k === 'mode' && standardModes && !current?.errors.mode) || (k === 'output' && output?.write && !session?.custom && !locked && (kind === 'supply' || kind === 'generator') && !current?.errors.output) || (k === 'reading' && standardModes && !current?.errors.reading) || current?.errors[k]?.code === 'condition') return null;
    const actual = data[k];
    const unit = fieldUnit(f, data);
    const problem = current?.errors[k];
    const dependency = blockedBy(f.requires, data);
    const disabled = busy || locked || actual === undefined || !!dependency;
    const raw = draft[k] ?? String(actual ?? '');
    const options = f.values?.map(String) ?? (f.choices && Object.keys(f.choices));
    const max = maximum(f, channel, data);
    function commit(input: string) {
      if (disabled || active.current || confirm) return;
      const next = editedValue(f, input, channel, data);
      if (next === undefined) {
        setDraft({}); setNotice(t('参数未写入，请检查输入。')); return;
      }
      if (next === actual) { setDraft({}); setNotice(''); return; }
      // 只在用户操作时提交。等待回读期间保留选择值并锁定编辑，不让界面闪回旧选择。
      setDraft({ [k]: input });
      apply(channel, f, next);
    }
    const limit = f.min !== undefined && Number.isFinite(max) && !options ? f.min + ' … ' + max : '';
    const helper = problem ? t(errorKeys[problem.code]) : dependency
      ? label(dependency) + ' → ' + f.requires![dependency].map(show).join(' / ')
      : f.highImpedanceAt ? t('{value} Ω 表示高阻', { value: f.highImpedanceAt }) : limit;
    return <div className="adapter-field" key={k} title={f.query.replaceAll('{ch}', String(channel))}>
      <span>{label(k)} {unit && <small className="mono">{unit}</small>}</span>
      {f.write && !locked ? <div className="adapter-value">
        {options ? <select disabled={disabled || (dirty && draft[k] === undefined)} value={raw} aria-label={label(k)}
          onChange={e => commit(e.currentTarget.value)}>
          {!options.includes(raw) && <option value={raw}>{raw || '—'}</option>}
          {options.map(v => <option key={v} value={v}>{show(v)}</option>)}</select>
          : <input className="mono" type="number" step="any" min={f.min} max={Number.isFinite(max) ? max : undefined}
            aria-label={label(k)} disabled={disabled || (dirty && draft[k] === undefined)} value={raw}
            onChange={e => setDraft({ ...draft, [k]: e.target.value })}
            onBlur={e => { if (draft[k] !== undefined && commitOnBlur(e.relatedTarget)) commit(e.currentTarget.value); }}
            onKeyDown={e => parameterKey(e, () => { setDraft({}); setNotice(''); })} />}
      </div> : <strong className="mono">{show(actual)}</strong>}
      {helper && <small className={problem ? 'form-error' : 'muted'}>{helper}</small>}
    </div>;
  }
  function cancelConfirm() {
    setConfirm(undefined);
    setDraft({});
  }
  // 只改变控件的展示分组。字段依赖、命令发送和回读顺序仍按原始适配表处理。
  function generatorFields(fields: Field[]) {
    const signal = [], terminal = [], readback = [];
    for (const field of fields) {
      const control = renderField(field);
      if (!control) continue;
      if (['load', 'polarity', 'output'].includes(field.key)) terminal.push(control);
      else if (!field.write || locked) readback.push(control);
      else signal.push(control);
    }
    return <>
      {(signal.length > 0 || terminal.length > 0) && <div className="generator-groups">
        {signal.length > 0 && <section className="generator-group">
          <h3><Waves size={15} aria-hidden />{t('信号参数')}</h3>
          <div className="adapter-grid">{signal}</div>
        </section>}
        {terminal.length > 0 && <section className="generator-group generator-terminal">
          <h3><Cable size={15} aria-hidden />{t('输出端设置')}</h3>
          <div className="adapter-grid">{terminal}</div>
        </section>}
      </div>}
      {readback.length > 0 && <div className="adapter-grid generator-reported">{readback}</div>}
    </>;
  }
  const controls = a && session && <div className="adapter-controls">
    <div className="adapter-actions">
      <button type="button" className="button" disabled={busy} onClick={() => void perform(channel, undefined, false, all)}>
        <RefreshCw size={14}/>{t(busy ? '正在读取…' : '读取参数')}</button>
      {kind === 'dmm' && a.fields.some(f => f.key === 'reading') &&
        <button className="button" type="button" disabled={busy || session.sampling}
          onClick={() => void perform(channel, undefined, true)}>{t('单次测量')}</button>}
      {session.sampleContinuously && <button type="button" className="button" aria-pressed={session.sampling}
        disabled={busy && !session.sampling} onClick={() => session.sampleContinuously?.(!session.sampling)}>
        {t(session.sampling ? '停止采集' : '连续采集')}</button>}
      {dirty && !busy && !confirm && <button type="button" className="text-button"
        onClick={() => { setDraft({}); setNotice(''); }}>{t('撤销更改')}</button>}
      {a.channels > 1 && <span className="mono">CH{channel}</span>}
    </div>
    {locked && <p className="muted">{t('仪器仅报告系列名，无法确认子型号，当前仅开放读取。')}</p>}
    {kind === 'generator' && !locked && !session.custom && <p className="muted">{t('参数编辑完成后自动应用。')}</p>}
    {session.custom && <p className="muted">{t('自定义映射，请核对命令后手动读取。')}</p>}
    {kind === 'dmm' && !session.virtual && <p className="muted">{t('采样会触发测量。切档可能重置量程、积分时间和触发设置。')}</p>}
    {notice && <p role="alert" className="form-error">{notice}</p>}
    {kind === 'generator' ? generatorFields(a.fields) : <div className="adapter-grid">{a.fields.map(renderField)}</div>}
    {confirm && <Dialog title={t('确认写入仪器')} close={cancelConfirm}>
      <strong>{a.vendor} · CH{confirm.ch} · {label(confirm.field.key)} → {show(confirm.value)}</strong>
      <p className="mono">{confirm.field.write?.replaceAll('{ch}', String(confirm.ch)).replace('{value}', String(confirm.value))}</p>
      {confirm.field.key === 'output' && confirm.value !== 'OFF' && <>
        <p>{outputParameters(a).map(f => {
          const values = snapshots[confirm.ch]?.data ?? {};
          if (values[f.key] === undefined) return null;
          return label(f.key) + ' ' + show(values[f.key]) + ' ' + fieldUnit(f, values);
        }).filter(Boolean).join(' · ')}</p>
        <p>{t('请核对负载、接线与当前设置。确认后将开启实物输出。')}</p>
      </>}
      {kind === 'supply' && confirm.field.key === 'output' && confirm.value !== 'OFF' &&
        <p>{t('开启前请核对接线、负载、跟踪或串并联模式及各通道限值。')}</p>}
      <div className="dialog-actions">
        <button type="button" className="button" onClick={cancelConfirm}>{t('取消')}</button>
        <button type="button" className="button primary" onClick={() => {
          setConfirm(undefined); void finishBeforeExit(perform(confirm.ch, confirm));
        }}>{t('确认写入')}</button>
      </div>
    </Dialog>}
  </div>;
  const modeButtons = mode && standardModes ? {
    entries: meterModes, disabled: busy || locked || !mode.write || data.mode === undefined,
    select: (value: string) => apply(channel, mode, value),
  } : undefined;
  return { controls, snapshots, data, busy, show, toggleOutput, modeButtons, canSwitch: !!output?.write && !locked };
}
