import { type Device, outputLimits } from './model';
import { deviceChannels } from './deviceChannels';
import { defaultScope, measurements, type DeviceSetting, type Measurement, type ScopeSettings } from './instrumentSettings';
import { engine, simulateQuery, type CommandReply } from './engine';
import { measurementFunctionForMode, measurementModeForFunction, meterValue, simulatedGeneratorWrite, simulatedReadback, supplyValues } from './simulatedControls';
import { meterSettingsFor, meterProfileForDevice } from './physicalMeterControls';
import { selectAdapter } from './adapterRegistry';
import { blockedBy, maximum, parseResponse } from './adapterCore';
import { meterSettingPrefix } from './adapterSession';
import { isKeithleySupplyProfile } from './instrumentProfiles';
import { makeSupplyControl } from './supplyControl';
import { replyKey } from './terminalSyntax';
import { signalExchange, signalProblem } from './virtualSignal';

type Get = (channel?:string)=>DeviceSetting;
export type ExchangeResult = {reply:CommandReply;setting?:DeviceSetting;settings?:DeviceSetting[];scope?:ScopeSettings};
const yes = (response:unknown,setting?:DeviceSetting):ExchangeResult=>({reply:{supported:true,physical:false,response:String(response)},setting});
const no = (response='Unsupported virtual command'):ExchangeResult=>({reply:{supported:false,physical:false,error:true,response}});
const numeric = (s:string)=>/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s) ? Number(s) : NaN;
const nativeSupply=makeSupplyControl(async()=>{throw Error('Validation only');});
export function virtualMeterProfile(d:Device) {
  if (d.adapter !== undefined || d.iviLogicalName) return;
  return meterProfileForDevice(d);
}

// 能力取自当前档案的适配表或原生驱动。无映射时才使用通用演示能力。
export function virtualMeterModes(d:Device) {
  const a=selectAdapter(d);
  const profile=virtualMeterProfile(d);
  const options=a?.fields.find(f=>f.key==='mode')?.choices;
  const modes=options?Object.keys(options).flatMap(k=>measurementModeForFunction(k)??[]):
    profile?.mode.options.map(o=>o.mode)??Object.keys(measurements) as Measurement[];
  return modes.map(mode=>{
    const prefix=meterSettingPrefix(measurementFunctionForMode(mode));
    const spec=profile&&meterSettingsFor(profile,mode);
    const allowed=(suffix:string)=>a?.fields.find(f=>f.key===prefix+suffix && !!f.write)?.values;
    const ranges=a?allowed('Range'):profile?spec?.range?.values:measurements[mode].ranges;
    const nplc=a?allowed('Nplc'):profile?spec?.nplc?.values:[0.01,0.1,1,10,100];
    return {mode,ranges:ranges??[],nplc:nplc??[],autoZero:profile?!!spec?.autoZero:!a,
      inputImpedance:profile?!!spec?.inputImpedance:!a&&mode==='直流电压'};
  });
}

export function virtualSettingProblem(d:Device,v:DeviceSetting):string|undefined {
  if(!deviceChannels(d).some(ch=>ch===v.channel))return 'Unsupported channel';
  if(d.kind==='generator')return signalProblem(d,v);
  if(d.kind==='supply'){
    if (typeof v.output!=='boolean')return 'Invalid output state';
    const adapter=selectAdapter(d);
    for(const [field,value,max] of [['setVoltage',v.voltage,outputLimits.supply.voltage],['currentLimit',v.limit,outputLimits.supply.current]] as const){
      if(isKeithleySupplyProfile(d)&&!adapter){
        if(!nativeSupply.valid({field,value,channel:v.channel}))return 'SUPPLY_RANGE';
      }else{
        const f=adapter?.fields.find(f=>f.key===field);
        if(!Number.isFinite(value)||value<(f?.min??0)||value>(f?maximum(f,Number(v.channel.slice(2)),{}):max)
          ||f?.values&&!f.values.includes(value))return 'SUPPLY_RANGE';
      }
    }
  }
  if(d.kind==='dmm'){
    const caps=virtualMeterModes(d).find(m=>m.mode===v.mode);
    if(!caps)return 'Unsupported measurement mode';
    if(v.range!=='auto'&&!caps.ranges.some(n=>n===v.range))return 'Unsupported meter range';
    if(v.nplc!==undefined&&!caps.nplc.includes(v.nplc))return 'Unsupported NPLC';
    if(v.inputImpedance!==undefined&&!caps.inputImpedance)return 'Unsupported input impedance';
    if(v.autoZero!==undefined&&!caps.autoZero)return 'Unsupported auto zero';
  }
}

