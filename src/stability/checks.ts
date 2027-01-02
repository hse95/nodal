/**
 * What a linear buckling analysis cannot know about its own result: deflections before buckling that change the geometry, yielding, and the
 * sensitivity of curved shells to imperfections. Every check reads the finished solution and only adds messages; no result changes.
 */
import { FEModel, beamEnds, nodeXYZ } from '../fe/model';
import type { CaseResult, FESystem } from '../fe/system';
import type { Factor, SymCSC } from '../fe/sparse';
import { memberUtilization } from '../fe/post';
import { V3, sub, mul, dot, cross, unit, len, add, v } from '../geom/vec';

/** A mode: displacements of the nodes of the system in solver axes, with supports at rest, and its elastic energy φᵀKφ. */
export interface Mode { value: number; u: Float64Array; D: number }
/** Modes from eigenvectors in the unknowns of the system. */
export const modesOf = (sys: FESystem, K: SymCSC, values: number[], vectors: ArrayLike<number>[]): Mode[] => values.map((value, i) => { const x = Float64Array.from(vectors[i]), y = K.mul(x); let D = 0; for (let j = 0; j < x.length; j++) D += x[j] * y[j]; return { value, u: atRest(sys, x), D }; });
const atRest = (sys: FESystem, x: ArrayLike<number>): Float64Array => { const u = sys.expand(Float64Array.from(x)); for (let i = 0; i < u.length; i++) if (sys.fixed[i] === 1) u[i] = 0; return u; };
/** Estimated limit over the first linear factor below which the user is warned. */
export const LIMIT = 0.9;
/**
 * An estimate of the load at which the structure loses its stiffness, as a share ρ of the first linear factor λ1, when the deflections before buckling are
 * followed one order further. 1 means that they make no difference.
 *
 * The energy of a line element with the elongation e and the chord rotation θ is EA/(2L)·(e + Lθ²/2)². Around the state u = ρ λ1 u1 its terms of third
 * order add to the stiffness of a mode φ (1) 2 EA e_φ θ_u·θ_φ, the effect of the changed direction of the element, which grows with ρ, and (2) N2 L θ_φ², the
 * effect of the axial force N2 = EA (e_2/L + θ_u²/2) of second order, which grows with ρ². Here u2 follows from K u2 = −∂(EA e_u θ_u²/2)/∂u: one more
 * solution with the factor that is there already. Over φᵀKφ they are a and b, and mode i has no stiffness left at the root of 1 − ρ λ1/λi + a ρ + b ρ² = 0.
 * This is the first step of the asymptotic analysis of a nonlinear state before buckling (W. T. Koiter 1945). A shallow truss of two bars has a = −2, b = −1
 * and ρ = 0.303 (its true limit is at 0.192); columns with a central load have a = b = 0. Shells and solids are not looked at.
 */
