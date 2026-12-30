import { useEffect, useId, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useStored } from './storage';
import { clients, configFiles, setupCommands, type Client, type DesktopSetup } from './desktopSetup';
import { Copy, Download } from 'lucide-react';
import { DesktopPluginReview } from './DesktopPluginReview';
import { useLanguage, type MessageKey } from './i18n';
import { downloadFile } from './model';
import { WorkflowResults } from './WorkflowResults';
import { nodeTaskLabel } from './workflowPalette';
import type { useDesktopAi } from './useDesktopAi';
import script from '../server/zeloc-desktop.mjs?raw';
import skill from '../docs/desktop-skill/SKILL.md?raw';
import './desktopAi.css';

type Bridge = ReturnType<typeof useDesktopAi>;
type Controls = { bridge: Bridge; follow: boolean; setFollow: (value: boolean) => void };

const setupError:Record<string,MessageKey>={
  node_missing:'未找到 Node.js。请安装 22 或更高版本，然后重新检测。',
  node_outdated:'Node.js 版本过低，请升级到 22 或更高版本。',
  node_failed:'无法运行 Node.js。请在终端检查 node --version 并重启上位机。',
  script_missing:'未找到接入脚本。请修复安装，或下载备用脚本。',
  local_bridge_unavailable:'无法建立本机通道，请关闭本机自动接入后重试。',
  access_closed:'未连接。请确认已开启访问，且客户端与上位机使用同一 Windows 账户。',
  check_timeout:'检测超时，请确认上位机响应正常后重试。',
  check_failed:'自检失败。请重新检测 Node.js 和脚本路径，必要时修复安装。',
};

