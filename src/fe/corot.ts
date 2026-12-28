/**
 * Co-rotational 3D frame element for large displacements and rotations (small strains).
 *
 * The element's rigid-body motion is followed exactly by a frame that moves with it (the "co-rotated" frame);
 * relative to that frame the deformations are small and the ordinary linear beam stiffness applies. The local
 * deformations are 7 numbers: the change of length ū and the rotation vectors θ̄₁, θ̄₂ of the two end triads
 * relative to the co-rotated frame. Formulation after C. Pacoste and A. Eriksson, "Beam elements in instability
 * problems", CMAME 144 (1997), and J.-M. Battini and C. Pacoste, "Co-rotational beam elements with warping
 * effects in instability problems", CMAME 191 (2002), with the co-rotated frame of M. A. Crisfield (1990):
 *
 *   r₁ = (p₂ − p₁)/lₙ,   q = (q₁ + q₂)/2 with qᵢ = Tᵢ e₂,   r₃ = r₁×q/|r₁×q|,   r₂ = r₃×r₁,   Rr = [r₁ r₂ r₃]
 *   ū = lₙ − l₀,   θ̄ᵢ = log(Rrᵀ Tᵢ),   Tᵢ = Rᵢ R₀   (Rᵢ nodal rotation, R₀ initial member axes)
 *
 * Strain energy U = ½ pᵀ K p with p = [ū, θ̄₁, θ̄₂] and K the linear beam stiffness (Euler–Bernoulli or
 * Timoshenko, with rotational end releases condensed out). The internal force is the exact gradient of U with
 * respect to nodal translations and spins (derived in the theory manual, section 8.2); the tangent is the
 * derivative of that force, taken by central differences and made symmetric. Rigid end offsets rotate with
 * their nodes.
 */
import type { Mat } from './beam';

export type M3 = number[];          // 3x3 row-major
const I3: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const mm = (a: M3, b: M3): M3 => { const c = new Array<number>(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) c[3 * i + j] = a[3 * i] * b[j] + a[3 * i + 1] * b[3 + j] + a[3 * i + 2] * b[6 + j]; return c; };
export const mtm = (a: M3, b: M3): M3 => { const c = new Array<number>(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) c[3 * i + j] = a[i] * b[j] + a[3 + i] * b[3 + j] + a[6 + i] * b[6 + j]; return c; };   // aᵀ b
const mv = (a: M3, x: number[]): number[] => [a[0] * x[0] + a[1] * x[1] + a[2] * x[2], a[3] * x[0] + a[4] * x[1] + a[5] * x[2], a[6] * x[0] + a[7] * x[1] + a[8] * x[2]];
const mtv = (a: M3, x: number[]): number[] => [a[0] * x[0] + a[3] * x[1] + a[6] * x[2], a[1] * x[0] + a[4] * x[1] + a[7] * x[2], a[2] * x[0] + a[5] * x[1] + a[8] * x[2]];
const cross = (a: number[], b: number[]): number[] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm3 = (a: number[]) => Math.hypot(a[0], a[1], a[2]);
const skew = (w: number[]): M3 => [0, -w[2], w[1], w[2], 0, -w[0], -w[1], w[0], 0];

/** Rotation matrix of the rotation vector w (Rodrigues). */
export function expSO3(w: number[]): M3 {
  const t = norm3(w);
  if (t < 1e-12) { const S = skew(w); return I3.map((x, i) => x + S[i]); }
  const a = Math.sin(t) / t, b = (1 - Math.cos(t)) / (t * t), S = skew(w), S2 = mm(S, S);
  return I3.map((x, i) => x + a * S[i] + b * S2[i]);
}
/** Rotation vector of a rotation matrix (angle in [0, π]). */
export function logSO3(R: M3): number[] {
  const c = Math.min(1, Math.max(-1, (R[0] + R[4] + R[8] - 1) / 2)), t = Math.acos(c);
  const v = [R[7] - R[5], R[2] - R[6], R[3] - R[1]];
  if (t < 1e-6) return v.map(x => x / 2 * (1 + t * t / 6));
  if (Math.PI - t > 1e-3) { const k = t / (2 * Math.sin(t)); return v.map(x => x * k); }
  // Near π the skew part is small: take the axis from the symmetric part, R + Rᵀ = 2 cos t I + 2 (1 − cos t) a aᵀ,
  // and its sign from the skew part.
  const d = [R[0], R[4], R[8]], i = d[0] >= d[1] && d[0] >= d[2] ? 0 : d[1] >= d[2] ? 1 : 2, oc = 1 - c;
  const a = new Array<number>(3);
  a[i] = Math.sqrt(Math.max(0, (d[i] - c) / oc));
  for (let j = 0; j < 3; j++) if (j !== i) a[j] = (R[3 * i + j] + R[3 * j + i]) / (2 * oc * a[i]);
  if (a[0] * v[0] + a[1] * v[1] + a[2] * v[2] < 0) for (let j = 0; j < 3; j++) a[j] = -a[j];
  const na = norm3(a);
  return a.map(x => x / na * t);
}
/** Inverse of the left Jacobian of SO(3): δθ = J⁻¹(θ) δφ for a spin δφ of exp(θ). */
function invJl(th: number[]): M3 {
  const t = norm3(th), S = skew(th), S2 = mm(S, S);
  const c = t < 1e-4 ? 1 / 12 + t * t / 720 : 1 / (t * t) - (1 + Math.cos(t)) / (2 * t * Math.sin(t));
  return I3.map((x, i) => x - 0.5 * S[i] + c * S2[i]);
}

