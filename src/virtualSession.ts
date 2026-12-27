import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MeterControlView } from './DeviceView';
import { makeAdapterSession } from './adapterSession';
import { selectAdapter } from './adapterRegistry';
import { isKeithleySupplyProfile } from './instrumentProfiles';
import { makeSupplyControl } from './supplyControl';
import { meterSettingsFor,readMeterControls,writeMeterControl,type MeterControlChange } from './physicalMeterControls';
import { defaultScope, type DeviceSetting } from './instrumentSettings';
import { deviceChannels } from './deviceChannels';
import { virtualExchange,virtualMeterProfile } from './virtualInstrument';
import { supplyValues } from './simulatedControls';
import type { Device } from './model';
import type { PhysicalSupplyReading } from './widgetData';

// 面板和硬件驱动走相同的事务与写后回读。虚拟事务只提交本次修改过的通道，
// 快照失效时丢弃修改，避免覆盖期间终端或工作流更新的状态。
export function virtualSession(device:Device,get:(channel:string)=>DeviceSetting,put:(s:DeviceSetting)=>void,
  valid:()=>boolean=()=>true) {
  const channels=deviceChannels(device);
  const adapter=selectAdapter(device);
  const profile=virtualMeterProfile(device);
  async function transact<T>(run:(send:(cmd:string,query:boolean)=>Promise<string>)=>Promise<T>) {
    const initial=new Map<string,DeviceSetting>(channels.map(ch=>[ch,get(ch)]));
    const pending=new Map<string,DeviceSetting>();
    const current=(ch='CH1')=>pending.get(ch)??initial.get(ch)??get(ch);
    const result=await run(async (cmd,query)=>{
      if(!valid())throw Error('SESSION_LOST');
      const exchange=virtualExchange(device,cmd,current,defaultScope);
      if(exchange.reply.error||!exchange.reply.supported)throw Error(exchange.reply.response);
      if(!query&&!exchange.setting&&!exchange.settings?.length)throw Error('UNSUPPORTED');
      for(const value of exchange.settings??(exchange.setting?[exchange.setting]:[]))pending.set(value.channel,value);
      return exchange.reply.response;
    });
    if(!valid()||[...initial].some(([ch,value])=>JSON.stringify(get(ch))!==JSON.stringify(value)))throw Error('SESSION_LOST');
    for(const v of pending.values())if(JSON.stringify(v)!==JSON.stringify(initial.get(v.channel)))put(v);
    return result;
  }
  const mapping=adapter&&makeAdapterSession(adapter,'exact',!!device.adapter,(_ch,run)=>transact(run));
  if(mapping){
    mapping.virtual=true;
    mapping.virtualRevision=JSON.stringify(channels.map(ch=>get(ch)));
  }
  const supply=!adapter&&isKeithleySupplyProfile(device)?makeSupplyControl(transact):undefined;
  if(supply){
    // 只有纯虚拟事务免去物理输出确认，仍执行通道、量程及回读校验。
    const write=supply.write;
    supply.needsConfirmation=()=>false;
    supply.write=(change,expected,_confirmed,signal)=>write(change,expected,true,signal);
  }
  return {mapping,supply,profile,
    meter:profile? (change?:MeterControlChange)=>transact(send=>change?
      writeMeterControl(profile,change,send,get('CH1').mode):readMeterControls(profile,send)):undefined};
}

export function virtualSupplyReading(device:Device,get:(channel:string)=>DeviceSetting,current:number):PhysicalSupplyReading {
  const names=deviceChannels(device);
  return {output:names.every(ch=>get(ch).output),channels:Object.fromEntries(names.map(ch=>{
    const v=get(ch);
    return [ch,{...supplyValues(current,v),setVoltage:v.voltage,currentLimit:v.limit,output:v.output}];
  }))};
}

// 在 React 提交后更新读写入口。仪器、模式或面板变更会使旧事务失效。
export function useVirtualPanel(active:boolean,device:Device,get:(ch:string)=>DeviceSetting,put:(s:DeviceSetting)=>void) {
  const current=useRef({get,put});
  const live=useRef<Device|undefined>(undefined);
  const [error,setError]=useState('');
  useLayoutEffect(()=>{current.current={get,put};});
  useLayoutEffect(()=>{live.current=active?device:undefined;return ()=>{live.current=undefined;};},[active,device]);
  const revision=active?JSON.stringify(deviceChannels(device).map(ch=>get(ch))):'';
  const driver=useMemo(()=>{
    if(!active)return;
    return virtualSession(device,ch=>current.current.get(ch),v=>current.current.put(v),()=>live.current===device);
  },[active,device,revision]);
  const profile=driver?.profile;
  const meter=driver?.meter;
  if(!profile||!meter)return {driver};
  const v=get('CH1');
  const spec=meterSettingsFor(profile,v.mode);
  const change=(op?:MeterControlChange)=>{
    setError('');
    void meter(op).catch(e=>setError(String(e)));
  };
  const control:MeterControlView={
    profile,change,refresh:()=>change(),error,pending:false,
    state:{mode:v.mode,range:spec?.range?v.range:undefined,
      nplc:spec?.nplc?v.nplc??(spec.nplc.values.includes(1)?1:spec.nplc.values[0]):undefined,
      autoZero:spec?.autoZero?v.autoZero??true:undefined,inputImpedance:spec?.inputImpedance?v.inputImpedance??'auto':undefined}
  };
  return {driver,control};
}
