import { render } from 'solid-js/web';
import './styles.css';
import { installRunners } from './ui/workers';
import { App } from './ui/App';
import { countVisit } from './ui/visits';
import { loadWasmKernel } from './fe/wasm';
import { LINK_KEY, readLink, relay } from './ai/relay';

installRunners();
render(() => <App />, document.getElementById('root')!);
document.documentElement.style.background = '';                                   // the color index.html shows until the app is there

// Offline support: once the page has loaded, a service worker keeps a copy of the app's files so that Nodal
// opens without a connection and can be installed like an app. It is left out during automated tests.
if ('serviceWorker' in navigator && import.meta.env.PROD && !navigator.webdriver && !new URLSearchParams(location.search).has('embed')) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(() => { /* offline use is simply unavailable */ }); });
}

// ?bench=cores: a page that measures the solver with different numbers of cores on this computer (src/ui/bench.ts).
if (new URLSearchParams(location.search).get('bench') === 'cores') void import('./ui/bench').then(b => b.runBench(new URLSearchParams(location.search)));

// The solver kernel for the few solves made on this thread (the verification panel); analyses run in a worker,
// which loads its own copy. Loaded after the page is up, as a separate small file.
// The kernel's bytes are a separate chunk, fetched after the page has loaded (wasm.ts itself is small and already in the bundle).
window.addEventListener('load', () => { void loadWasmKernel(); }, { once: true });

// Nodal Connect: only in a browser where the user has allowed Claude (src/ai/connect.ts), or as soon as they do.
if (relay() && !new URLSearchParams(location.search).has('embed')) {
  const link = () => { if (readLink()?.on) void import('./ai/connect').then(c => c.start()); };
  window.addEventListener('load', link, { once: true }); window.addEventListener('storage', e => { if (e.key === LINK_KEY) link(); });
}

// Visit counter: one page view per load, after the page has painted; see src/ui/visits.ts for what is sent.
countVisit();
