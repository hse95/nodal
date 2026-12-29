/**
 * Nodal Connect: lets Claude (or another MCP app) work in the Nodal tab a person has open. Claude talks to /mcp;
 * the open tab holds a WebSocket to /tab; a room per linked browser joins the two. All solving happens in the tab.
 * No accounts, no analytics, no logs of what passes. MIT license, part of Nodal.
 */
import { json, isSecret, sha256 } from './util.js';
import { approve, authorize, metadata, register, revoke, token } from './oauth.js';
import { mcp } from './mcp.js';
export { Room } from './room.js';

const MAX_BODY = 1_000_000;
/** Web pages that may call the MCP side directly. Servers (which is how Claude calls) send no Origin at all. */
const MCP_ORIGINS = new Set(['https://claude.ai', 'https://claude.com', 'https://chatgpt.com']);
const local = o => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);

export default {
  async fetch(req, env) {
    const url = new URL(req.url), path = url.pathname, origin = req.headers.get('origin'), app = new URL(env.APP).origin;
    if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return json({ error: 'Too large' }, 413);
    try {
      // ---- for Nodal's own pages only ----
      if (path === '/tab') {
        const [name, secret] = (req.headers.get('sec-websocket-protocol') ?? '').split(',').map(s => s.trim());
        if (origin !== app) return json({ error: 'Not allowed from this site' }, 403);
        if (req.headers.get('upgrade') !== 'websocket' || name !== 'nodal' || !isSecret(secret)) return json({ error: 'Nodal connects here with a WebSocket' }, 400);
        return env.ROOMS.get(env.ROOMS.idFromName(await sha256(secret))).fetch(req);
      }
      if (path === '/approve') {
        if (origin !== app) return json({ error: 'Not allowed from this site' }, 403);
        const cors = { 'access-control-allow-origin': app, 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST', vary: 'Origin' };
        if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'access-control-max-age': '600' } });
        if (req.method !== 'POST') return json({ error: 'POST only' }, 405, cors);
        const r = await approve(req, url, env); for (const [k, v] of Object.entries(cors)) r.headers.set(k, v); return r;
      }
      // ---- for Claude and other apps ----
      if (origin && origin !== app && !MCP_ORIGINS.has(origin) && !local(origin)) return json({ error: 'Not allowed from this site' }, 403);
      if (path === '/mcp') return await mcp(req, url, env);
      if (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp') return json({ resource: `${url.origin}/mcp`, resource_name: 'Nodal', authorization_servers: [url.origin], scopes_supported: ['nodal'], bearer_methods_supported: ['header'] });
      if (path === '/.well-known/oauth-authorization-server' || path === '/.well-known/oauth-authorization-server/mcp') return json(metadata(url));
      if (path === '/authorize' && req.method === 'GET') return authorize(url, env);
      if (req.method === 'POST') {
        if (path === '/register') return await register(req);
        if (path === '/token') return await token(req, env);
        if (path === '/revoke') return await revoke(req, env);
      }
      if (path === '/') return new Response(`Nodal Connect links Claude to the Nodal tab you have open. Start in Nodal: ${env.APP}\nIt passes messages on and stores no models.\n`, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
      return json({ error: 'Not found' }, 404);
    } catch { return json({ error: 'The relay had a problem. Try again.' }, 500); }
  },
};
