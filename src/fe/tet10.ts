/**
 * The 10-node tetrahedron of solid.ts in a form for large meshes: nothing is kept but the corner points, and every matrix is
 * made when it is asked for. The formulas and integration points are those of solid.ts, so the numbers are the same.
 */
import type { Mat } from './beam';
import { solidShape, lame, SolidOp, SolidShapeError } from './solid';
import type { Material } from './model';

const TA = (5 + 3 * Math.sqrt(5)) / 20, TB = (5 - Math.sqrt(5)) / 20;
const PTS: [number, number, number][] = [[TB, TB, TB], [TA, TB, TB], [TB, TA, TB], [TB, TB, TA]];
/** Derivatives in the parent element at the four points, flat: point, node, direction. */
const DP = Float64Array.from(PTS.flatMap(p => solidShape(10, p).d.flat()));
/** Shape functions at a rule that is exact for cubic Jacobians times two shape functions: 4 x 4 x 4 points of a collapsed cube. */
const MASS = (() => {
  const a = Math.sqrt(3 / 7 - 2 / 7 * Math.sqrt(1.2)), b = Math.sqrt(3 / 7 + 2 / 7 * Math.sqrt(1.2)), wa = (18 + Math.sqrt(30)) / 36, wb = (18 - Math.sqrt(30)) / 36, L = [[-b, wb], [-a, wa], [a, wa], [b, wb]], out: { N: number[]; d: number[]; w: number }[] = [];
  for (const [p, u] of L) for (const [q, v] of L) for (const [r, w] of L) { const x = (1 + p) / 2, y = (1 + q) / 2, z = (1 + r) / 2, s = solidShape(10, [x * (1 - y) * (1 - z), y * (1 - z), z]); out.push({ N: s.N, d: s.d.flat(), w: u * v * w * (1 - y) * (1 - z) ** 2 / 8 }); }
  return out;
})();
/** ∫ N and ∫ N Nᵀ over an element with straight edges, per unit of volume. */
const BODY = Array.from({ length: 10 }, (_, a) => MASS.reduce((s, m) => s + 6 * m.w * m.N[a], 0)), FULL = Array.from({ length: 10 }, (_, a) => Array.from({ length: 10 }, (_, b) => MASS.reduce((s, m) => s + 6 * m.w * m.N[a] * m.N[b], 0)));

/** Global gradients (point, node, direction) and weights at the four points. The arrays are used again by the next call. */
const G = new Float64Array(120), W = new Float64Array(4);
function grads(X: ArrayLike<number>): { G: Float64Array; W: Float64Array } {
  for (let p = 0; p < 4; p++) {
    const o = 30 * p; let a = 0, b = 0, c = 0, e = 0, f = 0, g = 0, h = 0, i = 0, j = 0;
    for (let n = 0; n < 10; n++) { const r = DP[o + 3 * n], s = DP[o + 3 * n + 1], t = DP[o + 3 * n + 2], x = X[3 * n], y = X[3 * n + 1], z = X[3 * n + 2]; a += r * x; b += r * y; c += r * z; e += s * x; f += s * y; g += s * z; h += t * x; i += t * y; j += t * z; }
    const A = f * j - g * i, B = g * h - e * j, C = e * i - f * h, det = a * A + b * B + c * C, q = 1 / det;
    if (!(det > 0)) throw new SolidShapeError(`A solid element at (${[0, 1, 2].map(d => +X[d].toFixed(3)).join(', ')}) has a zero or negative Jacobian. Check the order and position of its corners.`);
    const i0 = A * q, i1 = (c * i - b * j) * q, i2 = (b * g - c * f) * q, i3 = B * q, i4 = (a * j - c * h) * q, i5 = (c * e - a * g) * q, i6 = C * q, i7 = (b * h - a * i) * q, i8 = (a * f - b * e) * q;
    for (let n = 0; n < 10; n++) { const r = DP[o + 3 * n], s = DP[o + 3 * n + 1], t = DP[o + 3 * n + 2]; G[o + 3 * n] = i0 * r + i1 * s + i2 * t; G[o + 3 * n + 1] = i3 * r + i4 * s + i5 * t; G[o + 3 * n + 2] = i6 * r + i7 * s + i8 * t; }
    W[p] = det / 24;
  }
  return { G, W };
}
export const tetGradients = grads;

