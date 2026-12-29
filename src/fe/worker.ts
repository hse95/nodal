/// <reference lib="webworker" />
/**
 * Solver worker. Receives { id, job } messages and answers with
 * { id, ok, result | error }. Cancellation is done by terminating the worker
 * from the main thread, so no shared state is needed here.
 *
 * The same script is also what a helper runs (team.ts): a solver worker starts helpers of its own for the large
 * steps of a job, after asking the main thread how many cores are free ({ id, want } is answered with { granted },
 * { id, back } returns them). Ending the solver worker ends its helpers with it.
 */
import { jobSteps, jobModel, FEJob } from './client';
import { loadWasmKernel } from './wasm';
import { solverKernel, Kernel } from './factor';
import { helperMain, Port, Team } from './team';

// The WebAssembly kernel is loaded as soon as the worker starts; jobs wait for it (a few milliseconds).
// If it cannot be loaded, the TypeScript kernel is used and the result says so.
const ready = loadWasmKernel();
const scope = self as unknown as DedicatedWorkerGlobalScope;

let current = 0, answer: ((n: number) => void) | null = null, idle: ReturnType<typeof setTimeout> | undefined;
const gigabytes = (navigator as { deviceMemory?: number }).deviceMemory ?? 4;
const team = new Team({
  memory: Math.min(4, gigabytes / 3) * 1e9,
  start(failed): Port {
    const w = new Worker(scope.location.href, { type: 'module', name: 'nodal-helper' });
    w.onerror = ev => { ev.preventDefault(); failed(ev.message || 'a helper stopped unexpectedly'); };
    return { post: (m, t) => w.postMessage(m, t ?? []), listen: on => { w.onmessage = ev => on(ev.data); }, close: () => w.terminate() };
  },
  // Browsers without workers inside workers (Safari before 15.5) solve on one core.
  lease: want => new Promise(r => { if (want < 1 || typeof Worker === 'undefined') { r(0); return; } answer = r; scope.postMessage({ id: current, want }); }),
  giveBack: n => { if (n > 0) scope.postMessage({ id: current, back: n }); },
});

let helper: ((msg: never) => void) | null = null;
scope.onmessage = async (ev: MessageEvent<{ op?: string; id: number; job: FEJob; kernel?: Kernel; granted?: number; cores?: number }>) => {
  if (ev.data.op) { helper ??= helperMain({ post: (m, t) => scope.postMessage(m, t ?? []), listen: () => undefined }); helper(ev.data as never); return; }
  if (ev.data.granted !== undefined) { answer?.(ev.data.granted); answer = null; return; }
  const { id, job, kernel, cores = 1 } = ev.data;
  current = id; clearTimeout(idle);
  await ready;
  if (kernel) solverKernel.choice = kernel;
  // Large models will want helpers after the set-up, which takes a while: start them now.
  if (jobModel(job).nodes.length > 3 * 6000 && solverKernel.choice === 'wasm' && typeof Worker !== 'undefined') team.prepare(Math.min(cores, 8) - 1);
  try {
    const result = await team.run(jobSteps(job));
    scope.postMessage({ id, ok: true, result });
  } catch (e) {
    scope.postMessage({ id, ok: false, error: (e as Error).message || String(e) });
  }
  idle = setTimeout(() => team.stop(), 15000);           // helpers wait a little for the next job, then give their memory back
};