export interface CorotElement {
  /** Nodes of the element. */
  n: [number, number];
  /** Initial member axes as columns (R₀), rigid end offsets in global axes, and the initial length between the ends. */
  R0: M3; off: [number[], number[]]; l0: number;
  /** 7x7 local stiffness for [ū, θ̄₁, θ̄₂], with released rotations condensed out. */
  K7: Mat;
}
export interface CorotState {
  /** Local deformations [ū, θ̄₁x, θ̄₁y, θ̄₁z, θ̄₂x, θ̄₂y, θ̄₂z]. */
  p: number[];
  /** Local generalized forces K7 p: [N, M₁, M₂] (about the co-rotated axes). */
  s: number[];
  energy: number;
  /** Nodal forces and moments in global axes, conjugate to translations and spins: [F₁, M₁, F₂, M₂]. */
  f: number[];
}

/**
 * Local deformations, energy and global nodal forces at the configuration x₁, x₂ (positions), R₁, R₂ (nodal rotations).
 * `law` replaces the elastic stiffness: it returns the forces [N, M₁, M₂] for the deformations p (fiber elements); the energy is then not meaningful.
 */
export function corotForces(el: CorotElement, x1: number[], x2: number[], R1: M3, R2: M3, law?: (p: number[]) => number[]): CorotState {
  const o1 = mv(R1, el.off[0]), o2 = mv(R2, el.off[1]);
  const p1 = [x1[0] + o1[0], x1[1] + o1[1], x1[2] + o1[2]], p2 = [x2[0] + o2[0], x2[1] + o2[1], x2[2] + o2[2]];
  const d = [p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]], ln = norm3(d), r1 = d.map(x => x / ln);
  const T1 = mm(R1, el.R0), T2 = mm(R2, el.R0);
  const q1 = [T1[1], T1[4], T1[7]], q2 = [T2[1], T2[4], T2[7]], q = [(q1[0] + q2[0]) / 2, (q1[1] + q2[1]) / 2, (q1[2] + q2[2]) / 2];
  const r3u = cross(r1, q), r3n = norm3(r3u);
  if (!(r3n > 1e-12)) throw new Error('A frame member has rotated so far that its local axes cannot be followed (its section turned 90 degrees about the member relative to its length direction).');
  const r3 = r3u.map(x => x / r3n), r2 = cross(r3, r1);
  const Rr: M3 = [r1[0], r2[0], r3[0], r1[1], r2[1], r3[1], r1[2], r2[2], r3[2]];      // columns r1, r2, r3
  const th1 = logSO3(mtm(Rr, T1)), th2 = logSO3(mtm(Rr, T2));
  const p = [ln - el.l0, ...th1, ...th2];
  const s = law ? law(p) : el.K7.map(row => row.reduce((acc, k, j) => acc + k * p[j], 0));
  let energy = 0; for (let i = 0; i < 7; i++) energy += 0.5 * p[i] * s[i];
  // Moments conjugate to the local spins: m̃ᵢ = J⁻ᵀ(θ̄ᵢ) mᵢ.
  const J1 = invJl(th1), J2 = invJl(th2);
  const m1 = mtv(J1, [s[1], s[2], s[3]]), m2 = mtv(J2, [s[4], s[5], s[6]]);
  // Local components of q, q₁, q₂ for the spin of the co-rotated frame.
  const ql = mtv(Rr, q), q1l = mtv(Rr, q1), q2l = mtv(Rr, q2);
  const eta = ql[0] / ql[1], e11 = q1l[0] / ql[1], e12 = q1l[1] / ql[1], e21 = q2l[0] / ql[1], e22 = q2l[1] / ql[1];
  const ms = [m1[0] + m2[0], m1[1] + m2[1], m1[2] + m2[2]];
  // f_local = N r + [0, m̃₁, 0, m̃₂] − G (m̃₁ + m̃₂); the rows of Gᵀ give the spin of the co-rotated frame.
  const fl = new Array<number>(12).fill(0);
  fl[0] = -s[0]; fl[6] = s[0];
  for (let k = 0; k < 3; k++) { fl[3 + k] += m1[k]; fl[9 + k] += m2[k]; }
  // ω₁ = η(δz₁ − δz₂)/lₙ + (η₁₂ δw₁ₓ − η₁₁ δw₁ᵧ + η₂₂ δw₂ₓ − η₂₁ δw₂ᵧ)/2;  ω₂ = (δz₁ − δz₂)/lₙ;  ω₃ = (δy₂ − δy₁)/lₙ
  fl[2] -= ms[0] * eta / ln + ms[1] / ln; fl[8] += ms[0] * eta / ln + ms[1] / ln;
  fl[3] -= ms[0] * e12 / 2; fl[4] += ms[0] * e11 / 2; fl[9] -= ms[0] * e22 / 2; fl[10] += ms[0] * e21 / 2;
  fl[1] += ms[2] / ln; fl[7] -= ms[2] / ln;
  // Global components at the member ends, then moved to the nodes through the rigid offsets.
  const fe = [0, 1, 2, 3].map(b => mv(Rr, fl.slice(3 * b, 3 * b + 3)));
  const mn1 = cross(o1, fe[0]), mn2 = cross(o2, fe[2]);
  const f = [...fe[0], fe[1][0] + mn1[0], fe[1][1] + mn1[1], fe[1][2] + mn1[2], ...fe[2], fe[3][0] + mn2[0], fe[3][1] + mn2[1], fe[3][2] + mn2[2]];
  return { p, s, energy, f };
}

