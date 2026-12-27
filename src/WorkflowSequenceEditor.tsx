import { useState } from 'react';
import { ArrowDown, ArrowUp, CircleStop, GitFork, Play, Plus, Trash2 } from 'lucide-react';
import { Dialog } from './Dialog';
import { useLanguage } from './i18n';
import { kindLabel, makeId, type Device } from './model';
import { useStored } from './storage';
import type { useWorkflowSession } from './useWorkflowSession';
import type { Workflow } from './workflow';
import { WorkflowResults } from './WorkflowResults';
import type { WorkflowRun } from './workflowRunner';
import { runStateLabels } from './workflowReport';
import { newCall, restoreSequences, sequenceSlots, type Sequence, type SequenceCall, type SequencePlan } from './workflowSequence';

type Context = {
  workflows: Workflow[]; devices: Device[]; selectedId?: string; session: ReturnType<typeof useWorkflowSession>;
};
type Phase = 'edit' | 'review' | 'run';
type Source = { branch: string; output: string; name: string };

function CallInputs({ flow, devices, sources, branch, change }: {
  flow: Workflow; devices: Device[]; sources: Source[]; branch: SequenceCall; change: (next: SequenceCall) => void;
}) {
  const { t } = useLanguage();
  const slots = [...sequenceSlots(flow, devices)];
  const params = flow.nodes.flatMap(n => n.data.kind === 'parameter' ? [{ id: n.id, data: n.data, title: n.title }] : []);
  if (!slots.length && !params.length) return null;
  function setInput(id: string, value?: SequenceCall['inputs'][string]) {
    const inputs = { ...branch.inputs };
    if (value === undefined) delete inputs[id];
    else inputs[id] = value;
    change({ ...branch, inputs });
  }
  return <details className="sequence-fields">
    <summary>{t('子流程参数与仪器')} · {slots.length + params.length}</summary>
    {slots.map(([id, kind]) => {
      const value = branch.devices[id];
      const original = devices.find(d => d.id === id);
      const options = devices.filter(d => d.kind === kind);
      return <label key={id}>{t(kindLabel[kind])} · {original?.model ?? id}
        <select value={value || ''} onChange={event => {
          const next = { ...branch.devices };
          if (event.target.value) next[id] = event.target.value;
          else delete next[id];
          change({ ...branch, devices: next });
        }}>
          <option value="">{t('保留原绑定')} · {original?.address || id}</option>
          {value && !options.some(d => d.id === value) && <option disabled value={value}>{value}</option>}
          {options.map(d => <option key={d.id} value={d.id}>{d.model} · {d.address}</option>)}
        </select>
      </label>;
    })}
    {params.map(({ id, data, title }) => {
      const assigned = branch.inputs[id];
      const source = typeof assigned === 'object' ? sources.findIndex(s => s.branch === assigned.branch && s.output === assigned.output) : -1;
      const mode = assigned === undefined ? '' : typeof assigned === 'string' ? 'override' : String(source);
      return <label key={id}>{title || data.name || id} · {data.min} … {data.max} {data.unit}
        <select value={mode} aria-label={t('参数来源')} onChange={event => {
          const v = event.target.value;
          if (!v) return setInput(id);
          if (v === 'override') return setInput(id, String(data.value));
          const pick = sources[Number(v)];
          if (pick) setInput(id, { branch: pick.branch, output: pick.output });
        }}>
          <option value="">{t('子流程原值')} · {data.value} {data.unit}</option>
          <option value="override">{t('本次调用指定值')}</option>
          {mode === '-1' && <option value="-1" disabled>{t('缺少上游发布节点')}</option>}
          {sources.map((s, index) => <option key={index} value={index}>{s.name}</option>)}
        </select>
        {mode === 'override' && <input type="number" step="any" min={data.min} max={data.max}
          value={String(assigned)} onChange={e => setInput(id, e.target.value)} />}
      </label>;
    })}
    {params.length > 0 && sources.length > 0 && <small>{t('前序数值使用发布节点的最后一个值，必须与输入参数单位一致。')}</small>}
  </details>;
}

