import type { Device } from './model';
import type { PhysicalDeviceStatus, WidgetSample } from './widgetData';
import { physicalDmmReading, scalarSeries } from './widgetData';

export type ScanSetup = {
  meters: string[]; reference: string; known: number; delay: number; count: number; simulation: boolean;
};
export type ScanRound = { time: number; values: number[] };
export type ScanFault = 'mode' | 'missing' | 'changed' | 'reference' | 'duplicate';
export type ScanState = {
  step: number; taken: number; average: number; after: number; through: number; lastUpdate: number;
  steps: string[]; averages: Map<string, number>; setup: ScanSetup; previous: WidgetSample; fault?: ScanFault;
};

export function scanValue(sample: WidgetSample | undefined, id: string, simulation: boolean) {
  if (!sample || Boolean(sample.physical) === simulation) return { fault: 'missing' as const };
  if (sample.physical && !physicalDmmReading(sample, id)) return { fault: 'missing' as const };
  const reading = scalarSeries({ deviceId: id, field: 'measurement' }, [sample]);
  if (reading.label !== '四线电阻') return { fault: 'mode' as const };
  const value = reading.points[0]?.value;
  return typeof value === 'number' && Number.isFinite(value) && reading.unit === 'Ω'
    ? { value } : { fault: 'missing' as const };
}

export function scanConnection(devices: Device[], status?: PhysicalDeviceStatus) {
  return JSON.stringify(devices.map(d => [d.id, d.model, d.address, d.transport, d.iviLogicalName, status?.(d.id).capabilities?.connectionId]));
}

export function scanIssue(devices: Device[], status: PhysicalDeviceStatus | undefined, sample: WidgetSample | undefined,
  simulation: boolean): ScanFault | undefined {
  const seen = new Set<string>();
  for (const device of devices) {
    if (!simulation) {
      const connection = status?.(device.id);
      if (!connection?.connected || !connection.capabilities?.fields.includes('measurement')) return 'changed';
      const addresses = new Set([device.iviLogicalName, device.address].map(raw => raw?.trim().toUpperCase()));
      for (const key of addresses) {
        if (!key) continue;
        if (seen.has(key)) return 'duplicate';
        seen.add(key);
      }
    }
    const result = scanValue(sample, device.id, simulation);
    if (result.fault) return result.fault;
  }
}

export function createScan(setup: ScanSetup, seed: WidgetSample, now: number): ScanState {
  const steps = [...new Set([...(setup.reference ? [setup.reference] : []), ...setup.meters])];
  const start = Math.max(now, seed.reading.time);
  return { step: 0, taken: 0, average: 0, averages: new Map(), setup, steps, previous: seed,
    after: start + setup.delay, through: start, lastUpdate: start };
}

// 只消费已到达的工作台快照。另一台仪器更新时，当前表的同一个读数不参与第二次平均。
export function consumeScan(state: ScanState, history: WidgetSample[]): ScanRound[] {
  const rows: ScanRound[] = [];
  const { setup, steps } = state;
  let start = history.length;
  while (start > 0 && history[start - 1].reading.time > state.through) start--;
  for (let i = start; i < history.length && !state.fault; i++) {
    const sample = history[i];
    const id = steps[state.step];
    const time = sample.reading.time;
    const previous = state.previous;
    state.through = time;
    state.previous = sample;
    if (Boolean(sample.physical) === setup.simulation) { state.fault = 'changed'; break; }
    const current = physicalDmmReading(sample, id);
    if (sample.physical && current && current === physicalDmmReading(previous, id)) continue;
    const { value, fault } = scanValue(sample, id, setup.simulation);
    if (fault || value === undefined) { state.fault = fault ?? 'missing'; break; }
    if (time < state.after) continue;
    state.lastUpdate = time;
    state.average += (value - state.average) / ++state.taken;
    if (state.taken < setup.count) continue;
    state.averages.set(id, state.average);
    state.after = time + setup.delay;
    state.average = 0;
    state.taken = 0;
    if (++state.step < steps.length) continue;
    state.step = 0;
    const ref = state.averages.get(setup.reference);
    if (setup.reference && (!ref || ref <= 0)) { state.fault = 'reference'; break; }
    const factor = ref === undefined ? 1 : setup.known / ref;
    const values = setup.meters.map(meter => state.averages.get(meter)! * factor);
    if (ref !== undefined) values.push(ref);
    if (values.some(v => !Number.isFinite(v))) { state.fault = 'reference'; break; }
    rows.push({ time, values });
    state.averages.clear();
  }
  return rows;
}
