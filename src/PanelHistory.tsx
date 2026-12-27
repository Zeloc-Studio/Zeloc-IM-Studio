import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import './panelHistory.css';
import { History, Square, Trash2 } from 'lucide-react';
import { Dialog } from './Dialog';
import { finishBeforeExit } from './DesktopLifecycle';
import { useLanguage, type MessageKey } from './i18n';
import { makeId, type Device } from './model';
import { useStored, recoveryNotes } from './storage';
import { observePanel, panelBinding, parameter, queryStep, recordedFlow, simulatedStep, type Step } from './panelRecording';
import { validNode, workflowIssue, type NodeData, type Workflow } from './workflow';
import { capture, differences, restoreSnapshot, snapshotKey, type Snapshot, type Target } from './panelSnapshot';
import type { CommandReply } from './engine';

type Send = (d: Device, command: string, reply?: string, timeout?: number, generation?: number) => Promise<CommandReply>;
type Draft = { sim: boolean; steps: Step[]; active: boolean; skipped: number; session: string };
function describe(data: NodeData) {
  switch (data.kind) {
    case 'action': return data.feature === 'dcVoltageNplc' ? data.value + ' PLC' : data.value + ' s/div';
    case 'output': return data.channel + ' · ' + data.voltage + ' V / ' + data.limit + ' A';
    case 'generator': return data.channel + ' · ' + data.wave + ' · ' + data.frequency + ' Hz / ' + data.amplitude + ' Vpp';
    case 'switchOutput': return data.channel + ' · OFF';
    case 'scpi': return data.command;
  }
}

export function usePanelHistory(devices: Device[], sim: boolean, target: Target | undefined, running: boolean,
  publish: (flow: Workflow) => void, send?: Send) {
  const { t } = useLanguage();
  const [open, setOpen] = useState<'snap' | 'review'>();
  const [revision, setRevision] = useState(0);
  const [draft, setDraft] = useState<Draft>();
  const [notes, setNotes] = useState(() => [...recoveryNotes]);
  const [name, setName] = useState('');
  const [delays, setDelays] = useState(false);
  const { d, view } = target ?? {};
  const key = target && snapshotKey(target);
  const session = draft?.session;
  const stop = () => setDraft(old => old && { ...old, active: false });
  useEffect(() => {
    if (draft?.active && (draft.sim !== sim || running)) stop();
  }, [sim, running, draft?.active, draft?.sim]);
  useEffect(() => { setOpen(undefined); }, [key]);
  function record(data?: NodeData) {
    if (!draft?.active || draft.sim !== sim || !d || running) return;
    const time = performance.now();
    const step = data && validNode(data, [d]) ? { id: makeId(), binding: panelBinding(d), time, data } : undefined;
    setDraft(old => {
      if (!old?.active || old.session !== session) return old;
      if (!step) return { ...old, skipped: old.skipped + 1 };
      const steps = [...old.steps, step];
      return { ...old, active: steps.length < 64, steps };
    });
  }
  const panel = view && d && !sim && draft?.active ? observePanel(d, view, record) : view;
  function review() { stop(); setOpen('review'); }
  const command: Send | undefined = send && draft?.active ? async (...args) => {
    const reply = await send(...args);
    if (reply.supported && !reply.error) record(queryStep(args[0], args[1]));
    return reply;
  } : send;
  const bindings = open === 'review' ? new Map(devices.map(d => [panelBinding(d), d.model])) : undefined;
  return {
    revision, panel, command,
    setting: (next: ReturnType<Target['get']>) => {
      if (!target) return;
      if (draft?.active && sim) record(simulatedStep(target.d, target.get(next.channel), next));
      target.put(next);
    },
    scope: (next: Target['scope']) => {
      if (!target) return;
      if (draft?.active && sim) record(target.scope.scale !== next.scale ? parameter(target.d, next.scale / 1000) : undefined);
      target.putScope(next);
    },
    recordScope: (value?: number | null) => { if (d && !sim) record(parameter(d, value)); },
    button: <button className="button" type="button" aria-haspopup="dialog" onClick={() =>
      setOpen(draft || d?.kind === 'generic' ? 'review' : 'snap')}><History size={14}/>{t('快照与录制')}</button>,
    status: draft && <button type="button" className="text-button" onClick={review}>
      {draft.active && <Square size={12}/>} {t(draft.active ? '录制中' : '操作录制')} · {draft.steps.length}</button>,
    dialog: notes.length ? <Dialog title={t('配置恢复')} close={() => setNotes([])}>
      <p>{t('已修复本地配置，请核对设备与工作流后再使用实机。')}</p>
      {notes.map(([key, backup]) => <p key={key}>{key} · {t(backup ? '上次有效版本' : '初始值')}</p>)}
      <button type="button" className="button" onClick={() => setNotes([])}>{t('已知悉')}</button>
    </Dialog> : open && <HistoryDialog {...{ open, setOpen, target, running }} restored={() => setRevision(n => n + 1)}>
      <p>{t('录制期间可切换设备。支持直流电压积分时间、电源设定、基础波形、时基、关闭通道输出和终端查询。')}</p>
      <p>{t('只生成草稿，不自动运行。不会录入开启输出、终端写入或轮询。')}</p>
      {!draft ? <button className="button primary" type="button" disabled={running} onClick={() => {
        setName(t('面板操作') + ' ' + new Date().toLocaleTimeString());
        setDraft({ active: true, session: makeId(), sim, steps: [], skipped: 0 }); setOpen(undefined);
      }}>{t('开始录制操作')}</button> :
      <Review {...{draft, name, setName, delays, setDelays, devices, bindings: bindings ?? new Map(), running, stop}}
        remove={id => setDraft(id ? { ...draft, steps: draft.steps.filter(s => s.id !== id) } : undefined)}
        publish={flow => { setOpen(undefined); setDraft(undefined); publish(flow); }} />}
    </HistoryDialog>,
  };
}