function PlanDetails({ plan }: { plan: SequencePlan }) {
  const { t } = useLanguage();
  const jobs = plan.stages.flat();
  const physical = jobs.flatMap(job => job.review ? [job.review] : []);
  return <>
    <strong>{plan.sequence.name} · {t(plan.physical ? '实机运行' : '模拟环境')}</strong>
    <p>{t('所有子流程已预检。请核对参数、接线和输出范围后运行。')}</p>
    {jobs.map(({ call, title, flow, after, review }) => <section className="sequence-stage" key={call.id}>
      <strong>{title}</strong>
      {!!after.length && <p>{t('共用仪器，接续前一分支执行')}</p>}
      {flow.nodes.map(({ id, data }) => {
        if (data.kind !== 'parameter') return null;
        const source = call.inputs[id];
        const value = typeof source === 'object' ? jobs.find(job => job.call.id === source.branch)?.title + ' / ' + source.output : data.value;
        return <code key={id}>{data.name || id} · {value} {data.unit}</code>;
      })}
      {review && [...review.instruments, ...review.changes, ...review.limits].map((line, index) => <code key={index}>{line}</code>)}
    </section>)}
    {physical.some(p => p.limits.length) && <p>{t('请核对接线、负载、输出范围和限流。相关通道须先关闭，部分驱动会在扫描点之间关断再开启。停止或结束时尝试关闭本次输出，设置值保留。')}</p>}
    {physical.some(p => p.meter) && <p>{t('请先在万用表上选好档位并核对接线。实机不使用模拟负载。')}</p>}
    {physical.some(p => p.scope) && <p>{t('请启用两个示波器通道并连续采集。扫频会临时调整时基并暂停采集，随后尝试恢复。实测波形不经过模拟传递函数。')}</p>}
    {physical.some(p => p.generator) && <p>{t('信号源使用零偏置、零相位，保留负载设置。')}</p>}
    {physical.some(p => p.directWrites) && <p className="workflow-write-note">{t('通用写入可能改变仪器状态或开启输出。结束、停止或超时都不会自动撤销，请自行关断并核对。')}</p>}
    <p>{t('同一仪器的分支按顺序运行。每个子流程独立收尾。')}</p>
  </>;
}

function BranchResult({ title, run }: { title: string; run: WorkflowRun }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  return <details className="sequence-stage" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{title} · {t(runStateLabels[run.status])} · {run.points.length}</summary>
    {run.log.at(-1)?.detail && <p>{run.log.at(-1)?.detail}</p>}
    {open && <WorkflowResults name={title} run={run} />}
  </details>;
}

