/**
 * The assistant's conversation, kept outside the panel that shows it. Switching to the Inspector unmounts
 * the panel but not this module, so the conversation stays and a running turn goes on (Stop still works).
 * It is saved next to the autosaved project and comes back after a reload. Opening another project, or
 * File > New, starts a new conversation. It is never put in .nodal files or share links.
 * The API key is not handled here: the panel passes it in for each turn, exactly as before.
 */
import { createSignal } from 'solid-js';
import { createStore, produce, unwrap } from 'solid-js/store';
import { project, mutate, settled, engine, beginUndoGroup, endUndoGroup, undoDepth, undoTo, setAiTouched, saveChat, loadChat, clearChat, onProjectOpened, chatResetSinceLoad, autosave, insertFragment, freeSpot } from '../ui/store';
import type { StructureForm } from './basic/form';
import { buildFromForm } from './basic/build';
import { runTurn } from './agent';
import type { Block, ImageBlock, Message, Reply, Request, Usage, ApiError } from './client';
import type { GraphHost } from './tools';
import { redact } from './key';
import { capChat, StoredChat } from './chat-cap';

export interface Shown { role: 'user' | 'assistant'; text: string; images: string[]; imagesDropped?: number; actions: { line: string; ok: boolean }[]; usage?: Usage; note?: string; error?: string; link?: { href: string; label: string }; undoTo?: number; undone?: boolean; busy?: boolean;
  /** Basic mode (Gemini Nano): the form it filled, which the user checks and edits before building. */
  form?: StructureForm; built?: boolean }
export interface PendingImage { block: ImageBlock; url: string }

/** The editor's own command layer, as the assistant's tools see it. */
const host: GraphHost = { project: () => unwrap(project), mutate: fn => mutate(fn), settle: settled, engine };

export const [shown, setShown] = createStore<Shown[]>([]);
export const [draft, setDraftValue] = createSignal('');
export const [pending, setPending] = createSignal<PendingImage[]>([]);
export const [busy, setBusy] = createSignal(false);
export const [status, setStatus] = createSignal('');
let history: Message[] = [], abort: AbortController | null = null, fadeTimer = 0, saveTimer = 0;
/** Raised by every new conversation, so a turn that belongs to an earlier one writes nothing into it. */
let generation = 0;
let scroller: (() => void) | null = null;
/** The panel, while it is shown, registers how to scroll its list to the end. */
export function setScroller(fn: (() => void) | null): void { scroller = fn; }
const scroll = () => scroller?.();

// ---- storage ---------------------------------------------------------------------------
function persistNow(): Promise<void> {
  clearTimeout(saveTimer); chatPending = false;
  if (busy()) return Promise.resolve();   // saved when the turn ends; a turn cut short by a reload is not kept
  const shownNow = unwrap(shown) as Shown[];
  if (!shownNow.length && !draft()) return clearChat();
  const chat: StoredChat = { v: 1, shown: shownNow.map(({ undoTo: _u, busy: _b, ...m }) => m), history, draft: draft() };
  return saveChat(JSON.stringify(capChat(chat)));
}
let chatPending = false;
function persist(): void { chatPending = true; clearTimeout(saveTimer); saveTimer = window.setTimeout(() => void persistNow(), 400); }
/** Save the conversation and the project now, and resolve when both are written (used before a sign-in redirect). */
export async function saveEverythingNow(): Promise<void> { await persistNow(); await autosave(); }
// A conversation waiting for its delayed save is written when the page is hidden or closed.
const flushChat = () => { if (chatPending) void persistNow(); };
window.addEventListener('pagehide', flushChat);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushChat(); });
export function setDraft(text: string): void { setDraftValue(text); persist(); }

/** Bring back the conversation stored with the autosaved project (once per page load). */
let restoring: Promise<void> | null = null;
export function restoreChat(): Promise<void> {
  restoring ??= (async () => {
    const gen = generation;
    if (chatResetSinceLoad()) return;
    const json = await loadChat();
    if (!json || gen !== generation || chatResetSinceLoad() || shown.length) return;
    try {
      const c = JSON.parse(json) as StoredChat;
      if (c?.v !== 1 || !Array.isArray(c.shown) || !Array.isArray(c.history)) return;
      history = c.history;
      // The undo steps of earlier turns did not survive the reload, so their Undo buttons are not offered.
      setShown(c.shown.map(m => ({ ...(m as unknown as Shown), actions: (m as unknown as Shown).actions ?? [], busy: false, undoTo: undefined })));
      if (c.draft && !draft()) setDraftValue(c.draft);
      scroll();
    } catch { /* a damaged record is ignored */ }
  })();
  return restoring;
}

