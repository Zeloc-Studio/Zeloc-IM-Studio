import { compileMath, mathDefaults } from './workflowMath';
import type { SamplePoint } from './analysis';
import type { SpectrumWindow } from './spectrum';
import type { WidgetSource } from './workbench';

export const mathOperations = {
  formula: '逐点公式', overlay: '多源同图', fft: 'FFT', difference: '差值 A−B', ratio: '比值 A/B', minimum: '最小值', maximum: '最大值',
  mean: '平均值', span: '峰峰值', rms: '有效值', statistics: '统计',
  average: '移动平均', outliers: '滤除异常值', temperature: '温度补偿', limits: '越限点', aging: '老化率拟合',
  histogram: '直方图', series: '原始数据',
} as const;

export type MathInput = { widgetId: string; channel?: string } | { device: WidgetSource } | { recordId: string; column: number };
export type SampleFormula = { expression: string; parameters: string; unit: string };

// 与工作流 samples 节点使用相同解释器。原始点保留时间与索引，递推只遍历选定的有效样本。
export function sampleFormula(formula: SampleFormula) {
  const { expression, parameters, unit } = formula;
  const program = compileMath({ ...mathDefaults('samples'), expression, parameters, unit });
  let prev = 0;
  return (x: number, i: number, n: number) => {
    prev = program.evaluate({ x, i, n, prev });
    return prev;
  };
}

export type MathSettings = {
  formula?: SampleFormula;
  operation: keyof typeof mathOperations;
  first?: MathInput;
  second?: MathInput;
  third?: MathInput;
  fourth?: MathInput;
  alignment?: 'auto' | 'elapsed' | 'index';
  independentScale?: boolean;
  hiddenChannels?: number[];
  size?: number;
  window?: SpectrumWindow;
  removeDc?: boolean;
  maximumHz?: string;
  width?: number;
  lower?: string;
  upper?: string;
  referenceTemperature?: number;
  temperatureCoefficient?: number;
  temperatureShift?: number;
  from?: string;
  to?: string;
  filter?: 'average' | 'outliers' | 'temperature';
  temperature?: MathInput;
};

export function producesMathSeries(operation?: MathSettings['operation']) {
  return operation === 'formula' || operation === 'difference' || operation === 'ratio' || operation === 'average'
    || operation === 'outliers' || operation === 'temperature' || operation === 'series';
}

export type MathSeries = {
  environment?: import('./recordEnvironment').RecordEnvironment;
  unit: string;
  points: SamplePoint[];
  timestamps?: number[];
  intervalSeconds?: number;
  captureTime?: number;
  archived?: boolean;
  elapsed?: boolean;
  triggerOffset?: number;
};

export function waveformMathSeries(samples: Float64Array, scale: number, captureTime?: number): MathSeries {
  const intervalSeconds = 10 * scale / 1000 / Math.max(1, samples.length - 1);
  return waveSeries(samples, intervalSeconds, captureTime, -5 * scale / 1000);
}

// 实机返回了抽取后的采样间隔，但不一定包含触发位置。仅在设备提供时间原点时按触发时间对齐。
export function physicalWaveSeries(samples: Float64Array, intervalSeconds: number, captureTime: number, originSeconds?: number): MathSeries {
  return waveSeries(samples, intervalSeconds, captureTime, originSeconds);
}

function waveSeries(samples: Float64Array, intervalSeconds: number, captureTime?: number, originSeconds?: number): MathSeries {
  const points = Array.from(samples, (value, index) => ({ index: index + 1, x: (originSeconds ?? 0) + index * intervalSeconds, value }));
  return { unit: 'V', points, intervalSeconds, captureTime, triggerOffset: originSeconds };
}

export function pairMathSeries(first: MathSeries, second: MathSeries, calculate: (left: number, right: number) => number, shift = 0) {
  if (!!first.timestamps !== !!second.timestamps || first.intervalSeconds !== second.intervalSeconds) return;
  if (first.captureTime !== second.captureTime || first.triggerOffset !== second.triggerOffset) return;
  const key = (series: MathSeries, point: SamplePoint) => series.timestamps ? series.timestamps[point.index - 1] : point.index;
  const secondValues = new Map(second.points.map((point) => [point.index, point.value]));
  const secondIndices = second.timestamps && first.timestamps !== second.timestamps
    ? new Map(second.timestamps.map((time, index) => [time, index + 1])) : undefined;
  return first.points.flatMap((point) => {
    const sampleKey = key(first, point);
    const matchedIndex = secondIndices ? secondIndices.get(sampleKey) : point.index;
    const other = matchedIndex === undefined ? undefined : secondValues.get(matchedIndex + shift);
    const value = other === undefined ? NaN : calculate(point.value, other);
    return Number.isFinite(sampleKey) && Number.isFinite(value) ? [{ ...point, value }] : [];
  });
}

export function timedMathPoints({ points, timestamps }: MathSeries) {
  if (!timestamps || !points.length) return points;
  const firstTime = timestamps[points[0].index - 1];
  return points.map((point) => ({ ...point, x: (timestamps[point.index - 1] - firstTime) / 1000 }));
}
