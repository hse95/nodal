/**
 * The Nodal side of Nodal Connect. While this browser is linked, the open tab keeps a WebSocket to the relay
 * (relay/) and runs the tool calls that Claude sends, with the same tools and checks as the built-in assistant.
 * Nothing is sent before an app was allowed on connect.html, and nothing after Disconnect.
 */
import { createSignal } from 'solid-js';
import { createStore, produce } from 'solid-js/store';
import { beginUndoGroup, endUndoGroup, onProjectOpened, project, setAiTouched, toast, undoDepth, undoTo } from '../ui/store';
import { guidePart } from './catalogue';
import { ADD_MANY, GUIDE_TOOL, MAX_ADD, connectTools } from './connect-tools';
import { LINK_KEY, readLink, relay, writeLink } from './relay';
import { busy, host } from './session';
import { executeTool } from './tools';

export type State = 'off' | 'connecting' | 'on' | 'lost';
export const [state, setState] = createSignal<State>('off');
/** The apps this browser was linked to, by name, as the relay lists them. */
export const [apps, setApps] = createSignal<{ name: string; since: number }[]>([]);
/** While paused, calls are answered with a refusal; the link stays. */
export const [paused, setPaused] = createSignal(false);
/** One stretch of work: calls that follow each other closely. It is one undo step. */
export interface Work { app: string; at: number; actions: { line: string; ok: boolean }[]; busy: boolean; undoTo?: number; undone?: boolean }
export const [work, setWork] = createStore<Work[]>([]);

const TOOLS = new Set(connectTools().tools.map(t => t.name)), READS = new Set(connectTools().tools.filter(t => t.annotations.readOnlyHint).map(t => t.name)), REST = 15_000, MAX_WORK = 20;
let ws: WebSocket | null = null, retry = 0, retryTimer = 0, pingTimer = 0, heard = 0;

