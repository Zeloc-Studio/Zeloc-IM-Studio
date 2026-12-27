import { useMemo, useRef, useState } from 'react';
import { Download, ImageDown } from 'lucide-react';
import { AnalysisChart } from './AnalysisPanel';
import { chartFont } from './chartPresentation';
import { analysisUnit } from './analysis';
import { Dialog } from './Dialog';
import { useLanguage } from './i18n';
import { downloadFile } from './model';
import { comparisonAxis, comparisonCsv, comparisonPoints } from './recordComparison';
import { recordDatasets } from './recordDatasets';
import { recordEnvironment, type LabRecord } from './records';
import { environmentLabels } from './recordEnvironment';

type Selection = { record: string; dataset: string; column: number };

export function RecordComparison({ records, close }: { records: LabRecord[]; close: () => void }) {
  const { t, language } = useLanguage();
  const [first, setFirst] = useState<Selection>({ record: records[0].id, dataset: '', column: 0 });
  const [second, setSecond] = useState<Selection>({ record: records[1].id, dataset: '', column: 0 });
  const [absolute, setAbsolute] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const image = useRef<HTMLDivElement>(null);
  const choices = useMemo(() => new Map(records.map((record) => [record.id, recordDatasets(record, t)])), [records, t]);
  const aChoices = choices.get(first.record) ?? [];
  const bChoices = choices.get(second.record) ?? [];
  const aDataset = aChoices.find(({ id }) => id === first.dataset) ?? aChoices[0];
  const bDataset = bChoices.find(({ id }) => id === second.dataset) ?? bChoices[0];
  const a = useMemo(() => aDataset?.read(), [aDataset]);
  const b = useMemo(() => bDataset?.read(), [bDataset]);
  const aColumn = a?.xColumn === first.column ? first.column === 0 ? 1 : 0 : first.column;
  const bColumn = b?.xColumn === second.column ? second.column === 0 ? 1 : 0 : second.column;
  const aAxis = a && comparisonAxis(a);
  const bAxis = b && comparisonAxis(b);
  const xUnit = aAxis?.unit ?? '';
  const unit = a ? analysisUnit(a, 'trend', aColumn, 0) : '';
  const compatible = !!a && !!b && aAxis?.kind === bAxis?.kind && xUnit === bAxis?.unit && unit === analysisUnit(b, 'trend', bColumn, 0);
  const canAlignAbsolute = !!a?.timestamps?.length && !!b?.timestamps?.length && !a.offsetsSeconds && !b.offsetsSeconds;
  const origin = absolute && canAlignAbsolute ? Math.min(a.timestamps![0], b.timestamps![0]) : undefined;
  const minimum = from.trim() ? Number(from) : -Infinity;
  const maximum = to.trim() ? Number(to) : Infinity;
  const validRange = minimum <= maximum;
  const originFor = (id: string) => {
    const item = records.find(r => r.id === id);
    return item ? recordEnvironment(item) : 'unknown';
  };
  const originLabel = (id: string) => t(environmentLabels[originFor(id)]);
  const labelA = ['A', originLabel(first.record), a?.name, a?.columns[aColumn]].filter(Boolean).join(' · ');
  const labelB = ['B', originLabel(second.record), b?.name, b?.columns[bColumn]].filter(Boolean).join(' · ');
  const points = useMemo(() => {
    if (!compatible || !validRange) return [];
    const crop = (table: NonNullable<typeof a>, column: number) => comparisonPoints(table, column, origin)
      .filter(({ x }) => x >= minimum && x <= maximum);
    return [{ label: labelA, points: crop(a!, aColumn), color: 'a' }, { label: labelB, points: crop(b!, bColumn), color: 'b' }];
  }, [a, b, aColumn, bColumn, labelA, labelB, compatible, validRange, origin, minimum, maximum]);
  const hasPoints = points.some(({ points }) => points.length);

  function resetRange() { setFrom(''); setTo(''); }

  function exportImage() {
    const canvas = image.current?.querySelector<HTMLCanvasElement>('.analysis-chart-surface canvas');
    if (!canvas?.width || !canvas.height) return;
    const style = getComputedStyle(canvas);
    const output = document.createElement('canvas');
    const width = canvas.getBoundingClientRect().width;
    if (!width) return;
    const scale = canvas.width / width;
    const legendHeight = 82;
    const legendPixels = Math.round(legendHeight * scale);
    output.width = canvas.width;
    output.height = canvas.height + legendPixels;
    const ctx = output.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = style.getPropertyValue('--screen-bg').trim();
    ctx.fillRect(0, 0, output.width, output.height);
    ctx.save();
    ctx.scale(scale, scale);
    ctx.fillStyle = style.getPropertyValue('--screen-text').trim();
    ctx.font = chartFont(style, 15, 'ui', 700);
    ctx.fillText(t('记录对比') + ' · ' + [unit, xUnit].filter(Boolean).join(' / '), 12, 21, width - 24);
    ctx.font = chartFont(style, 13, 'ui');
    for (const [index, label] of [labelA, labelB].entries()) {
      ctx.fillStyle = style.getPropertyValue(index === 0 ? '--screen-a' : '--screen-b').trim();
      ctx.fillText(label, 12, 43 + 20 * index, width - 24);
    }
    ctx.restore();
    ctx.drawImage(canvas, 0, legendPixels);
    const link = document.createElement('a');
    link.href = output.toDataURL('image/png');
    link.download = 'zeloc-record-comparison.png';
    link.click();
  }

  return <Dialog title={t('记录对比')} className="record-compare-dialog" close={close}>
    <div className="compare-sources">
      {source('A', first, aChoices, a, aColumn, setFirst)}
      {source('B', second, bChoices, b, bColumn, setSecond)}
    </div>
    <div className="tool-fields compare-range">
      {aAxis?.kind === 'time' && bAxis?.kind === 'time' && <label>{t('时间对齐')}
        <select value={origin === undefined ? 'relative' : 'absolute'} onChange={(event) => { setAbsolute(event.target.value === 'absolute'); resetRange(); }}>
          <option value="relative">{t('相对时间')}</option>
          <option value="absolute" disabled={!canAlignAbsolute}>{t('绝对时间')}</option>
        </select></label>}
      <label>{t('范围起点')}{xUnit && ` (${xUnit})`}<input type="number" step="any" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
      <label>{t('范围终点')}{xUnit && ` (${xUnit})`}<input type="number" step="any" value={to} onChange={(event) => setTo(event.target.value)} /></label>
      <button type="button" className="button" disabled={!from && !to} onClick={resetRange}>{t('全部范围')}</button>
    </div>
    {origin !== undefined && <p className="inline-note">{t('时间原点')} · {new Date(origin).toLocaleString(language)}</p>}
    {!compatible ? <p className="form-error" role="status">{t('请选择横轴类型和单位一致的两列。')}</p>
      : !validRange ? <p className="form-error" role="status">{t('范围起点应小于或等于终点。')}</p>
      : !hasPoints ? <p className="inline-note" role="status">{t('所选范围没有可绘制的数据。')}</p>
      : <AnalysisChart series={points} view="trend" unit={unit} xUnit={xUnit} showLegend imageRef={image} />}
    <div className="modal-actions">
      <button type="button" className="button" disabled={!hasPoints} onClick={() => downloadFile('zeloc-record-comparison.csv',
        '\uFEFF' + comparisonCsv(points.map((trace, i) => ({
          ...trace, environment: originFor(i === 0 ? first.record : second.record),
        })), xUnit, unit, origin), 'text/csv;charset=utf-8')}><Download size={14} />{t('导出 CSV')}</button>
      <button type="button" className="button" disabled={!hasPoints} onClick={exportImage}><ImageDown size={14} />{t('导出 PNG')}</button>
    </div>
  </Dialog>;

  function source(label: string, current: Selection, datasets: typeof aChoices, table: typeof a, column: number, set: (selection: Selection) => void) {
    return <fieldset className="tool-fields panel compare-source" aria-label={label}>
      <label>{label} · {t('记录')}<select value={current.record} onChange={(event) => {
        set({ record: event.target.value, dataset: '', column: 0 }); resetRange();
      }}>{records.map((record) => <option key={record.id} value={record.id}>{t(environmentLabels[recordEnvironment(record)])} · {record.name}</option>)}</select></label>
      {datasets.length > 1 && <label>{t('数据源')}<select value={datasets.find(({ id }) => id === current.dataset)?.id ?? datasets[0]?.id}
        onChange={(event) => { set({ ...current, dataset: event.target.value, column: 0 }); resetRange(); }}>
        {datasets.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></label>}
      {table && <label>{t('数据列')}<select value={column} onChange={(event) => { set({ ...current, column: Number(event.target.value) }); resetRange(); }}>
        {table.columns.map((name, index) => index === table.xColumn ? null : <option value={index} key={index}>
          {name}{table.units?.[index] && ` · ${table.units[index]}`}
        </option>)}
      </select></label>}
    </fieldset>;
  }
}
