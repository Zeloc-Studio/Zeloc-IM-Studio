import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Search } from 'lucide-react';
import { AnalysisPanel } from './AnalysisPanel';
import { analysisUnit, defaultAnalysis, processSamples } from './analysis';
import type { SampleTable } from './analysis';
import { useAppearance, workflowCss } from './appearance';
import { Dialog } from './Dialog';
import { useLanguage } from './i18n';
import { CommandHistory } from './InstrumentPanel';
import type { Exchange } from './InstrumentPanel';
import { createMathSources, MathSourcesContext } from './MathSources';
import { MathWidget } from './MathWidget';
import type { MathSettings } from './mathData';
import { downloadFile } from './model';
import { recordDatasets } from './recordDatasets';
import { environmentLabels } from './recordEnvironment';
import { recordEnvironment, tableCsv } from './records';
import type { LabRecord, RecordTable } from './records';
import { WorkflowLogEntries } from './StatusLog';
import { WaveformRecord } from './WaveformRecord';
import { WorkflowResults } from './WorkflowResults';

type View = 'table' | 'chart' | 'math' | 'run';
const pageSize = 100;
const recordColumnsId = 'record-columns';
const noDevices: [] = [];
const noSamples: [] = [];

function columnLabel(table: SampleTable, index: number) {
  const name = table.columns[index];
  const unit = table.units?.[index];
  return unit && !name.endsWith('(' + unit + ')') ? name + ' (' + unit + ')' : name;
}

export function RecordDetail({ record, close, save, archiveSaved }: {
  record: LabRecord; close: () => void; save: (table: RecordTable) => void; archiveSaved: boolean;
}) {
  const { t } = useLanguage();
  const appearance = useAppearance();
  const [datasetId, setDatasetId] = useState('');
  const [view, setView] = useState<View>(() => record.kind === 'run' ? 'run' : 'table');
  const [saved, setSaved] = useState(false);
  const environment = recordEnvironment(record);
  const datasets = useMemo(() => recordDatasets(record, t), [record, t]);
  const dataset = datasets.find(({ id }) => id === datasetId) ?? datasets[0];
  const table = useMemo(() => {
    if (!dataset) return;
    const data = dataset.read();
    return { ...data, environment, timestamps: data.timestamps ?? data.offsetsSeconds?.map((seconds) => seconds * 1000) };
  }, [dataset, environment]);
  const controls = [
    ...(record.kind === 'run' ? [{ id: 'run', label: t('运行结果') } as const] : []),
    ...(table ? [{ id: 'table', label: t('数据表') }, { id: 'chart', label: t(table.waveformScale ? '波形' : '曲线图') },
      { id: 'math', label: t('数据处理') }] as const : []),
  ];

  return <Dialog title={t(environmentLabels[environment]) + ' · ' + record.name} className="record-detail-dialog" close={close}>
    {record.kind === 'commands' ? <RecordCommands entries={record.entries} /> : <>
      {controls.length > 1 && <div className="record-detail-toolbar">
        <div className="segmented" role="group" aria-label={t('记录视图')}>
          {controls.map(({ id, label }) => <button key={id} type="button" aria-pressed={view === id}
            onClick={() => { setView(id); setSaved(false); }}>{label}</button>)}
        </div>
        {view !== 'run' && datasets.length > 1 && <label className="record-dataset-select">{t('数据源')}
          <select value={dataset?.id} onChange={(event) => { setDatasetId(event.target.value); setSaved(false); }}>
            {datasets.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>}
        {view === 'table' && table && <button className="button" type="button" disabled={!table.rows.length} onClick={() => exportTable(table)}>
          <Download size={14} />{t('导出 CSV')}
        </button>}
      </div>}
      {view === 'run' && record.kind === 'run' && <div style={workflowCss(appearance)}>
        <WorkflowResults run={record.run} name={record.name} />
        {!!record.run.log.length && <details className="panel instrument-terminal"><summary>{t('运行日志')}</summary>
          <WorkflowLogEntries entries={record.run.log} />
        </details>}
      </div>}
      {table && <RecordDataViews key={dataset?.id} table={table} view={view} chartPrefix={'record:' + record.id + ':' + dataset?.id}
        save={(derived) => { save({ ...derived, environment }); setSaved(true); }} />}
      {saved && (archiveSaved ? <p className="inline-note record-save-notice" role="status">{t('已保存到记录')}</p>
        : <p className="form-error" role="alert">{t('无法写入本地记录。请在关闭应用前导出记录。')}</p>)}
    </>}
  </Dialog>;
}

function RecordDataViews({ table, view, chartPrefix, save }: {
  table: RecordTable; view: View; chartPrefix: string; save: (table: RecordTable) => void;
}) {
  const [interval, setIntervalValue] = useState('');
  const [math, setMath] = useState<MathSettings>(() => ({ operation: 'statistics',
    first: { widgetId: recordColumnsId, channel: table.xColumn === 0 ? '1' : '0' } }));
  return <>
    <div hidden={view !== 'table'}><RecordRows table={table} /></div>
    {view === 'chart' && (table.waveformScale ? <WaveformRecord table={table} />
      : <RecordCurve table={table} chartKey={chartPrefix + ':curve'} />)}
    {view === 'math' && <RecordMath table={table} chartKey={chartPrefix + ':math'} interval={interval}
      changeInterval={setIntervalValue} settings={math} change={setMath} save={save} />}
  </>;
}

function RecordCurve({ table, chartKey }: { table: RecordTable; chartKey: string }) {
  const [settings, setSettings] = useState(() => table.xColumn === undefined ? defaultAnalysis
    : { ...defaultAnalysis, view: 'xy' as const, column: table.xColumn === 0 ? 1 : 0, second: table.xColumn });
  return <AnalysisPanel live={table} chartKey={chartKey} fixedSource timeAxis settings={settings} changeSettings={setSettings} />;
}

function RecordRows({ table }: { table: SampleTable }) {
  const { t, language } = useLanguage();
  const [page, setPage] = useState(0);
  const timeFormat = useMemo(() => new Intl.DateTimeFormat(language, {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3,
  }), [language]);
  const pages = Math.ceil(table.rows.length / pageSize);
  const start = page * pageSize;
  const end = Math.min(start + pageSize, table.rows.length);
  if (!table.rows.length) return <p className="record-empty-data">{t('暂无可查看的数据行')}</p>;

  return <>
    <div className="record-preview-grid panel" role="region" aria-label={t('数据表')} tabIndex={0}>
      <table>
        <thead><tr><th scope="col">#</th>
          {table.offsetsSeconds ? <th scope="col">{t('相对时间')} (s)</th> : table.timestamps && <th scope="col">{t('采样时间')}</th>}
          {table.columns.map((_, index) => <th key={index} scope="col">{columnLabel(table, index)}</th>)}
        </tr></thead>
        <tbody>{table.rows.slice(start, end).map((row, offset) => {
          const index = start + offset;
          return <tr key={index}>
            <th scope="row">{index + 1}</th>
            {table.offsetsSeconds ? <td>{table.offsetsSeconds[index] ?? '—'}</td>
              : table.timestamps && <td>{timeFormat.format(table.timestamps[index])}</td>}
            {row.map((value, column) => <td key={column} data-missing={value == null}>{value ?? '—'}</td>)}
          </tr>;
        })}</tbody>
      </table>
    </div>
    <div className="record-preview-pager">
      <span role="status">{t('第 {start}–{end} 行，共 {count} 行', { start: start + 1, end, count: table.rows.length })}</span>
      {pages > 1 && <div className="record-page-controls">
        <button className="button icon-button" type="button" disabled={!page} aria-label={t('上一页')} title={t('上一页')}
          onClick={() => setPage(page - 1)}><ChevronLeft size={15} /></button>
        <input key={page} type="number" min={1} max={pages} step={1} defaultValue={page + 1} aria-label={t('页码')}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} onBlur={(event) => {
            const next = Math.max(1, Math.min(pages, Math.trunc(event.currentTarget.valueAsNumber) || page + 1));
            event.currentTarget.value = String(next);
            setPage(next - 1);
          }} />
        <span className="mono">/ {pages}</span>
        <button className="button icon-button" type="button" disabled={page + 1 >= pages} aria-label={t('下一页')} title={t('下一页')}
          onClick={() => setPage(page + 1)}><ChevronRight size={15} /></button>
      </div>}
    </div>
  </>;
}

