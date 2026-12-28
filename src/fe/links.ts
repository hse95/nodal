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

// ---- nonlinear laws -------------------------------------------------------------------------
/**
 * State determination of links for the nonlinear analyses. The deformation d and its velocity are those of the six link
 * directions; forces are positive when they pull end b towards +x, +y, +z of end a.
 *
 *  linear    f = k d + c v.
 *  damper    spring k in series with F = c |v|^α sign(v): the internal force follows Ḟ = k [v − sign(F) (|F|/c)^(1/α)].
 *            Within a step v varies linearly, as in Newmark's average acceleration method. The equation is integrated by
 *            an L-stable two-stage diagonally implicit Runge–Kutta method (Alexander 1977) with step doubling, error
 *            control and extrapolation. Every stage is one monotone scalar equation. k = 0 means no spring: then F
 *            follows the velocity at the end of the step.
 *  bilinear  kinematic hardening, exact for any step.
 *  boucwen   f = r k d + (1 − r) fy z. One direction (Wen 1976), β = γ = 1/2:  z' = 1 − |z|^n when loading, 1 when
 *            unloading, with ' = d/d(d k/fy). With the law in both y and z the pair is coupled:
 *              z' = u' − z |z|^(n−2) <z·u'>,   <x> = x for x > 0, else 0,
 *            the isotropic form of the model of Park, Wen and Ang (1986). Their own form takes the absolute values per
 *            axis and depends slightly on the direction of the axes; here the response is the same in every direction.
 *  friction  N = compression of direction x.  f = N u/R + friction force, |friction| ≤ µ N, elastic–plastic with the
 *            sticking stiffness k and radial return (circular slip surface when both y and z have the law).
 *            Direction x carries compression only, so the bearing can lift off; it then has no shear force.
 *  gap       f = k (d + open) for d < −open, else 0.      hook   f = k (d − open) for d > open, else 0.
 *
 * In a static analysis dampers and dashpots carry no force (the state after a long time).
 *
 * P-Δ. The spring sits at mid-length between two rigid arms of L/2. To second order the axial deformation measured
 * across the turned bearing is dx + θ·shear + (L/4)(θa² + θb²), so an axial force N adds N G q to the end forces
 * (`linkGeometric`). The moment P·Δ of the vertical load on the sheared bearing is thereby shared equally by both
 * ends. (In a friction pendulum it acts on the side of the concave plate; that distinction is not made.)
 */
export function linkGeometric(L: number): Mat {
  const D = linkDeformation(L), G: Mat = Array.from({ length: 12 }, () => new Array<number>(12).fill(0));
  const pair = (a: number[], b: number[], c: number) => { for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) G[i][j] += c * (a[i] * b[j] + b[i] * a[j]); };
  const unit = (i: number, x: number, j: number, y: number) => { const r = new Array<number>(12).fill(0); r[i] += x; r[j] += y; return r; };
  // About z: dn = dx + θz dy + (L/4)(rza² + rzb²).  About y: dn = dx − θy dz + (L/4)(rya² + ryb²).
  pair(unit(5, 0.5, 11, 0.5), D[1], 1); pair(unit(4, -0.5, 10, -0.5), D[2], 1);
  for (const i of [4, 5, 10, 11]) G[i][i] += L / 2;
  return G;
}

