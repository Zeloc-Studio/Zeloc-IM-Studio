import {invoke} from '@tauri-apps/api/core';
import {physicalCommandKind} from './terminalScriptModel';
import {iviModeKey} from './iviCapabilities';
import {parseIviValue,type IviField} from './iviControl';
import type {Device} from './model';
import type {InstrumentConnectionView} from './useInstrumentSessions';

export const links = ['query','write','serial','tcp','ivi-read','ivi-write','block','get','post','read','write-file','parse'] as const;
export type Link = typeof links[number];
export type Communication = {kind:'scpi';device:string;command:string;link?:Link;body?:string;channelName?:string;
  decode?:'text'|'number'|'list'|'byte'|'i16le'|'i16be'|'f32le'|'f32be';unit?:string;field?:number;timeoutMs?:number;
  receive?:boolean;mock?:string;intervalMs?:number;useValue?:boolean};
export const linkNames = {query:'SCPI 查询',write:'SCPI 写入',serial:'串口文本',tcp:'TCP 文本','ivi-read':'IVI 属性读取',
  'ivi-write':'IVI 属性写入',block:'二进制块查询',get:'HTTP GET',post:'HTTP POST',read:'读取文件','write-file':'写入文件',parse:'应答解析'} as const;
export const external=(link?:Link)=>!!link&&['get','post','read','write-file','parse'].includes(link);
export const isWrite=(c:Communication)=>c.link==='write'||c.link==='ivi-write'||c.link==='write-file'||(['tcp','serial'].includes(c.link??'')&&c.receive===false);
export const isSeries=(d:Communication)=>d.link==='block'||d.decode==='list';
// 文本协议仅靠“发送后接收”无法推断是否存在副作用。提示覆盖双向通讯。
export const unmanagedWrite = (d: Communication) => d.link === 'serial' || d.link === 'tcp' ||
  d.link === 'write' || d.link === 'ivi-write' || !d.link && physicalCommandKind(d.command) === 'write';
export function linkDefaults(link:Link,device=''):Communication {
  return {kind:'scpi',link,device:external(link)?'':device,command:link==='query'?'*IDN?':link==='parse'?'1.2,3.4':'',
    decode:link==='block'?'byte':link==='parse'?'number':'text',timeoutMs:3000,field:1,intervalMs:1,receive:true,unit:'',mock:'',body:''};
}
export function validLink(c:Communication,d?:Device) {
  if (!c.link||!links.includes(c.link)||!c.command.trim()||c.command.length>1024
    ||!Number.isInteger(c.timeoutMs)||c.timeoutMs!<50||c.timeoutMs!>10000
    ||!Number.isInteger(c.field)||c.field!<1||c.field!>65536||!Number.isFinite(c.intervalMs)||c.intervalMs!<=0
    ||c.intervalMs!>86400000||!['text','number','list','byte','i16le','i16be','f32le','f32be'].includes(c.decode??'')
    ||(c.link==='block')!==!['text','number','list'].includes(c.decode!)
    ||(isWrite(c)&&c.decode!=='text')||(!external(c.link)&&!d)) return false;
  if(external(c.link)&&c.device || c.useValue&&(!['post','write-file'].includes(c.link)||!c.body?.includes('{value}')))return false;
  switch(c.link) {
    case 'serial':case 'tcp':
      return (c.link==='serial'?d?.transport==='RS-232':d?.transport==='LAN'&&d.connection?.transport==='LAN'&&d.connection.protocol==='tcp') && /^[\x20-\x7e]+$/.test(c.command);
    case 'block':case 'query':case 'write':
      return (c.link!=='block'||d?.transport!=='RS-232')&&physicalCommandKind(c.command.trim())===(c.link==='write'?'write':'query');
    case 'get':case 'post':
      try { const u=new URL(c.command); return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&!u.hash; }
      catch{return false;}
    case 'read':case 'write-file':return new TextEncoder().encode(c.command).length<=180 && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(c.command) && /^[\p{L}\p{N} _-]+\.(txt|json|csv)$/iu.test(c.command);
    // 模拟环境按仪器类别提供 IVI 属性，实机预检另行核对逻辑名称和已连接驱动。
    case 'ivi-read':case 'ivi-write':return /^[A-Za-z_0-9]+$/.test(c.command)&&!!d&&(!!d.iviLogicalName||d.kind!=='generic')&&(c.link!=='ivi-write'||!!c.body?.trim());
    default:return true;
  }
}

