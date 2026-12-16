/// <reference lib="webworker" />
/**
 * Solver worker. Receives { id, job } messages and answers with
 * { id, ok, result | error }. Cancellation is done by terminating the worker
 * from the main thread, so no shared state is needed here.
 */
import { executeJob, FEJob } from './client';
import { loadWasmKernel } from './wasm';
import { solverKernel, Kernel } from './factor';

// The WebAssembly kernel is loaded as soon as the worker starts; jobs wait for it (a few milliseconds).
// If it cannot be loaded, the TypeScript kernel is used and the result says so.
const ready = loadWasmKernel();

self.onmessage = async (ev: MessageEvent<{ id: number; job: FEJob; kernel?: Kernel }>) => {
  const { id, job, kernel } = ev.data;
  await ready;
  if (kernel) solverKernel.choice = kernel;
  try {
    const result = executeJob(job);
    (self as unknown as Worker).postMessage({ id, ok: true, result });
  } catch (e) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: (e as Error).message || String(e) });
  }
};