/** Damper force after a time step dt from F0, for a velocity that varies linearly from v0 to v1. Returns [F, ∂F/∂v1]. */
export function maxwellStep(k: number, c: number, alpha: number, F0: number, v0: number, v1: number, dt: number): [number, number] {
  const ia = 1 / alpha, g = (F: number) => Math.sign(F) * Math.pow(Math.abs(F) / c, ia);
  const scale = Math.max(Math.abs(F0), c * Math.pow(Math.max(Math.abs(v0), Math.abs(v1)), alpha), 1e-300);
  if (scale === 1e-300) return [0, 0];
  const G = 1 - Math.SQRT1_2;
  /** Root of F + a g(F) = rhs (a > 0): monotone, so Newton's method inside a bracket always finds it. */
  const root = (rhs: number, a: number): number => {
    if (rhs === 0) return 0;
    const s = Math.sign(rhs), r = Math.abs(rhs);
    // Upper bound: both terms are positive, so F ≤ r and F ≤ c (r/a)^α.
    let lo = 0, hi = Math.min(r, c * Math.pow(r / a, alpha)), x = hi;
    for (let it = 0; it < 100; it++) {
      const p = Math.pow(x / c, ia), f = x + a * p - r;
      if (Math.abs(f) <= 4e-16 * r) break;
      if (f > 0) hi = x; else lo = x;
      const d = 1 + (x > 0 ? a * ia * p / x : 0);
      let y = x - f / d;
      if (!(y > lo && y < hi)) y = (lo + hi) / 2;
      if (Math.abs(y - x) <= 1e-16 * hi) { x = y; break; }
      x = y;
    }
    return s * x;
  };
  /** One step h from time t: value and derivative with respect to v1. */
  const step = (F: number, S: number, t: number, h: number): [number, number] => {
    const v = (x: number) => v0 + (v1 - v0) * x / dt, a = G * h * k;
    const gp = (x: number) => (x === 0 ? (ia > 1 ? 0 : ia === 1 ? 1 / c : Infinity) : ia * Math.pow(Math.abs(x) / c, ia) / Math.abs(x));
    const t1 = t + G * h, F1 = root(F + a * v(t1), a), s1 = 1 / (1 + a * gp(F1)), S1 = s1 * (S + a * t1 / dt);
    const r1 = k * (v(t1) - g(F1)), dr1 = (S1 - S) / (G * h);
    const t2 = t + h, F2 = root(F + (1 - G) * h * r1 + a * v(t2), a), s2 = 1 / (1 + a * gp(F2)), S2 = s2 * (S + (1 - G) * h * dr1 + a * t2 / dt);
    return [F2, S2];
  };
  let t = 0, F = F0, S = 0, h = dt;
  for (let n = 0; n < 20000 && t < dt * (1 - 1e-14); n++) {
    h = Math.min(h, dt - t);
    const [a, sa] = step(F, S, t, h), [m, sm] = step(F, S, t, h / 2), [b, sb] = step(m, sm, t + h / 2, h / 2), err = Math.abs(b - a) / 3 / scale;
    if (err <= 1e-7 || h <= 1e-9 * dt) {
      t += h;
      F = b + (b - a) / 3; S = sb + (sb - sa) / 3;
    }
    h *= Math.min(4, Math.max(0.2, 0.85 * Math.cbrt(1e-7 / Math.max(err, 1e-16))));
  }
  return [F, S];
}
/** Bouc–Wen variable after a normalized displacement x = Δd k/fy (β = γ = 1/2). Returns [z, dz/dx]. */
export function boucWenStep(z0: number, x: number, n: number): [number, number] {
  if (x === 0) return [z0, 1 - Math.pow(Math.min(1, Math.abs(z0)), n) * (z0 !== 0 ? 0.5 : 0)];
  const s = Math.sign(x);
  let z = s * z0, r = Math.abs(x);                 // loading direction positive
  if (z < 0) { const d = Math.min(-z, r); z += d; r -= d; if (r <= 0) return [s * z, 1]; }
  if (n === 1) z = 1 - (1 - z) * Math.exp(-r);
  else if (n === 2) { const e = Math.tanh(r); z = (z + e) / (1 + z * e); }
  else {
    const f = (q: number) => 1 - Math.pow(Math.max(0, q), n);
    while (r > 0 && 1 - z > 1e-15) {
      const h = Math.min(r, 0.05 / Math.max(1, n / 2)), a = f(z), b = f(z + h / 2 * a), c = f(z + h / 2 * b), d = f(z + h * c);
      z = Math.min(1, z + h / 6 * (a + 2 * b + 2 * c + d)); r -= h;
    }
  }
  return [s * z, Math.max(0, 1 - Math.pow(z, n))];
}
/** Coupled Bouc–Wen variables after the normalized displacement (x, y). Writes [zx, zy, dzx/dx, dzx/dy, dzy/dx, dzy/dy]. */
export function boucWen2Step(zx: number, zy: number, x: number, y: number, n: number, out: Float64Array): void {
  const L2 = x * x + y * y;
  if (L2 === 0) {
    const q = Math.hypot(zx, zy), w = q > 0 ? 0.5 * Math.pow(q, n - 2) : 0;
    out[0] = zx; out[1] = zy; out[2] = 1 - w * zx * zx; out[3] = -w * zx * zy; out[4] = out[3]; out[5] = 1 - w * zy * zy; return;
  }
  // Path parameter s from 0 to 1. While z·u' < 0 the variables follow the displacement exactly.
  let s = 0; const p0 = zx * x + zy * y;
  if (p0 < 0) { s = Math.min(1, -p0 / L2); zx += s * x; zy += s * y; }
  if (s >= 1) { out[0] = zx; out[1] = zy; out[2] = 1; out[3] = 0; out[4] = 0; out[5] = 1; return; }
  const s0 = s;
  // ∂z/∂(x, y) at the switch is s0 I: the change of the switch point itself has no effect, because the rate is (x, y) on both sides of it.
  const L = Math.sqrt(L2), steps = Math.max(1, Math.ceil((1 - s0) * L / (0.05 / Math.max(1, n / 2)))), h = (1 - s0) / steps;
  const S = Y6; S[0] = zx; S[1] = zy; S[2] = s0; S[3] = 0; S[4] = 0; S[5] = s0;
  const rhs = (Y: Float64Array, o: Float64Array) => {
    const u = Y[0], v = Y[1], q = Math.hypot(u, v), p = u * x + v * y;
    if (!(p > 0) || q === 0) { o[0] = x; o[1] = y; o[2] = 1; o[3] = 0; o[4] = 0; o[5] = 1; return; }
    const w = n === 2 ? 1 : Math.pow(q, n - 2), g = w * p, wu = n === 2 ? 0 : (n - 2) * w * u / (q * q), wv = n === 2 ? 0 : (n - 2) * w * v / (q * q);
    o[0] = x - u * g; o[1] = y - v * g;
    // ∂g/∂z, then (∂f/∂z) S + ∂f/∂(x, y).
    const gu = w * x + wu * p, gv = w * y + wv * p, Auu = -g - u * gu, Auv = -u * gv, Avu = -v * gu, Avv = -g - v * gv;
    o[2] = Auu * Y[2] + Auv * Y[4] + 1 - u * w * u; o[3] = Auu * Y[3] + Auv * Y[5] - u * w * v;
    o[4] = Avu * Y[2] + Avv * Y[4] - v * w * u; o[5] = Avu * Y[3] + Avv * Y[5] + 1 - v * w * v;
  };
  for (let i = 0; i < steps; i++) {
    rhs(S, K1);
    if (i > 40 && Math.abs(K1[0]) + Math.abs(K1[1]) + L * (Math.abs(K1[2]) + Math.abs(K1[3]) + Math.abs(K1[4]) + Math.abs(K1[5])) < 1e-13 * L) break;
    for (let j = 0; j < 6; j++) T6[j] = S[j] + h / 2 * K1[j];
    rhs(T6, K2); for (let j = 0; j < 6; j++) T6[j] = S[j] + h / 2 * K2[j];
    rhs(T6, K3); for (let j = 0; j < 6; j++) T6[j] = S[j] + h * K3[j];
    rhs(T6, K4); for (let j = 0; j < 6; j++) S[j] += h / 6 * (K1[j] + 2 * K2[j] + 2 * K3[j] + K4[j]);
  }
  for (let j = 0; j < 6; j++) out[j] = S[j];
}
const Y6 = new Float64Array(6), T6 = new Float64Array(6), K1 = new Float64Array(6), K2 = new Float64Array(6), K3 = new Float64Array(6), K4 = new Float64Array(6);

