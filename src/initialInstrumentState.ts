import { bindingFor, type resolveDriver } from './adapterRegistry';
import { makeAdapterSession, mappedReading } from './adapterSession';
import { readAdapterSettings } from './adapterSnapshots';
import type { ChannelSnapshot, Send } from './adapterCore';
import { generatorReading } from './generatorReading';
import { queryGenerator, type GeneratorChannel, type GeneratorState } from './generatorPanel';
import { readScopeConfig, type ScopeConfig } from './scopeSettings';
import { readMeterControls, type MeterControlState, type PhysicalMeterControls } from './physicalMeterControls';
import { iviReading } from './iviReadings';
import type { IviSnapshot } from './useInstrumentSessions';
import type { Device } from './model';
import type { PhysicalInstrumentReading } from './widgetData';

// 每次完整查询产生一份新的快照，不把半轮结果或旧连接的字段拼入新面板。
export type PanelSettings = {
  mapped?: Record<number, ChannelSnapshot>;
  generator?: Partial<Record<GeneratorChannel, GeneratorState>>;
  meter?: MeterControlState;
  scope?: ScopeConfig;
};

// 后台连接没有挂载设备面板。只读取身份匹配的内置设置，按会话串行执行，不启动采集。
// 原生电源和 IVI 万用表由既有轮询获得状态。打开面板时再读取本机可能已经修改的设置。
export async function readBackgroundSettings(device: Device, driver: ReturnType<typeof resolveDriver>,
  identity: string, generation: number, meter: PhysicalMeterControls | undefined, send: Send,
  readIvi: () => Promise<IviSnapshot>, active: () => boolean, settings: PanelSettings = {}): Promise<PhysicalInstrumentReading | undefined> {
  let reading: PhysicalInstrumentReading | undefined;
  if (driver.type === 'ivi') {
    const name = device.iviClass;
    if (name && ['IviFgen', 'IviScope', 'IviDCPwr'].includes(name)) return iviReading(await readIvi(), name, generation);
  } else if (driver.type === 'mapped' && !device.adapter) {
    const binding = bindingFor(driver.adapter, device, identity);
    if (!binding || binding.match !== 'exact') return;
    const session = makeAdapterSession(driver.adapter, binding.match, false, (_, run) => run(send));
    await readAdapterSettings(session, 1, true, active, (ch, data) => {
      (settings.mapped ??= {})[ch] = data;
      reading = mappedReading(driver.adapter, ch, data, reading, generation);
    });
  } else if (driver.type === 'generator') {
    const profile = driver.identify(identity);
    if (!profile || profile.mismatch) return;
    for (const ch of [1, 2] as const) {
      if (!active()) return;
      const state = await queryGenerator(ch, cmd => send(cmd, true));
      (settings.generator ??= {})[ch] = state;
      reading = generatorReading(ch, state, reading, generation);
    }
  } else if (driver.type === 'scope') {
    const profile = driver.identify(identity);
    if (profile) settings.scope = await readScopeConfig(profile, send);
  } else if (driver.type === 'meter' && meter) {
    settings.meter = await readMeterControls(meter, send);
  }
  return active() ? reading : undefined;
}
