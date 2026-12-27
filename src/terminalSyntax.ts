export type TerminalSuggestion = { value: string; description?: string };

export function commandKey(value: string) {
  return value.trim().replace(/^:?([^\s;,"']+)/, (_, header: string) => header.toUpperCase());
}

// SCPI 关键字和枚举不区分大小写，文件名等字符串参数必须逐字匹配。
// 引号内的双写引号仍然属于字符串。Python 的 query_demo 使用相同规则。
const quoted = /"(?:""|[^"])*"|'(?:''|[^'])*'/g;
const replyParts = new RegExp(quoted.source + '|[^"\']+', 'g');

export function replyKey(value: string) {
  return value.trim().replace(/^:/, '').replace(replyParts,
    (part) => /^["']/.test(part) ? part : part.toUpperCase());
}

// 参考资料中的 #、(value) 和函数表达式是作者使用的模板，不能直接发给仪器。
// 与 engine/scpi_syntax.py 同步。保留通道列表、进制数、数据块和普通引号内容。
const placeholder = /[<>{}\[\]|]|\.\.\.|%[-+.\d]*[sdifge]/i;
const hashPlaceholder = /#(?!(?:h[\da-f]+|q[0-7]+|b[01]+)(?:[\s,)]|$)|\d)/i;
const sourceExpression = /\(\s*(?:\\?\s*\)|\w+\s*\(|[^()@]*\b(?:value\d*|channel|selectedChannel)\b)/i;

export function hasUnresolvedTemplate(value: string) {
  const outside = value.replace(quoted, (part) =>
    /^(?:#|<[\w .:-]+>|\{[\w .:-]+\}|\(value\d*\))$/i.test(part.slice(1, -1).trim()) ? '#' : ' ');
  return placeholder.test(outside) || hashPlaceholder.test(outside) || sourceExpression.test(outside);
}

export function isReadCommand(command: string) {
  if (/[\r\n]/.test(command)) return false;
  const headers = command.replace(quoted, '""').split(';')
    .map((part) => part.trim()).filter(Boolean);
  return headers.length > 0 && headers.every((part) => /^[\w:*]+\?(?:\s|$)/.test(part));
}

export function terminalSuggestions(value: string, options: TerminalSuggestion[], showExact = false) {
  const exact = commandKey(value);
  const query = exact.toUpperCase();
  const matches = new Map<string, TerminalSuggestion>();
  for (const option of options) {
    const key = commandKey(option.value);
    if (!key) continue;
    const previous = matches.get(key);
    if (previous) {
      if (!previous.description && option.description) matches.set(key, option);
    } else if (matches.size < 10 && key.toUpperCase().startsWith(query) && (showExact || key !== exact)) {
      matches.set(key, option);
    }
  }
  return [...matches.values()];
}

type Token = { text: string; kind?: 'header' | 'query' | 'number' | 'string' | 'separator' };

// 字符串优先匹配，SCPI 引号中的分号、问号及转义引号保留原样。
const tokenPattern = /"(?:""|[^"\r\n])*"?|'(?:''|[^'\r\n])*'?|[\r\n]+|[^\S\r\n]+|[;,]|[^\s;,"']+/g;
const numericArgument = /^(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?[a-z%]*|#(?:h[0-9a-f]+|q[0-7]+|b[01]+))$/i;

export function terminalTokens(value: string): Token[] {
  const tokens: Token[] = [];
  let header = true;
  for (const [text] of value.matchAll(tokenPattern)) {
    if (text === ';' || text === ',' || /^[\r\n]/.test(text)) {
      tokens.push({ text, kind: 'separator' });
      if (text !== ',') header = true;
    } else if (/^\s/.test(text)) {
      tokens.push({ text });
    } else if (/^["']/.test(text)) {
      tokens.push({ text, kind: 'string' });
      header = false;
    } else if (header) {
      if (text.endsWith('?')) tokens.push({ text: text.slice(0, -1), kind: 'header' }, { text: '?', kind: 'query' });
      else tokens.push({ text, kind: 'header' });
      header = false;
    } else {
      tokens.push({ text, kind: numericArgument.test(text) ? 'number' : undefined });
    }
  }
  return tokens;
}