/** Tangent stiffness (12x12, global, symmetric part) by central differences of the nodal forces in translations and spins. */
export function corotTangent(el: CorotElement, x1: number[], x2: number[], R1: M3, R2: M3): Mat {
  const K: Mat = Array.from({ length: 12 }, () => new Array<number>(12).fill(0));
  const ht = 1e-7 * Math.max(el.l0, 1e-3), hr = 1e-7;
  for (let c = 0; c < 12; c++) {
    const node = c < 6 ? 0 : 1, comp = c % 6, rot = comp >= 3, h = rot ? hr : ht;
    const cols: number[][] = [];
    for (const sgn of [1, -1]) {
      let y1 = x1, y2 = x2, S1 = R1, S2 = R2;
      if (!rot) { const y = [...(node ? x2 : x1)]; y[comp] += sgn * h; if (node) y2 = y; else y1 = y; }
      else { const w = [0, 0, 0]; w[comp - 3] = sgn * h; const E = expSO3(w); if (node) S2 = mm(E, R2); else S1 = mm(E, R1); }
      cols.push(corotForces(el, y1, y2, S1, S2).f);
    }
    for (let r = 0; r < 12; r++) K[r][c] = (cols[0][r] - cols[1][r]) / (2 * h);
  }
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) { const a = (K[i][j] + K[j][i]) / 2; K[i][j] = a; K[j][i] = a; }
  return K;
}

/** The 7x7 local stiffness from the 12x12 linear one (transverse end displacements are zero in the co-rotated frame). */
export function localK7(k12: Mat, released: number[]): Mat {
  const idx = [6, 3, 4, 5, 9, 10, 11];
  let K = idx.map(i => idx.map(j => k12[i][j]));
  // Released end rotations carry no moment: condense them out (and leave their rows and columns zero).
  const rel = released.map(r => idx.indexOf(r)).filter(i => i > 0);
  for (const r of rel) {
    const krr = K[r][r];
    if (Math.abs(krr) < 1e-300) continue;
    K = K.map((row, i) => row.map((x, j) => x - K[i][r] * K[r][j] / krr));
    for (let i = 0; i < 7; i++) { K[i][r] = 0; K[r][i] = 0; }
  }
  return K;
}
export { I3 };
