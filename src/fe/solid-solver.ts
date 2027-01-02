/** The choice between factorization and iteration for meshes of 10-node tetrahedra, and the two levels of the iteration. */
import { ModelError } from './system';
import type { FESystem } from './system';
import { jacobiEigen } from './sparse';
import type { SymCSC } from './sparse';
import { IterativeFactor, Levels } from './multigrid';

/** Equations from which a mesh of 10-node tetrahedra is solved by iteration (docs/theory-manual.md, 5.6, has the measurements). */
export const ITERATIVE_FROM = 60000;
/** True when the equations are to be solved by iteration: only for meshes that have midside nodes. */
export function wantsIterative(s: FESystem): boolean {
  const q = s.model.solids; if (!s.nv || !q!.some(x => x.n.length === 10)) return false;
  return s.model.solver ? s.model.solver.method === 'iterative' : s.neq > ITERATIVE_FROM;
}
const PAIR = [[0, 1], [1, 2], [2, 0], [0, 3], [1, 3], [2, 3]];
export function levelsOf(s: FESystem): Levels {
  const a = new Int32Array(s.neq).fill(-2), b = new Int32Array(s.neq).fill(-2), corner = new Uint8Array(s.nn), up = new Int32Array(2 * s.nn).fill(-1);
  for (const q of s.model.solids!) { const m = q.n.length === 10 ? 4 : q.n.length; for (let i = 0; i < m; i++) corner[q.n[i]] = 1; if (m === 4 && q.n.length === 10) PAIR.forEach(([i, j], e) => { const n = q.n[4 + e]; up[2 * n] = q.n[i]; up[2 * n + 1] = q.n[j]; }); }
  // A midside node is left to the fine level unless it or a corner beside it has axes of its own or follows other nodes.
  for (let n = 0; n < s.nn; n++) {
    const p = up[2 * n], q = up[2 * n + 1]; if (p < 0 || corner[n] || s.nodeAxes.has(n) || s.nodeAxes.has(p) || s.nodeAxes.has(q)) continue;
    for (let d = 0; d < 3; d++) { const i = s.eq[6 * n + d]; if (i < 0 || s.fixed[6 * p + d] === 3 || s.fixed[6 * q + d] === 3) continue; a[i] = s.eq[6 * p + d]; b[i] = s.eq[6 * q + d]; }
  }
  return { a, b, elements: s.elNodes.map((_, e) => s.reducedEqs(s.elementDofs(e)).eqs) };
}
/** A movement of the whole model as one rigid body that no support stops, in words; null when there is none. */
function looseMotion(s: FESystem): string | null {
  const X = s.model.nodes, c = [0, 0, 0], n = X.length / 3; for (let i = 0; i < X.length; i++) c[i % 3] += X[i] / n; let L = 0; for (let i = 0; i < X.length; i++) L = Math.max(L, Math.abs(X[i] - c[i % 3]));
  const G = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
  for (let i = 0; i < s.fixed.length; i++) {
    if (s.fixed[i] !== 1 && !(s.spring[i] > 0)) continue; const k = Math.floor(i / 6), d = i % 6, Q = s.nodeAxes.get(k) ?? [1, 0, 0, 0, 1, 0, 0, 0, 1], e = [Q[3 * (d % 3)], Q[3 * (d % 3) + 1], Q[3 * (d % 3) + 2]], r = [0, 1, 2].map(j => (X[3 * k + j] - c[j]) / L);
    const row = d < 3 ? [...e, r[1] * e[2] - r[2] * e[1], r[2] * e[0] - r[0] * e[2], r[0] * e[1] - r[1] * e[0]] : [0, 0, 0, ...e]; for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) G[a][b] += row[a] * row[b];
  }
  const e = jacobiEigen(G), lo = e.values.indexOf(Math.min(...e.values)), hi = Math.max(...e.values); if (e.values[lo] > 1e-10 * hi && hi > 0) return null;
  const v = e.vectors.map(r => Math.abs(r[lo])), k = v.indexOf(Math.max(...v)); return ['move in X', 'move in Y', 'move in Z', 'turn about X', 'turn about Y', 'turn about Z'][k];
}
export function iterativeFactor(s: FESystem, K: SymCSC, opt: { tol?: number; cancelled?: () => boolean } = {}): IterativeFactor {
  const loose = looseMotion(s); if (loose) throw new ModelError(`The structure is not stable: the supports let the whole body ${loose}. Hold it in all directions, for example on a face.`);
  return new IterativeFactor(K, levelsOf(s), { tol: s.model.solver?.tol ?? 1e-10, regularize: true, ...opt });
}