// 二进制节点由引擎校验 IEEE 488.2 块头和长度，只把有效负载的十六进制表示交给工作流。
export function decodedValues(c:Communication,text:string):number[] {
  if(c.link==='block'){
    const hex=text.trim();
    if(!/^[\da-f]+$/i.test(hex)||hex.length>131072||hex.length%2)throw Error('Invalid binary payload');
    const bytes=new Uint8Array(hex.length/2);
    for(let i=0;i<bytes.length;i++)bytes[i]=parseInt(hex.slice(2*i,2*i+2),16);
    const view=new DataView(bytes.buffer);
    const width=c.decode==='byte'?1:c.decode?.startsWith('i16')?2:4;
    if(bytes.length%width)throw Error('Incomplete sample');
    const little=c.decode?.endsWith('le');
    const result=Array.from({length:bytes.length/width},(_,i)=>width===1?bytes[i]:width===2?view.getInt16(i*2,little):view.getFloat32(i*4,little));
    if(!result.every(Number.isFinite))throw Error('Non-finite sample');
    return result;
  }
  if(c.decode==='text')return [];
  const cells=text.trim().split(/[,\n;]/);
  const selected=c.decode==='list'?cells:[cells[(c.field??1)-1]];
  if(selected.length>65536)throw Error('Too many values');
  return selected.map(cell=>{
    const raw=cell?.trim()??'';
    if(/^(on|true)$/i.test(raw))return 1;
    if(/^(off|false)$/i.test(raw))return 0;
    if(!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)||!Number.isFinite(+raw))throw Error('Invalid numeric field');
    return +raw;
  });
}

export async function communicate(c:Communication,session:InstrumentConnectionView|undefined,signal:AbortSignal,body:string) {
  signal.throwIfAborted();
  const target=c.command.trim();
  const op=c.link;
  if(op==='parse') return c.command;
  if(external(op)) return invoke<string>('workflow_io',{op:op==='write-file'?'write':op,target:op==='get'||op==='post'?new URL(target).href:target,body,timeoutMs:c.timeoutMs});
  if(!session) throw Error('SESSION_LOST');
  if(op==='ivi-read'||op==='ivi-write'){
    const control=session.controlIvi;
    if(!control)throw Error('IVI_UNSUPPORTED');
    const catalog=await control({op:'catalog'});
    const spec=(catalog.attributes as IviField[]).find(f=>f.key===target);
    if(!spec||op==='ivi-write'&&!spec.write)throw Error('IVI_UNSUPPORTED');
    const mode=iviModeKey(String(catalog.iviClass),target);
    const channel=c.channelName?.trim()||undefined;
    const current=await control({op:'read',key:target,channel,mode:mode?{key:mode}:undefined});
    signal.throwIfAborted();
    if(current.value===undefined)throw Error('IVI_MISSING_VALUE');
    if(op==='ivi-read')return String(current.value);
    const value=parseIviValue(spec,body);
    if(value===undefined)throw Error('Invalid IVI value');
    const reply=await control({op:'write',key:target,value,channel,mode:current.mode,expected:{value:current.value,selected:current.selected},confirmed:true});
    if(reply.value===undefined)throw Error('IVI_MISSING_READBACK');
    return String(reply.value);
  }
  if(!session.exchangeText)throw Error('SESSION_LOST');
  return session.exchangeText(c.command,!isWrite(c),c.timeoutMs!,op==='block'?'block':op==='serial'||op==='tcp'?'text':undefined);
}
