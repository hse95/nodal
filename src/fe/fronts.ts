/**
 * The fronts of the multifrontal LDLᵀ factorization: the symbolic part, shared by the WebAssembly kernel
 * (wasm.ts), the parallel factorization (parallel-factor.ts) and the solution in TypeScript.
 *
 * The multifrontal method (I. S. Duff and J. K. Reid, "The multifrontal solution of indefinite sparse symmetric
 * linear equations", ACM Trans. Math. Softw. 9(3), 1983; J. W. H. Liu, "The multifrontal method for sparse matrix
 * solution: theory and practice", SIAM Review 34(1), 1992) works on one dense lower-triangular matrix, the front,
 * per supernode. The front collects the matrix entries of its columns and the update matrices of its children,
 * eliminates its own columns, and leaves an update matrix for its parent. Compared with sending each update
 * straight to the columns it belongs to, nearly all the work is products of dense blocks, and a subtree of the
 * elimination tree touches nothing outside itself, which is what allows several processors.
 *
 * Supernodes that follow each other in the elimination order are merged when that adds few zeros (relaxed
 * supernodes: C. Ashcraft and R. Grimes, "The influence of relaxed supernode partitions on the multifrontal method",
 * ACM Trans. Math. Softw. 15(4), 1989). The storage inside a front is described in kernel/kernel.c.
 */
import type { SymCSC } from './sparse';
import { symbolic } from './supernodal';

/** Width of a block column (NB in kernel.c). */
export const NB = 48;
/** Most block columns subtracted in one call (GROUP in kernel.c). */
export const GROUP = 4;

export interface Fronts {
  n: number;
  /** Number of fronts. Front s eliminates equations col[s] .. col[s]+c[s]-1 and has m[s] more rows below. */
  nf: number; c: Int32Array; m: Int32Array; col: Int32Array;
  /** Parent front (−1 for a root), children, and the order of work (children before parents). */
  parent: Int32Array; kid0: Int32Array; kids: Int32Array; seq: Int32Array;
  /** Equations of the rows below, and their places in the parent's front: rows[rel0[s] .. rel0[s+1]). */
  rel0: Int32Array; rows: Int32Array; rel: Int32Array;
  /** Start of each pivot part in the factor (doubles), and the length of the whole factor. */
  x: Float64Array; stored: number;
  /** Start of each update part in the work array when the fronts are done in the order `seq`, and its length. */
  cb: Float64Array; work: number;
  /** Matrix entries of each front: place in the pivot part, and index in the values of the matrix. */
  a0: Int32Array; apos: Int32Array; asrc: Int32Array;
  /** Index in the matrix values of each diagonal entry (−1 if the matrix has none). */
  dsrc: Int32Array;
  /** Floating-point operations (one multiplication and one addition count as two) of each front, and in total. */
  flops: Float64Array; totalFlops: number;
  /** Entries of L below the diagonal without the zeros added by merging (what the reference factorization counts). */
  nnzL: number;
  maxRows: number;
}

/** Values in the block columns of a lower trapezoid with `cols` columns and `rows` rows. */
export function trapezoid(cols: number, rows: number): number { let s = 0; for (let k = 0; k < cols; k += NB) s += (rows - k) * Math.min(NB, cols - k); return s; }
/** Start of block b in such a trapezoid. */
export const blockStart = (b: number, rows: number): number => b * NB * rows - NB * NB * b * (b - 1) / 2;
/** Operations of a front with c pivot columns and m rows below. */
export const frontFlops = (c: number, m: number): number => c * c * c / 3 + m * c * c + m * m * c;

const cache = new WeakMap<Int32Array, Fronts>();
/** The fronts of a matrix, cached per sparsity pattern (matrices made with SymCSC.like share it). */
export function fronts(A: SymCSC): Fronts {
  const hit = cache.get(A.rowIdx);
  if (hit && hit.n === A.n) return hit;
  const f = analyze(A);
  cache.set(A.rowIdx, f);
  return f;
}

/** Whether a merged front of c columns may hold this share of zeros. */
const mayMerge = (c: number, zeros: number): boolean => zeros === 0 || (c <= 12 ? zeros < 0.5 : c <= 24 ? zeros < 0.2 : c <= 48 ? zeros < 0.1 : zeros < 0.05);
const size = (c: number, m: number): number => c * (c + 1) / 2 + c * m;