const EA = [0, 1, 2, 0, 1, 2], EB = [1, 2, 0, 3, 3, 3];
export class Tet10 implements SolidOp {
  readonly nn = 10; readonly np = 4; readonly lambda: number; readonly mu: number; readonly X: Float64Array;
  constructor(X: number[][], mat: Material) { this.X = Float64Array.from(X.flat()); const l = lame(mat); this.lambda = l.lambda; this.mu = l.mu; }
  get volume(): number { const { W: w } = grads(this.X); return w[0] + w[1] + w[2] + w[3]; }
  get K(): Mat {
    const { G: g, W: w } = grads(this.X), K: Mat = Array.from({ length: 30 }, () => new Array<number>(30).fill(0)), { lambda, mu } = this;
    for (let a = 0; a < 10; a++) for (let b = a; b < 10; b++) {
      let xx = 0, xy = 0, xz = 0, yx = 0, yy = 0, yz = 0, zx = 0, zy = 0, zz = 0;
      for (let p = 0; p < 4; p++) { const o = 30 * p, i = o + 3 * a, j = o + 3 * b, f = w[p], ax = f * g[i], ay = f * g[i + 1], az = f * g[i + 2], bx = g[j], by = g[j + 1], bz = g[j + 2]; xx += ax * bx; xy += ax * by; xz += ax * bz; yx += ay * bx; yy += ay * by; yz += ay * bz; zx += az * bx; zy += az * by; zz += az * bz; }
      const d = mu * (xx + yy + zz), A = 3 * a, B = 3 * b, r0 = K[A], r1 = K[A + 1], r2 = K[A + 2], m = lambda + mu;
      r0[B] = m * xx + d; r0[B + 1] = lambda * xy + mu * yx; r0[B + 2] = lambda * xz + mu * zx; r1[B] = lambda * yx + mu * xy; r1[B + 1] = m * yy + d; r1[B + 2] = lambda * yz + mu * zy; r2[B] = lambda * zx + mu * xz; r2[B + 1] = lambda * zy + mu * yz; r2[B + 2] = m * zz + d;
      if (a !== b) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) K[B + j][A + i] = K[A + i][B + j];
    }
    return K;
  }
  /** Stresses at the four points for nodal displacements and a free strain. */
  gauss(u: ArrayLike<number>, free: number): Float64Array {
    const { G: g } = grads(this.X), out = new Float64Array(24), { lambda, mu } = this, p0 = (3 * lambda + 2 * mu) * free;
    for (let p = 0; p < 4; p++) {
      const o = 30 * p; let xx = 0, yy = 0, zz = 0, xy = 0, yz = 0, zx = 0;
      for (let n = 0; n < 10; n++) { const x = g[o + 3 * n], y = g[o + 3 * n + 1], z = g[o + 3 * n + 2], a = u[3 * n], b = u[3 * n + 1], c = u[3 * n + 2]; xx += x * a; yy += y * b; zz += z * c; xy += y * a + x * b; yz += z * b + y * c; zx += x * c + z * a; }
      const t = lambda * (xx + yy + zz) - p0, q = 6 * p; out[q] = t + 2 * mu * xx; out[q + 1] = t + 2 * mu * yy; out[q + 2] = t + 2 * mu * zz; out[q + 3] = mu * xy; out[q + 4] = mu * yz; out[q + 5] = mu * zx;
    }
    return out;
  }
  get S(): Float64Array { const S = new Float64Array(24 * 30), u = new Float64Array(30); for (let j = 0; j < 30; j++) { u[j] = 1; const s = this.gauss(u, 0); for (let r = 0; r < 24; r++) S[30 * r + j] = s[r]; u[j] = 0; } return S; }
  get thermal(): Float64Array { const { G: g, W: w } = grads(this.X), t = new Float64Array(30), k = 3 * this.lambda + 2 * this.mu; for (let p = 0; p < 4; p++) for (let i = 0; i < 30; i++) t[i] += k * w[p] * g[30 * p + i]; return t; }
  private get straight(): boolean { const X = this.X; let L = 0; for (let d = 0; d < 3; d++) L = Math.max(L, Math.abs(X[3 + d] - X[d]), Math.abs(X[6 + d] - X[d]), Math.abs(X[9 + d] - X[d])); for (let e = 0; e < 6; e++) { const i = 3 * EA[e], j = 3 * EB[e]; for (let d = 0; d < 3; d++) if (!(Math.abs(X[12 + 3 * e + d] - (X[i + d] + X[j + d]) / 2) < 1e-9 * L)) return false; } return true; }
  private weights(): number[] { const X = this.X; return MASS.map(({ d, w }) => { let a = 0, b = 0, c = 0, e = 0, f = 0, g = 0, h = 0, i = 0, j = 0; for (let n = 0; n < 10; n++) { const r = d[3 * n], s = d[3 * n + 1], t = d[3 * n + 2], x = X[3 * n], y = X[3 * n + 1], z = X[3 * n + 2]; a += r * x; b += r * y; c += r * z; e += s * x; f += s * y; g += s * z; h += t * x; i += t * y; j += t * z; } return w * (a * (f * j - g * i) + b * (g * h - e * j) + c * (e * i - f * h)); }); }
  get body(): number[] { if (this.straight) { const V = this.volume; return BODY.map(x => x * V); } const w = this.weights(); return BODY.map((_, a) => MASS.reduce((s, m, k) => s + w[k] * m.N[a], 0)); }
  get mass(): Mat { if (this.straight) { const V = this.volume; return FULL.map(r => r.map(x => x * V)); } const w = this.weights(), M: Mat = Array.from({ length: 10 }, () => new Array<number>(10).fill(0)); for (let k = 0; k < w.length; k++) { const N = MASS[k].N; for (let a = 0; a < 10; a++) { const x = w[k] * N[a], r = M[a]; for (let b = a; b < 10; b++) r[b] += x * N[b]; } } for (let a = 0; a < 10; a++) for (let b = 0; b < a; b++) M[a][b] = M[b][a]; return M; }
}
/** From this number of solids on, meshes of 10-node tetrahedra use Tet10 and keep no element matrices. */
export const LARGE_MESH = 3000;