function reset(keepDraft: boolean): void {
  generation++;
  abort?.abort(); abort = null;
  history = []; setShown([]); setPending([]); setStatus(''); setBusy(false);
  if (!keepDraft) setDraftValue('');
  clearTimeout(fadeTimer); setAiTouched(new Set<string>());
}
/** The "New chat" button: a new conversation for the same project. */
export function newChat(): void { reset(true); void clearChat().then(persist); }
// Another project was opened: its conversation starts empty (store.ts has already cleared the stored one).
onProjectOpened(() => reset(false));

// ---- a turn ----------------------------------------------------------------------------
/** Send the draft and the attached images. Returns 'no-key' when there is no key to send with. */
export async function sendMessage(key: string, model: string, via: { transport?: (req: Request) => Promise<Reply>; service?: string; link?: { href: string; label: string } } = {}): Promise<'no-key' | ApiError['kind'] | void> {
  const text = draft().trim(), images = pending();
  if (busy() || (!text && !images.length)) return;
  if (!key) return 'no-key';
  const gen = generation, mine = () => gen === generation;
  setDraftValue(''); setPending([]); setBusy(true); setStatus('');
  const user: Block[] = [...images.map(i => i.block), { type: 'text', text: text || 'Build what the image shows.' }];
  setShown(produce(s => { s.push({ role: 'user', text, images: images.map(i => i.url), actions: [] }); s.push({ role: 'assistant', text: '', images: [], actions: [], busy: true }); }));
  const at = shown.length - 1, depth = undoDepth(), touched = new Set<string>();
  scroll();
  const ctrl = new AbortController(); abort = ctrl;
  clearTimeout(fadeTimer);
  const r = await runTurn({
    key, model, host, history, user, signal: ctrl.signal, beginGroup: beginUndoGroup, endGroup: endUndoGroup, transport: via.transport, service: via.service,
    events: {
      onText: d => { if (mine()) { setShown(at, 'text', t => t + d); scroll(); } },
      onAction: (line, ok) => { if (mine()) { setShown(at, 'actions', a => [...a, { line, ok }]); scroll(); } },
      onTouched: ids => { if (mine()) { ids.forEach(id => touched.add(id)); setAiTouched(new Set(touched)); } },
      onStatus: t => { if (mine()) setStatus(t); }, onUsage: u => { if (mine()) setShown(at, 'usage', u); },
    },
  });
  if (!mine()) return;                    // the conversation was replaced while this turn ran
  history = r.messages;
  setShown(at, produce(m => {
    m.busy = false; m.usage = r.usage;
    if (r.changed && undoDepth() > depth) m.undoTo = depth;
    if (r.error) { m.error = redact(r.error); if (r.errorKind === 'credit' && via.link) m.link = via.link; }
    if (r.stopped === 'cancelled') m.note = 'Stopped.';
    if (r.stopped === 'limit') m.note = 'Stopped: the limit of steps for one turn was reached. Send "continue" to go on.';
  }));
  setBusy(false); setStatus(''); abort = null;
  if (r.changed) window.dispatchEvent(new CustomEvent('nodal:fit'));          // bring what was built into view
  fadeTimer = window.setTimeout(() => setAiTouched(new Set<string>()), 4000);
  scroll();
  void persistNow();
  return r.errorKind;
}
// ---- basic mode (Gemini Nano) ----------------------------------------------------------
/**
 * Send the draft to the on-device model, which fills the form. Nothing is built yet: the form appears in
 * the conversation for the user to check. `read` is the model call (see nano.ts).
 */