export function limitShare(sys: FESystem, f: Factor, u1: Float64Array, modes: Mode[]): number {
  const m = sys.model, nb = m.beams.length, l1 = modes[0].value; if (!nb) return 1;
  const glob = (x: Float64Array): Float64Array => { const y = Float64Array.from(x); sys.toGlobalAxes(y); return y; }, u = glob(u1).map(x => x * l1);
  const dir = new Float64Array(3 * nb), L = new Float64Array(nb), EA = new Float64Array(nb);
  m.beams.forEach((b, e) => { const [p, q] = beamEnds(m, b), d = sub(q, p); L[e] = len(d); dir.set([d.x / L[e], d.y / L[e], d.z / L[e]], 3 * e); EA[e] = m.materials[b.mat].E * m.sections[b.sec].A; });
  // Elongation and chord rotation (a vector across the element) from the displacements of the ends; rigid offsets are followed with the rotations of the nodes.
  const part = (x: Float64Array, e: number): number[] => {
    const b = m.beams[e], end = (k: 0 | 1) => { const n = 6 * b.n[k], o = b.off?.[k] ?? [0, 0, 0]; return [x[n] + x[n + 4] * o[2] - x[n + 5] * o[1], x[n + 1] + x[n + 5] * o[0] - x[n + 3] * o[2], x[n + 2] + x[n + 3] * o[1] - x[n + 4] * o[0]]; }, p = end(0), q = end(1), d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], a = dir.subarray(3 * e, 3 * e + 3), s = d[0] * a[0] + d[1] * a[1] + d[2] * a[2];
    return [s, (d[0] - s * a[0]) / L[e], (d[1] - s * a[1]) / L[e], (d[2] - s * a[2]) / L[e]];
  };
  const U = m.beams.map((_, e) => part(u, e)), g = new Float64Array(6 * sys.nn);
  U.forEach(([s, a, b, c], e) => {
    const k = EA[e] / L[e], tt = a * a + b * b + c * c, along = EA[e] * tt / 2, F = [0, 1, 2].map(i => along * dir[3 * e + i] + k * s * [a, b, c][i]);      // the force on the end; the start gets the opposite
    m.beams[e].n.forEach((n, i) => { const sg = i ? 1 : -1, o = m.beams[e].off?.[i] ?? [0, 0, 0], M = [o[1] * F[2] - o[2] * F[1], o[2] * F[0] - o[0] * F[2], o[0] * F[1] - o[1] * F[0]]; for (let d = 0; d < 3; d++) { g[6 * n + d] -= sg * F[d]; g[6 * n + 3 + d] -= sg * M[d]; } });
  });
  sys.toSolverAxes(g); const u2 = glob(atRest(sys, f.solve(sys.gather(g)))), N2 = U.map(([, a, b, c], e) => EA[e] * (part(u2, e)[0] / L[e] + (a * a + b * b + c * c) / 2));
  let least = 1;
  for (const q of modes) {
    const w = glob(q.u); if (!(q.D > 0)) continue; let a1 = 0, b2 = 0;
    for (let e = 0; e < nb; e++) { const [s, a, b, d] = part(w, e), [, A, B, C] = U[e]; a1 += 2 * EA[e] * s * (a * A + b * B + d * C); b2 += N2[e] * L[e] * (a * a + b * b + d * d); }
    const B = a1 / q.D - l1 / q.value, A = b2 / q.D, at = (r: number) => 1 + B * r + A * r * r; for (let r = 0.01; r <= least + 1e-12; r += 0.01) if (at(r) <= 0) { least = r; break; }
  }
  return least;
}
export const NOT_LINEAR = 'The deflections before buckling change the geometry here, as in a shallow arch or truss that snaps through. Linear buckling leaves this out, and the real limit load is lower than the first factor. Use Nonlinear Analysis with Arc Length to find it.';

