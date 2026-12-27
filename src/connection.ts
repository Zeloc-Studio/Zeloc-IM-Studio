import { is34401Profile, isKeithleyMeterProfile } from './instrumentProfiles';
import type { ConnectionConfig, Device, SerialConnection, Transport, VisaBackend } from './model';
import { autoIviDmm6500, iviClassesForKind, iviLogicalNamePattern } from './model';

export const transports = ['LAN', 'RS-232', 'USB', 'GPIB'] as const;
export const usbTmcResourceExample = 'USB0::0x1234::0x5678::SERIAL::INSTR';

export type SerialTarget = Omit<SerialConnection, 'transport' | 'terminator'> & {
  mode: 'serial';
  terminator: Exclude<SerialConnection['terminator'], 'none'>;
};

export type InstrumentEndpoint =
  | { mode: 'usb'; resource: string }
  | { mode: 'tcp'; host: string; port: number }
  | SerialTarget
  | { mode: 'visa'; resource: string; backend: VisaBackend };

type InstrumentTarget = { endpoint: InstrumentEndpoint; address: string; key: string };

const hislipAddress = /^hislip([0-9]+)(?:,([0-9]+))?$/i;
const vxi11Address = /^[a-z0-9_.-]+(?:,[a-z0-9_.-]+)*$/i;
const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export function connectionVisaBackend(config: ConnectionConfig): VisaBackend | undefined {
  // 旧档案可能保存了 pyvisa-py。GPIB 统一交给系统 VISA，不影响 LAN 和 USB。
  if (config.transport === 'GPIB') return 'system';
  if (config.transport === 'LAN' && config.protocol !== 'tcp' ||
      config.transport === 'USB' && config.protocol === 'usbtmc') return config.visaBackend ?? 'system';
}

export function serialTarget(config: ConnectionConfig): SerialTarget | undefined {
  if (config.transport !== 'RS-232') return undefined;
  const { port, baudRate, dataBits, parity, stopBits, flowControl, terminator } = config;
  const address = port.trim();
  if (!validSerialPort(address) ||
      !Number.isInteger(baudRate) || baudRate < 1 || baudRate > 0xffff_ffff ||
      ![5, 6, 7, 8].includes(dataBits) || ![1, 1.5, 2].includes(stopBits) ||
      !['none', 'even', 'odd', 'mark', 'space'].includes(parity) ||
      !['none', 'rts-cts', 'xon-xoff', 'dtr-high', 'dtr-dsr'].includes(flowControl) ||
      (terminator !== 'lf' && terminator !== 'cr' && terminator !== 'crlf')) return undefined;
  return { mode: 'serial', port: 'COM' + Number(address.slice(3)), baudRate, dataBits, parity, stopBits, flowControl, terminator };
}

export function validSerialPort(port: string) {
  const address = port.trim();
  const match = /^COM(\d+)$/i.exec(address);
  return address.length <= 32 && match !== null && Number(match[1]) >= 1 && Number(match[1]) <= 0xffff_ffff;
}

export function usbTmcResourceKey(resource: string) {
  if (resource.length >= 256) return undefined;
  const match = /^USB(\d*)::(0x[0-9a-f]{1,4}|\d{1,5})::(0x[0-9a-f]{1,4}|\d{1,5})::([a-z0-9_.-]+)(?:::(\d{1,5}))?::INSTR$/i.exec(resource);
  if (!match) return undefined;
  const [, board, vendor, product, serial, endpoint] = match;
  const ids = [Number(vendor), Number(product)];
  if (ids.some((id) => id > 65535) || Number(board) > 0xffff_ffff) return undefined;
  return ['USB' + Number(board), ...ids.map((id) => '0x' + id.toString(16)),
    serial.toLowerCase(), Number(endpoint ?? 0), 'INSTR'].join('::');
}

// 旧版 34401A 串口档案从未提供 DTR。沿用波特率和校验位，只补足该型号需要的线路与帧格式。
export function meterSerialDefaults(config: SerialConnection): SerialConnection {
  return { ...config, stopBits: 2, flowControl: 'dtr-high', terminator: 'lf' };
}

// 只在编辑器点击推荐设置时使用，切换仪器时保留用户选中的串口号。
export function supplySerialDefaults(config: SerialConnection): SerialConnection {
  return { ...config, baudRate: 9600, dataBits: 8, parity: 'none', stopBits: 1, flowControl: 'none', terminator: 'lf' };
}

