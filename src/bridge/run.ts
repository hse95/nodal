/** The nonlinear analysis in a worker where the browser has one, otherwise here. The last results are kept, so the page and the canvas do not compute the same bridge twice. */
import type { GirderBridge } from './girder';
import type { Push } from './push';
import type { SlabBridge } from './slab';

const done = new Map<string, Promise<Push>>();
export function runPush(b: SlabBridge | GirderBridge): Promise<Push> {
  const key = JSON.stringify(b); let p = done.get(key);
  if (!p) {
    p = typeof Worker === 'undefined' ? import('./push').then(m => m.pushTruck(b)) : new Promise<Push>((ok, no) => { const w = new Worker(new URL('./push.worker.ts', import.meta.url), { type: 'module' }); w.onmessage = e => { w.terminate(); if (e.data.push) ok(e.data.push); else no(new Error(e.data.error)); }; w.onerror = e => { w.terminate(); no(new Error(e.message || 'The analysis stopped.')); }; w.postMessage(JSON.parse(key)); });
    done.set(key, p); p.catch(() => done.delete(key)); if (done.size > 12) done.delete(done.keys().next().value!);
  }
  return p;
}
