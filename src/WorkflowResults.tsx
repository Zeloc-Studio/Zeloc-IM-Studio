import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { useAppearance } from './appearance';
import { useLanguage } from './i18n';
import { downloadFile } from './model';
import type { RunNodeDetails, RunPoint, WorkflowRun } from './workflowRunner';
import { exportWorkflowReport, runStateLabels } from './workflowReport';
import { readingName } from './recordDatasets';
import { estimateCutoffHz, workflowCsv } from './workflowData';
import { csvField } from './analysis';
import { chartFont, drawHorizontalTickLabels } from './chartPresentation';

type Point = { x: number; y: number };

export function WorkflowChart({ points, title, xUnit, unit, logarithmic = false, phase = false, peak }: {
  points: Point[]; title: string; xUnit: string; unit: string; logarithmic?: boolean; phase?: boolean; peak?: Point;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const appearance = useAppearance();
  const values = useMemo(() => points.filter(({ x, y }) => Number.isFinite(x) && Number.isFinite(y) && (!logarithmic || x > 0)),
    [points, logarithmic]);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    function draw() {
      if (!canvas || !ctx) return;
      const { clientWidth: width, clientHeight: height } = canvas;
      if (width < 90 || height < 60) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const colors = getComputedStyle(canvas);
      const color = (token: string) => colors.getPropertyValue(token).trim();
      const left = Math.min(61, width * 0.38);
      const right = width - 14;
      const top = 15;
      const bottom = height - 28;
      const transform = logarithmic ? Math.log10 : (value: number) => value;
      let xMin = Infinity;
      let lastX = -Infinity;
      let lowestY = Infinity;
      let highestY = -Infinity;
      for (const point of values) {
        const value = transform(point.x);
        xMin = Math.min(xMin, value);
        lastX = Math.max(lastX, value);
        lowestY = Math.min(lowestY, point.y);
        highestY = Math.max(highestY, point.y);
      }
      const xMax = lastX === xMin ? xMin + (logarithmic ? 0.01 : 1) : lastX;
      const margin = (highestY - lowestY) * 0.12 || Math.max(Math.abs(lowestY) * 0.05, logarithmic ? 0.4 : 1e-12);
      const yMin = lowestY - margin;
      const yMax = highestY + margin;
      const x = (value: number) => left + (value - xMin) / (xMax - xMin) * (right - left);
      const y = (value: number) => bottom - (value - yMin) / (yMax - yMin) * (bottom - top);
      ctx.font = chartFont(colors, 10);
      ctx.textBaseline = 'middle';
      const grid = (x1: number, y1: number, x2: number, y2: number) => {
        ctx.strokeStyle = color('--workflow-grid');
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      };
      for (let tick = 0; tick <= 4; tick++) {
        const yv = yMin + (yMax - yMin) * tick / 4;
        const yp = y(yv);
        grid(left, yp, right, yp);
        ctx.fillStyle = color('--workflow-muted');
        ctx.textAlign = 'right';
        const label = Math.abs(yv) >= 0.001 && Math.abs(yv) < 10000
          ? Number(yv.toPrecision(4)).toString() : yv.toExponential(1);
        ctx.fillText(yv === 0 ? '0' : label, left - 7, yp, left - 11);
      }
      const ticks: { x: number; text: string }[] = [];
      const intervals = Math.max(1, Math.min(4, Math.floor((right - left) / 45)));
      for (let tick = 0; tick <= intervals; tick++) {
        const xv = xMin + (xMax - xMin) * tick / intervals;
        const xp = x(xv);
        grid(xp, top, xp, bottom);
        const value = logarithmic ? 10 ** xv : xv;
        const text = logarithmic && value >= 1000 ? Number((value / 1000).toPrecision(3)) + 'k' : Number(value.toPrecision(3));
        ticks.push({ x: xp, text: String(text) });
      }
      drawHorizontalTickLabels(ctx, ticks, bottom + 8, width);
      ctx.strokeStyle = color(phase ? '--workflow-trace-secondary' : '--workflow-trace');
      ctx.fillStyle = ctx.strokeStyle;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      values.forEach((point, index) => {
        const px = x(transform(point.x));
        const py = y(point.y);
        if (index === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      for (const point of values) {
        ctx.fillRect(x(transform(point.x)) - 1.5, y(point.y) - 1.5, 3, 3);
      }
      if (peak && Number.isFinite(peak.x) && Number.isFinite(peak.y) && (!logarithmic || peak.x > 0)) {
        ctx.strokeStyle = color('--workflow-running');
        ctx.beginPath();
        ctx.arc(x(transform(peak.x)), y(peak.y), 4.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    draw();
    let mounted = true;
    void document.fonts.ready.then(() => { if (mounted) draw(); });
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => { mounted = false; observer.disconnect(); };
  }, [values, appearance, logarithmic, phase, peak]);

  if (!values.length) return null;
  return <div className="workflow-chart">
    <div><strong>{title}</strong><span className="mono">{unit} / {xUnit}</span></div>
    <canvas ref={ref} role="img" aria-label={title + ' (' + unit + ' / ' + xUnit + ')'} />
  </div>;
}

function exportRun(run: WorkflowRun) {
  downloadFile('labdeck-workflow-' + run.started + '.csv', '\uFEFF' + workflowCsv(run), 'text/csv;charset=utf-8');
}

export function WorkflowNodeResult({ detail }: { detail: RunNodeDetails }) {
  const { t, localized } = useLanguage();
  return <div className="workflow-node-result">
    {detail.input !== undefined && <p>{t('数据输入')} <code>{detail.input}</code></p>}
    {detail.output !== undefined && <p>{t('数据输出')} <code>{detail.output}</code></p>}
    {detail.reply !== undefined && <p>{t('仪器应答')} <code>{detail.reply}</code></p>}
    {detail.failure && <p className="form-error">{localized(detail.failure)}</p>}
  </div>;
}

export const WorkflowResults = memo(function WorkflowResults({ run, name, save, captureNode, locateNode }: {
  run?: WorkflowRun; name?: string; save?: () => void; captureNode?: string; locateNode?: (id: string) => void;
}) {
  const { t, language, localized } = useLanguage();
  const resultPanel = useRef<HTMLElement>(null);
  const [capture, setCapture] = useState('');
  const bandwidth = run ? estimateCutoffHz(run,true) : null;
  const cutoff = run ? estimateCutoffHz(run) : null;
  const grouped = new Map<string, RunPoint[]>();
  for (const point of run?.points ?? []) {
    const points = grouped.get(point.node);
    if (points) points.push(point);
    else grouped.set(point.node, [point]);
  }
  const captured = Object.entries(run?.captures ?? {}).filter(([, frame]) => !captureNode || frame.node === captureNode);
  const chosen = captured.find(([id]) => id === capture) ?? captured.at(-1);
  const frame = chosen?.[1];

  return <section className="panel workflow-results" ref={resultPanel}>
    <div className="workflow-results-head">
      {run && <strong>{t(run.physical === undefined ? '来源未知' : run.physical ? '实机运行' : '模拟环境')}</strong>}
      <span className="workflow-run-state" role="status" data-status={run?.status}>{t(run?.paused ? '已暂停，等待执行节点。' : run ? runStateLabels[run.status] : '暂无结果')}</span>
      {bandwidth !== null && <span className="mono">{t('相对首点带宽')}{' · '}{Number(bandwidth.toPrecision(5))} Hz</span>}
      {cutoff !== null && <span className="mono">{t('绝对 −3.01 dB 交点')}{' · '}{Number(cutoff.toPrecision(5))} Hz</span>}
      {save && <button type="button" className="button" onClick={save}>{t('保存到记录')}</button>}
      <button type="button" className="button" disabled={!run?.points.length} onClick={() => { if (run) exportRun(run); }}>
        <Download size={14} />{t('导出 CSV')}
      </button>
      {run && run.status !== 'running' && <button type="button" className="button"
        onClick={() => exportWorkflowReport(name ?? t('工作流报告'), run, language, resultPanel.current)}><Download size={14} />{t('导出报告 HTML')}</button>}
    </div>
    {run && <>
      {run.log.some(item => item.text.key === '已超出暂停时间，工作流已停止。') && <p role="status">{t('已超出暂停时间，工作流已停止。')}</p>}
      {run.cleanupFailed && <p className="form-error" role="alert">{t('实机收尾失败，请立即在仪器上核对输出和采集状态。')}</p>}
      {run.outputStates?.map(row => (
        <div key={JSON.stringify([row.device, row.channel])} className={row.state === 'unknown' || (row.state === 'on' && run.finished) ? 'form-error' : 'muted'}>
          {row.model} · {row.channel} · {t('输出回读')} · {row.state === 'unknown' ? t('输出状态未知') : row.state.toUpperCase()}
          {row.confirmedAt !== undefined && <span> · {t('上次确认')} {row.state === 'unknown' ? row.confirmed?.toUpperCase() : null} {new Date(row.confirmedAt).toLocaleTimeString(language)}</span>}
        </div>
      ))}
      {run.diagnostics?.map((issue, index) => (
        <div key={index} className="workflow-data-group">
          <strong>{t(issue.stage === 'prepare' ? '实机准备' : issue.stage === 'execute' ? '执行异常' : '收尾异常')}</strong>
          {issue.node && locateNode && <button type="button" className="text-button" onClick={() => locateNode(issue.node!)}>{t('定位节点')}</button>}
          <p>{localized(issue.hint)}</p>
          <div className="muted">{issue.detail}</div>
        </div>
      ))}
      {!run.diagnostics?.length && run.physical && run.status === 'failed' && run.log.filter(entry => entry.text.key === '实机运行失败' ||
        entry.text.key === '实机收尾失败，请立即在仪器上核对输出和采集状态。').map((entry, index) =>
          <p key={index} className="form-error">{entry.detail}</p>)}
      {run.instruments?.map((instrument, i) => <div className="muted" key={i}>{instrument}</div>)}
      {Object.entries(run.nodeDetails ?? {}).filter(([, detail]) => detail.failure).map(([id, detail]) => (
        <div className="workflow-data-group" key={'failure:' + id}>
          <strong>{t('失败节点')} · {detail.title ?? t(detail.label)}</strong>
          <WorkflowNodeResult detail={detail} />
          {locateNode && <button type="button" className="text-button" onClick={() => locateNode(id)}>{t('定位节点')}</button>}
        </div>
      ))}
      {[...grouped].map(([id, points]) => {
        const first = points[0];
        const last = points.at(-1)!;
        const trend = points.filter((point) => point.kind === 'voltage');
        const iv = points.filter((point) => point.kind === 'iv');
        const readings = points.filter((point) => point.kind === 'reading');
        const bode = points.filter((point) => point.kind === 'bode');
        return <div data-result={first.kind} key={id} className="workflow-data-group">
          <p className="workflow-data-summary"><strong>{readingName(run, first, t)}</strong> · {t('{count} 个采样点', { count: points.length })}
            <span className="mono">{last.kind === 'voltage' ? last.voltage.toFixed(5) + ' V'
              : last.kind === 'iv' ? Number(last.voltage.toPrecision(6)) + ' V · ' + Number(last.current.toPrecision(6)) + ' A'
              : last.kind === 'reading' ? Number(last.value.toPrecision(7)) + ' ' + last.unit
              : Math.round(last.frequency) + ' Hz · ' + last.gain.toFixed(2) + ' dB · ' + last.phase.toFixed(2) + '°'}</span>
          </p>
          <div className="workflow-charts">
            {iv.length > 0 && <WorkflowChart title={t('IV 曲线')} points={iv.map(({ voltage, current }) => ({ x: voltage, y: current }))} xUnit="V" unit="A" />}
            {trend.length > 0 && <WorkflowChart title={t('电压趋势')} points={trend.map((point) => ({ x: point.seconds, y: point.voltage }))} xUnit="s" unit="V" />}
            {readings.length > 0 && <WorkflowChart title={t('读数趋势')} points={readings.map(({ seconds, value, indexed }, i) => ({ x: indexed ? i + 1 : seconds, y: value }))} xUnit={readings[0].indexed ? '#' : 's'} unit={readings[0].unit} />}
            {bode.length > 0 && <>
              <WorkflowChart title={t('增益')} points={bode.map((point) => ({ x: point.frequency, y: point.gain }))} xUnit="Hz" unit="dB" logarithmic />
              <WorkflowChart title={t('相位')} points={bode.map((point) => ({ x: point.frequency, y: point.phase }))} xUnit="Hz" unit="°" logarithmic phase />
            </>}
          </div>
          {bode.some(({ captureId }) => !!captureId) && <label className="workflow-result-select">{t('按频点查看波形')}
            <select value={bode.some((point) => point.captureId === chosen?.[0]) ? chosen?.[0] : ''}
              onChange={(event) => setCapture(event.target.value)}>
              <option value="" disabled>{t('选择采集帧')}</option>
              {bode.flatMap(({ captureId, frequency, gain, phase }, index) => captureId && (!captureNode || run.captures?.[captureId]?.node === captureNode)
                ? [<option key={index} value={captureId}>{frequency.toPrecision(5)} Hz · {gain.toFixed(2)} dB · {phase.toFixed(2)}°</option>] : [])}
            </select>
          </label>}
        </div>;
      })}
      {frame && <div className="workflow-data-group">
        <label className="workflow-result-select">{t('选择采集帧')}<select value={chosen?.[0]} onChange={(event) => setCapture(event.target.value)}>
          {captured.map(([id, item]) => <option key={id} value={id}>{item.device} · {item.frequency.toPrecision(5)} Hz · #{id}</option>)}
        </select></label>
        <p className="workflow-data-summary mono">{frame.input}/{frame.output} · {frame.reference.length} pts · Δt {(frame.intervalSeconds * 1e6).toPrecision(5)} µs</p>
        <button type="button" className="button" onClick={() => {
          const rows = [['time_s', frame.input + '_V', frame.output + '_V'], ...frame.reference.map((value, index) =>
            [index * frame.intervalSeconds, value, frame.response[index] ?? ''])];
          downloadFile('labdeck-capture-' + chosen?.[0] + '.csv', '\uFEFF' + rows.map((row) => row.map(csvField).join(',')).join('\n'), 'text/csv;charset=utf-8');
        }}><Download size={14} />{t('导出波形 CSV')}</button>
        <div className="workflow-charts">
          <WorkflowChart title={frame.input + ' · ' + t('输入参考通道')} points={frame.reference.map((y, index) =>
            ({ x: index * frame.intervalSeconds * 1000, y }))} unit="V" xUnit="ms" />
          <WorkflowChart title={frame.output + ' · ' + t('响应通道')} points={frame.response.map((y, index) =>
            ({ x: index * frame.intervalSeconds * 1000, y }))} unit="V" xUnit="ms" phase />
        </div>
      </div>}
      {!captured.length && !captureNode && Object.entries(run.waveforms ?? {}).map(([id, frame]) => <div className="workflow-data-group" key={id}>
        <p className="workflow-data-summary"><strong>{frame.device} · {t('双通道波形')}</strong>
          <span className="mono">{Number(frame.frequency.toPrecision(6))} Hz</span>
        </p>
        <div className="workflow-charts">
          <WorkflowChart title={frame.input + ' · ' + t('输入参考通道')} points={frame.reference.map((y, index) =>
            ({ x: index * 2000 / (frame.reference.length * frame.frequency), y }))} unit="V" xUnit="ms" />
          <WorkflowChart title={frame.output + ' · ' + t('响应通道')} points={frame.response.map((y, index) =>
            ({ x: index * 2000 / (frame.response.length * frame.frequency), y }))} unit="V" xUnit="ms" phase />
        </div>
      </div>)}
      {Object.entries(run.spectra ?? {}).map(([id, { captureId, channel, bins, unit = 'V' }]) => {
        if (!bins.length) return null;
        const peak = bins.filter(({ x }) => x > 0).reduce((best, bin) => bin.value > best.value ? bin : best, { x: 0, value: 0 });
        return <div className="workflow-data-group" key={id}>
          <p className="workflow-data-summary mono">{t('波形 FFT')} · {channel}
            {peak.x > 0 && <span>{t('峰值频率')} · {peak.x.toPrecision(5)} Hz</span>}
            {captureId && <button type="button" className="text-button" onClick={() => setCapture(captureId)}>{t('查看采集波形')}</button>}
            <button type="button" className="text-button" onClick={() =>
              downloadFile('labdeck-fft-' + id + '.csv', 'frequency_Hz,' + csvField('amplitude_' + unit) + '\n' + bins.map(({ x, value }) => x + ',' + value).join('\n'),
                'text/csv;charset=utf-8')}>{t('导出 CSV')}</button>
          </p>
          <WorkflowChart points={bins.map(({ x, value }) => ({ x, y: value }))} title={t('频谱预览')} xUnit="Hz" unit={unit}
            peak={peak.x > 0 ? { x: peak.x, y: peak.value } : undefined} />
        </div>;
      })}
    </>}
  </section>;
});
