type Statistics = {
  last?: object;
  count: number;
  minimum: number;
  maximum: number;
  mean: number;
  m2: number;
};

export function emptyMeterStatistics(last?: object): Statistics {
  return { last, count: 0, minimum: Infinity, maximum: -Infinity, mean: 0, m2: 0 };
}

// React 重绘和历史采样可能再次引用当前读数。按对象去重，数值相同的连续两次测量仍分别计数。
export function addMeterReading(previous: Statistics, reading?: object, value?: number): Statistics {
  if (!reading || previous.last === reading) return previous;
  if (value == null || !Number.isFinite(value)) return { ...previous, last: reading };

  // Welford 在线算法。长时间测量只保存汇总量，避免大直流分量下的方差精度损失。
  const count = previous.count + 1;
  const delta = value - previous.mean;
  const mean = previous.mean + delta / count;
  return {
    last: reading, count, mean, m2: previous.m2 + delta * (value - mean),
    minimum: Math.min(previous.minimum, value), maximum: Math.max(previous.maximum, value),
  };
}

export function meterStatisticsSummary({ count, minimum, maximum, mean, m2 }: Statistics) {
  if (!count) return;
  const deviation = Math.sqrt(Math.max(0, m2 / count));
  return { minimum, maximum, mean, deviation, peak: maximum - minimum, rms: Math.hypot(mean, deviation) };
}
