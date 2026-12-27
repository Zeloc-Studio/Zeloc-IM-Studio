import type { Device } from './model';
import { connectionAddress } from './connection';

// 稳定 ID 供工作台、工作流和 AI 共用。保留接口与协议，USB 序列号和 LAN 主机改用示例值。
// 实机必须由用户指定目标，首次启动不带入原电脑的自动连接或输出授权。
function profile(id: string, kind: Device['kind'], vendor: string, model: string,
  identity: string, connection: NonNullable<Device['connection']>): Device {
  return { id, kind, vendor, model, identity, transport: connection.transport,
    address: connectionAddress(connection), connection, commandSet: { mode: 'auto' }, commands: [] };
}

export const defaultDevices: Device[] = [
  profile('keithley', 'dmm', 'Keithley', 'DMM6500', 'KEITHLEY INSTRUMENTS,MODEL DMM6500,SIM-6500,1.7', {
    transport: 'USB', protocol: 'usbtmc', resource: 'USB0::0x05E6::0x6500::SIM-6500::INSTR',
  }),
  profile('supply', 'supply', 'Keithley', '2231A-30-3', 'KEITHLEY INSTRUMENTS,2231A-30-3,SIM-2231,1.0', {
    transport: 'RS-232', port: 'COM16', baudRate: 9600, dataBits: 8, parity: 'none',
    stopBits: 1, flowControl: 'none', terminator: 'lf',
  }),
  profile('generator', 'generator', 'SIGLENT', 'SDG1062X Plus', 'Siglent Technologies,SDG1062X Plus,SIM-1062,1.0', {
    transport: 'USB', protocol: 'usbtmc', resource: 'USB0::0xF4EC::0x1103::SIM-1062::INSTR',
  }),
  profile('scope', 'scope', 'SIGLENT', 'SDS1204X HD', 'Siglent Technologies,SDS1204X HD,SIM-1204,1.1', {
    transport: 'LAN', protocol: 'vxi11', host: '192.0.2.120', port: 5025, instrument: 'inst0', visaBoard: 0,
  }),
];
