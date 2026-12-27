import { useMemo, useState } from 'react';
import { useAppearance, workflowCss } from './appearance';
import { useLanguage } from './i18n';
import type { Workflow } from './workflow';
import type { WorkflowRun } from './workflowRunner';
import { WorkflowChart } from './WorkflowResults';
import { runStateLabels } from './workflowReport';
import { workflowDatasets } from './recordDatasets';
import './workflowFeed.css';

// 只订阅执行器快照，不访问仪器会话。没有显式发布节点的旧流程同样可查看 IV 和幅相曲线。
export function WorkflowFeed({ run, flow }: { run: WorkflowRun; flow?: Workflow }) {
  const { t } = useLanguage();
  const appearance = useAppearance();
  const [choice, setChoice] = useState('');
  const series = useMemo(() => {
    const traces = Object.entries(run.published ?? {}).map(([id, v]) => ({
      ...v, id, name: v.name || run.nodeDetails?.[v.source]?.title || t(run.nodeDetails?.[v.source]?.label ?? '工作流数据'),
    }));
    const publishedSamples = new Set(traces.filter(v => !v.logic && v.y.length > 1).map(v => v.source));
    // 使用每个步骤的实际横轴，避免把电压或频率误画成时间。
    for (const dataset of workflowDatasets(run, t, 8192)) {
      if (dataset.id.startsWith('published:') || dataset.id.startsWith('frame:')) continue;
      // 定时采样与其发布节点共享同一条曲线。保留 IV 和幅相的专用横轴。
      if (dataset.source && publishedSamples.has(dataset.source) && dataset.series) continue;
      const table = dataset.read();
      for (const [i, column] of table.columns.entries()) {
        if (i === table.xColumn) continue;
        const x: number[] = [], y: number[] = [];
        table.rows.forEach((row, index) => {
          const axis = table.xColumn === undefined ? table.offsetsSeconds?.[index] ?? index + 1 : row[table.xColumn];
          if (axis !== null && row[i] !== null) { x.push(axis); y.push(row[i]!); }
        });
        traces.push({ id: dataset.id + ':' + i, source: dataset.id, name: dataset.name + ' · ' + column,
          unit: table.units?.[i] ?? '', xUnit: table.xColumn !== undefined ? table.units?.[table.xColumn] ?? '' : table.offsetsSeconds ? 's' : '#', x, y });
      }
    }
    return traces.filter(v => v.y.length);
  }, [run, t]);
  const selected = series.find(v => v.id === choice) ?? series[0];
  if (!selected) return null;
  const last = selected.y.at(-1)!;
  const title = flow?.name || t(flow?.template ?? '工作流数据');
  return <details className="panel workflow-feed" open={!!run.published || run.status === 'running'} style={workflowCss(appearance)}>
    <summary>{t('工作流预览')} · {title} · {t(runStateLabels[run.status])}</summary>
    <div className="workflow-feed-tools">
      <select aria-label={t('工作流数据')} value={selected.id} onChange={e => setChoice(e.target.value)}>
        {series.map((v, i) => <option key={v.id} value={v.id}>{i+1} · {v.name}</option>)}
      </select>
      <strong className="mono">{selected.logic ? t(last ? '通过' : '失败') : Number(last.toPrecision(8)) + ' ' + selected.unit}</strong>
    </div>
    {selected.y.length > 1 && <WorkflowChart title={selected.name} xUnit={selected.xUnit} unit={selected.unit}
      points={selected.y.map((y,i) => ({ x: selected.x[i], y }))} />}
  </details>;
}