function Review({ draft, name, setName, delays, setDelays, devices, bindings, running, stop, remove, publish }: {
  draft: Draft; name: string; setName: (name: string) => void; delays: boolean; setDelays: (value: boolean) => void;
  devices: Device[]; bindings: Map<string, string>; running: boolean; stop: () => void;
  remove: (id?: string) => void; publish: (flow: Workflow) => void;
}) {
  const { t } = useLanguage();
  const missing = draft.steps.some(s => !bindings.has(s.binding));
  const problem = draft.steps.length && !missing ? workflowIssue(recordedFlow(draft.steps, name, delays), devices) : undefined;
  return <>
    <strong>{t(draft.sim ? '模拟环境' : '实机')} · {draft.steps.length} / 64</strong>
    {draft.skipped > 0 && <p>{t('已跳过 {count} 次无法转换的操作', { count: draft.skipped })}</p>}
    {draft.steps.length === 64 && <p>{t('最多录制 64 步，已停止。')}</p>}
    {draft.steps.map((step, i) => <div key={step.id} className="ph-row">
      <span>{i + 1}. {bindings.get(step.binding) ?? '⚠'} · {describe(step.data)}</span>
      <button className="icon-button" type="button" aria-label={t('删除')} disabled={draft.active} onClick={() => remove(step.id)}><Trash2 size={14}/></button>
    </div>)}
    {draft.active ? <button type="button" className="button" onClick={stop}>{t('停止并审阅')}</button> : <>
      <label>{t('录制名称')} <input value={name} maxLength={80} onChange={e => setName(e.target.value)}/></label>
      <label><input type="checkbox" checked={delays} onChange={e => setDelays(e.target.checked)}/> {t('保留操作间隔，每步最长 30 秒')}</label>
      {(missing || problem) && <p className="form-error">{t(missing ? '仪器档案已变更，请移除相关步骤。' : problem!)}</p>}
      <div className="ph-row"><button type="button" className="button" onClick={() => remove()}>{t('清空步骤')}</button>
        <button type="button" className="button primary" disabled={running || missing || !!problem || !draft.steps.length || !name.trim()}
          onClick={() => publish(recordedFlow(draft.steps, name, delays))}>{t('生成并编辑工作流')}</button></div>
    </>}
  </>;
}