/** Shell elements that belong to a curved surface: the normal turns by 0.3° to 40° to a neighbor. Flat plates and folds such as the corner of a box do not count. */
export function curvedShells(m: FEModel): Set<number> {
  const out = new Set<number>(), edge = new Map<string, number>(), normal = m.shells.map(s => { const p = s.n.map(n => nodeXYZ(m, n)), k = p.length; return unit(k === 4 ? cross(sub(p[2], p[0]), sub(p[3], p[1])) : cross(sub(p[1], p[0]), sub(p[2], p[0]))); });
  m.shells.forEach((s, e) => s.n.forEach((a, i) => { const b = s.n[(i + 1) % s.n.length], k = a < b ? `${a}_${b}` : `${b}_${a}`, o = edge.get(k); if (o === undefined) { edge.set(k, e); return; } const c = Math.abs(dot(normal[e], normal[o])), t = Math.atan2(len(cross(normal[e], normal[o])), c) * 180 / Math.PI; if (t > 0.3 && t < 40) { out.add(e); out.add(o); } }));
  return out;
}
/** True if all shells lie in one plane. */
export function flatShells(m: FEModel): boolean {
  const p = m.shells.flatMap(s => s.n.map(n => nodeXYZ(m, n))); if (!p.length) return true; const c = mul(p.reduce(add, v()), 1 / p.length), far = Math.max(...p.map(q => len(sub(q, c)))); let n: V3 = v(), a = 0;
  for (const s of m.shells) { const q = s.n.map(i => nodeXYZ(m, i)), w = cross(sub(q[1], q[0]), sub(q[2], q[0])); if (len(w) > a) { a = len(w); n = unit(w); } }
  return p.every(q => Math.abs(dot(sub(q, c), n)) < 1e-4 * far);
}
export const IMPERFECT = 'Curved shells in compression govern the first mode. Real ones buckle far below this classical load, because small deviations from the perfect shape matter. A knockdown factor from a design rule or from tests is needed; none is included here.';
/** Share of the work of the stresses before buckling in the first mode that is done in curved shells. */
function curvedShare(sys: FESystem, axial: ArrayLike<number>, ref: CaseResult, q: Mode): number {
  const m = sys.model, curved = curvedShells(m); if (!curved.size) return 0; const nb = m.beams.length; let all = 0, part = 0;
  for (let e = 0; e < nb + m.shells.length; e++) { const G = sys.elementKg(e, axial, ref.shellS); if (!G) continue; const d = sys.elementDofs(e).map(i => q.u[i]); let w = 0; for (let i = 0; i < d.length; i++) for (let j = 0; j < d.length; j++) w += d[i] * G[i][j] * d[j]; w = Math.max(0, -w); all += w; if (e >= nb && curved.has(e - nb)) part += w; }
  return all > 0 ? part / all : 0;
}
/** The load factor at which a line element first reaches the strength of its material, by the elastic stress from axial force and bending. */
export function firstYield(m: FEModel, ref: CaseResult): { factor: number; id: string } | null {
  let most = 0, at = -1; m.beams.forEach((_, e) => { const q = memberUtilization(m, ref, e, 4).util; if (q > most) { most = q; at = e; } });
  return most > 0 ? { factor: 1 / most, id: m.beams[at].id } : null;
}
/**
 * True where a member bends about its weaker axis, or about one of two equal axes. Then the other plane is not softer, and the member does not leave the plane
 * of bending: lateral-torsional buckling does not occur. Linear theory still has a factor, because it leaves out the curvature before buckling. That curvature
 * multiplies the critical uniform moment of a doubly symmetric member by about 1/√(1 − I2/I1), with I1 for the axis of bending (Trahair 1993): no finite value is left for I1 ≤ I2.
 */
export const bendsWeakly = (s: { Iy: number; Iz: number; Iyz?: number }, My: number, Mz: number): boolean => !s.Iyz && (Math.abs(Mz) < 0.05 * Math.abs(My) ? s.Iy <= s.Iz * (1 + 1e-6) : Math.abs(My) < 0.05 * Math.abs(Mz) && s.Iz <= s.Iy * (1 + 1e-6));
export const WEAK_KIND = 'twist in bending about the weaker axis';
export const weakText = (who: string, factor: number): string => `Lateral-torsional buckling does not occur in ${who}: it bends about its weaker axis, or its two axes are equal. The factor ${Number(factor.toPrecision(4))} comes from linear theory, which leaves out the deflection before buckling. It is not a limit; yielding normally governs.`;
/** All checks after a buckling analysis. `u1` are the displacements of the reference load in solver axes. */
export function afterBuckling(sys: FESystem, f: Factor, u1: Float64Array, axial: ArrayLike<number>, ref: CaseResult, modes: Mode[]): { messages: string[]; notes: string[] } {
  const messages: string[] = [], notes: string[] = [], first = modes[0].value, y = firstYield(sys.model, ref), share = limitShare(sys, f, u1, modes);
  // Trusses of bars have factors far above yielding, at which every deflection is large: there the remark about yielding says what matters.
  if (share < LIMIT && !(y && y.factor < 0.5 * share * first)) messages.push(NOT_LINEAR);
  if (curvedShare(sys, axial, ref, modes[0]) > 0.5) messages.push(IMPERFECT);
  if (y && first > y.factor * (1 + 1e-9)) notes.push(`Yielding comes first: "${y.id}" reaches the strength of its material at a load factor of ${y.factor.toPrecision(4)}, and the first buckling factor is ${first.toPrecision(4)}. The elastic critical load is not reached.`);
  return { messages, notes };
}