export const isBiaxial = (laws: (LinkLaw | null)[]): boolean => { const a = laws[1], b = laws[2]; return !!a && !!b && a.t === 'boucwen' && b.t === 'boucwen' && a.k === b.k && a.fy === b.fy && a.r === b.r && a.exp === b.exp; };
/** Checks the laws of a link; throws a message that says how to repair it. */
export function checkLink(id: string, laws: (LinkLaw | null)[]): void {
  const names = ['x', 'y', 'z', 'about x', 'about y', 'about z'], bad = (d: number, s: string) => { throw new Error(`Link "${id}", direction ${names[d]}: ${s}.`); };
  laws.forEach((l, d) => {
    if (!l) return;
    if (l.t === 'linear') { if (!(l.k >= 0 && l.c >= 0)) bad(d, 'stiffness and damping must not be negative'); }
    else if (l.t === 'damper') { if (!(l.c > 0)) bad(d, 'the damping coefficient must be positive'); if (!(l.k >= 0)) bad(d, 'the spring stiffness must not be negative'); if (!(l.alpha >= 0.1 && l.alpha <= 3)) bad(d, 'the velocity exponent must lie between 0.1 and 3'); }
    else if (l.t === 'bilinear' || l.t === 'boucwen') { if (!(l.k > 0 && l.fy > 0)) bad(d, 'stiffness and yield force must be positive'); if (!(l.r >= 0 && l.r < 1)) bad(d, 'the post-yield ratio must be at least 0 and below 1'); if (l.t === 'boucwen' && !(l.exp >= 1 && l.exp <= 20)) bad(d, 'the exponent must lie between 1 and 20'); }
    else if (l.t === 'friction') {
      if (d !== 1 && d !== 2) bad(d, 'friction acts in the shear directions y and z only');
      if (!(l.k > 0 && l.mu >= 0 && l.R >= 0)) bad(d, 'the sticking stiffness must be positive, and friction and radius must not be negative');
      if (!laws[0] || laws[0].t !== 'linear' || !(laws[0].k > 0)) bad(d, 'a sliding bearing needs a linear law with a stiffness in direction x (it acts in compression only)');
    } else { if (!(l.k > 0)) bad(d, 'the stiffness must be positive'); if (!(l.open >= 0)) bad(d, 'the opening must not be negative'); }
  });
  const fr = [laws[1], laws[2]].filter(l => l?.t === 'friction') as Extract<LinkLaw, { t: 'friction' }>[];
  if (fr.length === 2 && (fr[0].mu !== fr[1].mu || fr[0].R !== fr[1].R || fr[0].k !== fr[1].k)) bad(1, 'friction in y and z must have the same values (one round sliding surface)');
  if (laws[1]?.t === 'boucwen' && laws[2]?.t === 'boucwen' && !isBiaxial(laws)) bad(1, 'the Bouc–Wen laws in y and z are coupled and must have the same values; use "bilinear" for two independent directions');
}

