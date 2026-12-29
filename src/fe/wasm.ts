/**
 * The WebAssembly kernel (src/fe/kernel/kernel.c): loading it, laying out its memory, and the factor it makes.
 *
 * One factorization lives in the kernel's memory at a time ("resident"). A new factorization reuses that
 * memory; if the previous factor has not been disposed it is first copied out to ordinary arrays, and its
 * later solves run in TypeScript (same panels, same answers). No shared memory is used, so no
 * cross-origin isolation is needed; a factorization on several cores (parallel-factor.ts) uses one kernel per worker.
 *
 * WebAssembly memory here is 32-bit, so it is limited to 4 GB (less on some browsers and phones). A model
 * whose factor does not fit raises an error that says so; the caller then falls back to TypeScript.
 */
import type { SymCSC, Factor, FactorOptions } from './sparse';
import { fronts, solveFronts, Fronts } from './fronts';

export interface Exports {
  memory: WebAssembly.Memory; __heap_base: WebAssembly.Global;
  factor_fronts(q0: number, q1: number, seq: number, nc: number, nm: number, col: number, x: number, cb: number, a0: number, apos: number, vals: number, kid0: number, kids: number,
    rel0: number, rel: number, X: number, CB: number, D: number, diag0: number, tol: number, zp: number, counts: number): void;
  factor_block(P: number, nr: number, w: number, D: number, diag0: number, j0: number, tol: number, zp: number, counts: number): void;
  update_block(C: number, nr: number, w: number, g: number, L: number, K: number, Dk: number): void;
  extend_add(S: number, b: number, m: number, rel: number, P: number, C: number, c: number, nr: number, at: number): void;
  solve(ns: number, nc: number, nm: number, col: number, x: number, rel0: number, rows: number, X: number, D: number, xs: number, n: number, k: number, Y: number, maxRows: number): void;
}
let kernel: Exports | null = null;
let loading: Promise<boolean> | null = null;
let failure = '';

function decode(b64: string): Uint8Array {
  if (typeof atob === 'function') { const s = atob(b64), out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; }
  return new Uint8Array((globalThis as any).Buffer.from(b64, 'base64'));
}
/** Load the kernel (once). Resolves to false, with the reason in wasmFailure(), if this environment cannot run it. */
export function loadWasmKernel(): Promise<boolean> {
  loading ??= (async () => {
    try {
      if (typeof WebAssembly !== 'object') throw new Error('WebAssembly is not available');
      const { KERNEL_WASM_BASE64 } = await import('./kernel/kernel-bytes');
      const module = await WebAssembly.compile(decode(KERNEL_WASM_BASE64) as BufferSource);
      const instance = await WebAssembly.instantiate(module, {});
      kernel = instance.exports as unknown as Exports;
      return true;
    } catch (e) { failure = (e as Error).message || String(e); kernel = null; return false; }
  })();
  return loading;
}
export const wasmReady = (): boolean => kernel !== null;
export const wasmFailure = (): string => failure;
/** Size of the kernel's memory in bytes (it grows to the largest factor so far and is not returned). */
export const wasmMemoryBytes = (): number => kernel?.memory.buffer.byteLength ?? 0;

/** The kernel's functions and memory (null until it has loaded). */
export const kernelExports = (): Exports | null => kernel;

// ---- memory layout -----------------------------------------------------------------------
/** Right-hand sides solved together. */
export const RHS_BLOCK = 8;
export interface Layout { bytes: number; at: Record<string, number> }
function layout(F: Fronts, base: number): Layout {
  // Plain arithmetic, not bitwise operators: offsets go past 2 GB, where 32-bit bitwise operations turn negative.
  const align = (x: number) => Math.ceil(x / 16) * 16;
  let off = align(base);
  const at: Record<string, number> = {}, take = (name: string, bytes: number) => { at[name] = off; off = align(off + bytes); };
  const { n, nf } = F, nnz = F.apos.length;
  for (const k of ['c', 'm', 'col', 'x', 'cb', 'seq'] as const) take(k, 4 * nf);
  take('kid0', 4 * (nf + 1)); take('kids', 4 * F.kids.length); take('rel0', 4 * (nf + 1)); take('rows', 4 * F.rows.length); take('rel', 4 * F.rel.length); take('a0', 4 * (nf + 1)); take('apos', 4 * nnz);
  take('zp', 4 * Math.max(n, 1)); take('counts', 8);
  take('D', 8 * n); take('diag0', 8 * n); take('X', 8 * F.stored);
  // The rest is needed only while factoring (matrix values and update matrices) or only while solving, in the same room.
  // Everything from `vals` on is free for other use while factoring on several cores.
  take('vals', 8 * nnz); take('CB', 8 * F.work);
  const end = off;
  off = at.vals; take('xs', 8 * n * RHS_BLOCK); take('Y', 8 * RHS_BLOCK * (F.maxRows + 2));
  return { bytes: Math.max(off, end), at };
}
export function ensureMemory(k: Exports, bytes: number): void {
  const have = k.memory.buffer.byteLength;
  if (bytes <= have) return;
  const pages = Math.ceil((bytes - have) / 65536);
  try { k.memory.grow(pages); }
  catch { throw new WasmMemoryError(`The factor needs ${(bytes / 2 ** 30).toFixed(2)} GB of WebAssembly memory, more than this browser allows (at most 4 GB).`); }
}
export class WasmMemoryError extends Error {}

