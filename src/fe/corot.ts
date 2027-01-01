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
 * respect to nodal translations and spins (derived in the theory manual, section 8.1); the tangent is the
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
const norm3 = (a: ArrayLike<number>) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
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

// Work space of corotForces: it runs hundreds of thousands of times in a large-displacement analysis, 24 times for one
// element tangent, so it makes no temporary arrays.
const T1 = new Float64Array(9), T2 = new Float64Array(9), Rr = new Float64Array(9), Q = new Float64Array(9), P7 = new Float64Array(7), S7 = new Float64Array(7), M1 = new Float64Array(3), M2 = new Float64Array(3), FL = new Float64Array(12), FO = new Float64Array(12);
type Vec = ArrayLike<number>;
const mulTo = (c: Float64Array, a: Vec, b: Vec): void => { for (let i = 0; i < 9; i += 3) { const x = a[i], y = a[i + 1], z = a[i + 2]; c[i] = x * b[0] + y * b[3] + z * b[6]; c[i + 1] = x * b[1] + y * b[4] + z * b[7]; c[i + 2] = x * b[2] + y * b[5] + z * b[8]; } };
/** c = aᵀ b */
const tmulTo = (c: Float64Array, a: Vec, b: Vec): void => { for (let i = 0; i < 3; i++) { const x = a[i], y = a[3 + i], z = a[6 + i]; c[3 * i] = x * b[0] + y * b[3] + z * b[6]; c[3 * i + 1] = x * b[1] + y * b[4] + z * b[7]; c[3 * i + 2] = x * b[2] + y * b[5] + z * b[8]; } };
/** The rotation vector of Q into P7 from `at` on. */
function logTo(at: number): void {
  const c = Math.min(1, Math.max(-1, (Q[0] + Q[4] + Q[8] - 1) / 2)), t = Math.acos(c);
  let k: number;
  if (t < 1e-6) k = 0.5 * (1 + t * t / 6); else if (Math.PI - t > 1e-3) k = t / (2 * Math.sin(t)); else { const v = logSO3(Array.from(Q)); P7[at] = v[0]; P7[at + 1] = v[1]; P7[at + 2] = v[2]; return; }
  P7[at] = (Q[7] - Q[5]) * k; P7[at + 1] = (Q[2] - Q[6]) * k; P7[at + 2] = (Q[3] - Q[1]) * k;
}
/** Moment conjugate to the local spin, m̃ = J⁻ᵀ(θ) m, with J the left Jacobian of SO(3): J⁻¹ = 1 − ½[θ] + c[θ]². */
function spinMoment(o: Float64Array, at: number): void {
  const x = P7[at], y = P7[at + 1], z = P7[at + 2], a = S7[at], b = S7[at + 1], d = S7[at + 2], tt = x * x + y * y + z * z, t = Math.sqrt(tt);
  const c = t < 1e-4 ? 1 / 12 + tt / 720 : 1 / tt - (1 + Math.cos(t)) / (2 * t * Math.sin(t)), w = x * a + y * b + z * d;
  // [θ]ᵀ = −[θ], so the transpose turns −½ θ×m into +½ θ×m; [θ]² m = θ (θ·m) − m θ·θ.
  o[0] = a + 0.5 * (y * d - z * b) + c * (x * w - a * tt); o[1] = b + 0.5 * (z * a - x * d) + c * (y * w - b * tt); o[2] = d + 0.5 * (x * b - y * a) + c * (z * w - d * tt);
}
/**
 * Deformations into P7, local forces into S7 and nodal forces into FO, at the configuration x₁, x₂ (positions), R₁, R₂
 * (nodal rotations).
 */