function ConnectionSteps({ bridge }: Pick<Controls, 'bridge'>) {
  const {t}=useLanguage();
  const {session,automatic}=bridge;
  const [client,selectClient]=useStored<Client>('desktopMcpClient',()=>'Codex',v=>clients.includes(v)?v:'Codex');
  const [mcp,chooseMcp]=useStored('desktopUseMcp',()=>true,v=>v!==false);
  const [copied,setCopied]=useState<MessageKey>();
  const [setup,setSetup]=useState<DesktopSetup>();
  const [busy,setBusy]=useState(false);
  const generation=useRef(0);

  async function check(test:boolean){
    const id=++generation.current;
    setBusy(true);
    try {
      const result=await invoke<DesktopSetup>('desktop_ai_setup',{test});
      if (generation.current===id) setSetup(result);
    } catch {
      if (generation.current===id) setSetup({error:'check_failed',nodePath:null,nodeVersion:null,scriptPath:null,localId:null,verified:false});
    } finally {
      if (generation.current===id) setBusy(false);
    }
  }
  useEffect(()=>{
    let live=true;
    queueMicrotask(()=>{ if (live) void check(false); });
    return ()=>{live=false;++generation.current;};
  },[session,automatic]);
  useEffect(()=>setCopied(undefined),[client,mcp,session,automatic,setup]);
  async function copy(value:string,message:MessageKey){
    try { await navigator.clipboard.writeText(value); setCopied(message); }
    catch { setCopied('复制失败，请允许访问剪贴板后重试。'); }
  }
  const commands=setup && setupCommands(setup,automatic,client);
  const issue=setup?.error==='local_bridge_unavailable' && !automatic ? null : setup?.error;
  const ready=!!commands && !busy;
  const testing=automatic && !!session;
  const fallback=<button className="button" type="button" onClick={()=>downloadFile('zeloc-desktop.mjs',script)}>
    <Download size={14}/>{t('下载备用脚本')}
  </button>;
  return <div className="ai-connect-steps">
    <div className="ai-step">
      <div className="ai-config-heading ai-check-head">
        <strong>{t('接入检测')}</strong>
        <button type="button" className="button" disabled={busy} onClick={()=>void check(testing)}>
          {t(busy?'检测中…':testing?'测试连接':'重新检测')}
        </button>
      </div>
      <div className="ai-check-list" role="status">
        <span data-good={!!setup?.nodeVersion && !issue?.startsWith('node_')}>Node.js {setup?.nodeVersion??'—'}</span>
        <span data-good={!!setup?.scriptPath}>{t('接入脚本')} {setup?.scriptPath?'✓':'—'}</span>
        <span data-good={!!session}>{t(session?'已授权':'未授权')}</span>
      </div>
      {!busy && issue && <p role="alert" className="form-error">{t(setupError[issue]??setupError.check_failed)}</p>}
      {issue?.startsWith('node_') && <button type="button" className="button ai-copy-url"
        onClick={()=>void copy('https://nodejs.org/en/download','已复制 Node.js 官网地址')}>{t('复制 Node.js 官网地址')}</button>}
      {issue==='script_missing' && fallback}
      {setup?.verified && testing && !busy && <p role="status" className="desktop-ai-state">
        {t('本机工具已读到设备列表。请在 AI 客户端调用 desktop_inspect 完成验证。')}
      </p>}
      {!issue && !busy && automatic && !setup?.verified && <p className="ai-config-note">{t(testing
        ?'点击测试连接，只读检查工具和设备列表，不发送仪器命令。'
        :'可先复制配置。开启「允许 AI 访问」后即可测试连接。')}</p>}
      {setup && <details>
        <summary>{t('查看检测路径')}</summary>
        <pre>{setup.nodePath??'—'}{'\n'}{setup.scriptPath??'—'}</pre>
      </details>}
    </div>
    <div className="ai-step">
      <strong>{t('选择接入方式')}</strong>
      <div className="segmented" role="group" aria-label={t('AI 接入方式')}>
        <button type="button" aria-pressed={mcp} onClick={()=>chooseMcp(true)}>{t('MCP · 工具接入')}</button>
        <button type="button" aria-pressed={!mcp} onClick={()=>chooseMcp(false)}>{t('CLI · 快速接入')}</button>
      </div>
      {mcp && <>
        <div className="ai-config-target">
          <select aria-label={t('AI 客户端')} value={client} onChange={e=>selectClient(e.target.value as Client)}>
            {clients.map(c=><option value={c} key={c}>{c==='JSON'?t('通用 JSON'):c}</option>)}
          </select>
          <button className="button primary" type="button" disabled={!ready}
            onClick={()=>commands && void copy(commands.config,'MCP 配置已复制')}><Copy size={14}/>{t('复制 MCP 配置')}</button>
        </div>
        <span className="mono ai-config-location">{configFiles[client]}</span>
        <p className="ai-config-note">{t('将 Zeloc 条目合并到客户端配置中，保留其他工具。保存后重新加载 MCP。')}</p>
        {commands && <details>
          <summary>{t('查看 MCP 配置')}</summary>
          <pre className="mono">{commands.config}</pre>
          {automatic && client==='Codex' && <button className="button" type="button"
            onClick={()=>void copy(commands.codex,'命令已复制，请先在 PowerShell 中运行。')}>{t('复制 Codex CLI 添加命令')}</button>}
        </details>}
      </>}
      {!automatic && <p className="ai-config-note">{t('需 Node.js 22 或更高版本。先运行连接命令，看到 ZELOC_DESKTOP 提示后，再粘贴临时连接串并回车。')}</p>}
      {(!mcp || !automatic) && <>
        <div className="ai-start">
          <button className="button primary" type="button" disabled={!ready||!session}
            onClick={()=>commands && void copy(commands.cli,'命令已复制，请先在 PowerShell 中运行。')}><Copy size={14}/>{t('复制连接命令')}</button>
          {!automatic && <button className="button" type="button" disabled={!session}
            onClick={()=>void copy(session,'连接串已复制，请粘贴到终端提示处。')}><Copy size={14}/>{t('复制临时连接串')}</button>}
        </div>
        {commands && <details><summary>{t('查看连接命令与首次提问示例')}</summary>
          <pre className="mono">{commands.cli}</pre>
          <p>{t('请运行以下命令，列出我的仪器及连接状态。')}</p><pre>{commands.inspect}</pre>
        </details>}
        <p className="ai-config-note">{t('看到 profiles 即验证成功。请勿把连接串发到聊天或保存到文件。')}</p>
      </>}
      {copied && <p className="desktop-ai-state" role="status">{t(copied)}</p>}
      {!automatic && mcp && <p className="ai-config-note">{t('配置中不保存连接串。请让客户端把当前终端的 ZELOC_DESKTOP 环境变量传给 MCP 子进程。')}</p>}
      {automatic && <p className="ai-config-note">{t('仅首次配置。重新授权后可继续使用，移动安装目录或更换账户后请重新复制。')}</p>}
      {mcp && <p className="ai-config-note">{t('首次提问示例：请调用 desktop_inspect，只列出环境和设备，不改变设置。')}</p>}
    </div>
    <details className="ai-support">
      <summary>{t('可选 · 给 AI 的操作说明（Skill）')}</summary>
      <p className="ai-config-note">{t('Skill 告诉 AI 如何使用已连接的工具，查找仪器、适配驱动和开发插件。无需另开连接。')}</p>
      {commands && <pre className="mono">{commands.skill}</pre>}
      <div className="ai-start">
        <button className="button" type="button" onClick={()=>downloadFile('SKILL.md',skill)}>
          <Download size={14}/>{t('下载桌面 Skill')}
        </button>
        {setup?.scriptPath && fallback}
      </div>
    </details>
  </div>;
}

