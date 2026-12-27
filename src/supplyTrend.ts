import type { SampleTable } from './analysis';
import { physicalSupplyReading, type WidgetSample } from './widgetData';
import { channelSetting } from './instrumentSettings';
import { supplyValues } from './simulatedControls';

export const supplyFields = ['voltage', 'current', 'power'] as const;

// 实机的多台仪器可能交替刷新。相同对象表示该通道尚未更新，不能把其他通道的
// 时间戳当作本通道采样，尤其不能混用两次采样的电压和电流计算功率。
export function supplySample(sample: WidgetSample | undefined, id: string, channel: string) {
  if (!sample) return;
  const values = sample.physical
    ? physicalSupplyReading(sample, id)?.channels[channel]
    : supplyValues(sample.reading.current, channelSetting(sample.settings, id, channel));
  if (!values) return;
  const voltage = Number.isFinite(values.voltage) ? values.voltage : null;
  const current = Number.isFinite(values.current) ? values.current : null;
  const power = voltage === null || current === null ? null : voltage * current;
  return { reading: sample.physical ? values : sample.reading, row: [voltage, current, Number.isFinite(power) ? power : null] };
}

export function supplyTrend(samples: WidgetSample[], id: string, channel: string, name: string, columns: string[]): SampleTable {
  const physical = !!samples.at(-1)?.physical;
  const timestamps: number[] = [];
  const rows: SampleTable['rows'] = [];
  let newer: ReturnType<typeof supplySample>;
  for (let i = samples.length - 1; i >= 0; --i) {
    const sample = samples[i];
    if (!!sample.physical !== physical) break;
    const point = supplySample(sample, id, channel);
    // 设备断开后只取本次连接的连续样本。通道刚出现时不借用其他通道的数据。
    if (!point) break;
    if (point.reading === newer?.reading) {
      timestamps[timestamps.length - 1] = sample.reading.time;
      continue;
    }
    timestamps.push(sample.reading.time);
    rows.push(point.row);
    newer = point;
  }
  return { name, columns, units: ['V','A','W'], timestamps: timestamps.reverse(), rows: rows.reverse(),
    environment: physical ? 'physical' : 'simulation' };
}
