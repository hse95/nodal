import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';
import { fileURLToPath } from 'node:url';

// `base: './'` keeps every asset URL relative so the static build works
// unchanged under any GitHub Pages sub-path (https://user.github.io/repo/).
/**
 * Writes the service worker that makes the app work offline. It is generated at build time so that it
 * carries the list of built files and changes whenever they do, which is what makes browsers update it.
 */
function offline(): import('vite').Plugin {
  return {
    name: 'nodal-offline', apply: 'build',
    generateBundle(_o, bundle) {
      const files = Object.keys(bundle).filter(f => !f.endsWith('.map') && f !== 'connect.html').sort();
      let h = 5381; for (const ch of files.join('|')) h = ((h << 5) + h + ch.charCodeAt(0)) >>> 0;
      const sw = `// Generated at build time. Offline support for Nodal: everything the app needs is kept in a cache.
const CACHE = 'nodal-${h.toString(36)}';
// Files in assets/ carry a hash of their content in the name, so a copy from the version before is still right.
const FILES = ${JSON.stringify(['./', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', ...files])};
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => Promise.all(FILES.map(f => (f.startsWith('assets/') ? caches.match(f) : Promise.resolve()).then(old => old ? c.put(f, old) : c.add(new Request(f, { cache: 'reload' }))).catch(() => undefined)))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('nodal-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;          // other sites (the visit counter, Anthropic) and every POST go straight to the network, never cached
  // The page itself comes from the network, so that a new version is used at once; when there is no connection, or
  // none worth waiting for (a phone with one bar), the copy opens instead.
  if (url.pathname.endsWith('/connect.html')) return;                               // linking Claude needs the network anyway
  if (req.mode === 'navigate') {
    const copy = () => caches.match('./', { ignoreSearch: true });
    e.respondWith(new Promise(done => {
      const late = setTimeout(() => copy().then(r => { if (r) done(r); }), 3500);
      fetch(req).then(r => { clearTimeout(late); done(r); }, () => { clearTimeout(late); copy().then(r => done(r || Response.error())); });
    }));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); } return res; })));
});
`;
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: sw });
    },
  };
}
/**
 * The parts that seldom change get files of their own: the 3D library and the steel tables with the verification
 * models. They load side by side with the app, and a returning visitor does not fetch them again with every update.
 */
function split(id: string): string | undefined {
  if (/node_modules\/three\/build/.test(id)) return 'three';
  if (/src\/data\/aisc|src\/verify\/benchmarks\//.test(id)) return 'tables';
}
export default defineConfig({
  base: './',
  plugins: [solid(), offline()],
  worker: { format: 'es' },
  // rhino3dm's loader contains a Node-only `require("ws")`; point it at an empty module for the browser build.
  resolve: { alias: [{ find: /^ws$/, replacement: fileURLToPath(new URL('./src/io/empty.ts', import.meta.url)) }] },
  build: { target: 'es2022', chunkSizeWarningLimit: 1100, rollupOptions: { input: { index: 'index.html', connect: 'connect.html' }, output: { manualChunks: split } } },
});
