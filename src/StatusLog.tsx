import { useMemo, useState } from 'react';
import { Clipboard, Download, List, Search } from 'lucide-react';
import { Dialog } from './Dialog';
import { eventLogChannel, eventLogRetentionDays } from './eventLog';
import { diagnosticReport, reportEventLimit } from './diagnosticReport';
import { useLanguage } from './i18n';
import type { MessageKey } from './i18n';
import { downloadFile, timeLabel } from './model';
import type { BenchEvent, EventChannel, EventContext, EventLevel, Page } from './model';
import type { RunLog } from './workflowRunner';
import './statusLog.css';

const levelLabels: Record<EventLevel, MessageKey> = {
  info: '信息', ok: '成功', command: '指令', warning: '提示', error: '错误',
};
const channelLabels: Record<EventChannel, MessageKey> = {
  app: '应用日志', instrument: '仪器控制日志', ui: '界面日志', workflow: '工作流日志',
};
const pageLabels: Record<Page, MessageKey> = { devices: '设备', workspace: '工作台', workflow: '工作流', instruments: '管理', records: '记录', plugins: '插件' };
const operationLabels: Record<NonNullable<EventContext['operation']>, MessageKey> = {
  start: '启动', stop: '停止', connect: '连接', disconnect: '断开连接', diagnostics: '连接诊断', query: '查询指令',
  write: '写入设置', read: '读取设置', navigate: '切换页面', open: '打开', close: '关闭', change: '修改',
  import: '导入', export: '导出', delete: '删除', run: '运行', error: '错误',
};
const reasonLabels: Record<NonNullable<EventContext['reason']>, MessageKey> = {
  timeout: '通讯超时', disconnected: '仪器连接中断', driver: '驱动或后端不可用', 'invalid-config': '连接配置无效',
  unsupported: '指令不受支持', failed: '操作未完成',
};
const dayMs = 24 * 60 * 60 * 1000;
const pageSize = 50;

type EventProps = {
  events: BenchEvent[];
  persistent: boolean;
  limit: number;
  simulation: boolean;
  initialDeviceId?: string;
  clear: () => void;
};
type Props = EventProps | { entries: RunLog[] };

export function WorkflowLogEntries({ entries }: { entries: RunLog[] }) {
  const { localized } = useLanguage();
  return <div className="status-log-entries">
    {[...entries].reverse().map((entry, index) => <div className="status-run-row" key={entries.length - index}>
      <time className="mono">{timeLabel(entry.at)}</time><strong>{localized(entry.text)}</strong>
      {entry.detail && <span className="mono">{entry.detail}</span>}
    </div>)}
  </div>;
}

export function StatusLog(props: Props) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const workflow = 'entries' in props;
  const title = t(workflow ? '运行日志' : '日志中心');
  return <>
    <button className={workflow ? "button" : "status-log-button"} type="button" aria-haspopup="dialog" aria-expanded={open}
      title={title} onClick={() => setOpen(true)}><List size={14} />{t(workflow ? '运行日志' : '日志')}</button>
    {open && <Dialog title={title} close={() => setOpen(false)} className="log-center">
      {'entries' in props ? <RunLogView entries={props.entries} /> : <EventLogView {...props} />}
    </Dialog>}
  </>;
}