export function switchMeterMode(current:DeviceSetting,mode:Measurement):DeviceSetting {
  return {...current,mode,range:'auto',autoZero:undefined,nplc:undefined,inputImpedance:undefined};
}

// 旧档案中使用了超出型号限制的设置时仅修复虚拟状态，绝不把修正值写入实机。
export function restoreVirtualSetting(d:Device,v:DeviceSetting) {
  if(d.kind==='dmm'){
    const options=virtualMeterModes(d);
    const c=options.find(x=>x.mode===v.mode)??options[0];
    if(!c)return v;
    return {...v,mode:c.mode,range:c.ranges.some(n=>n===v.range)?v.range:'auto' as const,
      nplc:v.nplc!==undefined&&c.nplc.includes(v.nplc)?v.nplc:undefined,
      inputImpedance:c.inputImpedance?v.inputImpedance:undefined,autoZero:c.autoZero?v.autoZero:undefined};
  }
  if(d.kind==='supply'&&virtualSettingProblem(d,v))return {...v,voltage:0,limit:0,output:false};
  return v;
}

function meterCommand(d:Device,cmd:string,v:DeviceSetting,time:number) {
  const current=measurementFunctionForMode(v.mode);
  const caps=virtualMeterModes(d).find(x=>x.mode===v.mode);
  const profile=virtualMeterProfile(d);
  const spec=profile&&meterSettingsFor(profile,v.mode);
  const raw=meterValue(engine.read(time),d.id,v);
  const range=v.range==='auto'?caps?.ranges.find(x=>x>=Math.abs(raw))??caps?.ranges.at(-1):v.range;
  const nplc=v.nplc??(caps?.nplc.includes(1)?1:caps?.nplc[0]);
  if(profile){
    const now=profile.mode.options.find(o=>o.mode===v.mode);
    if(cmd===replyKey(profile.mode.query)&&now)return yes(now.response);
    const selected=profile.mode.options.find(o=>replyKey(o.write)===cmd);
    if(selected)return yes('OK',switchMeterMode(v,selected.mode));
    if(now?.sampling&&cmd===replyKey(now.sampling.query))return yes(','.repeat(now.sampling.valueIndex??0)+raw);
    const r=spec?.range, z=spec?.autoZero, i=spec?.inputImpedance;
    for(const [key,value] of [[r?.autoQuery,Number(v.range==='auto')],[r?.rangeQuery,range],[spec?.nplc?.query,nplc],
      [z?.query,Number(v.autoZero!==false)],[i?.query,v.inputImpedance==='10M'?i?.fixedResponse:i?.autoResponse]] as const)
      if(key&&cmd===replyKey(key)&&value!==undefined)return yes(value);
    for(const [key,patch] of [[r?.autoWrite,{range:'auto'}],[z?.onWrite,{autoZero:true}],[z?.offWrite,{autoZero:false}],
      [i?.autoWrite,{inputImpedance:'auto'}],[i?.fixedWrite,{inputImpedance:'10M'}]] as const)
      if(key&&cmd===replyKey(key))return yes('OK',{...v,...patch});
    for(const [key,template] of [['range',r?.manualWrite],['nplc',spec?.nplc?.write]] as const){
      const val=template&&matchValue(template,cmd);
      if(val!==undefined)return yes('OK',{...v,[key]:numeric(val)});
    }
  }
  const mode=/^(?:CONF(?:IGURE)?:|(?:SENS:)?FUNC(?::ON)?\s+)["']?([A-Z:]+)["']?$/.exec(cmd)?.[1];
  if(mode){
    const to=measurementModeForFunction(mode);
    return to?yes('OK',switchMeterMode(v,to)):no();
  }
  const meas=/^(?:MEAS|MEASURE):([A-Z:]+)\?$/.exec(cmd)?.[1];
  if(meas&&!virtualMeterModes(d).some(o=>measurementFunctionForMode(o.mode)===meas+
    (['VOLT','CURR'].includes(meas)?':DC':'')))return no();
  const prop=/^(?:SENS:)?([A-Z:]+?):(RANG:AUTO|RANG|NPLC|AZERO|INP)(\?|\s+\S+)$/.exec(cmd);
  if(!prop)return;
  const [,fn,key,tail]=prop;
  if(fn!==current&&fn!==current.split(':')[0])return no('Wrong measurement function');
  const arg=tail.trim(), query=arg==='?', bit=arg==='1'||arg==='ON'?true:arg==='0'||arg==='OFF'?false:undefined;
  if(key==='RANG'&&range!==undefined)return query?yes(range):yes('OK',{...v,range:numeric(arg)});
  if(key==='RANG:AUTO'&&range!==undefined)return query?yes(Number(v.range==='auto')):bit===undefined?no():yes('OK',{...v,range:bit?'auto':range});
  if(key==='NPLC'&&nplc!==undefined)return query?yes(nplc):yes('OK',{...v,nplc:numeric(arg)});
  if(key==='AZERO'&&caps?.autoZero)return query?yes(Number(v.autoZero!==false)):bit===undefined?no():yes('OK',{...v,autoZero:bit});
  if(key==='INP'&&caps?.inputImpedance)return query?yes(v.inputImpedance==='10M'?'MOHM10':'AUTO'):
    !['AUTO','MOHM10'].includes(arg)?no():yes('OK',{...v,inputImpedance:arg==='AUTO'?'auto':'10M'});
  return no();
}

function matchValue(template:string,cmd:string) {
  const [head,end]=replyKey(template).split('{VALUE}');
  if(end===undefined||!cmd.startsWith(head)||!cmd.endsWith(end))return;
  const value=cmd.slice(head.length,cmd.length-end.length).trim();
  return value||undefined;
}

function mappedCommand(d:Device,cmd:string,get:Get,at:number) {
  const adapter=selectAdapter(d);
  if(!adapter)return;
  for(let ch=1;ch<=adapter.channels;ch++){
    const v=get('CH'+ch);
    const mode=measurementFunctionForMode(v.mode);
    const values=supplyValues(engine.read(at).current,v);
    const snapshot={mode,output:v.output?'ON':'OFF',setVoltage:v.voltage,currentLimit:v.limit,
      dcVoltageAutoRange:v.range==='auto'?'ON':'OFF',acVoltageAutoRange:v.range==='auto'?'ON':'OFF',resistanceAutoRange:v.range==='auto'?'ON':'OFF'};
    const resolve=(s:string)=>s.replaceAll('{ch}',String(ch));
    for(const f of adapter.fields){
      const query=replyKey(resolve(f.query))===cmd;
      const arg=f.write&&matchValue(resolve(f.write),cmd);
      if(!query&&!arg)continue;
      if(blockedBy(f.readRequires,snapshot)||!query&&blockedBy(f.requires,snapshot))return no('Unmet instrument condition');
      if(query){
        const available:Record<string,string|number>={...snapshot,...values,power:values.voltage*values.current,
          regulation:!v.output?'UR':values.current>=v.limit?'CC':'CV'};
        if(f.key==='reading')return yes(','.repeat(f.index??0)+simulatedReadback(d,'READ?',engine.read(at),defaultScope,get));
        if(Object.hasOwn(available,f.key))return yes(','.repeat(f.index??0)+available[f.key]);
        continue;
      }
      if(!arg)continue;
      const value=parseResponse({...f,index:undefined},arg);
      if(f.key==='mode'){
        const selected=measurementModeForFunction(String(value));
        return selected?yes('OK',switchMeterMode(v,selected)):no();
      }
      if(f.key==='output')return yes('OK',{...v,output:value==='ON'});
      if(f.key==='setVoltage'||f.key==='currentLimit')return yes('OK',{...v,[f.key==='setVoltage'?'voltage':'limit']:value});
    }
  }
}

function supplyCommand(d:Device,cmd:string,get:Get,time:number) {
  const head=get('CH1');
  const address=head.virtualChannel??'CH1';
  const channels=deviceChannels(d);
  if(cmd==='INST:NSEL?')return yes(address.slice(2));
  const select=/^INST(?::NSEL)?\s+(?:CH)?(\d+)$/.exec(cmd);
  if(select)return channels.some(ch=>ch==='CH'+select[1])?yes('OK',{...head,virtualChannel:'CH'+select[1]}):no();
  const v=get(address);
  if(cmd==='OUTP:TRAC?'&&isKeithleySupplyProfile(d))return yes('0');
  if(/^MEAS:(VOLT|CURR)\?$/.test(cmd))return yes(simulatedReadback(d,cmd,engine.read(time),defaultScope,()=>v));
  const match=/^(VOLT|CURR|CHAN:OUTP|OUTP(?::STAT)?)(\?|\s+\S+)$/.exec(cmd);
  if(!match)return;
  if(selectAdapter(d))return no('Use the channel command defined by the profile');
  const [,key,tail]=match;
  const arg=tail.trim();
  if(key==='VOLT'||key==='CURR'){
    const name=key==='VOLT'?'voltage':'limit';
    return arg==='?'?yes(v[name]):yes('OK',{...v,[name]:numeric(arg)});
  }
  const all=key!=='CHAN:OUTP'&&isKeithleySupplyProfile(d);
  if(arg==='?')return yes(Number(all?channels.every(ch=>get(ch).output):v.output));
  if(!['ON','OFF','1','0'].includes(arg))return no();
  const output=arg==='ON'||arg==='1';
  if(all)return {...yes('OK'),settings:channels.map(ch=>({...get(ch),output}))};
  return yes('OK',{...v,output});
}

export function virtualExchange(d:Device,command:string,get:Get,scope:ScopeSettings,at=Date.now()):ExchangeResult {
  const cmd=replyKey(command);
  try{
    if(!cmd||/[\r\n;]/.test(cmd))return no();
    let result:ExchangeResult|undefined;
    if(d.kind==='generator'||d.kind==='scope')result=signalExchange(d,command,get,scope,at);
    if(d.kind==='dmm'||d.kind==='supply')result=mappedCommand(d,cmd,get,at);
    if(!result&&d.kind==='dmm')result=meterCommand(d,cmd,get('CH1'),at);
    if(!result&&d.kind==='supply')result=supplyCommand(d,cmd,get,at);
    if(!result&&d.kind==='generator'){
      const setting=simulatedGeneratorWrite(cmd,get,d);
      if(setting)result=yes('OK',setting);
    }
    if(result){
      for(const v of result.settings??(result.setting?[result.setting]:[])){
        const issue=virtualSettingProblem(d,v);
        if(issue)return no(issue);
      }
      return result;
    }
    if(!cmd.includes('?'))return no();
    // 对无状态的查询仍允许用户覆盖示例，例如身份和自定义扩展。
    if(d.commands.some(item=>replyKey(item.command)===cmd))return {reply:{...simulateQuery(d,command),physical:false}};
    const response=simulatedReadback(d,cmd,engine.read(at),scope,get);
    if(response!==undefined)return yes(response);
    return ['*IDN?','*OPC?','SYST:ERR?'].includes(cmd)?{reply:{...simulateQuery(d,cmd),physical:false}}:no();
  }catch(error){return no(String(error));}
}