function DesktopTask({bridge}: Pick<Controls,'bridge'>) {
  const {t}=useLanguage();
  const {task,simulation}=bridge;
  if (!task) return null;
  const {proposal:p,stage,preview,result,pluginResult,failure}=task;
  const title = p.type==='propose' ? '工作流' : p.type==='driver' ? '仪器驱动包'
    : p.type==='pluginManage' ? '插件操作' : '安装或升级插件';
  return <section className="desktop-ai-proposal">
    <div className="ai-config-heading">
      <strong>{t(title)} · {p.name}</strong>
      {stage!=='finished' && <span className="desktop-ai-state" role="status">
        {t(stage==='testing' ? '正在预跑，未访问实机' : p.type!=='propose' ? '执行中'
          : simulation ? '模拟执行中' : '实机执行中')}
      </span>}
      {p.type==='propose' && stage!=='finished' &&
        <button type="button" className="button" onClick={bridge.stop}>{t('停止工作流')}</button>}
    </div>
    {failure && !(p.type==='pluginManage' && failure===pluginResult?.response) && <p role="alert" className="form-error">{failure}</p>}
    {p.type==='propose' ? <>
      <details>
        <summary>{t('查看工作流步骤')} · {p.flow.nodes.length}</summary>
        <ol>{p.flow.nodes.map(n=><li key={n.id}>{t(nodeTaskLabel(n.data))}
          <pre className="mono">{JSON.stringify(n.data,null,2)}</pre></li>)}</ol>
      </details>
      {preview && <details>
        <summary>{t('预跑结果')} · {t(preview.status==='completed'?'通过':preview.status==='stopped'?'工作流已停止':'失败')}</summary>
        <WorkflowResults name={p.name} run={preview} />
      </details>}
      {result && <WorkflowResults name={p.name} run={result} />}
    </> : <>
      <div className="mono">{p.manifest.id} · v{p.manifest.version}</div>
      {p.type==='pluginManage' ? <DesktopPluginReview proposal={p} result={pluginResult} />
        : pluginResult && <div role="status" className={pluginResult.ok?'desktop-ai-state':'form-error'}>
          {t(pluginResult.ok?'已应用更改':'操作未完成')}
          {pluginResult.response && pluginResult.response!==failure && <pre>{pluginResult.response}</pre>}
        </div>}
    </>}
  </section>;
}

