import { useLayoutEffect, useRef, useState } from 'react';
import { finishBeforeExit } from './DesktopLifecycle';
import { Dialog } from './Dialog';
import { commitOnBlur, parameterKey } from './generatorEdit';
import { useLanguage, type MessageKey } from './i18n';
import type { SupplyChange, SupplyControl } from './supplyControl';
import type { PhysicalSupplyReading } from './widgetData';
import './supplyControls.css';

type Numeric = 'setVoltage' | 'currentLimit';
const labels = { setVoltage: '设定电压', currentLimit: '电流限制' } as const;
const units = { setVoltage: 'V', currentLimit: 'A' };
type Request = { change: SupplyChange; expected: PhysicalSupplyReading };
type Draft = { field: Numeric; text: string; expected: PhysicalSupplyReading };
const issues: Record<string, MessageKey> = {
  INSTRUMENT_BUSY: '仪器正在处理另一条指令，请稍后重试。',
  SUPPLY_TRACKING: '跟踪模式下两路电压联动，请先在仪器上退出跟踪模式。',
  SUPPLY_RANGE: '参数无效或超出范围',
  SUPPLY_CHANNEL: '电源通道已变更，请重新选择。',
  SUPPLY_CHANGED: '电源设置已变化，请核对回读值后重试。',
  SUPPLY_UNVERIFIED: '无法核实电源通道或设置，未写入。',
};