function RecordMath({ table, chartKey, interval, changeInterval, settings, change, save }: {
  table: RecordTable; chartKey: string; interval: string; changeInterval: (interval: string) => void;
  settings: MathSettings; change: (settings: MathSettings) => void; save: (table: RecordTable) => void;
}) {
  const { t } = useLanguage();
  const options = useMemo(() => table.columns.map((_, index) => ({
    input: { widgetId: recordColumnsId, channel: String(index) }, label: columnLabel(table, index),
  })), [table]);
  const { first, second, third, fourth, temperature } = settings;
  const timestamps = useMemo(() => {
    const seconds = Number(interval);
    return table.timestamps ?? (seconds > 0 && Number.isFinite(seconds * 1000 * table.rows.length)
      ? table.rows.map((_, index) => index * seconds * 1000) : undefined);
  }, [table, interval]);
  const sources = useMemo(() => {
    const registry = createMathSources();
    const channels = new Set([first, second, third, fourth, temperature].flatMap((input) =>
      input && 'widgetId' in input && input.channel !== undefined ? [Number(input.channel)] : []));
    registry.set(recordColumnsId, Object.fromEntries([...channels].map((column) => [String(column), {
      environment: table.environment, unit: analysisUnit(table, 'trend', column, 0), timestamps, archived: true, elapsed: !!table.offsetsSeconds || !table.timestamps,
      points: processSamples(table, { ...defaultAnalysis, column }),
    }])));
    return registry;
  }, [table, timestamps, first, second, third, fourth, temperature]);

  return <div className="record-math-panel panel">
    {settings.operation === 'fft' && !table.timestamps && table.xColumn === undefined && <div className="tool-fields"><label>{t('采样间隔')} (s)
      <input type="number" min={0} step="any" placeholder="—" value={interval} onChange={(event) => changeInterval(event.target.value)} />
    </label></div>}
    <MathSourcesContext.Provider value={sources}>
      <MathWidget id="record-math-result" chartKey={chartKey} settings={settings} options={options} devices={noDevices} samples={noSamples}
        change={change} inlineControls saveToRecords={save} exportTable={result => exportTable({ ...result, environment: table.environment })} />
    </MathSourcesContext.Provider>
  </div>;
}

function exportTable(table: RecordTable) {
  downloadFile('labdeck-data.csv', '\uFEFF' + tableCsv(table), 'text/csv;charset=utf-8');
}

function RecordCommands({ entries }: { entries: Exchange[] }) {
  const { t } = useLanguage();
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const matching = needle ? entries.filter(({ command, reply }) => [command, reply.response].some((value) => value.toLowerCase().includes(needle))) : entries;
  return <div className="record-command-preview">
    <label className="search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)}
      aria-label={t('搜索指令与应答')} placeholder={t('搜索指令与应答')} /></label>
    {matching.length ? <CommandHistory history={matching} /> : <p className="record-empty-data" role="status">{t('没有匹配的应答记录')}</p>}
  </div>;
}
