/**
 * Where the user's Anthropic API key lives. By default it is kept for the browser session only
 * (sessionStorage, with a plain variable as a fallback). Only when the user ticks "Remember key on this
 * device" is it written to localStorage. It is never part of a project file, a link or a log.
 */
export const MODELS = [
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', note: 'default; good balance of cost and ability' },
  { id: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6', note: 'newer; same price' },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', note: 'fastest and cheapest' },
  { id: 'claude-opus-5-6', name: 'Claude Opus 5.6', note: 'more capable, costs more' },
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', note: 'the previous Opus; same price' },
  { id: 'claude-fable-5-2', name: 'Claude Fable 5.2', note: 'most capable, costs most' },
] as const;
export const DEFAULT_MODEL = MODELS[0].id;
const KEY = 'nodal.ai.key', MODEL = 'nodal.ai.model';
let memory = '';
const store = (kind: 'local' | 'session'): Storage | null => { try { return kind === 'local' ? globalThis.localStorage : globalThis.sessionStorage; } catch { return null; } };

export function loadKey(): { key: string; remembered: boolean } {
  const saved = store('local')?.getItem(KEY);
  if (saved) return { key: saved, remembered: true };
  return { key: store('session')?.getItem(KEY) ?? memory, remembered: false };
}
export function saveKey(key: string, remember: boolean): void {
  const k = key.trim();
  memory = k;
  const local = store('local'), session = store('session');
  try { if (remember && k) local?.setItem(KEY, k); else local?.removeItem(KEY); } catch { /* storage unavailable */ }
  try { if (!remember && k) session?.setItem(KEY, k); else session?.removeItem(KEY); } catch { /* storage unavailable */ }
}
export function forgetKey(): void { memory = ''; try { store('local')?.removeItem(KEY); } catch { /* ignore */ } try { store('session')?.removeItem(KEY); } catch { /* ignore */ } }
export function loadModel(): string { const m = store('local')?.getItem(MODEL); return MODELS.some(x => x.id === m) ? m! : DEFAULT_MODEL; }
export function saveModel(id: string): void { if (MODELS.some(x => x.id === id)) try { store('local')?.setItem(MODEL, id); } catch { /* ignore */ } }
/** Remove anything that looks like an Anthropic or OpenRouter key from text before it is shown or logged. */
export { redactKeys as redact } from './redact';
/**
 * Versions 0.7.0–0.7.2 could sign in to OpenRouter and keep that key in this browser. That option is gone:
 * remove anything it left behind (the key, the chosen provider and model, an unfinished sign-in).
 */
export function forgetOpenRouter(): void {
  for (const k of ['nodal.ai.orKey', 'nodal.ai.provider', 'nodal.ai.orModel']) try { store('local')?.removeItem(k); } catch { /* ignore */ }
  try { store('session')?.removeItem('nodal.ai.pkce'); } catch { /* ignore */ }
}
