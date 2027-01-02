/**
 * Faces of solid bodies: picking them by rules, forces and moments spread over them, and their connection to a node with
 * rotations (the end of a beam, a reference point) or to the edge of a shell.
 *
 * Spreading. A force F and a moment M about the centroid c of the picked area become the traction t(x) = a + ω × (x − c),
 * uniform plus linear, with a = F/A and J ω = M, J = ∫ (r·r I − r rᵀ) dA, r = x − c. The nodal forces are ∫ N t dA, so a
 * bar in tension or in bending meets the solid with exactly the stresses of beam theory.
 *
 * Distributing coupling. The reference node moves with the mean displacement and the mean rotation of the area, the
 * values that do work with these forces: θ = J⁻¹ Σ b_i × u_i and u = Σ w_i u_i / A + θ × (x_ref − c), with w_i = ∫ N_i dA
 * and b_i = ∫ N_i r dA. It adds no stiffness. Rigid coupling. Every node of the area moves with the reference node as a
 * rigid body: u_i = u + θ × (x_i − x_ref). Both are exact constraints (constraints.ts), not stiff springs.
 */
import { outerFaces, growFace, faceCorners, OuterFace } from './solid';
import type { FESolid, FELoad } from './model';
import type { Term } from './constraints';
import type { V3 } from '../geom/vec';

/** All the rules that are given must hold. Lengths in meters. */
export interface FaceRule {
  /** The face nearest to a point and what continues it until the surface turns by more than `angle` degrees. */
  patch?: { p: number[]; angle: number };
  /** Faces that lie in a plane. */
  plane?: { o: number[]; n: number[]; tol?: number };
  /** Faces whose outward normal is within `angle` degrees of a direction. */
  normal?: { n: number[]; angle: number };
  /** Faces inside a box with its sides along the axes. */
  box?: { lo: number[]; hi: number[] };
  /** IDs of the solids the faces were picked on, and the box around what was found: keeps the rule from reaching other bodies of the model. */
  ids?: string[]; bounds?: { lo: number[]; hi: number[] };
}
type V = number[];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], len = (a: V) => Math.hypot(a[0], a[1], a[2]);
const xyz = (X: ArrayLike<number>, n: number): V => [X[3 * n], X[3 * n + 1], X[3 * n + 2]];

export function pickFaces(X: ArrayLike<number>, faces: OuterFace[], r: FaceRule, solids?: { id: string }[]): OuterFace[] {
  if (r.ids?.length && solids) { const own = new Set(r.ids); faces = faces.filter(f => own.has(solids[f.el].id)); }
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const f of faces) for (const n of f.n) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], X[3 * n + d]); hi[d] = Math.max(hi[d], X[3 * n + d]); }
  const tol = 1e-5 * (len(sub(hi, lo)) || 1); let out = faces;
  if (r.patch) out = growFace(X, faces, r.patch.p, r.patch.angle);
  if (r.plane) { const { o, n } = r.plane, L = len(n) || 1, t = Math.max(r.plane.tol ?? 0, tol); out = out.filter(f => f.n.every(k => Math.abs(dot(sub(xyz(X, k), o), n)) <= t * L)); }
  if (r.normal) { const L = len(r.normal.n) || 1, c = Math.cos(r.normal.angle * Math.PI / 180) - 1e-9; out = out.filter(f => { const [a, b, q] = faceCorners(f.n).map(k => xyz(X, k)), m = cross(sub(b, a), sub(q, a)); return dot(m, r.normal!.n) >= c * len(m) * L; }); }
  for (const b of [r.box, r.bounds]) if (b) { lo = b.lo.map(x => x - tol); hi = b.hi.map(x => x + tol); out = out.filter(f => f.n.every(k => [0, 1, 2].every(d => X[3 * k + d] >= lo[d] && X[3 * k + d] <= hi[d]))); }
  return out;
}

