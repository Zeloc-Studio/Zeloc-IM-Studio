import { useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Upload } from 'lucide-react';
import { Dialog } from './Dialog';
import { useLanguage, type MessageKey } from './i18n';
import { downloadFile } from './model';
import { finishBeforeExit } from './DesktopLifecycle';
import { parseArbSamples, validArbName, type ArbSource, type ArbWave } from './generatorArb';
import { synthesizeWave } from './panel508';
import { designWave, type GeneratorLibrary } from './generatorLibrary';
import type { GeneratorChannel, GeneratorState } from './generatorPanel';

const shapes = { harmonics: '谐波叠加', chirp: '线性扫频', burst: '加窗脉冲串', stairs: '阶梯波', am: '调幅点列', fm: '调频点列', gate: '门控脉冲串', formula: '自定义公式' } as const;
const sources = { builtin: '仪器内置', user: '仪器已存', custom: '自定义点列' } as const;
const invalid = '输入 24 至 16384 个数值，范围 −1 至 1，以逗号、空格或换行分隔，不含表头或时间列。';
const errors: Record<string, MessageKey> = {
  GENERATOR_ARB_NAME: '请用英文字母开头，仅限字母、数字和下划线，最多 16 位。',
  GENERATOR_ARB_SAMPLES: invalid,
  GENERATOR_ARB_EXISTS: '此名称已存在，请换一个名称。',
  GENERATOR_ARB_LIST: '未能确认波形列表，请重新读取。',
  GENERATOR_OUTPUT_ACTIVE: '请先关闭当前通道输出。',
  GENERATOR_STALE: '仪器参数已变化，请重新读取后再试。',
  GENERATOR_VERIFY: '回读与目标不一致，部分设置可能已经生效。请核对当前参数和输出状态。',
  GENERATOR_UNSUPPORTED: '当前连接仅支持本地编辑和导出。上传需使用已适配的 USBTMC 设备。',
};
// 两路共用本地编辑草稿。切换仪器、刷新回读或收起面板时保留，不把点列放入通信日志。
let localDraft = { name: 'Wave01', text: designWave('harmonics', 512, 3, .25).join(', ') };

