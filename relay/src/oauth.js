/**
 * Linking an app such as Claude to one browser, with OAuth 2.1 (code flow, PKCE S256, public clients).
 * There are no accounts: "signing in" means clicking Allow on a page of Nodal, in the browser to be linked.
 */
import { json, isSecret, roomOf, sha256 } from './util.js';

/**
 * Who may receive a code. The list is short on purpose: the name shown on the Allow page follows from the address the
 * code is sent to, never from what a client says about itself.
 */
export function appName(redirect) {
  let u; try { u = new URL(redirect); } catch { return null; }
  if (u.username || u.password || u.hash) return null;
  if (u.protocol === 'https:' && !u.port) {
    if ((u.hostname === 'claude.ai' || u.hostname === 'claude.com') && u.pathname === '/api/mcp/auth_callback') return 'Claude';
    if (u.hostname === 'chatgpt.com' && /^\/connector(_platform_oauth_redirect$|\/)/.test(u.pathname)) return 'ChatGPT';
  }
  if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return 'An app on this computer';
  return null;
}
const room = (env, name) => env.ROOMS.get(env.ROOMS.idFromName(name));
const isChallenge = s => typeof s === 'string' && /^[A-Za-z0-9_-]{43}$/.test(s);

export function metadata(url) {
  return {
    issuer: url.origin, authorization_endpoint: `${url.origin}/authorize`, token_endpoint: `${url.origin}/token`,
    registration_endpoint: `${url.origin}/register`, revocation_endpoint: `${url.origin}/revoke`,
    response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'], revocation_endpoint_auth_methods_supported: ['none'], scopes_supported: ['nodal'],
    client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true,
  };
}
/** Clients are public and are told apart by where their codes go, so registering needs no storage. */
export async function register(req) {
  const b = await req.json().catch(() => null), uris = b?.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(u => typeof u === 'string' && appName(u))) return json({ error: 'invalid_redirect_uri', error_description: 'This server links Claude, ChatGPT and apps on the same computer.' }, 400);
  return json({ client_id: 'c_' + (await sha256(uris.join(' '))), client_id_issued_at: Math.floor(Date.now() / 1000), redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], client_name: String(b.client_name ?? appName(uris[0])).slice(0, 80) }, 201);
}
/** The request an app sends the person with, checked. Returns { error } for the person or { p } to go on with. */
function checked(q, url) {
  const p = { client: String(q.client_id ?? ''), redirect: String(q.redirect_uri ?? ''), challenge: q.code_challenge, state: q.state === undefined || q.state === null ? undefined : String(q.state) };
  if (!p.client || p.client.length > 500) return { error: 'The link has no client.' };
  if (!appName(p.redirect)) return { error: 'This app is not one that Nodal links to.' };
  if (p.state && p.state.length > 4000) return { error: 'The link is too long.' };
  if (q.response_type !== 'code') return { error: 'unsupported_response_type', p };
  if (q.code_challenge_method !== 'S256' || !isChallenge(p.challenge)) return { error: 'invalid_request', p };
  if (q.resource && !(q.resource === `${url.origin}/mcp` || q.resource === url.origin || q.resource === url.origin + '/')) return { error: 'invalid_target', p };
  return { p };
}
const back = (p, url, extra) => { const u = new URL(p.redirect); for (const [k, v] of Object.entries({ ...extra, state: p.state, iss: url.origin })) if (v !== undefined) u.searchParams.set(k, v); return u.href; };

/** Sends the person to Nodal's Allow page. The request travels behind the #, which no server or counter sees. */
export function authorize(url, env) {
  const q = Object.fromEntries(url.searchParams), c = checked(q, url);
  if (c.error && !c.p) return new Response(c.error, { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  if (c.error) return Response.redirect(back(c.p, url, { error: c.error }), 302);
  const keep = new URLSearchParams(); for (const k of ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'resource']) if (q[k] !== undefined) keep.set(k, q[k]);
  return new Response(null, { status: 302, headers: { location: `${env.APP}connect.html#${keep}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}
/** Called by the Allow page only (the origin is checked in index.js). */
export async function approve(req, url, env) {
  const b = await req.json().catch(() => null);
  if (!b || typeof b.request !== 'object' || !b.request) return json({ error: 'The request could not be read.' }, 400);
  const c = checked(b.request, url);
  if (c.error) return json({ error: c.error }, 400);
  if (b.allow !== true) return json({ go: back(c.p, url, { error: 'access_denied' }) });
  if (!isSecret(b.secret)) return json({ error: 'This browser could not be linked.' }, 400);
  const name = await sha256(b.secret), code = await room(env, name).approve({ room: name, name: appName(c.p.redirect), client: c.p.client, redirect: c.p.redirect, challenge: c.p.challenge });
  return json({ go: back(c.p, url, { code }) });
}
export async function token(req, env) {
  const f = new URLSearchParams(await req.text()), bad = e => json({ error: e }, 400), client = f.get('client_id') ?? '';
  let out = null;
  if (f.get('grant_type') === 'authorization_code') {
    const code = f.get('code'), r = roomOf(code), verifier = f.get('code_verifier') ?? '';
    if (!r || verifier.length < 43 || verifier.length > 128) return bad('invalid_grant');
    out = await room(env, r).redeem({ room: r, code, verifier, client, redirect: f.get('redirect_uri') ?? '' });
  } else if (f.get('grant_type') === 'refresh_token') {
    const t = f.get('refresh_token'), r = roomOf(t);
    if (!r) return bad('invalid_grant');
    out = await room(env, r).refresh({ room: r, token: t, client });
  } else return bad('unsupported_grant_type');
  return out ? json(out, 200, { pragma: 'no-cache' }) : bad('invalid_grant');
}
export async function revoke(req, env) {
  const t = new URLSearchParams(await req.text()).get('token'), r = roomOf(t);
  if (r) await room(env, r).revoke(t);
  return new Response(null, { status: 200 });
}
