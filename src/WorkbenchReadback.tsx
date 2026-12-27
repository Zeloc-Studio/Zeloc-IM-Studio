import { useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useLanguage } from './i18n';
import { channelNames } from './deviceChannels';
import { timeLabel } from './model';
import type { InstrumentConnectionView } from './useInstrumentSessions';

// 只复用当前会话，手动刷新选定通道。切换数据源或连接后由父组件重建，不做后台探测。
export function WorkbenchReadback({ connection, channel, time, field, name }: {
  connection: InstrumentConnectionView; channel?: string; name?: string; time?: number; field?: string;
}) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState(false);
  const { mapping, readIvi, readGenerator } = connection;
  const meter = mapping?.adapter.kind === 'dmm';
  const index = meter ? 1 : channelNames.findIndex(n => n === channel) + 1;
  const ch = index === 1 || index === 2 ? index : undefined;
  if (connection.status !== 'connected' || connection.generatorProfile?.mismatch || connection.mappingMismatch) return null;
  if (!readIvi && (mapping ? mapping.adapter.kind === 'scope' || index < 1 || index > mapping.adapter.channels
    : !readGenerator || !ch)) return null;
  if (connection.workflowBusy) return <div className="workbench-readback" role="status">{t('工作流正在使用此仪器。请先停止工作流再操作设备。')}</div>;
  async function refresh() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(false);
    try {
      if (readIvi) await readIvi();
      else if (mapping) {
        const result = await mapping.read(index, meter);
        const keys = meter ? ['reading', 'mode'] : field === 'power' ? ['voltage', 'current'] : field ? [field] : [];
        if (!Object.keys(result.data).length || keys.some(key => result.errors[key] && result.errors[key].code !== 'condition'
          && result.errors[key].code !== 'overload')) setError(true);
      } else if (ch) await readGenerator?.(ch);
    } catch { setError(true); }
    finally { lock.current = false; setBusy(false); }
  }
  return <div className="workbench-readback">
    {name && <strong>{name}</strong>}
    <button type="button" className="button" disabled={busy || mapping?.sampling} onClick={() => void refresh()}>
      <RefreshCw size={13} />{t(busy ? '正在读取…' : readIvi ? '读取 IVI 通道设置' : meter ? '单次测量' : '读取通道参数')}
      {channel && ' · ' + channel}
    </button>
    {mapping?.sampleContinuously && <button className="button" type="button" aria-pressed={mapping.sampling}
      disabled={busy} onClick={() => mapping.sampleContinuously?.(!mapping.sampling)}>
      {t(mapping.sampling ? '停止采集' : '连续采集')}
    </button>}
    {time && <span>{t('上次回读 {time}', { time: timeLabel(time) })}</span>}
    {error && <span role="alert" className="form-error">{t('参数回读失败，请检查设备连接。')}</span>}
    {readIvi ? <span>{t('仅显示已回读的通道设置，不能代替实测值。')}</span>
      : mapping?.adapter.kind === 'supply' ? <span>{t('连续采集会读取这台仪器的所有通道。')}</span>
      : !meter && <span>{t('信号源显示最近一次回读的设定值。幅值只使用峰峰值。')}</span>}
  </div>;
}