export async function sendBasic(read: (text: string, images: Blob[], signal: AbortSignal) => Promise<StructureForm>): Promise<void> {
  const text = draft().trim(), images = pending();
  if (busy() || (!text && !images.length)) return;
  const gen = generation, mine = () => gen === generation;
  setDraftValue(''); setPending([]); setBusy(true); setStatus('Gemini Nano is reading your request on this computer…');
  setShown(produce(s => { s.push({ role: 'user', text, images: images.map(i => i.url), actions: [] }); s.push({ role: 'assistant', text: '', images: [], actions: [], busy: true }); }));
  const at = shown.length - 1, ctrl = new AbortController(); abort = ctrl;
  scroll();
  try {
    const blobs = await Promise.all(images.map(i => fetch(i.url).then(r => r.blob())));
    const form = await read(text, blobs, ctrl.signal);
    if (!mine()) return;
    setShown(at, produce(m => {
      m.busy = false; m.form = form;
      m.text = form.kind === 'not_supported' ? 'This is outside what the basic mode can build (2D beams, cantilevers, continuous beams, trusses and plane frames). Choose Claude in Settings for it.' : 'Here is what I read. Check the numbers and change any that are wrong, then build.';
    }));
  } catch (e) {
    if (!mine()) return;
    const stopped = ctrl.signal.aborted || (e as Error)?.name === 'AbortError';
    setShown(at, produce(m => { m.busy = false; if (stopped) m.note = 'Stopped.'; else m.error = redact(String((e as Error)?.message ?? e)).slice(0, 300); }));
  } finally {
    if (mine()) { setBusy(false); setStatus(''); abort = null; scroll(); void persistNow(); }
  }
}
/** Change one field of the form shown in message i (before it is built). */
export function editForm(i: number, change: (f: StructureForm) => void): void {
  if (!shown[i]?.form || shown[i].built) return;
  setShown(i, 'form', produce(f => { change(f as StructureForm); }));
  void persistNow();
}
const first = (v: any): any => v?.branches ? first(v.branches[0]?.items?.[0]) : v?.items ? v.items[0] : Array.isArray(v) ? first(v[0]) : v;
const fmt = (x: number) => { const t = (Math.abs(x) >= 100 ? x.toFixed(1) : x.toFixed(2)).replace(/\.?0+$/, ''); return t === '-0' ? '0' : t.replace('-', '−'); };
/** Build the model of the form in message i, as one undo step, and report what Nodal's solver found. */
export async function buildBasic(i: number): Promise<void> {
  const m = shown[i]; if (!m?.form || m.built) return;
  if (project.units !== 'SI') { setShown(i, 'error', 'The basic mode builds in SI units (m, kN). Switch Units to SI, then build again.'); return; }
  const b = buildFromForm(JSON.parse(JSON.stringify(m.form)));
  if ('error' in b) { setShown(i, 'error', b.error); return; }
  const depth = undoDepth(), empty = !project.graph.nodes.length, spot = empty ? { x: 60, y: 60 } : freeSpot();
  beginUndoGroup();
  let ids: string[] = [];
  try { ids = insertFragment(b.project.graph, spot.x, spot.y); } finally { endUndoGroup(); }
  setAiTouched(new Set(ids));
  setShown(i, produce(x => { x.built = true; x.error = undefined; x.undoTo = depth; x.text = 'Built. Nodal is solving it…'; }));
  window.dispatchEvent(new CustomEvent('nodal:fit'));
  await settled();
  const nodes = project.graph.nodes.filter(n => ids.includes(n.id)), out = (type: string, o: number) => { const n = nodes.find(x => x.type === type); return n ? first(engine.outputs(n.id)[o]) : undefined; };
  const hi = out('fe.res.envelope', 3), lo = out('fe.res.envelope', 2), d = out('fe.static', 1), errors = nodes.filter(n => engine.status(n.id).state === 'error').length;
  const parts: string[] = [];
  if (typeof hi === 'number' && typeof lo === 'number') parts.push(`bending moments from ${fmt(lo)} to ${fmt(hi)} kN·m`);
  if (typeof d === 'number') parts.push(`largest displacement ${fmt(d)} mm`);
  setShown(i, produce(x => {
    x.text = errors ? `Built, but ${errors} component${errors === 1 ? ' reports' : 's report'} an error: see the canvas.`
      : `Built and solved. Nodal's solver: ${parts.join(', ') || 'see the result panels on the canvas'}. The Result View shows the diagram.`;
    if (b.notBuilt.length) x.note = 'Not built: ' + b.notBuilt.join('; ') + '.';
  }));
  fadeTimer = window.setTimeout(() => setAiTouched(new Set<string>()), 4000);
  scroll(); void persistNow();
}

/** Stop the running turn. */
export function stop(): void { abort?.abort(); }

/** Undo every canvas change of one turn, and tell the model so it does not work from a stale graph. */
export function undoTurn(i: number): void {
  const d = shown[i]?.undoTo;
  if (d === undefined) return;
  undoTo(d);
  setShown(i, produce(m => { m.undone = true; m.undoTo = undefined; }));
  setAiTouched(new Set<string>());
  history.push({ role: 'user', content: [{ type: 'text', text: '(The user undid the changes of your last turn. Call get_graph before editing again.)' }] }, { role: 'assistant', content: [{ type: 'text', text: 'Understood.' }] });
  void persistNow();
}
