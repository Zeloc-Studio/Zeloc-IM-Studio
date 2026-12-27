import { z } from 'zod';
import { deviceChannels } from './deviceChannels';
import { outputLimits } from './model';
import type { DesktopContext } from './desktopProposals';
import { workflowCsv, estimateCutoffHz } from './workflowData';
import { workflowReportHtml } from './workflowReport';
import type { LabRecord } from './records';
import type { Language } from './i18n';

const id=z.string().trim().min(1).max(256);
const channel=z.enum(['CH1','CH2','CH3','CH4']);
const targets=z.strictObject({meter:id.optional(),supply:id.optional(),scope:id.optional(),generator:id.optional()});
export const experimentRequest=z.strictObject({
  type:z.literal('experiment'),action:z.enum(['plan','run']),template:z.enum(['iv','bode']),
  bindings:targets.optional(),name:z.string().trim().min(1).max(120).optional(),
  settings:z.strictObject({
    start:z.number().optional(),stop:z.number().optional(),points:z.number().int().min(2).max(200).optional(),
    channel:channel.optional(),settleMs:z.number().int().min(0).max(60000).optional(),
    limitA:z.number().positive().max(outputLimits.supply.current).optional(),
    amplitudeVpp:z.number().min(0.01).max(outputLimits.generator.amplitude).optional(),
    input:channel.optional(),output:channel.optional(),
  }).optional(),
});
export const connectionRequest=z.strictObject({
  type:z.literal('connection'),action:z.enum(['connect','disconnect']),deviceId:id,revision:id,
});
export const reportRequest=z.strictObject({
  type:z.literal('report'),recordId:id,format:z.enum(['html','csv']).default('html'),
});

type Experiment=z.infer<typeof experimentRequest>;
type Role=keyof z.infer<typeof targets>;

// 只在计划和模拟阶段推断唯一档案。实机输出不依赖默认扫描范围或列表顺序。
export function experimentPlan(req:Experiment,ctx:DesktopContext) {
  const iv=req.template==='iv';
  const roles:Role[]=iv?['meter','supply']:['generator','scope'];
  const bindings={...req.bindings};
  const supplied=req.settings??{};
  const unexpected=[...Object.keys(bindings).filter(k=>!roles.includes(k as Role)),
    ...(iv?['input','output','amplitudeVpp']:['limitA']).filter(k=>Object.hasOwn(supplied,k))];
  if (unexpected.length) throw Error('Unexpected parameters for '+req.template+': '+unexpected.join(', '));
  const missing:string[]=[];
  const candidates=roles.map(role=>{
    const profiles=ctx.devices.filter(d=>d.kind===(role==='meter'?'dmm':role)).map(d=>{
      const v=ctx.simulation?undefined:ctx.sessions.connectionFor(d);
      return {id:d.id,vendor:d.vendor,model:d.model,address:d.address,channels:deviceChannels(d),
        status:ctx.simulation?'simulation':v?.workflowBusy?'busy':
          v?.meterIdentityMismatch||v?.mappingMismatch||v?.generatorProfile?.mismatch?'identityMismatch':v?.status??'offline'};
    });
    if (!bindings[role] && profiles.length===1 && (ctx.simulation || req.action==='plan')) bindings[role]=profiles[0].id;
    if (!bindings[role] || profiles.filter(p=>p.id===bindings[role]).length!==1) missing.push('bindings.'+role);
    return {role,profiles};
  });
  const required=iv?['start','stop','points','limitA','channel']:['start','stop','points','amplitudeVpp','channel','input','output'];
  if (!ctx.simulation) for (const key of required) if (!Object.hasOwn(supplied,key)) missing.push('settings.'+key);
  const settings={settleMs:100,channel:'CH1',points:21,...(iv?{start:0,stop:5,limitA:0.1}:
    {start:100,stop:10000,amplitudeVpp:2,input:'CH1',output:'CH2'}),...supplied};
  const {start,stop,points,channel,settleMs}=settings;
  const max=iv?outputLimits.supply.voltage:outputLimits.generator.frequency*1000;
  // 未填的实机参数仅列为缺项，不能拿模拟默认值与用户给出的单个端点比较。
  const min=iv?0:1;
  if (start<min || start>max || stop<min || stop>max ||
      (start>=stop && (ctx.simulation || (supplied.start!==undefined && supplied.stop!==undefined))))
    throw Error('Invalid scan range. Check start, stop and units.');
  if (!iv && settings.input===settings.output && (ctx.simulation || (supplied.input && supplied.output))) throw Error('Use separate scope input and output channels.');
  const edit=(nodeId:string,parameters:Record<string,number|string>)=>({nodeId,parameters});
  // 扫描源、开关、采集引用和收尾必须一起切换通道。
  const edits=iv?[
    edit('sweep',{start,stop,points}),edit('supply',{channel,limit:settings.limitA!}),
    edit('enable',{channel}),edit('current',{channel}),edit('disable',{channel}),edit('settle',{ms:settleMs}),
  ]:[
    edit('step-sweep-scan',{start,stop,points}),edit('step-sweep-source',{channel,amplitude:settings.amplitudeVpp!,frequency:start}),
    edit('step-enable',{channel}),edit('step-sweep-capture',{channel,input:settings.input!,output:settings.output!}),
    edit('step-sweep-off',{channel}),edit('step-sweep-wait',{ms:settleMs}),
  ];
  const draft={name:req.name,template:req.template,edits};
  return {bindings,settings:ctx.simulation?settings:{settleMs,...supplied},missing,candidates,draft,
    axis:iv?'V':'Hz',simulation:ctx.simulation,template:req.template};
}

export function changeConnection(r:z.infer<typeof connectionRequest>,ctx:DesktopContext,
  revision:unknown,stillGranted:()=>boolean) {
  if (ctx.simulation) return {ok:false,code:'simulation'};
  if (revision!==r.revision) return {ok:false,code:'stale'};
  const matches=ctx.devices.filter(d=>d.id===r.deviceId);
  if (matches.length!==1) return {ok:false,code:'invalid_target'};
  const view=ctx.sessions.connectionFor(matches[0]);
  if (!view || view.simulation) return {ok:false,code:'invalid_configuration'};
  if (view.workflowBusy || view.status==='inUse' || view.status==='disconnecting') return {ok:false,code:'busy'};
  if (!stillGranted()) return {ok:false,code:'closed'};
  const connect=r.action==='connect';
  const unchanged=connect?view.status==='connected':view.status==='offline';
  if (!unchanged) {
    if (connect && !['error','offline'].includes(view.status)) return {ok:false,code:'busy'};
    if (connect) view.connect(); else view.disconnect();
  }
  return {ok:true,deviceId:r.deviceId,previous:view.status,requested:!unchanged,
    expected:connect?'connected':'offline',verifyWith:'inspect'};
}

export function reportContents(r:z.infer<typeof reportRequest>,records:LabRecord[],language:Language) {
  const matches=records.filter(item=>item.id===r.recordId);
  const record=matches[0];
  if (matches.length!==1 || record.kind!=='run' || record.run.status==='running')
    throw Error('Select one archived workflow run using its record ID.');
  const {run,name}=record;
  if (r.format==='csv' && !run.points.length) throw Error('No scalar points to export. Use HTML.');
  return {started:run.started,format:r.format,physical:!!run.physical,status:run.status,
    samples:run.points.length,cutoffHz:estimateCutoffHz(run), bandwidthHz:estimateCutoffHz(run,true),
    contents:r.format==='html'?workflowReportHtml(name,run,language):'\ufeff'+workflowCsv(run,true)};
}
