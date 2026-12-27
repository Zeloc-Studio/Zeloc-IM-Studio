import { z } from 'zod';
import { matchesDesktopIdentity } from './desktopDeviceCommand';
import { extensionContributions, matchesExtensionPanel, type InstalledExtension } from './extensions';
import type { DesktopContext } from './desktopProposals';
import { physicalCommandKind } from './terminalScriptModel';

const id = z.string().trim().min(1).max(256);
export const pluginManageRequest = z.strictObject({
  type:z.literal('pluginManage'), id,
  action:z.enum(['enable','disable','rollback','remove','invoke','add']),
  item:id.optional(), deviceId:id.optional(), index:z.number().int().min(0).max(255).optional(),
  target:id.optional(), revision:id.optional(),
}).refine(r => r.action === 'invoke'
  ? !!r.item && !!r.deviceId && r.index !== undefined && !r.target && !r.revision
  : r.action === 'add' ? !!r.item && !!r.target && !!r.revision && !r.deviceId && r.index === undefined
  : !r.item && !r.deviceId && r.index === undefined && !r.target && !r.revision);
type Request = z.infer<typeof pluginManageRequest>;
export type PluginResult = {ok:boolean; response:string; physical?:boolean};
export type PluginControl = {
  type:'pluginManage'; request:Request; manifest: InstalledExtension['manifest']; entry:InstalledExtension;
  simulation:boolean; detail:string; command?:string; reply?:string; connectionId?:number;
};

// 只接受本机已安装的贡献 ID 和动作索引。命令、模拟应答、目标身份一律由本机重新取得。
export function planPluginControl(request: Request, ctx: DesktopContext): PluginControl {
  const {id, action} = request;
  const entry = ctx.extensions.find(e=>e.manifest.id===id);
  if (!entry) throw Error('plugin_missing');
  const {manifest} = entry;
  const base: PluginControl = {type:'pluginManage', request, manifest, entry, simulation:ctx.simulation, detail:''};
  if (action === 'rollback' && !entry.previous) throw Error('no_previous_version');
  if (action !== 'invoke' && action !== 'add') {
    if (action==='rollback') base.detail = manifest.version + ' → ' + entry.previous!.version;
    return base;
  }
  const item = extensionContributions(manifest).find(e=>e.id===request.item);
  if (!entry.enabled || !item) throw Error('plugin_unavailable');
  const c = item.contribution;
  if (action==='add') {
    if (c.type!=='widget' && c.type!=='workflow') throw Error('not_insertable');
    const scope = c.type==='widget' ? 'workbench' : 'workflow';
    const result = ctx.readTarget?.(scope, request.target!);
    if (!result || result.revision!==request.revision) throw Error('target_changed');
    return {...base,detail:[item.name,result.name,request.target].join(' · ')};
  }
  const matches = ctx.devices.filter(d=>d.id===request.deviceId);
  if (matches.length!==1 || c.type!=='panel' || !matchesExtensionPanel(c,matches[0])) throw Error('wrong_panel_or_device');
  const d = matches[0], button = c.actions[request.index!];
  if (!button || !physicalCommandKind(button.command)) throw Error('invalid_panel_action');
  const view = ctx.simulation ? undefined : ctx.sessions.connectionFor(d);
  if (!ctx.simulation) {
    // 插件和终端共用同一套身份核对，兼容厂商别名与带 INC. 的身份串。
    if (view?.status!=='connected' || view.simulation || view.workflowBusy || view.iviDriver || d.iviLogicalName ||
      view.connectionId===undefined || !matchesDesktopIdentity(d,view)) throw Error('identity_or_session_mismatch');
  }
  return {...base, command:button.command, connectionId:view?.connectionId, reply:ctx.simulation ? button.reply : undefined,
    detail:[item.name,button.label,d.vendor,d.model,d.address,view?.resource!==d.address && view?.resource,view?.identity].filter(Boolean).join(' · ')};
}

export function currentPluginControl(p:PluginControl,ctx:DesktopContext) {
  try {
    const fresh=planPluginControl(p.request,ctx);
    return fresh.entry===p.entry && fresh.simulation===p.simulation && fresh.command===p.command &&
      fresh.detail===p.detail && fresh.connectionId===p.connectionId;
  } catch { return false; }
}
