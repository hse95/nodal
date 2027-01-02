/**
 * Thin-walled beam element with warping: seven freedoms per node, the usual six and the rate of twist χ = dφ/dx.
 *
 * Kinematics (Vlasov): the cross-section keeps its shape. v and w are the displacements of the shear center along y and z, φ is the
 * twist about x; a point (y, z) moves by v − (z − zs)φ and w + (y − ys)φ and, to second order, by −(y − ys)φ²/2 and −(z − zs)φ²/2.
 * With the stresses of the state before buckling, the second-order part of the potential energy is
 *
 *   ½∫ [ N(v'² + w'²) + 2 N zs v'φ' − 2 N ys w'φ' + K φ'² − 2 My v''φ + 2 Mz w''φ + T(w'v'' − v'w'') ] dx
 *   + ½∫ [ qy (yq − ys) + qz (zq − zs) ] φ² dx,      K = ∫σ r² dA = N r0² + a Py + b Pz,
 *
 * with σ = N/A + a y + b z, ∫σ z dA = −My and ∫σ y dA = −Mz (moments in the signs of the member diagrams), r the distance from
 * the shear center and (yq, zq) the point where a distributed load acts. The shear stresses do no work on the second-order
 * shear strains, which vanish for these kinematics. v, w and φ are interpolated with cubics.
 *
 * Sources: V. Z. Vlasov (1961); R. S. Barsoum and R. H. Gallagher, Finite element analysis of torsional and torsional–flexural
 * stability problems, Int. J. Numer. Meth. Eng. 2 (1970) 335–352; N. S. Trahair (1993), chapter 17. For the rotations at the joints
 * of a space frame: J. H. Argyris, O. Hilpert, G. A. Malejannakis and D. W. Scharpf, On the geometrical stiffness of a beam in
 * space, Comput. Meth. Appl. Mech. Eng. 20 (1979) 105–131; Y. B. Yang and S. R. Kuo, Theory and Analysis of Nonlinear Framed
 * Structures (1994). The equations were derived again for this file; no program was used.
 */
import type { Mat } from '../fe/beam';
import { zeros } from '../fe/beam';
import type { ThinWalled } from './thinwall';

/** Order of the freedoms of `buckling matrices`: v, v', w, w', φ, φ' at the start, then at the end. */
export const ND = 6;
export interface Resultants { N: number; My: number; Mz: number; T: number }
const G5 = [-0.9061798459386640, -0.5384693101056831, 0, 0.5384693101056831, 0.9061798459386640], W5 = [0.2369268850561891, 0.4786286704993665, 0.5688888888888889, 0.4786286704993665, 0.2369268850561891];
/** Cubic shape functions and their first two derivatives at t = x/L for [value, slope] at both ends. */
export function cubic(t: number, L: number): [number[], number[], number[]] {
  return [[1 - 3 * t * t + 2 * t ** 3, L * (t - 2 * t * t + t ** 3), 3 * t * t - 2 * t ** 3, L * (t ** 3 - t * t)],
    [(6 * t * t - 6 * t) / L, 1 - 4 * t + 3 * t * t, (6 * t - 6 * t * t) / L, 3 * t * t - 2 * t],
    [(12 * t - 6) / L ** 2, (6 * t - 4) / L, (6 - 12 * t) / L ** 2, (6 * t - 2) / L]];
}
/** Elastic stiffness for bending about both axes (with the product of inertia), uniform torsion and warping. No shear deformation. */
export function elasticK(E: number, G: number, s: ThinWalled, L: number): Mat {
  const k = zeros(12), a = E / L ** 3, B = [[12, 6 * L, -12, 6 * L], [6 * L, 4 * L * L, -6 * L, 2 * L * L], [-12, -6 * L, 12, -6 * L], [6 * L, 2 * L * L, -6 * L, 4 * L * L]], t = torsionK(E, G, s.J, s.Cw, L), at = (d: number, i: number) => (i < 2 ? d + i : 6 + d + i - 2);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const b = a * B[i][j]; k[at(0, i)][at(0, j)] += s.Iz * b; k[at(2, i)][at(2, j)] += s.Iy * b; k[at(0, i)][at(2, j)] += s.Iyz * b; k[at(2, i)][at(0, j)] += s.Iyz * b; k[at(4, i)][at(4, j)] += t[i][j]; }
  return k;
}
/** Torsion for [φ, φ'] at both ends: GJ∫φ'² + ECw∫φ''² with a cubic φ. */
export function torsionK(E: number, G: number, J: number, Cw: number, L: number): Mat {
  const g = G * J / (30 * L), w = E * Cw / L ** 3;
  return [[36 * g + 12 * w, 3 * L * g + 6 * L * w, -36 * g - 12 * w, 3 * L * g + 6 * L * w], [3 * L * g + 6 * L * w, 4 * L * L * (g + w), -3 * L * g - 6 * L * w, -L * L * g + 2 * L * L * w], [-36 * g - 12 * w, -3 * L * g - 6 * L * w, 36 * g + 12 * w, -3 * L * g - 6 * L * w], [3 * L * g + 6 * L * w, -L * L * g + 2 * L * L * w, -3 * L * g - 6 * L * w, 4 * L * L * (g + w)]];
}
/** Wagner's K = ∫σ r² dA. */
export function wagnerK(s: ThinWalled, r: Resultants): number {
  const D = s.Iy * s.Iz - s.Iyz * s.Iyz, a = (-r.Mz * s.Iy + r.My * s.Iyz) / D, b = (-r.My * s.Iz + r.Mz * s.Iyz) / D;
  return r.N * s.r02 + a * s.Py + b * s.Pz;
}
/**
 * Geometric stiffness of an element from the resultants along it (`at(x)`, moments about the centroid, signs of the member diagrams) and the
 * distributed load with its point of application: `lift(x)` = qy (yq − ys) + qz (zq − zs).
 */
