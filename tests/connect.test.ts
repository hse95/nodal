import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
vi.mock('cloudflare:workers', () => ({ DurableObject: class { ctx: any; env: any; constructor(c: any, e: any) { this.ctx = c; this.env = e; } } }));
(globalThis as any).WebSocketRequestResponsePair = class {};
import { connectTools } from '../src/ai/connect-tools';
import { buildGuide, guidePart } from '../src/ai/catalogue';
// @ts-expect-error plain JavaScript, part of the relay
import worker, { Room } from '../relay/src/index.js';
// @ts-expect-error plain JavaScript, part of the relay
import { appName } from '../relay/src/oauth.js';

/** The relay, run here with a storage and a tab made for the test. */
const APP = 'https://hse95.github.io/nodal/', ORIGIN = 'https://relay.test', CB = 'https://claude.ai/api/mcp/auth_callback', SECRET = 's'.repeat(43);
const h = (s: string) => createHash('sha256').update(s).digest('base64url');
function relay() {
  const rooms = new Map<string, any>(), sockets = new Map<string, any[]>();
  const env: any = { APP, ROOMS: { idFromName: (n: string) => n, get: (n: string) => {
    if (!rooms.has(n)) { const m = new Map(); let alarm: number | null = null; sockets.set(n, []);
      rooms.set(n, new Room({ getWebSockets: () => sockets.get(n), setWebSocketAutoResponse() {}, storage: { get: async (k: string) => structuredClone(m.get(k)), put: async (k: string, v: any) => { m.set(k, structuredClone(v)); }, delete: async (k: string) => m.delete(k), deleteAll: async () => m.clear(), getAlarm: async () => alarm, setAlarm: async (t: number) => { alarm = t; } } }, env)); }
    return rooms.get(n);
  } } };
  const send = (path: string, o: any = {}) => worker.fetch(new Request(ORIGIN + path, { redirect: 'manual', ...o }), env) as Promise<Response>;
  /** A Nodal tab in this browser's room, which answers calls with `answer`. */
  const tab = (answer: (c: any) => any) => { const name = h(SECRET), room = env.ROOMS.get(name), ws: any = { readyState: 1, deserializeAttachment: () => ({ at: 1 }), got: [], send: (t: string) => { const m = JSON.parse(t); ws.got.push(m); if (m.t === 'call') void Promise.resolve().then(() => room.webSocketMessage(ws, JSON.stringify({ t: 'result', id: m.id, result: answer(m) }))); } }; sockets.get(name)!.push(ws); return { ws, room }; };
  return { send, tab, rooms };
}
const form = (o: Record<string, string>) => ({ method: 'POST', body: new URLSearchParams(o).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } });
const VERIFIER = 'v'.repeat(50), request = { response_type: 'code', client_id: 'claude', redirect_uri: CB, code_challenge: h(VERIFIER), code_challenge_method: 'S256', state: 'xyz' };
const approve = (send: any, body: any, origin = 'https://hse95.github.io') => send('/approve', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
async function link(send: any) {
  const go = new URL((await (await approve(send, { request, allow: true, secret: SECRET })).json()).go), code = go.searchParams.get('code')!;
  return { go, code, tokens: await (await send('/token', form({ grant_type: 'authorization_code', code, code_verifier: VERIFIER, client_id: 'claude', redirect_uri: CB }))).json() };
}
const rpc = (send: any, token: string, method: string, params: any = {}, headers: any = {}) => send('/mcp', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });

