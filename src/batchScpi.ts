import { physicalCommandKind } from './terminalScriptModel';
import type { CommandReply } from './engine';
export type BatchRow={command:string;enabled:boolean;delay:number;timeout:number;expect:string;field:number};
export type BatchResult={line:number;round:number;ok:boolean;response:string;ms:number;extracted:string;at:number};
export const newRow=(command=''):BatchRow=>({command,enabled:true,delay:0,timeout:3000,expect:'',field:0});
export function validRow(row:BatchRow) {
  return typeof row?.command==='string' && typeof row.enabled==='boolean' && typeof row.expect==='string'
    && row.expect.length<=256 && !!physicalCommandKind(row.command.trim())
    && Number.isInteger(row.delay)&&row.delay>=0&&row.delay<=60000
    && Number.isInteger(row.timeout)&&row.timeout>=50&&row.timeout<=10000
    && Number.isInteger(row.field)&&row.field>=0&&row.field<=128;
}
export function sleepFor(ms:number,signal:AbortSignal) {
  return new Promise<void>(resolve=>{
    if(signal.aborted||!ms) return resolve();
    function stop(){clearTimeout(timer);signal.removeEventListener('abort',stop);resolve();}
    const timer=setTimeout(stop,ms);
    signal.addEventListener('abort',stop,{once:true});
  });
}
export async function runBatch(rows:BatchRow[], rounds:number, keepGoing:boolean, signal:AbortSignal,
  send:(cmd:string,timeout:number)=>Promise<CommandReply|undefined>,report:(result:BatchResult)=>void) {
  if (!Number.isInteger(rounds)||rounds<1||rounds>999||rows.length>256||!rows.some(r=>r.enabled)
    ||rows.some(r=>r.enabled&&!validRow(r))) return 'invalid';
  for(let round=1;round<=rounds;round++) for(const [i,row] of rows.entries()) {
    if(!row.enabled) continue;
    if(signal.aborted) return 'stopped';
    const start=performance.now();
    let reply;
    try {reply=await send(row.command.trim(),row.timeout);}
    catch(err){reply={supported:false,response:String(err),error:true};}
    const response=reply?.response??'';
    const extracted=row.field?response.split(',')[row.field-1]?.trim():response;
    const ok=!!reply?.supported&&!reply.error&&extracted!==undefined&&extracted.includes(row.expect);
    report({round,line:i+1,ok,response:response.slice(0,4096),extracted:extracted?.slice(0,4096)??'',ms:Math.round(performance.now()-start),at:Date.now()});
    // 收发错误时会话可能残留上一条响应。仅允许在应答内容未满足断言时继续。
    if(signal.aborted)return 'stopped';
    if(!ok&&(!keepGoing||!reply?.supported||reply.error))return 'failed';
    await sleepFor(row.delay,signal);
  }
  return signal.aborted?'stopped':'done';
}