function evaluate(el: CorotElement, x1: Vec, x2: Vec, R1: Vec, R2: Vec, law?: (p: number[]) => number[]): void {
  const [a, b] = el.off, z1 = a[0] === 0 && a[1] === 0 && a[2] === 0, z2 = b[0] === 0 && b[1] === 0 && b[2] === 0;
  const ax = z1 ? 0 : R1[0] * a[0] + R1[1] * a[1] + R1[2] * a[2], ay = z1 ? 0 : R1[3] * a[0] + R1[4] * a[1] + R1[5] * a[2], az = z1 ? 0 : R1[6] * a[0] + R1[7] * a[1] + R1[8] * a[2];
  const bx = z2 ? 0 : R2[0] * b[0] + R2[1] * b[1] + R2[2] * b[2], by = z2 ? 0 : R2[3] * b[0] + R2[4] * b[1] + R2[5] * b[2], bz = z2 ? 0 : R2[6] * b[0] + R2[7] * b[1] + R2[8] * b[2];
  const dx = x2[0] + bx - (x1[0] + ax), dy = x2[1] + by - (x1[1] + ay), dz = x2[2] + bz - (x1[2] + az), ln = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const rx = dx / ln, ry = dy / ln, rz = dz / ln;
  mulTo(T1, R1, el.R0); mulTo(T2, R2, el.R0);
  const qx = (T1[1] + T2[1]) / 2, qy = (T1[4] + T2[4]) / 2, qz = (T1[7] + T2[7]) / 2;
  let ux = ry * qz - rz * qy, uy = rz * qx - rx * qz, uz = rx * qy - ry * qx; const un = Math.sqrt(ux * ux + uy * uy + uz * uz);
  if (!(un > 1e-12)) throw new Error('A frame member has rotated so far that its local axes cannot be followed (its section turned 90 degrees about the member relative to its length direction).');
  ux /= un; uy /= un; uz /= un;
  const vx = uy * rz - uz * ry, vy = uz * rx - ux * rz, vz = ux * ry - uy * rx;
  Rr[0] = rx; Rr[1] = vx; Rr[2] = ux; Rr[3] = ry; Rr[4] = vy; Rr[5] = uy; Rr[6] = rz; Rr[7] = vz; Rr[8] = uz;      // columns r1, r2, r3
  P7[0] = ln - el.l0; tmulTo(Q, Rr, T1); logTo(1); tmulTo(Q, Rr, T2); logTo(4);
  if (law) { const s = law(Array.from(P7)); for (let i = 0; i < 7; i++) S7[i] = s[i]; }
  else for (let i = 0; i < 7; i++) { const k = el.K7[i]; S7[i] = k[0] * P7[0] + k[1] * P7[1] + k[2] * P7[2] + k[3] * P7[3] + k[4] * P7[4] + k[5] * P7[5] + k[6] * P7[6]; }
  spinMoment(M1, 1); spinMoment(M2, 4);
  // Local components of q, q₁, q₂ for the spin of the co-rotated frame.
  const l0 = rx * qx + ry * qy + rz * qz, l1 = vx * qx + vy * qy + vz * qz, eta = l0 / l1;
  const e11 = (rx * T1[1] + ry * T1[4] + rz * T1[7]) / l1, e12 = (vx * T1[1] + vy * T1[4] + vz * T1[7]) / l1, e21 = (rx * T2[1] + ry * T2[4] + rz * T2[7]) / l1, e22 = (vx * T2[1] + vy * T2[4] + vz * T2[7]) / l1;
  const m0 = M1[0] + M2[0], m1 = M1[1] + M2[1], m2 = M1[2] + M2[2], f2 = m0 * eta / ln + m1 / ln, f1 = m2 / ln;
  // f_local = N r + [0, m̃₁, 0, m̃₂] − G (m̃₁ + m̃₂); the rows of Gᵀ give the spin of the co-rotated frame.
  // ω₁ = η(δz₁ − δz₂)/lₙ + (η₁₂ δw₁ₓ − η₁₁ δw₁ᵧ + η₂₂ δw₂ₓ − η₂₁ δw₂ᵧ)/2;  ω₂ = (δz₁ − δz₂)/lₙ;  ω₃ = (δy₂ − δy₁)/lₙ
  FL[0] = -S7[0]; FL[1] = f1; FL[2] = -f2; FL[3] = M1[0] - m0 * e12 / 2; FL[4] = M1[1] + m0 * e11 / 2; FL[5] = M1[2];
  FL[6] = S7[0]; FL[7] = -f1; FL[8] = f2; FL[9] = M2[0] - m0 * e22 / 2; FL[10] = M2[1] + m0 * e21 / 2; FL[11] = M2[2];
  // Global components at the member ends, then moved to the nodes through the rigid offsets.
  for (let g = 0; g < 12; g += 3) { const u = FL[g], v = FL[g + 1], w = FL[g + 2]; FO[g] = rx * u + vx * v + ux * w; FO[g + 1] = ry * u + vy * v + uy * w; FO[g + 2] = rz * u + vz * v + uz * w; }
  if (!z1) { FO[3] += ay * FO[2] - az * FO[1]; FO[4] += az * FO[0] - ax * FO[2]; FO[5] += ax * FO[1] - ay * FO[0]; }
  if (!z2) { FO[9] += by * FO[8] - bz * FO[7]; FO[10] += bz * FO[6] - bx * FO[8]; FO[11] += bx * FO[7] - by * FO[6]; }
}
/**
 * Local deformations, energy and global nodal forces at the configuration x₁, x₂ (positions), R₁, R₂ (nodal rotations).
 * `law` replaces the elastic stiffness: it returns the forces [N, M₁, M₂] for the deformations p (fiber elements); the energy is then not meaningful.
 */
export function corotForces(el: CorotElement, x1: number[], x2: number[], R1: M3, R2: M3, law?: (p: number[]) => number[]): CorotState {
  evaluate(el, x1, x2, R1, R2, law);
  let energy = 0; for (let i = 0; i < 7; i++) energy += 0.5 * P7[i] * S7[i];
  return { p: Array.from(P7), s: Array.from(S7), energy, f: Array.from(FO) };
}

// Small rotations ±h about each global axis, once for all; the turned rotation of a node is E R.
const HR = 1e-7, TURNS = [0, 1, 2].flatMap(k => [1, -1].map(s => { const w = [0, 0, 0]; w[k] = s * HR; return Float64Array.from(expSO3(w)); }));
const Y1 = new Float64Array(3), Y2 = new Float64Array(3), TURN = new Float64Array(9), COL = new Float64Array(12);
/** Tangent stiffness (12x12, global, symmetric part) by central differences of the nodal forces in translations and spins. */
export function corotTangent(el: CorotElement, x1: number[], x2: number[], R1: M3, R2: M3): Mat {
  const K: Mat = Array.from({ length: 12 }, () => new Array<number>(12).fill(0));
  const ht = 1e-7 * Math.max(el.l0, 1e-3), hr = HR;
  for (let c = 0; c < 12; c++) {
    const node = c < 6 ? 0 : 1, comp = c % 6, rot = comp >= 3, h = rot ? hr : ht;
    for (const sgn of [1, -1]) {
      if (!rot) { const y = node ? Y2 : Y1, x = node ? x2 : x1; y[0] = x[0]; y[1] = x[1]; y[2] = x[2]; y[comp] += sgn * h; evaluate(el, node ? x1 : Y1, node ? Y2 : x2, R1, R2); }
      else { mulTo(TURN, TURNS[2 * (comp - 3) + (sgn > 0 ? 0 : 1)], node ? R2 : R1); evaluate(el, x1, x2, node ? R1 : TURN, node ? TURN : R2); }
      if (sgn > 0) COL.set(FO); else for (let r = 0; r < 12; r++) K[r][c] = (COL[r] - FO[r]) / (2 * h);
    }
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
