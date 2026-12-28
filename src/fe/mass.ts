/**
 * Masses at the nodes, the sideways shift of floor masses (accidental torsion), and the load vector of a rigid ground
 * motion. These need the masses at every node of a rigid floor, which the reduced equations no longer show.
 */
import type { FEModel } from './model';
import { FESystem } from './system';
import type { SymCSC } from './sparse';
import type { Mat } from './beam';

/**
 * Translational mass at every node [kg], supported nodes included: half of every member, the share of every shell, the
 * point masses and the masses from loads. Read from the lumped mass matrix of the same model without rigid floors and
 * with springs in place of the supports, so that every node keeps its equations.
 */
export function nodalMasses(m: FEModel): Float64Array {
  const nn = m.nodes.length / 3, out = new Float64Array(nn);
  const free: FEModel = { ...m, diaphragms: undefined, massSource: m.massSource ? { ...m.massSource, shift: undefined } : undefined, supports: m.supports.map(s => ({ node: s.node, fix: [false, false, false, false, false, false], axes: null, disp: null, spring: [1e12, 1e12, 1e12, 1e12, 1e12, 1e12] })) };
  const sys = new FESystem(free), diag = sys.assembleM(false).diagonal();
  for (let n = 0; n < nn; n++) for (let j = 0; j < 3; j++) { const q = sys.eq[6 * n + j]; if (q >= 0) { out[n] = diag[q]; break; } }
  return out;
}

/** Plan size of a set of nodes. */
export function planBox(m: FEModel, nodes: number[]): { x0: number; x1: number; y0: number; y1: number } {
  const b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (const n of nodes) { const x = m.nodes[3 * n], y = m.nodes[3 * n + 1]; b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y); }
  return b;
}
/**
 * Change of the mass matrix when the mass m of every node of a rigid floor moves by e = (ex, ey) with the floor. With the
 * position (dx, dy) of a node from the master, the velocity of its mass is (vx − (dy + ey) ω, vy + (dx + ex) ω), so
 *   ΔM(ux, rz) = −Σm ey,  ΔM(uy, rz) = Σm ex,  ΔM(rz, rz) = Σm [(dx + ex)² + (dy + ey)² − dx² − dy²].
 */
export function floorMassShift(m: FEModel): { dofs: number[]; dM: Mat }[] {
  const shift = m.massSource?.shift ?? [0, 0], mass = nodalMasses(m);
  return (m.diaphragms ?? []).map(d => {
    const nodes = [d.master, ...d.slaves], b = planBox(m, nodes), ex = shift[0] * (b.x1 - b.x0), ey = shift[1] * (b.y1 - b.y0), xm = m.nodes[3 * d.master], ym = m.nodes[3 * d.master + 1];
    let S = 0, J = 0;
    for (const n of nodes) { const dx = m.nodes[3 * n] - xm, dy = m.nodes[3 * n + 1] - ym; S += mass[n]; J += mass[n] * ((dx + ex) ** 2 + (dy + ey) ** 2 - dx * dx - dy * dy); }
    return { dofs: [6 * d.master, 6 * d.master + 1, 6 * d.master + 5], dM: [[0, 0, -S * ey], [0, 0, S * ex], [-S * ey, S * ex, J]] };
  });
}

/** Unit translation in global direction d on the equations of a system without constraints. */
function unitMotion(sys: FESystem, d: number): Float64Array {
  const r = new Float64Array(sys.neq);
  for (let n = 0; n < sys.nn; n++) {
    const Q = sys.nodeAxes.get(n);
    for (let j = 0; j < 3; j++) { const q = sys.eq[6 * n + j]; if (q >= 0) r[q] = Q ? Q[3 * j + d] : (j === d ? 1 : 0); }
  }
  return r;
}
/**
 * Ground motion in global direction d: the load vector per unit acceleration M r, the mass that it moves r^T M r, and the
 * row that gives the sum of the elastic forces (the base shear) from the solution vector.
 *
 * With rigid floors that no support holds in their plane, the unit translation is itself a motion of the reduced
 * equations. A floor that turns about a support on it cannot follow the ground, so there the products are formed on all
 * degrees of freedom (the same model without the constraints) and then reduced.
 */
export function groundMotion(sys: FESystem, K: SymCSC, M: SymCSC, d: number, consistent: boolean): { Mr: Float64Array; mass: number; shear: Float64Array } {
  const r0 = unitMotion(sys, d), u0 = d < 2 ? sys.expand(r0) : r0;
  const follows = d > 1 || sys.diaphragms.every(g => { const held = new Set(g.held.map(h => h.dof)); return !held.size || g.nodes.every(n => held.has(6 * n + d) || (Math.abs(u0[6 * n + d] - 1) < 1e-9 && Math.abs(u0[6 * n + 1 - d]) < 1e-9)); });
  if (follows) { const Mr = M.mul(r0); let mass = 0; for (let i = 0; i < r0.length; i++) mass += r0[i] * Mr[i]; return { Mr, mass, shear: K.mul(r0) }; }
  const all = new FESystem({ ...sys.model, diaphragms: undefined, massSource: sys.model.massSource ? { ...sys.model.massSource, shift: undefined } : undefined }, () => false, true), r = unitMotion(all, d);
  const full = (x: Float64Array) => { const f = new Float64Array(6 * all.nn); for (let i = 0; i < f.length; i++) if (all.eq[i] >= 0) f[i] = x[all.eq[i]]; return f; };
  const mr = all.assembleM(consistent).mul(r), f = full(mr);
  let mass = 0; for (let i = 0; i < r.length; i++) mass += r[i] * mr[i];
  if (sys.model.massSource?.shift?.some(x => x !== 0) && d < 2) for (const s of floorMassShift(sys.model)) s.dofs.forEach((q, i) => { f[q] += s.dM[i][d]; });
  return { Mr: sys.gather(f), mass, shear: sys.gather(full(all.assembleK().mul(r))) };
}

/** Outline of every rigid floor for drawings: the convex hull of its nodes in plan, at its level (two points for a floor in one line). */
export function floorOutlines(m: FEModel): { x: number; y: number; z: number }[][] {
  return (m.diaphragms ?? []).map(d => {
    const p = [d.master, ...d.slaves].map(n => [m.nodes[3 * n], m.nodes[3 * n + 1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const turn = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), eps = 1e-9 * Math.max(1, Math.hypot(p[p.length - 1][0] - p[0][0], p[p.length - 1][1] - p[0][1])) ** 2;
    const half = (list: number[][]) => { const h: number[][] = []; for (const q of list) { while (h.length > 1 && turn(h[h.length - 2], h[h.length - 1], q) <= eps) h.pop(); h.push(q); } h.pop(); return h; };
    return [...half(p), ...half([...p].reverse())].map(q => ({ x: q[0], y: q[1], z: d.level }));
  });
}
