/**
 * The WebAssembly kernel (src/fe/kernel/kernel.c): loading it, laying out its memory, and the factor it makes.
 *
 * One factorization lives in the kernel's memory at a time ("resident"). A new factorization reuses that
 * memory; if the previous factor has not been disposed it is first copied out to ordinary arrays, and its
 * later solves run in TypeScript (same panels, same answers). Single-threaded: no shared memory, so no
 * cross-origin isolation is needed.
 *
 * WebAssembly memory here is 32-bit, so it is limited to 4 GB (less on some browsers and phones). A model
 * whose factor does not fit raises an error that says so; the caller then falls back to TypeScript.
 */
import type { SymCSC, Factor, FactorOptions } from './sparse';
import { symbolic, solveTS, Symbolic } from './supernodal';

interface Exports {
  memory: WebAssembly.Memory; __heap_base: WebAssembly.Global;
  assemble(ns: number, first: number, rowPtr: number, rows: number, valPtr: number, lowPtr: number, lowRow: number, lowSrc: number, Ax: number, X: number, diag0: number, rel: number): void;
  factor_range(s0: number, s1: number, first: number, rowPtr: number, rows: number, valPtr: number, sup: number, X: number, D: number, diag0: number, W: number, WD: number, rel: number, zp: number, counts: number, tol: number): void;
  solve(ns: number, first: number, rowPtr: number, rows: number, valPtr: number, X: number, D: number, x: number, t: number, n: number): void;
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

// ---- memory layout -----------------------------------------------------------------------
interface Layout { bytes: number; i32: Record<string, number>; f64: Record<string, number> }
function layout(sym: Symbolic, nnzA: number, base: number): Layout {
  // Plain arithmetic, not bitwise operators: offsets go past 2 GB, where 32-bit bitwise operations turn negative.
  const align = (x: number) => Math.ceil(x / 16) * 16;
  let off = align(base);
  const i32: Record<string, number> = {}, f64: Record<string, number> = {};
  const take = (bytes: number) => { const at = off; off = align(off + bytes); return at; };
  const { n, ns } = sym, W = Math.max(1, sym.maxBelow * sym.maxCols), WD = Math.max(1, sym.maxCols * sym.maxCols);
  f64.X = take(8 * sym.stored); f64.Ax = take(8 * nnzA); f64.D = take(8 * n); f64.diag0 = take(8 * n); f64.W = take(8 * W); f64.WD = take(8 * WD);
  f64.x = take(8 * n); f64.t = take(8 * Math.max(1, sym.maxCols));
  i32.first = take(4 * (ns + 1)); i32.rowPtr = take(4 * (ns + 1)); i32.rows = take(4 * sym.rows.length); i32.valPtr = take(4 * (ns + 1)); i32.sup = take(4 * n);
  i32.lowPtr = take(4 * (n + 1)); i32.lowRow = take(4 * nnzA); i32.lowSrc = take(4 * nnzA); i32.rel = take(4 * Math.max(n, sym.maxBelow, 1)); i32.zp = take(4 * Math.max(n, 1)); i32.counts = take(8);
  return { bytes: off, i32, f64 };
}
function ensureMemory(k: Exports, bytes: number): void {
  const have = k.memory.buffer.byteLength;
  if (bytes <= have) return;
  const pages = Math.ceil((bytes - have) / 65536);
  try { k.memory.grow(pages); }
  catch { throw new WasmMemoryError(`The factor needs ${(bytes / 2 ** 30).toFixed(2)} GB of WebAssembly memory, more than this browser allows (at most 4 GB).`); }
}
export class WasmMemoryError extends Error {}

interface State { sym: Symbolic; lay: Layout; disposed: boolean; spilled: { X: Float64Array; D: Float64Array } | null }
let resident: State | null = null;
/** Move the resident factor out of the kernel's memory (if it is still in use) so the memory can be reused. */
function evict(): void {
  const r = resident;
  if (!r || !kernel) return;
  if (!r.disposed && !r.spilled) {
    const buf = kernel.memory.buffer;
    r.spilled = { X: new Float64Array(buf, r.lay.f64.X, r.sym.stored).slice(), D: new Float64Array(buf, r.lay.f64.D, r.sym.n).slice() };
  }
  resident = null;
}

/** Supernodal LDLᵀ with the WebAssembly kernel. Throws if the kernel is not loaded or the factor does not fit. */
export function factorWasm(A: SymCSC, opt: FactorOptions = {}): Factor {
  const k = kernel;
  if (!k) throw new Error('The WebAssembly kernel is not loaded');
  const sym = symbolic(A), n = A.n, nnzA = A.rowIdx.length, tol = opt.tol ?? 1e-12;
  evict();
  const lay = layout(sym, nnzA, (k.__heap_base.value as number) || 65536);
  ensureMemory(k, lay.bytes);
  const buf = k.memory.buffer;
  const F = (name: string, len: number) => new Float64Array(buf, lay.f64[name], len), I = (name: string, len: number) => new Int32Array(buf, lay.i32[name], len);
  F('X', sym.stored).fill(0); F('Ax', nnzA).set(A.val); F('diag0', n).fill(0);
  I('first', sym.ns + 1).set(sym.first); I('rowPtr', sym.ns + 1).set(sym.rowPtr); I('rows', sym.rows.length).set(sym.rows);
  I('valPtr', sym.ns + 1).set(sym.valPtr); I('sup', n).set(sym.sup);
  I('lowPtr', n + 1).set(sym.lowPtr); I('lowRow', nnzA).set(sym.lowRow); I('lowSrc', nnzA).set(sym.lowSrc);
  const counts = I('counts', 2); counts[0] = 0; counts[1] = 0;
  const { i32: a, f64: d } = lay;
  k.assemble(sym.ns, a.first, a.rowPtr, a.rows, a.valPtr, a.lowPtr, a.lowRow, a.lowSrc, d.Ax, d.X, d.diag0, a.rel);
  // In slices, so that a cancelled analysis stops within a fraction of a second.
  const step = 64;
  for (let s0 = 0; s0 < sym.ns; s0 += step) {
    if (opt.cancelled?.()) throw new Error('Analysis cancelled');
    k.factor_range(s0, Math.min(sym.ns, s0 + step), a.first, a.rowPtr, a.rows, a.valPtr, a.sup, d.X, d.D, d.diag0, d.W, d.WD, a.rel, a.zp, a.counts, tol);
  }
  const nz = counts[0], zeroPivots = Array.from(I('zp', Math.max(nz, 0)).subarray(0, nz)), negativePivots = counts[1];
  const st: State = { sym, lay, disposed: false, spilled: null };
  resident = st;
  const solve = (b: Float64Array): Float64Array => {
    if (st.disposed) throw new Error('This factorization has been released');
    if (st.spilled || resident !== st || !kernel) return solveTS(sym, st.spilled!.X, st.spilled!.D, b);
    const kb = kernel.memory.buffer, x = new Float64Array(kb, lay.f64.x, n);
    x.set(b);
    kernel.solve(sym.ns, a.first, a.rowPtr, a.rows, a.valPtr, d.X, d.D, d.x, d.t, n);
    return x.slice();
  };
  const D = () => (st.spilled ? st.spilled.D : new Float64Array(k.memory.buffer, lay.f64.D, n).slice());
  return {
    n, get D() { return D(); }, zeroPivots, negativePivots, nnzL: sym.nnzL, kernel: 'WebAssembly', solve,
    dispose() { st.disposed = true; st.spilled = null; if (resident === st) resident = null; },
  };
}
