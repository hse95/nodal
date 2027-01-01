/**
 * Iterative solution for large meshes of 10-node tetrahedra: conjugate gradients with a two-level preconditioner.
 *
 * The coarse level holds the corner nodes only, with the linear element on the same mesh: a midside node there moves with
 * the mean of its two corners. Its matrix Kc = Pᵀ K P is factored by the direct solver of Nodal. Between two sweeps of
 * Gauss–Seidel on the fine level (forward before, backward after, so that the whole is symmetric) the remaining error is
 * corrected on the coarse level. This is the p-version of the multigrid idea (E. M. Rønquist and A. T. Patera, "Spectral
 * element multigrid", J. Sci. Comput. 2, 1987); conjugate gradients around it: Y. Saad, Iterative Methods for Sparse
 * Linear Systems, 2nd ed. 2003, ch. 9. A factorization of the full matrix grows with about the 4/3 power of the number of
 * nodes in memory and with its square in time; this method grows in proportion.
 *
 * Every other equation (beams, shells, reference nodes of couplings) belongs to both levels, so it is solved exactly.
 */
import { SymCSC, Factor, buildPattern } from './sparse';
import { factorize } from './factor';

export interface IterativeInfo { iterations: number; residual: number; coarse: number; solves: number }
/** What the preconditioner needs: the two equations of the corners beside every midside equation (−1 = held there); −2 for an equation of the coarse level. */
export interface Levels { a: Int32Array; b: Int32Array; /** Equations of every element, constraints folded in. */ elements: Int32Array[] }

export class NotConvergedError extends Error {}