export function DesktopAiPanel({bridge,follow,setFollow}: Controls) {
  const {t,language}=useLanguage();
  const {session,task,simulation}=bridge;
  const accessHint=useId();
  const followHint=useId();
  // 跨日会话必须显示日期。按界面语言使用本机时区，避免同一钟点被理解为当天过期。
  const stamp=(at:number)=>new Date(at).toLocaleString(language,{dateStyle:'short',timeStyle:'medium',hour12:false});
  return <section className="ai-config-section desktop-ai">
    <div className="ai-step ai-access">
      <div className="ai-config-heading">
        <strong>{t('授权本机 AI')}</strong>
        <span>{t(simulation?'模拟环境':'实机环境')}</span>
      </div>
      <div className="ai-grants">
        <label>
          <button type="button" role="switch" className="switch" aria-checked={!!session} disabled={bridge.connecting}
            aria-label={t('允许 AI 访问')} aria-describedby={accessHint}
            onClick={()=>{if(session) bridge.close(); else void bridge.open();}}/>
          {t('允许 AI 访问')}
        </label>
        <label>
          <button type="button" role="switch" className="switch" aria-checked={bridge.automatic}
            aria-label={t('本机自动接入')} aria-describedby={accessHint} disabled={!!session||bridge.connecting}
            onClick={()=>bridge.setAutomatic(!bridge.automatic)}/>
          {t('本机自动接入')}
        </label>
        <label>
          <button type="button" role="switch" className="switch" aria-checked={follow}
            aria-label={t('界面响应 AI 操作')} aria-describedby={followHint} onClick={()=>setFollow(!follow)}/>
          {t('界面响应 AI 操作')}
        </label>
      </div>
      <div id={accessHint} className="ai-config-note">
        <strong className={simulation?'':'ai-hardware-warning'}>{t(simulation
          ? '模拟环境仅操作模拟仪器，配置和插件更改会保存。'
          : 'AI 可直接开启或改变实机输出。授权前请核对接线、负载和限值。')}</strong>
        <strong>{t(bridge.automatic?'开启访问后，同一 Windows 账户下的本机程序均可接入。仅在可信环境使用。':'手动模式仅允许持有临时连接串的程序接入。')}</strong>
        {session && <span>{t('切换接入模式前请先关闭访问。')} </span>}
        {t('授权后 24 小时内，AI 可读取档案和记录、修改配置、安装或删除插件、运行工作流，无需逐次确认。')}
      </div>
      {session && <div className="ai-session-time mono">
        <span>{t('到期时间')} {stamp(bridge.expires)}</span>
        {!!bridge.lastRequest && <span>{t('最近请求')} {stamp(bridge.lastRequest)}</span>}
      </div>}
      <p className="ai-config-note">
        {t('关闭访问、切换环境或到期时，授权失效并停止本次 AI 工作流。')}
        {!simulation && <> {t('已发送的仪器指令无法撤回。')}</>}
      </p>
      <p id={followHint} className="ai-config-note">{t(follow
        ? '界面会跟随 AI 操作。关闭响应后可在后台工作。'
        : '当前页面保持不变，AI 的配置和结果仍会保存。')}</p>
    </div>
    <details className="ai-support">
      <summary>{t('自动测试与插件示例')}</summary>
      <ul>
        <li>{t('仅在模拟环境中，用万用表和电源扫描 IV 曲线，运行后导出带图报告和 CSV。若有多台同类仪器，先让我选。')}</li>
        <li>{t('检查示波器和信号源能否做波特图，只列出缺少的参数和连接问题，先不运行。')}</li>
        <li>{t('为指定型号生成组合插件，用样例数据试算，列出面板、控件和节点的效果，先不安装。')}</li>
      </ul>
    </details>
    {bridge.error && <p role="alert" className="form-error">{t(bridge.error)}</p>}
    {task ? <>
      <DesktopTask key={task.proposal.id} bridge={bridge}/>
      <details><summary>{t('接入方式与操作说明')}</summary><ConnectionSteps bridge={bridge}/></details>
    </> : <ConnectionSteps bridge={bridge}/>}
  </section>;
}
