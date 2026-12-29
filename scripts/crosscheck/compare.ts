/** Comparison of a Nodal result with the JSON that an exported OpenSees script writes. */
import { FESystem } from '../../src/fe/system';
import type { FEModel } from '../../src/fe/model';
import type { CaseResult, FEResult } from '../../src/fe/system';

export interface OpsCase { disp: Record<string, number[]>; reactions: Record<string, number[]>; members: Record<string, number[]>; springs: Record<string, number[]>; floors: Record<string, number[]> }
export interface OpsResult { seed: number; error?: string; rcond?: number; equations?: number; cases?: Record<string, OpsCase>; modes?: { frequency: number[]; shapes: number[][][] } }
export interface Errors { disp: number; reactions: number; members: number; springs: number; equilibrium: number }

/** Largest differences of one load set, relative to the largest value of the same kind in the structure. */
export function compareCase(m: FEModel, c: CaseResult, o: OpsCase): Errors {
  const nn = m.nodes.length / 3, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let n = 0; n < nn; n++) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], m.nodes[3 * n + d]); hi[d] = Math.max(hi[d], m.nodes[3 * n + d]); }
  const size = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  let U = 0, TH = 0, F = 0, M = 0;
  const each = (a: ArrayLike<number>, f: (x: number, rot: boolean, i: number) => void) => { for (let i = 0; i < a.length; i++) f(a[i], i % 6 > 2, i); };
  each(c.u, (x, rot) => { if (rot) TH = Math.max(TH, Math.abs(x)); else U = Math.max(U, Math.abs(x)); });
  for (const a of [c.beamQ, c.reactions, c.springF ?? []]) each(a, (x, rot) => { if (rot) M = Math.max(M, Math.abs(x)); else F = Math.max(F, Math.abs(x)); });
  // Forces below rounding error of stiffness x displacement count as zero (for example a settlement of a statically determinate structure).
  for (const b of m.beams) F = Math.max(F, 1e-7 * U * m.materials[b.mat].E * m.sections[b.sec].A / Math.hypot(...[0, 1, 2].map(d => m.nodes[3 * b.n[1] + d] - m.nodes[3 * b.n[0] + d])));
  TH = Math.max(TH, U / size); U = Math.max(U, 1e-3 * TH * size); M = Math.max(M, 1e-2 * F * size); F = Math.max(F, 1e-2 * M / size);
  const e: Errors = { disp: 0, reactions: 0, members: 0, springs: 0, equilibrium: c.equilibrium.relError };
  const diff = (key: 'disp' | 'reactions' | 'members' | 'springs', a: number[], b: ArrayLike<number>, off: number, s: number, sr: number) => a.forEach((x, i) => { const q = Math.abs(x - b[off + i]) / ((i % 6 > 2 ? sr : s) || 1); if (!(q <= e[key])) e[key] = q; });
  for (const [k, u] of Object.entries(o.disp)) diff('disp', u, c.u, 6 * (Number(k) - 1), U, TH);
  for (const [k, q] of Object.entries(o.members)) diff('members', q, c.beamQ, 12 * (Number(k) - 1), F, M);
  for (const [k, q] of Object.entries(o.springs)) diff('springs', q, c.springF!, 6 * (Number(k) - 1), F, M);
  const onFloor = new Set((m.diaphragms ?? []).flatMap(d => [d.master, ...d.slaves]));
  for (const [k, q] of Object.entries(o.reactions)) { const n = Number(k) - 1; diff('reactions', q.map((x, i) => (onFloor.has(n) && [0, 1, 5].includes(i) ? c.reactions[6 * n + i] : x)), c.reactions, 6 * n, F, M); }
  // Supports on a rigid floor: only the sum of their forces in the plane of the floor is unique.
  (m.diaphragms ?? []).forEach(d => {
    const f = o.floors[d.name], all = [d.master, ...d.slaves], X = m.nodes, s = [0, 0, 0], k = c.reactions, sup = new Map(m.supports.map(x => [x.node, x]));
    for (const n of all) { const q = sup.get(n); if (!q) continue; const on = (i: number) => (q.fix[i] ? k[6 * n + i] : 0); s[0] += on(0); s[1] += on(1); s[2] += on(5) + (X[3 * n] - X[3 * d.master]) * on(1) - (X[3 * n + 1] - X[3 * d.master + 1]) * on(0); }
    s.forEach((x, i) => { e.reactions = Math.max(e.reactions, Math.abs(x - f[i]) / ((i === 2 ? M : F) || 1)); });
  });
  return e;
}
/** Largest relative difference of the frequencies, and 1 − MAC of the mode shapes that stand apart from their neighbours.
 *  Rotations count as well (1 rad like 1 m): in a torsional mode the translations are close to zero. */
export function compareModes(r: FEResult, o: { frequency: number[]; shapes: number[][][] }): { count: number; frequency: number; shape: number } {
  const n = Math.min(r.modes.length, o.frequency.length), f = o.frequency;
  let ef = 0, es = 0;
  for (let k = 0; k < n; k++) {
    ef = Math.max(ef, Math.abs(r.modes[k].value / f[k] - 1));
    const gap = Math.min(k ? f[k] / f[k - 1] - 1 : 1, k + 1 < f.length ? f[k + 1] / f[k] - 1 : 0);
    if (gap < 0.01) continue;
    let ab = 0, aa = 0, bb = 0;
    o.shapes[k].forEach((s, j) => { for (let d = 0; d < 6; d++) { const x = r.modes[k].shape[6 * j + d], y = s[d]; ab += x * y; aa += x * x; bb += y * y; } });
    es = Math.max(es, 1 - ab * ab / (aa * bb));
  }
  return { count: n, frequency: ef, shape: es };
}

/**
 * OpenSees keeps a rigid floor flat with linear equations between the displacements, so the forces on its nodes get no lever
 * arm when the floor turns. Nodal includes that effect (benchmark B54 checks it against the closed form). It is switched off
 * here, and only here, so that everything else of the second-order analysis can be compared.
 */
export function likeLinearFloors<T>(run: () => T): T {
  const p = FESystem.prototype, own = p.addFloorK;
  p.addFloorK = K => K;
  try { return run(); } finally { p.addFloorK = own; }
}
