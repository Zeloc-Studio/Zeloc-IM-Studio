#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

const defaultPort = '4177';
const timeoutMs = 15_000;
const help = `Zeloc I&M Studio CLI · AI simulation

Usage
  node zeloc-cli.mjs [--port <port>] status
  node zeloc-cli.mjs [--port <port>] tools
  node zeloc-cli.mjs [--port <port>] nodes [presetId]
  node zeloc-cli.mjs [--port <port>] draft [JSON | @file | -]
  node zeloc-cli.mjs [--port <port>] read [scope] [id]
  node zeloc-cli.mjs [--port <port>] call <tool> [JSON | @file | -]
  node zeloc-cli.mjs --help

Start the local AI preview with npm run ai.
The default port is 4177. LABDECK_AI_PORT or --port can select another port.
The CLI only connects to 127.0.0.1 and runs against the simulation service.
Enable AI app access in the preview before using read, app_read or app_apply.
Use tools to see input schemas. Use - to read a JSON object from standard input.
`;

function endpoint(port) {
  if (!/^\d+$/.test(port) || !Number.isInteger(Number(port)) || Number(port) < 1 || Number(port) > 65_535) {
    throw new Error('Port must be an integer from 1 through 65535.');
  }
  return 'http://127.0.0.1:' + Number(port);
}

async function request(url, options) {
  try {
    return await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new Error('The local AI service did not respond in time. Check the current state before repeating a change.');
    }
    throw new Error('Cannot connect to ' + new URL(url).origin + '. Start the AI preview with npm run ai.');
  }
}

async function jsonResponse(response) {
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('The local service did not return JSON (HTTP ' + response.status + ').');
  }
  try {
    return await response.json();
  } catch {
    throw new Error('The local service returned invalid JSON.');
  }
}

async function invoke(origin, method, params, protocolVersion) {
  const notification = method === 'notifications/initialized';
  const response = await request(origin + '/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(protocolVersion ? { 'MCP-Protocol-Version': protocolVersion } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', ...(notification ? {} : { id: 1 }), method, params }),
  });
  if (notification && response.ok) {
    await response.body?.cancel();
    return;
  }
  const reply = await jsonResponse(response);
  if (reply?.error) throw new Error(reply.error.message || 'The local service rejected the MCP request.');
  if (!response.ok || reply?.jsonrpc !== '2.0' || reply.id !== 1 || !Object.hasOwn(reply, 'result')) {
    throw new Error('The local service returned an invalid MCP reply (HTTP ' + response.status + ').');
  }
  return reply.result;
}

async function connect(origin) {
  const server = await invoke(origin, 'initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'zeloc-cli', version: '1.0.0' },
  });
  const protocol = server?.protocolVersion;
  if (server?.serverInfo?.name !== 'labdeck' || typeof protocol !== 'string' || !protocol) {
    throw new Error('The local endpoint is not the Zeloc I&M Studio MCP service.');
  }
  await invoke(origin, 'notifications/initialized', undefined, protocol);
  return (method, params) => invoke(origin, method, params, protocol);
}

async function toolArguments(input) {
  if (input === undefined) return {};
  const text = input === '-' ? await readStandardInput()
    : input.startsWith('@') ? await readFile(input.slice(1), 'utf8') : input;
  let args;
  try {
    // Windows PowerShell may write a UTF-8 byte order mark when saving JSON files.
    args = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('Tool input must be a JSON object. Use @file or - if shell quoting changes the argument.');
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Tool input must be a JSON object.');
  return args;
}

async function readStandardInput() {
  process.stdin.setEncoding('utf8');
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  return input;
}

function print(value) {
  console.log(JSON.stringify(value, null, 2));
}

async function main() {
  const { values, positionals: [command, ...args] } = parseArgs({
    options: { port: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
    allowPositionals: true,
  });
  if (values.help || command === undefined) {
    console.log(help);
    return;
  }

  const origin = endpoint(values.port ?? process.env.LABDECK_AI_PORT ?? defaultPort);
  let tool, params;
  switch (command) {
    case 'status': {
      if (args.length) throw new Error('Usage: status');
      const response = await request(origin + '/api/ai/status', { headers: { Accept: 'application/json' } });
      const status = await jsonResponse(response);
      if (!response.ok || status?.mode !== 'simulation') {
        throw new Error('The local endpoint is not the Zeloc I&M Studio simulation service.');
      }
      print(status);
      return;
    }
    case 'tools':
      if (args.length) throw new Error('Usage: tools');
      print(await (await connect(origin))('tools/list'));
      return;
    case 'nodes':
      if (args.length > 1) throw new Error('Usage: nodes [presetId]');
      tool = 'list_workflow_nodes';
      params = args.length ? { id: args[0] } : {};
      break;
    case 'draft':
      if (args.length > 1) throw new Error('Usage: draft [JSON | @file | -]');
      tool = 'draft_workflow';
      params = await toolArguments(args[0]);
      break;
    case 'read':
      if (args.length > 2) throw new Error('Usage: read [scope] [id]');
      tool = 'app_read';
      params = { scope: args[0] ?? 'overview', ...(args[1] === undefined ? {} : { id: args[1] }) };
      break;
    case 'call':
      if (args.length < 1 || args.length > 2) throw new Error('Usage: call <tool> [JSON | @file | -]');
      tool = args[0];
      params = await toolArguments(args[1]);
      break;
    default:
      throw new Error('Unknown command: ' + command + '. Use --help to see available commands.');
  }
  const result = await (await connect(origin))('tools/call', { name: tool, arguments: params });
  // Keep tool failures machine-readable on stdout and signal the failure with a nonzero exit.
  print(result.structuredContent ?? result);
  if (result.isError) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error('zeloc-cli: ' + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
}
