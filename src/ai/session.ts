/**
 * The assistant's conversation, kept outside the panel that shows it. Switching to the Inspector unmounts
 * the panel but not this module, so the conversation stays and a running turn goes on (Stop still works).
 * It is saved next to the autosaved project and comes back after a reload. Opening another project, or
 * File > New, starts a new conversation. It is never put in .nodal files or share links.
 * The API key is not handled here: the panel passes it in for each turn, exactly as before.
 */
import { compareFor, useDesign } from '../ui/compare';
import { createSignal } from 'solid-js';
import { createStore, produce, unwrap } from 'solid-js/store';
import { project, mutate, settled, engine, beginUndoGroup, endUndoGroup, undoDepth, undoTo, setAiTouched, saveChat, loadChat, clearChat, onProjectOpened, chatResetSinceLoad, autosave, insertFragment, freeSpot, removeNodes } from '../ui/store';
import type { StructureForm } from './basic/form';
import { buildFromForm } from './basic/build';
import { isNewRequest, carryLoads, cannotShow } from './basic/correct';
import { formChanges, KIND_LABEL } from './basic/describe';
import { advanced } from './basic/advanced';
import { phone, setLastForm } from '../ui/phoneMode';
import { runTurn } from './agent';
import type { Block, ImageBlock, Message, Reply, Request, Usage, ApiError } from './client';
import type { GraphHost } from './tools';
import { redact } from './key';
import { capChat, StoredChat, withoutDocuments } from './chat-cap';
import type { DocumentBlock } from './client';
import type { ModelFile } from './import-tool';

export interface Shown { role: 'user' | 'assistant'; text: string; images: string[]; imagesDropped?: number; files?: { name: string; kind: string; note: string }[]; actions: { line: string; ok: boolean }[]; usage?: Usage; note?: string; error?: string; link?: { href: string; label: string }; undoTo?: number; undone?: boolean; busy?: boolean;
  /** Basic mode: the form that was read, whether it was built, the components built, and what a follow-up changed. */
  form?: StructureForm; built?: boolean; ids?: string[]; changed?: string[];
  /** Fingerprints of the built components (with and without slider values), to notice edits made on the canvas. */
  fp?: string; fpShape?: string }
export interface PendingImage { block: ImageBlock; url: string }
/** A file that is attached to the next message: a PDF is sent as it is; of a model only `text`, the facts Nodal read from it. */
export interface PendingFile { name: string; size: number; kind: string; note: string; document?: DocumentBlock; text?: string; model?: ModelFile & { close(): void } }

/** The editor's own command layer, as the assistant's tools see it. */
export const host: GraphHost = { project: () => unwrap(project), mutate: fn => mutate(fn), settle: settled, engine, compare: compareFor, useDesign };

export const [shown, setShown] = createStore<Shown[]>([]);
export const [draft, setDraftValue] = createSignal('');
export const [pending, setPending] = createSignal<PendingImage[]>([]);
export const [pendingFiles, setPendingFiles] = createSignal<PendingFile[]>([]);
/** Model files of this conversation, still open in this tab: the assistant can import them. */
let modelFiles: (ModelFile & { close(): void })[] = [];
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
  history = []; setShown([]); setPending([]); setStatus('');
  for (const f of [...modelFiles, ...pendingFiles().flatMap(q => (q.model ? [q.model] : []))]) f.close(); modelFiles = []; setPendingFiles([]); setBusy(false);
  if (!keepDraft) setDraftValue('');
  clearTimeout(fadeTimer); setAiTouched(new Set<string>());
}
/** The "New chat" button: a new conversation for the same project. */
export function newChat(): void { reset(true); void clearChat().then(persist); }
// Another project was opened: its conversation starts empty (store.ts has already cleared the stored one).
onProjectOpened(() => reset(false));

