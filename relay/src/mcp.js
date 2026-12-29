/**
 * The MCP endpoint (Streamable HTTP, one JSON answer per request, no sessions). It speaks the stateless revision
 * 2026-07-28 and the earlier ones that begin with "initialize".
 */
import { json, roomOf } from './util.js';
import catalogue from './tools.json';

const NEW = '2026-07-28', OLD = ['2025-11-25', '2025-06-18', '2025-03-26'], P = 'io.modelcontextprotocol/';
export const SERVER = { name: 'nodal', title: 'Nodal', version: '1.0.0', websiteUrl: 'https://hse95.github.io/nodal/', icons: [{ src: 'https://hse95.github.io/nodal/icon-512.png', mimeType: 'image/png', sizes: ['512x512'] }] };
export const TOOLS = catalogue.tools, INSTRUCTIONS = catalogue.instructions;
const MAX_ANSWER = 140_000;

const rpc = (id, body, status = 200) => json({ jsonrpc: '2.0', id: id ?? null, ...body }, status);
const fail = (id, code, message, status = 200, data) => rpc(id, { error: { code, message, ...(data ? { data } : {}) } }, status);
const plain = v => { const m = /^=\?base64\?(.*)\?=$/.exec(v ?? ''); if (!m) return v; try { return new TextDecoder().decode(Uint8Array.from(atob(m[1]), c => c.charCodeAt(0))); } catch { return null; } };

export async function mcp(req, url, env) {
  if (req.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
  // No token, or one that is no longer good: this answer makes the app start linking.
  const denied = () => json({ error: 'invalid_token' }, 401, { 'www-authenticate': `Bearer resource_metadata="${url.origin}/.well-known/oauth-protected-resource/mcp", scope="nodal"` });
  const token = /^Bearer (\S+)$/i.exec(req.headers.get('authorization') ?? '')?.[1], r = roomOf(token);
  if (!r) return denied();
  const room = env.ROOMS.get(env.ROOMS.idFromName(r));

  let m; try { m = await req.json(); } catch { return fail(null, -32700, 'The request is not valid JSON.', 400); }
  if (!m || typeof m !== 'object' || Array.isArray(m) || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return fail(null, -32600, 'Send one JSON-RPC 2.0 message per request.', 400);
  const id = m.id, params = m.params ?? {}, asked = params._meta?.[P + 'protocolVersion'], header = req.headers.get('mcp-protocol-version'), modern = asked !== undefined || header === NEW;
  if (id === undefined || id === null) return (await room.check(token)) ? new Response(null, { status: 202 }) : denied();
  if (modern) {
    if (asked !== header) return fail(id, -32020, `Header mismatch: MCP-Protocol-Version is "${header}" and the message says "${asked}".`, 400);
    if (asked !== NEW) return fail(id, -32022, 'Unsupported protocol version', 400, { supported: [NEW], requested: asked });
    if (req.headers.get('mcp-method') !== m.method) return fail(id, -32020, 'Header mismatch: Mcp-Method does not match the message.', 400);
    if (m.method === 'tools/call' && plain(req.headers.get('mcp-name')) !== params.name) return fail(id, -32020, 'Header mismatch: Mcp-Name does not match the message.', 400);
  } else if (header && !OLD.includes(header)) return fail(id, -32022, 'Unsupported protocol version', 400, { supported: [NEW, ...OLD], requested: header });
  const done = result => rpc(id, { result: modern ? { resultType: 'complete', ...result, _meta: { [P + 'serverInfo']: SERVER } } : result });

  if (m.method === 'tools/call') {
    const tool = TOOLS.find(t => t.name === params.name);
    if (!tool) return fail(id, -32602, `Unknown tool: ${String(params.name).slice(0, 80)}`);
    const args = params.arguments ?? {};
    if (typeof args !== 'object' || Array.isArray(args)) return fail(id, -32602, 'The arguments must be an object.');
    const out = await room.call(token, tool.name, args);
    if (!out) return denied();
    let text = typeof out.text === 'string' ? out.text : JSON.stringify(out), isError = 'error' in out;
    if (text.length > MAX_ANSWER) { text = JSON.stringify({ error: 'The answer is too long to send. Ask for one component by its id.' }); isError = true; }
    return done({ content: [{ type: 'text', text }], isError });
  }
  if (!(await room.check(token))) return denied();
  switch (m.method) {
    case 'server/discover': return done({ supportedVersions: [NEW], capabilities: { tools: {} }, instructions: INSTRUCTIONS, ttlMs: 3600e3, cacheScope: 'public' });
    case 'tools/list': return done({ tools: TOOLS, ...(modern ? { ttlMs: 3600e3, cacheScope: 'public' } : {}) });
    case 'initialize': return rpc(id, { result: { protocolVersion: OLD.includes(params.protocolVersion) ? params.protocolVersion : OLD[0], capabilities: { tools: {} }, serverInfo: SERVER, instructions: INSTRUCTIONS } });
    case 'ping': if (!modern) return rpc(id, { result: {} });
  }
  return fail(id, -32601, `Method not found: ${m.method.slice(0, 80)}`, modern ? 404 : 200);
}
