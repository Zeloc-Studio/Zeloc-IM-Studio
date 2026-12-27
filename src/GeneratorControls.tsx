import { useLayoutEffect, useState } from 'react';
import { Cable, Power, Waves } from 'lucide-react';
import { commitOnBlur, generatorKey, generatorCommit } from './generatorEdit';
import { Dialog } from './Dialog';
import { GeneratorWaveEditor } from './GeneratorWaveEditor';
import { editableWave, generatorLimits, generatorPatch, validateGenerator, type GeneratorAction, type GeneratorPatch } from './generatorControl';
import type { GeneratorState, GeneratorChannel } from './generatorPanel';
import type { InstrumentConnectionView } from './useInstrumentSessions';
import { useLanguage, type MessageKey } from './i18n';
import { numericLabel } from './physicalSignals';
import './generatorEditor.css';

const waves = { SINE: '正弦波', SQUARE: '方波', TRIANGLE: '三角波', RAMP: '斜坡波', PULSE: '脉冲波', NOISE: '噪声', DC: '直流电压', ARB: '任意波形' } as const;
const problems: Record<string, MessageKey> = {
  GENERATOR_DUTY: '占空比范围为 0.001% 至 99.999%。',
  GENERATOR_SYMMETRY: '对称度范围为 0% 至 100%。',
  GENERATOR_WIDTH: '脉宽超出当前周期允许的范围。',
  GENERATOR_EDGE: '请检查边沿时间，不能超过脉宽或低电平持续时间。',
  GENERATOR_STDEV: '标准差超出当前负载的范围。',
  GENERATOR_BANDWIDTH: '请检查噪声带宽。',
  GENERATOR_LOAD: '负载阻值无效。',
  GENERATOR_OUTPUT_ACTIVE: '请先关闭当前通道输出。',
  GENERATOR_UNSUPPORTED: '当前波形或负载未适配，无法应用设置或开启输出。',
  GENERATOR_FREQUENCY: '请检查频率，输入值应在当前波形的范围内。',
  GENERATOR_AMPLITUDE: '请检查幅值，输入值应在当前频率和负载的范围内。',
  GENERATOR_PHASE: '相位范围为 0 至 360°。',
  GENERATOR_OFFSET: '偏置绝对值与半幅之和超过限值，请降低偏置或幅值。',
  GENERATOR_STALE: '仪器参数已变化，本次未写入。已更新为最新回读值，请重新确认。',
  GENERATOR_VERIFY: '回读与目标不一致，部分设置可能已经生效。请核对当前参数和输出状态。',
  INSTRUMENT_BUSY: '仪器正在处理另一条指令，请稍后重试。',
  SESSION_LOST: '连接已变化，请重新读取仪器参数。',
};

export function generatorProblem(code: string) {
  return Object.hasOwn(problems, code) ? problems[code] : undefined;
}

const text = (value?: number, scale = 1) => value == null ? '' : String(Number((value * scale).toPrecision(15)));
const number = (value: string, scale = 1) => value.trim() ? Number((Number(value) * scale).toPrecision(15)) : NaN;
function initial(state: GeneratorState) {
  return { wave: state.wave, frequency: text(state.frequency, .001), amplitude: text(state.amplitude),
    offset: text(state.offset), phase: text(generatorPatch(state)?.phase), duty: text(state.duty),
    symmetry: text(state.symmetry), width: text(state.width, 1e6), rise: text(state.rise, 1e9),
    fall: text(state.fall, 1e9), stdev: text(state.stdev), bandwidth: text(state.bandwidth, 1e-6),
    bandEnabled: state.bandEnabled, load: String(state.load ?? ''), polarity: state.polarity };
}

type Draft = ReturnType<typeof initial>;
function patch(d: Draft): GeneratorPatch | undefined {
  const wave = d.wave;
  if (!editableWave(wave)) return;
  const offset = number(d.offset);
  if (wave === 'DC') return { wave, offset };
  if (wave === 'NOISE') return { wave, offset, stdev: number(d.stdev),
    bandEnabled: d.bandEnabled, bandwidth: d.bandEnabled ? number(d.bandwidth, 1e6) : undefined };
  const base = { wave, offset, frequency: number(d.frequency, 1000), amplitude: number(d.amplitude) };
  if (wave === 'PULSE') return { ...base, width: number(d.width, 1e-6),
    rise: d.rise ? number(d.rise, 1e-9) : undefined, fall: d.fall ? number(d.fall, 1e-9) : undefined };
  return { ...base, phase: wave === 'ARB' && !d.phase ? undefined : number(d.phase),
    ...(wave === 'SQUARE' && { duty: number(d.duty) }), ...(wave === 'RAMP' && { symmetry: number(d.symmetry) }) };
}