/** Six points, exact to degree 4 (D. A. Dunavant, Int. J. Numer. Meth. Engng 21, 1985); weights add up to 1/2. */
const TRI6: [number, number, number][] = [[0.445948490915965, 0.108103018168070, 0.223381589678011], [0.091576213509771, 0.816847572980459, 0.109951743655322]].flatMap(([a, b, w]) => [[a, a, w / 2], [a, b, w / 2], [b, a, w / 2]] as [number, number, number][]);
const QUAD9: [number, number, number][] = (() => { const g = Math.sqrt(0.6), L = [[-g, 5 / 9], [0, 8 / 9], [g, 5 / 9]]; return L.flatMap(([a, u]) => L.map(([b, v]) => [a, b, u * v] as [number, number, number])); })();
/** Shape functions of a face at a point, and their derivatives. */
function faceShape(n: number, r: number, s: number): { N: V; dr: V; ds: V } {
  if (n === 4) { const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]]; return { N: q.map(([a, b]) => (1 + a * r) * (1 + b * s) / 4), dr: q.map(([a, b]) => a * (1 + b * s) / 4), ds: q.map(([a, b]) => b * (1 + a * r) / 4) }; }
  const L = [1 - r - s, r, s], a = [-1, 1, 0], b = [-1, 0, 1]; if (n === 3) return { N: L, dr: a, ds: b };
  const e = [[0, 1], [1, 2], [2, 0]]; return { N: [...L.map(x => x * (2 * x - 1)), ...e.map(([i, j]) => 4 * L[i] * L[j])], dr: [...L.map((x, i) => (4 * x - 1) * a[i]), ...e.map(([i, j]) => 4 * (a[i] * L[j] + L[i] * a[j]))], ds: [...L.map((x, i) => (4 * x - 1) * b[i]), ...e.map(([i, j]) => 4 * (b[i] * L[j] + L[i] * b[j]))] };
}
/** Visit the integration points of a set of faces: shape functions, position, and the area that belongs to the point. */
function overFaces(X: ArrayLike<number>, faces: OuterFace[], at: (f: OuterFace, N: V, x: V, dA: number, normal: V) => void): void {
  for (const f of faces) for (const [r, s, w] of f.n.length === 4 ? QUAD9 : TRI6) {
    const q = faceShape(f.n.length, r, s), x = [0, 0, 0], t = [0, 0, 0], u = [0, 0, 0]; f.n.forEach((n, i) => { for (let d = 0; d < 3; d++) { const c = X[3 * n + d]; x[d] += q.N[i] * c; t[d] += q.dr[i] * c; u[d] += q.ds[i] * c; } });
    const m = cross(t, u), A = len(m); at(f, q.N, x, w * A, [m[0] / (A || 1), m[1] / (A || 1), m[2] / (A || 1)]);
  }
}
export interface Area { area: number; center: V; nodes: number[]; /** w_i = ∫ N_i dA and b_i = ∫ N_i r dA. */ w: V; b: V[]; /** Inverse of J. */ Jinv: V[] }
export function areaOf(X: ArrayLike<number>, faces: OuterFace[]): Area {
  const at = new Map<number, number>(), nodes: number[] = [], w: V = [], b: V[] = [], c = [0, 0, 0]; let A = 0;
  for (const f of faces) for (const n of f.n) if (!at.has(n)) { at.set(n, nodes.length); nodes.push(n); w.push(0); b.push([0, 0, 0]); }
  overFaces(X, faces, (_f, _N, x, dA) => { A += dA; for (let d = 0; d < 3; d++) c[d] += x[d] * dA; }); for (let d = 0; d < 3; d++) c[d] /= A || 1;
  overFaces(X, faces, (f, N, x, dA) => f.n.forEach((n, i) => { const k = at.get(n)!; w[k] += N[i] * dA; for (let d = 0; d < 3; d++) b[k][d] += N[i] * (x[d] - c[d]) * dA; }));
  const J = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; nodes.forEach((n, i) => { const r = sub(xyz(X, n), c), t = dot(r, b[i]); for (let p = 0; p < 3; p++) for (let q = 0; q < 3; q++) J[p][q] += (p === q ? t : 0) - b[i][p] * r[q]; });
  const a0 = cross(J[1], J[2]), a1 = cross(J[2], J[0]), a2 = cross(J[0], J[1]), det = dot(J[0], a0);
  return { area: A, center: c, nodes, w, b, Jinv: [0, 1, 2].map(i => [a0[i] / det, a1[i] / det, a2[i] / det]) };
}
/** Nodal forces of a force F at point `at` (the centroid when missing) with a moment M, spread over faces. */
export function spread(X: ArrayLike<number>, faces: OuterFace[], F: V, M: V, at: V | null): { node: number; f: V }[] {
  const a = areaOf(X, faces), m = at ? cross(sub(at, a.center), F) : [0, 0, 0], T = [0, 1, 2].map(d => M[d] + m[d]), w = a.Jinv.map(r => dot(r, T));
  return a.nodes.map((node, i) => { const q = cross(w, a.b[i]); return { node, f: [0, 1, 2].map(d => a.w[i] / a.area * F[d] + q[d]) }; });
}

