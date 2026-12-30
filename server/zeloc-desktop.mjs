#!/usr/bin/env node
// 独立分发脚本。本机自动接入走用户专属管道，手动模式沿用临时连接串和回环端口。
import { createConnection } from 'node:net';
import { createReadStream } from 'node:fs';

const maxRequest = 512 * 1024;
const maxResponse = 2 * 1024 * 1024;
const help = 'node zeloc-desktop.mjs inspect|catalog|experiment|connection|adapt|report|workspace|navigate|pluginTool|plugin|pluginManage|propose|driver|status|stop [JSON|@file|-]  /  node zeloc-desktop.mjs mcp\nUse --local <installation-id> before the command as shown in AI access, or set ZELOC_DESKTOP for manual access. Use selftest for a read-only check.\nAccess lasts up to 24 hours. Authorized actions execute directly and can change real instrument outputs. Use inspect to check simulation and profile IDs first.';
const session = /^([1-9]\d{0,4}):([0-9a-f]{64})$/.exec(process.env.ZELOC_DESKTOP ?? '');
delete process.env.ZELOC_DESKTOP;
const argv = process.argv.slice(2);
const local = argv[0] === '--local';
const localId = local ? argv.splice(0, 2)[1] : undefined;
const object = {type:'object'};
const id = {type:'string', minLength:1};
const bindings = {type:'object',additionalProperties:false,properties:{meter:id,supply:id,scope:id,generator:id}};
const choice=(...values)=>({type:'string',enum:values});
const tools = [
  ['inspect','Get local profile IDs or inspect one device. Set catalog to include workflow presets.', {deviceId:id,catalog:{type:'boolean'}}],
  ['status','Check the latest task or a specific task ID for testing, running or finished status. Check failure and result before reporting success.', {id}],
  ['propose','Run a workflow now using exact profile IDs. Simulation executes directly. Hardware mode automatically preflights, then runs on real instruments and may enable outputs. Check status by ID.',{draft:object,bindings},['draft','bindings']],
  ['driver','Install a validated read-only driver patch on the specified offline profile. Check status by ID.',{deviceId:id,patch:object},['deviceId','patch']],
  ['plugin','Install or upgrade a declarative plugin immediately. Use pluginTool to check the manifest and diff first. Check status by ID.',{manifest:object},['manifest']],
  ['stop','Request stop of a specific workflow run by ID. Check status for cleanup.',{id},['id']],
  ['workspace','Read using read:{scope,id?,offset?,limit?}. Start with overview to discover IDs, supported scopes and actions. Use describe with an action name or read for its JSON schema. Or apply action:{type,id?,revision?,...}. Copy revision from the current resource. Authorized actions apply immediately. In hardware mode device.command sends a single command to a connected instrument and can change real outputs.',{read:object,action:object,describe:id}],
  ['navigate','Navigate the local interface only if UI follow is on. Optional target profile, workbench, workflow or record ID.',{page:choice('devices','workspace','workflow','records','instruments','plugins','settings'),id,widgetId:id,nodeId:id,results:{type:'boolean'}},['page']],
  ['pluginTool','Built-in plugin SDK. list; get by id; create template by category; check or diff a manifest; test an algorithm with samples and either id or manifest. bundle creates instrument, panel, widget and workflow contributions together from vendor, model, kind, transport and optional plugin id. preview tests an installed id or manifest offline with optional samples.',{
    action:choice('list','get','create','check','diff','test','bundle','preview'),vendor:id,model:id,kind:id,transport:id,category:choice('panel','widget','workflow','instrument','analysis'),id,manifest:object,algorithm:id,
    samples:{type:'array',items:{type:'number'},minItems:1,maxItems:1024}},['action']],
  ['pluginManage','Execute immediately. id is the installed plugin ID. remove deletes the plugin. invoke can send commands to real instruments and change outputs. For invoke use full item ID, zero-based action index and exact deviceId. For add use full item ID, target workbench/workflow ID and target revision. No raw commands.',{
    action:choice('enable','disable','rollback','remove','invoke','add'),id,item:id,index:{type:'integer',minimum:0,maximum:255},deviceId:id,target:id,revision:id},['action','id']],
  ['experiment','Plan or run IV (meter + supply, V) or Bode (generator + scope, Hz). Plan only checks profiles. Run can enable real outputs. On hardware explicitly supply all bindings and settings except settleMs. Use limitA for IV, amplitudeVpp and distinct scope input/output for Bode. Poll status by task ID, then use report with recordId.',{
    action:choice('plan','run'),template:choice('iv','bode'),bindings,name:id,
    settings:{type:'object',additionalProperties:false,properties:{
      start:{type:'number'},stop:{type:'number'},points:{type:'integer',minimum:2,maximum:200},
      channel:id,settleMs:{type:'integer',minimum:0,maximum:60000},
      limitA:{type:'number'},amplitudeVpp:{type:'number'},input:id,output:id,
    }},
  },['action','template']],
  ['connection','Request connect or disconnect using a saved physical profile and current revision from workspace read device. Verify actual status via inspect. Does not switch environment.',{
    action:choice('connect','disconnect'),deviceId:id,revision:id},['action','deviceId','revision']],
  ['adapt','Diagnose a device or feature. draft needs evidence {manual,page,field:{key,type,query,unit?},samples:[{response,expected}]}. check needs a patch. Install via driver. verify is a single read of an installed feature. verify, offline rollback and remove require packageId and version from diagnose.',{
    action:choice('diagnose','draft','check','verify','rollback','remove'),deviceId:id,feature:id,
    channel:{type:'integer',minimum:1,maximum:4},packageId:id,version:id,evidence:object,patch:object,
  },['action','deviceId']],
  ['report','Save one archived workflow result as a charted HTML report or point CSV. Use recordId from status or workspace overview. Returns the new path under the records directory.',{
    recordId:id,format:choice('html','csv')},['recordId']],
  ['catalog','Read built-in reference data only. models: search by query or reverse lookup via command. commands: choose listingId or deviceId, optionally filter by query. libraries: find vendor SDKs. parse: convert supplied comma-separated readings offline using text. Never treats references as confirmed device support.',{
    action:choice('models','commands','libraries','parse'),deviceId:id,listingId:id,vendor:id,model:id,kind:choice('dmm','supply','scope','generator','generic'),
    command:id,query:id,text:{...id,maxLength:4096},offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:40}},['action']],
].map(([name,description,properties,required=[]])=>({
  name:'desktop_'+name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},
  // 对读写混合工具按其可产生的最大影响标注，避免客户端误判成只读操作。
  annotations:{
    readOnlyHint:['inspect','status','pluginTool','catalog'].includes(name),
    destructiveHint:['experiment','connection','adapt','workspace','propose','driver','plugin','pluginManage','stop'].includes(name),
    openWorldHint:['experiment','connection','adapt','workspace','propose','pluginManage','stop'].includes(name),
  },
}));

