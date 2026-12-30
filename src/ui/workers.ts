/**
 * Browser-side runners: the solver workers (with cancellation by termination)
 * and the sandbox worker for the Script component.
 *
 * Analyses that do not depend on each other run at the same time, each in its own solver worker, up to the number of
 * cores in use. Cores that are free then can be leased by a running analysis for its large steps (fe/team.ts).
 */
import { setFERunner, jobModel, FEJob, FEJobResult } from '../fe/client';
import { setScriptRunner, SCRIPT_PRELUDE } from '../components/structure';
import FEWorker from '../fe/worker?worker';
import type { FEModel } from '../fe/model';
import { ui } from './store';
import { phone } from './phoneMode';

/** One solver worker. It does one job at a time and may start helpers for it with cores leased to it. */
interface Solver { worker: Worker; job: Job | null; leased: number; timer?: ReturnType<typeof setTimeout> }
interface Job { id: number; job: FEJob; memory: number; resolve: (r: FEJobResult) => void; reject: (e: Error) => void }
let seq = 0;
const solvers: Solver[] = [], waiting: Job[] = [];

/** Cores used when the choice is automatic: one less than the computer has, at most 8, or 12 on computers whose real cores (half of what the browser counts) are that many. 2 on phones. */
export const autoCores = (): number => { const n = navigator.hardwareConcurrency || 2; return Math.max(1, Math.min(n - 1, phone() ? 2 : Math.min(12, Math.max(8, Math.floor(n / 2))))); };
/** Cores the solver may use: the choice in the Solver menu, or the automatic number. */
export const coreCount = (): number => (ui.cores > 0 ? Math.min(ui.cores, Math.max(1, navigator.hardwareConcurrency || 1)) : autoCores());
const busy = (): Solver[] => solvers.filter(s => s.job);
const coresInUse = (): number => busy().reduce((n, s) => n + 1 + s.leased, 0);
/** Rough memory of an analysis, so that several large ones do not run side by side. */
const memoryOf = (m: FEModel): number => 2e7 + 1.5e4 * (m.nodes.length / 3) + 1e4 * (m.beams.length + 2 * m.shells.length + 2 * (m.solids ?? []).length);
const MEMORY = Math.min(4, ((navigator as { deviceMemory?: number }).deviceMemory ?? 4) / 2) * 1e9;

function startSolver(): Solver {
  const s: Solver = { worker: new FEWorker(), job: null, leased: 0 };
  s.worker.onmessage = (ev: MessageEvent<{ id: number; ok?: boolean; result?: FEJobResult; error?: string; want?: number; back?: number }>) => {
    const m = ev.data;
    if (!s.job || m.id !== s.job.id) return;
    if (m.want !== undefined) { const n = Math.max(0, Math.min(m.want, coreCount() - coresInUse())); s.leased += n; s.worker.postMessage({ granted: n }); return; }
    if (m.back !== undefined) { s.leased = Math.max(0, s.leased - m.back); next(); return; }
    const { job } = s;
    s.job = null; s.leased = 0;
    // One solver stays for the next job; the others are ended when they have had nothing to do for a while.
    s.timer = setTimeout(() => { if (!s.job && solvers.length > 1) drop(s); }, 20000);
    if (m.ok) job.resolve(m.result!); else job.reject(new Error(m.error));
    next();
  };
  s.worker.onerror = (ev) => { const { job } = s; drop(s); job?.reject(new Error(ev.message || 'The solver stopped unexpectedly. The model may need more memory than the browser allows.')); next(); };
  solvers.push(s);
  return s;
}
function drop(s: Solver): void { clearTimeout(s.timer); s.worker.terminate(); s.job = null; const i = solvers.indexOf(s); if (i >= 0) solvers.splice(i, 1); }
/** Start waiting jobs while cores and memory allow it (one job always runs). */
function next(): void {
  while (waiting.length) {
    const active = busy(), j = waiting[0];
    if (active.length && (coresInUse() >= coreCount() || active.reduce((m, s) => m + s.job!.memory, j.memory) > MEMORY)) return;
    waiting.shift();
    const s = solvers.find(q => !q.job) ?? startSolver();
    clearTimeout(s.timer); s.job = j; s.leased = 0;
    s.worker.postMessage({ id: j.id, job: j.job, kernel: ui.kernel, cores: coreCount() - coresInUse() + 1 });
  }
}
/** Stop one job, wherever it is. Ending a solver worker also ends the helpers it has started. */
function stop(id: number): void {
  const w = waiting.findIndex(j => j.id === id);
  if (w >= 0) { waiting.splice(w, 1)[0].reject(new Error('Analysis cancelled')); return; }
  const s = solvers.find(q => q.job?.id === id);
  if (!s) return;
  const { job } = s; drop(s); job!.reject(new Error('Analysis cancelled')); next();
}
/** Stop everything the solver is doing (used by the Cancel button). */
export function cancelSolver(): void {
  for (const j of waiting.splice(0)) j.reject(new Error('Analysis cancelled'));
  for (const s of busy()) stop(s.job!.id);
}
export const solverBusy = (): boolean => waiting.length > 0 || busy().length > 0;

export function installRunners(): void {
  setFERunner((job: FEJob, cancelled: () => boolean) => new Promise<FEJobResult>((resolve, reject) => {
    const id = ++seq, timer = setInterval(() => { if (cancelled()) stop(id); }, 120);
    waiting.push({ id, job, memory: memoryOf(jobModel(job)), resolve: r => { clearInterval(timer); resolve(r); }, reject: e => { clearInterval(timer); reject(e); } });
    next();
  }));

  // Script sandbox: a throw-away worker built from a Blob. Network and nested-worker APIs are removed before
  // the user code runs, the code only sees the data posted to it, and the worker is killed after 5 seconds.
  setScriptRunner((code, inputs, outputs, cancelled) => new Promise((resolve, reject) => {
    const src = `
      for (const k of ['fetch','XMLHttpRequest','WebSocket','EventSource','importScripts','indexedDB','caches','Worker','SharedWorker','BroadcastChannel','navigator']) { try { Object.defineProperty(self, k, { value: undefined, configurable: false }); } catch (e) {} }
      self.onmessage = (ev) => {
        const { code, inputs, outputs } = ev.data;
        try {
          const names = Object.keys(inputs);
          const body = '"use strict"; ' + ev.data.prelude + ' let ' + outputs.join(', ') + ';\\n' + code + '\\nreturn {' + outputs.join(', ') + '};';
          const fn = new Function(...names, body);
          self.postMessage({ ok: true, result: fn(...names.map(n => inputs[n])) });
        } catch (e) { self.postMessage({ ok: false, error: String(e && e.message || e) }); }
      };`;
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    const w = new Worker(url);
    const done = () => { clearTimeout(timeout); clearInterval(poll); w.terminate(); URL.revokeObjectURL(url); };
    const timeout = setTimeout(() => { done(); reject(new Error('The script ran for more than 5 seconds and was stopped')); }, 5000);
    const poll = setInterval(() => { if (cancelled()) { done(); reject(new Error('Cancelled')); } }, 150);
    w.onmessage = (ev) => { done(); if (ev.data.ok) resolve(ev.data.result); else reject(new Error('Script error: ' + ev.data.error)); };
    w.onerror = (ev) => { done(); reject(new Error('Script error: ' + ev.message)); };
    try { w.postMessage({ code, inputs, outputs, prelude: SCRIPT_PRELUDE }); } catch (e) { done(); reject(new Error('Script inputs could not be passed to the sandbox: ' + (e as Error).message)); }
  }));
}
