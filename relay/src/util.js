export const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const random = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
export const sha256 = async text => b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
/** Compares two hashes without stopping at the first difference. */
export function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
/** The secret a browser makes for itself: 32 random bytes as 43 characters. Its hash names the browser's room. */
export const isSecret = s => typeof s === 'string' && /^[A-Za-z0-9_-]{43}$/.test(s);
/** Codes and tokens are "<room>.<random>", so that the room is found without a list of tokens. */
export const roomOf = token => { const m = /^([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/.exec(String(token ?? '')); return m ? m[1] : null; };
