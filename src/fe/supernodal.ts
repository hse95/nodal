/**
 * Supernodal LDLᵀ factorization of a sparse symmetric matrix (upper triangle in SymCSC form).
 *
 * The elimination order is the matrix's own (the fill-reducing node ordering made in system.ts), so pivots,
 * zero-pivot detection and inertia are those of the reference up-looking factorization in sparse.ts; only the
 * arithmetic is grouped differently. Consecutive columns with the same pattern below the diagonal (a
 * "supernode": at least the free DOFs of one node, and whole chains of nodes higher up in the elimination
 * tree) are stored together as one dense panel, so the work becomes dense block operations:
 *
 *   panel of supernode J = rows (J's own columns, then the rows below), row-major, ncols(J) values per row
 *   1. factor the diagonal block (dense LDLᵀ, no pivoting, same pivot test as the reference);
 *   2. solve the rows below against it;
 *   3. send the update L_b D L_bᵀ to the later supernodes that own those rows (right-looking, "fan-out").
 *
 * The numeric part exists twice with the same layout: here in TypeScript, and in C compiled to WebAssembly
 * (src/fe/kernel/kernel.c, loaded by wasm.ts). This file also does the symbolic analysis for both.
 * References: J. W. H. Liu, E. G. Ng and B. W. Peyton, "On finding supernodes for sparse matrix
 * computations", SIAM J. Matrix Anal. Appl. 14(1), 1993; E. Ng and B. W. Peyton, "Block sparse Cholesky
 * algorithms on advanced uniprocessor computers", SIAM J. Sci. Comput. 14(5), 1993.
 */
import type { SymCSC, Factor, FactorOptions } from './sparse';

export interface Symbolic {
  n: number;
  /** Number of supernodes; supernode s holds columns first[s] .. first[s+1]-1. */
  ns: number;
  first: Int32Array;
  /** Supernode owning each column. */
  sup: Int32Array;
  /** Rows of each supernode (its own columns first, then the rows below, ascending): rows[rowPtr[s] .. rowPtr[s+1]). */
  rowPtr: Int32Array; rows: Int32Array;
  /** Start of each supernode's panel in the value array (row-major, ncols values per row). */
  valPtr: Float64Array;
  /** Lower-triangle copy of A by columns, with the index of each entry in A.val (for assembly). */
  lowPtr: Int32Array; lowRow: Int32Array; lowSrc: Int32Array;
  /** Entries of L below the diagonal (the same count as the reference factorization reports). */
  nnzL: number;
  /** Values stored in the panels (includes the unused upper half of the diagonal blocks). */
  stored: number;
  /** Floating-point operations of the numeric factorization (multiply-adds counted as 2). */
  flops: number;
  /** Largest number of rows below a supernode, and the widest supernode (for scratch space). */
  maxBelow: number; maxCols: number;
}

const cache = new WeakMap<Int32Array, Symbolic>();
/** Symbolic analysis, cached per sparsity pattern (matrices made with SymCSC.like share it). */
export function symbolic(A: SymCSC): Symbolic {
  const hit = cache.get(A.rowIdx);
  if (hit && hit.n === A.n) return hit;
  const s = analyze(A);
  cache.set(A.rowIdx, s);
  return s;
}

