/**
 * Two-node links in their own axes (x from a to b). The deformation in the six directions is
 *   d = D q,   q = [ua, ra, ub, rb] in link axes,
 * with the shear deformations measured at mid-length, so that a shear force V is balanced by end moments V L / 2 and the
 * link is in equilibrium:
 *   dx = uxb − uxa,  dy = uyb − uya − L/2 (rza + rzb),  dz = uzb − uza + L/2 (rya + ryb),  rotations: rb − ra.
 * The force is f = law(d, d') per direction and the end forces are D^T f.
 */
import type { FELink, FEModel, LinkLaw } from './model';
import type { Mat } from './beam';

export function linkDeformation(L: number): Mat {
  const D: Mat = Array.from({ length: 6 }, () => new Array<number>(12).fill(0));
  for (let i = 0; i < 6; i++) { D[i][i] = -1; D[i][6 + i] = 1; }
  D[1][5] = -L / 2; D[1][11] = -L / 2; D[2][4] = L / 2; D[2][10] = L / 2;
  return D;
}
export const linkLength = (m: FEModel, l: FELink): number => Math.hypot(...[0, 1, 2].map(i => m.nodes[3 * l.n[1] + i] - m.nodes[3 * l.n[0] + i]));
/**
 * Stiffness used by linear analyses. Gaps, hooks and viscous dampers in series with a spring carry no force in a linear
 * analysis (0); a friction pendulum uses W/R only in nonlinear analysis, and its sticking stiffness k here.
 */
export function initialStiffness(l: LinkLaw | null): number {
  if (!l) return 0;
  switch (l.t) {
    case 'linear': case 'bilinear': case 'boucwen': case 'friction': return l.k;
    default: return 0;
  }
}
/** 12 x 12 stiffness in link axes for given direction stiffnesses. */
export function linkStiffness(k: number[], L: number): Mat {
  const D = linkDeformation(L), K: Mat = Array.from({ length: 12 }, () => new Array<number>(12).fill(0));
  for (let d = 0; d < 6; d++) if (k[d] !== 0) for (let i = 0; i < 12; i++) if (D[d][i] !== 0) for (let j = 0; j < 12; j++) K[i][j] += D[d][i] * k[d] * D[d][j];
  return K;
}
