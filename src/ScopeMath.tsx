import { useMemo, useState } from 'react';
import { useLanguage } from './i18n';
import { envelopePath, scopeMath, type ScopeOperation } from './panel508';
import { waveformTable, type RecordTable } from './records';
import './panel508.css';

type Frame = { data: {samples: Float64Array}[]; channels: boolean[]; scale: number; origin: number };
const operations = { subtract: '−', add: '+', multiply: '×' } as const;
const numberText = (n: number) => String(Number(n.toPrecision(6)));

export function ScopeMath({ data, channels, scale, origin, overlay, capturedAt, save }: Frame & {
  capturedAt: number; overlay?: Frame; save?: (table: RecordTable) => void;
}) {
  const { t } = useLanguage();
  const [left, setLeft] = useState('');
  const [right, setRight] = useState('');
  const [operation, setOperation] = useState<ScopeOperation>('subtract');
  const [tolerance, setTolerance] = useState('');
  function traces(source: Frame['data'], visible: boolean[], prefix = '') {
    return source.flatMap(({ samples }, i) => visible[i] && samples.length ? [{ samples, name: prefix + 'CH' + (i+1) }] : []);
  }
  const current = traces(data, channels);
  const refs = overlay ? traces(overlay.data, overlay.channels, 'REF ') : [];
  const a = left ? current.find(item => item.name === left) : current[0];
  const options = [...current, ...refs].filter(item => item !== a);
  const b = right ? options.find(item => item.name === right) : options.find(item => item.name === 'REF ' + a?.name) ?? options[0];
  const aligned = !b?.name.startsWith('REF ') || (overlay?.scale === scale && Math.abs(origin - overlay.origin) < 1e-15);
  const first = a?.samples, second = b?.samples;
  const result = useMemo(() => {
    if (!first || !second || !aligned) return;
    const math = scopeMath(first, second, operation);
    return math && { ...math, path: envelopePath(math.samples, math.peak || 1) };
  }, [first, second, operation, aligned]);
  const unit = operation === 'multiply' ? 'V²' : 'V';
  const name = [a?.name, operations[operation], b?.name].join(' ');
  function store() {
    if (!a || !b || !save || !result) return;
    const table = waveformTable(name, [a, b, {name, samples: result.samples}], scale, origin);
    save({ ...table, units: ['V', 'V', unit], capturedAt });
  }
  return <div className="wave-inspect panel508">
    <div className="panel508-fields">
      <label>A<select value={left} onChange={e => { setLeft(e.target.value); setRight(''); }}>
        <option value="">{t('自动')} · {current[0]?.name ?? '—'}</option>
        {current.map(item => <option key={item.name}>{item.name}</option>)}
        {left && !a && <option disabled>{left}</option>}
      </select></label>
      <label>{t('波形运算')}<select value={operation} onChange={e => setOperation(e.target.value as ScopeOperation)}>
        {Object.entries(operations).map(([key, symbol]) => <option key={key} value={key}>A {symbol} B</option>)}
      </select></label>
      <label>B<select value={right} onChange={e => setRight(e.target.value)}>
        <option value="">{t('自动')} · {options.find(item => item.name === 'REF ' + a?.name)?.name ?? options[0]?.name ?? '—'}</option>
        {options.map(item => <option key={item.name}>{item.name}</option>)}
        {right && !b && <option disabled>{right}</option>}
      </select></label>
      {operation === 'subtract' && <label>{t('最大允许偏差')} (V)<input type="number" step="any" min="0" value={tolerance} onChange={e => setTolerance(e.target.value)}/></label>}
    </div>
    {!a || !b ? <p className="muted">{t('请显示两个通道，或在波形历史中指定参考帧后返回实时。')}</p>
      : !result ? <p className="muted">{t('请使用时基、起点、点数相同的有效波形。')}</p>
      : <>
        <div className="panel508-row">
          <strong>{name}</strong><span>RMS {numberText(result.rms)} {unit}</span>
          <span>Min {numberText(result.low)} {unit}</span><span>Max {numberText(result.high)} {unit}</span>
          <span>|Peak| {numberText(result.peak)} {unit}</span>
          {operation === 'subtract' && tolerance && Number(tolerance) >= 0 && <strong>{result.peak <= Number(tolerance) ? 'PASS' : 'FAIL'}</strong>}
          {save && <button type="button" className="button" onClick={store}>{t('保存到记录')}</button>}
        </div>
        <svg className="panel508-wave" viewBox="0 0 800 160" preserveAspectRatio="none" aria-label={name} role="img">
          <path d="M0 80 H800" stroke="currentColor" opacity="0.35"/>
          <path d={result.path} stroke="currentColor" fill="none" vectorEffect="non-scaling-stroke"/>
        </svg>
        <div className="panel508-row"><span>{numberText(origin)} s</span><span>±{numberText(result.peak || 1)} {unit}</span><span>{numberText(origin + scale / 100)} s</span></div>
      </>}
  </div>;
}
