/**
 * Nodal Connect: the address of the relay that joins Claude and this browser, and what this browser remembers about it.
 * An empty address switches the feature off everywhere in the app.
 */
const ADDRESS: string = (import.meta.env.VITE_RELAY as string | undefined) ?? 'https://nodal-connect.drsamsmith5.workers.dev';
/** Automated tests never reach the real relay: they name one of their own, or have none. */
const address = (): string => { if (!navigator.webdriver) return ADDRESS; try { return localStorage.getItem('nodal.test.relay') ?? ''; } catch { return ''; } };
export const relay = (): string => address().replace(/\/+$/, '');

export const LINK_KEY = 'nodal.connect';
/** The secret that names this browser at the relay, and whether an app was allowed. It is in no project file or link. */
export interface Link { secret: string; on: boolean }
export function readLink(): Link | null {
  try { const l = JSON.parse(localStorage.getItem(LINK_KEY) ?? 'null'); return l && /^[A-Za-z0-9_-]{43}$/.test(l.secret) ? { secret: l.secret, on: l.on === true } : null; } catch { return null; }
}
export function writeLink(l: Link | null): void { if (l) localStorage.setItem(LINK_KEY, JSON.stringify(l)); else localStorage.removeItem(LINK_KEY); }
export function newSecret(): string { return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
/** Opens Claude with the name and address of the connector filled in; the person confirms there. */
export const claudeLink = (): string => `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Nodal&connectorUrl=${encodeURIComponent(relay() + '/mcp')}`;