export function useSupplyControls(control: SupplyControl | undefined, reading: PhysicalSupplyReading | undefined,
  channel: string, connectionId?: number,simulation=false) {
  const { t } = useLanguage();
  const [draft, edit] = useState<Draft>();
  const [confirm, setConfirm] = useState<Request>();
  const [notice, setNotice] = useState<MessageKey>();
  const [masterAction, setMasterAction] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const generation = useRef(0);
  useLayoutEffect(() => {
    generation.current++;
    edit(undefined);
    setConfirm(undefined);
    setNotice(undefined);
  }, [channel, connectionId]);

  async function write({ change, expected }: Request, confirmed = false) {
    if (!control || running.current) return;
    const current = generation.current;
    running.current = true;
    setBusy(true);
    setMasterAction(change.field === 'masterOutput');
    setNotice(undefined);
    try {
      await finishBeforeExit(control.write(change, expected, confirmed));
      if (current === generation.current) setNotice('已回读确认');
    } catch (error) {
      if (current === generation.current) setNotice(issues[(error as Error).message] ?? '电源写入结果未确认，请核对仪器实际状态。');
    } finally {
      if (current === generation.current) edit(undefined);
      running.current = false;
      setBusy(false);
    }
  }

  function request(change: SupplyChange, expected = reading) {
    if (!control || !expected || running.current || confirm) return;
    if (control.needsConfirmation(change, expected)) setConfirm({ change, expected });
    else void write({ change, expected });
  }

  function toggle(name: string) {
    const output = reading?.channels[name]?.output;
    if (!control || busy || output === undefined || (draft && !output)) return;
    return () => request({ channel: name, field: 'output', value: !output });
  }

  const state = reading?.channels[channel];
  const fieldChange = draft && { channel, field: draft.field, value: draft.text.trim() ? Number(draft.text) : NaN };
  const valid = !!(fieldChange && control?.valid(fieldChange));
  function commit(field: Numeric) {
    if (!draft || draft.field !== field || running.current || confirm) return;
    edit(undefined);
    if (!valid || !fieldChange) { setNotice('参数无效或超出范围'); return; }
    if (!state || state.output === undefined || state[field] === undefined) {
      setNotice('无法核实电源通道或设置，未写入。');
      return;
    }
    if (fieldChange.value === state[field]) return;
    // 编辑期间可能已在仪器面板切换输出，不能沿用过期的确认方式。
    if (draft.expected.channels[channel]?.output !== state.output) {
      setNotice('电源设置已变化，请核对回读值后重试。');
      return;
    }
    request(fieldChange, draft.expected);
  }
  function input(field: Numeric) {
    if (!control) return null;
    const max = field === 'setVoltage' ? control.voltageLimit(channel) : control.currentLimit;
    const active = draft?.field === field;
    return <label>
      <span>{t(labels[field])} · 0–{max} {units[field]}</span>
      <input className="mono" type="number" min={0} max={max} step="0.001" placeholder="---"
        disabled={!reading || state?.output === undefined || state[field] === undefined}
        readOnly={busy || !!confirm}
        aria-invalid={active && !valid}
        value={active ? draft.text : state?.[field] ?? ''}
        onChange={e => {
          if (!reading || running.current || confirm) return;
          edit({ field, text: e.target.value, expected: active ? draft.expected : reading });
          setNotice(undefined);
        }}
        onKeyDown={e => parameterKey(e, () => { edit(undefined); setNotice(undefined); })}
        onBlur={e => {
          if (commitOnBlur(e.relatedTarget)) commit(field);
          else edit(undefined);
        }} />
    </label>;
  }
  const feedback = busy ? <span role="status">{t('正在写入电源设置…')}</span> : notice &&
    <span role="status" className={notice === '已回读确认' ? 'muted' : 'form-error'}>{t(notice)}</span>;
  const master = control && <div className="panel supply-master" role="group" aria-label={t('总输出')}>
    <div className="supply-master-state">
      <strong>{t('总输出')}</strong>
      <span className="muted">{t(reading?.output === undefined ? '等待读数' : reading.output ? '已开启' : '已关闭')}</span>
    </div>
    <div className="supply-master-actions">
      <button type="button" className="button" disabled={busy || !!draft || !control.channels.every(c => reading?.channels[c]?.output !== undefined)}
        onClick={() => request({ field: 'masterOutput', value: true })}>{t('全部开启')}</button>
      <button type="button" className="button" disabled={busy || !reading}
        onClick={() => request({ field: 'masterOutput', value: false })}>{t('全部关闭')}</button>
    </div>
    {masterAction && feedback}
  </div>;
  const controls = control && <section className="supply-controls" aria-label={t(simulation?'输出设置':'实机电源控制')}>
    <div className="supply-switches">
      <h3>{t('输出设置')} · {channel}</h3>
      <button type="button" className="button" disabled={!toggle(channel)} onClick={toggle(channel)}>
        {channel} · {t(state?.output === undefined ? '等待读数' : state.output ? '关闭输出' : '开启输出')}
      </button>
    </div>
    <form onSubmit={e => e.preventDefault()}>
      {input('setVoltage')}{input('currentLimit')}
    </form>
    {draft && !valid && <span className="form-error">{t('参数无效或超出范围')}</span>}
    {!masterAction && feedback}
  </section>;
  const dialog = control && confirm && <Dialog title={t('确认写入仪器')} close={() => setConfirm(undefined)}>
    <strong>{confirm.change.field === 'masterOutput' ? t('全部开启') : confirm.change.channel + ' · ' +
      (confirm.change.field === 'output' ? t('开启输出') :
        t(labels[confirm.change.field]) + ' → ' + confirm.change.value + ' ' + units[confirm.change.field])}</strong>
    {(confirm.change.field === 'masterOutput' ? control.channels : [confirm.change.channel]).map(name => {
      const item = confirm.expected.channels[name];
      return <p key={name} className="mono">{name} · {item?.setVoltage ?? '---'} V · {item?.currentLimit ?? '---'} A</p>;
    })}
    <p>{t(confirm.change.value === true ? '开启前请核对接线、负载、跟踪或串并联模式及各通道限值。'
      : '此操作会改变实机输出，请先核对负载与接线。')}</p>
    <div className="dialog-actions">
      <button type="button" className="button" onClick={() => setConfirm(undefined)}>{t('取消')}</button>
      <button type="button" className="button primary" onClick={() => {
        setConfirm(undefined);
        void write(confirm, true);
      }}>{t('确认写入')}</button>
    </div>
  </Dialog>;
  return { controls, master, dialog, toggle };
}
