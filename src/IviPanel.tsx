import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { BookOpen, Download, Pause, Play, Search } from 'lucide-react';
import { Dialog } from './Dialog';
import { IviReadback } from './IviReadback';
import { useLanguage, type MessageKey } from './i18n';
import { downloadFile } from './model';
import { iviParamDefaults, iviPoints, parseIviValue } from './iviControl';
import type { IviAction, IviCatalog, IviField, IviParam, IviReply, IviRequest } from './iviControl';
import type { InstrumentConnectionView } from './useInstrumentSessions';
import standards from './iviStandards.json';
import { describeIviCatalog, iviModeKey, iviTargetState } from './iviCapabilities';
import './iviPanel.css';

type Execute = NonNullable<InstrumentConnectionView['controlIvi']>;
type Entry = IviField | IviAction;

function argumentScope(param: IviParam, driver: string) {
  if (param.type !== 'text') return;
  if (/^phaseName$/i.test(param.key)) return 'OutputPhase';
  if (/trace/i.test(param.key)) return 'Trace';
  if (/channel/i.test(param.key)) return driver === 'IviDCPwr' ? 'OutputChannel' : 'Channel';
  if (param.key === 'ActiveMarker') return 'ACTIVE_MARKER';
  if (param.key === 'ActiveLFGenerator') return 'ACTIVE_LF_GENERATOR';
  if (param.key === 'TriggerSource' && driver === 'IviDigitizer') return 'TriggerSource';
}

function explain(error: unknown, t: ReturnType<typeof useLanguage>['t']) {
  const detail = String(error);
  const messages: [RegExp, MessageKey][] = [
    [/IVI_CHANGED/, '设备状态已变化，请重新读取。'],
    [/IVI_UNVERIFIED/, '已经发送写入，回读失败。请核对仪器，不要直接重试。'],
    [/SESSION_LOST/, '连接已断开，未自动重试本次操作。请核对仪器状态。'],
    [/No active selector/, '请先在仪器上选择当前目标，再读取属性。'],
    [/IVI preflight warning/, '驱动预检未通过，未发送写入。请核对当前模式和参数。'],
    [/INSTRUMENT_BUSY/, '请等待，仪器正在执行其他操作。'],
    [/IVI_UNSUPPORTED|0xBFFA00(0[CD]|11|12|46)/i, '当前仪器或驱动不支持此功能。'],
  ];
  const message = messages.find(([pattern]) => pattern.test(detail));
  return message ? t(message[1]) + ' ' + detail : detail;
}

function IviResult({ driver, entry, result }: { driver: string; entry: string; result: IviReply }) {
  const { t } = useLanguage();
  const series = useMemo(() => iviPoints(result), [result]);
  const preview = useMemo(() => JSON.stringify(result, (_, value) => Array.isArray(value) && value.length > 8
    ? [...value.slice(0, 8), '… (' + value.length + ')'] : value, 2), [result]);
  return <section className="ivi-output" role="status">
    <div className="ivi-bar">
      <b>{t('操作结果')} · {entry}</b>
      <button type="button" className="button" onClick={() =>
        downloadFile(driver + '-' + entry + '-' + Date.now() + '.json', JSON.stringify(result), 'application/json')}>
        <Download size={14}/>{t('导出 JSON')}</button>
    </div>
    {series && <>
      <small>{t('原始数据预览')} · {t('首条记录')} · {series.length} pts · {series.low} … {series.high}</small>
      <svg viewBox="0 0 800 140" preserveAspectRatio="none" role="img" aria-label={t('原始数据预览')}>
        <polyline points={series.path} vectorEffect="non-scaling-stroke" fill="none" stroke="currentColor"/>
      </svg>
    </>}
    <pre>{Object.keys(result).length ? preview.slice(0, 1600) : t('已执行')}</pre>
    {(preview.length > 1600 || preview.includes('… (')) && <small>{t('查看完整结果请导出 JSON。')}</small>}
  </section>;
}