function analyze(A: SymCSC): Fronts {
  const sy = symbolic(A), n = A.n, { ns } = sy;
  // Merge a supernode into the one that follows it when that is its parent and few zeros are added.
  const below = (s: number) => sy.rowPtr[s + 1] - sy.rowPtr[s] - (sy.first[s + 1] - sy.first[s]);
  const start: number[] = [], last: number[] = [], zeros: number[] = [];          // per front: first and last supernode
  for (let s = 0; s < ns; s++) {
    let from = s, z = 0;
    const cs = sy.first[s + 1] - sy.first[s], ms = below(s);
    while (start.length) {
      const g = start.length - 1, l = last[g], ml = below(l);
      if (ml === 0 || sy.sup[sy.rows[sy.rowPtr[l + 1] - ml]] !== s) break;
      const cg = sy.first[l + 1] - sy.first[start[g]], ch = sy.first[s + 1] - sy.first[from], c = cg + ch, total = size(c, ms);
      const zn = z + zeros[g] + total - size(cg, ml) - size(ch, ms);
      if (!mayMerge(c, zn / total)) break;
      from = start[g]; z = zn;
      start.pop(); last.pop(); zeros.pop();
    }
    void cs;
    start.push(from); last.push(s); zeros.push(z);
  }
  const nf = start.length, c = new Int32Array(nf), m = new Int32Array(nf), col = new Int32Array(nf), parent = new Int32Array(nf).fill(-1), rel0 = new Int32Array(nf + 1), frontOf = new Int32Array(ns);
  for (let s = 0; s < nf; s++) {
    for (let k = start[s]; k <= last[s]; k++) frontOf[k] = s;
    col[s] = sy.first[start[s]]; c[s] = sy.first[last[s] + 1] - col[s]; m[s] = below(last[s]); rel0[s + 1] = rel0[s] + m[s];
  }
  const rows = new Int32Array(rel0[nf]), rel = new Int32Array(rel0[nf]);
  for (let s = 0; s < nf; s++) { const e = sy.rowPtr[last[s] + 1]; rows.set(sy.rows.subarray(e - m[s], e), rel0[s]); if (m[s]) parent[s] = frontOf[sy.sup[rows[rel0[s]]]]; }
  // Places in the parent's front (both lists are ascending).
  for (let s = 0; s < nf; s++) {
    const p = parent[s]; if (p < 0) continue;
    const cp = c[p], f = col[p], l = f + cp;
    let q = rel0[p];
    for (let i = rel0[s]; i < rel0[s + 1]; i++) { const g = rows[i]; if (g < l) rel[i] = g - f; else { while (rows[q] !== g) q++; rel[i] = cp + q - rel0[p]; } }
  }
  // Order of work: depth first, among the children the one that needs the most memory beyond what it leaves first (Liu 1986).
  const cbSize = new Float64Array(nf), peak = new Float64Array(nf), lists: number[][] = Array.from({ length: nf }, () => []), roots: number[] = [];
  for (let s = 0; s < nf; s++) {
    cbSize[s] = trapezoid(m[s], m[s]);
    const k = lists[s]; k.sort((a, b) => (peak[b] - cbSize[b]) - (peak[a] - cbSize[a]) || a - b);
    let held = 0, pk = 0;
    for (const h of k) { pk = Math.max(pk, held + peak[h]); held += cbSize[h]; }
    peak[s] = Math.max(pk, held + cbSize[s]);
    if (parent[s] >= 0) lists[parent[s]].push(s); else roots.push(s);
  }
  const kid0 = new Int32Array(nf + 1), kids = new Int32Array(Math.max(0, nf - roots.length));
  for (let s = 0; s < nf; s++) { kid0[s + 1] = kid0[s] + lists[s].length; kids.set(lists[s], kid0[s]); }
  const seq = new Int32Array(nf);
  { let q = nf; const stack = [...roots]; while (stack.length) { const s = stack.pop()!; seq[--q] = s; for (const h of lists[s]) stack.push(h); } }
  // Sizes, matrix entries and operation counts.
  const x = new Float64Array(nf), a0 = new Int32Array(nf + 1), nnz = sy.lowRow.length, apos = new Int32Array(nnz), asrc = new Int32Array(nnz), dsrc = new Int32Array(n).fill(-1), flops = new Float64Array(nf), place = new Int32Array(n);
  let stored = 0, totalFlops = 0, maxRows = 1, e = 0;
  for (let s = 0; s < nf; s++) {
    const cs = c[s], nr = cs + m[s], f = col[s];
    x[s] = stored; stored += trapezoid(cs, nr); if (stored & 1) stored++;
    flops[s] = frontFlops(cs, m[s]); totalFlops += flops[s]; if (nr > maxRows) maxRows = nr;
    for (let i = rel0[s]; i < rel0[s + 1]; i++) place[rows[i]] = cs + i - rel0[s];
    for (let k0 = 0; k0 < cs; k0 += NB) {
      const w = Math.min(NB, cs - k0), base = blockStart(k0 / NB, nr);
      for (let j = f + k0; j < f + k0 + w; j++) for (let p = sy.lowPtr[j]; p < sy.lowPtr[j + 1]; p++) {
        const i = sy.lowRow[p], r = i < f + cs ? i - f : place[i];
        apos[e] = base + (r - k0) * w + (j - f - k0); asrc[e++] = sy.lowSrc[p];
        if (i === j) dsrc[j] = sy.lowSrc[p];
      }
    }
    a0[s + 1] = e;
  }
  const plan = planWork({ m, kid0, kids }, seq);
  return { n, nf, c, m, col, parent, kid0, kids, seq, rel0, rows, rel, x, stored, cb: plan.cb, work: plan.work, a0, apos, asrc, dsrc, flops, totalFlops, nnzL: sy.nnzL, maxRows };
}