export function WorkflowSequenceEditor({ workflows, devices, selectedId, session }: Context) {
  const { t } = useLanguage();
  const [saved, setSaved] = useState(true);
  const [all, setAll] = useStored<Sequence[]>('workflowSequences', () => [], restoreSequences, setSaved);
  const [selected, setSelected] = useState('');
  const [phase, setPhase] = useState<Phase>();
  const [remove, setRemove] = useState(false);
  const [error, setError] = useState('');
  const [plan, setPlan] = useState<SequencePlan>();
  const state = session.session?.run.physical === !session.enabled ? session.sequenceState : undefined;
  const active = session.session?.run.status === 'running';
  const running = active && !!state;
  const result = state && session.session?.run;
  const mode = running ? 'run' : phase;
  const current = all.find(x => x.id === (mode === 'run' ? state?.id : selected)) ?? all[0];
  const label = (flow: Workflow) => flow.name || t(flow.template ?? '未命名工作流');
  const freshCall = () => newCall(selectedId || workflows[0].id);

  function switchTo(id: string) {
    setSelected(id);
    setError('');
    setRemove(false);
  }
  function create() {
    const entry = { id: makeId(), name: t('编排 {n}', { n: all.length + 1 }), stages: [[freshCall()]] };
    setAll([...all, entry]);
    switchTo(entry.id);
  }
  function open() {
    if (!all.length) create();
    else switchTo(running ? state!.id : current.id);
    setPhase(running ? 'run' : 'edit');
  }
  function update(changes: Partial<Sequence>) {
    setError('');
    setAll(all.map(item => item.id === current.id ? { ...item, ...changes } : item));
  }
  function replaceStage(index: number, next: SequenceCall[]) {
    update({ stages: current.stages.map((stage, i) => i === index ? next : stage) });
  }
  function move(index: number, by: number) {
    const stages = current.stages.slice();
    stages.splice(index + by, 0, ...stages.splice(index, 1));
    update({ stages });
  }
  function check() {
    const reviewed = session.reviewSequence(current, workflows);
    if (!reviewed.plan) return setError(reviewed.error);
    setError('');
    session.clearError();
    setPlan(reviewed.plan);
    setPhase('review');
  }
  function earlier(index: number) {
    return current.stages.slice(0, index).flatMap((stage, i) => stage.flatMap((branch, j) => {
      const flow = workflows.find(w => w.id === branch.workflow);
      if (!flow) return [];
      return flow.nodes.flatMap(n => n.data.kind === 'publish' && n.data.mode === 'number'
        ? [{ branch: branch.id, output: n.id, name: (i + 1) + '.' + (j + 1) + ' · ' + label(flow) + ' / ' + (n.data.name || n.id) }] : []);
    }));
  }

  return <>
    <button type="button" className={'button' + (running ? ' primary' : '')} aria-haspopup="dialog"
      disabled={!workflows.length || active && !running} onClick={open}
      title={running ? t('编排运行中，点击查看进度或停止。') : undefined}>
      <GitFork size={15} />{t(running ? '子流程编排中' : '子流程编排')}
    </button>
    {phase && current && <Dialog title={t('子流程编排')} className="sequence-dialog" close={() => setPhase(undefined)}>
      <div className="sequence-body">
        {mode === 'edit' && <>
          <div className="sequence-commands">
            <select aria-label={t('选择编排')} value={current.id} onChange={e => switchTo(e.target.value)}>
              {all.map(item => <option value={item.id} key={item.id}>{item.name || t('未命名工作流')}</option>)}
            </select>
            <button className="button" type="button" onClick={create}><Plus size={14}/>{t('新建编排')}</button>
            <button className="button" type="button" onClick={() => setRemove(true)}><Trash2 size={14}/>{t('移除编排')}</button>
            {state?.id === current.id && <button className="button" type="button" onClick={() => setPhase('run')}>{t('编排结果')}</button>}
          </div>
          {remove && <div className="sequence-commands">
            <strong>{t('删除此编排？所引用的工作流和测试记录会保留。')}</strong>
            <button className="button" type="button" onClick={() => setRemove(false)}>{t('取消')}</button>
            <button className="button" type="button" onClick={() => {
              const rest = all.filter(entry => entry.id !== current.id);
              setAll(rest); switchTo(rest[0]?.id ?? '');
              if (!rest.length) setPhase(undefined);
            }}>{t('移除编排')}</button>
          </div>}
          <label>{t('编排名称')}<input maxLength={96} value={current.name} onChange={event => update({ name: event.target.value })} /></label>
          <p>{t('子流程引用已有工作流，修改原工作流会影响下次运行。编排自动保存到本机。')}</p>
          <p>{t('并行分支按各自的工作流运行。全部完成后进入下一阶段。')} {t('子流程失败或停止时，取消其他分支，等待收尾后停止编排。')}</p>
          <p>{t('同一仪器的分支按顺序运行。每个子流程独立收尾。')}</p>
          {current.stages.map((stage, i) => {
            const sources = earlier(i);
            return <section className="sequence-stage" key={stage[0].id}>
              <div className="sequence-commands">
                <strong>{t('阶段 {n}', { n: i + 1 })} {stage.length > 1 && ' · ' + t('并行后汇合')}</strong>
                <button className="button" type="button" disabled={stage.length >= 8} onClick={() => replaceStage(i, [...stage, freshCall()])}>
                  <Plus size={14}/>{t('添加并行分支')}
                </button>
                <button className="icon-button" type="button" aria-label={t('上移阶段')} disabled={!i} onClick={() => move(i, -1)}><ArrowUp size={14}/></button>
                <button className="icon-button" type="button" aria-label={t('下移阶段')} disabled={i === current.stages.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14}/></button>
                <button className="icon-button" type="button" aria-label={t('移除阶段')} disabled={current.stages.length === 1}
                  onClick={() => update({ stages: current.stages.filter((_, index) => i !== index) })}><Trash2 size={14}/></button>
              </div>
              <div className="sequence-branches">
                {stage.map((branch, j) => {
                  const flow = workflows.find(w => w.id === branch.workflow);
                  const change = (value: SequenceCall) => replaceStage(i, stage.map(item => item === branch ? value : item));
                  return <div key={branch.id} className="sequence-branch">
                    <div className="sequence-commands">
                      <strong className="mono">{i + 1}.{j + 1}</strong>
                      <select aria-label={t('子流程名称') + ' ' + (i + 1) + '.' + (j + 1)} value={branch.workflow}
                        onChange={e => change(newCall(e.target.value))}>
                        {!flow && <option disabled value={branch.workflow}>{t('缺少引用的工作流')}</option>}
                        {workflows.map(w => <option value={w.id} key={w.id}>{label(w)}</option>)}
                      </select>
                      {stage.length > 1 && <button className="icon-button" type="button" aria-label={t('删除分支')}
                        onClick={() => replaceStage(i, stage.filter(item => item !== branch))}><Trash2 size={14}/></button>}
                    </div>
                    {flow && <CallInputs flow={flow} branch={branch} sources={sources} devices={devices} change={change}/>}
                    {(Object.keys(branch.inputs).length > 0 || Object.keys(branch.devices).length > 0) &&
                      <button type="button" className="text-button" onClick={() => change({ ...branch, devices: {}, inputs: {} })}>{t('直接使用原工作流配置。')}</button>}
                  </div>;
                })}
              </div>
            </section>;
          })}
          <div className="sequence-commands">
            <button className="button" type="button" disabled={current.stages.length >= 32}
              onClick={() => update({ stages: [...current.stages, [freshCall()]] })}><Plus size={14}/>{t('添加下一阶段')}</button>
            <small>{t('每个阶段最多 8 个分支，最多 32 个阶段。')}</small>
          </div>
        </>}
        {mode === 'review' && plan && <PlanDetails plan={plan}/>}
        {mode === 'run' && state && result && <>
          <strong>{state.name} · {t(runStateLabels[result.status])}</strong>
          <p>{t('第 {n} 阶段 · {done}/{count} 个子流程已结束', { n: state.stage + 1,
            done: Object.values(state.branches).filter(b => b.run.status !== 'running').length, count: state.total })}</p>
          {Object.entries(state.branches).map(([id, branch]) => <BranchResult key={id} {...branch} />)}
          {!running && <WorkflowResults name={state.name} run={result} />}
        </>}
      </div>
      {!saved && <p className="form-error" role="alert">{t('未保存编排，请检查存储空间。')}</p>}
      {(error || mode !== 'edit' && session.error) && <p className="form-error" role="alert">{error || session.error}</p>}
      <div className="modal-actions">
        {mode !== 'edit' && !running && <button className="button" type="button" onClick={() => setPhase('edit')}>{t('返回编排')}</button>}
        {mode === 'edit' && <button className="button primary" type="button" disabled={active} onClick={check}>{t('预检编排')}</button>}
        {mode === 'review' && plan && <button className="button primary" type="button" disabled={active} onClick={() => {
          if (session.startSequence(current, workflows, plan.ticket)) setPhase('run');
        }}><Play size={14}/>{t('运行编排')} · {t(plan.physical ? '实机运行' : '模拟环境')}</button>}
        {running && <button className="button" type="button" disabled={session.stopping} onClick={() => void session.stop()}>
          <CircleStop size={14}/>{t(session.stopping ? '正在停止并核对输出' : '停止编排')}
        </button>}
      </div>
    </Dialog>}
  </>;
}
