/** The choice between factorization and iteration for meshes of 10-node tetrahedra, and the two levels of the iteration. */
import type { FESystem } from './system';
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
export const iterativeFactor = (s: FESystem, K: SymCSC, opt: { tol?: number; cancelled?: () => boolean } = {}): IterativeFactor => new IterativeFactor(K, levelsOf(s), { tol: s.model.solver?.tol ?? 1e-10, regularize: true, ...opt });
