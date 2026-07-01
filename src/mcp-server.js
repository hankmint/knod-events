#!/usr/bin/env node
// MCP server: exposes `import_event` so an AI assistant can pull event data from a link.
import { scrape, getKey, validateKey, reportUsage } from './luma.js';

export const tools = [
  {
    name: 'import_event',
    description: 'Import structured event data from a public event link (Luma, Eventbrite, Partiful, Meetup, Ticketmaster), or a Luma topic/city page. Returns one event or a list.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Event link, or a Luma topic/city page (lu.ma/sf, lu.ma/crypto).' },
        expand: { type: 'boolean', description: 'On a topic page, pull every event from its series.' },
      },
      required: ['url'],
    },
  },
];

export function buildResponse(id, result) { return { jsonrpc: '2.0', id, result }; }
export function buildError(id, message) { return { jsonrpc: '2.0', id, error: { code: -32000, message } }; }

export async function handleMessage(msg) {
  const { id, method, params } = msg;
  if (id === undefined || id === null) return null; // notification
  if (method === 'initialize') return buildResponse(id, { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'knod-event-import', version: '0.1.0' } });
  if (method === 'tools/list') return buildResponse(id, { tools });
  if (method === 'tools/call') {
    const name = params && params.name;
    const args = (params && params.arguments) || {};
    if (name !== 'import_event') return buildError(id, `Unknown tool: ${name}`);
    try {
      const key = getKey(args.key);
      const v = await validateKey(key);
      if (!v.ok) return buildError(id, v.error);
      const result = await scrape(args.url, !!args.expand);
      const count = result.mode === 'list' ? (result.items.length || 1) : 1;
      await reportUsage(key, count);
      return buildResponse(id, { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] });
    } catch (e) { return buildError(id, e.message); }
  }
  return buildError(id, `Unknown method: ${method}`);
}

function runStdio() {
  let buffer = Buffer.alloc(0);
  process.stdin.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    (async () => {
      while (true) {
        const headerEnd = buffer.indexOf('\r\n\r\n');
        if (headerEnd === -1) break;
        const m = buffer.slice(0, headerEnd).toString('utf8').match(/Content-Length:\s*(\d+)/i);
        if (!m) { buffer = buffer.slice(headerEnd + 4); continue; }
        const len = parseInt(m[1], 10);
        if (len > 5_000_000) { buffer = Buffer.alloc(0); break; }
        const start = headerEnd + 4;
        if (buffer.length < start + len) break;
        const body = buffer.slice(start, start + len).toString('utf8');
        buffer = buffer.slice(start + len);
        let response;
        try { response = await handleMessage(JSON.parse(body)); } catch (e) { response = buildError(null, e.message); }
        if (response) {
          const out = Buffer.from(JSON.stringify(response), 'utf8');
          process.stdout.write(`Content-Length: ${out.length}\r\n\r\n`);
          process.stdout.write(out);
        }
      }
    })();
  });
}

if (import.meta.url === `file://${process.argv[1]}`) runStdio();
