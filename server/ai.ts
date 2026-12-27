import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { version } from '../package.json';
import { defaultAiPort } from '../src/aiConnection';
import type { AiConnectionStatus, AiRunSnapshot } from '../src/aiConnection';
import { engine } from '../src/engine';
import { meterValue } from '../src/simulatedControls';
import { defaultSetting } from '../src/instrumentSettings';
import { draftSchema, prepareWorkflow, workflowCatalog } from '../src/aiWorkflowDraft';
import { extensionContributions, nodeContract, nodeFromExtension, readExtension } from '../src/extensions';
import { defaultDevices as devices } from '../src/defaultDevices';
import { workflowCsv } from '../src/workflowData';
import { listRunItems, listRuns, readRun, runsEtag, runSummary, startInput, startRun, stopRun, workflows } from './aiRuns';
import { appActionSchema, appReadSchema } from '../src/aiWorkspaceProtocol';
import type { AppBridgeTick, AppReply } from '../src/aiWorkspaceProtocol';
import { createAppBridge } from './appBridge';

const mode = 'simulation';
const runInput = { runId: z.uuid() };
const readOnlyHint = { readOnlyHint: true, openWorldHint: false };
const simulatedChanges = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
let lastClientActivityAt: number | null = null;
const bridge = createAppBridge();
const receiptSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), data: z.record(z.string(), z.unknown()) }),
  z.object({ ok: z.literal(false), code: z.string(), message: z.string(), currentRevision: z.string().optional(),
    details: z.record(z.string(), z.unknown()).optional() }),
]);
const tickSchema: z.ZodType<AppBridgeTick> = z.strictObject({
  client: z.uuid(), enabled: z.boolean(), simulation: z.boolean(),
  receipt: z.object({ id: z.uuid(), reply: receiptSchema }).optional(),
});

function appToolResult(reply: AppReply) {
  const result = { mode, ...reply };
  return { isError: !reply.ok, content: [{ type: 'text' as const, text: JSON.stringify(result) }], structuredContent: result };
}

function recordMcpActivity() {
  lastClientActivityAt = Date.now();
}

function toolResult(data: () => Record<string, unknown>) {
  recordMcpActivity();
  try {
    const result = { mode, ...data() };
    return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], structuredContent: result };
  } catch (error) {
    const result = { mode, error: error instanceof Error ? error.message : 'Tool failed.' };
    return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
  }
}

function requireRun(id: string) {
  const run = readRun(id);
  if (!run) throw new Error('Unknown run ID.');
  return run;
}