export function geometricK(s: ThinWalled, L: number, at: (x: number) => Resultants, lift?: (x: number) => number): Mat {
  const k = zeros(12), iv = [0, 1, 6, 7], iw = [2, 3, 8, 9], ip = [4, 5, 10, 11];
  for (let g = 0; g < 5; g++) {
    const t = (1 + G5[g]) / 2, x = t * L, c = W5[g] * L / 2, r = at(x), K = wagnerK(s, r), [n, d, dd] = cubic(t, L), q = lift?.(x) ?? 0;
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      const dij = c * d[i] * d[j], add = (a: number, b: number, v: number) => { k[a][b] += v; k[b][a] += v; };
      k[iv[i]][iv[j]] += r.N * dij; k[iw[i]][iw[j]] += r.N * dij; k[ip[i]][ip[j]] += K * dij + c * q * n[i] * n[j];
      add(iv[i], ip[j], r.N * s.zs * dij - c * r.My * dd[i] * n[j]);
      add(iw[i], ip[j], -r.N * s.ys * dij + c * r.Mz * dd[i] * n[j]);
      if (r.T) add(iv[i], iw[j], c * r.T / 2 * (dd[i] * d[j] - d[i] * dd[j]));
    }
  }
  return k;
}
/**
 * Takes the matrices of an element from [v, v', w, w', φ, χ] of the shear center to the seven freedoms [u, v, w, θx, θy, θz, χ] of
 * nodes at the centroid: v_s = v − zs θx, w_s = w + ys θx, v' = θz, w' = −θy. Order: six at the start, six at the end, χ at the start and the end.
 */
export function toCentroid(k: Mat, s: ThinWalled): Mat {
  const T = zeros(12, 14);
  for (const e of [0, 1]) { const o = 6 * e; T[o][o + 1] = 1; T[o][o + 3] = -s.zs; T[o + 1][o + 5] = 1; T[o + 2][o + 2] = 1; T[o + 2][o + 3] = s.ys; T[o + 3][o + 4] = -1; T[o + 4][o + 3] = 1; T[o + 5][12 + e] = 1; }
  const out = zeros(14), kT = zeros(12, 14);
  for (let i = 0; i < 12; i++) for (let l = 0; l < 12; l++) { const a = k[i][l]; if (a) for (let j = 0; j < 14; j++) kT[i][j] += a * T[l][j]; }
  for (let l = 0; l < 12; l++) for (let i = 0; i < 14; i++) { const a = T[l][i]; if (a) for (let j = 0; j < 14; j++) out[i][j] += a * kT[l][j]; }
  return out;
}
/**
 * Terms at the ends of a frame element, added to the geometric stiffness of `toCentroid` (14 × 14). The joints turn by a rotation vector θ. To
 * second order the slopes of the element are v' = θz + θxθy/2 and −w' = θy − θxθz/2, and the shear center moves by −(ys, zs)φ²/2
 * from its place beside the node; the end forces `q` on the element (local: N, Vy, Vz, T, My, Mz at the start, then at the end, as beamQ) do work on
 * both. In a straight line of elements these terms cancel; at a corner they keep the joint in equilibrium in its turned position.
 */
export function addEnds(kg: Mat, q: ArrayLike<number>, s: ThinWalled): void {
  for (const e of [0, 1]) {
    const o = 6 * e, add = (i: number, j: number, v: number) => { kg[o + i][o + j] += v; kg[o + j][o + i] += v; };
    kg[o + 3][o + 3] -= q[o + 1] * s.ys + q[o + 2] * s.zs;
    add(3, 4, q[o + 5] / 2); add(3, 5, -q[o + 4] / 2);
  }
}
