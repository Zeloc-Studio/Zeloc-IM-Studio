import { connectionAddress, connectionDraft, instrumentTarget, validConnection } from './connection';
import { usbChoices, type InstrumentResources } from './instrumentResources';
import { instrumentIdentityDetails } from './instrumentIdentity';
import { catalogVendorKey, normalizeModel } from './instrumentNames';
import type { ConnectionConfig, Device, Transport } from './model';

export type KnownUnit = { identity:string; at:number; address:string };
export function endpointKey(d: Device) {
  return instrumentTarget(connectionDraft(d.transport,d),true)?.key;
}
export function physicalKey(d:Device,identity?:string) {
  const serial=instrumentIdentityDetails(identity,d).serial;
  if (serial && d.vendor && d.model) return [catalogVendorKey(d.vendor),normalizeModel(d.model),serial.toUpperCase()].join('/');
}
export function detectedEndpoints(r: InstrumentResources) {
  const results = new Map<string,{address:string;config:ConnectionConfig;label:string;via:string[]}>();
  function add(transport:Transport,address:string,label='',via='') {
    const config=connectionDraft(transport,{transport,address});
    if(!validConnection(config)) return;
    const target=instrumentTarget(config,true);
    if(!target) return;
    const row=results.get(target.key) ?? {address:connectionAddress(config),config,label,via:[] as string[]};
    if(via && !row.via.includes(via)) row.via.push(via);
    results.set(target.key,row);
  }
  for(const s of r.serial) add('RS-232',s.port,s.name);
  for(const u of usbChoices(r,'system')) add('USB',u.id,u.label===u.id?'':u.label.replace(' · '+u.id,''));
  for(const lan of r.lanResources??[]) add('LAN',lan);
  for(const [name,backend] of Object.entries(r.visa)) {
    if(!backend.available) continue;
    for(const id of [...backend.resources,...(backend.usbResources??[])]) {
      if(/^USB/i.test(id)) add('USB',id,'',name);
      if(/^GPIB\d*::\d+(?:::\d+)?(?:::INSTR)?$/i.test(id)) add('GPIB',id,'',name);
      if(/^TCPIP/i.test(id)) add('LAN',id,'',name);
    }
  }
  return [...results].map(([key,row])=>({key,...row}));
}
