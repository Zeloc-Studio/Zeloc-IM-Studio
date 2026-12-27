import type { CommandReply } from './engine';
import { hasUnresolvedTemplate } from './terminalSyntax';

export type TerminalScript = { id: string; name: string; text: string };
export type ScriptLine = { line: number; command: string };
export type ScriptResult =
  | { status: 'completed' | 'stopped'; count: number }
  | { status: 'failed'; count: number; line: number; response?: string };

export const maxTerminalScriptSize = 64 * 1024;

export function scriptLines(text: string): ScriptLine[] {
  return text.replace(/^\uFEFF/, '').split(/\r\n?|\n/).flatMap((value, index) => {
    const command = value.trim();
    return command ? [{ line: index + 1, command }] : [];
  });
}

// 与仪器引擎的单条 ASCII SCPI 规则保持一致。
export function physicalCommandKind(command: string) {
  if (command.length > 1024 || /[^\x20-\x7E]|;/.test(command)) return;
  const header = /^(?:\*[A-Z][A-Z0-9_]*|:?[A-Z][A-Z0-9_]*(?::[A-Z][A-Z0-9_]*)*)(\?)?(?: |$)/i.exec(command.trim());
  if (!header || hasUnresolvedTemplate(command)) return;
  return header[1] ? 'query' : 'write';
}

export function physicalCommandIssue(command: string, script = false) {
  if (command.length <= 1024 && hasUnresolvedTemplate(command)) return '请先将命令模板中的占位符替换为实际参数。';
  return script ? '每行请输入一条有效的实机 SCPI 指令。' : '请输入一条有效的实机 SCPI 指令。';
}

export function invalidPhysicalScriptLine(lines: ScriptLine[]) {
  return lines.find(({ command }) => !physicalCommandKind(command));
}

export function restoreTerminalScripts(value: TerminalScript[]) {
  const ids = new Set<string>();
  if (!Array.isArray(value)) return [];
  return value.filter((entry) => {
    if (!entry || typeof entry.id !== 'string' || typeof entry.name !== 'string' || typeof entry.text !== 'string' ||
        !entry.id || !entry.name.trim() || ids.has(entry.id)) return false;
    ids.add(entry.id);
    return true;
  });
}

export async function executeTerminalScript(lines: ScriptLine[], send: (command: string) => Promise<CommandReply | undefined>,
    signal: AbortSignal, progress: (line: ScriptLine) => void): Promise<ScriptResult> {
  let count = 0;
  for (const line of lines) {
    if (signal.aborted) return { status: 'stopped', count };
    progress(line);
    let reply;
    try {
      reply = await send(line.command);
    } catch (error) {
      if (signal.aborted) return { status: 'stopped', count };
      return { status: 'failed', count, line: line.line, response: String(error) };
    }
    if (reply?.supported && !reply.error) count += 1;
    if (signal.aborted) return { status: 'stopped', count };
    if (!reply?.supported || reply.error) return { status: 'failed', count, line: line.line, response: reply?.response };
  }
  return { status: 'completed', count };
}
