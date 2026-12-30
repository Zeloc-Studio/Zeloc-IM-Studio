import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { build } from 'esbuild';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const file = 'server/zeloc-desktop.mjs';
const key = 'f'.repeat(64);

async function fixture(t, respond) {
  const received = [];
  const server = createServer(socket => {
    let text = '';
    socket.setEncoding('utf8');
    socket.on('error', () => socket.destroy());
    socket.on('data', chunk => {
      text += chunk;
      if (!text.endsWith('\n')) return;
      const envelope = JSON.parse(text);
      assert.ok(envelope.key === key);
      received.push(envelope.request);
      const reply = respond?.(envelope.request) ?? JSON.stringify({ok:true, data:envelope.request})+'\n';
      socket.end(reply);
    });
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => server.close());
  return {session:server.address().port+':'+key, received};
}

async function cli(session,args,input=''){
  const child = spawn(process.execPath,[file,...args],{windowsHide:true,env:{...process.env,ZELOC_DESKTOP:session}});
  let stdout='',stderr='';
  child.stdout.setEncoding('utf8').on('data',chunk=>{stdout+=chunk;});
  child.stderr.setEncoding('utf8').on('data',chunk=>{stderr+=chunk;});
  child.stdin.on('error',()=>{}).end(input);
  const [code]=await once(child,'close');
  assert.ok(!stdout.includes(key) && !stderr.includes(key));
  return {code,stdout,stderr};
}

test('独立 CLI 帮助列明限时授权和直接控制影响',async()=>{
  const help=await cli('',['--help']);
  assert.equal(help.code,0);
  assert.match(help.stdout,/24 hours/);
  assert.match(help.stdout,/real instrument outputs/);
});

test('桌面 CLI 支持 UTF-8 与多行输入，严格区分工作流与插件操作',async t=>{
  const {session,received}=await fixture(t);
  const inspect=await cli(session,['inspect']);
  assert.equal(inspect.code,0);
  assert.deepEqual(JSON.parse(inspect.stdout),{ok:true,data:{type:'inspect'}});
  const args={draft:{name:'测试'},bindings:{meter:'m'}};
  const proposal=await cli(session,['propose','-'],'\uFEFF'+JSON.stringify(args,null,2)+'\n');
  assert.equal(proposal.code,0);
  assert.deepEqual(received[1],{type:'propose',...args});
  for(const [name,data] of [['plugin',{manifest:{id:'example'}}],['driver',{deviceId:'scope',patch:{}}],['stop',{id:'r1'}],
    ['workspace',{read:{scope:'overview'}}],
    ['workspace',{action:{type:'device.command',id:'fixture',revision:'r1',command:'*IDN?'}}],['navigate',{page:'plugins'}],
    ['pluginTool',{action:'test',id:'example',algorithm:'ema',samples:[1,2,3]}],
    ['pluginManage',{id:'example',action:'invoke',deviceId:'dev',item:'example:panel',index:0}]]){
    assert.equal((await cli(session,[name,JSON.stringify(data)])).code,0);
    assert.deepEqual(received.at(-1),{type:name,...data});
  }
});

test('桌面 CLI 拒绝不明操作、空停止编号、额外参数和超大报文，不打印连接串',async t=>{
  const {session,received}=await fixture(t,()=> 'x'.repeat(2*1024*1024+1));
  for(const args of [['unknown'],['inspect','{"type":"propose"}'],['stop'],['driver','{"patch":{}}']]){
    assert.equal((await cli(session,args)).code,1);
  }
  assert.match((await cli('',['inspect'])).stderr,/set_ZELOC_DESKTOP/);
  assert.match((await cli(session,['inspect','-'],'x'.repeat(524300))).stderr,/request_too_large/);
  assert.equal(received.length,0);
  assert.match((await cli(session,['inspect'])).stderr,/response_too_large/);
});

test('独立 MCP stdio 与 SDK 对接，工具清单与错误标志可读',async t=>{
  const {session,received}=await fixture(t,r=>r.type==='status'?'{"ok":false,"error":"expired"}\n':undefined);
  const client=new Client({name:'desktop-test',version:'1.0.0'});
  const transport=new StdioClientTransport({command:process.execPath,args:[file,'mcp'],env:{ZELOC_DESKTOP:session}});
  await client.connect(transport);
  t.after(()=>client.close());
  const {tools}=await client.listTools();
  assert.match(client.getInstructions(),/24 hours/);
  for(const tool of tools){
    assert.doesNotMatch(tool.description,/local review|local approval|proposal\/run/i);
    const readOnly=['desktop_inspect','desktop_status','desktop_pluginTool','desktop_catalog'].includes(tool.name);
    assert.equal(tool.annotations.readOnlyHint,readOnly);
    if(['desktop_propose','desktop_workspace','desktop_pluginManage'].includes(tool.name)){
      assert.equal(tool.annotations.destructiveHint,true);
      assert.equal(tool.annotations.openWorldHint,true);
      assert.match(tool.description,/outputs/);
    }
  }
  assert.deepEqual(tools.map(t=>t.name),['desktop_inspect','desktop_status','desktop_propose','desktop_driver','desktop_plugin','desktop_stop','desktop_workspace','desktop_navigate','desktop_pluginTool','desktop_pluginManage','desktop_experiment','desktop_connection','desktop_adapt','desktop_report','desktop_catalog']);
  const args={catalog:true,deviceId:'fixture'};
  const info=await client.callTool({name:'desktop_inspect',arguments:args});
  assert.equal(info.isError,false);
  assert.deepEqual(JSON.parse(info.content[0].text).data,{type:'inspect',...args});
  const status=await client.callTool({name:'desktop_status',arguments:{}});
  assert.equal(status.isError,true);
  assert.equal(received.length,2);
  const plugin=await client.callTool({name:'desktop_pluginTool',arguments:{action:'create',category:'panel'}});
  assert.equal(JSON.parse(plugin.content[0].text).data.category,'panel');
  const bad=await client.callTool({name:'desktop_pluginManage',arguments:{action:'invoke',id:'fake',command:'*IDN?'}});
  assert.equal(bad.isError,true);
  assert.equal(received.length,3);
  for (const args of [
    {type:'experiment',action:'plan',template:'iv',bindings:{meter:'fixture'},settings:{points:9,limitA:0.01}},
    {type:'connection',action:'connect',deviceId:'fixture',revision:'rev'},
    {type:'adapt',action:'diagnose',deviceId:'fixture'},
    {type:'catalog',action:'commands',model:'34401A',command:'READ?'},
    {type:'report',recordId:'run:1:2',format:'html'},
    {type:'pluginTool',action:'bundle',vendor:'Test',model:'X',kind:'dmm',transport:'USB'},
    {type:'pluginTool',action:'preview',id:'test',samples:[1,2,3]},
  ]) {
    const {type,...body}=args;
    const response=await client.callTool({name:'desktop_'+type,arguments:body});
    assert.deepEqual(JSON.parse(response.content[0].text).data,args);
  }
  assert.equal((await client.callTool({name:'desktop_report',arguments:{recordId:'run',path:'other'}})).isError,true);
  assert.equal(received.length,10);
});

test('桌面通道撤销后的迟到请求不会交给新会话',async()=>{
  const result=await build({entryPoints:['src/desktopTransport.ts'],bundle:true,format:'cjs',write:false,external:['@tauri-apps/api/core']});
  const entry={exports:{}};
  let finish;
  const events=[];
  const invoke=async(name,args)=>{
    events.push(name);
    if(name==='open_desktop_bridge'){assert.ok(/^[a-f0-9]{64}$/.test(args.key));return 4567;}
    if(name==='next_desktop_request')return new Promise(resolve=>{finish=resolve;});
  };
  Function('module','require',result.outputFiles[0].text)(entry,()=>({invoke}));
  const api=entry.exports;
  const first=await api.openDesktopBridge();
  const pending=api.nextDesktopRequest();
  const closing=api.closeDesktopBridge();
  const second=await api.openDesktopBridge();
  await closing;
  assert.notEqual(first,second);
  finish({id:'1',request:{type:'inspect'}});
  assert.equal(await pending,null);
  assert.deepEqual(events,['open_desktop_bridge','next_desktop_request','close_desktop_bridge','open_desktop_bridge']);
  await api.closeDesktopBridge();
  await assert.rejects(api.replyDesktopRequest('1',{ok:true}),/closed/);
});

async function setupModule(){
  const result=await build({entryPoints:['src/desktopSetup.ts'],bundle:true,format:'cjs',write:false});
  const entry={exports:{}};
  Function('module',result.outputFiles[0].text)(entry);
  return entry.exports;
}

test('桌面接入按客户端生成可解析的配置，路径适配空格、引号和扩展前缀',async()=>{
  const {clients,setupCommands,nodePath}=await setupModule();
  const setup={nodePath:'\\\\?\\C:\\Program Files\\nodejs\\node.exe',nodeVersion:'v22.5.0',
    scriptPath:"\\\\?\\E:\\仪器's I&M Studio\\AI\\zeloc-desktop.mjs",localId:'a'.repeat(64)};
  assert.equal(nodePath('\\\\?\\UNC\\server\\share\\仪器'),'//server/share/仪器');
  const args=["E:/仪器's I&M Studio/AI/zeloc-desktop.mjs",'--local',setup.localId,'mcp'];
  assert.equal(clients.length,6);
  for(const name of clients){
    const {config,cli,skill}=setupCommands(setup,true,name);
    assert.doesNotMatch(config,/ZELOC_DESKTOP|\\\\\?\\|[0-9]+:[a-f0-9]{64}/);
    assert.match(cli,/^& 'C:\/Program Files\/nodejs\/node.exe' 'E:\/仪器''s I&M Studio/);
    assert.match(skill,/AI\/zeloc-desktop\/SKILL.md$/);
    if(name==='Codex'){
      const [section,cmd,argv]=config.split('\n');
      assert.equal(section,'[mcp_servers.zeloc]');
      assert.equal(cmd,'command = "C:/Program Files/nodejs/node.exe"');
      assert.deepEqual(JSON.parse(argv.slice('args = '.length)),args);
    }else{
      const definition=JSON.parse(config)[name==='VS Code'?'servers':'mcpServers'].zeloc;
      assert.equal(definition.command,'C:/Program Files/nodejs/node.exe');
      assert.deepEqual(definition.args,args);
    }
    const manual=setupCommands(setup,false,name);
    assert.doesNotMatch(manual.config,/--local|a{64}/);
    assert.match(manual.cli,/Read-Host ZELOC_DESKTOP -AsSecureString/);
  }
  for(const bad of [{nodeVersion:'v18.0.0'},{scriptPath:null},{localId:'invalid'},{nodePath:'node'}]){
    assert.equal(setupCommands({...setup,...bad},true,'Codex'),undefined);
  }
});

test('只读自检不输出仪器信息，无效安装标识不能降级为 TCP',async t=>{
  const {session,received}=await fixture(t,()=>JSON.stringify({ok:true,profiles:[{address:'private'}],simulation:true})+'\n');
  const result=await cli(session,['selftest']);
  assert.equal(result.code,0);
  assert.deepEqual(JSON.parse(result.stdout),{ok:true,tools:15});
  assert.equal((await cli(session,['--local','wrong','inspect'])).code,1);
  assert.deepEqual(received,[{type:'inspect'}]);
});

test('同一个 MCP 工具进程支持先配置、再授权、撤销和重开，不混用旧连接串',{skip:process.platform!=='win32'},async t=>{
  const {randomBytes}=await import('node:crypto');
  const {resolve}=await import('node:path');
  const id=randomBytes(32).toString('hex');
  const path='\\\\.\\pipe\\zeloc-im-'+id;
  const legacy=await fixture(t);
  const client=new Client({name:'local-access',version:'1.0.0'});
  const {setupCommands}=await setupModule();
  const {config}=setupCommands({nodePath:process.execPath,nodeVersion:process.version,scriptPath:resolve(file),localId:id},true,'Cursor');
  const serverSpec=JSON.parse(config).mcpServers.zeloc;
  const transport=new StdioClientTransport({...serverSpec,env:{ZELOC_DESKTOP:legacy.session}});
  await client.connect(transport);
  t.after(()=>client.close());
  const read=async()=>JSON.parse((await client.callTool({name:'desktop_inspect',arguments:{}})).content[0].text);
  assert.equal((await client.listTools()).tools.length,15);
  assert.equal((await read()).error,'access_closed');
  for(const round of [1,2]){
    const requests=[];
    const pipe=createServer(socket=>{
      let received='';
      socket.on('data',chunk=>{
        received+=chunk;
        if(!received.endsWith('\n'))return;
        requests.push(JSON.parse(received));
        socket.end(JSON.stringify({ok:true,round,simulation:true,profiles:[]})+'\n');
      });
    });
    pipe.listen(path);
    await once(pipe,'listening');
    try {assert.equal((await read()).round,round);}
    finally {await new Promise(resolve=>pipe.close(resolve));}
    assert.deepEqual(requests,[{type:'inspect'}]);
    assert.equal((await read()).error,'access_closed');
  }
  assert.equal(legacy.received.length,0);
});
