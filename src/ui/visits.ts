/**
 * Visit counter: page views only, counted with GoatCounter (https://www.goatcounter.com).
 *
 * Sent once per page load: a fixed path ("/" for the app, "/embed" for an embedded model), the title
 * "Nodal", the referring site (its origin only, nothing after it), and what GoatCounter's script adds:
 * the screen size and a bot flag. GoatCounter works out the browser and the country from the request.
 * Never sent: the address's query string, the part after "#" (a share link carries the whole model there),
 * anything from inside the app, or any model data. No cookies, and nothing stored for counting.
 *
 * Not counted: anywhere but the live site (so not local development, preview builds or CI), automated
 * browsers (navigator.webdriver), and browsers that send Do Not Track or Global Privacy Control.
 *
 * The script is GoatCounter's own count.js, pinned to version 5 with its published integrity hash, so the
 * code that runs is the code that was reviewed. That version always adds `q = location.search` to what it
 * sends; the wrapper below removes it. If the script cannot load (offline, blocked), nothing happens.
 */
export const COUNTER = {
  endpoint: 'https://hse95-nodal.goatcounter.com/count',
  script: 'https://gc.zgo.at/count.v5.js',
  integrity: 'sha384-atnOLvQb9t+jTSipvd75X2yginT4PjVbqDdlJAmxMm+wYElFmeR6EmLP5bYeoRVQ',
  /** The live site. A copy served from anywhere else does not report to this counter. */
  host: 'hse95.github.io',
  title: 'Nodal',
};

export interface CountEnv { prod: boolean; hostname: string; webdriver: boolean; doNotTrack: unknown[]; gpc: unknown }
/** Why this page view is not counted, or null if it is. */
export function skipReason(e: CountEnv): string | null {
  if (!e.prod) return 'development build';
  if (e.hostname !== COUNTER.host) return 'not the live site';
  if (e.webdriver) return 'automated browser';
  if (e.doNotTrack.some(v => v === '1' || v === 'yes' || v === 1)) return 'Do Not Track';
  if (e.gpc === true || e.gpc === '1') return 'Global Privacy Control';
  return null;
}
/** The referring site: its origin only ("https://www.linkedin.com"), or nothing. */
export function referringSite(referrer: string): string {
  try { return referrer ? new URL(referrer).origin : ''; } catch { return ''; }
}

let started = false;
/** Count this page view once, after the page has loaded and painted. Never throws, never blocks. */
export function countVisit(): void {
  if (started) return;
  started = true;
  try {
    const nav = navigator as Navigator & { msDoNotTrack?: string; globalPrivacyControl?: boolean };
    const why = skipReason({
      prod: import.meta.env.PROD, hostname: location.hostname, webdriver: !!navigator.webdriver,
      doNotTrack: [nav.doNotTrack, (window as any).doNotTrack, nav.msDoNotTrack], gpc: nav.globalPrivacyControl,
    });
    if (why) return;
    const embed = new URLSearchParams(location.search).has('embed');
    const go = () => {
      const w = window as any;
      // Set before the script runs: count nothing on load, bind no click events; count inside a frame only for an embed.
      w.goatcounter = { no_onload: true, no_events: true, allow_frame: embed };
      const s = document.createElement('script');
      s.async = true; s.src = COUNTER.script; s.integrity = COUNTER.integrity; s.crossOrigin = 'anonymous'; s.referrerPolicy = 'no-referrer';
      s.dataset.goatcounter = COUNTER.endpoint;
      s.dataset.goatcounterSettings = JSON.stringify({ no_onload: true, no_events: true, allow_frame: embed });
      s.onload = () => {
        try {
          const gc = w.goatcounter, get = gc.get_data;
          gc.get_data = (vars: unknown) => { const d = get(vars); delete d.q; return d; };   // never the query string
          gc.count({ path: embed ? '/embed' : '/', title: COUNTER.title, referrer: referringSite(document.referrer), event: false });
        } catch { /* counting is never allowed to affect the app */ }
      };
      s.onerror = () => s.remove();
      document.head.appendChild(s);
    };
    // After the first paint and once the page is idle, so it never competes with the app for the network.
    const later = () => { const ric = (window as any).requestIdleCallback as undefined | ((f: () => void, o?: { timeout: number }) => void); if (ric) ric(go, { timeout: 4000 }); else setTimeout(go, 1500); };
    if (document.readyState === 'complete') later(); else window.addEventListener('load', later, { once: true });
  } catch { /* never affects the app */ }
}
