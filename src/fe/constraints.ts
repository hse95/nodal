/**
 * Exact multi-point constraints for the solver: a constrained degree of freedom is a linear combination of others,
 * u_i = sum(c_k * u_k). They are eliminated from the equations (K' = T^T K T, f' = T^T f), so nothing is approximated
 * by a stiff spring and the number of equations goes down.
 *
 * Rigid diaphragm (in-plane rigid floor) with master m and slave s, dx = x_s - x_m, dy = y_s - y_m:
 *   ux_s = ux_m - dy * rz_m,   uy_s = uy_m + dx * rz_m,   rz_s = rz_m.
 * Supports on floor nodes are allowed when their prescribed movement is zero. Each fixed in-plane direction is a linear
 * condition C q = 0 on q = (ux_m, uy_m, rz_m); its solution space is found by row reduction.
 */
import { FEModel, FEDiaphragm, FESupport } from './model';

export type Term = { d: number; c: number };          // solver DOF and coefficient
export interface DiaphragmData {
  def: FEDiaphragm; nodes: number[]; dx: number[]; dy: number[];
  /** Fixed in-plane DOFs of floor nodes, with their rows of C. */
  held: { dof: number; row: number[] }[];
}
export class ConstraintError extends Error {}
const PLANE = [0, 1, 5];                               // ux, uy, rz

/** Coefficients of (ux, uy, rz) of a floor node on (ux, uy, rz) of the master. */
const rowOf = (k: number, dx: number, dy: number): number[] => (k === 0 ? [1, 0, -dy] : k === 1 ? [0, 1, dx] : [0, 0, 1]);

/** Terms of every constrained DOF. Also returns the data needed to recover the reactions of supports on floor nodes. */
export function diaphragmTerms(m: FEModel): { terms: Map<number, Term[]>; data: DiaphragmData[] } {
  const terms = new Map<number, Term[]>(), data: DiaphragmData[] = [], owner = new Map<number, string>();
  const sup = new Map<number, FESupport>(m.supports.map(s => [s.node, s]));
  for (const def of m.diaphragms ?? []) {
    const nodes = [def.master, ...def.slaves], X = m.nodes, xm = X[3 * def.master], ym = X[3 * def.master + 1];
    const dx = nodes.map(n => X[3 * n] - xm), dy = nodes.map(n => X[3 * n + 1] - ym), held: DiaphragmData['held'] = [];
    let size = 0; for (let i = 0; i < nodes.length; i++) size = Math.max(size, Math.hypot(dx[i], dy[i]));
    nodes.forEach((n, i) => {
      if (owner.has(n)) throw new ConstraintError(`Node ${n} belongs to two rigid diaphragms ("${owner.get(n)}" and "${def.name}"). Give each floor its own level or outline.`);
      owner.set(n, def.name);
      const s = sup.get(n);
      if (!s) return;
      if (s.axes) throw new ConstraintError(`The support at node ${n} has rotated axes and lies on the rigid diaphragm "${def.name}". Use a support in global axes there, or leave the node out of the diaphragm.`);
      PLANE.forEach((d, k) => {
        if (!s.fix[d]) return;
        if (s.disp && s.disp[d]) throw new ConstraintError(`The support at node ${n} has a prescribed movement in the plane of the rigid diaphragm "${def.name}". That combination is not supported.`);
        held.push({ dof: 6 * n + d, row: rowOf(k, dx[i], dy[i]) });
      });
    });
    // Row reduction of C (rotation scaled by the floor size so that the pivot test is dimensionless).
    const sc = [1, 1, size || 1], A = held.map(h => h.row.map((x, j) => x / sc[j])), pivots: number[] = [];
    let r = 0;
    for (const col of [2, 0, 1]) {                     // eliminate the rotation first: it is what most supports restrain
      let best = -1, bv = 1e-6;                       // supports out of line by less than a millionth of the floor count as in line
      for (let i = r; i < A.length; i++) if (Math.abs(A[i][col]) > bv) { bv = Math.abs(A[i][col]); best = i; }
      if (best < 0) continue;
      [A[r], A[best]] = [A[best], A[r]];
      const p = A[r][col]; A[r] = A[r].map(x => x / p);
      for (let i = 0; i < A.length; i++) if (i !== r && A[i][col] !== 0) { const f = A[i][col]; A[i] = A[i].map((x, j) => x - f * A[r][j]); }
      pivots.push(col); r++;
    }
    // Each master DOF q_j in terms of the free master DOFs.
    const q: Term[][] = [0, 1, 2].map(j => {
      const pr = pivots.indexOf(j);
      if (pr < 0) return [{ d: 6 * def.master + PLANE[j], c: 1 }];
      const out: Term[] = [];
      for (let k = 0; k < 3; k++) if (!pivots.includes(k) && Math.abs(A[pr][k]) > 1e-12) out.push({ d: 6 * def.master + PLANE[k], c: -A[pr][k] * sc[k] / sc[j] });
      return out;
    });
    nodes.forEach((n, i) => PLANE.forEach((d, k) => {
      const dof = 6 * n + d;
      if (i === 0 && !pivots.includes(k)) return;       // a free master DOF keeps its own equation
      const sum = new Map<number, number>();
      rowOf(k, dx[i], dy[i]).forEach((c, j) => { if (c !== 0) for (const t of q[j]) sum.set(t.d, (sum.get(t.d) ?? 0) + c * t.c); });
      terms.set(dof, [...sum].filter(([, c]) => c !== 0).map(([d2, c]) => ({ d: d2, c })));
    }));
    data.push({ def, nodes, dx, dy, held });
  }
  return { terms, data };
}