function valid(schema,v){
  if(schema.type==='string') return typeof v==='string' && v.trim().length>0 && (!schema.enum || schema.enum.includes(v));
  if(schema.type==='integer') return Number.isInteger(v) && v>=schema.minimum && v<=schema.maximum;
  if(schema.type==='number') return Number.isFinite(v);
  if(schema.type==='array') return Array.isArray(v) && v.length>=schema.minItems && v.length<=schema.maxItems && v.every(x=>valid(schema.items,x));
  if(schema.type==='boolean') return typeof v==='boolean';
  if(!v || typeof v!=='object' || Array.isArray(v)) return false;
  return !schema.properties || ((schema.required??[]).every(key=>Object.hasOwn(v,key))
    && Object.keys(v).every(key=>Object.hasOwn(schema.properties,key) && valid(schema.properties[key],v[key])));
}

function request(name,args){
  const tool=tools.find(t=>t.name===name);
  if(!tool || !valid(tool.inputSchema,args)) throw Error('invalid_arguments');
  if(!local && (!session || Number(session[1])>65535)) throw Error('set_ZELOC_DESKTOP');
  // 每次调用都新建连接，重新授权后无需重启 MCP。断线后绝不自动重放命令。
  const operation={...args,type:name.slice('desktop_'.length)};
  const data=JSON.stringify(local ? operation : {key:session[2],request:operation})+'\n';
  if(Buffer.byteLength(data)>maxRequest) throw Error('request_too_large');
  return new Promise((resolve,reject)=>{
    const socket=local ? createConnection({path:'\\\\.\\pipe\\zeloc-im-'+localId})
      : createConnection({host:'127.0.0.1',port:Number(session[1])});
    const timer=setTimeout(()=>fail('response_timeout'),65000);
    const fail=code=>{socket.destroy();clearTimeout(timer);reject(Error(code));};
    const chunks=[];
    let total=0;
    socket.once('error',e=>fail(!local ? 'desktop_unavailable' :
      ['ENOENT','ECONNREFUSED'].includes(e.code) ? 'access_closed' :
      e.code==='EBUSY' ? 'busy' : 'local_bridge_unavailable'));
    socket.once('end',()=>fail('session_closed'));
    socket.once('connect',()=>socket.write(data));
    socket.on('data',chunk=>{
      if((total+=chunk.length)>maxResponse) return fail('response_too_large');
      chunks.push(chunk);
      const end=chunk.indexOf(10);
      if(end<0) return;
      if(end!==chunk.length-1) return fail('invalid_response');
      try{
        const response=JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if(typeof response?.ok!=='boolean') return fail('invalid_response');
        socket.destroy();clearTimeout(timer);resolve(response);
      }catch{fail('invalid_response');}
    });
  });
}

