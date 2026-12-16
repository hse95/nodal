/**
 * The assistant's conversation, kept outside the panel that shows it. Switching to the Inspector unmounts
 * the panel but not this module, so the conversation stays and a running turn goes on (Stop still works).
 * It is saved next to the autosaved project and comes back after a reload. Opening another project, or
 * File > New, starts a new conversation. It is never put in .nodal files or share links.
 * The API key is not handled here: the panel passes it in for each turn, exactly as before.
 */
import { createSignal } from 'solid-js';
import { createStore, produce, unwrap } from 'solid-js/store';
import { project, mutate, settled, engine, beginUndoGroup, endUndoGroup, undoDepth, undoTo, setAiTouched, saveChat, loadChat, clearChat, onProjectOpened, chatResetSinceLoad } from '../ui/store';
import { runTurn } from './agent';
import type { Block, ImageBlock, Message, Usage } from './client';
import type { GraphHost } from './tools';
import { redact } from './key';
import { capChat, StoredChat } from './chat-cap';

export interface Shown { role: 'user' | 'assistant'; text: string; images: string[]; imagesDropped?: number; actions: { line: string; ok: boolean }[]; usage?: Usage; note?: string; error?: string; undoTo?: number; undone?: boolean; busy?: boolean }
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
function persistNow(): void {
  if (busy()) return;                    // saved when the turn ends; a turn cut short by a reload is not kept
  const shownNow = unwrap(shown) as Shown[];
  if (!shownNow.length && !draft()) { void clearChat(); return; }
  const chat: StoredChat = { v: 1, shown: shownNow.map(({ undoTo: _u, busy: _b, ...m }) => m), history, draft: draft() };
  void saveChat(JSON.stringify(capChat(chat)));
}
function persist(): void { clearTimeout(saveTimer); saveTimer = window.setTimeout(persistNow, 400); }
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
export async function sendMessage(key: string, model: string): Promise<'no-key' | void> {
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
    key, model, host, history, user, signal: ctrl.signal, beginGroup: beginUndoGroup, endGroup: endUndoGroup,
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
    if (r.error) m.error = redact(r.error);
    if (r.stopped === 'cancelled') m.note = 'Stopped.';
    if (r.stopped === 'limit') m.note = 'Stopped: the limit of steps for one turn was reached. Send "continue" to go on.';
  }));
  setBusy(false); setStatus(''); abort = null;
  if (r.changed) window.dispatchEvent(new CustomEvent('nodal:fit'));          // bring what was built into view
  fadeTimer = window.setTimeout(() => setAiTouched(new Set<string>()), 4000);
  scroll();
  persistNow();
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
  persistNow();
}
