import { useEffect, useId, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import type { MouseEvent } from 'react';
import { Copy, Download, ExternalLink, Plug, RefreshCw, Terminal } from 'lucide-react';
import skillFile from '../.agents/skills/labdeck-sim/SKILL.md?raw';
import cliFile from '../server/zeloc-cli.mjs?raw';
import { aiPreviewUrl, defaultAiPort, isAiPreview } from './aiConnection';
import type { AiConnectionStatus } from './aiConnection';
import { DesktopAiPanel } from './DesktopAiPanel';
import type { useDesktopAi } from './useDesktopAi';
import { Dialog } from './Dialog';
import { useLanguage } from './i18n';
import type { MessageKey } from './i18n';
import { downloadFile, timeLabel } from './model';
import type { AiWorkspaceActivity, useAiWorkspace } from './useAiWorkspace';

const stateLabels = {
  standalone: '独立模式',
  checking: '检测中',
  offline: '服务离线',
  ready: '服务就绪',
  active: '客户端活跃',
} satisfies Record<string, MessageKey>;
const activityWindow = 60_000;
const connectionTabs = ['MCP', 'Skill', 'CLI'] as const;

const appStates = {
  off: 'AI 操作已暂停', connecting: '正在连接界面', ready: 'AI 可操作',
  occupied: '另一标签页已连接', suspended: '等待开启模拟环境', offline: '服务离线',
} satisfies Record<string, MessageKey>;
const actionLabels = {
  navigate: '切换界面',
  'device.add': '添加仪器', 'device.profile': '编辑档案', 'device.setting': '调整仪器设置',
  'device.scope': '采集设置', 'device.panel': '调整设备面板', 'device.command': '发送指令',
  'workbench.add': '添加工作台', 'workbench.configure': '配置工作台',
  'widget.add': '添加控件', 'widget.update': '编辑控件', 'widget.remove': '删除控件',
  'recording.start': '开始记录', 'recording.stop': '停止记录',
  'workflow.add': '新建工作流', 'workflow.update': '编辑工作流', 'workflow.start': '运行工作流', 'workflow.control': '控制工作流',
  'settings.update': '修改设置', 'settings.chart': '调整图表样式', 'plugin.enable': '调整插件状态',
} satisfies Record<AiWorkspaceActivity['type'], MessageKey>;

export function AiStatus({ workspace, desktop }: { workspace: ReturnType<typeof useAiWorkspace>; desktop?: ReturnType<typeof useDesktopAi> }) {
  const { t } = useLanguage();
  const enabled = isAiPreview();
  const previewUrl = enabled ? window.location.origin : aiPreviewUrl(workspace.follow);
  const mcpUrl = new URL('/mcp', previewUrl).href;
  const [open, setOpen] = useState(false);
  const hasDesktop = !!desktop && !enabled && isTauri();
  const connectionTitle = t('AI 接入');
  const [tab, setTab] = useState<typeof connectionTabs[number]>('MCP');
  const [status, setStatus] = useState<AiConnectionStatus | null>();
  const [checkedAt, setCheckedAt] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [feedback, setFeedback] = useState<MessageKey>();
  const uiResponseHint = useId();
  const lastActivity = status?.lastClientActivityAt ?? null;
  const recent = lastActivity !== null && checkedAt - lastActivity < activityWindow;
  const state = !enabled ? 'standalone' : status === undefined ? 'checking'
    : status === null ? 'offline' : recent ? 'active' : 'ready';
  const latest = workspace.history[0];
  const workspaceStatus = workspace.state === 'ready' && !workspace.follow
    ? 'AI 后台模式' : appStates[workspace.state];
  const caption = hasDesktop ? t(desktop.pending ? '执行中' : desktop.connecting ? '正在开启' : desktop.session ? '已授权' : '未授权')
    : t(enabled ? workspaceStatus : stateLabels[state]);
  const activityLabel = (entry: AiWorkspaceActivity) => t(actionLabels[entry.type]) + (entry.label ? ' · ' + entry.label : '');
  const activityStatus = (entry: AiWorkspaceActivity) => t(entry.status === 'running' ? '执行中' : entry.status === 'done' ? '已应用'
    : entry.code === 'stale' ? '状态已变化，AI 需要重新读取。'
    : entry.code === 'human_editing' ? '正在手动编辑，AI 稍后重试。'
    : entry.code === 'follow_off' ? '界面响应已关闭' : '操作未完成');

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]);
        const response = await fetch('/api/ai/status', { cache: 'no-store', signal });
        if (!response.ok) throw new Error('MCP service unavailable');
        const next: AiConnectionStatus = await response.json();
        if (!controller.signal.aborted) {
          setStatus(next);
          setCheckedAt(Date.now());
        }
      } catch {
        if (!controller.signal.aborted) setStatus(null);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(check, 4000);
      }
    }
    void check();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [enabled, refresh]);

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback('已复制');
    } catch {
      setFeedback('无法访问剪贴板，请手动复制。');
    }
  }

  function openPreview(event: MouseEvent<HTMLAnchorElement>) {
    if (!isTauri()) return;
    event.preventDefault();
    setFeedback(undefined);
    // 桌面与浏览器各自保存数据。链接只传递界面模式，授权由预览自己处理。
    void invoke('open_instrument_web_ui', { address: previewUrl }).catch(() => setFeedback('无法打开浏览器，请复制 AI 预览地址。'));
  }

  const codexCommand = 'codex mcp add labdeck --url ' + mcpUrl;
  const cliPort = new URL(previewUrl).port || '80';
  const cliCommand = 'node zeloc-cli.mjs' + (cliPort === String(defaultAiPort) ? '' : ' --port ' + cliPort);
  const cliExamples = [
    ['检查服务', 'status'], ['列出可用工具', 'tools'], ['读取当前界面', 'read overview'],
  ] satisfies [MessageKey, string][];
  const example = '$labdeck-sim ' + t('用 Zeloc I&M Studio 跑一次模拟 RC 低通扫频，告诉我截止频率。');

  return <>
    <button type="button" className="ai-status-trigger" data-pending={desktop?.pending} data-state={desktop?.session ? "active" : state} aria-haspopup="dialog"
      aria-expanded={open} aria-label={connectionTitle} aria-description={caption}
      title={enabled && latest && workspace.follow ? activityLabel(latest) : caption}
      onClick={() => { setFeedback(undefined); setOpen(true); }}>
      <Plug size={13} aria-hidden="true" />
      <strong>{connectionTitle}</strong>
      <span className="ai-status-indicator" aria-hidden="true" />
      <span className="ai-status-caption" aria-hidden="true">{caption}</span>
    </button>
    {enabled && workspace.follow && latest && <span className="ai-last-action" role="status" title={activityLabel(latest)} data-status={latest.status}>
      AI · {activityLabel(latest)}{latest.status === 'failed' && ' · ' + t('操作未完成')}
    </span>}
    {open && <Dialog title={connectionTitle} close={() => setOpen(false)} className="ai-status-dialog">
      <div className="ai-status-content">
        {hasDesktop && <DesktopAiPanel bridge={desktop}
          follow={workspace.follow} setFollow={workspace.setFollow} />}
        <details className="ai-web-preview" open={!hasDesktop}>
          <summary>{t(hasDesktop ? '高级 · 独立浏览器模拟预览' : '浏览器模拟预览')}</summary>
          <p className="ai-config-note">{t('仅连接浏览器模拟服务。这里的配置、数据和授权与桌面客户端分开。')}</p>
          <div className="segmented ai-connection-tabs" role="group" aria-label={t('AI 接入方式')}>
            {connectionTabs.map((item) => <button key={item} type="button" aria-pressed={tab === item}
              onClick={() => { setTab(item); setFeedback(undefined); }}>{item}</button>)}
          </div>
          <section className="ai-config-section">
            {!hasDesktop && <>
              <div className="ai-app-controls">
                <label><input type="checkbox" role="switch" checked={workspace.follow} aria-describedby={uiResponseHint}
                  onChange={(event) => workspace.setFollow(event.target.checked)} />{t('界面响应 AI 操作')}</label>
                {enabled && <label><input type="checkbox" role="switch" checked={workspace.access}
                  onChange={(event) => workspace.setAccess(event.target.checked)} />{t('允许 AI 访问当前界面')}</label>}
              </div>
              <p id={uiResponseHint} className="ai-config-note">
                {t(enabled ? '关闭后，AI 在后台执行和保存结果，当前页面保持原位。'
                  : '此开关用于 AI 模拟预览。已打开的预览可在同一位置修改。')}
              </p>
            </>}
            {!enabled && <div className="ai-start">
              <p className="ai-config-note">{t('运行 {command} 后打开 AI 预览。', { command: 'npm run ai' })}</p>
              <a className="button" href={previewUrl} target="_blank" rel="noreferrer" onClick={openPreview}>
                <ExternalLink size={13} />{t('打开 AI 预览')}
              </a>
              <button className="icon-button" type="button" aria-label={t('复制 AI 预览地址')} title={t('复制 AI 预览地址')}
                onClick={() => void copy(previewUrl)}><Copy size={14} /></button>
            </div>}
          </section>
          {tab === 'MCP' && <section className="ai-config-section">
            <div className="ai-config-heading">
              <h3>{t('MCP 连接')}</h3>
              <span className="ai-service-state" data-state={state} role="status">
                <span className="ai-status-indicator" aria-hidden="true" />{t(stateLabels[state])}
              </span>
              {enabled && <button type="button" className="icon-button" aria-label={t('刷新连接状态')} title={t('刷新连接状态')}
                onClick={() => { setStatus(undefined); setRefresh((value) => value + 1); }}><RefreshCw size={14} /></button>}
            </div>
            {status && <p className="ai-config-note">{lastActivity === null ? t('等待 MCP 客户端连接。')
              : t('最近客户端活动 {time}', { time: timeLabel(lastActivity) })}</p>}
            <div className="ai-config-field">
              <span>{t('MCP 服务地址')}</span>
              <div className="ai-config-copy"><code>{mcpUrl}</code>
                <button type="button" className="icon-button" aria-label={t('复制 MCP 地址')} title={t('复制 MCP 地址')}
                  onClick={() => void copy(mcpUrl)}><Copy size={14} /></button>
              </div>
            </div>
            <div className="ai-config-field">
              <span>{t('Codex 注册命令')}</span>
              <div className="ai-config-copy"><code>{codexCommand}</code>
                <button type="button" className="icon-button" aria-label={t('复制注册命令')} title={t('复制注册命令')}
                  onClick={() => void copy(codexCommand)}><Copy size={14} /></button>
              </div>
            </div>
          </section>}
          {enabled && <section className="ai-config-section">
            <div className="ai-config-heading">
              <h3>{t('AI 协作')}</h3><span className="ai-config-note" role="status">{t(workspaceStatus)}</span>
            </div>
            {workspace.history.length > 0 && <div className="ai-activity-list" role="log" aria-label={t('AI 操作记录')}>
              {workspace.history.map((entry) => <div key={entry.id} className="ai-activity" data-status={entry.status} title={entry.message}>
                <time>{timeLabel(entry.started)}</time>
                <span>{activityLabel(entry)}{entry.detail && <code>{entry.detail}</code>}</span>
                <span>{activityStatus(entry)}</span>
              </div>)}
            </div>}
          </section>}
          {tab === 'Skill' && <section className="ai-config-section">
            <div className="ai-config-heading">
              <h3>Skill <code>labdeck-sim</code></h3>
              <button type="button" className="button" onClick={() => downloadFile('SKILL.md', skillFile, 'text/markdown;charset=utf-8')}>
                <Download size={14} />{t('下载 Skill')}
              </button>
            </div>
            <div className="ai-config-copy"><code>{example}</code>
              <button type="button" className="icon-button" aria-label={t('复制 Skill 示例')} title={t('复制 Skill 示例')}
                onClick={() => void copy(example)}><Copy size={14} /></button>
            </div>
          </section>}
          {tab === 'CLI' && <section className="ai-config-section">
            <div className="ai-config-heading">
              <h3><Terminal size={14} aria-hidden="true" /> {t('命令行接入')}</h3>
              <button type="button" className="button" onClick={() => downloadFile('zeloc-cli.mjs', cliFile)}>
                <Download size={14} />{t('下载 CLI')}
              </button>
            </div>
            <p className="ai-config-note">{t('下载脚本后，用 Node.js 22 或更新版本在脚本所在目录运行。CLI 连接同一个本地模拟服务。')}</p>
            {cliExamples.map(([label, command]) => <div key={command} className="ai-config-field">
              <span>{t(label)}</span>
              <div className="ai-config-copy"><code>{cliCommand} {command}</code>
                <button type="button" className="icon-button" aria-label={t('复制命令')} title={t('复制命令')}
                  onClick={() => void copy(cliCommand + ' ' + command)}><Copy size={14} /></button>
              </div>
            </div>)}
            <p className="ai-config-note">{t('读取或操作当前界面前，请在 AI 预览中开启模拟环境和「允许 AI 访问当前界面」。')}</p>
          </section>}
          {feedback && <p className="ai-config-note ai-copy-feedback" role="status">{t(feedback)}</p>}
        </details>
      </div>
    </Dialog>}
  </>;
}