/** The same as loads of the model. */
export function spreadLoads(X: ArrayLike<number>, faces: OuterFace[], f: V, m: V, at: V | null, lc: number): Extract<FELoad, { t: 'node' }>[] {
  for (const x of [...f, ...m, ...(at ?? [])]) if (!Number.isFinite(x)) throw new Error('A force on faces of a solid has a value that is not a finite number.');
  return spread(X, faces, f, m, at).map((q, i) => ({ lc, t: 'node', node: q.node, f: [...q.f, 0, 0, 0], spread: i ? true : { f, m, at: at ?? areaOf(X, faces).center } }));
}

// ---- couplings ------------------------------------------------------------------------------
/** A coupling in the model: every constrained degree of freedom (6 per node) as a sum of others. */
export interface FECoupling { name: string; type: 'rigid' | 'distributing' | 'shell'; /** Reference node (−1 for a shell edge). */ ref: number; /** Nodes of the solid. */ nodes: number[]; terms: [number, [number, number][]][] }
const SPIN = (r: V): [number, number, number][] => [[0, 4, r[2]], [0, 5, -r[1]], [1, 5, r[0]], [1, 3, -r[2]], [2, 3, r[1]], [2, 4, -r[0]]];          // θ × r: direction, rotation DOF, factor
export function rigidTerms(X: ArrayLike<number>, ref: number, nodes: number[]): FECoupling['terms'] {
  const o = xyz(X, ref); return nodes.flatMap(n => { const s = SPIN(sub(xyz(X, n), o)); return [0, 1, 2].map(d => [6 * n + d, [[6 * ref + d, 1], ...s.filter(q => q[0] === d && q[2] !== 0).map(q => [6 * ref + q[1], q[2]])]] as [number, [number, number][]]); });
}
export function distributingTerms(X: ArrayLike<number>, ref: number, a: Area): FECoupling['terms'] {
  // θ = Jinvᵀ Σ b × u: row of θ_p for u_i,e is Σ_q Jinv[q][p] (b_i × e_e)_q.
  const e = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], o = sub(xyz(X, ref), a.center), rot: [number, number][][] = [0, 1, 2].map(p => a.nodes.flatMap((n, i) => e.map((x, k) => { const c = cross(a.b[i], x); return [6 * n + k, a.Jinv[0][p] * c[0] + a.Jinv[1][p] * c[1] + a.Jinv[2][p] * c[2]] as [number, number]; })));
  const out: FECoupling['terms'] = []; for (let d = 0; d < 3; d++) { const m = new Map<number, number>(); a.nodes.forEach((n, i) => m.set(6 * n + d, a.w[i] / a.area)); for (const [k, r, f] of SPIN(o)) if (k === d && f !== 0) for (const [j, c] of rot[r - 3]) m.set(j, (m.get(j) ?? 0) + f * c); out.push([6 * ref + d, clean([...m])]); }
  for (let p = 0; p < 3; p++) out.push([6 * ref + 3 + p, clean(rot[p])]); return out;
}
const clean = (l: [number, number][]): [number, number][] => { let m = 0; for (const [, c] of l) m = Math.max(m, Math.abs(c)); return l.filter(([, c]) => Math.abs(c) > 1e-14 * m); };
/** Nodes of a solid face within `band` of an edge made of shell nodes follow that edge as the thickness of the shell does. */
export function shellEdgeTerms(X: ArrayLike<number>, edge: [number, number][], nodes: number[], band: number): { terms: FECoupling['terms']; nodes: number[]; rows: number } {
  const terms: FECoupling['terms'] = [], used: number[] = []; let side = 0;
  for (const n of nodes) {
    const p = xyz(X, n); let best = Infinity, a = -1, b = -1, t = 0;
    for (const [i, j] of edge) { const u = xyz(X, i), q = sub(xyz(X, j), u), L = dot(q, q), s0 = L > 0 ? dot(sub(p, u), q) / L : 0; if (s0 < -1e-3 || s0 > 1 + 1e-3) continue; const s = Math.max(0, Math.min(1, s0)), d = len(sub(p, [0, 1, 2].map(k => u[k] + s * q[k]))); if (d < best - 1e-12) { best = d; a = i; b = j; t = s; } }
    if (a < 0 || best > band * 1.001) continue;
    used.push(n); if (best > 0.25 * band) side++; const o = [0, 1, 2].map(k => (1 - t) * X[3 * a + k] + t * X[3 * b + k]), s = SPIN(sub(p, o));
    for (let d = 0; d < 3; d++) { const l: [number, number][] = []; for (const [m, w] of [[a, 1 - t], [b, t]]) if (w > 1e-12) { l.push([6 * m + d, w]); for (const q of s) if (q[0] === d && q[2] !== 0) l.push([6 * m + q[1], w * q[2]]); } terms.push([6 * n + d, l]); }
  }
  return { terms, nodes: used, rows: side };
}