/** Trial and committed state of one link. */
export class LinkElement {
  readonly d = new Float64Array(6); readonly dc = new Float64Array(6); readonly f = new Float64Array(6); readonly fc = new Float64Array(6);
  readonly vc = new Float64Array(6); private readonly v = new Float64Array(6);
  /** Tangent ∂f/∂d (diagonal), and the coupling of y and z. In a dynamic step it includes the velocity part. */
  readonly k = new Float64Array(7);
  /** History: damper force, Bouc–Wen variable or slip per direction. */
  private readonly h = new Float64Array(6); private readonly hc = new Float64Array(6);
  readonly biaxial: boolean; readonly sliding: boolean; private readonly z2 = new Float64Array(6);
  constructor(readonly id: string, readonly laws: (LinkLaw | null)[]) {
    checkLink(id, laws);
    this.biaxial = isBiaxial(laws); this.sliding = laws[1]?.t === 'friction' || laws[2]?.t === 'friction';
    this.update(this.d, this.v, 0, 0);
  }
  /**
   * Trial forces for the deformations d and velocities v at the end of a step dt; `dv` = ∂v/∂d of the time integration.
   * dt = 0: static step.
   */
  update(d: Float64Array, v: Float64Array, dt: number, dv: number): void {
    const { f, k, h, hc, dc, laws } = this;
    this.d.set(d); this.v.set(v); k.fill(0); f.fill(0); h.set(hc);
    for (let i = 0; i < 6; i++) {
      const l = laws[i];
      if (!l) continue;
      switch (l.t) {
        case 'linear': {
          f[i] = l.k * d[i] + (dt > 0 ? l.c * v[i] : 0); k[i] = l.k + (dt > 0 ? l.c * dv : 0);
          if (i === 0 && this.sliding && (f[0] > 0 || (f[0] === 0 && d[0] > 0))) { f[0] = 0; k[0] = 0; }
          break;
        }
        case 'damper': {
          if (dt <= 0) { h[i] = 0; break; }
          if (l.k > 0) { const [F, S] = maxwellStep(l.k, l.c, l.alpha, hc[i], this.vc[i], v[i], dt); h[i] = F; f[i] = F; k[i] = S * dv; }
          else {
            // Below v0 the law is replaced by a straight line, because the slope at v = 0 is infinite for α < 1.
            const a = Math.abs(v[i]), v0 = 1e-6, s = Math.sign(v[i]);
            if (a < v0) { const c = l.c * Math.pow(v0, l.alpha - 1); f[i] = c * v[i]; k[i] = c * dv; } else { f[i] = s * l.c * Math.pow(a, l.alpha); k[i] = l.c * l.alpha * Math.pow(a, l.alpha - 1) * dv; }
            h[i] = f[i];
          }
          break;
        }
        case 'bilinear': {
          const y = (1 - l.r) * l.fy, s = hc[i] + (1 - l.r) * l.k * (d[i] - dc[i]);     // elastic–plastic part, beside r k d
          const p = Math.max(-y, Math.min(y, s));
          h[i] = p; f[i] = l.r * l.k * d[i] + p; k[i] = l.r * l.k + (p === s ? (1 - l.r) * l.k : 0);
          break;
        }
        case 'boucwen': {
          if (this.biaxial && i > 0 && i < 3) {
            if (i === 2) break;
            const q = l.k / l.fy, a = (1 - l.r) * l.fy;
            boucWen2Step(hc[1], hc[2], (d[1] - dc[1]) * q, (d[2] - dc[2]) * q, l.exp, this.z2);
            h[1] = this.z2[0]; h[2] = this.z2[1];
            for (const j of [1, 2]) f[j] = l.r * l.k * d[j] + a * h[j];
            k[1] = l.r * l.k + a * q * this.z2[2]; k[2] = l.r * l.k + a * q * this.z2[5]; k[6] = a * q * (this.z2[3] + this.z2[4]) / 2;
          } else {
            const q = l.k / l.fy, [z, t] = boucWenStep(hc[i], (d[i] - dc[i]) * q, l.exp);
            h[i] = z; f[i] = l.r * l.k * d[i] + (1 - l.r) * l.fy * z; k[i] = l.r * l.k + (1 - l.r) * l.k * t;
          }
          break;
        }
        case 'friction': break;                       // after the axial force is known
        case 'gap': if (d[i] < -l.open || (l.open === 0 && d[i] === 0)) { f[i] = l.k * (d[i] + l.open); k[i] = l.k; } break;
        case 'hook': if (d[i] > l.open) { f[i] = l.k * (d[i] - l.open); k[i] = l.k; } break;
      }
    }
    if (this.sliding) this.slide(d);
  }
  private slide(d: Float64Array): void {
    const { f, k, h, hc, laws } = this, N = Math.max(0, -f[0]);
    const on = [1, 2].filter(i => laws[i]?.t === 'friction'), l = laws[on[0]] as Extract<LinkLaw, { t: 'friction' }>, kp = l.R > 0 ? N / l.R : 0, lim = l.mu * N;
    // h is the slip: friction force = k (d − slip).
    let t = 0; for (const i of on) { f[i] = l.k * (d[i] - hc[i]); t += f[i] * f[i]; }
    t = Math.sqrt(t);
    if (t <= lim) for (const i of on) k[i] = l.k;
    else {
      const s = t > 0 ? lim / t : 0;
      const n1 = on.includes(1) && t > 0 ? f[1] / t : 0, n2 = on.includes(2) && t > 0 ? f[2] / t : 0;
      for (const i of on) { f[i] *= s; h[i] = d[i] - f[i] / l.k; }
      if (on.length === 2) { k[1] = l.k * s * (1 - n1 * n1); k[2] = l.k * s * (1 - n2 * n2); k[6] = -l.k * s * n1 * n2; }
    }
    for (const i of on) { f[i] += kp * d[i]; k[i] += kp; }
  }
  /** Accept the trial state; returns the work done on the link in the step. */
  commit(): number {
    let w = 0; for (let i = 0; i < 6; i++) w += 0.5 * (this.f[i] + this.fc[i]) * (this.d[i] - this.dc[i]);
    this.dc.set(this.d); this.fc.set(this.f); this.vc.set(this.v); this.hc.set(this.h);
    return w;
  }
  revert(): void { this.d.set(this.dc); this.f.set(this.fc); this.v.set(this.vc); this.h.set(this.hc); }
  /** Energy stored in the springs of the link model (committed state). */
  stored(): number {
    let u = 0;
    const { dc, fc, hc, laws } = this;
    for (let i = 0; i < 6; i++) {
      const l = laws[i]; if (!l) continue;
      switch (l.t) {
        case 'linear': if (!(i === 0 && this.sliding && fc[0] === 0)) u += 0.5 * l.k * dc[i] * dc[i]; break;
        case 'damper': if (l.k > 0) u += hc[i] * hc[i] / (2 * l.k); break;
        case 'bilinear': u += 0.5 * l.r * l.k * dc[i] * dc[i] + hc[i] * hc[i] / (2 * (1 - l.r) * l.k); break;
        case 'boucwen': { const p = (1 - l.r) * l.fy * hc[i]; u += 0.5 * l.r * l.k * dc[i] * dc[i] + p * p / (2 * (1 - l.r) * l.k); break; }
        case 'friction': { const N = Math.max(0, -fc[0]), kp = l.R > 0 ? N / l.R : 0; u += 0.5 * kp * dc[i] * dc[i] + (fc[i] - kp * dc[i]) ** 2 / (2 * l.k); break; }
        case 'gap': case 'hook': u += fc[i] * fc[i] / (2 * l.k); break;
      }
    }
    return u;
  }
}
/** Unit stiffness in every direction that has a law: keeps the degrees of freedom of gaps, hooks and dampers in the equations of a nonlinear analysis. */
export const linkPattern = (l: FELink, L: number): Mat => linkStiffness(l.laws.map(x => (x ? 1 : 0)), L);