function createMcp() {
  const mcp = new McpServer({ name: 'labdeck', version }, {
    instructions: 'Zeloc I&M Studio simulation only. Use app_read and app_apply to share the current preview with the user. Read the target revision before editing. On stale or unconfirmed, read again and incorporate manual changes before retrying. The standalone template tools work without an app tab. Never present simulated values as real readings.',
  });
  mcp.server.oninitialized = recordMcpActivity;
  mcp.registerTool('app_read', {
    description: 'Read the active simulation interface, device settings and readings, workbench widgets, workflow definitions, workflowCatalog presets, unsaved workflowDraft previews and runs, record data, or settings. Device details include physicalProfileCapabilities from static profiles. These do not grant control or indicate current hardware status. Use the returned IDs and revisions for app_apply.',
    inputSchema: appReadSchema, annotations: readOnlyHint,
  }, async (input, { signal }) => {
    recordMcpActivity();
    return appToolResult(await bridge.submit({ read: input }, signal));
  });
  mcp.registerTool('app_apply', {
    description: 'Operate in the active simulation interface. Follow the action schema. Supply the revision for the affected resource. If stale, reread and merge with the user’s changes. Operations are visible to the user.',
    inputSchema: { action: appActionSchema },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, async ({ action }, { signal }) => {
    recordMcpActivity();
    return appToolResult(await bridge.submit({ action }, signal));
  });
  mcp.registerTool('list_instruments', {
    description: 'List the built-in simulated instruments and their IDs.', annotations: readOnlyHint,
  }, () => toolResult(() => ({ devices: devices.map(({ id, model, vendor, kind }) => ({ id, model, vendor, kind })) })));
  mcp.registerTool('validate_extension', {
    description: 'Validate a Zeloc I&M Studio v2 or v3 plug-in manifest before importing it in the Plug-ins page. Returns contribution names and types or the field path to fix.',
    inputSchema: { manifest: z.record(z.string(), z.unknown()) }, annotations: readOnlyHint,
  }, ({ manifest }) => toolResult(() => {
    const result = readExtension(manifest);
    return result.manifest ? {
      valid: true, id: result.manifest.id, schema: result.manifest.schema,
      contributions: extensionContributions(result.manifest).map(({ id, name, contribution }) => ({ id, name, type: contribution.type,
        ...(contribution.type === 'workflow' ? nodeContract(nodeFromExtension(contribution, devices)) : {}) })),
    } : { valid: false, path: result.path };
  }));
  mcp.registerTool('read_dc_voltage', {
    description: 'Take a simulated DC voltage reading in volts from a built-in multimeter.',
    inputSchema: { deviceId: z.enum(devices.filter((item) => item.kind === 'dmm').map((item) => item.id)) }, annotations: readOnlyHint,
  }, ({ deviceId }) => toolResult(() => {
    const time = Date.now();
    const value = meterValue(engine.read(time), deviceId, defaultSetting);
    return { deviceId, value, unit: 'V', timestamp: new Date(time).toISOString() };
  }));
  mcp.registerTool('list_workflow_nodes', {
    description: 'List built-in workflow presets, simulated defaults, data ports and supported instrument fields. For active devices and installed plugins use app_read scope workflowCatalog.',
    inputSchema: { id: z.string().max(80).optional(), language: z.enum(['zh-CN', 'en']).default('zh-CN') },
    annotations: readOnlyHint,
  }, ({ id, language }) => toolResult(() => {
    const catalog = workflowCatalog(devices, [], language);
    return { ...catalog, presets: catalog.presets.filter(p => !id || p.id === id) };
  }));
  mcp.registerTool('draft_workflow', {
    description: 'Prepare, edit and check an unsaved simulated workflow with built-in devices. Pass steps for a blank flow, a template or a workflow for further edits. Does not execute or save. Use app_read workflowDraft for IDs from a shared workspace.',
    inputSchema: draftSchema, annotations: readOnlyHint,
  }, input => toolResult(() => prepareWorkflow(input, devices, [], 'zh-CN')));
  mcp.registerTool('list_workflows', {
    description: 'List the workflow templates available to run in simulation.', annotations: readOnlyHint,
  }, () => toolResult(() => ({ workflows })));
  mcp.registerTool('start_workflow', {
    description: 'Start a built-in simulated workflow. Returns a run ID immediately.',
    inputSchema: startInput, annotations: simulatedChanges,
  }, (input) => toolResult(() => startRun(input)));
  mcp.registerTool('list_workflow_runs', {
    description: 'List recent simulated runs and their current status, most recent first.', annotations: readOnlyHint,
  }, () => toolResult(() => ({ runs: listRuns() })));
  mcp.registerTool('get_workflow_run', {
    description: 'Get status, sample count and estimated cutoff (Hz) for a run. Optionally include the measured sample points.',
    inputSchema: { ...runInput, includePoints: z.boolean().optional() }, annotations: readOnlyHint,
  }, ({ runId, includePoints }) => toolResult(() => {
    const run = requireRun(runId);
    const lastLog = run.result.log.at(-1);
    return {
      ...runSummary(run),
      activeNode: run.result.active, lastLog, failedChecks: run.result.failedChecks,
      nodes: Object.entries(run.result.nodeDetails ?? {}).map(([id, detail]) => ({
        id, label: detail.title ?? detail.label, output: detail.output, failure: detail.failure,
      })),
      ...(includePoints ? { points: run.result.points } : {}),
    };
  }));
  mcp.registerTool('stop_workflow_run', {
    description: 'Stop a simulated workflow by run ID. Partial results remain available.',
    inputSchema: runInput, annotations: { ...simulatedChanges, idempotentHint: true },
  }, ({ runId }) => toolResult(() => stopRun(runId)));
  mcp.registerTool('export_workflow_csv', {
    description: 'Return the CSV content and suggested filename for a completed, stopped or failed simulated run with sample points.',
    inputSchema: runInput, annotations: readOnlyHint,
  }, ({ runId }) => toolResult(() => {
    const { result } = requireRun(runId);
    if (result.status === 'running' || !result.points.length) throw new Error('No final sample data is available yet.');
    return { runId, filename: 'labdeck-workflow-' + result.started + '.csv', csv: workflowCsv(result) };
  }));
  return mcp;
}

const port = Number(process.env.LABDECK_AI_PORT ?? defaultAiPort);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid LABDECK_AI_PORT.');
const host = '127.0.0.1:' + port;
const origin = 'http://' + host;
const html = (await readFile(new URL('../dist/index.html', import.meta.url), 'utf-8'))
  .replace('<head>', '<head><meta name="labdeck-ai" content="simulation">');

const server = createServer(async (request, response) => {
  function json(status: number, body: unknown) {
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(body));
  }

  if (request.headers.host !== host || (request.headers.origin && request.headers.origin !== origin)) {
    json(403, { error: 'Invalid host or origin.' });
    return;
  }

  try {
    const url = new URL(request.url ?? '/', origin);
    if (url.pathname === '/mcp') {
      // HTTP transports are per request. Workflow execution and history live in aiRuns.
      const mcp = createMcp();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      response.once('close', () => { void mcp.close(); });
      await mcp.connect(transport);
      await transport.handleRequest(request, response);
    } else if (request.method === 'GET' && url.pathname === '/') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(html);
    } else if (request.method === 'GET' && url.pathname === '/api/ai/status') {
      json(200, { mode, lastClientActivityAt } satisfies AiConnectionStatus);
    } else if (request.method === 'POST' && url.pathname === '/api/ai/app' && request.headers.origin === origin) {
      let contents = '';
      request.setEncoding('utf8');
      for await (const chunk of request) {
        contents += chunk;
        if (contents.length > 2_000_000) {
          json(413, { error: 'App reply is too large.' });
          return;
        }
      }
      try {
        const input = tickSchema.safeParse(JSON.parse(contents));
        if (input.success) json(200, bridge.tick(input.data));
        else json(400, { error: 'Invalid app bridge request.' });
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        json(400, { error: 'Invalid app bridge JSON.' });
      }
    } else if (request.method === 'GET' && url.pathname === '/api/ai/runs') {
      const selected = url.searchParams.get('selected');
      const tag = runsEtag(selected);
      response.setHeader('ETag', tag);
      if (request.headers['if-none-match'] === tag) {
        response.writeHead(304, { 'Cache-Control': 'no-store' });
        response.end();
        return;
      }
      json(200, {
        runs: listRunItems(),
        selected: selected ? readRun(selected) : undefined,
      } satisfies AiRunSnapshot);
    } else {
      const stop = /^\/api\/ai\/runs\/([\da-f-]{36})\/stop$/.exec(url.pathname);
      if (request.method === 'POST' && stop && request.headers.origin === origin) {
        const run = readRun(stop[1]);
        if (run) json(200, stopRun(run.runId));
        else json(404, { error: 'Unknown run ID.' });
      } else {
        json(404, { error: 'Not found.' });
      }
    }
  } catch (error) {
    console.error(error);
    if (!response.headersSent) json(500, { error: 'Zeloc I&M Studio request failed.' });
    else response.end();
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log('Zeloc I&M Studio simulation: ' + origin);
  console.log('MCP (Streamable HTTP): ' + origin + '/mcp');
});