/** What the component hands to the model builder. Face and reference point in meters. */
export interface CouplingPart { k: 'support'; kind: 'couple'; name: string; type: 'rigid' | 'distributing' | 'shell'; rule: FaceRule; p: V3 | null; /** Shells to join (IDs), and half the width of the band (0 = half the thickness of the shell). */ ids: string[] | null; band: number; summary: string }
export class CouplingError extends Error {}

/** Adds the couplings of a model to the constraints of the solver. */
export function addCouplings(list: FECoupling[], terms: Map<number, Term[]>, fixed: (dof: number) => boolean, moved: (dof: number) => boolean, turned: (node: number) => boolean, where: (node: number) => string): void {
  const owner = new Map<number, string>();
  for (const c of list) for (const [dof, l] of c.terms) {
    const n = Math.floor(dof / 6), at = `node at ${where(n)}`;
    if (owner.has(dof)) throw new CouplingError(`The ${at} belongs to two connections ("${owner.get(dof)}" and "${c.name}"). Pick faces that have no edge in common, or use the distributing type.`);
    if (terms.has(dof)) throw new CouplingError(`The ${at} belongs to the connection "${c.name}" and to a rigid diaphragm. Leave it out of one of them.`);
    if (fixed(dof)) throw new CouplingError(`The ${at} is supported and also follows the connection "${c.name}". ${c.type === 'distributing' ? 'Use a rigid connection to support a face through a reference point.' : 'Support the reference point or the member instead, or pick another face.'}`);
    if (turned(n)) throw new CouplingError(`The ${at} has a support in turned axes and belongs to the connection "${c.name}". That combination is not supported.`);
    for (const [d] of l) { if (moved(d)) throw new CouplingError(`The connection "${c.name}" joins a node with a prescribed movement, at ${where(Math.floor(d / 6))}. That combination is not supported: give the movement to another node.`); if (turned(Math.floor(d / 6))) throw new CouplingError(`The connection "${c.name}" joins a node with a support in turned axes, at ${where(Math.floor(d / 6))}. That combination is not supported.`); }
    owner.set(dof, c.name);
  }
  // A node that follows others must not be followed itself.
  for (const c of list) for (const [, l] of c.terms) for (const [d] of l) if (owner.has(d) || terms.has(d)) throw new CouplingError(`The connection "${c.name}" depends on the node at ${where(Math.floor(d / 6))}, which itself follows ${owner.has(d) ? `the connection "${owner.get(d)}"` : 'a rigid diaphragm'}. Pick faces that have no node in common.`);
  for (const c of list) for (const [dof, l] of c.terms) terms.set(dof, l.map(([d, k]) => ({ d, c: k })));
}
export const solidFacesOf = (solids: FESolid[]): OuterFace[] => outerFaces(solids);