// 按字节限制输入，保留跨分块 UTF-8 字符。MCP 每行一条，CLI 文件允许缩进和换行。
async function* messages(input,lines){
  let parts=[],size=0;
  for await(const bytes of input){
    let start=0;
    while(start<bytes.length){
      const end=lines?bytes.indexOf(10,start):-1;
      const part=bytes.subarray(start,end<0?bytes.length:end);
      if((size+=part.length)>maxRequest) throw Error('request_too_large');
      parts.push(part);
      if(end<0) break;
      if(size) yield Buffer.concat(parts).toString('utf8');
      start=end+1;parts=[];size=0;
    }
  }
  if(size) yield Buffer.concat(parts).toString('utf8');
}

function parse(text){
  try{return JSON.parse(text.replace(/^\uFEFF/,''));}catch{throw Error('invalid_json');}
}

const versions=['2025-11-25','2025-06-18','2025-03-26','2024-11-05'];
function sendMessage(value){process.stdout.write(JSON.stringify({jsonrpc:'2.0',...value})+'\n');}
async function mcp(input=process.stdin,send=sendMessage){
  let ready=false;
  for await(const text of messages(input,true)){
    let msg;
    try{msg=parse(text);}catch{send({id:null,error:{code:-32700,message:'Invalid JSON'}});continue;}
    const {id,method,params}=msg??{};
    if(msg?.jsonrpc!=='2.0'||typeof method!=='string'){
      send({id:null,error:{code:-32600,message:'Invalid request'}});continue;
    }
    if(id===undefined) continue;
    if(method==='initialize'){
      ready=true;
      send({id,result:{protocolVersion:versions.includes(params?.protocolVersion)?params.protocolVersion:versions[0],
        capabilities:{tools:{}},serverInfo:{name:'zeloc-desktop',version:'1.3.0'},
        instructions:'Desktop authorization lasts up to 24 hours. Actions execute directly without another prompt. Hardware mode can change real instrument outputs. Check simulation and exact IDs with desktop_inspect. Use desktop_experiment plan before run, then desktop_status and desktop_report. Use desktop_adapt diagnose for unavailable functions. Read status and verify current state instead of repeating writes after a timeout.'}});
    }else if(method==='ping') send({id,result:{}});
    else if(!ready) send({id,error:{code:-32600,message:'Initialize first'}});
    else if(method==='tools/list') send({id,result:{tools}});
    else if(method==='tools/call'){
      let result;
      try{result=await request(params?.name,params?.arguments??{});}
      catch(error){result={ok:false,error:error.message};}
      send({id,result:{content:[{type:'text',text:JSON.stringify(result)}],isError:!result.ok}});
    }else send({id,error:{code:-32601,message:'Unknown method'}});
  }
}

// 经同一套 MCP 初始化、工具枚举和只读调用逻辑检查全链路。只向界面返回状态，不输出档案。
async function selftest(){
  const calls=[
    {id:1,method:'initialize',params:{protocolVersion:versions[0]}},
    {method:'notifications/initialized'},
    {id:2,method:'tools/list'},
    {id:3,method:'tools/call',params:{name:'desktop_inspect',arguments:{}}},
  ];
  const replies=[];
  await mcp(calls.map(call=>Buffer.from(JSON.stringify({jsonrpc:'2.0',...call})+'\n')),msg=>replies.push(msg));
  const list=replies[1]?.result?.tools;
  const status=parse(replies[2]?.result?.content?.[0]?.text ?? '{}');
  if (!replies[0]?.result?.capabilities?.tools || !list?.some(t=>t.name==='desktop_inspect')
      || !status.ok || !Array.isArray(status.profiles) || typeof status.simulation!=='boolean'){
    const error=['access_closed','local_bridge_unavailable','response_timeout','request_timeout','set_ZELOC_DESKTOP'].includes(status.error)
      ? status.error : 'check_failed';
    console.log(JSON.stringify({ok:false,error}));
    process.exitCode=1;
    return;
  }
  console.log(JSON.stringify({ok:true,tools:list.length}));
}

async function cli(){
  if(local && (!localId || !/^[0-9a-f]{64}$/.test(localId))) throw Error('invalid_local_id');
  if(local && process.platform!=='win32') throw Error('local_bridge_unavailable');
  const [name,param,...extra]=argv;
  if(!name||name==='--help'||name==='help') return console.log(help);
  if(extra.length||['mcp','selftest'].includes(name)&&param!==undefined) throw Error('invalid_arguments');
  if(name==='mcp') return mcp();
  if(name==='selftest') return selftest();
  if(!tools.some(t=>t.name==='desktop_'+name)) throw Error('unknown_action');
  let raw=param??'{}';
  if(raw==='-'||raw.startsWith('@')){
    const input=raw==='-'?process.stdin:createReadStream(raw.slice(1));
    raw='';
    for await(const value of messages(input,false)) raw=value;
  }
  const response=await request('desktop_'+name,parse(raw));
  console.log(JSON.stringify(response,null,2));
  if(!response.ok) process.exitCode=1;
}
cli().catch(error=>{
  const code=/^[a-zA-Z_]{1,64}$/.test(error.message)?error.message:'input_failed';
  console.error(JSON.stringify({ok:false,error:code}));
  process.exitCode=1;
});
