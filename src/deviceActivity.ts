import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { deviceChannelCount } from './deviceChannels';
import type { Device } from './model';
import type { PhysicalInstrumentReading } from './widgetData';

// 指示灯按当前档案的模拟数据量估算。波形和终端收发另行累计。
export function simulatedValueCount(device: Device) {
  if (device.kind === 'dmm') return 1;
  if (device.kind === 'supply' || device.kind === 'generator') return 2 * deviceChannelCount(device);
  return 0;
}

export const DeviceActivityContext = createContext<(id: string, bytes: number) => void>(() => {});

function physicalValueCount(reading: PhysicalInstrumentReading | undefined) {
  if (!reading) return 0;
  if ('function' in reading) return reading.quality === 'ok' ? 1 : 0;
  if ('generator' in reading || 'ivi' in reading || 'scopePeaks' in reading) return 0; // 设定参数的通信量已计入命令收发。
  return Object.values(reading.channels).reduce((count, channel) =>
    count + Number(typeof channel?.voltage === 'number') + Number(typeof channel?.current === 'number'), 0);
}

export function useDeviceActivity(devices: Device[], sampleTime: number | undefined,
  physical?: Readonly<Record<string, PhysicalInstrumentReading>>) {
  const pending = useRef(new Map<string, number>());
  const lastTick = useRef({ sampleTime, physical, measuredAt: performance.now() });
  const [rates, setRates] = useState<ReadonlyMap<string, number>>(() => new Map());
  const recordBytes = useCallback((id: string, bytes: number) => {
    pending.current.set(id, (pending.current.get(id) ?? 0) + bytes);
  }, []);

  useEffect(() => {
    const previous = lastTick.current;
    if (previous.sampleTime === sampleTime) return;
    const now = performance.now();
    lastTick.current = { sampleTime, physical, measuredAt: now };
    const received = pending.current;
    pending.current = new Map();
    if (sampleTime === undefined) {
      setRates((current) => current.size ? new Map() : current);
      return;
    }
    const seconds = Math.max(0.1, (now - previous.measuredAt) / 1000);
    const decay = Math.exp(-seconds / 1.25);

    // Coalesce waveform frames and command exchanges on the existing acquisition clock.
    setRates((current) => new Map(devices.map(device => {
      const { id } = device;
      const values = physical ? (physical[id] === previous.physical?.[id] ? 0 : physicalValueCount(physical[id]))
        : simulatedValueCount(device);
      const bytes = values * Float64Array.BYTES_PER_ELEMENT + (received.get(id) ?? 0);
      return [id, (current.get(id) ?? 0) * decay + bytes / seconds * (1 - decay)];
    })));
  }, [devices, sampleTime, physical]);

  return { rates, recordBytes };
}

export function useWaveformActivity(id: string, time: number,
  frame: readonly { samples: Float64Array }[] | undefined, channels: readonly boolean[]) {
  const bytes = frame?.reduce((total, { samples }, index) => total + (channels[index] ? samples.byteLength : 0), 0) ?? 0;
  useSampleActivity(id, time, bytes);
}

export function useSampleActivity(id: string | undefined, time: number | undefined, bytes: number) {
  const recordBytes = useContext(DeviceActivityContext);
  const lastSample = useRef<{ id: string; time: number } | null>(null);
  useEffect(() => {
    if (!id || time === undefined || !bytes || (lastSample.current?.id === id && lastSample.current.time === time)) return;
    lastSample.current = { id, time };
    recordBytes(id, bytes);
  }, [id, time, bytes, recordBytes]);
}

export function deviceLightOpacity(bytesPerSecond = 0) {
  // A logarithmic scale keeps small command replies and large waveform packets visually distinct.
  return 0.3 + 0.7 * Math.min(1, Math.log2(1 + bytesPerSecond) / 17);
}