function analyze(A: SymCSC): Symbolic {
  const n = A.n, Ap = A.colPtr, Ai = A.rowIdx;
  // Elimination tree and column counts (row-subtree traversal, as in the reference).
  const parent = new Int32Array(n).fill(-1), flag = new Int32Array(n), cnt = new Int32Array(n);
  for (let k = 0; k < n; k++) {
    flag[k] = k;
    for (let p = Ap[k]; p < Ap[k + 1]; p++) {
      let i = Ai[p];
      if (i < k) for (; flag[i] !== k; i = parent[i]) { if (parent[i] === -1) parent[i] = k; cnt[i]++; flag[i] = k; }
    }
  }
  let nnzL = 0; for (let k = 0; k < n; k++) nnzL += cnt[k];
  // Fundamental supernodes: j+1 joins j's supernode when it is j's parent and its column is j's minus one row.
  const firstList: number[] = [0];
  for (let j = 0; j + 1 < n; j++) if (!(parent[j] === j + 1 && cnt[j] === cnt[j + 1] + 1)) firstList.push(j + 1);
  if (n > 0) firstList.push(n);
  const ns = firstList.length - 1, first = Int32Array.from(firstList);
  const sup = new Int32Array(n);
  for (let s = 0; s < ns; s++) for (let j = first[s]; j < first[s + 1]; j++) sup[j] = s;
  // Lower triangle by columns (the transpose of the stored upper triangle), remembering where each value came from.
  const lowPtr = new Int32Array(n + 1);
  for (let j = 0; j < n; j++) for (let p = Ap[j]; p < Ap[j + 1]; p++) lowPtr[Ai[p] + 1]++;
  for (let j = 0; j < n; j++) lowPtr[j + 1] += lowPtr[j];
  const next = lowPtr.slice(0, n), lowRow = new Int32Array(Ap[n]), lowSrc = new Int32Array(Ap[n]);
  for (let j = 0; j < n; j++) for (let p = Ap[j]; p < Ap[j + 1]; p++) { const i = Ai[p], q = next[i]++; lowRow[q] = j; lowSrc[q] = p; }
  // Rows of each supernode: its columns, then the rows of A below them and the rows its children pass up.
  const rowPtr = new Int32Array(ns + 1), counts = new Int32Array(ns);
  for (let s = 0; s < ns; s++) counts[s] = 1 + cnt[first[s]];        // the first column's pattern covers the whole supernode
  for (let s = 0; s < ns; s++) rowPtr[s + 1] = rowPtr[s] + counts[s];
  const rows = new Int32Array(rowPtr[ns]), mark = new Int32Array(n).fill(-1);
  const children: number[][] = Array.from({ length: ns }, () => []);
  for (let s = 0; s < ns; s++) { const pl = parent[first[s + 1] - 1]; if (pl >= 0) children[sup[pl]].push(s); }
  const valPtr = new Float64Array(ns + 1);
  let maxBelow = 0, maxCols = 0, flops = 0;
  const tmp: number[] = [];
  for (let s = 0; s < ns; s++) {
    const f = first[s], l = first[s + 1] - 1, c = l - f + 1;
    tmp.length = 0;
    for (let j = f; j <= l; j++) for (let p = lowPtr[j]; p < lowPtr[j + 1]; p++) { const i = lowRow[p]; if (i > l && mark[i] !== s) { mark[i] = s; tmp.push(i); } }
    for (const ch of children[s]) for (let p = rowPtr[ch]; p < rowPtr[ch + 1]; p++) { const i = rows[p]; if (i > l && mark[i] !== s) { mark[i] = s; tmp.push(i); } }
    tmp.sort((a, b) => a - b);
    const m = tmp.length;
    if (c + m !== counts[s]) throw new Error(`Supernodal analysis: row count mismatch in supernode ${s} (${c + m} vs ${counts[s]})`);
    let p = rowPtr[s];
    for (let j = f; j <= l; j++) rows[p++] = j;
    for (const i of tmp) rows[p++] = i;
    valPtr[s + 1] = valPtr[s] + (c + m) * c;
    if (m > maxBelow) maxBelow = m; if (c > maxCols) maxCols = c;
    // Diagonal block c³/3, rows below m c², update m² c (all as multiply-adds, counted twice).
    flops += 2 * (c * c * c / 3 + m * c * c + m * m * c / 2);
  }
  return { n, ns, first, sup, rowPtr, rows, valPtr, lowPtr, lowRow, lowSrc, nnzL, stored: valPtr[ns], flops, maxBelow, maxCols };
}

export interface NumericResult { X: Float64Array; D: Float64Array; zeroPivots: number[]; negativePivots: number }