// ---- a turn ----------------------------------------------------------------------------
/** Send the draft, the attached images and files. Returns 'no-key' when there is no key to send with. */
export async function sendMessage(key: string, model: string, via: { transport?: (req: Request) => Promise<Reply>; service?: string; link?: { href: string; label: string } } = {}): Promise<'no-key' | ApiError['kind'] | void> {
  const text = draft().trim(), images = pending(), files = pendingFiles();
  if (busy() || (!text && !images.length && !files.length)) return;
  if (!key) return 'no-key';
  const gen = generation, mine = () => gen === generation;
  setDraftValue(''); setPending([]); setPendingFiles([]); setBusy(true); setStatus('');
  for (const f of files) if (f.model) { modelFiles = modelFiles.filter(m => { const same = m.name === f.model!.name; if (same) m.close(); return !same; }); modelFiles.push(f.model); }
  const user: Block[] = [...files.flatMap(f => (f.document ? [f.document] : [])), ...images.map(i => i.block), ...files.flatMap(f => (f.text ? [{ type: 'text' as const, text: f.text }] : [])),
    { type: 'text', text: text || (files.some(f => f.model) ? 'Import the attached model. Say what is in it, what was assumed and what is missing.' : files.length ? 'Read the attached file. Say what structure it shows, then build it.' : 'Build what the image shows.') }];
  setShown(produce(s => { s.push({ role: 'user', text, images: images.map(i => i.url), ...(files.length ? { files: files.map(f => ({ name: f.name, kind: f.kind, note: f.note })) } : {}), actions: [] }); s.push({ role: 'assistant', text: '', images: [], actions: [], busy: true }); }));
  const at = shown.length - 1, depth = undoDepth(), touched = new Set<string>();
  scroll();
  const ctrl = new AbortController(); abort = ctrl;
  clearTimeout(fadeTimer);
  const r = await runTurn({
    key, model, host: { ...host, files: () => modelFiles }, history, user, signal: ctrl.signal, beginGroup: beginUndoGroup, endGroup: endUndoGroup, transport: via.transport, service: via.service,
    events: {
      onText: d => { if (mine()) { setShown(at, 'text', t => t + d); scroll(); } },
      onAction: (line, ok) => { if (mine()) { setShown(at, 'actions', a => [...a, { line, ok }]); scroll(); } },
      onTouched: ids => { if (mine()) { ids.forEach(id => touched.add(id)); setAiTouched(new Set(touched)); } },
      onStatus: t => { if (mine()) setStatus(t); }, onUsage: u => { if (mine()) setShown(at, 'usage', u); },
    },
  });
  if (!mine()) return;                    // the conversation was replaced while this turn ran
  // A PDF that Anthropic refuses would make every later message fail too: it leaves the conversation.
  history = r.errorKind === 'request' ? withoutDocuments(r.messages, '(A PDF was attached here. Anthropic did not accept it.)') : r.messages;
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
// ---- basic mode (the free reader) ------------------------------------------------------
type Read = (text: string) => Promise<StructureForm>;
type Correct = (current: StructureForm, text: string) => Promise<StructureForm>;
const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

/** A short hash of the built components (not their positions, not the result views), with or without slider values. */
function fingerprint(ids: string[], sliders: boolean): string {
  const set = new Set(ids), nodes = project.graph.nodes.filter(n => set.has(n.id) && n.type !== 'fe.view').sort((a, b) => a.id.localeCompare(b.id));
  const body = JSON.stringify([nodes.map(n => [n.type, n.label ?? '', n.type === 'param.slider' && !sliders ? { ...n.state, value: 0 } : n.state, n.consts, n.mods ?? null, n.matching ?? null, n.enabled ?? true]),
    project.graph.wires.filter(w => set.has(w.from) && set.has(w.to)).map(w => [w.from, w.out, w.to, w.inp]).sort()]);
  let h = 2166136261;
  for (let k = 0; k < body.length; k++) { h ^= body.charCodeAt(k); h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(36);
}
/** Values the user changed with the sliders of a template on the canvas, put back into the form. */
export function fromSliders(f: StructureForm, ids: string[]): StructureForm {
  const out = copy(f), set = new Set(ids);
  const val = (label: string) => { const n = project.graph.nodes.find(q => set.has(q.id) && q.type === 'param.slider' && (q.label ?? '').replace(/\s*\[[^\]]*\]$/, '') === label); return n && typeof n.state.value === 'number' ? n.state.value as number : undefined; };
  const span = val('Span'), load = val('Load'), len = val('Length'), tip = val('Tip load'), spans = val('Spans'), depth = val('Depth'), panels = val('Panels');
  if (span !== undefined) { if (out.kind === 'continuous_beam') out.span_m = span; else out.length_m = span; }
  if (load !== undefined) out.uniform_load_kN_per_m = load;
  if (spans !== undefined) out.spans = Math.round(spans);
  if (depth !== undefined) out.depth_m = depth;
  if (panels !== undefined) out.panels = Math.round(panels);
  if (len !== undefined) { const moved = carryLoads(out, { ...out, length_m: len }, ''); out.length_m = len; out.point_loads = moved.point_loads; }
  if (tip !== undefined) { const p = out.point_loads.find(q => q.direction === 'down' && Math.abs(q.position_m - out.length_m) <= 0.02 * out.length_m); if (p) p.value_kN = tip; else if (tip) out.point_loads.push({ value_kN: tip, position_m: out.length_m, direction: 'down' }); }
  return out;
}

/** The message whose model is on the canvas now: the last one built in this chat, not undone, still present. */
export function currentBasic(): number {
  const have = new Set(project.graph.nodes.map(n => n.id));
  for (let i = shown.length - 1; i >= 0; i--) { const m = shown[i]; if (m.form && m.built && !m.undone && m.ids?.some(id => have.has(id))) return i; }
  return -1;
}

/**
 * Read the draft without an AI. A first request (or a new sketch, or "make a …") is read into a new form;
 * anything else is a change to the model built last, which is applied to that form. Either way Nodal builds
 * and solves the result at once, and the reply shows what was read and assumed in a table.
 */
export async function sendBasic(read: Read, correct: Correct, how: { reading: string; changing: string; outside?: (text: string) => string | null }): Promise<void> {
  const text = draft().trim(), images = pending();
  if (busy() || (!text && !images.length)) return;
  const gen = generation, mine = () => gen === generation;
  const prev = currentBasic(), fresh = prev < 0 || isNewRequest(text, images.length > 0);
  if (project.units !== 'SI') {
    setShown(produce(s => { s.push({ role: 'user', text, images: images.map(i => i.url), actions: [] }); s.push({ role: 'assistant', text: '', images: [], actions: [], error: 'The basic mode builds in SI units (m, kN). Switch Units to SI, then send your message again.' }); }));
    setDraftValue(''); setPending([]); scroll(); void persistNow(); return;
  }
  const cannot = how.outside?.(text) ?? advanced(text) ?? (fresh ? null : cannotShow(shown[prev].form!, text));
  if (cannot) {
    setShown(produce(s => { s.push({ role: 'user', text, images: images.map(i => i.url), actions: [] }); s.push({ role: 'assistant', text: cannot, images: [], actions: [] }); }));
    setDraftValue(''); setPending([]); scroll(); void persistNow(); return;
  }
  setDraftValue(''); setPending([]); setBusy(true);
  setStatus(fresh ? how.reading : how.changing);
  setShown(produce(s => { s.push({ role: 'user', text, images: images.map(i => i.url), actions: [] }); s.push({ role: 'assistant', text: '', images: [], actions: [], busy: true }); }));
  const at = shown.length - 1, ctrl = new AbortController(); abort = ctrl;
  scroll();
  try {
    // A follow-up starts from the model as it is on the canvas: slider values the user changed are read back;
    // other edits on the canvas cannot be read back, and are replaced (the reply says so; undo brings them back).
    const ids = fresh ? [] : shown[prev].ids ?? [];
    const before = fresh ? null : (fingerprint(ids, true) !== shown[prev].fp ? fromSliders(shown[prev].form!, ids) : copy(shown[prev].form!));
    const lostEdits = !fresh && !!shown[prev].fpShape && fingerprint(ids, false) !== shown[prev].fpShape;
    const form = fresh ? await read(text) : await correct(before!, text);
    if (!mine()) return;
    if (form.kind === 'not_supported') {
      setShown(at, produce(m => { m.busy = false; m.text = fresh
        ? 'This is outside what the basic mode can build: 2D beams, cantilevers, continuous beams, trusses and plane frames. Choose Claude in Settings for it.'
        : 'That change is outside what the basic mode can build, so the model is unchanged. Choose Claude in Settings for it.'; }));
      return;
    }
    const changed = before ? formChanges(before, form) : [];
    if (before && !changed.length) {
      const quote = text.slice(0, 120).replace(/[`*_$|\\~#<>[\]]/g, '');
      setShown(at, produce(m => { m.busy = false; m.text = `I did not find a change to make in "${quote}". Say what to change, for example "the right support is a roller" or "make the load 20 kN/m".`; }));
      return;
    }
    setShown(at, produce(m => { m.form = form; m.changed = changed; }));
    setStatus(fresh ? 'Building and solving…' : 'Rebuilding and solving…');
    await buildInto(at, fresh ? -1 : prev);
    if (lostEdits && shown[at].built) setShown(at, produce(m => { m.note = [m.note, 'Edits you made on the canvas to this model, other than its sliders, were replaced. Undo AI changes brings them back.'].filter(Boolean).join(' '); }));
  } catch (e) {
    if (!mine()) return;
    const stopped = ctrl.signal.aborted || (e as Error)?.name === 'AbortError';
    setShown(at, produce(m => { m.busy = false; if (stopped) m.note = 'Stopped.'; else m.error = redact(String((e as Error)?.message ?? e)).slice(0, 300); }));
  } finally {
    if (mine()) { setBusy(false); setStatus(''); abort = null; scroll(); void persistNow(); }
  }
}

/** Values typed into the table of the current model: rebuild with them, as a new message with its own undo. */
export async function rebuildWith(form: StructureForm): Promise<void> {
  const prev = currentBasic();
  if (busy() || prev < 0) return;
  form = carryLoads(shown[prev].form!, form, '');
  const changed = formChanges(shown[prev].form!, form);
  if (!changed.length) return;
  setBusy(true);
  setShown(produce(s => { s.push({ role: 'assistant', text: '', images: [], actions: [], busy: true, form: copy(form), changed }); }));
  try { await buildInto(shown.length - 1, prev); } finally { setBusy(false); setStatus(''); scroll(); void persistNow(); }
}

const first = (v: any): any => v?.branches ? first(v.branches[0]?.items?.[0]) : v?.items ? v.items[0] : Array.isArray(v) ? first(v[0]) : v;
const fmt = (x: number) => { const t = (Math.abs(x) >= 1000 ? x.toFixed(0) : x.toFixed(2)).replace(/\.0+$|(\.\d*?)0+$/, '$1'); return t === '-0' ? '0' : t.replace('-', '−'); };
/**
 * Build the form of message i and report what Nodal's solver found. With `replace` (the message of the model on the
 * canvas), that model's components are removed and the new ones put in their place, in the same undo step.
 */
async function buildInto(i: number, replace: number): Promise<void> {
  const m = shown[i];
  const fail = (error: string) => setShown(i, produce(x => { x.busy = false; x.error = error; }));
  if (project.units !== 'SI') return fail('The basic mode builds in SI units (m, kN). Switch Units to SI, then send your message again.');
  const b = buildFromForm(copy(m.form!));
  if ('error' in b) return fail(b.error);
  // A phone shows one model at a time: a new request takes the place of what is open (undo brings it back).
  const instead = phone() && replace < 0 && project.graph.nodes.length > 0;
  const old = replace >= 0 ? (shown[replace].ids ?? []) : instead ? project.graph.nodes.map(n => n.id) : [], oldNodes = project.graph.nodes.filter(n => old.includes(n.id));
  const depth = undoDepth(), empty = !project.graph.nodes.length || instead;
  const spot = oldNodes.length && !instead ? { x: Math.min(...oldNodes.map(n => n.x)), y: Math.min(...oldNodes.map(n => n.y)) } : empty ? { x: 60, y: 60 } : freeSpot();
  beginUndoGroup();
  let ids: string[] = [];
  try { removeNodes(old); if (phone() && (instead || empty)) mutate(p => { p.graph.groups = []; p.name = KIND_LABEL[m.form!.kind]; p.description = ''; }, { undo: false, run: false }); ids = insertFragment(b.project.graph, spot.x, spot.y); } finally { endUndoGroup(); }
  setAiTouched(new Set(ids)); setLastForm({ form: copy(m.form!), ids });
  setShown(i, produce(x => { x.built = true; x.ids = ids; x.error = undefined; x.undoTo = depth; x.text = replace >= 0 ? 'Rebuilt. Nodal is solving it…' : 'Built. Nodal is solving it…'; }));
  window.dispatchEvent(new CustomEvent('nodal:fit'));
  await settled();
  setShown(i, produce(x => { x.fp = fingerprint(ids, true); x.fpShape = fingerprint(ids, false); }));
  const nodes = project.graph.nodes.filter(n => ids.includes(n.id)), out = (type: string, o: number) => { const n = nodes.find(x => x.type === type); return n ? first(engine.outputs(n.id)[o]) : undefined; };
  const hi = out('fe.res.envelope', 3), lo = out('fe.res.envelope', 2), d = out('fe.static', 1), errors = nodes.filter(n => engine.status(n.id).state === 'error').length;
  const parts: string[] = [];
  if (typeof hi === 'number' && typeof lo === 'number') parts.push(`bending moments from ${fmt(lo)} to ${fmt(hi)} kN·m`);
  if (typeof d === 'number') parts.push(`largest displacement ${fmt(d)} mm`);
  setShown(i, produce(x => {
    x.busy = false;
    const what = replace >= 0 ? 'Rebuilt and solved' : 'Built and solved';
    x.text = errors ? `${replace >= 0 ? 'Rebuilt' : 'Built'}, but ${errors} component${errors === 1 ? ' reports' : 's report'} an error: see ${phone() ? 'Graph' : 'the canvas'}.`
      : `${what}. Nodal's solver: ${parts.join(', ') || (phone() ? 'see Results' : 'see the result panels on the canvas')}. Below is what I read and assumed; tell me what to change.`;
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
  // Undo goes back to the state before reply i, so the changes of every later reply are gone too.
  setShown(produce(s => { for (let j = i; j < s.length; j++) if (j === i || s[j].undoTo !== undefined) { s[j].undone = true; s[j].undoTo = undefined; } }));
  setAiTouched(new Set<string>());
  history.push({ role: 'user', content: [{ type: 'text', text: '(The user undid the changes of your last turn. Call get_graph before editing again.)' }] }, { role: 'assistant', content: [{ type: 'text', text: 'Understood.' }] });
  void persistNow();
}
