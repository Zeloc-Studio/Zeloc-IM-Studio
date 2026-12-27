import { useMemo, useState } from 'react';
import { protocols, decodeWave, type DecodeSettings } from './waveDecode';
import { useLanguage } from './i18n';
import { downloadFile, timeLabel } from './model';
import { numericLabel } from './physicalSignals';

type Props = {
  open: boolean; settings: DecodeSettings; onChange: (next: DecodeSettings) => void;
  data: { samples: Float64Array }[]; channels: boolean[]; scale: number; origin?: number;
  time: number; truncated: boolean; locate: (position: number, span: number) => void;
};

export function ScopeDecode({ open, settings: s, onChange, data, channels, scale, origin, time, truncated, locate }: Props) {
  const { t } = useLanguage();
  const [source, setSource] = useState(0);
  const [clock, setClock] = useState(1);
  const [cs, setCs] = useState(-1);
  const [filter, search] = useState('');
  const [page, setPage] = useState(0);
  const [threshold, setThreshold] = useState(String(s.threshold));
  function patch(update: Partial<DecodeSettings>) {
    setPage(0);
    onChange({ ...s, ...update });
  }
  const spi = s.protocol === 'SPI';
  const synchronous = spi || s.protocol === 'I²C';
  const uart = s.protocol === 'UART' || s.protocol === 'Modbus RTU';
  const bits = data[source]?.samples.length ?? 0;
  const rate = (bits - 1) * 100 / scale;
  const mask = channels.map(Number).join('');
  const selected = [source, ...(synchronous ? [clock] : []), ...(spi && cs >= 0 ? [cs] : [])];
  const error = !bits || !time || selected.some(i => !channels[i]) ? t('请采集波形并显示所选通道。')
    : selected.length !== new Set(selected).size ? t('数据、时钟与片选需要不同通道。')
    : !threshold.trim() || !Number.isFinite(s.threshold) ? t('请填写有效的逻辑阈值。')
    : !synchronous && ((s.protocol === '1-Wire') ? rate < 2e6 : !s.baud || s.baud < 0 || rate / s.baud < 4)
      ? t('采样率不足或速率无效，请缩短时基并检查比特率。') : '';
  const result = useMemo(() => open && !error ? decodeWave(selected.map(i => data[i].samples), rate, s) : [],
    [data, mask, rate, s, open, error, clock, source, cs]);
  const matches = useMemo(() => result.filter(row =>
    [row.field, row.text, row.status].join(' ').toLowerCase().includes(filter.trim().toLowerCase())), [result, filter]);
  const options = channels.map((visible, i) => <option key={i} value={i} disabled={!visible}>CH{i + 1}</option>);
  const indexTime = (i: number) => (origin ?? -scale / 200) + i / rate;
  const current = Math.min(page, Math.max(0, Math.ceil(matches.length / 40) - 1));
  const csv = () => ['start_s,end_s,field,value,status', ...matches.map(row =>
    [indexTime(row.start), indexTime(row.end), row.field, '"' + row.text.replaceAll('"', '""') + '"', row.status].join(','))].join('\r\n');
  if (!open) return null;
  return <div className="wave-inspect">
    <div className="tool-fields">
      <label>{t('协议')}<select value={s.protocol} onChange={e => {
        const protocol = e.target.value as DecodeSettings['protocol'];
        patch({ protocol, baud: protocol === 'CAN' ? 500000 : 9600, parity: protocol === 'Modbus RTU' ? 'E' : 'N' });
      }}>{protocols.map(protocol => <option key={protocol}>{protocol}</option>)}</select></label>
      <label>{s.protocol === 'I²C' ? 'SDA' : 'DATA'}<select value={source} onChange={e => { setSource(+e.target.value); setPage(0); }}>{options}</select></label>
      {synchronous && <label>{spi ? 'CLK' : 'SCL'}<select value={clock} onChange={e => { setClock(+e.target.value); setPage(0); }}>{options}</select></label>}
      {spi && <>
        <label>/CS<select value={cs} onChange={e => { setCs(+e.target.value); setPage(0); }}><option value={-1}>{t('关闭')}</option>{options}</select></label>
        <label>SPI Mode<select value={s.mode} onChange={e => patch({ mode: +e.target.value })}>
          {[0, 1, 2, 3].map(mode => <option key={mode}>{mode}</option>)}</select></label>
        <label>Bits<select value={s.bits} onChange={e => patch({ bits: +e.target.value })}>
          {[8, 16, 24, 32].map(n => <option key={n}>{n}</option>)}</select></label>
        <label className="sequence-check"><input type="checkbox" checked={s.lsb} onChange={e => patch({ lsb: e.target.checked })} />LSB first</label>
      </>}
      {(uart || s.protocol === 'CAN') && <label>{t('比特率')} (bit/s)<input type="number" min="1" value={s.baud || ''}
        onChange={e => patch({ baud: +e.target.value })} /></label>}
      {uart && <>
        <label>{t('校验位')}<select value={s.parity} onChange={e => patch({ parity: e.target.value as DecodeSettings['parity'] })}>
          <option value="N">8N</option><option value="E">8E</option><option value="O">8O</option></select></label>
        <label>{t('停止位')}<select value={s.stop} onChange={e => patch({ stop: +e.target.value })}>
          <option>1</option><option>2</option></select></label>
      </>}
      <label>{t('逻辑阈值')} (V)<input type="number" value={threshold} step="any"
        onChange={e => { setThreshold(e.target.value); patch({ threshold: +e.target.value }); }} /></label>
      <button type="button" className="button" disabled={!bits || !channels[source]} onClick={() => {
        let min = Infinity, max = -Infinity;
        for (const v of data[source].samples) {
          if (!Number.isFinite(v)) continue;
          min = Math.min(min, v); max = Math.max(max, v);
        }
        if (min >= max) return;
        const middle = Number(((min + max) / 2).toPrecision(7));
        setThreshold(String(middle));
        patch({ threshold: middle });
      }}>{t('按数据通道取中点')}</button>
      <label className="sequence-check"><input type="checkbox" checked={s.invert} onChange={e => patch({ invert: e.target.checked })}/>{t('数据反相')}</label>
    </div>
    <p className="muted">{t('仅分析当前显示帧。请检查阈值与采样密度，点击时间可暂停并定位。')}
      {time > 0 && <>　{timeLabel(time)} · {numericLabel(rate, 'Sa/s')}</>}
      {truncated && <>　{t('显示点已抽取，短脉冲可能缺失。')}</>}
      {s.protocol === 'CAN' && <>　{t('仅经典 CAN 数据帧，逻辑低为显性。')}</>}
      {s.protocol === '1-Wire' && <>　{t('仅标准速率，从复位和存在脉冲后开始，至少 2 MSa/s。')}</>}
      {s.protocol === 'I²C' && <>　{t('按 7 位地址解析。')}</>}
    </p>
    {error ? <p role="status">{error}</p> : <>
      <div className="scope-view-tools">
        <input type="search" aria-label={t('搜索解码结果')} placeholder={t('搜索解码结果')} value={filter}
          onChange={e => { search(e.target.value); setPage(0); }} />
        <span className="mono">{matches.length} / {result.length}</span>
        <button type="button" className="button" disabled={!matches.length} onClick={() =>
          downloadFile('scope-decode-' + time + '.csv', '\uFEFF' + csv(), 'text/csv;charset=utf-8')}>{t('导出 CSV')}</button>
        {matches.length > 40 && <>
          <button type="button" className="button" disabled={!current} onClick={() => setPage(current - 1)}>{t('上一页')}</button>
          <span>{current + 1} / {Math.ceil(matches.length / 40)}</span>
          <button type="button" className="button" disabled={(current + 1) * 40 >= matches.length} onClick={() => setPage(current + 1)}>{t('下一页')}</button>
        </>}
      </div>
      {!result.length && <p className="muted">{t('当前帧未找到完整数据，请调整通道、时基或协议参数。')}</p>}
      {!!matches.length && <div className="wave-results"><table>
        <thead><tr><th>{t('定位')}</th><th>{t('字段')}</th><th>{t('解码值')}</th><th>{t('状态')}</th></tr></thead>
        <tbody>{matches.slice(current * 40, (current + 1) * 40).map((row, i) =>
          <tr key={i}><td><button className="text-button" type="button" onClick={() =>
            locate((row.start + row.end) / (2 * (bits - 1)), Math.min(1, 1.6 * (row.end - row.start + 1) / (bits - 1)))}>
            {numericLabel(indexTime(row.start), 's')}</button></td>
            <td>{row.field}</td><td>{row.text}</td><td data-invalid={row.status.includes('!')}>{row.status}</td></tr>)}</tbody>
      </table></div>}
    </>}
  </div>;
}
