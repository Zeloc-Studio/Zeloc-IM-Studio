import { translate } from './i18n';
import type { Language, MessageKey } from './i18n';
import { downloadFile } from './model';
import { estimateCutoffHz } from './workflowData';
import type { WorkflowRun } from './workflowRunner';

export const runStateLabels: Record<WorkflowRun['status'], MessageKey> = {
  running: '工作流运行中', completed: '工作流已完成', failed: '工作流失败', stopped: '工作流已停止',
};

function escapeHtml(value: unknown) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]!);
}

export function exportWorkflowReport(name: string, run: WorkflowRun, language: Language, charts: HTMLElement | null) {
  downloadFile(`zeloc-report-${run.started}.html`, workflowReportHtml(name,run,language,charts), 'text/html;charset=utf-8');
}

type Pair = [number,number];

// 后台运行没有挂载图表，直接从归档点绘制矢量图，保留每个节点的单位和采样顺序。
function archivedFigures(run:WorkflowRun,language:Language) {
  const series=new Map<string,{label:string;log:boolean;points:Pair[]}>();
  const add=(node:string,label:string,x:number,y:number,log=false)=>{
    if (!Number.isFinite(x) || !Number.isFinite(y) || (log && x<=0)) return;
    const key=JSON.stringify([node,label]);
    if (!series.has(key)) series.set(key,{label:label+' · '+(run.nodeDetails?.[node]?.title||node),log,points:[]});
    series.get(key)!.points.push([x,y]);
  };
  for (const p of run.points) {
    if (p.kind==='iv') add(p.node,'I (A) / U (V)',p.voltage,p.current);
    if (p.kind==='bode') {
      add(p.node,translate(language,'增益')+' (dB) / f (Hz)',p.frequency,p.gain,true);
      add(p.node,'φ (°) / f (Hz)',p.frequency,p.phase,true);
    }
    if (p.kind==='reading') add(p.node,p.unit+(p.indexed?' / #':' / t (s)'),p.seconds,p.value);
    if (p.kind==='voltage') add(p.node,'V / t (s)',p.seconds,p.voltage);
  }
  const fmt=(v:number)=>String(Number(v.toPrecision(5)));
  return Array.from(series.values(),({label,log,points})=>{
    let left=Infinity,right=-Infinity,bottom=Infinity,top=-Infinity;
    const scale=(v:number)=>log?Math.log10(v):v;
    for(const [x,y] of points) {
      left=Math.min(left,scale(x));right=Math.max(right,scale(x));
      bottom=Math.min(bottom,y);top=Math.max(top,y);
    }
    const position=([x,y]:Pair)=>[
      left===right?315:90+450*(scale(x)-left)/(right-left),
      bottom===top?125:222-194*(y-bottom)/(top-bottom),
    ].map(v=>v.toFixed(2)).join(',');
    const grid=Array.from({length:5},(_,i)=>{
      const x=90+i*112.5,y=222-i*48.5;
      const tick=left+i*(right-left)/4;
      return `<path d="M${x} 28V222M90 ${y}H540" stroke="currentColor" opacity=".18"/>
        ${left!==right || i===2? `<text x="${x}" y="247" text-anchor="middle">${fmt(log?10**tick:tick)}</text>`:''}
        ${bottom!==top || i===2? `<text x="81" y="${y+4}" text-anchor="end">${fmt(bottom+i*(top-bottom)/4)}</text>`:''}`;
    }).join('');
    const path=points.map(position).join(' ');
    return `<figure><figcaption>${escapeHtml(label)}</figcaption><svg viewBox="0 0 600 266" role="img" aria-label="${escapeHtml(label)}" fill="currentColor">
      ${grid}<polyline points="${path}" stroke="LinkText" stroke-width="2.5" fill="none"/>
      ${points.length<=200?points.map(p=>`<circle transform="translate(${position(p)})" r="3" fill="LinkText"/>`).join(''):''}</svg></figure>`;
  }).join('');
}

