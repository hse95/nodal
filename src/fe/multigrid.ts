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
import { SymCSC, Factor, buildPattern, jacobiEigen } from './sparse';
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
    const dot = (u: Float64Array, v: Float64Array) => { let s = 0; for (let i = 0; i < n; i++) s += u[i] * v[i]; return s; }, b0 = Math.sqrt(dot(b, b)), tol = this.opt.tol ?? 1e-10, most = this.opt.most ?? 800;
    if (!(b0 < Infinity)) throw new NotConvergedError('The loads are not finite numbers.');
    if (b0 === 0) return x;
    this.apply(r, z, t, c); const p = Float64Array.from(z); let rz = dot(r, z), k = 0, res = 1;
    for (k = 1; k <= most; k++) {
      if (k % 8 === 0 && this.opt.cancelled?.()) throw new Error('Analysis cancelled');
      K.mul(p, q); const al = rz / dot(p, q); if (!Number.isFinite(al)) throw new NotConvergedError('The iterative solver stopped: the stiffness matrix is not positive.');
      for (let i = 0; i < n; i++) { x[i] += al * p[i]; r[i] -= al * q[i]; }
      res = Math.sqrt(dot(r, r)) / b0; if (res <= tol || (k > 200 && res > 0.1)) break;
      this.apply(r, z, t, c); const nz = dot(r, z), be = nz / rz; rz = nz; for (let i = 0; i < n; i++) p[i] = z[i] + be * p[i];
    }
    this.info.iterations = Math.max(this.info.iterations, Math.min(k, most)); this.info.solves++;
    // The true residual, not the one carried along.
    K.mul(x, q); let s = 0; for (let i = 0; i < n; i++) s += (b[i] - q[i]) ** 2; res = Math.sqrt(s) / b0; this.info.residual = Math.max(this.info.residual, res);
    if (!(res <= 1e-6)) throw new NotConvergedError(`The iterative solver did not converge: after ${k} iterations the unbalanced force is still ${res.toExponential(1)} of the load. Elements that are much flatter than others, or parts held very weakly, are the usual causes.`);
    return x;
  }
  /**
   * Largest μ of B x = μ K x (frequencies: B = mass, μ = 1/ω²; buckling: B = −Kg, μ = 1/λ) by the locally optimal block
   * preconditioned conjugate gradient method (A. V. Knyazev, SIAM J. Sci. Comput. 23(2), 2001). Each step asks the
   * preconditioner once for every vector, where inverse iteration would need a whole solution.
   */
  eigen(B: SymCSC, p: number, cancelled?: () => boolean): { values: number[]; vectors: Float64Array[]; iterations: number; converged: boolean } {
    const { n, K } = this, q = Math.min(n, p + Math.max(4, Math.ceil(p / 2))), t = new Float64Array(n), c = new Float64Array(this.nc); this.w = new Float64Array(n);
    let seed = 12345; const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; }, dot = (u: Float64Array, v: Float64Array) => { let s = 0; for (let i = 0; i < n; i++) s += u[i] * v[i]; return s; };
    const pre = (r: Float64Array) => { const z = new Float64Array(n); this.apply(r, z, t, c); return z; };
    interface V { x: Float64Array; k: Float64Array }
    /** Made orthogonal to `to` and to each other in the product of K, and scaled to one; what depends on the others is left out. */
    const orthonormal = (list: Float64Array[], to: V[]): V[] => { const out: V[] = []; for (const x of list) { const k = K.mul(x), n0 = Math.sqrt(Math.max(0, dot(x, k))); if (!(n0 > 0)) continue; let len = n0; for (let pass = 0; pass < 2; pass++) { for (const o of [...to, ...out]) { const a = dot(o.k, x), ox = o.x, ok = o.k; if (a !== 0) for (let i = 0; i < n; i++) { x[i] -= a * ox[i]; k[i] -= a * ok[i]; } } len = Math.sqrt(Math.max(0, dot(x, k))); if (!(len > 1e-9 * n0)) break; } if (!(len > 1e-9 * n0)) continue; for (let i = 0; i < n; i++) { x[i] /= len; k[i] /= len; } out.push({ x, k }); } return out; };
    let X = orthonormal(Array.from({ length: q }, (_, j) => pre(B.mul(Float64Array.from({ length: n }, () => (j ? rnd() : 1))))), []), P: Float64Array[] = [], mu: number[] = [], prev: number[] = [], it = 0, done = false;
    const small = (S: V[], m: number) => { const BS = S.map(s => B.mul(s.x)), C = S.map(a => BS.map(b => dot(a.x, b))); for (let i = 0; i < S.length; i++) for (let j = 0; j < i; j++) C[i][j] = C[j][i] = (C[i][j] + C[j][i]) / 2; const e = jacobiEigen(C), o = e.values.map((v, i) => ({ v, i })).sort((a, b) => b.v - a.v).slice(0, m); return { mu: o.map(x => x.v), Y: o.map(x => e.vectors.map(r => r[x.i])), BS }; };
    const mix = (S: Float64Array[], y: number[], from = 0) => { const z = new Float64Array(n); for (let k = from; k < S.length; k++) { const a = y[k], s = S[k]; if (a !== 0) for (let i = 0; i < n; i++) z[i] += a * s[i]; } return z; };
    let r0 = small(X, X.length), BX: Float64Array[] = []; { const S = X; X = r0.Y.map(y => ({ x: mix(S.map(s => s.x), y), k: mix(S.map(s => s.k), y) })); BX = r0.Y.map(y => mix(r0.BS, y)); mu = r0.mu; }
    for (it = 1; it <= 300; it++) {
      if (cancelled?.()) throw new Error('Analysis cancelled');
      const R: Float64Array[] = []; let worst = 0; X.forEach((x, j) => { const r = new Float64Array(n); let a = 0, b = 0; for (let i = 0; i < n; i++) { r[i] = BX[j][i] - mu[j] * x.k[i]; a += r[i] * r[i]; b += x.k[i] * x.k[i]; } const e = Math.sqrt(a / b) / Math.abs(mu[0] || 1); if (j < p) worst = Math.max(worst, e); if (e > 1e-9) R.push(pre(r)); });
      done = prev.length > 0 && mu.slice(0, p).every((m, i) => Math.abs(m - prev[i]) <= 1e-11 * Math.abs(mu[0])) && worst < 1e-5; if (done || !R.length) { done = true; break; } prev = mu;
      const W = orthonormal([...R, ...P], X), S = [...X, ...W], s = small(S, X.length), xs = S.map(a => a.x), ks = S.map(a => a.k), m = X.length;
      P = s.Y.map(y => mix(xs, y, m)); BX = s.Y.map(y => mix(s.BS, y)); X = s.Y.map(y => ({ x: mix(xs, y), k: mix(ks, y) })); mu = s.mu;
    }
    this.info.iterations = Math.max(this.info.iterations, it); this.info.solves = Math.max(1, this.info.solves); this.eig = it;
    const keep = mu.map((m, i) => ({ m, i })).filter(x => x.m > 0).slice(0, p); return { values: keep.map(x => 1 / x.m), vectors: keep.map(x => X[x.i].x), iterations: it, converged: done };
  }
  private eig = 0;
  dispose(): void { this.Fc.dispose?.(); }
  note(): string { const i = this.info; if (this.eig) return `Shapes found by iteration (LOBPCG with two levels): ${this.eig} steps.`; return i.solves ? `Solved by iteration (conjugate gradients with two levels): ${i.iterations} iterations at most for ${i.solves} load vector${i.solves === 1 ? '' : 's'}; largest unbalanced force ${i.residual.toExponential(1)} of the load.` : ''; }
}