export function GeneratorControls({ model, channel, state, busy, execute, message, error, connection, onRefresh, onArbBusy, onDirtyChange }: {
  model: string; channel: GeneratorChannel; state: GeneratorState; busy: boolean;
  execute: (action: GeneratorAction) => void; message: string; error: string;
  connection: InstrumentConnectionView; onRefresh: (local?: import('./generatorPanel').LocalWave) => void;
  onArbBusy: (busy: boolean) => void; onDirtyChange: (dirty: boolean) => void;
}) {
  const { t } = useLanguage();
  const [draft, change] = useState(() => initial(state));
  const [triangle, setTriangle] = useState(state.wave === 'RAMP' && state.symmetry === 50);
  // 手动输入 500 Ω 时，中途经过 50 不能把输入框切回预设选项。
  const [customLoad, setCustomLoad] = useState(state.load !== 'HZ' && state.load !== 50);
  const [editor, setEditor] = useState(false);
  const [confirm, setConfirm] = useState<true | GeneratorPatch>();
  const current = generatorPatch(state);
  const { wave } = draft;
  const dc = wave === 'DC', noise = wave === 'NOISE', pulse = wave === 'PULSE';
  const target = patch(draft);
  const limits = generatorLimits(model, state, target?.frequency);
  const supported = limits && current;
  const original = initial(state);
  const outputDirty = draft.load !== original.load || draft.polarity !== original.polarity;
  const paramsDirty = JSON.stringify(target) !== JSON.stringify(patch(original));
  const dirty = outputDirty || paramsDirty;
  useLayoutEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  const issue = target ? validateGenerator(model, state, target) : undefined;
  const onIssue = current && validateGenerator(model, state, current);
  const missingArb = state.wave === 'ARB' && (!state.arb?.name || /^EMPTY$/i.test(state.arb.name));
  const action = confirm === true ? current : confirm;
  const load = state.load === 'HZ' ? t('高阻') : numericLabel(state.load, 'Ω');
  const outputText = state.output ? t('关闭输出') : t('开启输出');
  const maxHz = limits && target && target.wave !== 'DC' && target.wave !== 'NOISE' ? limits.maxFrequency[target.wave] : undefined;
  const field = (key: Exclude<keyof Draft, 'wave' | 'polarity' | 'bandEnabled'>, label: MessageKey, unit: string) =>
    <label>{t(label)} ({unit})<input name={key} className="mono" type="number" step="any" required value={draft[key]}
      disabled={busy || outputDirty} onChange={event => change({ ...draft, [key]: event.target.value })}
      onBlur={e => { if (commitOnBlur(e.relatedTarget)) commit(draft); }}
      onKeyDown={e => generatorKey(e, resetDraft)} /></label>;
  const loadChoice = customLoad ? 'custom' : draft.load;
  const validLoad = (load: string) => load === 'HZ' || load === '50' ||
    (limits?.customLoad && Number.isInteger(number(load)) && +load >= 50 && +load <= 100000);
  function resetDraft() {
    change(original);
    setCustomLoad(state.load !== 'HZ' && state.load !== 50);
    setTriangle(state.wave === 'RAMP' && state.symmetry === 50);
  }
  const reset = <button type="button" className="button" disabled={busy} onClick={resetDraft}>{t('撤销编辑')}</button>;
  function cancelConfirm() {
    setConfirm(undefined);
    resetDraft();
  }

  // 显式编辑事件是唯一的提交入口。仪器回读、初始化、切换通道都不能触发写入。
  function commit(next: Draft) {
    if (busy || confirm || outputDirty) return;
    change(next);
    const action = generatorCommit(model, state, patch(original), patch(next));
    if (!action) return;
    if (action.confirm && !connection.simulation) setConfirm(action.value);
    else execute(action.value);
  }

  function commitOutput(next: Draft) {
    if (busy || confirm || paramsDirty || state.output) return;
    change(next);
    if (!validLoad(next.load) || (next.load === original.load && next.polarity === original.polarity)) return;
    execute({ kind: 'output',
      ...(next.load !== original.load && { load: next.load === 'HZ' ? 'HZ' : Number(next.load) }),
      ...(next.polarity !== original.polarity && { polarity: next.polarity }) });
  }

  // 换波形时清除已隐藏的参数，避免将另一个波形的专用设置送到当前通道。
  function switchWave(next: string) {
    if (next === 'ARB' && state.wave !== 'ARB') {
      setEditor(true);
      return;
    }
    setTriangle(next === 'TRIANGLE');
    if (next === 'TRIANGLE' && state.wave === 'RAMP') return commit({ ...original, symmetry: '50' });
    const base = { ...original, wave: next === 'TRIANGLE' ? 'RAMP' : next };
    if (next === state.wave) return change(original);
    const frequency = original.frequency || '1';
    commit({ ...base, frequency, amplitude: original.amplitude || '1', phase: original.phase || '0',
      duty: '50', symmetry: '50', stdev: '0.1', bandEnabled: undefined,
      width: text(500 / Number(frequency)), rise: text(limits?.minEdge, 1e9), fall: text(limits?.minEdge, 1e9) });
  }
  return <div className="generator-config real-generator">
    <div className="generator-action-row">
      <h2>{t('输出设置')} <span className="mono">CH{channel}</span></h2>
      <span className="generator-output-state" data-enabled={state.output}>{t(state.output ? '输出开启' : '输出关闭')}</span>
      <button type="button" className="button generator-toggle" data-on={state.output} aria-label={outputText + ' CH' + channel}
        disabled={busy || !state.output && (!supported || !!onIssue || dirty || missingArb)}
        onClick={() => state.output || connection.simulation ? execute(!state.output) : setConfirm(true)}><Power size={14} aria-hidden />{outputText}</button>
    </div>
    <div className="generator-groups">
      <section className="generator-group generator-signal">
        {supported ? <>
          <div className="generator-group-title"><h3><Waves size={15} aria-hidden />{t('信号参数')}</h3>
            <p className="muted">{t(state.output && !connection.simulation ? '输出开启时，修改参数需要确认。' : '参数编辑完成后自动应用。')}</p>
          </div>
          <div className="tool-fields">
            <label>{t('波形')}<select name="wave" disabled={busy || outputDirty} value={triangle ? 'TRIANGLE' : wave}
              onChange={event => switchWave(event.target.value)}>
              {Object.entries(waves).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
            </select></label>
            {!dc && !noise && field('frequency', '设定频率', 'kHz')}
            {!dc && !noise && field('amplitude', '设定幅值', 'Vpp')}
            {noise && field('stdev', '标准差', 'Vrms')}
            {field('offset', dc ? '直流电压' : noise ? '平均值' : '直流偏置', 'V')}
            {!dc && !noise && !pulse && (wave !== 'ARB' || draft.phase !== '' || state.phase != null) && field('phase', '相位', '°')}
            {wave === 'SQUARE' && field('duty', '占空比', '%')}
            {/* 仪器将对称度为 50% 的斜坡波回读为三角波，仍应允许直接修改对称度。 */}
            {wave === 'RAMP' && field('symmetry', '对称度', '%')}
            {pulse && <>{field('width', '脉宽', 'µs')}
              <label>{t('占空比')} (%)<input name="pulseDuty" className="mono" type="number" min="0" max="100" step="any"
                disabled={busy || outputDirty || !(Number(draft.frequency) > 0)}
                value={draft.width && draft.frequency ? text(Number(draft.width) * Number(draft.frequency) / 10) : ''}
                onBlur={e => { if (commitOnBlur(e.relatedTarget)) commit(draft); }}
                onKeyDown={e => generatorKey(e, resetDraft)}
                onChange={e => change({ ...draft, width: e.target.value ? text(Number(e.target.value) * 10 / Number(draft.frequency)) : '' })} /></label>{field('rise', '上升时间', 'ns')}{field('fall', '下降时间', 'ns')}</>}
            {noise && draft.bandEnabled != null && <><label>{t('限带')}<select name="band" disabled={busy || outputDirty}
              value={String(draft.bandEnabled)} onChange={e => commit({ ...draft, bandEnabled: e.target.value === 'true' })}>
              <option value="false">{t('关闭')}</option><option value="true">{t('开启')}</option>
            </select></label>{draft.bandEnabled && field('bandwidth', '带宽', 'MHz')}</>}
            {paramsDirty && reset}
          </div>
          <p className="generator-limits"><strong>{t('参数限制')}</strong>{' '}
            {maxHz && <>{t('频率')} ≤ {numericLabel(maxHz, 'Hz')} · {limits.minAmplitude} – {Number(limits.maxAmplitude.toPrecision(5))} Vpp · </>}
            {noise && <>{t('标准差')} {limits.minStdev} – {limits.maxStdev} Vrms · {draft.bandEnabled && <>{t('带宽')} {limits.minBandwidth/1e6} – {limits.maxBandwidth/1e6} MHz · </>}</>}
            {pulse && <>{t('脉宽')} ≥ {numericLabel(limits.minWidth,'s')} · {t('上升时间')} ≥ {numericLabel(limits.minEdge,'s')} · </>}
            {wave === 'RAMP' && <>{t('三角波')} = {t('对称度')} 50% · </>}
            {dc ? t('直流电压') : noise ? '|μ| + σ' : '|Voffset| + Vpp / 2'} ≤ {Number(limits.maxOffset.toPrecision(5))} V
          </p>
          {wave === 'ARB' && <p>{state.arb?.name ? t('当前波形') + ' · ' + state.arb.name : t('请先选择仪器波形或上传点列，再调整任意波参数。')}</p>}
          {issue && <p className="form-error" role="alert">{t(problems[issue])}</p>}
        </> : <p>{t(problems.GENERATOR_UNSUPPORTED)}</p>}
      </section>
      {limits && <section className="generator-group generator-terminal">
        <h3><Cable size={15} aria-hidden />{t('输出端设置')}</h3>
        <div className="tool-fields">
          <label>{t('输出负载（阻抗）')}<select name="loadMode" disabled={busy || paramsDirty || state.output} value={loadChoice}
            onChange={e => {
              const custom = e.target.value === 'custom';
              setCustomLoad(custom);
              commitOutput({ ...draft, load: custom ? '' : e.target.value });
            }}>
            <option value="HZ">{t('高阻')}</option><option value="50">50 Ω</option>
            {(limits.customLoad || customLoad) && <option value="custom" disabled={!limits.customLoad}>{t('自定义')}</option>}
          </select></label>
          {customLoad && <label>50 – 100000 Ω<input type="number" min="50" max="100000" step="1" required name="load" value={draft.load}
            onBlur={e => { if (commitOnBlur(e.relatedTarget)) commitOutput(draft); }}
            onKeyDown={e => generatorKey(e, resetDraft)}
            disabled={busy || paramsDirty || state.output || !limits.customLoad} onChange={e => change({ ...draft, load: e.target.value })} /></label>}
          {state.polarity && <label>{t('极性')}<select name="polarity" disabled={busy || paramsDirty || state.output} value={draft.polarity}
            onChange={e => commitOutput({ ...draft, polarity: e.target.value as Draft['polarity'] })}>
            <option value="NOR">{t('正相')}</option><option value="INVT">{t('反相')}</option>
          </select></label>}
          {(outputDirty || (customLoad && draft.load === '50')) && reset}
        </div>
        {outputDirty && !validLoad(draft.load) && <p className="form-error" role="alert">{t(problems.GENERATOR_LOAD)}</p>}
        <p>{t(state.output ? '修改负载或极性前，请先关闭该通道输出。' : paramsDirty ? '请先完成信号参数的编辑。' : '选取接收端的输入阻抗，仪器据此换算标称电压。修改后请重新核对幅值与偏置。')}</p>
      </section>}
    </div>
    {busy && <p role="status">{t('正在与仪器核对参数…')}</p>}
    {!busy && !dirty && message && <p className="generator-success" role="status">{message}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {connection.generatorLibrary && <GeneratorWaveEditor open={editor} onOpen={setEditor} channel={channel} state={state} library={connection.generatorLibrary}
      busy={busy} dirty={dirty} onRefresh={onRefresh} onArbBusy={onArbBusy} />}
    {action && <Dialog title={t(confirm === true ? '确认开启输出' : '确认修改正在输出的信号')} close={cancelConfirm}>
      <strong className="mono">{model} · CH{channel} · {load}</strong>
      <p>{t(waves[action.wave === 'RAMP' && action.symmetry === 50 ? 'TRIANGLE' : action.wave])}{action.wave === 'ARB' && ' · ' + (state.arb?.name ?? '')}
        {action.frequency != null && ' · ' + numericLabel(action.frequency, 'Hz')}
        {action.amplitude != null && ' · ' + action.amplitude + ' Vpp'}
        {action.phase != null && ' · ' + action.phase + '°'}
        {action.stdev != null && ' · ' + action.stdev + ' Vrms'}
        {action.width != null && ' · ' + t('脉宽') + ' ' + numericLabel(action.width, 's')}
        {action.duty != null && ' · ' + t('占空比') + ' ' + action.duty + '%'}
        {action.symmetry != null && ' · ' + t('对称度') + ' ' + action.symmetry + '%'}
        {' · '}{t(action.wave === 'NOISE' ? '平均值' : '直流偏置')} {action.offset} V{state.polarity === 'INVT' && ' · ' + t('波形反相')}</p>
      <p>{t('请核对接线和负载。操作会立即影响实机输出，切换波形或调整参数时可能出现过渡信号。')}</p>
      <div className="modal-actions">
        <button type="button" className="button" onClick={cancelConfirm}>{t('取消')}</button>
        <button className="button primary" type="button" disabled={busy} onClick={() => {
          if (confirm) execute(confirm);
          setConfirm(undefined);
        }}>{t(confirm === true ? '开启输出' : '确认修改')}</button>
      </div>
    </Dialog>}
  </div>;
}
