import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import metadata from '../package.json' with { type: 'json' };

const port = Number(process.env.LABDECK_AI_PORT ?? 4177);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid LABDECK_AI_PORT.');
const upstream = new Client({ name: 'labdeck-stdio', version: metadata.version });
try {
  await upstream.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:' + port + '/mcp')));
} catch (error) {
  console.error('Start the LabDeck simulation first with npm run ai.', error);
  process.exit(1);
}

const server = new Server({ name: 'labdeck', version: metadata.version }, {
  capabilities: { tools: {} }, instructions: upstream.getInstructions(),
});
server.setRequestHandler(ListToolsRequestSchema, ({ params }) => upstream.listTools(params));
server.setRequestHandler(CallToolRequestSchema, ({ params }, { signal }) => upstream.callTool(params, undefined, { signal }));
server.onclose = () => { void upstream.close(); };
await server.connect(new StdioServerTransport());