function EventLogView({ events, persistent, limit, simulation, initialDeviceId, clear }: EventProps) {
  const { t, localized, language } = useLanguage();
  const [query, setQuery] = useState('');
  const [level, setLevel] = useState('');
  const [channel, setChannel] = useState('');
  const [source, setSource] = useState('');
  const [range, setRange] = useState(0);
  const [deviceOnly, setDeviceOnly] = useState(false);
  const [page, setPage] = useState(0);
  const [confirmClear, setConfirmClear] = useState(false);
  const [report, setReport] = useState<BenchEvent[]>();
  const sources = useMemo(() => [...new Set(events.map(({ source }) => localized(source)))].sort((a, b) => a.localeCompare(b, language)),
    [events, language, localized]);
  const now = Date.now();
  const recentAfter = range ? now - range * dayMs : 0;
  const search = query.trim().toLocaleLowerCase(language);
  const filtered = useMemo(() => events.filter((event) =>
    (!deviceOnly || event.deviceId === initialDeviceId)
    && (!level || level === event.level) && (!channel || channel === eventLogChannel(event))
    && (!source || source === localized(event.source))
    && event.time >= recentAfter
    && (!search || [localized(event.source), localized(event.message), event.transport, t(levelLabels[event.level])]
      .some((value) => value?.toLocaleLowerCase(language).includes(search)))),
  [events, deviceOnly, initialDeviceId, level, channel, source, localized, recentAfter, search, t, language]);
  const lastPage = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const visible = filtered.slice(currentPage * pageSize, currentPage * pageSize + pageSize);
  const timestamp = useMemo(() => new Intl.DateTimeFormat(language, { dateStyle: 'short', timeStyle: 'medium' }), [language]);

  if (report) return <ReportForm events={report} simulation={simulation} back={() => setReport(undefined)} />;

  return <div className="log-center-content">
    <div className="log-center-toolbar">
      <label className="search"><Search size={15} /><input aria-label={t('搜索日志')} placeholder={t('搜索日志')}
        type="search" value={query} onChange={(event) => { setQuery(event.currentTarget.value); setPage(0); }} /></label>
      <label className="log-select">{t('级别')}<select value={level} onChange={(event) => { setLevel(event.currentTarget.value); setPage(0); }}>
        <option value="">{t('全部级别')}</option>
        {Object.entries(levelLabels).map(([id, name]) => <option key={id} value={id}>{t(name)}</option>)}
      </select></label>
      <label className="log-select">{t('来源')}<select value={source} onChange={(event) => { setSource(event.currentTarget.value); setPage(0); }}>
        <option value="">{t('全部来源')}</option>
        {sources.map((item) => <option key={item}>{item}</option>)}
      </select></label>
      <label className="log-select">{t('时间范围')}<select value={range} onChange={(event) => { setRange(Number(event.currentTarget.value)); setPage(0); }}>
        <option value={0}>{t('全部时间')}</option>
        <option value={1}>{t('最近 24 小时')}</option>
        <option value={7}>{t('最近 7 天')}</option>
      </select></label>
      {initialDeviceId && <label className="log-checkbox"><input type="checkbox" checked={deviceOnly}
        onChange={(event) => { setDeviceOnly(event.currentTarget.checked); setPage(0); }} />{t('仅当前仪器')}</label>}
    </div>
    <div className="segmented log-channel-tabs" role="group" aria-label={t('日志类别')}>
      <button type="button" aria-pressed={!channel} onClick={() => { setChannel(''); setPage(0); }}>{t('全部')}</button>
      {Object.entries(channelLabels).map(([id, label]) => <button type="button" key={id} aria-pressed={channel === id}
        onClick={() => { setChannel(id); setPage(0); }}>{t(label)}</button>)}
    </div>
    {!persistent && <p className="form-error" role="status">{t('日志暂时无法写入本机。请在退出前导出问题报告。')}</p>}
    <div className="log-center-list" aria-label={t('日志列表')} tabIndex={0}>
      {visible.length ? <ul>
        {visible.map((entry) => <li key={entry.id}>
          <div className="log-item-meta">
            <time dateTime={new Date(entry.time).toISOString()} className="mono">{timestamp.format(entry.time)}</time>
            <span className={'log-level ' + entry.level}>{t(levelLabels[entry.level])}</span>
            <strong>{localized(entry.source)}</strong><span>{t(channelLabels[eventLogChannel(entry)])}</span>{entry.transport && <span className="mono">{entry.transport}</span>}
          </div>
          <p>{localized(entry.message)}</p>
          {entry.context && <p className="muted mono">{[
            entry.context.mode && t(entry.context.mode === 'simulation' ? '模拟环境' : '实机连接'),
            entry.context.page && t(entry.context.page === 'settings' ? '设置' : pageLabels[entry.context.page]),
            entry.context.operation && t(operationLabels[entry.context.operation]),
            entry.context.modelHint,
            entry.context.elapsedMs !== undefined ? entry.context.elapsedMs + ' ms' : '',
            entry.context.errorKind, entry.context.reason && t(reasonLabels[entry.context.reason]),
          ].filter(Boolean).join(' · ')}</p>}
        </li>)}
      </ul> : <p className="status-log-empty">{t(events.length ? '没有符合条件的日志。' : '暂无日志')}</p>}
    </div>
    <div className="log-center-footer">
      <span className="muted">{t('显示 {count} / {total} 条', { count: filtered.length, total: events.length })}</span>
      {lastPage > 0 && <div className="heading-actions">
        <button type="button" className="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>{t('上一页')}</button>
        <span className="mono">{currentPage + 1} / {lastPage + 1}</span>
        <button type="button" className="button" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>{t('下一页')}</button>
      </div>}
      <button type="button" className="button" disabled={!events.length} onClick={() => setConfirmClear(true)}>{t('清空日志')}</button>
      <button type="button" className="button primary" onClick={() => setReport(filtered)}>{t('生成问题报告')}</button>
    </div>
    {confirmClear ? <div className="log-confirm" role="group" aria-label={t('清空日志')}>
      <p>{t('清除本机全部事件日志？')}</p>
      <button type="button" className="button" onClick={() => setConfirmClear(false)}>{t('取消')}</button>
      <button type="button" className="button danger-button" onClick={() => {
        clear(); setSource(''); setPage(0); setConfirmClear(false);
      }}>{t('确认清空')}</button>
    </div> : <p className="muted log-retention">{t('本机保留最近 {days} 天，最多 {count} 条。', { days: eventLogRetentionDays, count: limit })}</p>}
  </div>;
}