// ---- the line to the relay -------------------------------------------------------------
function connect(): void {
  const link = readLink(), url = relay();
  if (!url || !link?.on || (ws && ws.readyState <= 1)) return;
  clearTimeout(retryTimer); setState('connecting');
  const s = ws = new WebSocket(url.replace(/^http/, 'ws') + '/tab', ['nodal', link.secret]);
  s.onopen = () => { retry = 0; heard = Date.now(); setState('on'); if (document.visibilityState === 'visible') focus(); };
  s.onmessage = e => {
    heard = Date.now();
    if (typeof e.data !== 'string' || e.data === 'pong') return;
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.t === 'apps' && Array.isArray(m.apps)) setApps(m.apps.map((a: any) => ({ name: String(a.name).slice(0, 60), since: Number(a.since) || 0 })));
    else if (m.t === 'call' && typeof m.id === 'string') { const answer = (result: unknown) => { if (s.readyState === 1) s.send(JSON.stringify({ t: 'result', id: m.id, result })); }; turn = turn.then(() => call(String(m.app ?? 'Claude').slice(0, 60), String(m.name), m.args)).then(answer, () => answer({ error: 'Nodal had a problem with this call.' })); }
  };
  s.onclose = () => { if (ws !== s) return; ws = null; if (!readLink()?.on) { setState('off'); return; } setState('lost'); retryTimer = window.setTimeout(connect, Math.min(60_000, 1000 * 2 ** retry++) * (0.7 + 0.6 * Math.random())); };
}
const focus = () => { if (ws?.readyState === 1) ws.send('{"t":"focus"}'); };
/** Keeps the line open, and notices when it is dead (after sleep, for example). */
function beat(): void {
  if (!ws || ws.readyState !== 1) return;
  if (Date.now() - heard > 150_000) { const old = ws; ws = null; old.onclose = null; old.close(); connect(); return; }
  ws.send('ping');
}
let started = false;
/** Called once when the app opens in a linked browser, and again when it is linked while open. */
export function start(): void {
  if (!started) {
    started = true;
    pingTimer = window.setInterval(beat, 45_000);
    window.addEventListener('online', () => { retry = 0; connect(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') return; if (!ws) { retry = 0; connect(); } else { beat(); focus(); } });
    window.addEventListener('focus', focus);
    window.addEventListener('storage', e => { if (e.key !== LINK_KEY) return; if (readLink()?.on) { retry = 0; connect(); } else stop(); });
    // What the user does belongs to the user's own undo steps, not to Claude's.
    for (const t of ['pointerdown', 'keydown'] as const) window.addEventListener(t, () => rest(), { capture: true });
  }
  connect();
}
function stop(): void { clearTimeout(retryTimer); const s = ws; ws = null; if (s) { s.onclose = null; s.close(); } setApps([]); setPaused(false); setState('off'); rest(); }
/** Ends every link of this browser: the relay forgets the apps, and the secret is thrown away. */
export async function disconnect(): Promise<void> {
  const s = ws;
  if (s?.readyState === 1) { s.send('{"t":"forget"}'); await new Promise<void>(r => { const t = setTimeout(r, 1500); s.addEventListener('message', e => { if (String(e.data).includes('"apps":[]')) { clearTimeout(t); r(); } }); }); }
  writeLink(null); stop();
}

// ---- running the calls, one after the other --------------------------------------------
let turn: Promise<unknown> = Promise.resolve(), restTimer = 0, grouped = false;
const current = () => work.length - 1;
/** Closes the current stretch of work, so that what comes next is a new undo step. */
function rest(show = false): void {
  clearTimeout(restTimer);
  if (!grouped || calling) return;
  grouped = false; endUndoGroup();
  setWork(current(), 'busy', false); setAiTouched(new Set<string>());
  if (show) window.dispatchEvent(new CustomEvent('nodal:fit'));   // bring what was built into view, but not under the user's hands
}
let calling = false;
onProjectOpened(() => { if (!calling) rest(); setWork(produce(l => { for (const w of l) w.undoTo = undefined; })); });

async function call(app: string, name: string, args: any): Promise<Record<string, unknown>> {
  if (paused()) return { error: 'The user has paused this link in Nodal. They can press Resume in the AI Assistant panel.' };
  if (!TOOLS.has(name)) return { error: `This version of Nodal has no tool called "${name.slice(0, 60)}". Ask the user to reload Nodal.` };
  if (busy()) return { error: "Nodal's own assistant is working on the canvas right now. Try again when it has finished." };
  if (name === GUIDE_TOOL) { const text = guidePart(project.units, args?.part); return text ? { text } : { error: '"part" must be "basics" or "components", or left out for the whole guide.' }; }
  const reading = READS.has(name);
  clearTimeout(restTimer);
  if (!grouped && !reading) {
    grouped = true; const depth = undoDepth(); beginUndoGroup();
    setWork(produce(l => { l.push({ app, at: Date.now(), actions: [], busy: true, undoTo: depth }); if (l.length > MAX_WORK) l.shift(); }));
    if (document.visibilityState === 'visible') toast(`${app} is working in Nodal`);
  }
  calling = true;
  const touched = new Set<string>();
  const one = async (tool: string, a: any) => {
    const out = await executeTool(host, tool, a), failed = 'error' in out.result;
    if (grouped && (out.action || failed)) setWork(current(), 'actions', l => [...l, { line: out.action ?? `${tool}: ${String(out.result.error)}`, ok: !failed }].slice(-300));
    out.touched?.forEach(id => touched.add(id)); if (touched.size) setAiTouched(new Set(touched));
    return out.result;
  };
  try {
    if (name !== ADD_MANY) return await one(name, args);
    const list = args?.components;
    if (!Array.isArray(list) || !list.length || list.length > MAX_ADD) return { error: `"components" must be a list of 1 to ${MAX_ADD} components.` };
    const results: Record<string, unknown>[] = []; let failed = 0;
    for (const c of list) { const r = await one('add_component', c); if ('error' in r) failed++; results.push({ ...(c?.label ? { label: c.label } : {}), ...r }); }
    return { added: list.length - failed, ...(failed ? { rejected: failed, note: 'The rejected ones are not on the canvas; the others are. Correct them and add only those again.' } : {}), results };
  } finally { calling = false; clearTimeout(restTimer); if (grouped) restTimer = window.setTimeout(() => rest(true), REST); }
}
/** Undoes one stretch of work and everything after it. */
export function undoWork(i: number): void {
  const d = work[i]?.undoTo;
  if (d === undefined || calling) return;
  rest(); undoTo(d);
  setWork(produce(l => { for (let j = i; j < l.length; j++) { l[j].undone = true; l[j].undoTo = undefined; } }));
}
export function dispose(): void { clearInterval(pingTimer); stop(); }