export class IterativeFactor implements Factor {
  readonly n: number; readonly D = new Float64Array(0); readonly kernel = 'iterative: conjugate gradients, two levels'; zeroPivots: number[] = []; negativePivots = 0; nnzL: number;
  readonly info: IterativeInfo;
  private readonly to: Int32Array; private readonly diag: Float64Array; private readonly Fc: Factor; private readonly nc: number;
  constructor(private readonly K: SymCSC, private readonly L: Levels, private readonly opt: { tol?: number; most?: number; cancelled?: () => boolean; regularize?: boolean } = {}) {
    const n = this.n = K.n, to = this.to = new Int32Array(n).fill(-1); let nc = 0; for (let i = 0; i < n; i++) if (L.a[i] === -2) to[i] = nc++; this.nc = nc;
    // Pattern of the coarse matrix from the elements.
    const mark = new Int32Array(nc).fill(-1), lists = L.elements.map((eqs, e) => { const out: number[] = [], put = (i: number) => { if (i >= 0 && mark[to[i]] !== e) { mark[to[i]] = e; out.push(to[i]); } }; for (const i of eqs) { if (i < 0) continue; if (L.a[i] === -2) put(i); else { put(L.a[i]); put(L.b[i]); } } return Int32Array.from(out); });
    const Kc = buildPattern(nc, lists), { colPtr, rowIdx, val } = K, cp = Kc.colPtr, cr = Kc.rowIdx, cv = Kc.val;
    const add = (i: number, j: number, x: number) => { if (i < 0 || j < 0) return; i = to[i]; j = to[j]; if (i > j) { const t = i; i = j; j = t; } let lo = cp[j], hi = cp[j + 1] - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cr[m] < i) lo = m + 1; else hi = m; } if (cr[lo] !== i) throw new Error('Coarse pattern is not complete'); cv[lo] += x; };
    for (let j = 0; j < n; j++) for (let p = colPtr[j]; p < colPtr[j + 1]; p++) {
      const i = rowIdx[p], x = val[p]; if (x === 0) continue;
      const ia = L.a[i] === -2 ? i : L.a[i], ib = L.a[i] === -2 ? -1 : L.b[i], ja = L.a[j] === -2 ? j : L.a[j], jb = L.a[j] === -2 ? -1 : L.b[j], wi = L.a[i] === -2 ? 1 : 0.5, wj = L.a[j] === -2 ? 1 : 0.5;
      // Entry (i, j) of the upper half stands for (j, i) too: pairs that meet on the coarse diagonal then count twice.
      const pair = (r: number, c: number, w: number) => { if (r >= 0 && c >= 0) add(r, c, i !== j && r === c ? 2 * w * x : w * x); };
      if (i === j) { pair(ia, ja, wi * wj); if (ib >= 0) { pair(ib, jb, wi * wj); pair(ia, jb, wi * wj); } }
      else { pair(ia, ja, wi * wj); if (jb >= 0) pair(ia, jb, wi * wj); if (ib >= 0) { pair(ib, ja, wi * wj); if (jb >= 0) pair(ib, jb, wi * wj); } }
    }
    this.diag = K.diagonal(); for (let i = 0; i < n; i++) if (!(this.diag[i] > 0)) this.zeroPivots.push(i);
    this.Fc = factorize(Kc, { cancelled: opt.cancelled, regularize: opt.regularize });
    if (this.Fc.zeroPivots.length) { const back = new Int32Array(nc); for (let i = 0; i < n; i++) if (to[i] >= 0) back[to[i]] = i; this.zeroPivots.push(...this.Fc.zeroPivots.map(i => back[i])); }
    this.negativePivots = this.Fc.negativePivots; this.nnzL = this.Fc.nnzL; this.info = { iterations: 0, residual: 0, coarse: nc, solves: 0 };
  }
  /** z = preconditioner · r. Work arrays t and c. */
  private apply(r: Float64Array, z: Float64Array, t: Float64Array, c: Float64Array): void {
    const { colPtr, rowIdx, val } = this.K, { diag, to, L, n } = this, { a, b } = L;
    // Forward sweep (D + U^T) z = r; column j of the upper half holds row j of the lower half.
    for (let j = 0; j < n; j++) { let s = r[j]; const e = colPtr[j + 1] - 1; for (let p = colPtr[j]; p < e; p++) s -= val[p] * z[rowIdx[p]]; z[j] = s / diag[j]; }
    // What is left: r − K z = −U z.
    t.fill(0); for (let j = 0; j < n; j++) { const x = z[j], e = colPtr[j + 1] - 1; for (let p = colPtr[j]; p < e; p++) t[rowIdx[p]] -= val[p] * x; }
    c.fill(0); for (let i = 0; i < n; i++) { if (a[i] === -2) c[to[i]] += t[i]; else { const h = 0.5 * t[i]; if (a[i] >= 0) c[to[a[i]]] += h; if (b[i] >= 0) c[to[b[i]]] += h; } }
    const x = this.Fc.solve(c);
    const y = this.w; for (let i = 0; i < n; i++) y[i] = a[i] === -2 ? x[to[i]] : 0.5 * ((a[i] >= 0 ? x[to[a[i]]] : 0) + (b[i] >= 0 ? x[to[b[i]]] : 0));
    // t ← t − K y, z ← z + y, then the backward sweep (D + U) d = t, z ← z + d.
    for (let j = 0; j < n; j++) { const yj = y[j], e = colPtr[j + 1] - 1; let s = val[e] * yj; for (let p = colPtr[j]; p < e; p++) { const i = rowIdx[p], v = val[p]; t[i] -= v * yj; s += v * y[i]; } t[j] -= s; z[j] += yj; }
    for (let j = n - 1; j >= 0; j--) { const d = t[j] / diag[j], e = colPtr[j + 1] - 1; z[j] += d; for (let p = colPtr[j]; p < e; p++) t[rowIdx[p]] -= val[p] * d; }
  }
  private w = new Float64Array(0);
  solve(b: Float64Array): Float64Array {
    const { n, K } = this, x = new Float64Array(n), r = Float64Array.from(b), z = new Float64Array(n), q = new Float64Array(n), t = new Float64Array(n), c = new Float64Array(this.nc); this.w = new Float64Array(n);
    const dot = (u: Float64Array, v: Float64Array) => { let s = 0; for (let i = 0; i < n; i++) s += u[i] * v[i]; return s; }, b0 = Math.sqrt(dot(b, b)), tol = this.opt.tol ?? 1e-10, most = this.opt.most ?? 1500;
    if (!(b0 < Infinity)) throw new NotConvergedError('The loads are not finite numbers.');
    if (b0 === 0) return x;
    this.apply(r, z, t, c); const p = Float64Array.from(z); let rz = dot(r, z), k = 0, res = 1;
    for (k = 1; k <= most; k++) {
      if (k % 8 === 0 && this.opt.cancelled?.()) throw new Error('Analysis cancelled');
      K.mul(p, q); const al = rz / dot(p, q); if (!Number.isFinite(al)) throw new NotConvergedError('The iterative solver stopped: the stiffness matrix is not positive.');
      for (let i = 0; i < n; i++) { x[i] += al * p[i]; r[i] -= al * q[i]; }
      res = Math.sqrt(dot(r, r)) / b0; if (res <= tol) break;
      this.apply(r, z, t, c); const nz = dot(r, z), be = nz / rz; rz = nz; for (let i = 0; i < n; i++) p[i] = z[i] + be * p[i];
    }
    this.info.iterations = Math.max(this.info.iterations, Math.min(k, most)); this.info.solves++;
    // The true residual, not the one carried along.
    K.mul(x, q); let s = 0; for (let i = 0; i < n; i++) s += (b[i] - q[i]) ** 2; res = Math.sqrt(s) / b0; this.info.residual = Math.max(this.info.residual, res);
    if (!(res <= 1e-6)) throw new NotConvergedError(`The iterative solver did not converge: after ${k} iterations the unbalanced force is still ${res.toExponential(1)} of the load. Elements that are much flatter than others, or parts held very weakly, are the usual causes.`);
    return x;
  }
  dispose(): void { this.Fc.dispose?.(); }
  note(): string { const i = this.info; return i.solves ? `Solved by iteration (conjugate gradients with two levels): ${i.iterations} iterations at most for ${i.solves} load vector${i.solves === 1 ? '' : 's'}; largest unbalanced force ${i.residual.toExponential(1)} of the load.` : ''; }
}