function RunLogView({ entries }: { entries: RunLog[] }) {
  const { t, localized } = useLanguage();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const needle = query.trim().toLocaleLowerCase();
  const filtered = useMemo(() => entries.filter(({ text, detail }) => !needle
    || [localized(text), detail].some((value) => value?.toLocaleLowerCase().includes(needle))), [entries, localized, needle]);
  const lastPage = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const end = filtered.length - currentPage * pageSize;
  return <div className="log-center-content">
    <label className="search"><Search size={15} /><input aria-label={t('搜索日志')} placeholder={t('搜索日志')}
      type="search" value={query} onChange={(event) => { setQuery(event.currentTarget.value); setPage(0); }} /></label>
    <div className="log-center-list" aria-label={t('日志列表')} tabIndex={0}>
      {filtered.length ? <WorkflowLogEntries entries={filtered.slice(Math.max(0, end - pageSize), end)} />
        : <p className="status-log-empty">{t(entries.length ? '没有符合条件的日志。' : '暂无日志')}</p>}
    </div>
    <div className="log-center-footer">
      <span className="muted">{t('显示 {count} / {total} 条', { count: filtered.length, total: entries.length })}</span>
      {lastPage > 0 && <div className="heading-actions">
        <button type="button" className="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>{t('上一页')}</button>
        <span className="mono">{currentPage + 1} / {lastPage + 1}</span>
        <button type="button" className="button" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>{t('下一页')}</button>
      </div>}
    </div>
  </div>;
}

function ReportForm({ events, simulation, back }: { events: BenchEvent[]; simulation: boolean; back: () => void }) {
  const { t, language } = useLanguage();
  const [description, setDescription] = useState('');
  const [generated] = useState(Date.now);
  const [status, setStatus] = useState<MessageKey>();
  const contents = useMemo(() => diagnosticReport(events, description, simulation, language, generated),
    [events, description, simulation, language, generated]);
  return <div className="log-center-content">
    <h3>{t('问题报告预览')}</h3>
    <p className="muted">{t('报告包含版本、运行环境和筛选后的诊断事件。请检查内容后自行发送。')}</p>
    <label className="log-report-field">{t('问题描述（可选）')}<textarea maxLength={2000} rows={3} value={description}
      placeholder={t('描述操作步骤、预期结果和实际现象')}
      onChange={(event) => { setDescription(event.currentTarget.value); setStatus(undefined); }} /></label>
    <label className="log-report-field">{t('将导出的内容')}<textarea className="mono" readOnly rows={8} spellCheck={false} value={contents} /></label>
    {events.length > reportEventLimit && <p className="muted">{t('报告只包含筛选结果中最近的 {count} 条。', { count: reportEventLimit })}</p>}
    <div className="log-center-footer">
      <button className="button" type="button" onClick={back}>{t('返回日志')}</button>
      <button className="button" type="button" onClick={async () => {
        try { await navigator.clipboard.writeText(contents); setStatus('已复制'); }
        catch { setStatus('无法访问剪贴板，请手动复制。'); }
      }}><Clipboard size={14} />{t('复制报告')}</button>
      <button className="button primary" type="button" onClick={() => downloadFile(
        'zeloc-issue-' + new Date(generated).toISOString().slice(0, 10) + '.json', contents, 'application/json',
      )}><Download size={14} />{t('导出问题报告')}</button>
    </div>
    {status && <p role="status" className="muted">{t(status)}</p>}
  </div>;
}
