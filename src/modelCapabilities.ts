import { catalogModelKey, type CatalogProfile } from './catalog';
import { evidenceIndex } from './catalogEvidence';
import { commandKey } from './terminalSyntax';
import type { Device } from './model';

type Model = Pick<Device, 'vendor' | 'model' | 'kind'>;

export type ModelCapabilities = {
  interfaces: string[];
  protocols: string[];
  ports: number[];
  optional: string[];
  referenceOnly: string[];
  verified?: string;
  count: number;
};

export type ModelIndex = Map<string, ModelCapabilities>;

// 只列已记录的连接组合。VISA 是后端，不能据此推断所有 VISA 总线都受支持。
const testedLinks = new Map([
  ['scope:SIGLENT:SDS1204XHD', 'LAN · VXI-11 · VISA'],
  ['generator:SIGLENT:SDG1062XPLUS', 'USB · USBTMC · VISA'],
  ['dmm:KEITHLEY:DMM6500', 'USB · USBTMC · VISA'],
]);

function collectCapabilities(key: string, profiles: Set<CatalogProfile>): ModelCapabilities {
  const interfaces = new Set<string>();
  const protocols = new Set<string>();
  const ports = new Set<number>();
  const optional = new Set<string>();
  const referenceOnly = new Set<string>();
  const commands = new Set<string>();
  for (const profile of profiles) {
    const { connection } = profile;
    for (const [command] of profile.commands) {
      const id = commandKey(command);
      if (id) commands.add(id);
    }
    if (profile.source === 'builtin') protocols.add('SCPI');
    for (const value of [...(connection.driver ?? []), ...(connection.protocol ?? [])]) {
      const name = value.trim().toUpperCase();
      if (/^SCPIX?$/.test(name)) protocols.add('SCPI');
      else if (['ASCII', 'KORAD', 'SIGLENT SDS'].includes(name)) protocols.add(name);
      else if (name.startsWith('MODBUS')) referenceOnly.add(name === 'MODBUS RTU' ? 'Modbus RTU' : 'Modbus');
      else if (name === 'USBTMC') protocols.add('USBTMC');
      else if (name === 'HISLIP') protocols.add('HiSLIP');
      else if (name === 'VXI-11' || name === 'VXI11') protocols.add('VXI-11');
      else if (name === 'TCP') protocols.add('TCP Socket');
    }
    for (const port of (connection.port ?? []).join(' ').toUpperCase().split(/[\s,;/]+/)) {
      if (/^COM(?:FIXEDBAUD|NOBAUD)?$/.test(port) || /^RS-?232$/.test(port)) interfaces.add('COM');
      else if (port === 'GPIB' || port === 'LAN' || port === 'USB') interfaces.add(port);
      else if (port === 'USBTMC') {
        interfaces.add('USB');
        protocols.add('USBTMC');
      } else if (port === 'LXI') interfaces.add('LAN');
      else if (port === 'VXI-11' || port === 'VXI11') {
        interfaces.add('LAN');
        protocols.add('VXI-11');
      } else if (port === 'HISLIP') {
        interfaces.add('LAN');
        protocols.add('HiSLIP');
      } else if (/^\d+$/.test(port) && +port > 0 && +port <= 65535) {
        interfaces.add('LAN');
        protocols.add('TCP Socket');
        ports.add(+port);
      } else if (port === 'USBHID') referenceOnly.add('USB HID');
      else if (port === 'MODBUS') referenceOnly.add('Modbus');
    }
    for (const name of connection.optional ?? []) optional.add(name.toUpperCase());
  }
  const verified = testedLinks.get(key);
  if (verified?.startsWith('LAN')) {
    interfaces.add('LAN');
    protocols.add('VXI-11');
  }
  if (verified?.startsWith('USB')) {
    interfaces.add('USB');
    protocols.add('USBTMC');
  }
  if (referenceOnly.has('Modbus RTU')) referenceOnly.delete('Modbus');
  return {
    interfaces: [...interfaces], protocols: [...protocols], referenceOnly: [...referenceOnly],
    optional: [...optional], ports: [...ports].sort((a, b) => a - b), count: commands.size, verified,
  };
}

// 按类别、厂商和精确型号合并。多个别名可能指向同一来源，系列资料不能套用到具体型号。
// 此索引只用于说明，不参与命令下发、设备识别、自动换接口或设置探测。
export function indexModelCapabilities(profiles: CatalogProfile[]): ModelIndex {
  const groups = evidenceIndex(profiles);
  const index: ModelIndex = new Map();
  for (const [key, group] of groups) index.set(key, collectCapabilities(key, group));
  return index;
}

export function capabilitiesFor(index: ModelIndex, model: Model) {
  return index.get(catalogModelKey(model));
}