export function connectionDraft(transport: Transport, device?: Pick<Device, 'transport' | 'connection' | 'address'>
  & Partial<Pick<Device, 'kind' | 'vendor' | 'model'>>): ConnectionConfig {
  if (device?.connection?.transport === transport) {
    const config = device.connection;
    if (config.transport === 'RS-232' && is34401Profile(device) && config.flowControl === 'none')
      return meterSerialDefaults(config);
    return config;
  }
  // Legacy profiles stored one display address. Expand it when the user edits the profile.
  const address = device?.transport === transport ? device.address : '';
  switch (transport) {
    case 'LAN': {
      const visa = /^TCPIP(\d*)::(.+?)(?:::([^:]+))?::(INSTR|SOCKET)$/i.exec(address);
      const resourceClass = visa?.[4].toUpperCase();
      const socketPort = resourceClass === 'SOCKET' ? visa?.[3] : undefined;
      const socket = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(address);
      const resourceHost = resourceClass === 'INSTR' || socketPort ? visa?.[2] : undefined;
      const protocol = resourceClass === 'INSTR'
        ? (visa?.[3]?.toLowerCase().startsWith('hislip') ? 'hislip' : 'vxi11') : 'tcp';
      return {
        transport, protocol, host: resourceHost ?? socket?.[1] ?? address,
        port: socketPort && !/^\d+$/.test(socketPort) ? NaN : Number(socketPort ?? socket?.[2] ?? 5025),
        instrument: protocol === 'tcp' ? '' : visa?.[3] ?? '',
        visaBoard: protocol !== 'tcp' && visa?.[1] ? Number(visa[1]) : undefined,
      };
    }
    case 'RS-232': {
      const config: SerialConnection = { transport, port: address, baudRate: 9600, dataBits: 8, parity: 'none', stopBits: 1, flowControl: 'none', terminator: 'lf' };
      return device && is34401Profile(device) ? meterSerialDefaults(config) : config;
    }
    case 'USB':
      return { transport, protocol: /::RAW$/i.test(address) ? 'raw' : 'usbtmc', resource: address };
    case 'GPIB': {
      const visa = /^GPIB(\d*)::(\d+)(?:::(\d+))?(?:::INSTR)?$/i.exec(address);
      const primary = visa ? Number(visa[2]) : /^\d+$/.test(address) ? Number(address) : device?.transport === 'GPIB' ? NaN : 1;
      return { transport, board: Number(visa?.[1] || 0), primary,
        secondary: visa?.[3] === undefined ? undefined : Number(visa[3]) };
    }
  }
}

export function connectionAddress(config: ConnectionConfig) {
  switch (config.transport) {
    case 'LAN': {
      const host = config.host.trim().replace(/^\[(.*)\]$/, '$1');
      if (config.protocol === 'tcp') return (host.includes(':') ? '[' + host + ']' : host) + ':' + config.port;
      return ['TCPIP' + (config.visaBoard ?? 0), host,
        config.instrument.trim() || (config.protocol === 'hislip' ? 'hislip0' : 'inst0'), 'INSTR'].join('::');
    }
    case 'RS-232': return config.port.trim();
    case 'USB': return config.resource.trim();
    case 'GPIB':
      return ['GPIB' + config.board, config.primary, ...(config.secondary === undefined ? [] : [config.secondary]), 'INSTR'].join('::');
  }
}

export function instrumentTarget(config: ConnectionConfig, windows: boolean): InstrumentTarget | undefined {
  const address = connectionAddress(config);
  const backend = connectionVisaBackend(config);
  if (backend === 'pyvisa-ivi' && (!windows || config.transport !== 'USB')) return undefined;
  switch (config.transport) {
    case 'RS-232': {
      const endpoint = windows ? serialTarget(config) : undefined;
      return endpoint && { endpoint, address: endpoint.port, key: 'serial:' + endpoint.port };
    }
    case 'USB': {
      if (!backend) return undefined;
      const key = usbTmcResourceKey(address);
      if (!key || backend === 'system' && !windows) return undefined;
      const endpoint: InstrumentEndpoint = backend === 'system'
        ? { mode: 'usb', resource: address } : { mode: 'visa', resource: address, backend };
      return { endpoint, address, key };
    }
    case 'LAN': {
      if (!validConnection(config)) return undefined;
      if (!backend) {
        const host = config.host.includes(':')
          ? new URL('http://' + address).hostname.slice(1, -1)
          : config.host.trim().toLowerCase();
        return { endpoint: { mode: 'tcp', host, port: config.port }, address,
          key: 'tcp:' + connectionAddress({ ...config, host: host.replace(/\.$/, '') }) };
      }
      const host = config.host.trim().replace(/\.$/, '').toLowerCase();
      const hislip = hislipAddress.exec(config.instrument.trim());
      const instrument = config.protocol === 'hislip'
        ? 'hislip' + (hislip?.[1] ?? '0') + ',' + Number(hislip?.[2] ?? 4880) : config.instrument;
      return { endpoint: { mode: 'visa', resource: address, backend }, address,
        key: connectionAddress({ ...config, host, instrument }) };
    }
    case 'GPIB':
      if (!backend || !validConnection(config)) return undefined;
      return { endpoint: { mode: 'visa', resource: address, backend }, address, key: address };
  }
}

