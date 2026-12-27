import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { SampleTable } from './analysis';
import { deviceChannels } from './deviceChannels';
import { useLanguage } from './i18n';
import type { Device } from './model';
import { advanceCapture, meterCheck, startCapture, supplyStatistics, type Capture, type Edge, type Threshold } from './panel508';
import { PanelFlowContext } from './panelFlowContext';
import { panelSequence, sequenceValues, type SequencePlan } from './panelSequence';
import type { RecordTable } from './records';
import './panel508.css';

function numeric(text: string) { return text.trim() ? Number(text) : NaN; }
function fmt(n: number | null | undefined) { return n != null && Number.isFinite(n) ? String(Number(n.toPrecision(7))) : '—'; }

function NumberField({ title, value, change }: { title: string; value: string; change: (value: string) => void }) {
  return <label>{title}<input type="number" step="any" value={value} onChange={e => change(e.target.value)} /></label>;
}

const edges = { immediate: '下一点', rise: '上穿电平', fall: '下穿电平', outside: '超出上下限' } as const;
type Save = (table: RecordTable) => void;
export function MeterTools({ live, save, connected }: { live: SampleTable; save: Save; connected: boolean }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [edge, setEdge] = useState<Edge>('immediate');
  const [low, setLow] = useState('-1');
  const [high, setHigh] = useState('1');
  const [level, setLevel] = useState('0');
  const [before, setBefore] = useState('10');
  const [after, setAfter] = useState('50');
  const [formula, setFormula] = useState('x');
  const [unit, setUnit] = useState('');
  const [armed, setArmed] = useState<Threshold>();
  const [frozen, setFrozen] = useState<Capture>();
  const capture = useRef<Capture>(startCapture());
  useEffect(() => {
    if (!armed) return;
    const next = advanceCapture(capture.current, live, armed);
    if (next.done) { setFrozen(next); setArmed(undefined); }
  }, [live, armed]);

  const rawUnit = live.units?.[0] ?? '';
  const lower = numeric(low), upper = numeric(high);
  const currentRows = frozen ? undefined : live.rows;
  const check = useMemo(() => {
    if (!open || !Number.isFinite(lower) || !Number.isFinite(upper) || lower > upper) return;
    try { return meterCheck(frozen?.values ?? currentRows!.map(row => row[0]), lower, upper, formula); }
    catch { return; }
  }, [open, armed, frozen, currentRows, lower, upper, formula]);
  const pre = edge === 'immediate' ? 0 : numeric(before), post = numeric(after);
  const valid = check && (edge === 'immediate' || edge === 'outside' || Number.isFinite(numeric(level)))
    && Number.isInteger(pre) && pre >= 0 && pre <= 1000 && Number.isInteger(post) && post >= 0 && post <= 5000;
  const last = check?.rows.at(-1);
  const saveCheck = () => {
    if (!check?.count) return;
    const stamps = frozen?.times ?? live.timestamps;
    save({ ...live, name: live.name + ' · ' + t('限值与触发') + ' [' + low + ', ' + high + ']',
      columns: [live.columns[0], 'f(x) = ' + formula, t('合格为 1'), t('触发点')],
      units: [rawUnit, unit || (formula === 'x' ? rawUnit : ''), '', ''],
      timestamps: stamps, rows: check.rows.map((row, index) => [...row, Number(frozen?.trigger === index)]) });
  };
  return <details className="analysis-options panel508" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{t('限值与触发')} · {armed ? t('触发采集中') : frozen ? t('缓冲区已冻结') : t('本机分析')}</summary>
    <fieldset disabled={!!armed} className="panel508-fields">
      <NumberField title={t('下限') + ' ' + rawUnit} value={low} change={setLow}/>
      <NumberField title={t('上限') + ' ' + rawUnit} value={high} change={setHigh}/>
      {rawUnit === '°C' && <label>{t('温度换算')}<select value={formula === 'x+273.15' ? 'K' : formula === 'x*1.8+32' ? '°F' : formula === 'x' ? '°C' : ''}
        onChange={e => { const v = e.target.value; setFormula(v === 'K' ? 'x+273.15' : v === '°F' ? 'x*1.8+32' : 'x'); setUnit(v); }}>
        <option value="" disabled>{t('自定义公式')}</option><option>°C</option><option>°F</option><option>K</option>
      </select></label>}
      <label>{t('读数公式')}<input value={formula} maxLength={256} onChange={e => setFormula(e.target.value)} /></label>
      <label>{t('结果单位')}<input value={unit} placeholder={formula === 'x' ? rawUnit : ''} maxLength={16} onChange={e => setUnit(e.target.value)} /></label>
      <label>{t('触发条件')}<select value={edge} onChange={e => setEdge(e.target.value as Edge)}>
        {Object.entries(edges).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
      </select></label>
      {(edge === 'rise' || edge === 'fall') && <NumberField title={t('触发电平') + ' ' + rawUnit} value={level} change={setLevel}/>}
      {edge !== 'immediate' && <NumberField title={t('触发前点数')} value={before} change={setBefore}/>}
      <NumberField title={t('触发后点数')} value={after} change={setAfter}/>
    </fieldset>
    <p className="muted">{t('x 为曲线原值，限值按 x 判断。仅缓存启动后到达的样本，空值不参与判定。')}</p>
    {!valid && <p role="alert">{t('请检查限值、公式和点数。触发前最多 1000 点，触发后最多 5000 点。')}</p>}
    <div className="panel508-row">
      {check && <><strong>{last?.[2] == null ? '—' : last[2] ? 'PASS' : 'FAIL'}</strong>
        <span>{t('超限点数')} {check.failed} / {check.count}</span><span>f(x) = {fmt(last?.[1])} {unit}</span></>}
      {frozen && <span>{t('触发点')} #{frozen.trigger! + 1}</span>}
      {armed ? <button type="button" className="button" onClick={() => setArmed(undefined)}>{t('取消触发')}</button>
        : <button type="button" className="button" disabled={!valid || !connected} onClick={() => {
          capture.current = startCapture(live.timestamps?.at(-1));
          setFrozen(undefined);
          setArmed({ edge, low: lower, high: upper, level: numeric(level), before: pre, after: post });
        }}>{t('启动触发')}</button>}
      {frozen && <button type="button" className="button" onClick={() => setFrozen(undefined)}>{t('返回实时')}</button>}
      <button type="button" className="button" disabled={!check?.count || !!armed} onClick={saveCheck}>{t('保存到记录')}</button>
    </div>
  </details>;
}

type PlanProps = { device: Device; channel: string };
export function SequenceTools({ device, channel }: PlanProps) {
  const { t } = useLanguage();
  const insert = useContext(PanelFlowContext);
  const generator = device.kind === 'generator';
  const [target, setTarget] = useState<SequencePlan['target']>(generator ? 'Hz' : 'V');
  const [fixed, setFixed] = useState(generator ? '1' : '0.1');
  const [list, setList] = useState(generator ? '100, 200, 500, 1000' : '0, 1, 2, 1, 0');
  const [delay, setDelay] = useState('500');
  const [channels, setChannels] = useState([channel]);
  const [error, setError] = useState(false);
  const title = t(generator ? '扫频与多通道联动' : '定时与多通道序列');
  const values = sequenceValues(list);
  function create() {
    try {
      const flow = panelSequence(device, { channels, target, values, fixed: numeric(fixed), delay: numeric(delay) },
        device.model + ' · ' + title + ' · ' + channels.join('+'));
      insert?.(flow);
      setError(false);
    } catch { setError(true); }
  }
  return <details className="analysis-options panel508" onChange={() => setError(false)}>
    <summary>{title} · {t('生成工作流草稿')}</summary>
    <div className="panel508-row">
      {deviceChannels(device).map(c => <label key={c}><input type="checkbox" checked={channels.includes(c)}
        onChange={e => setChannels(e.target.checked ? [...channels, c] : channels.filter(k => k !== c))} /> {c}</label>)}
      <span className="muted">{t('所选通道按顺序设置和开关，非硬件同步。')}</span>
    </div>
    <div className="panel508-fields">
      {!generator && <label>{t('变化参数')}<select value={target} onChange={e => {
        setTarget(e.target.value as 'V' | 'A');
        setFixed(e.target.value === 'V' ? '0.1' : '1');
        setList(e.target.value === 'V' ? '0, 1, 2, 1, 0' : '0.05, 0.1, 0.05');
      }}><option value="V">{t('设定电压')}</option><option value="A">{t('电流限制')}</option></select></label>}
      <label>{t('逐步设定值')} ({target})<input value={list} maxLength={1600} onChange={e => setList(e.target.value)} /></label>
      <NumberField title={generator ? t('正弦波') + ' (Vpp)' : target === 'V' ? t('电流限制') + ' (A)' : t('设定电压') + ' (V)'} value={fixed} change={setFixed}/>
      <NumberField title={t('每步等待') + ' (ms)'} value={delay} change={setDelay}/>
    </div>
    <p className="muted">{t('填一个数可定时输出，多个数用逗号分隔。运行时开启输出，结束时关闭。等待时间不包含仪器通讯。')}</p>
    <div className="panel508-row">
      <button className="button" type="button" disabled={!insert || !channels.length} onClick={create}>{t('生成工作流草稿')}</button>
      <span>{values.length} × {fmt(numeric(delay))} ms</span>
      {error && <span role="alert">{t('请检查通道与参数范围。等待时间 1 至 60000 ms，限流序列最多 24 步，其他最多 100 步。')}</span>}
    </div>
  </details>;
}

export function SupplyTools({ live, device, channel }: PlanProps & { live: SampleTable }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [voltage, setVoltage] = useState('');
  const [current, setCurrent] = useState('');
  const s = useMemo(() => open ? supplyStatistics(live) : undefined, [live, open]);
  return <>
    <details className="analysis-options panel508" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>{t('能量与负载响应')} · {channel}</summary>
      {s && <>
        <div className="panel508-row">
          <strong>{fmt(s.duration ? s.wh : null)} Wh</strong><strong>{fmt(s.duration ? s.ah : null)} Ah</strong>
          <span>{t('有效时长')} {fmt(s.duration / 1000)} s</span><span>{t('跳过区间')} {s.gaps}</span>
          <span>Pmax {fmt(s.peak)} W</span><span>Vmin {fmt(s.low)} V</span><span>Vmax {fmt(s.high)} V</span>
          <span>Imax {fmt(s.peakCurrent)} A</span><span>{t('最大相邻压差')} {fmt(s.duration ? s.peakStep : null)} V</span>
        </div>
        {s.currentDelta !== 0 && <p>{t('最大电流变化')} {fmt(s.currentDelta)} A · {t('随后 1 秒内相对变化前的最大电压偏移')} {fmt(s.excursion)} V</p>}
        <p className="muted">{t('仅对当前曲线缓冲区积分。跳过无效点及超过 5 秒的间隙，读数间隔以内的瞬态无法捕获。')}</p>
        <div className="panel508-fields">
          <NumberField title={t('电压提示阈值') + ' (V)'} value={voltage} change={setVoltage}/>
          <NumberField title={t('电流提示阈值') + ' (A)'} value={current} change={setCurrent}/>
        </div>
        <p className="muted">{t('仅提示缓冲区内的超限，不会自动关断。请在仪器上设置硬件保护。')}</p>
        {(s.high > numeric(voltage) || s.peakCurrent > numeric(current)) && <strong role="alert">{t('检测到读数超限')}</strong>}
      </>}
    </details>
    <SequenceTools device={device} channel={channel}/>
  </>;
}
