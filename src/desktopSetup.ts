// 只生成本机使用的启动参数。安装标识用于定位管道，任何模板均不包含会话密钥。
export type DesktopSetup = {
  nodePath: string | null; nodeVersion: string | null; scriptPath: string | null;
  localId: string | null; error: string | null; verified: boolean;
};

export const clients = ['Codex','Claude Desktop','Claude Code','Cursor','VS Code','JSON'] as const;
export type Client = typeof clients[number];
export const configFiles: Record<Client,string> = {
  Codex: '~/.codex/config.toml',
  'Claude Desktop': '%APPDATA%/Claude/claude_desktop_config.json',
  'Claude Code': '.mcp.json',
  Cursor: '~/.cursor/mcp.json',
  'VS Code': '.vscode/mcp.json',
  JSON: 'mcpServers · stdio',
};

export function nodePath(path:string) {
  return path.replace(/^\\\\\?\\UNC\\/i,'\\\\').replace(/^\\\\\?\\(?=[a-z]:\\)/i,'').replaceAll('\\','/');
}
const quote=(value:string)=>"'" + value.replaceAll("'","''") + "'";

export function setupCommands(setup:DesktopSetup, automatic:boolean, client:Client) {
  const major=/^v(\d+)\.\d+\.\d+$/.exec(setup.nodeVersion??'');
  if (!setup.nodePath || !setup.scriptPath || !major || Number(major[1])<22) return;
  const command=nodePath(setup.nodePath);
  const script=nodePath(setup.scriptPath);
  if (![command,script].every(p=>/^(?:[a-z]:\/|\/\/[^/]+\/)/i.test(p)&&!/\p{Cc}/u.test(p))) return;
  if (automatic && !/^[a-f0-9]{64}$/.test(setup.localId??'')) return;
  const base=automatic ? [script,'--local',setup.localId!] : [script];
  const args=[...base,'mcp'];
  const inspect='& '+[command,...base,'inspect'].map(quote).join(' ');
  const cli=(automatic ? '' : "$env:ZELOC_DESKTOP = [Net.NetworkCredential]::new('', (Read-Host ZELOC_DESKTOP -AsSecureString)).Password; ")+inspect;
  const codex='codex mcp add zeloc -- '+[command,...args].map(quote).join(' ');
  let config:string;
  if(client==='Codex'){
    const env=automatic?'':'\nenv_vars = ["ZELOC_DESKTOP"]';
    config='[mcp_servers.zeloc]\ncommand = '+JSON.stringify(command)+'\nargs = '+JSON.stringify(args)+env;
  } else {
    const root=client==='VS Code'?'servers':'mcpServers';
    const simple=client==='Claude Desktop'||client==='Cursor';
    config=JSON.stringify({[root]:{zeloc:{...(!simple && {type:'stdio'}),command,args}}},null,2);
  }
  return {config,cli,codex,inspect,skill:script.replace(/zeloc-desktop\.mjs$/i,'zeloc-desktop/SKILL.md')};
}
