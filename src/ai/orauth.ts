/**
 * Sign-in with OpenRouter (OAuth with PKCE), done entirely in the browser: Nodal has no server.
 * https://openrouter.ai/docs/guides/overview/auth/oauth
 *
 * The key that comes back is kept in memory only, unless the user ticks "Stay signed in on this device",
 * which writes it to localStorage. It is never put in a URL, a log, an error message, a project file,
 * a share link or the autosaved work. This module is small and loads with the page, so the return from
 * OpenRouter is handled before anything else reads the address bar.
 */
import { createSignal } from 'solid-js';

export const AUTH_URL = 'https://openrouter.ai/auth';
export const KEY_EXCHANGE_URL = 'https://openrouter.ai/api/v1/auth/keys';
const PKCE = 'nodal.ai.pkce', STAY = 'nodal.ai.orKey';
/** A sign-in that was started more than this long ago is not treated as canceled when the page loads. */
const PENDING_FOR = 30 * 60 * 1000;

const storage = (kind: 'local' | 'session'): Storage | null => { try { return kind === 'local' ? globalThis.localStorage : globalThis.sessionStorage; } catch { return null; } };

// ---- PKCE helpers (Web Crypto only) -------------------------------------------------------
export function base64url(bytes: Uint8Array): string {
  let s = ''; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export const randomToken = (n = 32): string => base64url(crypto.getRandomValues(new Uint8Array(n)));
export async function challengeOf(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}
/** Lowercase hex SHA-256, used for OpenRouter's link to a key's own page. */
export async function sha256Hex(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...d].map(b => b.toString(16).padStart(2, '0')).join('');
}
/** Where OpenRouter sends the user back: this page, without its query (works on GitHub Pages and on localhost). */
export const callbackUrl = (): string => location.origin + location.pathname;

export function authUrl(challenge: string, state: string, callback = callbackUrl()): string {
  const q = new URLSearchParams({ callback_url: callback, code_challenge: challenge, code_challenge_method: 'S256', state, key_label: 'Nodal', expiration: '30-days' });
  return `${AUTH_URL}?${q.toString()}`;
}

// ---- the key --------------------------------------------------------------------------------
let memoryKey = '';
const stored = (): string => storage('local')?.getItem(STAY) ?? '';
export const [orKey, setOrKeySignal] = createSignal(stored() || memoryKey);
export const [staySignedIn, setStaySignal] = createSignal(!!stored());
export function setOrKey(key: string): void {
  memoryKey = key;
  try { if (staySignedIn() && key) storage('local')?.setItem(STAY, key); else storage('local')?.removeItem(STAY); } catch { /* storage unavailable */ }
  setOrKeySignal(key);
}
/** The "Stay signed in on this device" checkbox. */
export function setStaySignedIn(on: boolean): void { setStaySignal(on); setOrKey(orKey()); }
/** Sign out: forget the key here. (Revoking it is done on the user's OpenRouter keys page.) */
export function signOut(): void { setStaySignal(false); setOrKey(''); }

// ---- messages about the sign-in, shown in the assistant panel --------------------------------
export interface Notice { kind: 'error' | 'info'; text: string; retry?: boolean }
export const [authNotice, setAuthNotice] = createSignal<Notice | null>(null);
export const [authBusy, setAuthBusy] = createSignal(false);

// ---- step 1: start --------------------------------------------------------------------------
/**
 * Start the sign-in: make the verifier, challenge and state, keep the verifier and state for the return
 * (sessionStorage, until then only), and leave for OpenRouter. The caller saves the work first.
 */
export async function startSignIn(go: (url: string) => void = u => location.assign(u), callback = callbackUrl()): Promise<void> {
  const verifier = randomToken(32), state = randomToken(16), challenge = await challengeOf(verifier);
  storage('session')?.setItem(PKCE, JSON.stringify({ verifier, state, t: Date.now() }));
  setAuthNotice(null);
  go(authUrl(challenge, state, callback));
}

// ---- step 2: the return ---------------------------------------------------------------------
export type Return =
  | { kind: 'none' }
  | { kind: 'code'; code: string; verifier: string }
  | { kind: 'bad-state' }
  | { kind: 'canceled' };
/**
 * Read the address bar once, at start-up. The code and state are removed from it at once, so the code
 * does not stay in the browser history. A stored sign-in with no code coming back means it was canceled.
 */
export function takeReturn(): Return {
  const q = new URLSearchParams(location.search), code = q.get('code'), state = q.get('state');
  let pending: { verifier: string; state: string; t: number } | null = null;
  try { pending = JSON.parse(storage('session')?.getItem(PKCE) ?? 'null'); } catch { pending = null; }
  if (code !== null || state !== null) {
    q.delete('code'); q.delete('state');
    const rest = q.toString();
    history.replaceState(history.state, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
  }
  storage('session')?.removeItem(PKCE);
  if (code) {
    if (!pending || !state || state !== pending.state) return { kind: 'bad-state' };
    return { kind: 'code', code, verifier: pending.verifier };
  }
  if (pending && Date.now() - pending.t < PENDING_FOR) return { kind: 'canceled' };
  return { kind: 'none' };
}

/** Plain messages for the documented errors of the key exchange. */
export function exchangeError(status: number): string {
  if (status === 400) return 'Sign-in failed: OpenRouter did not accept the sign-in method. Please try again.';
  if (status === 403) return 'Sign-in failed: the sign-in code was not accepted or has expired (codes last 10 minutes). Please try again.';
  if (status === 405) return 'Sign-in failed: OpenRouter refused the request. Please try again.';
  return 'Sign-in failed: OpenRouter did not respond as expected. Please try again.';
}
/** Exchange the code for the user's key. */
export async function exchange(code: string, verifier: string, fetcher: typeof fetch = fetch): Promise<{ key: string } | { error: string }> {
  let res: Response;
  try {
    res = await fetcher(KEY_EXCHANGE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }) });
  } catch { return { error: 'Sign-in failed: OpenRouter could not be reached. Check your internet connection and try again.' }; }
  if (!res.ok) return { error: exchangeError(res.status) };
  try {
    const j = await res.json();
    if (typeof j?.key === 'string' && j.key) return { key: j.key };
  } catch { /* fall through */ }
  return { error: 'Sign-in failed: OpenRouter did not send a key. Please try again.' };
}
/** Handle what takeReturn() found. Resolves when the sign-in is finished (or has failed). */
export async function completeReturn(r: Return, fetcher: typeof fetch = fetch): Promise<void> {
  if (r.kind === 'none') return;
  if (r.kind === 'bad-state') { setAuthNotice({ kind: 'error', text: 'Sign-in failed, please try again.', retry: true }); return; }
  if (r.kind === 'canceled') { setAuthNotice({ kind: 'info', text: 'Sign-in was canceled.' }); return; }
  setAuthBusy(true);
  const out = await exchange(r.code, r.verifier, fetcher);
  setAuthBusy(false);
  if ('key' in out) { setOrKey(out.key); setAuthNotice({ kind: 'info', text: 'Signed in to OpenRouter. You can send a message now.' }); }
  else setAuthNotice({ kind: 'error', text: out.error, retry: true });
}
