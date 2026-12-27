import type { MessageKey } from './i18n';
import { workflowRecordFrames } from './records';
import type { LabRecord, RecordTable } from './records';
import type { RunPoint, WorkflowRun } from './workflowRunner';

export type RecordDataset = { id: string; name: string; source?: string; series?: boolean; read: () => RecordTable };

export function recordDatasets(record: LabRecord, t: (key: MessageKey) => string): RecordDataset[] {
  if (record.kind === 'run') return workflowDatasets(record.run, t);
  if (record.kind === 'table') return [{ id: record.id, name: record.name, read: () => ({ ...record.table, name: record.name }) }];
  return [];
}

export function readingName(run: WorkflowRun, point: RunPoint, t: (key: MessageKey) => string) {
  const detail = run.nodeDetails?.[point.node];
  if (!detail?.title && point.kind === 'reading' && ['统计计算','双输入运算','循环汇总','读取记录','滤波'].includes(detail?.label ?? '')) {
    return t(point.device as MessageKey) ?? point.device;
  }
  return point.device;
}

export function workflowDatasets(run: WorkflowRun, t: (key: MessageKey) => string, previewLimit?: number): RecordDataset[] {
  const grouped = new Map<string, RunPoint[]>();
  for (const point of run.points) {
    const id = JSON.stringify([point.node, point.kind]);
    const points = grouped.get(id);
    if (points) points.push(point);
    else grouped.set(id, [point]);
  }

  if (previewLimit) {
    for (const [key, points] of grouped) if (points.length > previewLimit) grouped.set(key, points.slice(-previewLimit));
  }
  const datasets = [...grouped].map(([id, points]): RecordDataset => {
    const first = points[0];
    if (first.kind === 'iv') {
      const name = first.device + ' · ' + t('IV 曲线');
      return { id, name, read: () => ({ name, columns: [t('电压'), t('电流')], units: ['V', 'A'], xColumn: 0,
        rows: points.flatMap((point) => point.kind === 'iv' ? [[point.voltage, point.current]] : []) }) };
    }
    const name = readingName(run, first, t) + ' · ' + (first.kind === 'bode' ? t('增益') + ' / ' + t('相位') : t(first.kind === 'voltage' ? '电压趋势' : '读数趋势'));
    if (first.kind === 'reading') {
      const readings = points.filter((point) => point.kind === 'reading');
      return { id, name, source: first.node, series: true, read: () => ({ name, columns: [t('读数')], units: [first.unit],
        rows: readings.map(({ value }) => [value]), offsetsSeconds: first.indexed ? undefined : readings.map(({ seconds }) => seconds) }) };
    }
    return { id, name, source: first.node, series: first.kind === 'voltage', read: () => first.kind === 'voltage'
      ? { name, columns: [t('电压')], units: ['V'],
        rows: points.map((point) => [point.kind === 'voltage' ? point.voltage : null]),
        offsetsSeconds: points.map((point) => point.kind === 'voltage' ? point.seconds : 0) }
      : { name, columns: [t('频率'), t('增益'), t('相位')], units: ['Hz', 'dB', '°'], xColumn: 0,
        rows: points.flatMap((point) => point.kind === 'bode' ? [[point.frequency, point.gain, point.phase]] : []) } };
  });

  function waveform(id: string, frame: NonNullable<WorkflowRun['waveforms']>[string], interval: number) {
    const name = [frame.device, t('波形'), frame.frequency + ' Hz', id].join(' · ');
    const length = Math.max(frame.reference.length, frame.response.length);
    return { id: 'frame:' + id, name, read: () => ({ name, columns: [frame.input, frame.output], units: ['V', 'V'],
      rows: Array.from({ length }, (_, index) => [frame.reference[index] ?? null, frame.response[index] ?? null]),
      offsetsSeconds: Array.from({ length }, (_, index) => index * interval),
      waveformScale: length > 1 ? (length - 1) * interval * 100 : undefined }) };
  }

  if (!previewLimit) for (const { id, frame, interval } of workflowRecordFrames(run)) datasets.push(waveform(id, frame, interval));
  for (const [id, spectrum] of Object.entries(run.spectra ?? {})) {
    if (!spectrum.bins.length) continue;
    const name = [t('频谱预览'), spectrum.channel, spectrum.captureId].filter(Boolean).join(' · ');
    datasets.push({ id: 'fft:' + id, name, read: () => ({ name, columns: [t('频率'), t('幅值')], units: ['Hz', spectrum.unit ?? 'V'], xColumn: 0,
      rows: (previewLimit ? spectrum.bins.slice(0, previewLimit) : spectrum.bins).map(({ x, value }) => [x, value]) }) });
  }
  for (const [id, trace] of Object.entries(run.published ?? {})) {
    const name = trace.name || run.nodeDetails?.[trace.source]?.title || t('工作流数据') + ' · ' + trace.source;
    datasets.push({ id: 'published:' + id, name, read: () => ({ name, columns: [name], units: [trace.unit],
      rows: trace.y.map(y => [y]), offsetsSeconds: trace.xUnit === 's' ? trace.x : undefined }) });
  }
  return datasets;
}