function ValueInput({ spec, label, value, change, names }: {
  spec: IviParam | IviField; label: string; value: string; change: (value: string) => void; names?: string[];
}) {
  const id = useId();
  const { language, t } = useLanguage();
  const boolean = spec.type === 'Boolean' || spec.type === 'boolean';
  const isArray = 'en' in spec && spec.en.includes('JSON');
  const limits = 'min' in spec && spec.min !== undefined && spec.max !== undefined && spec.max < 10000000
    ? ' (' + spec.min + ' … ' + spec.max + ')' : '';
  return <label>{label}{limits}
    {boolean ? <select value={value} onChange={e => change(e.target.value)}>
      <option value="">{t('请先选择')}</option>
      <option value="false">{t('关')}</option><option value="true">{t('开')}</option>
    </select> : isArray ? <textarea rows={3} value={value} placeholder="[-1, 0, 1, 0]" onChange={e => change(e.target.value)} />
      : <>
        <input value={value} list={id} placeholder={spec.type} onChange={e => change(e.target.value)} />
        <datalist id={id}>
          {spec.options?.map((o, i) => <option key={i} value={o.value}>{language === 'en' && o.en ? o.en : o.label}</option>)}
          {names?.map(n => <option key={n} value={n}/>)}
        </datalist>
        {'en' in spec && !!names?.length && <select aria-label={label + ' · ' + t('当前目标')} value=""
          onChange={e => { if (e.target.value) change(e.target.value); }}>
          <option value="">{t('请先选择')}</option>
          {names.map(name => <option key={name}>{name}</option>)}
        </select>}
        {!!spec.options?.length && <select aria-label={label + ' · ' + t('参数')} value=""
          onChange={e => { if (e.target.value) change(e.target.value); }}>
          <option value="">{t('请先选择')}</option>
          {spec.options.map((o, i) => <option key={i} value={o.value}>
            {language === 'en' && o.en ? o.en : o.label} · {o.value}
          </option>)}
        </select>}
      </>}
  </label>;
}