type Preview = { snapshot: Snapshot; current: Snapshot['state']; rows: ReturnType<typeof differences> };
function HistoryDialog({ open, setOpen, target, running, restored, children }: {
  open: 'snap' | 'review'; setOpen: (value?: 'snap' | 'review') => void; target?: Target; running: boolean;
  restored: () => void; children: React.ReactNode;
}) {
  const { t } = useLanguage();
  const [persistent, setPersistent] = useState(true);
  const [list, setList] = useStored<Snapshot[]>('panelSnapshots', () => [], items =>
    Array.isArray(items) ? items.filter(s => s && typeof s.name === 'string' && Number.isFinite(s.time) && s.state).slice(0, 24) : [], setPersistent);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [deleting, setDeleting] = useState<Snapshot>();
  const [preview, setPreview] = useState<Preview>();
  const [selected, setSelected] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const key = target && snapshotKey(target);
  const generation = target?.view?.connectionId;
  const allowed = !!target && !running && (target.sim || target.view?.status === 'connected' && !target.view.workflowBusy);
  const live = useRef(false);
  const pending = useRef(false);
  const epoch = useRef(0);
  useLayoutEffect(() => {
    live.current = allowed;
    setPreview(undefined);
    return () => { epoch.current++; live.current = false; };
  }, [key, allowed, generation]);
  async function run(action: 'save' | 'compare' | 'restore', snapshot?: Snapshot) {
    if (!target || !key || pending.current || !allowed) return;
    const initial = epoch.current;
    const guard = () => live.current && epoch.current === initial;
    pending.current = true;
    setBusy(true); setNotice(''); setPreview(undefined); setSelected([]);
    const done: string[] = [];
    try {
      if (preview && action === 'restore') {
        await restoreSnapshot(target, preview.snapshot, preview.current, selected, guard, k => done.push(k));
        setNotice(t('已完成恢复并核对') + ' · ' + done.join(', '));
      } else {
        const current = await capture(target, guard);
        if (!guard()) throw Error('SESSION_LOST');
        if (snapshot) setPreview({ snapshot, current, rows: differences(target, snapshot, current) });
        else {
          const next = { name: name.trim() || target.d.model + ' · ' + new Date().toLocaleString(),
            binding: key, time: Date.now(), state: current };
          setList(old => [next, ...old].slice(0, 24)); setName('');
        }
      }
    } catch (e) {
      setNotice((action === 'restore' ? t('操作已停止，请核对设备。已完成项') + ' ' + (done.join(', ') || '—')
        : t('设备状态已变或不可读取，请重新比较。')) + ' · ' + String(e).slice(0, 180));
    } finally {
      if (action === 'restore') restored();
      pending.current = false; setBusy(false);
    }
  }
  const label = (key: string) => Object.hasOwn(labels, key) ? t(labels[key]) : key;
  const snapshots = list.filter(s => s.binding === key);
  return <Dialog title={t('快照与录制')} className="panel-history" close={busy ? undefined : () => setOpen(undefined)}>
    <div className="ph-body">
      <div className="ph-tabs">
        {target && target.d.kind !== 'generic' && <button type="button" disabled={busy} className={'button' + (open === 'snap' ? ' primary' : '')}
          onClick={() => setOpen('snap')}>{t('设置快照')}</button>}
        <button className={'button' + (open === 'review' ? ' primary' : '')} type="button" disabled={busy}
          onClick={() => setOpen('review')}>{t('操作录制')}</button>
      </div>
      {open === 'review' ? children : target && <>
        <strong>{target.d.model} · {t(target.sim ? '模拟环境' : '实机')}</strong>
        <p>{t('仅显示同一档案、地址和环境的快照，最多保留 24 份。')}</p>
        <div className="ph-row">
          <input maxLength={80} value={name} onChange={e => setName(e.target.value)} placeholder={t('快照名称')} aria-label={t('快照名称')}/>
          <button className="button primary" type="button" disabled={busy || !allowed} onClick={() => void finishBeforeExit(run('save'))}>
            {busy ? '…' : t('读取并保存')}</button>
        </div>
        {!persistent && <p className="form-error">{t('未保存，请检查本地存储空间。')}</p>}
        {notice && <p role="status">{notice}</p>}
        {snapshots.map(s => <div key={s.time}>
          <div className="ph-row">
            <span>{s.name}</span>
            <button className="button" type="button" disabled={busy || !allowed}
              onClick={() => void finishBeforeExit(run('compare', s))}>{t('读取并比较')}</button>
            {deleting === s ? <>
              <button type="button" className="button" onClick={() => setDeleting(undefined)}>{t('取消')}</button>
              <button type="button" className="button" disabled={busy} onClick={() => { setList(old => old.filter(item => item !== s)); setPreview(undefined); }}>{t('确认删除')}</button>
            </> : <button type="button" className="icon-button" disabled={busy} aria-label={t('删除这份快照')} onClick={() => setDeleting(s)}><Trash2 size={14}/></button>}
          </div>
          <details><summary>{t('保存的设置')} · {new Date(s.time).toLocaleString()}</summary><pre>{JSON.stringify(s.state, null, 2)}</pre></details>
          {preview?.snapshot === s && <div className="ph-compare">
            <strong>{t(preview.rows.length ? '当前值 → 快照值' : '当前设置与快照一致。')}</strong>
            {!target.sim && <p>{t('实机仅恢复可核验参数，不切换档位、阻抗或输出。请先核对接线与负载。')}</p>}
            {preview.rows.map(row => <label key={row.key}>
              <input type="checkbox" disabled={!row.apply || busy} checked={selected.includes(row.key)}
                onChange={e => setSelected(e.target.checked ? [...selected, row.key] : selected.filter(k => k !== row.key))}/>
              <b>{row.key.split(' ').map(label).join(' ')}</b> · {summary(row.before, row.after, label)} → {summary(row.after, row.before, label)}
            </label>)}
            {preview.rows.some(r => !r.apply) && <p>{t('部分参数仅可比较')}</p>}
            {preview.rows.some(r => r.apply) && <button type="button" className="button primary" disabled={busy || !selected.length || !allowed}
              onClick={() => void finishBeforeExit(run('restore'))}>{t('确认恢复选中项')}</button>}
          </div>}
        </div>)}
      </>}
    </div>
  </Dialog>;
}

const labels: Record<string, MessageKey> = {
  range: '量程', autoZero: '自动调零', inputImpedance: '输入阻抗', impedance: '输入阻抗',
  wave: '波形', amplitude: '幅值', phase: '相位', offset: '直流偏置', frequency: '频率',
  timebase: '水平时基', slope: '触发斜率', edge: '触发源', volts: '垂直档位', nplc: 'NPLC',
  limit: '电流限制', currentLimit: '电流限制', voltage: '设定电压', setVoltage: '设定电压',
  output: '输出', polarity: '极性', Scope: '示波器', mode: '模式', scale: '水平时基',
};
function summary(value: unknown, other: unknown, label: (key: string) => string): string {
  if (value && typeof value === 'object') return Object.entries(value)
    .filter(([key, v]) => JSON.stringify(v) !== JSON.stringify((other as Record<string, unknown>)?.[key]))
    .map(([key, v]) => label(key) + ' ' + JSON.stringify(v)).join(' · ').slice(0, 320) || '—';
  return String(value ?? '—');
}