/** The numeric factorization in TypeScript (the same steps as kernel.c). */
export function numericTS(sym: Symbolic, A: SymCSC, opt: FactorOptions = {}): NumericResult {
  const { n, ns, first, rowPtr, rows, valPtr, lowPtr, lowRow, lowSrc } = sym, Ax = A.val, tol = opt.tol ?? 1e-12;
  const X = new Float64Array(sym.stored), D = new Float64Array(n), diag0 = new Float64Array(n);
  const rel = new Int32Array(n), W = new Float64Array(Math.max(1, sym.maxBelow * sym.maxCols)), wd = new Float64Array(Math.max(1, sym.maxCols * sym.maxCols));
  const zeroPivots: number[] = [];
  let negativePivots = 0;
  // Assembly of A into the panels.
  for (let s = 0; s < ns; s++) {
    const f = first[s], c = first[s + 1] - f, base = valPtr[s];
    for (let p = rowPtr[s]; p < rowPtr[s + 1]; p++) rel[rows[p]] = p - rowPtr[s];
    for (let j = f; j < f + c; j++) for (let p = lowPtr[j]; p < lowPtr[j + 1]; p++) {
      const i = lowRow[p], v = Ax[lowSrc[p]];
      X[base + rel[i] * c + (j - f)] += v;
      if (i === j) diag0[j] = v;
    }
  }
  for (let s = 0; s < ns; s++) {
    if ((s & 255) === 0 && opt.cancelled?.()) throw new Error('Analysis cancelled');
    const f = first[s], c = first[s + 1] - f, base = valPtr[s], r0 = rowPtr[s], nr = rowPtr[s + 1] - r0, m = nr - c;
    // 1. Diagonal block: row by row, L[k][t] for t < k, then the pivot d_k. wd holds D[t] * L[k][t].
    for (let k = 0; k < c; k++) {
      const rk = base + k * c, wk = k * c;
      for (let t = 0; t < k; t++) {
        let x = X[rk + t];
        const wt = t * c;
        for (let u = 0; u < t; u++) x -= X[rk + u] * wd[wt + u];
        X[rk + t] = x / D[f + t];
      }
      let dk = X[rk + k];
      for (let t = 0; t < k; t++) { const l = X[rk + t]; wd[wk + t] = l * D[f + t]; dk -= l * wd[wk + t]; }
      const j = f + k, scale = Math.abs(diag0[j]);
      if (Math.abs(dk) <= tol * scale || scale === 0 || !Number.isFinite(dk)) { zeroPivots.push(j); dk = scale > 0 ? scale : 1; }
      else if (dk < 0) negativePivots++;
      D[j] = dk; X[rk + k] = 1;
    }
    if (m === 0) continue;
    // 2. Rows below: L_b = A_b L_d⁻ᵀ D⁻¹, row by row; W = L_b D for the update.
    for (let i = 0; i < m; i++) {
      const ri = base + (c + i) * c, wi = i * c;
      for (let k = 0; k < c; k++) {
        let x = X[ri + k];
        const wk = k * c;
        for (let t = 0; t < k; t++) x -= X[ri + t] * wd[wk + t];
        const l = x / D[f + k];
        X[ri + k] = l; W[wi + k] = l * D[f + k];
      }
    }
    // 3. Update: for each later supernode T that owns some of the rows below, subtract L_b D L_bᵀ from its panel.
    let i0 = 0;
    while (i0 < m) {
      const g0 = rows[r0 + c + i0], T = supOf(first, g0), fT = first[T], lT = first[T + 1] - 1, cT = lT - fT + 1, baseT = valPtr[T];
      let i1 = i0; while (i1 < m && rows[r0 + c + i1] <= lT) i1++;
      // Positions of rows i0..m-1 of J inside T's row list (both lists ascending).
      let q = rowPtr[T];
      for (let i = i0; i < m; i++) { const g = rows[r0 + c + i]; while (rows[q] !== g) q++; rel[i] = q - rowPtr[T]; }
      for (let jj = i0; jj < i1; jj++) {
        const col = rows[r0 + c + jj] - fT, wj = jj * c;
        for (let i = jj; i < m; i++) {
          const ri = base + (c + i) * c;
          let x = 0;
          for (let t = 0; t < c; t++) x += X[ri + t] * W[wj + t];
          X[baseT + rel[i] * cT + col] -= x;
        }
      }
      i0 = i1;
    }
  }
  return { X, D, zeroPivots, negativePivots };
}
/** Supernode owning column j (binary search on the first columns). */
export function supOf(first: Int32Array, j: number): number {
  let lo = 0, hi = first.length - 2;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (first[mid] <= j) lo = mid; else hi = mid - 1; }
  return lo;
}

/** Forward and back substitution with the panels (TypeScript). */
export function solveTS(sym: Symbolic, X: Float64Array, D: Float64Array, b: Float64Array): Float64Array {
  const { ns, first, rowPtr, rows, valPtr } = sym, x = Float64Array.from(b), t = new Float64Array(Math.max(1, sym.maxCols));
  for (let s = 0; s < ns; s++) {
    const f = first[s], c = first[s + 1] - f, base = valPtr[s], r0 = rowPtr[s], m = rowPtr[s + 1] - r0 - c;
    for (let k = 1; k < c; k++) { let v = x[f + k]; const rk = base + k * c; for (let u = 0; u < k; u++) v -= X[rk + u] * x[f + u]; x[f + k] = v; }
    for (let i = 0; i < m; i++) { const ri = base + (c + i) * c; let v = 0; for (let u = 0; u < c; u++) v += X[ri + u] * x[f + u]; x[rows[r0 + c + i]] -= v; }
  }
  for (let j = 0; j < x.length; j++) x[j] /= D[j];
  for (let s = ns - 1; s >= 0; s--) {
    const f = first[s], c = first[s + 1] - f, base = valPtr[s], r0 = rowPtr[s], m = rowPtr[s + 1] - r0 - c;
    t.fill(0, 0, c);
    for (let i = 0; i < m; i++) { const ri = base + (c + i) * c, xi = x[rows[r0 + c + i]]; if (xi !== 0) for (let u = 0; u < c; u++) t[u] += X[ri + u] * xi; }
    for (let k = c - 1; k >= 0; k--) {
      const v = x[f + k] - t[k]; x[f + k] = v;
      const rk = base + k * c;
      if (v !== 0) for (let u = 0; u < k; u++) t[u] += X[rk + u] * v;
    }
  }
  return x;
}

/** Supernodal LDLᵀ with the TypeScript numeric kernel. */
export function factorSupernodalTS(A: SymCSC, opt: FactorOptions = {}): Factor {
  const sym = symbolic(A), r = numericTS(sym, A, opt);
  return { n: A.n, D: r.D, zeroPivots: r.zeroPivots, negativePivots: r.negativePivots, nnzL: sym.nnzL, kernel: 'TypeScript (supernodal)', solve: b => solveTS(sym, r.X, r.D, b) };
}