interface State { F: Fronts; lay: Layout; disposed: boolean; spilled: { X: Float64Array; D: Float64Array } | null }
let resident: State | null = null;
/** The fronts whose index arrays are in the kernel's memory now (a refactorization with the same pattern does not copy them again). */
let loaded: { F: Fronts; lay: Layout } | null = null;
/** Move the resident factor out of the kernel's memory (if it is still in use) so the memory can be reused. */
export function evict(): void {
  const r = resident;
  if (!r || !kernel) return;
  if (!r.disposed && !r.spilled) {
    const buf = kernel.memory.buffer;
    r.spilled = { X: new Float64Array(buf, r.lay.at.X, r.F.stored).slice(), D: new Float64Array(buf, r.lay.at.D, r.F.n).slice() };
  }
  resident = null;
}
/** Say that the kernel's memory is used for something else from now on: nothing in it can be reused. */
export function forgetLayout(): void { evict(); loaded = null; }

/** Put the index arrays of F in the kernel's memory (unless they are there already) and return where everything is. */
export function loadFronts(k: Exports, F: Fronts): Layout {
  evict();
  if (loaded && loaded.F === F) return loaded.lay;
  loaded = null;
  const lay = layout(F, (k.__heap_base.value as number) || 65536);
  ensureMemory(k, lay.bytes);
  for (const name of ['c', 'm', 'col', 'x', 'cb', 'seq', 'kid0', 'kids', 'rel0', 'rows', 'rel', 'a0', 'apos'] as const) new Int32Array(k.memory.buffer, lay.at[name], F[name].length).set(F[name]);
  loaded = { F, lay };
  return lay;
}

/** Multifrontal LDLᵀ with the WebAssembly kernel. Throws if the kernel is not loaded or the factor does not fit. */
export function factorWasm(A: SymCSC, opt: FactorOptions = {}): Factor {
  const k = kernel;
  if (!k) throw new Error('The WebAssembly kernel is not loaded');
  const F = fronts(A), { n, nf } = F, tol = opt.tol ?? 1e-12, lay = loadFronts(k, F), { at } = lay;
  const buf = k.memory.buffer;
  const vals = new Float64Array(buf, at.vals, F.asrc.length), src = F.asrc, Ax = A.val;
  for (let p = 0; p < src.length; p++) vals[p] = Ax[src[p]];
  const diag0 = new Float64Array(buf, at.diag0, n);
  for (let j = 0; j < n; j++) diag0[j] = F.dsrc[j] >= 0 ? Ax[F.dsrc[j]] : 0;
  const counts = new Int32Array(buf, at.counts, 2); counts[0] = 0; counts[1] = 0;
  // In slices of about 0.2 s, so that a cancelled analysis stops soon.
  for (let q = 0; q < nf;) {
    if (opt.cancelled?.()) throw new Error('Analysis cancelled');
    let q1 = q, work = 0;
    while (q1 < nf && work < 2e9) work += F.flops[F.seq[q1++]];
    k.factor_fronts(q, q1, at.seq, at.c, at.m, at.col, at.x, at.cb, at.a0, at.apos, at.vals, at.kid0, at.kids, at.rel0, at.rel, at.X, at.CB, at.D, at.diag0, tol, at.zp, at.counts);
    q = q1;
  }
  const zeroPivots = Array.from(new Int32Array(buf, at.zp, counts[0])).sort((a, b) => a - b);
  return residentFactor(k, F, lay, zeroPivots, counts[1], 'WebAssembly');
}

/** The factor whose values are now in the kernel's memory at `lay`. */
export function residentFactor(k: Exports, F: Fronts, lay: Layout, zeroPivots: number[], negativePivots: number, name: string): Factor {
  const { n, nf } = F, { at } = lay, st: State = { F, lay, disposed: false, spilled: null };
  resident = st;
  const solveMany = (bs: Float64Array[]): Float64Array[] => {
    if (st.disposed) throw new Error('This factorization has been released');
    if (st.spilled || resident !== st || !kernel) return bs.map(b => solveFronts(F, st.spilled!.X, st.spilled!.D, b));
    const out: Float64Array[] = [];
    for (let i = 0; i < bs.length; i += RHS_BLOCK) {
      const part = bs.slice(i, i + RHS_BLOCK), xs = new Float64Array(kernel.memory.buffer, at.xs, n * part.length);
      part.forEach((b, j) => xs.set(b, j * n));
      kernel.solve(nf, at.c, at.m, at.col, at.x, at.rel0, at.rows, at.X, at.D, at.xs, n, part.length, at.Y, F.maxRows);
      part.forEach((_, j) => out.push(xs.slice(j * n, (j + 1) * n)));
    }
    return out;
  };
  const D = () => (st.spilled ? st.spilled.D : new Float64Array(k.memory.buffer, at.D, n).slice());
  return {
    n, get D() { return D(); }, zeroPivots, negativePivots, nnzL: F.nnzL, kernel: name, solve: b => solveMany([b])[0], solveMany,
    dispose() { st.disposed = true; st.spilled = null; if (resident === st) resident = null; },
  };
}