/**
 * Places in one work array for the update parts of the fronts `seq` (a set of whole subtrees, children before
 * parents): each is given room while its children are still there, and the children's room is then free.
 */
export function planWork(F: Pick<Fronts, 'm' | 'kid0' | 'kids'>, seq: ArrayLike<number>): { cb: Float64Array; work: number } {
  const cb = new Float64Array(F.m.length), pool = new FreeList();
  for (let q = 0; q < seq.length; q++) {
    const s = seq[q], len = evenSize(F.m[s]);
    cb[s] = pool.take(len);
    for (let k = F.kid0[s]; k < F.kid0[s + 1]; k++) pool.give(cb[F.kids[k]], evenSize(F.m[F.kids[k]]));
  }
  return { cb, work: pool.top };
}
/** Values an update part takes (an even number, so that every block starts on 16 bytes). */
export const evenSize = (m: number): number => { const t = trapezoid(m, m); return t + (t & 1); };

/** First-fit allocation of ranges in one growing array. */
export class FreeList {
  /** Free ranges [start, end), ascending, never touching each other. */
  private free: [number, number][] = [];
  /** Largest length needed so far. */
  top = 0;
  private end = 0;
  take(len: number): number {
    if (len === 0) return 0;
    for (let i = 0; i < this.free.length; i++) {
      const r = this.free[i];
      if (r[1] - r[0] >= len) { const at = r[0]; r[0] += len; if (r[0] === r[1]) this.free.splice(i, 1); return at; }
    }
    const l = this.free[this.free.length - 1];
    let at = this.end;
    if (l && l[1] === this.end) { at = l[0]; this.free.pop(); }           // grow the last range
    this.end = at + len; if (this.end > this.top) this.top = this.end;
    return at;
  }
  give(at: number, len: number): void {
    if (len === 0) return;
    let lo = 0, hi = this.free.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.free[mid][0] < at) lo = mid + 1; else hi = mid; }
    const a = this.free[lo - 1], b = this.free[lo], to = at + len;
    if (a && a[1] === at) { a[1] = to; if (b && b[0] === to) { a[1] = b[1]; this.free.splice(lo, 1); } }
    else if (b && b[0] === to) b[0] = at;
    else this.free.splice(lo, 0, [at, to]);
  }
}

/** Forward and back substitution in TypeScript, for a factor that has been moved out of the kernel's memory. */
export function solveFronts(F: Fronts, X: Float64Array, D: Float64Array, b: Float64Array): Float64Array {
  const x = Float64Array.from(b), y = new Float64Array(F.maxRows), t = new Float64Array(NB);
  for (let s = 0; s < F.nf; s++) {
    const c = F.c[s], m = F.m[s], nr = c + m, f = F.col[s], r0 = F.rel0[s];
    for (let i = 0; i < c; i++) y[i] = x[f + i];
    for (let i = 0; i < m; i++) y[c + i] = x[F.rows[r0 + i]];
    let P = F.x[s];
    for (let k0 = 0; k0 < c; k0 += NB) {
      const w = Math.min(NB, c - k0);
      for (let i = 1; i < nr - k0; i++) { let v = 0; const ri = P + i * w, u1 = i < w ? i : w; for (let u = 0; u < u1; u++) v += X[ri + u] * y[k0 + u]; y[k0 + i] -= v; }
      P += (nr - k0) * w;
    }
    for (let i = 0; i < c; i++) x[f + i] = y[i];
    for (let i = 0; i < m; i++) x[F.rows[r0 + i]] = y[c + i];
  }
  for (let j = 0; j < F.n; j++) x[j] /= D[j];
  for (let s = F.nf - 1; s >= 0; s--) {
    const c = F.c[s], m = F.m[s], nr = c + m, f = F.col[s], r0 = F.rel0[s];
    for (let i = 0; i < c; i++) y[i] = x[f + i];
    for (let i = 0; i < m; i++) y[c + i] = x[F.rows[r0 + i]];
    for (let k0 = Math.floor((c - 1) / NB) * NB; k0 >= 0; k0 -= NB) {
      const w = Math.min(NB, c - k0), P = F.x[s] + blockStart(k0 / NB, nr);
      t.fill(0);
      for (let i = w; i < nr - k0; i++) { const v = y[k0 + i], ri = P + i * w; if (v !== 0) for (let u = 0; u < w; u++) t[u] += X[ri + u] * v; }
      for (let j = w - 1; j >= 0; j--) { const v = y[k0 + j] - t[j], ri = P + j * w; y[k0 + j] = v; for (let u = 0; u < j; u++) t[u] += X[ri + u] * v; }
    }
    for (let i = 0; i < c; i++) x[f + i] = y[i];
  }
  return x;
}