describe('Nodal Connect', () => {
  it('relay/src/tools.json is the current list of tools (npm run connect:tools)', () => {
    expect(JSON.parse(readFileSync('relay/src/tools.json', 'utf8'))).toEqual(JSON.parse(JSON.stringify(connectTools())));
    for (const t of connectTools().tools) { expect(t.annotations.title).toBeTruthy(); expect(typeof t.annotations.readOnlyHint).toBe('boolean'); }
    // Claude's directory refuses a tool with a parameter that has no type.
    const typed = (x: any, at: string) => { for (const [k, v] of Object.entries<any>(x?.properties ?? {})) { expect(v.type, `${at}.${k}`).toBeTruthy(); typed(v, `${at}.${k}`); if (v.items) typed(v.items, `${at}.${k}[]`); } };
    for (const t of connectTools().tools) {
      typed(t.inputSchema, t.name);
      expect(t.description, t.name).not.toMatch(/\b(Use|Ask for|Call again)\b/);
      for (const o of connectTools().tools) if (o.name.includes('_')) expect(t.description, t.name).not.toContain(o.name);
    }
  });
  it('the modeling guide covers every tool name it mentions and both unit systems', () => {
    const names = new Set(connectTools().tools.map(t => t.name));
    for (const u of ['SI', 'US'] as const) { const g = buildGuide(u); expect(g.length).toBeLessThan(100_000); for (const m of g.matchAll(/`((?:add|get|run|set|load|list|describe|delete)_[a-z_]+)`/g)) expect(names, m[1]).toContain(m[1]); expect(g).not.toMatch(/`add_component`/); }
    expect(buildGuide('US')).toContain('kip');
  });
  it('sends codes only to Claude, ChatGPT and this computer', () => {
    expect(appName(CB)).toBe('Claude'); expect(appName('https://claude.com/api/mcp/auth_callback')).toBe('Claude'); expect(appName('http://localhost:3118/callback')).toBe('An app on this computer'); expect(appName('https://chatgpt.com/connector/oauth/abc')).toBe('ChatGPT');
    for (const bad of ['https://claude.ai.evil.example/api/mcp/auth_callback', 'https://claude.ai/other', 'http://claude.ai/api/mcp/auth_callback', 'https://user@claude.ai/api/mcp/auth_callback', 'https://claude.ai:444/api/mcp/auth_callback', 'javascript:alert(1)', 'https://localhost.evil.example/', 'nonsense', CB + '#x']) expect(appName(bad), bad).toBeNull();
  });
  it('sends the person to the Allow page of Nodal, and strangers nowhere', async () => {
    const { send } = relay(), r = await send('/authorize?' + new URLSearchParams(request));
    expect(r.status).toBe(302); expect(r.headers.get('location')).toMatch(/^https:\/\/hse95\.github\.io\/nodal\/connect\.html#/);
    expect((await send('/authorize?' + new URLSearchParams({ ...request, redirect_uri: 'https://evil.example/' }))).status).toBe(400);
    expect((await send('/authorize?' + new URLSearchParams({ ...request, code_challenge_method: 'plain' }))).headers.get('location')).toContain('error=invalid_request');
    expect((await approve(send, { request, allow: true, secret: SECRET }, 'https://evil.example')).status).toBe(403);
    expect((await (await approve(send, { request, allow: false })).json()).go).toContain('error=access_denied');
  });
  it('a code works once and only with its verifier; tokens refresh and can be revoked', async () => {
    const { send } = relay(), { go, code, tokens } = await link(send);
    expect(go.origin + go.pathname).toBe(CB); expect(go.searchParams.get('state')).toBe('xyz'); expect(tokens.token_type).toBe('Bearer');
    const redeem = (o: any) => send('/token', form({ grant_type: 'authorization_code', code, code_verifier: VERIFIER, client_id: 'claude', redirect_uri: CB, ...o }));
    expect((await redeem({})).status).toBe(400);
    const second = new URL((await (await approve(send, { request, allow: true, secret: SECRET })).json()).go).searchParams.get('code')!;
    expect((await redeem({ code: second, code_verifier: 'w'.repeat(50) })).status).toBe(400); expect((await redeem({ code: second })).status).toBe(400);   // a wrong try uses it up
    const next = await (await send('/token', form({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: 'claude' }))).json();
    expect(next.access_token).not.toBe(tokens.access_token); expect((await rpc(send, tokens.access_token, 'tools/list')).status).toBe(401); expect((await rpc(send, next.access_token, 'tools/list')).status).toBe(200);
    expect((await send('/token', form({ grant_type: 'refresh_token', refresh_token: next.refresh_token, client_id: 'other' }))).status).toBe(400);
    await send('/revoke', form({ token: next.refresh_token })); expect((await rpc(send, next.access_token, 'tools/list')).status).toBe(401);
  });
  it('passes calls to the open tab, says so when none is open, and speaks both generations of MCP', async () => {
    const { send, tab } = relay(), { tokens } = await link(send), t = tokens.access_token, call = async (p: any, hd = {}) => (await (await rpc(send, t, 'tools/call', p, hd)).json());
    const none = await send('/mcp', { method: 'POST', body: '{}' }); expect(none.status).toBe(401); expect(none.headers.get('www-authenticate')).toContain('resource_metadata=');
    const closed = (await call({ name: 'get_graph', arguments: {} })).result; expect(closed.isError).toBe(true); expect(closed.content[0].text).toContain('Nodal is not open');
    const { ws, room } = tab(c => c.name === 'modeling_guide' ? { text: '# guide' } : { got: c.args });
    expect((await call({ name: 'modeling_guide' })).result.content[0].text).toBe('# guide');
    expect(JSON.parse((await call({ name: 'set_parameter', arguments: { id: 'a' } })).result.content[0].text)).toEqual({ got: { id: 'a' } }); expect(ws.got.at(-1).app).toBe('Claude');
    expect((await call({ name: 'add_component' })).error.code).toBe(-32602);
    expect((await (await rpc(send, t, 'initialize', { protocolVersion: '2025-06-18' })).json()).result.protocolVersion).toBe('2025-06-18');
    const V = '2026-07-28', meta = { _meta: { 'io.modelcontextprotocol/protocolVersion': V } }, hd = (m: string, n?: string) => ({ 'mcp-protocol-version': V, 'mcp-method': m, ...(n ? { 'mcp-name': n } : {}) });
    expect((await (await rpc(send, t, 'server/discover', meta, hd('server/discover'))).json()).result.supportedVersions).toContain(V);
    expect((await call({ name: 'get_graph', arguments: {}, ...meta }, hd('tools/call', 'get_graph'))).result.resultType).toBe('complete');
    expect((await rpc(send, t, 'tools/call', { name: 'get_graph', ...meta }, hd('tools/call', 'arrange'))).status).toBe(400);
    // Disconnect in Nodal: the token is worthless at once.
    await room.webSocketMessage(ws, '{"t":"forget"}'); expect((await rpc(send, t, 'tools/list')).status).toBe(401); expect(ws.got.at(-1)).toEqual({ t: 'apps', apps: [] });
  });
  it('gives the guide in parts', () => {
    const all = buildGuide('SI'), basics = guidePart('SI', 'basics')!, comps = guidePart('SI', 'components')!;
    expect(guidePart('SI')).toBe(all); expect(basics).toContain('# Recipes'); expect(basics).not.toContain('# Component catalogue'); expect(comps.startsWith('# Component catalogue')).toBe(true); expect(basics.length + comps.length).toBeLessThan(all.length + 100); expect(guidePart('SI', 'x')).toBeNull();
  });
  it('deletes a code that is not used and an app that is not used, as the privacy page says', async () => {
    const { send, rooms } = relay(), { tokens } = await link(send), room = rooms.get(h(SECRET)), store = room.ctx.storage, day = 864e5; vi.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
    try {
      await approve(send, { request, allow: true, secret: SECRET }); expect(await store.get('code')).toBeTruthy(); expect((await store.getAlarm()) - Date.now()).toBeLessThanOrEqual(day);
      vi.setSystemTime(Date.now() + day + 1000); await room.alarm(); expect(await store.get('code')).toBeUndefined(); expect(await store.get('apps')).toHaveLength(1);
      vi.setSystemTime(Date.now() + 181 * day); await room.alarm(); expect(await store.get('apps')).toBeUndefined(); expect((await rpc(send, tokens.access_token, 'tools/list')).status).toBe(401);
    } finally { vi.useRealTimers(); }
    const page = readFileSync('public/privacy.html', 'utf8'); expect(page).toContain('about 180 days'); expect(page).toContain('five minutes'); expect(readFileSync('relay/wrangler.jsonc', 'utf8')).toMatch(/"observability": \{ "enabled": false \}/);
  });
  it('stops a runaway loop', async () => {
    const { send, tab } = relay(), { tokens } = await link(send); tab(() => ({ ok: true })); let last: any;
    for (let i = 0; i < 245; i++) last = await (await rpc(send, tokens.access_token, 'tools/call', { name: 'get_graph', arguments: {} })).json();
    expect(last.result.content[0].text).toContain('Too many calls');
  });
});