export function GeneratorWaveEditor({ library, state, channel, open, onOpen, busy, dirty, onRefresh, onArbBusy }: {
  library: GeneratorLibrary; state: GeneratorState; channel: GeneratorChannel; open: boolean;
  onOpen: (value: boolean) => void; busy: boolean; dirty: boolean;
  onRefresh: (local?: import('./generatorPanel').LocalWave) => void; onArbBusy: (value: boolean) => void;
}) {
  const { t } = useLanguage();
  const [source, setSource] = useState<keyof typeof sources>('builtin');
  const [list, setList] = useState<ArbWave[]>();
  const [chosen, select] = useState(0);
  const [draft, set] = useState(localDraft);
  const [shape, setShape] = useState<keyof typeof shapes>('harmonics');
  const [invalidTemplate, setInvalidTemplate] = useState(false);
  const [expression, setExpression] = useState('sin(2*pi*x)');
  const modulated = shape === 'am' || shape === 'fm' || shape === 'gate';
  const [count, setCount] = useState('512');
  const [cycles, setCycles] = useState('3');
  const [ratio, setRatio] = useState('0.25');
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const samples = useMemo(() => {
    try { return parseArbSamples(draft.text); } catch { return undefined; }
  }, [draft.text]);
  const line = useMemo(() => samples?.map((v,i) => (i * 800 / (samples.length - 1)).toFixed(2) + ',' + (60 - v * 55).toFixed(2)).join(' '), [samples]);
  const update = (value: Partial<typeof localDraft>) => {
    setError('');
    if (value.text !== undefined) setInvalidTemplate(false);
    localDraft = { ...draft, ...value };
    set(localDraft);
  };
  const custom = source === 'custom';
  const wave = list?.[chosen];
  const name = custom ? draft.name : wave?.name;
  const blocked = busy || state.output || dirty || (custom ? invalidTemplate || !samples || !library.canUpload || !validArbName(draft.name) : !wave);

  async function run(task: () => Promise<void>) {
    setError('');
    onArbBusy(true);
    try { await task(); }
    catch (e) {
      const code = e instanceof Error ? e.message : String(e);
      setError(Object.hasOwn(errors, code) ? t(errors[code]) : t('操作未能确认，请检查实机输出状态并重新读取参数。') + ' · ' + code);
    } finally { onArbBusy(false); }
  }

  function load(tab: ArbSource) {
    select(0);
    setList(undefined);
    void finishBeforeExit(run(async () => setList(await library.list(tab))));
  }

  function generate() {
    try {
      const points = shape === 'formula' || shape === 'am' || shape === 'fm' || shape === 'gate'
        ? synthesizeWave(shape, Number(count), Number(cycles), ratio ? Number(ratio) : NaN, expression)
        : designWave(shape, Number(count), Number(cycles), shape === 'harmonics' ? Number(ratio) : 0);
      update({ text: points.join(', ') });
    } catch { setInvalidTemplate(true); setError(t(shape === 'formula' ? '请检查点数和公式。x 从 0 到 1（不含 1），结果需在 −1 到 1 之间。'
      : modulated ? '请检查点数、周期数和比例。载波周期加一需小于点数的一半，门控至少通过一个整周期。'
      : '点数需为 24 至 16384，倍数或级数为 2 至 64 且小于点数的一半，比例为 0 至 1。')); }
  }
  async function importPoints(input: File) {
    try {
      if (input.size > 1024 * 1024) throw Error();
      const content = await input.text();
      parseArbSamples(content);
      const stem = input.name.replace(/\.[^.]+$/, '');
      update({ text: content, name: validArbName(stem) ? stem : draft.name });
    } catch (e) { setError(t(e instanceof Error && e.message === 'GENERATOR_ARB_SAMPLES' ? invalid : '读取文件失败，请使用不超过 1 MB 的纯文本点列。')); }
  }
  function apply() {
    setConfirm(false);
    if (blocked) return;
    void finishBeforeExit(run(async () => {
      await library.apply(channel, state, custom ? { name: draft.name, samples: samples! } : { wave: wave! });
      onRefresh(custom ? { name: draft.name, samples: samples! } : undefined);
    }));
  }

  return <section className="generator-advanced arb-editor">
    <button className="arb-heading" type="button" aria-expanded={open} onClick={() => onOpen(!open)}>
      {open ? <ChevronDown size={14}/> : <ChevronRight size={14}/>} {t('波形库与自定义波形')}
      {state.arb && <span className="mono"> · {state.arb.name}</span>}
    </button>
    {open && <>
      <div className="arb-tabs">
        {(Object.keys(sources) as (keyof typeof sources)[]).map(tab =>
          <button key={tab} type="button" className="button" disabled={busy} aria-pressed={tab === source} data-source={tab}
            onClick={() => { setError(''); setSource(tab); if (tab !== 'custom') load(tab); }}>{t(sources[tab])}</button>)}
      </div>
      {custom ? <>
        <div className="tool-fields">
          <label>{t('模板')}<select name="template" value={shape} onChange={e => {
              setShape(e.target.value as keyof typeof shapes);
              if (e.target.value === 'gate') { setCycles('8'); setRatio('0.5'); }
            }}>
            {Object.entries(shapes).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
          </select></label>
          <label>{t('采样点数')}<input type="number" min="24" max="16384" value={count} onChange={e => setCount(e.target.value)} /></label>
          {shape === 'formula' ? <label>f(x)<input value={expression} maxLength={256} onChange={e => setExpression(e.target.value)} /></label>
            : <label>{t(modulated ? '载波周期数' : shape === 'stairs' ? '阶梯数' : shape === 'chirp' ? '终止频率倍数' : shape === 'burst' ? '周期数' : '谐波次数')}
            <input type="number" min="2" max="64" value={cycles} onChange={e => setCycles(e.target.value)} /></label>}
          {modulated && <label>{t(shape === 'am' ? '调幅深度' : shape === 'fm' ? '调频指数' : '通过比例')} (0–1)
            <input type="number" min="0" max="1" step="0.05" value={ratio} onChange={e => setRatio(e.target.value)} /></label>}
          {shape === 'harmonics' && <label>{t('谐波比例')}<input type="number" min="0" max="1" step="0.05" value={ratio} onChange={e => setRatio(e.target.value)} /></label>}
          <button type="button" className="button arb-design" onClick={generate}>{t('生成点列')}</button>
        </div>
        {modulated && <p className="muted">{t('合成为单周期任意波，按点列重复播放。门控保留整数个载波周期，不启用仪器调制或外触发。')}</p>}
        {shape === 'formula' && <p className="muted">0 ≤ x &lt; 1 · −1 ≤ f(x) ≤ 1 · sin(2*pi*x) · abs(x) · sqrt(x)</p>}
        <div className="arb-design-grid">
          <label>{t('单周期点列')}<textarea className="mono" aria-invalid={!samples} value={draft.text} maxLength={1048576}
            onChange={e => update({ text: e.target.value })} spellCheck={false} /></label>
          <label>{t('本地点列预览')} · {samples?.length ?? 0} {t('点')}
            <svg viewBox="0 0 800 120" preserveAspectRatio="none" aria-label={t('本地点列预览')} role="img">
              <path d="M0 60H800 M200 0V120 M400 0V120 M600 0V120" stroke="var(--line)" vectorEffect="non-scaling-stroke"/>
              <polyline points={line} stroke="var(--accent)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" fill="none"/>
            </svg>
          </label>
        </div>
        <p className={!samples ? 'form-error' : ''}>{t(invalid)}</p>
        <div className="tool-fields">
          <input type="file" hidden ref={file} accept=".csv,.txt" onChange={e => {
            const input = e.target.files?.[0]; e.target.value = ''; if (input) void importPoints(input);
          }} />
          <button type="button" className="button" onClick={() => file.current?.click()}><Upload size={13}/>{t('导入点列')}</button>
          <button type="button" className="button" disabled={!samples}
            onClick={() => samples && downloadFile((validArbName(draft.name) ? draft.name : 'Wave') + '.csv', samples.join('\r\n'), 'text/csv;charset=utf-8')}>
            <Download size={13}/>{t('导出点列')}</button>
          <label>{t('新波形名称')}<input name="arbName" className="mono" value={draft.name} maxLength={16} onChange={e => update({ name: e.target.value })}/></label>
          <button className="button primary arb-apply" type="button" disabled={blocked} onClick={() => setConfirm(true)}>{t('写入并选用')}</button>
        </div>
        {!validArbName(draft.name) && <p className="form-error">{t(errors.GENERATOR_ARB_NAME)}</p>}
        {!library.canUpload && <p>{t(errors.GENERATOR_UNSUPPORTED)}</p>}
      </> : <div className="tool-fields">
        <button className="button arb-read" type="button" disabled={busy} onClick={() => load(source)}>{t('读取列表')}</button>
        <label>{t('选择波形')}<select disabled={busy || !wave} value={chosen} name="arbWave" onChange={e => select(Number(e.target.value))}>
          {!wave && <option value={0}>{t(list ? '没有可选波形' : '读取波形列表后选择要使用的波形。')}</option>}
          {list?.map((item,i) => <option key={i} value={i}>{item.index == null ? '' : item.index + ' · '}{item.name}</option>)}
        </select></label>
        <button type="button" className="button primary arb-apply" disabled={blocked} onClick={() => setConfirm(true)}>{t('使用此波形')}</button>
      </div>}
      {(state.output || dirty) && <p>{t(state.output ? '请先关闭当前通道输出。' : '请先完成或撤销参数编辑。')}</p>}
      {error && <p role="alert" className="form-error">{error}</p>}
      {confirm && <Dialog title={t(custom ? '确认写入自定义波形' : '选择任意波形')} close={() => setConfirm(false)}>
        <strong className="mono">CH{channel} · {name}{custom && ' · ' + samples?.length + ' ' + t('点')}</strong>
        {custom && <p>{t('波形会写入仪器存储，不能覆盖同名文件。')}</p>}
        <p>{t('仪器将切换到任意波形，输出保持关闭。应用后请核对频率、幅值和偏置。')}</p>
        <div className="modal-actions"><button type="button" className="button" onClick={() => setConfirm(false)}>{t('取消')}</button>
          <button type="button" className="button primary" disabled={blocked} onClick={apply}>{t(custom ? '写入并选用' : '使用此波形')}</button>
        </div>
      </Dialog>}
    </>}
  </section>;
}
