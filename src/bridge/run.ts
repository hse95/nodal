/** The nonlinear analysis in a worker where the browser has one, otherwise here. The last results are kept, so the page and the canvas do not compute the same bridge twice. */
import type { GirderBridge } from './girder';
import type { Push } from './push';
import type { SlabBridge } from './slab';
import { judge, type Judge } from './similar';

const done = new Map<string, Promise<Push>>();
export function runPush(b: SlabBridge | GirderBridge): Promise<Push> {
  const key = JSON.stringify(b); let p = done.get(key);
  if (!p) {
    p = typeof Worker === 'undefined' ? import('./push').then(m => m.pushTruck(b)) : new Promise<Push>((ok, no) => { const w = new Worker(new URL('./push.worker.ts', import.meta.url), { type: 'module' }); w.onmessage = e => { w.terminate(); if (e.data.push) ok(e.data.push); else no(new Error(e.data.error)); }; w.onerror = e => { w.terminate(); no(new Error(e.message || 'The analysis stopped.')); }; w.postMessage(JSON.parse(key)); });
    done.set(key, p); p.catch(() => done.delete(key)); if (done.size > 12) done.delete(done.keys().next().value!);
  }
  return p;
}

/** Rates bridges in up to four workers where the browser has them, otherwise here. `tell` hears how many are done. */
export const rateAll = (tell?: (done: number, of: number) => void): Judge => async records => {
  const out: ReturnType<typeof judge>[] = records.map(() => null), n = records.length; if (typeof Worker === 'undefined') return records.map(judge);
  let next = 0, done = 0; const one = () => new Promise<void>((ok, no) => {
    const w = new Worker(new URL('./similar.worker.ts', import.meta.url), { type: 'module' }), go = () => { if (next >= n) { w.terminate(); ok(); } else { const i = next++; w.postMessage({ i, record: records[i] }); } };
    w.onmessage = e => { out[e.data.i] = e.data.got; tell?.(++done, n); go(); }; w.onerror = e => { w.terminate(); no(new Error(e.message || 'The similar bridges could not be rated.')); }; go();
  });
  await Promise.all(Array.from({ length: Math.min(4, n, Math.max(1, (navigator.hardwareConcurrency ?? 2) - 1)) }, one)); return out;
};
