import { useEffect, useRef, useState } from 'react';
import { useLanguage } from './i18n';
import type { MessageKey } from './i18n';
import type { InstrumentConnectionView, IviSnapshot } from './useInstrumentSessions';

const fields: Record<string, [MessageKey, string]> = {
  enabled: ['通道启用', ''], verticalRange: ['垂直满量程', 'V'], verticalOffset: ['垂直偏移', 'V'],
  probeAttenuation: ['探头衰减', '×'], outputEnabled: ['输出启用', ''], outputImpedance: ['输出阻抗', 'Ω'],
  frequency: ['频率', 'Hz'], amplitude: ['幅度', 'V'], offset: ['偏置', 'V'], voltageLevel: ['设定电压', 'V'],
  currentLimit: ['电流限制', 'A'], ovpEnabled: ['过压保护', ''], ovpLimit: ['过压阈值', 'V'],
};

export function IviReadback({ connection, driver, revision }: { connection: InstrumentConnectionView; driver: string; revision: number }) {
  const { t } = useLanguage();
  const [snapshot, setSnapshot] = useState<IviSnapshot>();
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const latest = useRef(connection.readIvi);
  latest.current = connection.readIvi;
  async function refresh() {
    if (running.current || !latest.current) return;
    running.current = true;
    setBusy(true);
    setFailure('');
    try {
      const next = await latest.current();
      if (next.iviClass !== driver || !next.channels?.length) throw new Error(t('未读取到当前仪器的通道属性。'));
      setSnapshot(next);
    } catch (error) {
      setSnapshot(undefined);
      setFailure((String(error).includes('IVI_UNSUPPORTED') ? t('当前仪器或驱动不支持此功能。') + ' ' : '') + String(error));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  // 只在新会话或显式操作结束后回读，不随普通重绘轮询。
  useEffect(() => { void refresh(); }, [connection.connectionId, revision]);
  return <section className="panel ivi-readback">
    <div className="catalog-toolbar">
      <h3>{driver} · {t('通道设置回读')}</h3>
      <button type="button" className="button" disabled={busy || !connection.readIvi} onClick={() => void refresh()}>
        {t(busy ? '正在读取…' : '重新读取')}</button>
    </div>
    {!connection.readIvi && <p>{t('连接仪器后读取设置。')}</p>}
    {failure && <p role="alert" className="form-error">{failure}</p>}
    {snapshot?.channels.map(({ name, values }) => <div className="ivi-channel" key={name}>
      <h4>{name}</h4>
      <dl className="catalog-connection">
        {Object.entries(fields).map(([key, [title, unit]]) => {
          const value = values[key];
          if (typeof value !== 'boolean' && !Number.isFinite(value)) return null;
          return <div key={key}><dt>{t(title)}</dt>
            <dd>{typeof value === 'boolean' ? t(value ? '开' : '关') : Number(value.toPrecision(9)) + ' ' + unit}</dd>
          </div>;
        })}
      </dl>
    </div>)}
  </section>;
}
