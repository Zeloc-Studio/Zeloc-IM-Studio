import { csvField } from './analysis';
import type { Workflow } from './workflow';
import type { WorkflowRun } from './workflowRunner';

export type AiRun = { runId: string; flow: Workflow; result: WorkflowRun };

export function workflowCsv(run: WorkflowRun, spreadsheetSafe = false) {
  const general = run.points.some(({ kind }) => kind === 'reading');
  const iv = run.points.some(({ kind }) => kind === 'iv');
  const rows = [
    ['type', 'node', 'device', 'elapsed_s', 'voltage_V', 'frequency_Hz', 'gain_dB', 'phase_deg', ...(general ? ['value', 'unit'] : []), ...(iv ? ['current_A'] : [])],
    ...run.points.map((point) => {
      const identity = [point.kind, point.node, point.device];
      const row = [...identity, 'seconds' in point && !(point.kind === 'reading' && point.indexed) ? point.seconds : '', 'voltage' in point ? point.voltage : '',
        ...(point.kind === 'bode' ? [point.frequency, point.gain, point.phase] : ['', '', ''])];
      if (general) row.push(...(point.kind === 'reading' ? [point.value, point.unit] : ['', '']));
      if (iv) row.push(point.kind === 'iv' ? point.current : '');
      return row;
    }),
  ];
  return rows.map((row) => row.map(value => csvField(spreadsheetSafe && typeof value === 'string' && /^\s*[=+@-]/.test(value) ? "'"+value : value)).join(',')).join('\n');
}

// 绝对半功率交点与相对首个测量点的低通带宽使用同一插值算法。没有交点时不外推。
export function fallingHalfPower(points: {frequency:number;gain:number}[], relative:boolean) {
  if (points.length<2 || points.some((p,i)=>!Number.isFinite(p.gain) || !Number.isFinite(p.frequency) ||
    p.frequency<=0 || (i>0 && p.frequency<=points[i-1].frequency))) return null;
  const target = (relative ? points[0].gain : 0) - 10 * Math.log10(2);
  for (let index = 1; index < points.length; index++) {
    const lower = points[index - 1];
    const upper = points[index];
    if (lower.gain < target || upper.gain > target || lower.gain <= upper.gain || lower.frequency >= upper.frequency) continue;
    const fraction = (target - lower.gain) / (upper.gain - lower.gain);
    return lower.frequency * (upper.frequency / lower.frequency) ** fraction;
  }
  return null;
}

export function estimateCutoffHz(run: WorkflowRun, relative=false) {
  if (run.status !== 'completed') return null;
  const points = run.points.filter((point) => point.kind === 'bode');
  if (points.some((point) => point.node !== points[0].node)) return null;
  return fallingHalfPower(points,relative);
}