export function workflowReportHtml(name:string,run:WorkflowRun,language:Language,charts:HTMLElement|null=null) {
  const t = (key: MessageKey) => escapeHtml(translate(language, key));
  const bandwidth = estimateCutoffHz(run,true);
  const cutoff = estimateCutoffHz(run);
  const elapsed = run.finished === undefined ? undefined : Math.max(0, run.finished - run.started) / 1000;
  const instruments = new Set(run.instruments ?? run.points.filter(point => {
    const step = run.nodeDetails?.[point.node];
    return !step || !!step.parameters.device;
  }).map(({ device }) => device));
  const steps = Object.entries(run.nodeDetails ?? {}).map(([id, detail]) => {
    const timing = run.timings?.[id];
    const values = Object.entries(detail.parameters).filter(([, value]) => value !== '' && value !== null)
      .map(([key, value]) => `<div>${escapeHtml(key)} = ${escapeHtml(value)}</div>`).join('');
    const failure = detail.failure ? translate(language, detail.failure.key, detail.failure.values) : '';
    return `<tr><th>${escapeHtml(detail.title || translate(language, detail.label))}</th><td>${values || '—'}</td>
      <td>${escapeHtml(detail.input || '—')}</td><td>${escapeHtml([detail.output, detail.reply, failure].filter(Boolean).join(' · ') || '—')}</td>
      <td>${timing ? `${timing.count} × · ${timing.totalMs.toFixed(1)} ms` : '—'}</td></tr>`;
  }).join('');
  const images = [...(charts?.querySelectorAll<HTMLCanvasElement>('.workflow-chart canvas') ?? [])].map((canvas) => {
    const label = escapeHtml(canvas.getAttribute('aria-label'));
    const preview = document.createElement('canvas');
    preview.width = canvas.width;
    preview.height = canvas.height;
    const ink = preview.getContext('2d');
    if (!ink) return '';
    ink.fillStyle = getComputedStyle(canvas.closest('.workflow-chart')!).backgroundColor;
    ink.fillRect(0, 0, preview.width, preview.height);
    ink.drawImage(canvas, 0, 0);
    return `<figure><figcaption>${label}</figcaption><img src="${preview.toDataURL('image/png')}" alt="${label}"></figure>`;
  }).join('');
  const log = run.log.slice(-12).map(({ at, text, detail }) => `<li><time>${escapeHtml(new Date(at).toLocaleTimeString(language))}</time>
    ${escapeHtml(typeof text === 'string' ? text : translate(language, text.key, text.values))} ${escapeHtml(detail)}</li>`).join('');
  const title = escapeHtml(name);
  const figures=images || archivedFigures(run,language);
  const states=run.outputStates?.map(o=>`<li>${escapeHtml(o.model)} · ${escapeHtml(o.channel)} · ${o.state==='unknown'?t('输出状态未知'):escapeHtml(o.state.toUpperCase())}
    ${o.confirmed && o.confirmedAt?` · ${t('上次确认')} ${escapeHtml(o.confirmed)} · ${escapeHtml(new Date(o.confirmedAt).toLocaleString(language))}`:''}</li>`).join('');
  const issues=run.diagnostics?.map(d=>`<li>${escapeHtml(d.node || d.stage)} · ${escapeHtml(d.detail)} · ${escapeHtml(translate(language,d.hint.key,d.hint.values))}</li>`).join('');
  const typography = charts?.ownerDocument.createElement('div').style;
  if (charts && typography) typography.fontFamily = getComputedStyle(charts).fontFamily;
  return `<!doctype html><html lang="${language}"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>:root{color-scheme:light dark;--report-line:color-mix(in srgb, CanvasText 23%, Canvas);
--report-muted:color-mix(in srgb, CanvasText 73%, Canvas);--report-table-head:color-mix(in srgb, CanvasText 8%, Canvas)}
body{font-size:14px;line-height:1.55;color:CanvasText;background:Canvas;margin:32px auto;padding:0 18px;max-width:1000px}
h1{font-size:26px;margin:0;overflow-wrap:anywhere}h2{font-size:16px;margin:20px 0 8px}
header{border-bottom:2px solid var(--report-line);padding-bottom:12px;overflow-wrap:anywhere}
small,time{color:var(--report-muted)}table{border-collapse:collapse;width:100%;table-layout:fixed}
th,td{border:1px solid var(--report-line);padding:6px;text-align:left;vertical-align:top;overflow-wrap:anywhere}
td{white-space:pre-wrap}thead th{background:var(--report-table-head)}
main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:12px}
figure{margin:0;break-inside:avoid;min-width:0}img,svg{display:block;width:100%;height:auto}figcaption{font-weight:600}li{overflow-wrap:anywhere}
@media print{:root{color-scheme:light}body{max-width:none;margin:0}tr{break-inside:avoid}}</style>
<body style="${escapeHtml(typography?.cssText)}">
<header><small>Zeloc I&amp;M Studio · ${t('工作流报告')}</small><h1>${title}</h1>
<div>${t(run.physical === undefined ? '来源未知' : run.physical ? '实机运行' : '模拟环境')} · ${t(runStateLabels[run.status])} · ${escapeHtml(new Date(run.started).toLocaleString(language))}${elapsed === undefined ? '' : ` · ${elapsed.toFixed(2)} s`}</div>
<div>${t('样本数')} ${run.points.length} · ${t('失败节点')} ${Object.values(run.nodeDetails ?? {}).filter(({ failure }) => failure).length || run.failedChecks.length}
${bandwidth === null ? '' : ` · ${t('相对首点带宽')} ${bandwidth.toPrecision(5)} Hz`}
${cutoff === null ? '' : ` · ${t('绝对 −3.01 dB 交点')} ${cutoff.toPrecision(5)} Hz`}</div>
${instruments.size ? `<div>${t('仪器')} · ${escapeHtml([...instruments].join(' / '))}</div>` : ''}</header>
${run.cleanupFailed?`<strong>${t('实机收尾失败，请立即在仪器上核对输出和采集状态。')}</strong>`:''}
${states?`<h2>${t('输出回读')}</h2><ul>${states}</ul>`:''}
${issues?`<h2>${t('执行异常')}</h2><ul>${issues}</ul>`:''}
${figures ? `<h2>${t('运行结果')}</h2><main>${figures}</main>` : ''}
${steps ? `<h2>${t('节点执行详情')}</h2><table><thead><tr><th>${t('节点')}</th><th>${t('参数')}</th><th>${t('数据输入')}</th>
<th>${t('数据输出')}</th><th>${t('耗时')}</th></tr></thead><tbody>${steps}</tbody></table>` : ''}
${log ? `<h2>${t('运行日志')}</h2><ul>${log}</ul>` : ''}</body></html>`;
}