/**
 * Reactions of supports on floor nodes. `r` is the nodal residual (internal minus external forces). The forces in the
 * plane of the floor go through the rigid floor, so only their resultant (Fx, Fy, Mz about the master) is determined
 * by equilibrium. The reactions are the residuals at the held DOFs plus the smallest correction that satisfies it:
 * unique when the held directions are independent, and shared by a least-squares rule when there are more supports
 * than needed.
 */
export function heldReactions(dg: DiaphragmData, r: ArrayLike<number>): { dof: number; value: number }[] {
  if (!dg.held.length) return [];
  let L = 1; for (let i = 0; i < dg.nodes.length; i++) L = Math.max(L, Math.hypot(dg.dx[i], dg.dy[i]));
  const R = [0, 0, 0];
  dg.nodes.forEach((n, i) => { const fx = r[6 * n], fy = r[6 * n + 1]; R[0] += fx; R[1] += fy; R[2] += (r[6 * n + 5] - dg.dy[i] * fx + dg.dx[i] * fy) / L; });
  const C = dg.held.map(h => [h.row[0], h.row[1], h.row[2] / L]), base = dg.held.map(h => r[h.dof]);
  const b = [0, 1, 2].map(j => R[j] - C.reduce((s, c, i) => s + c[j] * base[i], 0));
  const G = [0, 1, 2].map(a => [0, 1, 2].map(c => C.reduce((s, row) => s + row[a] * row[c], 0)));
  // Solve G y = b on the space reached by the supports (symmetric elimination with full pivoting, rank-revealing).
  const y = [0, 0, 0], idx = [0, 1, 2], M = G.map((row, i) => [...row, b[i]]), piv: [number, number][] = [], used = new Set<number>();
  for (let step = 0; step < 3; step++) {
    let pi = -1, pv = 2.5e-13;
    for (const i of idx) if (!used.has(i) && Math.abs(M[i][i]) > pv) { pv = Math.abs(M[i][i]); pi = i; }
    if (pi < 0) break;
    used.add(pi); piv.push([pi, pi]);
    for (const i of idx) if (i !== pi) { const f = M[i][pi] / M[pi][pi]; for (let j = 0; j < 4; j++) M[i][j] -= f * M[pi][j]; }
  }
  for (const [i] of piv) y[i] = M[i][3] / M[i][i];
  return dg.held.map((h, i) => ({ dof: h.dof, value: base[i] + C[i][0] * y[0] + C[i][1] * y[1] + C[i][2] * y[2] }));
}

/**
 * Geometric stiffness of the rotation of a rigid floor about Z. The force r = (internal − external) that the floor feels
 * at a node moves with that node, whose path is a circle about the master: d²(ux, uy)/dψ² = −(dx, dy). The second
 * derivative of the total potential energy with respect to ψ therefore has the term −Σ (rx dx + ry dy). Loads that press
 * the floor together make it negative (they help the floor to turn). Forces in the plane keep their direction.
 */
export function floorStiffness(dg: DiaphragmData, r: ArrayLike<number>, dx: ArrayLike<number> = dg.dx, dy: ArrayLike<number> = dg.dy): number {
  let k = 0;
  dg.nodes.forEach((n, i) => { k -= r[6 * n] * dx[i] + r[6 * n + 1] * dy[i]; });
  return k;
}
/**
 * Large rotations of a rigid floor: the constraint is written for its present position, turned by ψ about the master.
 * The offsets become D = R(ψ) d, the coefficients of the slaves −Dy and Dx, and the displacements ux_s = ux_m + Dx − dx,
 * uy_s = uy_m + Dy − dy, which is exact for any ψ. Returns D. Only for floors without supports in their plane.
 */
export function turnFloor(dg: DiaphragmData, psi: number, terms: Map<number, Term[]>): { dx: number[]; dy: number[] } {
  const c = Math.cos(psi), s = Math.sin(psi), m = 6 * dg.def.master, dx = dg.dx.map((x, i) => c * x - s * dg.dy[i]), dy = dg.dy.map((y, i) => s * dg.dx[i] + c * y);
  dg.nodes.forEach((n, i) => {
    if (i === 0) return;
    terms.set(6 * n, [{ d: m, c: 1 }, { d: m + 5, c: -dy[i] }]);
    terms.set(6 * n + 1, [{ d: m + 1, c: 1 }, { d: m + 5, c: dx[i] }]);
  });
  return { dx, dy };
}
