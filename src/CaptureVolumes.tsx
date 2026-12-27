import { useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ChevronLeft, ChevronRight, HardDrive, RefreshCw } from 'lucide-react';
import { Dialog } from './Dialog';
import { RecordDetail } from './RecordDetail';
import { useLanguage } from './i18n';
import { finishBeforeExit } from './DesktopLifecycle';
import { downloadFile } from './model';
import type { CaptureStorage } from './useCaptureStorage';
import { readSegment, volumeOptions, type Volume } from './longCapture';
import { fromPhysical } from './recordEnvironment';
import { tableCsv, tableRecord, type LabRecord } from './records';

const pageSize = 8;
const size = (bytes: number) => bytes < 1024 * 1024 ? Math.ceil(bytes / 1024) + ' KiB'
  : bytes < 1024 ** 3 ? (bytes / 1024 ** 2).toFixed(1) + ' MiB' : (bytes / 1024 ** 3).toFixed(2) + ' GiB';

export function CaptureVolumes({ storage, records, add, archiveSaved }: {
  storage: CaptureStorage; records: LabRecord[]; add: (records: LabRecord[]) => void; archiveSaved: boolean;
}) {
  const { t, language } = useLanguage();
  const { desktop, progress, busy, directory, catalog, minutes, setMinutes, error, refresh } = storage;
  const [opened, setOpened] = useState<LabRecord>();
  const [removing, setRemoving] = useState<Volume>();
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [restored, setRestored] = useState<string>();
  const savedIds = useMemo(() => new Set(records.map(r => r.id)), [records]);
  const volumes = catalog?.volumes ?? [];
  const free = busy ? progress?.free : catalog?.free;
  const interrupted = useMemo(() => catalog?.volumes.filter(v => !v.closed).length ?? 0, [catalog]);
  const maxPage = Math.max(0, Math.ceil(volumes.length / pageSize) - 1);
  const current = Math.min(page, maxPage);
  const lock = busy || loading;
  const nameOf = (v: Volume) => v.header.name + ' · ' + t('分卷 {part}', { part: v.header.part });
  const estimate = busy && progress && progress.free && progress.totalBytes > 0 && progress.elapsedMs > 10000
    ? Math.floor(progress.free / progress.totalBytes * progress.elapsedMs / 360000) / 10 : undefined;

  async function load(volume: Volume, mode: 'open' | 'csv' | 'save') {
    if (lock) return;
    setNotice('');
    setRestored(undefined);
    setLoading(true);
    try {
      const { header } = volume;
      const response = await invoke<{ data: string; partial: boolean }>('capture_journal', {
        directory: directory || null, job: { action: 'read', id: header.id },
      });
      const { table, skipped } = readSegment(nameOf(volume), response.data);
      if (!table.rows.length || !table.columns.length) {
        setNotice(t('分卷中没有可用数据，原文件已保留。'));
        return;
      }
      const count = skipped + Number(response.partial);
      if (count) setNotice(t('已跳过 {count} 个不完整或损坏的批次，原文件已保留。', { count }));
      const record = { ...tableRecord('workbench', table, header.started, header.target, fromPhysical(header.physical)), id: 'capture:' + header.id };
      if (mode === 'save') {
        add([record]);
        setRestored(record.id);
      } else if (mode === 'csv') {
        downloadFile('capture-' + header.id + '.csv', '\uFEFF' + tableCsv(table, fromPhysical(header.physical)), 'text/csv;charset=utf-8');
      } else setOpened(record);
    } catch { setNotice(t('读取分卷失败，请检查记录目录与文件。')); }
    finally { setLoading(false); }
  }

  async function remove(volume: Volume) {
    if (lock) return;
    setRemoving(undefined);
    setNotice('');
    setRestored(undefined);
    setLoading(true);
    try {
      await invoke('capture_journal', { directory: directory || null,
        job: { action: 'delete', id: volume.header.id, offset: volume.bytes } });
      await refresh();
    } catch { setNotice(t('未能删除分卷，请刷新后重试。')); }
    finally { setLoading(false); }
  }

  return <section className="capture-volumes panel">
    <details>
      <summary>
        <HardDrive size={16} /> {t('分卷记录与断电恢复')} · {volumes.length}
        {busy && desktop && <span>{t('正在写盘')} · {t('已落盘 {count} 行', { count: progress?.rows ?? 0 })}</span>}
        {interrupted > 0 && <strong>{t('未正常结束')} · {interrupted}</strong>}
        {free != null && <span>{t('剩余空间')} {size(free)}</span>}
      </summary>
      {!desktop ? <p>{t('浏览器仅支持分段存入普通记录。断电恢复和长时写盘需使用桌面版。')}</p> : <>
        <p>{t('工作台开始记录后，每秒或每 128 行写入一批。异常退出后可查看完整批次，不自动重启仪器。')}</p>
        <p>{t('分卷独立保存在记录目录的 captures 子目录，普通记录的数量上限不会清理它们。单卷录制结束后也会存入普通记录。')}</p>
        <p className="mono">{(busy && progress?.directory) || catalog?.directory}</p>
        {busy && progress && <p>{t('分卷 {part}', { part: progress.part })} · {size(progress.totalBytes)}
          {estimate !== undefined && ' · ' + t('按当前写入速度预计可记录 {hours} 小时', { hours: estimate })}</p>}
        <div className="capture-tools">
          <label>{t('最长分卷时长')}
            <select value={minutes} disabled={busy} onChange={e => setMinutes(Number(e.target.value))}>
              {volumeOptions.map((v, i) => <option key={v} value={v}>{t((['15 分钟', '1 小时', '1 天'] as const)[i])}</option>)}
            </select>
          </label>
          <span>{t('达到 10,000 行、7 MiB 或列容量上限时提前分卷。')}</span>
          <button className="button" disabled={lock} onClick={() => {
            storage.setError(''); setNotice(''); setRestored(undefined); void refresh();
          }}><RefreshCw size={14} />{t('刷新分卷')}</button>
        </div>
        {catalog?.invalid ? <p className="form-error">{t('未能解析 {count} 个分卷的文件头，原文件已保留。', { count: catalog.invalid })}</p> : null}
        {busy ? <p>{t('已打开采集目录，录制结束后可操作分卷。')}</p> : catalog && !volumes.length && <p>{t('尚无分卷，请在工作台开始记录。')}</p>}
        {notice && <p className="form-error" role="status">{notice}</p>}
        {restored && (!savedIds.has(restored) || !archiveSaved) &&
          <p className="form-error" role="alert">{t('未能保留该记录，请检查普通记录数量和容量上限。')}</p>}
        {volumes.slice(current * pageSize, (current + 1) * pageSize).map(volume => {
          const { header, closed, bytes } = volume;
          const stored = savedIds.has('capture:' + header.id);
          return <div className="capture-row" key={header.id}>
            <div>
              <b>{nameOf(volume)}</b>
              <p>{new Date(header.started).toLocaleString(language)} · {t(header.physical ? '实机' : '模拟环境')} · {size(bytes)}
                {!closed && <strong> · {t('未正常结束')}</strong>}</p>
            </div>
            <div className="capture-tools">
              <button type="button" className="button" disabled={lock} onClick={() => void finishBeforeExit(load(volume, 'open'))}>{t('查看分卷')}</button>
              <button type="button" className="button" disabled={lock} onClick={() => void finishBeforeExit(load(volume, 'csv'))}>CSV</button>
              <button type="button" className="button" disabled={lock || stored} onClick={() => void finishBeforeExit(load(volume, 'save'))}>
                {t(stored ? '已存入普通记录' : closed ? '保存到普通记录' : '恢复到普通记录')}</button>
              <button type="button" className="button" disabled={lock} onClick={() => setRemoving(volume)}>{t('删除分卷')}</button>
            </div>
          </div>;
        })}
        {maxPage > 0 && <div className="capture-tools">
          <button disabled={!current} className="button" onClick={() => setPage(current - 1)}><ChevronLeft size={14} />{t('上一页')}</button>
          <span>{current + 1} / {maxPage + 1}</span>
          <button disabled={current === maxPage} className="button" onClick={() => setPage(current + 1)}>{t('下一页')}<ChevronRight size={14} /></button>
        </div>}
      </>}
    </details>
    {error && <p role="alert" className="form-error">{t('分卷读写失败，请检查目录和可用空间。')} {error}</p>}
    {opened && <RecordDetail key={opened.id} record={opened} close={() => setOpened(undefined)} archiveSaved={archiveSaved}
      save={table => add([tableRecord('workbench', { ...table, name: opened.name + ' · ' + table.name }, undefined, opened.target)])} />}
    {removing && <Dialog title={t('删除分卷')} className="sidebar-delete-dialog" close={() => setRemoving(undefined)}>
      <p>{nameOf(removing)} · {new Date(removing.header.started).toLocaleString(language)}</p>
      <p>{t('此操作永久删除该分卷文件。已另存到普通记录的数据不受影响。')}</p>
      <div className="modal-actions">
        <button className="button" autoFocus onClick={() => setRemoving(undefined)}>{t('取消')}</button>
        <button className="button danger-button" disabled={lock} onClick={() => void finishBeforeExit(remove(removing))}>{t('确认删除')}</button>
      </div>
    </Dialog>}
  </section>;
}
