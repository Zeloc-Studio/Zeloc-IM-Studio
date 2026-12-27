import { memo, useMemo, useState } from 'react';
import { ChartNoAxesCombined, Download, Eye, FileText, Trash2, Upload } from 'lucide-react';
import { importSamples } from './importSamples';
import { finishBeforeExit } from './DesktopLifecycle';
import { Dialog } from './Dialog';
import { useLanguage } from './i18n';
import type { MessageKey } from './i18n';
import { downloadFile, timeLabel } from './model';
import { decodeRecords, encodeRecords, recordEnvironment, recordCount, recordCsv, recordSources, tableRecord } from './records';
import type { LabRecord, RecordSource } from './records';
import { CaptureVolumes } from './CaptureVolumes';
import type { CaptureStorage } from './useCaptureStorage';
import { RecordDetail } from './RecordDetail';
import { RecordComparison } from './RecordComparisonDialog';
import { RecordCalendar } from './RecordCalendar';
import { recordPeriod } from './recordDates';
import type { RecordPeriod } from './recordDates';
import './log503.css';
import { environments, environmentLabels, type RecordEnvironment } from './recordEnvironment';

const sourceLabels: Record<RecordSource, MessageKey> = { workbench: '工作台', device: '设备', workflow: '工作流', imported: '外部数据' };
const downloadRecords = (items: LabRecord[]) => downloadFile('labdeck-records.json', encodeRecords(items), 'application/json');

export function RecordLibrary({ longCapture, records, clockTime, recording, archiveSaved, addRecords, removeRecord, openedId, setOpenedId }: {
  longCapture?: CaptureStorage;
  records: LabRecord[]; clockTime: number; recording: boolean; archiveSaved: boolean; addRecords: (records: LabRecord[]) => void;
  removeRecord: (id: string) => void;
  openedId?: string; setOpenedId: (id?: string) => void;
}) {
  const { t } = useLanguage();
  const [environment, setEnvironment] = useState<RecordEnvironment | 'all'>('all');
  const [source, setSource] = useState<RecordSource | 'all'>('all');
  const [period, setPeriod] = useState<RecordPeriod>();
  const [compare, setCompare] = useState(false);
  const [removingId, setRemovingId] = useState<string>();
  const [notice, setNotice] = useState<false | { count: number }>();
  const sourceRecords = useMemo(() => records.filter(record =>
    (source === 'all' || record.source === source) && (environment === 'all' || recordEnvironment(record) === environment)), [records, source, environment]);
  const shown = useMemo(() => period ? sourceRecords.filter(({ started }) => {
    const { day, hour } = recordPeriod(started);
    return day === period.day && (period.hour === undefined || hour === period.hour);
  }) : sourceRecords, [sourceRecords, period]);
  const opened = records.find(({ id }) => id === openedId);
  const removing = records.find(({ id }) => id === removingId);
  const comparable = useMemo(() => records.filter((record) => record.kind !== 'commands' && recordCount(record) > 0), [records]);

  return <section className="library-page">
    <div className="page-heading centered-page-heading record-page-heading">
      <div><h1>{t('采集记录')}</h1><p>{t('查看工作台、设备和工作流的数据记录。')}</p></div>
      <RecordCalendar records={sourceRecords} clockTime={clockTime} selected={period} choose={setPeriod} />
      <div className="heading-actions">
        <label className="button file-button"><Upload size={14} />{t('导入记录')}
          <input type="file" aria-label={t('导入记录')} accept=".json,.csv,.tsv,.xlsx,.xls" onChange={async (event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (!file) return;
            try {
              const incoming = await finishBeforeExit((/\.json$/i.test(file.name) ? file.text().then(decodeRecords)
                : importSamples(file).then((tables) => tables.map((table) => tableRecord('imported', table)))).then((items) => {
                if (items.length) addRecords(items);
                return items;
              }));
              if (!incoming.length) { setNotice(false); return; }
              setSource('all');
              setEnvironment('all');
              setPeriod(undefined);
              setNotice({ count: incoming.length });
              if (incoming.length === 1) setOpenedId(incoming[0].id);
            } catch { setNotice(false); }
          }} />
        </label>
        <button className="button" type="button" disabled={!shown.length} onClick={() => downloadRecords(shown)}><Download size={14} />{t('导出记录 JSON')}</button>
        <button className="button" type="button" disabled={comparable.length < 2} aria-haspopup="dialog" onClick={() => setCompare(true)}>
          <ChartNoAxesCombined size={14} />{t('记录对比')}
        </button>
      </div>
    </div>
    {longCapture && <CaptureVolumes key={longCapture.directory} storage={longCapture} records={records} add={addRecords} archiveSaved={archiveSaved} />}
    {recording && <p className="inline-note">{t('正在采集。停止记录后可导出本次数据。')}</p>}
    {!archiveSaved && <p className="form-error" role="alert">{t('无法写入本地记录。请在关闭应用前导出记录。')}</p>}
    {notice === false ? <p className="form-error" role="alert">{t('记录文件无效，或没有可用的数值数据。')}</p>
      : notice && <p className="inline-note" role="status">{t('已读取 {count} 条记录', { count: notice.count })}</p>}
    <div className="segmented record-filters" aria-label={t('记录来源')} role="group">
      <button type="button" aria-pressed={source === 'all'} onClick={() => setSource('all')}>{t('全部记录')}</button>
      {recordSources.map((kind) => <button key={kind} type="button" aria-pressed={source === kind} onClick={() => setSource(kind)}>{t(sourceLabels[kind])}</button>)}
    </div>
    <label className="record-environment-filter">{t('记录环境')}
      <select value={environment} onChange={event => { setEnvironment(event.target.value as RecordEnvironment | 'all'); setPeriod(undefined); }}>
        <option value="all">{t('全部环境')}</option>
        {environments.map(item => <option key={item} value={item}>{t(environmentLabels[item])}</option>)}
      </select>
    </label>
    {shown.length ? <RecordList records={shown} open={setOpenedId} requestRemove={setRemovingId} />
      : <div className="empty-card"><FileText size={25} /><h2>{t(period ? '所选时段没有记录' : '还没有采集记录')}</h2></div>}
    {opened && <RecordDetail key={opened.id} record={opened} archiveSaved={archiveSaved} close={() => setOpenedId(undefined)} save={(table) => {
      addRecords([tableRecord(opened.source, { ...table, name: opened.name + ' · ' + table.name }, undefined, opened.target, recordEnvironment(opened))]);
    }} />}
    {compare && comparable.length >= 2 && <RecordComparison records={comparable} close={() => setCompare(false)} />}
    {removing && <Dialog title={t('删除记录「{name}」？', { name: removing.name })}
      className="sidebar-delete-dialog" close={() => setRemovingId(undefined)}>
      <p>{t('该记录将从本机记录库删除。')}</p>
      <div className="modal-actions">
        <button type="button" className="button" autoFocus onClick={() => setRemovingId(undefined)}>{t('取消')}</button>
        <button type="button" className="button danger-button" onClick={() => {
          removeRecord(removing.id);
          setRemovingId(undefined);
        }}>{t('确认删除')}</button>
      </div>
    </Dialog>}
  </section>;
}

