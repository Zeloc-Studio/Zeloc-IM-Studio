import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

// 使用离线页面、模拟会话与独立 Edge 配置目录，不调用 Tauri 或真实驱动。
await mkdir('.labdeck-ai', { recursive: true });
const profile = await mkdtemp(resolve('.labdeck-ai/panel-check-'));
const mockPage = join(profile, 'mock.html');
// 只合成标准接口的可用性，复用 Python 生成的实际中英文操作元数据。
const catalogs = JSON.parse(execFileSync('py', ['-3', '-B', '-c', `
import json,sys
sys.path.insert(0,'engine')
from ivi_action_specs import SIGNATURES
from ivi_control import COMMON, catalog, _actions
print(json.dumps({name: {"iviClass": name, "attributes": list(rows.values()),
    "actions": _actions(name, {**SIGNATURES[name], **COMMON})} for name,rows in catalog().items()}))
`], {encoding:'utf8',maxBuffer: 4*1024*1024,windowsHide:true}));
const mockHtml = (await readFile(process.argv[2] || 'dist/index.html', 'utf8')).replace('<head>', '<head><script>globalThis.catalogs='+JSON.stringify(catalogs)+';globalThis.testLang=' + JSON.stringify(process.env.ZELOC_TEST_LANG || 'zh-CN') + ';(' + mock.toString() + ')();</script>');
await writeFile(mockPage, mockHtml);
const file = pathToFileURL(mockPage).href;
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', [
  '--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking',
  '--remote-debugging-port=0', '--user-data-dir=' + profile, file,
], { windowsHide: true, stdio: 'ignore' });
let socket;
try {
  let port;
  for (let index = 0; index < 80 && !port; index++) {
    const info = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => null);
    if (info) port = info.trim().split(/\r?\n/)[0];
    else await delay(100);
  }
  assert.ok(port);
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  const page = targets.find(({ url, type }) => url.startsWith('file:') && type === 'page');
  assert.ok(page);
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await once(socket, 'open');
  const requests = new Map();
  let requestId = 0;
  socket.addEventListener('message', ({ data }) => {
    const reply = JSON.parse(data);
    const pending = requests.get(reply.id);
    if (pending) {
      requests.delete(reply.id);
      reply.error ? pending.reject(reply.error) : pending.resolve(reply.result);
    }
  });
  function send(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++requestId;
      requests.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const reply = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    assert.equal(reply.exceptionDetails, undefined, reply.exceptionDetails?.exception?.description);
    return reply.result.value;
  }
  const after = () => delay(72);
  async function waitFor(expression) {
    for (let index = 0; index < 55; index++) {
      if (await evaluate(expression)) return;
      await delay(100);
    }
    throw new Error(await evaluate("document.body.innerText.slice(-2200)"));
  }
  async function click(selector, title) {
    assert.ok(await evaluate("(() => { const button = Array.from(document.querySelectorAll(" + JSON.stringify(selector) +
      ")).find(button => button.textContent.trim() === " + JSON.stringify(title) + " || button.getAttribute('aria-label') === " + JSON.stringify(title) + "); button?.click(); return !!button; })()"), title);
    await after();
  }

  const tap = async s => {await waitFor('!!document.querySelector('+JSON.stringify(s)+')'); await evaluate('document.querySelector('+JSON.stringify(s)+').click()');await after()};
  const type = async (s,v) => { await evaluate("(()=>{const el=document.querySelector("+JSON.stringify(s)+");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,"+JSON.stringify(v)+");el.dispatchEvent(new Event('input',{bubbles:true}))})()");await after() };
  await waitFor("document.querySelectorAll('.device-card').length===13");
  for (const [i,n] of Object.keys(catalogs).entries()){
    await send('Emulation.setDeviceMetricsOverride',{width:1230,height:820,deviceScaleFactor:1,mobile:false});
    await evaluate("document.querySelectorAll('.device-card')["+i+"].click()");
    await after();
    await tap('.instrument-link-controls button');
    await waitFor("!!document.querySelector('.ivi-items button')");
    if(n==='IviDmm'){await tap('.ivi-fold summary');await tap('.ivi-panel>.ivi-bar:first-child button')}
    const field=catalogs[n].attributes.find(a=>a.write&&a.type==='Real64');
    await type('.ivi-search input',field.key);
    if(field.scope) {
       await tap('.ivi-fields .ivi-bar button');
       await waitFor("!!document.querySelector('.ivi-fields .ivi-bar select')");
       await evaluate("(()=>{const sel=document.querySelector('.ivi-fields .ivi-bar select');sel.value='CH1';sel.dispatchEvent(new Event('change',{bubbles:true}))})()");
       await after();
    }
    await click('button',process.env.ZELOC_TEST_LANG==='en'?'Read value':'读取属性');
    await waitFor("!!document.querySelector('.ivi-fields strong')");
    await type('.ivi-fields>label input','2.75');
    if(n==='IviScope'){
      await evaluate("document.querySelector('.ivi-panel').scrollIntoView({block:'center'})");
      await after();
      await writeFile('.labdeck-ai/ivi-panel-preview.png',Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    await tap('.ivi-fields button.primary');
    await tap('.ivi-confirm header button');
    assert.equal(await evaluate('calls.filter(c=>c.control?.op==="write").length'),i);
    await tap('.ivi-fields button.primary');
    await tap('.ivi-confirm button.primary');
    await waitFor("document.querySelector('.ivi-fields strong')?.textContent==='2.75'");
    const sent=await evaluate('calls.filter(c=>c.control?.op==="write").at(-1)');
    assert.equal(sent.control.confirmed,true);assert.equal(sent.iviClass,n);assert.equal(sent.control.expected.value,1.25);
    await tap('.ivi-panel>.ivi-bar:nth-of-type(2)>button:nth-child(2)');
    await type('.ivi-search input',n==='IviScope'?'ReadWaveform':'revision_query');
    if(n==='IviScope'){
      await tap('.ivi-fields .ivi-bar button');
      await waitFor("!!document.querySelector('.ivi-params select')");
      await type('.ivi-params input','CH1');
    }
    await tap('.ivi-fields button.primary');
    await waitFor("!!document.querySelector('.ivi-output')");
    if(n==='IviScope')await waitFor("!!document.querySelector('.ivi-output svg')");
    await send('Emulation.setDeviceMetricsOverride',{width:520,height:435,deviceScaleFactor:1,mobile:false});await after();
    assert.equal(await evaluate("document.querySelector('.ivi-panel').scrollWidth-document.querySelector('.ivi-panel').clientWidth"),0,n);
    console.log(n, "OK");
    await type('.ivi-search input','ResetWithDefaults');
    await tap('.ivi-fields button.primary');
    await tap('.ivi-confirm header button');
    assert.equal(await evaluate('calls.some(c=>c.control?.key==="ResetWithDefaults")'),false);
    await tap('.instrument-link-controls button');
    assert.deepEqual(await evaluate('errors'),[]);
  }
  console.log('OK');
} finally {socket?.close();edge.kill();}
function mock() {
  let callback = 0;
  globalThis.isTauri = true;
  globalThis.calls = [];
  globalThis.errors = [];console.error=(...v)=>globalThis.errors.push(v.map(x=>String(x?.stack||x)).join());
  addEventListener('error', e=>globalThis.errors.push(String(e.error)));
  addEventListener('unhandledrejection', e=>globalThis.errors.push(String(e.reason)));

  const devices=Object.keys(catalogs).map((cls,i)=>({id:'device'+i,model:cls,vendor:'Bench',commands:[],kind:({IviScope:'scope',IviFgen:'generator',IviDmm:'dmm',IviDCPwr:'supply'})[cls]||'generic',iviLogicalName:'Test'+i,iviClass:cls,transport:'USB',address:'USB0::0x1234::0x1001::SERIAL'+i+'::INSTR'}));
  localStorage.setItem('labdeck.v1.simulationEnabled','false');
  const source={deviceId:'device0',field:'waveform',channel:'all'};
  localStorage.setItem('labdeck.v1.workbenches',JSON.stringify([{id:'default',number:1,metrics:[],widgets:[
    {id:'physicaltest',type:'waveform',source,rect:{x:0,y:0,width:6,height:9}},
    {id:'physicalmath',type:'math',math:{operation:'overlay',first:{device:{...source,channel:'CH1'}},second:{widgetId:'physicaltest',channel:'CH2'}},rect:{x:6,y:0,width:6,height:9}}
  ]}]));
  localStorage.setItem('labdeck.v1.devices',JSON.stringify(devices));
  localStorage.setItem('labdeck.v1.appearance',JSON.stringify({theme:'dark',language:globalThis.testLang}));
  globalThis.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}};
  globalThis.__TAURI_INTERNALS__={
    metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},
    transformCallback:()=>++callback,
    invoke:async(cmd,args)=>{
      if(cmd==='instrument_session'){
        const r=args.request;globalThis.calls.push(r);if(r.operation==='connectInstrument')return {identity:'MOCK,MODEL,123,V1'};
        if(r.operation==='iviControl'){
          const c=r.control;
          if(c.op==='catalog')return catalogs[r.iviClass];
          if(c.op==='names')return {names:['CH1','CH2'],total:2};if(c.op==='read')return {value:1.25};
          if(c.op==='write')return {value:c.value};
          if(c.op==='action')return {values:[1,2,3,5,3,2,1]};
        }
        if(r.operation==='readInstrument'&&r.iviClass==='IviDmm')return {function:'VOLT:DC',unit:'V',value:0.01,quality:'ok'};
        if(r.operation==='readInstrument'){
          const mockValues={IviScope:{verticalRange:1.25,verticalOffset:0,enabled:true},
            IviDCPwr:{voltageLevel:5,outputEnabled:false},IviFgen:{frequency:1234,outputEnabled:false}};
          return {iviClass:r.iviClass,channels:[{name:'CH1',values:mockValues[r.iviClass]}]};
        }
        return null;
      }
      if(cmd==='discover_instrument_resources')return {ivi:{available:true,logicalNames:[],classes:{IviDmm:'DMM',IviScope:'SCOPE'}},visa:{system:{available:true,resources:[]},'pyvisa-py':{available:false,resources:[]},'pyvisa-ivi':{available:false,resources:[]}},usb:[],lan:[],serial:[]};
      if(cmd==='read_data_archive'||cmd==='write_data_archive')return {directory:'Mock',fallback:false,contents:null};
      if(cmd==='query_demo') return {supported:true,response:'Zeloc I&M Studio'};
      if(cmd==='plugin:event|listen')return ++callback;
      if(cmd==='list_system_fonts')return [];
      return null;
    },
  };
}