export function validLanHost(host: string) {
  const address = host.trim();
  if (!address || /[\s/?#@\\%]/.test(address)) return false;
  if (address.includes(':')) {
    const literal = address.startsWith('[') ? address : '[' + address + ']';
    if (!/^\[[0-9a-f:.]+\]$/i.test(literal)) return false;
    try {
      return Boolean(new URL('http://' + literal).hostname);
    } catch { return false; }
  }
  const name = address.replace(/\.$/, '');
  // 防止 URL 解析将简写、八进制或十六进制地址悄悄改成另一台主机。
  const labels = name.split('.');
  if (labels.every((label) => /^(?:\d+|0x[0-9a-f]*)$/i.test(label))) {
    return labels.length === 4 && labels.every((octet) => /^(0|[1-9]\d{0,2})$/.test(octet) && Number(octet) <= 255);
  }
  return name.length <= 253 && labels.every((label) => dnsLabel.test(label));
}

export function validConnection(config: ConnectionConfig) {
  if ('visaBackend' in config && config.visaBackend === 'pyvisa-ivi'
    && (config.transport !== 'USB' || config.protocol !== 'usbtmc')) return false;
  switch (config.transport) {
    case 'LAN': {
      if (!validLanHost(config.host)) return false;
      if (config.protocol === 'tcp') return Number.isInteger(config.port) && config.port >= 1 && config.port <= 65535;
      // 当前 VISA 资源语法不接受 IPv6；原始 TCP 仍支持 IPv6。
      if (config.host.includes(':') || !validVisaBoard(config.visaBoard ?? 0) || connectionAddress(config).length >= 256) return false;
      const instrument = config.instrument.trim();
      if (config.protocol === 'hislip') {
        const hislip = hislipAddress.exec(instrument || 'hislip0');
        const port = Number(hislip?.[2] ?? 4880);
        return Boolean(hislip) && port >= 1 && port <= 65535;
      }
      return config.protocol === 'vxi11' && (!instrument || vxi11Address.test(instrument) && !/^hislip/i.test(instrument));
    }
    case 'RS-232': return !!config.port.trim() && Number.isInteger(config.baudRate) && config.baudRate > 0;
    case 'USB': return !!config.resource.trim();
    case 'GPIB': return validVisaBoard(config.board)
      && [config.primary, config.secondary ?? 0].every((address) => Number.isInteger(address) && address >= 0 && address <= 30);
  }
}

// IVI 配置库中的资源已按 VISA 格式登记。复用会话的地址归一化，保留 USB 接口号与 GPIB 次地址。
export function matchesIviBinding(config: ConnectionConfig, registered?: string) {
  if (!registered) return true;
  const transport = /^USB/i.test(registered) ? 'USB' : /^GPIB/i.test(registered) ? 'GPIB'
    : /^TCPIP/i.test(registered) ? 'LAN' : undefined;
  if (!transport || transport !== config.transport) return false;
  const key = instrumentTarget(config, true)?.key;
  const saved = connectionDraft(transport, { transport, address: registered });
  return !key || key === instrumentTarget(saved, true)?.key;
}

export function canUseIviClass(config: ConnectionConfig) {
  const target = instrumentTarget(config, true)?.endpoint;
  return target?.mode === 'usb' || target?.mode === 'visa' && target.backend === 'system';
}

export function canAutoConfigureIviDmm6500(config: ConnectionConfig, model: string, vendor: string) {
  const target = instrumentTarget(config, true);
  return isKeithleyMeterProfile({ kind: 'dmm', model, vendor }) &&
    target?.endpoint.mode === 'usb' && /^USB\d+::0x5e6::0x6500::/.test(target.key);
}

export function supportsIviProfile(device: Device, connection = connectionDraft(device.transport, device)) {
  const { iviLogicalName: name } = device;
  if (name === undefined) return !device.iviClass;
  // 老档案只允许万用表省略类别。更改仪器类型不能沿用旧逻辑名。
  const driver = device.iviClass ?? 'IviDmm';
  if (!iviClassesForKind[device.kind]?.includes(driver)) return false;
  if (name === autoIviDmm6500 && driver !== 'IviDmm') return false;
  return name === autoIviDmm6500 ? canAutoConfigureIviDmm6500(connection, device.model, device.vendor)
    : iviLogicalNamePattern.test(name) && canUseIviClass(connection);
}

function validVisaBoard(board: number) {
  return Number.isInteger(board) && board >= 0 && board <= 0xffff_ffff;
}