// The calendar clock advances independently of the imported and captured records.
const RecordList = memo(function RecordList({ records, open, requestRemove }: {
  records: LabRecord[]; open: (id: string) => void; requestRemove: (id: string) => void;
}) {
  const { t, language } = useLanguage();
  const date = useMemo(() => new Intl.DateTimeFormat(language), [language]);
  return <div className="record-table panel">
    <div className="record-row record-header"><span>{t('记录名称')}</span><span>{t('记录来源')}</span><span>{t('开始时间')}</span><span>{t('数据行数')}</span><span>{t('操作')}</span></div>
    {records.map((record) => {
      const count = recordCount(record);
      const environment = recordEnvironment(record);
      return <div className="record-row" key={record.id}>
        <button className="text-button record-name" type="button" title={record.name} onClick={() => open(record.id)}>{record.name}</button>
        <span className="record-origin">{t(sourceLabels[record.source])}<small data-origin={environment}>{t(environmentLabels[environment])}</small></span>
        <span className="mono">{date.format(record.started)} {timeLabel(record.started)}</span>
        <span className="mono">{count}</span>
        <div className="record-actions">
          <button className="button primary" type="button" onClick={() => open(record.id)}><Eye size={14} />{t('查看')}</button>
          <button className="button" type="button" disabled={!count} onClick={() => downloadFile('labdeck-record.csv', '\uFEFF' + recordCsv(record, true), 'text/csv;charset=utf-8')}>CSV</button>
          <button className="button" type="button" onClick={() => downloadRecords([record])}>JSON</button>
          <button className="button" type="button" aria-haspopup="dialog" onClick={() => requestRemove(record.id)}>
            <Trash2 size={14} />{t('删除记录')}
          </button>
        </div>
      </div>;
    })}
  </div>;
});
