import { appError, type AppReply } from './aiWorkspaceProtocol';
import type { CommandReply } from './engine';
import { sameVendor, sameModel } from './instrumentNames';
import type { Device } from './model';
import { physicalCommandKind } from './terminalScriptModel';
import type { InstrumentConnectionView } from './useInstrumentSessions';

type CommandOutcome = Extract<AppReply, { ok: false }> | {
  ok: true;
  data: {
    id: string;
    label: string;
    operation: 'query' | 'write';
    reply: CommandReply;
    verification: 'response_received' | 'sent_unverified';
  };
};

type Context = {
  devices: Device[];
  simulation: boolean;
  connectionFor: (device: Device) => InstrumentConnectionView | undefined;
  send: (device: Device, command: string, generation: number, stillGranted: () => boolean) => Promise<CommandReply>;
};

export function matchesDesktopIdentity(device: Device, view: InstrumentConnectionView) {
  const identity = view.identity?.trim();
  if (!identity || /[\r\n\0]/.test(identity) || view.mappingMismatch ||
      view.generatorProfile?.mismatch || view.meterIdentityMismatch) return false;
  // 映射的厂商别名以当前会话核对结果为准。仅系列匹配不足以判定具体型号。
  if (view.mapping) return view.mapping.match === 'exact';
  const [vendor, second, third] = identity.split(',').map(field => field.trim());
  const model = /^INC\.?$/i.test(second) ? third : second;
  return !!model && sameVendor(vendor, device.vendor) && sameModel(model.replace(/^MODEL\s+/i, ''), device.model);
}

// 不自动连接或重试。会话编号和授权函数一直传到真正发送前，避免等待旧轮询时切换到另一个目标。
export async function desktopDeviceCommand(ctx: Context, id: string, command: string, stillGranted: () => boolean,
  expectedGeneration?: number): Promise<CommandOutcome> {
  if (!stillGranted()) return appError('closed', 'AI access is no longer active.');
  if (ctx.simulation) return appError('wrong_environment', 'Hardware access is unavailable in simulation.');
  const operation = physicalCommandKind(command);
  if (!operation) return appError('invalid_command', 'Expected a single SCPI command with all parameters supplied.');
  const matches = ctx.devices.filter(d => d.id === id);
  if (matches.length !== 1) return appError('invalid_target', 'Select one existing device profile.');
  const device = matches[0];
  const view = ctx.connectionFor(device);
  if (view?.status !== 'connected' || view.simulation || view.connectionId === undefined ||
      (expectedGeneration !== undefined && view.connectionId !== expectedGeneration))
    return appError('session_lost', 'Read the device again and check its current connection.');
  if (view.workflowBusy) return appError('busy', 'A workflow currently owns this instrument.');
  if (view.iviDriver || device.iviLogicalName) return appError('ivi_driver', 'SCPI commands are unavailable in this IVI session.');
  if (!matchesDesktopIdentity(device, view)) return appError('identity_mismatch', 'Check the device vendor, model and actual identity.');
  const reply = await ctx.send(device, command, view.connectionId, stillGranted);
  if (!reply.physical || !reply.supported || reply.error || (operation === 'query' && !reply.response.trim())) {
    return { ...appError('command_failed', reply.response || 'No instrument response.'), details: { operation, reply } };
  }
  return { ok: true, data: { id, label: device.model, operation, reply,
    verification: operation === 'query' ? 'response_received' : 'sent_unverified' } };
}