function Editor({ driver, entry, fields, run, resource, onChange, pending, lock }: {
  driver: string; entry: Entry; fields: IviField[]; run: Execute; resource: string; onChange: () => void;
  pending: boolean; lock: (state: boolean) => void;
}) {
  const { t, language } = useLanguage();
  const action = 'params' in entry ? entry : undefined;
  const field = 'type' in entry ? entry : undefined;
  const [result, setResult] = useState<IviReply>();
  const [error, setError] = useState('');
  const [names, setNames] = useState<string[]>();
  const [total, setTotal] = useState(0);
  const [suggestions, setSuggestions] = useState<Record<string, string[]>>({});
  const scopes = [...new Set(action?.params.map(p => argumentScope(p, driver)))].flatMap(scope => {
    if (!scope) return [];
    const match = fields.find(f => f.scope === scope || f.key === scope);
    return match ? [{ scope, key: match.key }] : [];
  });
  const [channel, setChannel] = useState('');
  const [value, setValue] = useState('');
  const [args, setArgs] = useState<Record<string, string>>(() => action ? iviParamDefaults(action) : {});
  const [confirm, setConfirm] = useState<IviRequest>();
  const [coerced, setCoerced] = useState(false);
  const list = useId();
  const inFlight = useRef(false);
  const spec = standards.find(s => s.title.split(' ')[0] === driver);
  const editable = field?.write && result?.value !== undefined;
  const title = language === 'zh-CN' ? entry.label : action?.en;
  const target = field?.scope ? channel.trim() : undefined;
  const key = entry.key;
  const targetState = iviTargetState(channel, names, total);
  const modeKey = field && iviModeKey(driver, key);
  const modeField = modeKey && fields.find(f => f.key === modeKey && !f.scope && !f.selector && f.type === 'Int32');
  const modeLabel = modeField && modeField.options?.find(o => o.value === result?.mode?.value)?.label;
  const modeHint = modeKey && result && (result.mode?.value === undefined
    ? t('当前模式未核实，请在仪器上核对设置。')
    : t('当前模式') + ' · ' + modeKey + ' · ' + (modeLabel || result.mode.value));

  function clear() {
    setResult(undefined);
    setValue('');
    setConfirm(undefined);
    setError('');
    setCoerced(false);
  }
  async function execute(request: IviRequest, scope?: string) {
    if (inFlight.current || pending) return;
    inFlight.current = true;
    lock(true);
    clear();
    if (request.op === 'names') {
      setNames(undefined);
      setTotal(0);
      if (scope) setSuggestions(prev => ({ ...prev, [scope]: [] }));
    }
    try {
      const next = await run(request);
      if (request.op === 'names') {
        const options = Array.isArray(next.names) ? next.names : [];
        if (scope) setSuggestions(prev => ({ ...prev, [scope]: options }));
        setNames(options);
        setTotal(Number(next.total));
      } else {
        if (field?.selector && !String(next.selected ?? '').trim()) {
          if (request.op === 'write') throw new Error('IVI_UNVERIFIED: ' + field.selector);
          throw new Error('No active selector: ' + field.selector);
        }
        setResult(next);
        if (field) setValue(String(next.value ?? ''));
        setCoerced(request.op === 'write' && next.value !== request.value);
        if (request.op === 'write' || action?.write) onChange();
      }
    } catch (e) {
      setResult(undefined);
      setError(explain(e, t));
    } finally {
      inFlight.current = false;
      lock(false);
    }
  }
  function submit() {
    const request: IviRequest = { op: action ? 'action' : 'write', key };
    if (field) {
      if (!editable || (field.scope && (!target || targetState === 'invalid'))) return;
      request.value = parseIviValue(field, value);
      if (request.value === undefined) return setError(t('参数无效或超出范围'));
      request.channel = target;
      request.mode = result?.mode;
      request.expected = result && { value: result.value, selected: result.selected };
    } else if (action) {
      request.args = {};
      for (const param of action.params) {
        const parsed = parseIviValue(param, args[param.key]);
        if (parsed === undefined || ((param.en.includes('JSON') || /channel|phasename|tracename/i.test(param.key)) &&
            !String(parsed).trim()))
          return setError(t('参数无效或超出范围') + ' · ' + param.key);
        request.args[param.key] = parsed;
      }
    }
    if (entry.write) setConfirm(request);
    else void execute(request);
  }
  const current = field?.options?.find(option => option.value === result?.value);
  return <div className="ivi-editor">
    <div className="ivi-bar">
      <b>{title && title !== key ? title + ' · ' : ''}{key}</b>
      {spec && <button className="button" type="button" onClick={() => {
        void invoke('open_ivi_component', { component: 'spec:' + spec.file }).catch(e => setError(String(e)));
      }}><BookOpen size={13}/>{spec.id}{field?.page ? ' · p.' + field.page : ''}</button>}
    </div>
    <fieldset className="ivi-fields" disabled={pending}>
      {field && <>
        <small>{field.type} · {field.scope || t('全局属性')} · {t(field.write ? '可写' : '只读')}
          {field.unit && ' · ' + field.unit}{field.selector && ' · ' + t('当前选择器') + ' ' + field.selector}</small>
        {(field.scope || key.startsWith('ACTIVE_')) && <>
          <div className="ivi-bar">
            {field.scope && <label>{field.scope}
              <input list={list} value={channel} placeholder={field.scope} aria-invalid={targetState === 'invalid'}
                onChange={e => { setChannel(e.target.value); clear(); }} />
              <datalist id={list}>{names?.map(name => <option key={name} value={name}/>)}</datalist>
            </label>}
            <button className="button" type="button" onClick={() => void execute({ op: 'names', key })}>{t('获取名称')}</button>
            {!!names?.length && (field.scope || editable) && <select aria-label={t('当前目标')} value="" onChange={e => {
              if (!e.target.value) return;
              if (field.scope) { setChannel(e.target.value); clear(); } else setValue(e.target.value);
            }}>
              <option value="">{t('请先选择')}</option>
              {names.map(n => <option key={n}>{n}</option>)}
            </select>}
          </div>
          {field.scope && (targetState === 'invalid'
            ? <small role="alert" className="form-error">{t('请填写单个通道或目标名称。')}</small>
            : <small>{t(targetState === 'unlisted' ? '未列出该名称，请核对驱动别名或实际通道。' : '名称示例来自驱动，也可输入实际通道名。')}</small>)}
          {names?.length === 0 && <small>{t('未返回名称，请按驱动文档填写。')}</small>}
          {total > 256 && <small>{t('最多列出前 256 个名称，其余请手动输入。')}</small>}
        </>}
        <div className="ivi-bar">
          <button className="button" type="button" disabled={!!field.scope && (!target || targetState === 'invalid')}
            onClick={() => void execute({ op: 'read', key, channel: target, mode: modeField ? { key: modeField.key } : undefined })}>{t('读取属性')}</button>
          {result && <span role="status">{target && t('当前目标') + ' ' + target + ' · '}
            {result.selected !== undefined && t('当前选择器') + ' ' + result.selected + ' · '}
            {t('当前值')} <strong>{typeof result.value === 'boolean' ? t(result.value ? '开' : '关') : String(result.value)}</strong>
            {current && ' · ' + current.label} {field.unit}</span>}
        </div>
        {modeHint && <small className="ivi-mode">{modeHint}</small>}
        {field.write && !editable && !pending && <small>{t('读取后可写入，写入前会核对原值。')}</small>}
        {editable && <>
          <ValueInput spec={field} label={t('新值')} value={value} change={setValue} names={!field.scope ? names : undefined}/>
          <div><button className="button primary" type="button" onClick={submit}
            disabled={parseIviValue(field, value) === result?.value}>{t('写入并回读')}</button></div>
        </>}
        {coerced && <small>{t('驱动已返回实际值，与请求值不同。')}</small>}
      </>}
      {action && <>
        {scopes.length > 0 && <div className="ivi-bar">{scopes.map(({ scope, key: nameKey }) =>
          <button className="button" type="button" key={scope} onClick={() => void execute({ op: 'names', key: nameKey }, scope)}>
            {t('获取名称')} · {scope}</button>)}
          {names?.length === 0 && <small>{t('未返回名称，请按驱动文档填写。')}</small>}
          {total > 256 && <small>{t('最多列出前 256 个名称，其余请手动输入。')}</small>}
        </div>}
        <div className="ivi-params">{action.params.map(param => <ValueInput key={param.key} spec={param}
          label={(language === 'en' ? param.en : param.label) + ' · ' + param.key}
          names={suggestions[argumentScope(param, driver) ?? '']} value={args[param.key]} change={v => { setArgs({ ...args, [param.key]: v }); clear(); }}/>)}</div>
        <div><button type="button" className="button primary" onClick={submit}>{t('执行操作')}</button></div>
      </>}
    </fieldset>
    {pending && <small>{t('正在执行…')}</small>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {result?.warning && <p role="status">{t('驱动警告')} · {result.warning}</p>}
    {action && result && <IviResult driver={driver} entry={key} result={result} />}
    {confirm && <Dialog title={t(field ? '确认写入' : '确认执行')} close={() => setConfirm(undefined)} className="ivi-confirm">
      <p>{driver} · {resource}</p>
      <b>{title} · {key} {confirm.channel}{confirm.expected?.selected !== undefined && ' · ' + confirm.expected.selected}</b>
      {modeHint && <p>{modeHint}</p>}
      {field ? <p>{typeof confirm.expected?.value === 'boolean' ? t(confirm.expected.value ? '开' : '关') : String(confirm.expected?.value)} → {
        typeof confirm.value === 'boolean' ? t(confirm.value ? '开' : '关') : String(confirm.value)} {field.unit}</p>
        : Object.entries(confirm.args ?? {}).map(([name, arg]) =>
          <p key={name}>{name} · {String(arg).slice(0, 256)}{String(arg).length > 256 && '…'}</p>)}
      <p>{t('请核对设备、通道、接线与参数。此操作可能改变输出、路由或仪器状态。')}</p>
      <footer className="ivi-bar">
        <button type="button" className="button" onClick={() => setConfirm(undefined)}>{t('取消')}</button>
        <button type="button" className="button primary" onClick={() => void execute({ ...confirm, confirmed: true })}>
          {t(field ? '确认写入' : '确认执行')}</button>
      </footer>
    </Dialog>}
  </div>;
}

export function IviPanel({ driver, connection }: { driver: string; connection: InstrumentConnectionView }) {
  const { language, t } = useLanguage();
  const [catalog, setCatalog] = useState<IviCatalog>();
  const [error, setError] = useState('');
  const [revision, refresh] = useState(0);
  const [retry, reload] = useState(0);
  const [query, search] = useState('');
  const [actions, setActions] = useState(false);
  const [writable, setWritable] = useState(false);
  const [selected, choose] = useState('');
  const [pending, lock] = useState(false);
  const itemList = useRef<HTMLDivElement>(null);
  useEffect(() => { if (itemList.current) itemList.current.scrollTop = 0; }, [query, actions, writable]);
  const run = connection.controlIvi;
  const latest = useRef(run);
  latest.current = run;
  // 目录只读取 DLL 的可用入口，不发测量或设置指令。延后到当前连接完成，避免与首次回读竞争。
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      if (!latest.current) return;
      void latest.current({ op: 'catalog' }).then(reply => {
        if (!live) return;
        if (reply.iviClass !== driver || !Array.isArray(reply.attributes) || !Array.isArray(reply.actions))
          throw new Error('Invalid IVI-C catalog');
        setCatalog(reply as IviCatalog);
      }).catch(e => { if (live) setError(explain(e, t)); });
    }, 0);
    return () => { live = false; window.clearTimeout(timer); };
  }, [retry, driver, connection.connectionId, t]);
  const summary = useMemo(() => catalog && describeIviCatalog(catalog), [catalog]);
  const entries = useMemo(() => {
    const filter = (text: string) => text.toLowerCase().replace(/[_\s-]/g, '');
    const items: Entry[] = (actions ? catalog?.actions : catalog?.attributes) ?? [];
    return items.filter(e => (actions || (!summary?.unavailableKeys.includes(e.key) && (!writable || e.write))) &&
      filter([e.key, e.label, 'type' in e ? e.scope : e.en].join(' ')).includes(filter(query)));
  }, [catalog, summary, query, actions, writable]);
  const entry = entries.find(x => x.key === selected) ?? entries[0];
  const panel = <section className="panel ivi-panel">
    <div className="ivi-bar">
      <h3>{driver} · IVI-C</h3>
      {connection.pauseIvi && <button type="button" className="button" disabled={pending}
        onClick={() => connection.pauseIvi?.(!connection.iviPaused)}>
        {connection.iviPaused ? <Play size={14}/> : <Pause size={14}/>}
        {t(connection.iviPaused ? '恢复自动采集' : '暂停自动采集')}</button>}
    </div>
    {!run ? <p>{t('连接后可查看驱动提供的属性和操作。')}</p>
      : error ? <div role="alert">{error} <button type="button" className="button"
        onClick={() => { setError(''); reload(n => n + 1); }}>{t('重新加载')}</button></div>
        : !catalog ? <p>{t('加载驱动目录…')}</p> : <>
          {summary && <div className="ivi-catalog-summary">
            <strong>{t('可尝试读取 {read} 项 · 可尝试写入 {write} 项 · 驱动操作 {actions} 项',
              { read: summary.readable, write: summary.writable, actions: summary.actions })}</strong>
            <small>{t('仪器不一定支持类驱动列出的全部功能，具体取决于型号、选件及工作模式。')}</small>
            {summary.unavailable > 0 && <small>{t('缺少必要的选择器，已隐藏 {count} 项属性。', { count: summary.unavailable })}</small>}
          </div>}
          {connection.pauseIvi && <small>{t('多点测量或配置触发前，建议先暂停自动采集。')}</small>}
          <div className="ivi-bar">
            {[false, true].map(a => <button type="button" key={String(a)} className="button"
              aria-pressed={actions === a} disabled={pending}
              onClick={() => { setActions(a); search(''); choose(''); }}>
              {t(a ? '仪器操作' : '属性读写')} · {a ? catalog.actions.length : summary?.readable}
            </button>)}
            <label className="ivi-search"><Search size={14}/>
              <input type="search" placeholder={t('搜索属性或操作')} disabled={pending} value={query}
                onChange={e => { search(e.target.value); choose(''); }} /></label>
            {!actions && <label><input type="checkbox" disabled={pending} checked={writable}
              onChange={e => setWritable(e.target.checked)}/>{t('只看可写')}</label>}
          </div>
          <div className="ivi-grid">
            <div ref={itemList} className="ivi-items">
              {entries.map(item => <button type="button" disabled={pending} key={item.key}
                aria-pressed={item === entry} onClick={() => choose(item.key)}>
                <span>{language === 'en' ? ('en' in item ? item.en : item.key.replaceAll('_', ' ')) : item.label ?? item.key}</span>
                <small>{item.key} · {t(item.write ? '可写' : '只读')}</small>
              </button>)}
            </div>
            {entry ? <Editor key={(actions ? 'a' : 'f') + entry.key} run={run} driver={driver} resource={connection.resource}
              entry={entry} fields={catalog.attributes} onChange={() => refresh(n => n + 1)} pending={pending} lock={lock} />
              : <p>{t('未找到匹配项')}</p>}
          </div>
        </>}
  </section>;
  return <>
    {connection.readIvi && (catalog || error) && <IviReadback connection={connection} driver={driver} revision={revision}/>}
    {driver === 'IviDmm' ? <details className="ivi-fold"><summary>{driver} · {t('属性读写')} / {t('仪器操作')}
      {connection.iviPaused && ' · ' + t('已暂停')}</summary>{panel}</details> : panel}
  </>;
}
