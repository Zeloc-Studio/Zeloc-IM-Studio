import {useLayoutEffect,useRef,useState} from 'react';
import {useLanguage} from './i18n';
import {Dialog} from './Dialog';
import {finishBeforeExit,useExitCancellation} from './DesktopLifecycle';
import {useStored} from './storage';
import {downloadFile,type Device} from './model';
import {CatalogView} from './CatalogView';
import {newRow,runBatch,validRow,type BatchRow,type BatchResult} from './batchScpi';
import type {CommandReply} from './engine';
import {scriptLines,physicalCommandKind} from './terminalScriptModel';

export function BatchPanel({device,session,canRun,physical,targetMode,script,save,send,busy}:{
  targetMode:'physical'|'simulation'|'ivi'|'offline';
  device:Device;session:string;canRun:boolean;physical:boolean;script:string;save:(text:string)=>void;
  send:(cmd:string,ms:number)=>Promise<CommandReply|undefined>;busy:(v:boolean)=>void;
}) {
  const {t}=useLanguage();
  const [rows,setRows]=useStored<BatchRow[]>('batch.rows.'+device.id,()=>[newRow('*IDN?')],r=>
    Array.isArray(r)&&r.length&&r.length<=256&&r.every(x=>x&&validRow({...x,command:'*IDN?'})&&typeof x.command==='string')?r:[newRow('*IDN?')]);
  const [results,setResults]=useState<BatchResult[]>([]);
  const [running,setRunning]=useState(false);
  const [state,setState]=useState('');
  const [rounds,setRounds]=useState(1);
  const [keep,setKeep]=useState(false);
  const [library,setLibrary]=useState(false);
  const [review,setReview]=useState<BatchRow[]>();
  const controller=useRef<AbortController|undefined>(undefined);
  useLayoutEffect(()=>{setReview(undefined);setResults([]);setState('');return ()=>controller.current?.abort();},[session]);
  useExitCancellation(()=>controller.current?.abort());
  function edit(i:number,patch:Partial<BatchRow>){setRows(rows.map((row,j)=>i===j?{...row,...patch}:row));}
  async function start(chosen:BatchRow[],confirm=false) {
    if(controller.current||!canRun)return;
    if(!chosen.some(r=>r.enabled)||chosen.some(r=>r.enabled&&!validRow(r))||!Number.isInteger(rounds)||rounds<1||rounds>999){setState('invalid');return;}
    if(physical&&!confirm){setReview(chosen);return;}
    const active=new AbortController();
    controller.current=active;
    setReview(undefined);busy(true);setRunning(true);setResults([]);setState('');
    try {
      setState(await finishBeforeExit(runBatch(chosen,rounds,keep,active.signal,send,result=>setResults(prev=>[result,...prev.slice(0,499)]))));
    } finally {controller.current=undefined;busy(false);setRunning(false);}
  }
  const accepted=rows.filter(r=>r.enabled);
  const add=(command='')=>setRows(r=>r.length<256?[...r,newRow(command)]:r);
  const status={done:'批量执行完成',invalid:'请检查已选命令与数字范围。',failed:'已因错误停止',stopped:'已停止'} as const;
  return <details className="batch-panel"><summary>{t('SCPI 批量调试')}</summary>
    <p>{device.model} · {device.address} · {t(targetMode==='ivi'?'IVI 会话':targetMode==='offline'?'实机已断开':physical?'实机':'模拟环境')}</p>
    <div className="tool-fields">
      <button className="button" disabled={running||rows.length>=256} onClick={()=>add()}>+ {t('添加行')}</button>
      <button className="button" disabled={running||rows.length>=256} onClick={()=>setLibrary(true)}>{t('仪器命令库')}</button>
      <button className="button" disabled={running||!script||rows.length+scriptLines(script).length>256} onClick={()=>setRows([...rows,...scriptLines(script).map(l=>newRow(l.command))])}>{t('追加选中脚本')}</button>
      <button className="button" disabled={running||!accepted.length} onClick={()=>save(accepted.map(r=>r.command).join('\n'))}>{t('另存命令脚本')}</button>
      <label>{t('循环次数')}<input type="number" value={rounds} disabled={running} min={1} max={999} onChange={e=>setRounds(+e.target.value)}/></label>
      <label><input type="checkbox" checked={keep} disabled={running} onChange={e=>setKeep(e.target.checked)}/>{t('断言不符仍继续')}</label>
    </div>
    <div className="meter-grid-scroll"><table><thead><tr>{['#',t('SCPI 指令'),t('行后等待 ms'),t('应答超时 ms'),t('提取列'),t('应含文本'),''].map(h=><th key={h}>{h}</th>)}</tr></thead>
    <tbody>{rows.map((r,i)=><tr key={i}>
      <td><input type="checkbox" aria-label={String(i+1)} checked={r.enabled} disabled={running} onChange={e=>edit(i,{enabled:e.target.checked})}/>{i+1}</td>
      <td><input aria-label={t('SCPI 指令')} className="batch-cmd" maxLength={1024} disabled={running} value={r.command}
        aria-invalid={r.enabled&&!validRow(r)} onChange={e=>edit(i,{command:e.target.value})} onPaste={e=>{
          const lines=scriptLines(e.clipboardData.getData('text'));
          if(lines.length>1){e.preventDefault();if(lines.length+rows.length>257){setState('invalid');return;}
            setRows([...rows.slice(0,i),...lines.map(l=>newRow(l.command)),...rows.slice(i+1)]);}
        }}/></td>
      {(['delay','timeout','field'] as const).map(k=><td key={k}><input type="number" aria-label={k} value={r[k]} disabled={running||k==='timeout'&&physicalCommandKind(r.command)!=='query'}
        min={k==='timeout'?50:0} max={k==='delay'?60000:k==='field'?128:10000} onChange={e=>edit(i,{[k]:+e.target.value})}/></td>)}
      <td><input value={r.expect} maxLength={256} aria-label={t('应含文本')} disabled={running} onChange={e=>edit(i,{expect:e.target.value})}/></td>
      <td><button className="button" disabled={!canRun||running} onClick={()=>void start(rows.map((v,j)=>({...v,enabled:i===j})))}>{t('执行本行')}</button>
      <button className="button" disabled={running} onClick={()=>setRows(rows.length>1?rows.filter((_,j)=>j!==i):[newRow()])}>−</button></td>
    </tr>)}</tbody></table></div>
    <p>{t('可粘贴多行。提取列从 1 开始，0 取完整应答。超时范围 50～10000 ms，通信错误停止。')}</p>
    <div className="tool-fields">{running?<button className="button" onClick={()=>controller.current?.abort()}>{t('停止脚本')}</button>:
      <button className="button primary" disabled={!canRun} onClick={()=>void start(rows)}>{t('执行选中行')}</button>}
      {state && <span role="status">{t(status[state as keyof typeof status])}</span>}
      <button className="button" disabled={!results.length} onClick={()=>{
        const text=results.slice().reverse().map(r=>[new Date(r.at).toISOString(),r.round,r.line,r.ok,r.ms,r.extracted,r.response,targetMode]
          .map(x=>{const v=String(x);return '"'+(/^\s*[=+@-]/.test(v)?"'":'')+v.replaceAll('"','""')+'"';}).join(',')).join('\r\n');
        downloadFile('batch.csv','\uFEFFtime,round,line,ok,ms,value,response,environment\r\n'+text,'text/csv;charset=utf-8');
      }}>{t('导出 CSV')}</button></div>
    {!!results.length&&<div className="batch-log"><p>{t('最近 500 条结果')}</p>{results.map(r=><div key={r.round+':'+r.line}>
      <b>{r.ok?'✓':'×'} {r.round} / #{r.line} · {r.ms} ms</b> <code>{r.response}</code> {r.extracted!==r.response&&' → '+r.extracted}</div>)}</div>}
    {library&&<Dialog title={t('仪器命令库')} className="catalog-dialog" close={()=>setLibrary(false)}><CatalogView loadCommand={cmd=>{add(cmd);setLibrary(false);}}/></Dialog>}
    {review&&<Dialog title={t('执行选中行')} close={()=>setReview(undefined)}>
      <p>{device.model} · {device.address} · × {rounds}</p>
      <pre className="batch-log">{review.filter(r=>r.enabled).map(r=>r.command).join('\n')}</pre>
      <p>{t('命令将按顺序发送到实机，写入可能改变输出。')}</p>
      <button className="button primary" disabled={!canRun} onClick={()=>void start(review,true)}>{t('执行选中行')}</button>
    </Dialog>}
  </details>;
}
