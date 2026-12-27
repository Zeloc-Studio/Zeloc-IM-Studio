import { useEffect, useRef, useState } from 'react';
import { StabilityWindow, stabilityStats } from './stability';
import { meterStatisticsSummary } from './meterStatisticsData';
import { useLanguage } from './i18n';
import { downloadFile } from './model';

const fmt = (v?: number) => v == null || !Number.isFinite(v) ? '—' : String(+v.toPrecision(8));
function duration(ms: number) {
  const n = Math.floor(ms/1000);
  return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(i => String(i).padStart(2,'0')).join(':');
}
export function StabilityPanel({ reading,value,unit,reset }: { reading?:object;value?:number;unit:string;reset:number }) {
  const { t } = useLanguage();
  const ref = useRef(new StabilityWindow());
  const previous = useRef(reset);
  const [now,tick] = useState(Date.now);
  const [open,setOpen] = useState(false);
  const [base,setBase] = useState('first');
  const [nominal,setNominal] = useState('');
  const [scale,setScale] = useState('ppm');
  useEffect(() => {
    if (reset !== previous.current) {
      previous.current = reset;
      ref.current = new StabilityWindow();
      ref.current.last = reading;
      tick(Date.now());
    } else ref.current.add(reading,value,Date.now());
  },[reading,value,reset]);
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => tick(Date.now()),1000);
    return () => window.clearInterval(timer);
  },[open]);
  if (!open) return <details className="meter-roll" onToggle={e=>setOpen(e.currentTarget.open)}><summary>{t('稳定性与分段统计')}</summary></details>;
  const w=ref.current;
  const factor=scale==='ppm'?1e6:scale==='ppb'?1e9:100;
  const reference=base==='first'?w.first:base==='mean'?(w.total.count?w.total.mean:undefined):nominal.trim()?Number(nominal):undefined;
  const relative = stabilityStats(w.total,reference,factor);
  const rows = [[t('当前段'),w.current],...([10,60,3600] as const).map(s=>[s+' s',w.window(s,now)] as const),
    [t('全部'),w.total], ...w.segments.map(s=>[new Date(s.start).toLocaleString()+' · '+duration(s.elapsed),s.stats] as const)] as const;
  const head=[t('统计窗口'),t('样本数'),t('平均值')+' '+unit,t('最小值'),t('最大值'),t('标准差'),t('峰峰值'),
    t('均值偏差')+' '+scale,t('相对标准差')+' '+scale,t('相对峰峰值')+' '+scale];
  const table=rows.map(([name,stats])=>{
    const s=meterStatisticsSummary(stats), r=stabilityStats(stats,reference,factor);
    return [name,String(stats.count),...[s?.mean,s?.minimum,s?.maximum,s?.deviation,s?.peak,r?.offset,r?.spread,r?.span].map(fmt)];
  });
  const trend=w.buckets.slice(-300);
  const values=trend.map(b=>stabilityStats(b.stats,reference,factor)?.offset ?? b.stats.mean);
  const lo=Math.min(...values),hi=Math.max(...values);
  return <details open className="meter-roll" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>{t('稳定性与分段统计')}</summary>
    <div className="tool-fields">
      <label>{t('偏差基准')}<select value={base} onChange={e=>setBase(e.target.value)}>
        <option value="first">{t('初始读数')}</option><option value="mean">{t('累计平均')}</option><option value="nominal">{t('标称值')}</option>
      </select></label>
      {base==='nominal' && <label>{t('标称值')} {unit}<input type="number" step="any" value={nominal} onChange={e=>setNominal(e.target.value)} /></label>}
      <label>{t('相对单位')}<select value={scale} onChange={e=>setScale(e.target.value)}>{['ppm','ppb','%'].map(x=><option key={x}>{x}</option>)}</select></label>
      <button className="button" disabled={!w.current.count} onClick={()=>{w.finish();tick(Date.now());}}>{t('开始新段')}</button>
      <button className="button" onClick={()=>{w.finish();w.paused=!w.paused;tick(Date.now());}}>{t(w.paused?'继续统计':'暂停统计')}</button>
      <button className="button" onClick={()=>downloadFile('stability.csv','\uFEFF'+[head,...table].map(row=>row.map(v=>'"'+v.replaceAll('"','""')+'"').join(',')).join('\r\n'),'text/csv;charset=utf-8')}>{t('导出 CSV')}</button>
    </div>
    <p>{t('偏差基准')} {fmt(reference)} {unit}　{t('累计有效时长')} {duration(w.active)}　{t('读数中断')} {w.missing}　{t('按秒聚合，保留最近 100 段。暂停仅影响本区统计。')}</p>
    {!relative && <p>{t('基准为空或接近零，仅显示绝对值。')}</p>}
    {trend.length>1 && <div className="meter-spark"><span>{fmt(hi)}<br/>{relative?scale:unit}<br/>{fmt(lo)}</span>
      <svg viewBox="0 0 600 70" preserveAspectRatio="none" role="img" aria-label={t('每秒均值趋势')}>
        <path fill="none" stroke="currentColor" vectorEffect="non-scaling-stroke" strokeWidth="1.6" d={values.map((v,i)=>
          (i && trend[i].at-trend[i-1].at===1?'L':'M')+((trend[i].at-trend[0].at)*600/(trend.at(-1)!.at-trend[0].at))+' '+(hi===lo?35:66-62*(v-lo)/(hi-lo))).join(' ')}/>
      </svg></div>}
    <div className="meter-grid-scroll"><table><thead><tr>{head.map(h=><th key={h}>{h}</th>)}</tr></thead>
    <tbody>{table.map((r,i)=><tr key={i}>{r.map((v,j)=><td key={j}>{v}</td>)}</tr>)}</tbody></table></div>
  </details>;
}
