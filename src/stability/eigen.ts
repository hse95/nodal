/**
 * The smallest positive factors λ of (K + λ Kg) x = 0 for a positive definite K and any symmetric Kg, where bending gives pairs ±λ and
 * tension gives negative factors.
 *
 * First way: the Lanczos method with full reorthogonalization on K⁻¹(−Kg), whose largest eigenvalues are 1/λ (C. Lanczos 1950; B. N. Parlett,
 * The Symmetric Eigenvalue Problem). The result is then proved by Sylvester's law of inertia: K + s Kg has as many negative pivots as there are
 * factors between 0 and s. If one is missing (equal factors, or slow convergence), the second way is taken: with 0 < s < λ1,
 * (K + s Kg) x = m K x has only positive m = 1 − s/λ, the smallest for the smallest λ, and is solved by subspace iteration.
 */
import { SymCSC, Factor, factorLDL, jacobiEigen } from '../fe/sparse';
import { factorize as kernel } from '../fe/factor';
import { subspaceIteration } from '../fe/analysis';

export interface Modes { values: number[]; vectors: Float64Array[]; /** False when the higher modes may be incomplete. */ complete: boolean }
export class NotHeld extends Error { constructor(readonly equation: number) { super('The structure can move freely'); } }

const dotv = (a: Float64Array, b: Float64Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
/** The `want` largest positive eigenvalues of K⁻¹(−Kg) by Lanczos; null when they have not converged. */
function lanczos(K: SymCSC, f: Factor, Kg: SymCSC, want: number, cancelled?: () => boolean): { values: number[]; vectors: Float64Array[] } | null {
  const n = K.n, most = Math.min(n, 30 + 12 * want + 60), Q: Float64Array[] = [], P: Float64Array[] = [], a: number[] = [], b: number[] = []; let seed = 20261;
  let q: Float64Array = Float64Array.from({ length: n }, () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; }); q = f.solve(Kg.mul(q)); let p: Float64Array = K.mul(q), nrm = Math.sqrt(dotv(q, p)); if (!(nrm > 0)) return { values: [], vectors: [] };
  for (let j = 0; j < most; j++) {
    if (cancelled?.()) throw new Error('Analysis cancelled');
    for (let i = 0; i < n; i++) { q[i] /= nrm; p[i] /= nrm; } Q.push(q); P.push(p);
    const g = Kg.mul(q), w = f.solve(g); for (let i = 0; i < n; i++) w[i] = -w[i]; a.push(-dotv(g, q));
    for (let pass = 0; pass < 2; pass++) for (let k = Q.length - 1; k >= 0; k--) { const c = dotv(w, P[k]), qk = Q[k]; for (let i = 0; i < n; i++) w[i] -= c * qk[i]; }
    const z = K.mul(w); nrm = Math.sqrt(Math.max(0, dotv(w, z))); const size = Math.max(...a.map(Math.abs), ...b), full = Q.length === n || nrm <= 1e-13 * size;
    if (full || j === most - 1 || (j + 1 >= 16 && (j + 1) % 8 === 0)) {
      const m = Q.length, T = Array.from({ length: m }, (_, r) => Array.from({ length: m }, (_, c) => (r === c ? a[r] : Math.abs(r - c) === 1 ? b[Math.min(r, c)] : 0))), e = jacobiEigen(T), top = e.values.map((v, i) => ({ v, i })).filter(x => x.v > 1e-12 * size).sort((x, y) => y.v - x.v).slice(0, want);
      if (top.length && top.every(x => full || Math.abs(nrm * e.vectors[m - 1][x.i]) < 1e-9 * x.v) && (full || top.length === want)) return { values: top.map(x => 1 / x.v), vectors: top.map(x => { const u = new Float64Array(n); for (let k = 0; k < m; k++) { const c = e.vectors[k][x.i], qk = Q[k]; for (let i = 0; i < n; i++) u[i] += c * qk[i]; } return u; }) };
      if (full) return { values: [], vectors: [] };
    }
    b.push(nrm); q = w; p = z;
  }
  return null;
}
export function positiveModes(K: SymCSC, Kg: SymCSC, want: number, cancelled?: () => boolean): Modes {
  // A single member has a few hundred equations in a narrow band: the plain factorization has the least overhead there.
  const factorize = K.n < 1500 ? factorLDL : kernel, none: Modes = { values: [], vectors: [], complete: true }, below = (s: number): number => { const g = factorize(K.axpy(s, Kg), { cancelled }), n = g.negativePivots; g.dispose?.(); return n; };
  if (!Kg.val.some(x => x !== 0)) return none;
  const fK = factorize(K, { cancelled, regularize: true }); if (fK.zeroPivots.length || fK.negativePivots) { fK.dispose?.(); throw new NotHeld(fK.zeroPivots[0] ?? -1); }
  const first = lanczos(K, fK, Kg, Math.min(want, K.n), cancelled); fK.dispose?.();
  // Factors above `top` have no meaning: the geometric stiffness would be a millionth of the elastic one everywhere.
  const d = K.diagonal(); let ratio = Infinity; for (let j = 0; j < K.n; j++) for (let q = K.colPtr[j]; q < K.colPtr[j + 1]; q++) if (Kg.val[q] !== 0) ratio = Math.min(ratio, Math.sqrt(d[K.rowIdx[q]] * d[j]) / Math.abs(Kg.val[q]));
  const top = 1e6 * ratio, good = first?.values.filter(x => x < top) ?? [];
  if (first && good.length) { const last = good[good.length - 1] * (1 - 1e-5); if (below(last) === good.filter(x => x < last).length && (good.length === want || below(top) === good.length)) return { values: good, vectors: first.vectors.slice(0, good.length), complete: true }; }
  const total = below(top); if (total === 0) return none;
  let hi = top, lo = top; for (let k = 0; k < 60 && below(lo) > 0; k++) { hi = lo; lo /= 8; }
  for (let k = 0; k < 12 && hi > 1.25 * lo; k++) { const mid = Math.sqrt(lo * hi); if (below(mid) > 0) hi = mid; else lo = mid; }
  const s = lo, Ks = K.axpy(s, Kg), f = factorize(Ks, { cancelled }), p = Math.min(want, total, K.n); let out = none;
  for (let block = Math.max(2 * p, p + 8), k = 0; k < 3; k++, block *= 2) {
    const e = subspaceIteration(Ks, f, K, p, cancelled, { block: Math.min(K.n, block), maxIter: 300 }), keep = e.values.map((m, i) => ({ v: m < 1 ? s / (1 - m) : Infinity, x: e.vectors[i] })).filter(q => q.v < top);
    const last = keep.length ? keep[keep.length - 1].v * (1 - 1e-6) : 0;
    out = { values: keep.map(q => q.v), vectors: keep.map(q => q.x), complete: e.converged && keep.length === p && below(last) === keep.filter(q => q.v < last).length };
    if (out.complete) break;
  }
  f.dispose?.();
  return out;
}
