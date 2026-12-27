import { useEffect, useRef } from 'react';
import { useStored } from './storage';
import type { KnownUnit } from './resourceHub';
import type { Device } from './model';
import type { InstrumentConnectionView } from './useInstrumentSessions';

export function useRecentUnits(devices:Device[],simulation:boolean,view:(d:Device)=>InstrumentConnectionView|undefined) {
  const [recent,save]=useStored<Record<string,KnownUnit>>('hub.recent',()=>({}),raw=>Object.fromEntries(
    Object.entries(raw && typeof raw==='object'?raw:{}).filter(([,r])=>typeof r?.identity==='string' && Number.isFinite(r.at) && typeof r.address==='string')));
  const seen=useRef(new Map<string,number>());
  useEffect(()=>{
    if (simulation) return;
    const next:Record<string,KnownUnit>={};
    let changed=false;
    for(const d of devices) {
      const v=view(d);
      if(v?.status!=='connected'||v.connectionId==null||seen.current.get(d.id)===v.connectionId) continue;
      seen.current.set(d.id,v.connectionId);
      next[d.id]={at:Date.now(),identity:v.identity?.slice(0,512)??'',address:d.address};
      changed=true;
    }
    if(changed) save(old=>({...old,...next}));
  },[devices,simulation,view,save]);
  return recent;
}
