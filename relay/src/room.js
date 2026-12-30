/**
 * One room for each browser that was linked. It keeps the connection of the open Nodal tab and passes tool calls
 * to it. What it stores: which apps were allowed (name, date, hashes of their tokens). Models, tool calls and
 * results only pass through memory; nothing about them is stored or logged.
 */
import { DurableObject } from 'cloudflare:workers';
import { random, same, sha256 } from './util.js';

const HOUR = 3600e3, DAY = 24 * HOUR;
export const ACCESS_SECONDS = 8 * 3600;
const REFRESH_LIFE = 180 * DAY, CODE_LIFE = 5 * 60e3, OLD_REFRESH_GRACE = 2 * 60e3, CALL_TIMEOUT = 100e3;
const MAX_APPS = 5, PER_MINUTE = 240, PER_DAY = 6000, MAX_TABS = 12;

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.waiting = new Map();                 // calls that a tab is working on
    this.minute = [0, 0]; this.day = [0, 0];  // [start, calls], against runaway loops
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));   // keeps a line open without waking the room
  }
  async #apps() { const now = Date.now(); return ((await this.ctx.storage.get('apps')) ?? []).filter(a => a.used + REFRESH_LIFE > now); }
  async #save(apps) {
    if (apps.length) { await this.ctx.storage.put('apps', apps); await this.ctx.storage.setAlarm(Date.now() + REFRESH_LIFE + DAY); }
    else await this.ctx.storage.deleteAll();
    const list = apps.map(a => ({ name: a.name, since: a.since }));
    for (const ws of this.ctx.getWebSockets()) this.#send(ws, { t: 'apps', apps: list });
  }
  /** Deletes a code that was not used and apps that were not used for 180 days. */
  async alarm() { const c = await this.ctx.storage.get('code'); if (c && c.until < Date.now()) await this.ctx.storage.delete('code'); await this.#save(await this.#apps()); }
  #send(ws, msg) { try { ws.send(JSON.stringify(msg)); return true; } catch { return false; } }

  // ---- linking (OAuth) --------------------------------------------------------------
  /** The person clicked Allow: a code that is good once, for five minutes, for one app and one address. */
  async approve({ room, name, client, redirect, challenge }) {
    const code = `${room}.${random()}`;
    await this.ctx.storage.put('code', { hash: await sha256(code), name, client, redirect, challenge, until: Date.now() + CODE_LIFE });
    await this.ctx.storage.setAlarm(Date.now() + DAY);   // clears a code that is never used
    return code;
  }
  async #tokens(room, app) {
    const access = `${room}.${random()}`, refresh = `${room}.${random()}`;
    app.access = await sha256(access); app.until = Date.now() + ACCESS_SECONDS * 1000;
    app.refresh = await sha256(refresh); app.used = Date.now();
    return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_SECONDS, refresh_token: refresh, scope: 'nodal' };
  }
  async redeem({ room, code, verifier, client, redirect }) {
    const c = await this.ctx.storage.get('code');
    if (!c || !same(c.hash, await sha256(code))) return null;
    await this.ctx.storage.delete('code');    // used up, whether the rest is right or not
    if (c.until < Date.now() || c.client !== client || c.redirect !== redirect || !same(c.challenge, await sha256(verifier))) return null;
    const app = { id: random(9), name: c.name, client, since: Date.now() }, out = await this.#tokens(room, app);
    const apps = (await this.#apps()).filter(a => !(a.name === app.name && a.client === client));
    await this.#save([...apps, app].slice(-MAX_APPS));
    return out;
  }
  async refresh({ room, token, client }) {
    const apps = await this.#apps(), h = await sha256(token), now = Date.now();
    const app = apps.find(a => a.client === client && (same(a.refresh, h) || (a.oldUntil > now && same(a.old, h))));
    if (!app) return null;
    // The token just replaced works for two more minutes, in case the answer with the new one got lost.
    app.old = app.refresh; app.oldUntil = now + OLD_REFRESH_GRACE;
    const out = await this.#tokens(room, app);
    await this.#save(apps);
    return out;
  }
  async #allowed(token) { const h = await sha256(token), now = Date.now(); return (await this.#apps()).find(a => a.until > now && same(a.access, h)) ?? null; }
  async check(token) { return !!(await this.#allowed(token)); }
  async revoke(token) { const h = await sha256(token), apps = await this.#apps(); await this.#save(apps.filter(a => !same(a.refresh, h) && !same(a.access, h))); }

  // ---- the Nodal tab ----------------------------------------------------------------
  async fetch() {
    const tabs = this.ctx.getWebSockets();
    if (tabs.length >= MAX_TABS) tabs[0].close(4000, 'Too many tabs');
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server); server.serializeAttachment({ at: Date.now() });
    this.#send(server, { t: 'apps', apps: (await this.#apps()).map(a => ({ name: a.name, since: a.since })) });
    return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'nodal' } });
  }
  async webSocketMessage(ws, data) {
    if (typeof data !== 'string') return;
    let m; try { m = JSON.parse(data); } catch { return; }
    if (m.t === 'focus') ws.serializeAttachment({ at: Date.now() });
    else if (m.t === 'result') { const w = this.waiting.get(m.id); if (w && w.ws === ws) { this.waiting.delete(m.id); w.done(m.result); } }
    else if (m.t === 'forget') await this.#save([]);
  }
  webSocketClose(ws) { this.#lost(ws); try { ws.close(1000); } catch { /* already closed */ } }
  webSocketError(ws) { this.#lost(ws); }
  #lost(ws) { for (const [id, w] of this.waiting) if (w.ws === ws) { this.waiting.delete(id); w.done({ error: 'The Nodal tab was closed or lost its connection while it was working. The change may or may not be in the model: call get_graph once Nodal is open again.' }); } }

  // ---- tool calls -------------------------------------------------------------------
  /** Runs one tool in the tab used last. Returns null when the token is not valid. */
  async call(token, name, args) {
    const app = await this.#allowed(token);
    if (!app) return null;
    const now = Date.now();
    if (now - this.minute[0] > 60e3) this.minute = [now, 0];
    if (now - this.day[0] > DAY) this.day = [now, 0];
    if (++this.minute[1] > PER_MINUTE || ++this.day[1] > PER_DAY) return { error: 'Too many calls. Wait a minute and try again.' };
    const tabs = this.ctx.getWebSockets().filter(w => w.readyState === 1).sort((a, b) => (b.deserializeAttachment()?.at ?? 0) - (a.deserializeAttachment()?.at ?? 0));
    if (!tabs.length) return { error: `Nodal is not open. Ask the user to open ${this.env.APP} in the browser they linked, keep that tab open, and then try again.` };
    const id = random(9), ws = tabs[0];
    return await new Promise(resolve => {
      const timer = setTimeout(() => { this.waiting.delete(id); resolve({ error: 'Nodal is still working on this after 100 seconds. Call get_results a little later.' }); }, CALL_TIMEOUT);
      this.waiting.set(id, { ws, done: r => { clearTimeout(timer); resolve(r ?? { error: 'Nodal sent an empty answer.' }); } });
      if (!this.#send(ws, { t: 'call', id, name, args, app: app.name })) { clearTimeout(timer); this.waiting.delete(id); resolve({ error: 'The Nodal tab could not be reached. Ask the user to reload it.' }); }
    });
  }
}
