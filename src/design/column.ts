/**
 * Reinforced concrete columns by ACI 318-19: axial force with bending about both axes by strain compatibility, slenderness
 * by moment magnification for nonsway frames (6.6.4), shear with axial force (22.5), and the limits of the longitudinal
 * steel (10.6.1). Pounds, inches and psi throughout.
 *
 * Section axes: y to the right and z up from the center of the section. The plane of strain has 0.003 at the most compressed
 * point (22.2.2.1). The stress block has 0.85 f′c over the depth a = β1 c measured perpendicular to the neutral axis (22.2.2.4),
 * and its area is found exactly: a clipped polygon for rectangular sections, a circular segment for round ones. Bars are
 * elastic–plastic; the concrete they displace inside the block is subtracted. Compression is positive, and the moments are
 * My = Σ F z (compression on the +z side positive) and Mz = Σ F y (compression on the +y side positive).
 *
 * The same functions work for a section of any outline with holes and with bonded strands (shape 'any', made in section.ts).
 */
import { moments } from '../fe/outline';

export interface Bar { y: number; z: number; A: number }
/** A closed line of the concrete outline: corners in order, or a true circle. */
export type Ring = number[][] | { y: number; z: number; r: number };
/** A bonded strand: `e0` is its strain while the concrete beside it has none, `stress` its stress–strain curve, `fse` its stress with the prestress alone. */
export interface Strand extends Bar { fse: number; e0: number; Ep: number; stress: (strain: number) => number }
/** Unbonded tendons: all strands of the section. They slip in their ducts, so their stress is the same along the tendon and does not follow the strain of one section. `long`: span over depth above 35. */
export interface Unbonded { fse: number; fpu: number; long: boolean }
/** Yield strain of all prestressed reinforcement in Table 21.2.2 (21.2.2.2). */
const EPTY = 0.002;
export interface ColumnSection {
  /** Rectangular: b along y and h along z. Circular: diameter h (b is ignored). */
  shape: 'rect' | 'circle' | 'any'; b: number; h: number; bars: Bar[]; fc: number; fy: number;
  /** Transverse reinforcement of Table 21.2.2 and Section 22.4.2.1: spirals by 25.7.3, or ties. */
  spiral?: boolean;
  /** Shape 'any': the outline and then its holes, about the centroid; b and h are then the overall width and depth. */
  rings?: Ring[]; strands?: Strand[]; /** The strands are unbonded tendons. */ unbonded?: Unbonded;
}
const ES = 29e6, ECU = 0.003;
export const beta1Of = (fc: number) => (fc <= 4000 ? 0.85 : Math.max(0.65, 0.85 - 0.05 * (fc - 4000) / 1000));
/** Strength reduction factor from the net tensile strain in the extreme bar (Table 21.2.2). */
export function phiOf(epsT: number, epsTy: number, spiral: boolean): number { const lo = spiral ? 0.75 : 0.65; return epsT <= epsTy ? lo : epsT >= epsTy + 0.003 ? 0.9 : lo + (0.9 - lo) * (epsT - epsTy) / 0.003; }
export const grossArea = (s: ColumnSection) => (s.shape === 'circle' ? Math.PI * s.h ** 2 / 4 : s.shape === 'any' ? blockArea(s, 0, -Infinity)[0] : s.b * s.h);
/** Distance from the axis to the most distant point of the concrete in direction θ. */
export function reach(s: ColumnSection, theta: number): number {
  const cy = Math.cos(theta), cz = Math.sin(theta); if (s.shape === 'circle') return s.h / 2; if (s.shape === 'rect') return (Math.abs(cy) * s.b + Math.abs(cz) * s.h) / 2;
  const o = s.rings![0]; return Array.isArray(o) ? o.reduce((m, p) => Math.max(m, p[0] * cy + p[1] * cz), -Infinity) : o.y * cy + o.z * cz + o.r;
}
/** [A, ∫z, ∫y, ∫z², ∫y², ∫yz] of the concrete about the axes, for the whole section. */
export function ringMoments(rings: Ring[]): number[] {
  return rings.map(r => { if (Array.isArray(r)) return moments(r); const A = Math.PI * r.r ** 2, I = A * r.r ** 2 / 4; return [A, A * r.z, A * r.y, I + A * r.z ** 2, I + A * r.y ** 2, A * r.y * r.z]; }).reduce((s, m, i) => (i ? s.map((x, k) => x - m[k]) : m), [] as number[]);
}
/** The part of a polygon with cy·y + cz·z >= t. Parts of a concave polygon stay joined by edges of no area, so sums over the edges are exact. */
export function clipRing(p: number[][], cy: number, cz: number, t: number): number[][] {
  if (t === -Infinity) return p; const q: number[][] = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length], da = a[0] * cy + a[1] * cz - t, db = b[0] * cy + b[1] * cz - t;
    if (da >= 0) q.push(a);
    if (da >= 0 !== db >= 0) { const r = da / (da - db); q.push([a[0] + r * (b[0] - a[0]), a[1] + r * (b[1] - a[1])]); }
  }
  return q;
}
/** Area and first moments [A, ∫z, ∫y] of the part of a polygon or a circle beyond t. */
function ringBlock(o: Ring, cy: number, cz: number, t: number): [number, number, number] {
  if (!Array.isArray(o)) {
    const R = o.r, u = t - o.y * cy - o.z * cz; if (u >= R) return [0, 0, 0]; if (u <= -R) { const A = Math.PI * R * R; return [A, A * o.z, A * o.y]; }
    const half = Math.acos(u / R), A = R * R * (half - Math.sin(half) * Math.cos(half)), Q = 2 / 3 * (R * Math.sin(half)) ** 3; return [A, Q * cz + A * o.z, Q * cy + A * o.y];
  }
  const q = clipRing(o, cy, cz, t); let A = 0, Sy = 0, Sz = 0;
  for (let i = 0; i < q.length; i++) { const a = q[i], b = q[(i + 1) % q.length], cr = a[0] * b[1] - b[0] * a[1]; A += cr / 2; Sy += (a[0] + b[0]) * cr / 6; Sz += (a[1] + b[1]) * cr / 6; }
  return [A, Sz, Sy];
}

/** Area of the part of the section with n·p >= t (n = (cos θ, sin θ)) and its first moments about y = 0 and z = 0: [A, ∫z, ∫y]. */
export function blockArea(s: ColumnSection, theta: number, t: number): [number, number, number] {
  const cy = Math.cos(theta), cz = Math.sin(theta);
  const rings: Ring[] = s.shape === 'circle' ? [{ y: 0, z: 0, r: s.h / 2 }] : s.shape === 'rect' ? [[[-s.b / 2, -s.h / 2], [s.b / 2, -s.h / 2], [s.b / 2, s.h / 2], [-s.b / 2, s.h / 2]]] : s.rings!, out: [number, number, number] = [0, 0, 0];
  rings.forEach((r, i) => { const q = ringBlock(r, cy, cz, t); for (let k = 0; k < 3; k++) out[k] += i ? -q[k] : q[k]; });
  return out;
}
export interface Point { c: number; theta: number; Pn: number; My: number; Mz: number; /** Largest net tensile strain of the bars and strands, without that of the prestress, and the yield strain that goes with it in Table 21.2.2. */ epsT: number; epsTy: number; phi: number }
/** Yield strength of low-relaxation strand as a share of fpu (ASTM A416). */
const FPY = 0.9;
export interface UnbondedStress { /** Stress at nominal flexural strength [psi]. */ fps: number; /** Tendons in the tension half: area, depth of their centroid, width of the compressed concrete, ρp. */ Aps: number; dp: number; b: number; rho: number; /** The three values of Table 20.3.2.4.1. */ rows: [number, number, number] }
/**
 * Stress of unbonded tendons at nominal flexural strength, Table 20.3.2.4.1: the least of fse + 10,000 + f′c/(100 ρp), fse + 60,000
 * and fpy for a span over depth of at most 35, and of fse + 10,000 + f′c/(300 ρp), fse + 30,000 and fpy above it [psi]. The
 * width b in ρp = Aps/(b dp) is the mean width of the stress block: that of the compression face as long as the block lies in the
 * flange, and less after that. Tendons in the half of the depth next to the compression face keep fse. Null without tendons in tension.
 */
export function unbondedStress(s: ColumnSection, theta: number, c: number): UnbondedStress | null {
  const u = s.unbonded!, cy = Math.cos(theta), cz = Math.sin(theta), top = reach(s, theta), H = top + reach(s, theta + Math.PI), t = s.strands!.filter(b => top - b.y * cy - b.z * cz > H / 2), Aps = t.reduce((q, b) => q + b.A, 0); if (!(Aps > 0)) return null;
  const dp = top - t.reduce((q, b) => q + b.A * (b.y * cy + b.z * cz), 0) / Aps, a = Math.min(H, beta1Of(s.fc) * c), b = blockArea(s, theta, top - a)[0] / a, rho = Aps / (b * dp), rows: [number, number, number] = [u.fse + 10000 + s.fc / ((u.long ? 300 : 100) * rho), u.fse + (u.long ? 30000 : 60000), FPY * u.fpu];
  return { fps: Math.min(...rows), Aps, dp, b, rho, rows };
}
/** Nominal strength for a neutral axis at depth c from the most compressed point, with the compression side in direction θ (from +y toward +z). */
export function strengthAt(s: ColumnSection, theta: number, c: number): Point {
  const cy = Math.cos(theta), cz = Math.sin(theta), top = reach(s, theta), a = beta1Of(s.fc) * c;
  const [A, Qz, Qy] = blockArea(s, theta, top - a), f = 0.85 * s.fc; let P = f * A, My = f * Qz, Mz = f * Qy, epsT = -Infinity, epsTy = s.fy / ES;
  for (const b of s.bars) {
    const d = top - (b.y * cy + b.z * cz), eps = c === Infinity ? ECU : ECU * (c - d) / c, fs = Math.max(-s.fy, Math.min(s.fy, ES * eps)), F = b.A * (fs - (d <= a ? f : 0));
    P += F; My += F * b.z; Mz += F * b.y; epsT = Math.max(epsT, -eps);
  }
  if (s.unbonded && s.strands?.length) {
    // The tendons are forces that do not depend on the strain here. φ follows the bonded bars in the tension half; without any, the strain at the depth of the tendons.
    const H = top + reach(s, theta + Math.PI), q = unbondedStress(s, theta, c), deep = (b: Bar) => top - (b.y * cy + b.z * cz), free = !s.bars.some(b => deep(b) > H / 2); if (free) epsT = -Infinity;
    for (const b of s.strands) { const d = deep(b), F = -b.A * ((q && d > H / 2 ? q.fps : s.unbonded.fse) + (d <= a ? f : 0)), e = c === Infinity ? -ECU : ECU * (d - c) / c; P += F; My += F * b.z; Mz += F * b.y; if (free && e > epsT) { epsT = e; epsTy = EPTY; } }
  } else for (const b of s.strands ?? []) {
    const d = top - (b.y * cy + b.z * cz), eps = c === Infinity ? ECU : ECU * (c - d) / c, F = -b.A * (b.stress(b.e0 - eps) + (d <= a ? f : 0));
    P += F; My += F * b.z; Mz += F * b.y; if (-eps > epsT + 1e-12) { epsT = -eps; epsTy = EPTY; } else if (-eps > epsT - 1e-12) epsTy = Math.max(epsTy, EPTY);
  }
  return { c, theta, Pn: P, My, Mz, epsT, epsTy, phi: phiOf(epsT, epsTy, !!s.spiral) };
}
/** Po of Equation 22.4.2.2 (fy at most 80,000 psi), with strands 22.4.2.3, the largest design axial strength φPn,max (Table 22.4.2.1), and pure tension, in which a strand counts with fpy at most (22.4.3.1). */
export function axialLimits(s: ColumnSection): { Po: number; phiPmax: number; phiPt: number; Ast: number } {
  const Ast = s.bars.reduce((t, b) => t + b.A, 0), St = s.strands ?? [], Apt = St.reduce((t, b) => t + b.A, 0), Po = 0.85 * s.fc * (grossArea(s) - Ast - Apt) + Math.min(s.fy, 80000) * Ast - St.reduce((t, b) => t + b.A * (b.fse - ECU * b.Ep), 0);
  return { Po, phiPmax: (s.spiral ? 0.75 * 0.85 : 0.65 * 0.80) * Po, phiPt: 0.9 * (s.fy * Ast + St.reduce((t, b) => t + b.A * FPY * b.stress(Infinity), 0)), Ast };
}
export function checkSection(s: ColumnSection): void {
  if (!(s.h > 0) || (s.shape === 'rect' && !(s.b > 0)) || !(s.fc > 0) || !(s.fy > 0)) throw new Error('Column dimensions and strengths must be positive');
  if (s.fc < 2500) throw new Error(`f′c = ${s.fc.toFixed(0)} psi (${(s.fc * 0.00689476).toFixed(1)} MPa) is less than the 2500 psi (17 MPa) that ACI 318-19 requires (Table 19.2.1.1). Check the units.`);
  if (s.fy > 100500) throw new Error(`fy = ${(s.fy / 1000).toFixed(0)} ksi (${(s.fy * 0.00689476).toFixed(0)} MPa) is more than the 100 ksi (690 MPa) that ACI 318-19 permits for longitudinal bars (Table 20.2.2.4(a)). Check the units.`);
  if (!s.bars.length || s.bars.some(b => !(b.A > 0))) throw new Error('A column needs longitudinal bars with a positive area');
  for (const b of s.bars) if (s.shape === 'circle' ? Math.hypot(b.y, b.z) >= s.h / 2 : Math.abs(b.y) >= s.b / 2 || Math.abs(b.z) >= s.h / 2) throw new Error('A longitudinal bar lies outside the concrete section. Check the cover and the section size.');
}

/** Points of the interaction curve for a compression side in direction θ, from pure compression to pure tension. */
export function interactionCurve(s: ColumnSection, theta: number, n = 60): Point[] {
  // Equal steps of the angle whose tangent is c over the depth: close points where the curve bends, and both ends included.
  const D = reach(s, theta) + reach(s, theta + Math.PI), out: Point[] = [];
  for (let i = 0; i <= n; i++) { const w = Math.PI / 2 * (1 - i / n), c = i === 0 ? 1e7 * D : i === n ? 1e-7 * D : D * Math.tan(w); out.push(strengthAt(s, theta, c)); }
  return out;
}
/** Neutral axis for a nominal axial force Pn (compression positive), by bisection. */
export function neutralAxis(s: ColumnSection, theta: number, Pn: number): Point {
  let lo = 1e-6 * s.h, hi = 1e4 * (s.h + s.b); for (let i = 0; i < 200; i++) { const m = Math.sqrt(lo * hi); if (strengthAt(s, theta, m).Pn < Pn) lo = m; else hi = m; }
  return strengthAt(s, theta, Math.sqrt(lo * hi));
}
export interface Capacity { /** Demand over capacity along the ray from the origin through (Pu, Muy, Muz). */ ratio: number; point: Point; phiPn: number; phiMy: number; phiMz: number; /** The largest axial force governs: φPn,max, or in tension with strands φPnt,max. */ capped: boolean }
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/**
 * The point of the nominal surface on the ray through (Pu, My, Mz), searched over all directions θ of the compression side. It is
 * needed when the steel is not symmetric: under a large axial force the compression side can then lie opposite to the moment, and
 * with an axial force alone the strain is not uniform. For each θ the depth c follows from the ratio of the axial force to the
 * moment along θ; the moment across θ then has to fit too. Of several points the one with the smallest design strength counts.
 */
function rayPoint(s: ColumnSection, Pu: number, My: number, Mz: number): Point | null {
  const h = s.h, D = s.h + (s.shape === 'circle' ? 0 : s.b), N = 90; let best: Point | null = null, low = Infinity;
  const at = (th: number): { p: Point; r: number; k: number; ok: boolean } => {
    const cy = Math.cos(th), cz = Math.sin(th), Mn = My * cz + Mz * cy, Mt = My * cy - Mz * cz, target = Math.atan2(Pu * h, Mn), ang = (p: Point) => Math.atan2(p.Pn * h, p.My * cz + p.Mz * cy); let lo = Math.log(1e-7 * D), hi = Math.log(1e6 * D);
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (ang(strengthAt(s, th, Math.exp(m))) < target) lo = m; else hi = m; } const p = strengthAt(s, th, Math.exp((lo + hi) / 2)), Q = Math.hypot(Pu * h, Mn), R = Math.hypot(p.Pn * h, p.My * cz + p.Mz * cy);
    return { p, r: (p.My * cy - p.Mz * cz) * Q - Mt * R, k: p.phi * R / Q, ok: Math.abs(ang(p) - target) < 1e-3 };
  };
  let a = 0.0137, qa = at(a); for (let i = 1; i <= N; i++) { const b = 0.0137 + 2 * Math.PI * i / N, qb = at(b); if (qa.ok && qb.ok && qa.r < 0 !== qb.r < 0) { let lo = a, hi = b; const neg = qa.r < 0; for (let j = 0; j < 45; j++) { const m = (lo + hi) / 2; if (at(m).r < 0 === neg) lo = m; else hi = m; } const q = at((lo + hi) / 2); if (q.ok && q.k < low) { low = q.k; best = q.p; } } a = b; qa = qb; }
  return best;
}
/**
 * Where the ray from zero force through the demand leaves the design strength surface. φ scales the force and the moments of
 * a point together, so it does not change its direction: for each θ one depth c has the eccentricity of the demand, and one θ
 * has the direction of its moment. Both are found by bisection. This is the exact inclined neutral axis, not an approximation
 * from uniaxial curves. φPn is then limited to φPn,max.
 */
export function capacity(s: ColumnSection, Pu: number, Muy: number, Muz: number): Capacity {
  const lim = axialLimits(s), Mu = Math.hypot(Muy, Muz), D = s.h + (s.shape === 'circle' ? 0 : s.b);
  if (!(Mu > 1e-9 * lim.Po * s.h)) {
    // No moment: the axial limits themselves, unless the steel is not symmetric.
    const cap = Pu >= 0 ? lim.phiPmax : -lim.phiPt, end = strengthAt(s, 0, Pu >= 0 ? 1e7 * D : 1e-7 * D), q = Pu !== 0 && Math.hypot(end.My, end.Mz) > 1e-5 * Math.abs(end.Pn) * s.h ? rayPoint(s, Pu, 0, 0) : null;
    if (q && Math.abs(q.phi * q.Pn) < Math.abs(cap)) return { ratio: Pu / (q.phi * q.Pn), point: q, phiPn: q.phi * q.Pn, phiMy: 0, phiMz: 0, capped: false }; return { ratio: Pu === 0 ? 0 : Pu / cap, point: strengthAt(s, 0, Pu >= 0 ? 1e7 * D : 1e-7 * D), phiPn: cap, phiMy: 0, phiMz: 0, capped: Pu > 0 };
  }
  const want = Math.atan2(Muy, Muz), sy = Math.sin(want), cz = Math.cos(want), target = Math.atan2(Pu, Mu);
  /** The depth c for which axial force and moment (in the direction of the demand) have the ratio of the demand. */
  const along = (th: number, n = 60): Point => { let lo = Math.log(1e-6 * D), hi = Math.log(1e6 * D); for (let i = 0; i < n; i++) { const m = (lo + hi) / 2, p = strengthAt(s, th, Math.exp(m)); if (Math.atan2(p.Pn, p.My * sy + p.Mz * cz) < target) lo = m; else hi = m; } return strengthAt(s, th, Math.exp((lo + hi) / 2)); };
  const off = (p: Point) => wrap(Math.atan2(p.My, p.Mz) - want);
  const solve = (a: number, b: number): Point => { for (let k = 0; k < 50; k++) { const m = (a + b) / 2; if (off(along(m)) <= 0) a = m; else b = m; } return along((a + b) / 2); };
  let best = along(want), e = Math.abs(off(best)); const take = (p: Point) => { const q = Math.abs(off(p)); if (q < e) { e = q; best = p; } };
  if (e > 1e-10) take(solve(want - Math.PI / 2 + 1e-6, want + Math.PI / 2 - 1e-6));
  if (e > 1e-6) { let fa = -1, a = want - Math.PI / 2 + 1e-6; for (let i = 1; i <= 60 && e > 1e-6; i++) { const t = want - Math.PI / 2 + Math.PI * i / 60 - 1e-6, f = off(along(t)); if (fa <= 0 && f > 0) take(solve(a, t)); a = t; fa = f; } }
  const mb = best.My * sy + best.Mz * cz, miss = Math.abs(best.Pn * s.h * Mu - mb * Pu * s.h) / (Math.hypot(best.Pn * s.h, mb) * Math.hypot(Pu * s.h, Mu)); if (!(miss < 1e-5) || !(mb > 0) || e > 1e-3) best = rayPoint(s, Pu, Muy, Muz) ?? best;
  const phiPn = best.phi * best.Pn, phiMy = best.phi * best.My, phiMz = best.phi * best.Mz, m = phiMy * sy + phiMz * cz;
  let ratio = Math.abs(Pu) * s.h > Mu ? Pu / phiPn : Mu / m; const axial = Pu >= 0 ? Pu / lim.phiPmax : s.strands?.length ? -Pu / lim.phiPt : 0, capped = axial > ratio; if (capped) ratio = axial;
  return { ratio, point: best, phiPn, phiMy, phiMz, capped };
}
/** The design strength surface as triangles, for a quick estimate of the ratio. The triangles lie inside the convex surface, so the estimate is on the high side by a few percent at most. */
export function strengthSurface(s: ColumnSection, nt = 36, nc = 36): (Pu: number, Muy: number, Muz: number) => number {
  const h = s.h, pts = Array.from({ length: nt }, (_, i) => interactionCurve(s, 2 * Math.PI * i / nt, nc).map(p => [p.phi * p.Pn, p.phi * p.My / h, p.phi * p.Mz / h])), cap = axialLimits(s).phiPmax, tri: number[][] = [];
  for (let i = 0; i < nt; i++) for (let j = 0; j < nc; j++) { const a = pts[i][j], b = pts[(i + 1) % nt][j], c = pts[(i + 1) % nt][j + 1], d = pts[i][j + 1]; for (const [p, q, r] of [[a, b, c], [a, c, d]]) {
    // Plane n·x = 1 through the triangle, and the inverse of its corner matrix for the test of the ray.
    const det = p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0]); if (Math.abs(det) < 1e-12 * cap ** 3) continue;
    const cr = (u: number[], w: number[]) => [(u[1] * w[2] - u[2] * w[1]) / det, (u[2] * w[0] - u[0] * w[2]) / det, (u[0] * w[1] - u[1] * w[0]) / det]; tri.push([...cr(q, r), ...cr(r, p), ...cr(p, q)]);
  } }
  return (Pu, Muy, Muz) => {
    const y = Muy / h, z = Muz / h; let best = Pu > 0 ? Pu / cap : 0;
    // Weights of the corners that give the demand; all positive when the ray passes through the triangle, and their sum is the ratio.
    for (const t of tri) { const a = t[0] * Pu + t[1] * y + t[2] * z, b = t[3] * Pu + t[4] * y + t[5] * z, c = t[6] * Pu + t[7] * y + t[8] * z; if (a >= -1e-9 && b >= -1e-9 && c >= -1e-9 && a + b + c > best) best = a + b + c; }
    return best;
  };
}

// ---- slenderness (6.6.4) -----------------------------------------------------------------------------------------------
export interface SlenderInput { /** Unsupported length [in] and effective length factor. */ lu: number; k: number; Pu: number; /** End moments with M2 the larger in absolute value and M1/M2 negative for single curvature (6.6.4.5.3). */ M1: number; M2: number; /** Transverse loads between the supports: Cm = 1. */ transverse?: boolean; betaDns?: number; /** Stiffness of 6.6.4.4.4: (a) 0.4 Ec Ig, (b) with the bars, (c) Ec I with I of Table 6.6.3.1.1(b). */ stiffness?: 'a' | 'b' | 'c'; /** Modulus of the concrete [psi], if not 57,000 √f′c. */ Ec?: number; /** Column of a sway frame: its effective length factor with sidesway, for the limit of 22 on klu/r (6.2.5.1(a)). */ kSway?: number }
export interface Slender { r: number; klr: number; limit: number; slender: boolean; Cm: number; EI: number; Pc: number; delta: number; M2min: number; Mc: number; tooSlender: boolean; /** Gross moment of inertia, that of the bars, and I of stiffness (c). */ Ig: number; Ise: number; I: number }
/** Modulus of normalweight concrete (19.2.2.1(b)) [psi]. */
export const EcOf = (fc: number) => 57000 * Math.sqrt(fc);
/** Moment of inertia of the gross section and of the bars for bending about y (compression on ±z) or z. */
export function inertias(s: ColumnSection, axis: 'y' | 'z'): { Ig: number; Ise: number } {
  if (s.shape === 'any') { const m = ringMoments(s.rings!); return { Ig: axis === 'y' ? m[3] : m[4], Ise: s.bars.reduce((t, b) => t + b.A * (axis === 'y' ? b.z : b.y) ** 2, 0) }; }
  return { Ig: s.shape === 'circle' ? Math.PI * s.h ** 4 / 64 : axis === 'y' ? s.b * s.h ** 3 / 12 : s.h * s.b ** 3 / 12, Ise: s.bars.reduce((t, b) => t + b.A * (axis === 'y' ? b.z : b.y) ** 2, 0) };
}
/** I of a column for stiffness (c), Table 6.6.3.1.1(b): (0.80 + 25 Ast/Ag)(1 − Mu/(Pu h) − 0.5 Pu/Po) Ig, between 0.35 Ig and 0.875 Ig. */
export function columnInertia(s: ColumnSection, h: number, Ig: number, Pu: number, Mu: number): number { const { Po, Ast } = axialLimits(s), k = (0.8 + 25 * Ast / grossArea(s)) * (1 - Math.abs(Mu) / (Pu * h) - 0.5 * Pu / Po); return Ig * Math.min(0.875, Math.max(0.35, k)); }
/** Magnified moment of a column about one axis, in a nonsway frame or along the length of a column in a sway frame (6.6.4.5, 6.6.4.6.4). Lengths in, forces lb, moments lb·in. */
export function magnify(s: ColumnSection, axis: 'y' | 'z', o: SlenderInput): Slender {
  const h = s.shape === 'circle' || axis === 'y' ? s.h : s.b, { Ig, Ise } = inertias(s, axis), r = Math.sqrt(Ig / grossArea(s)), klr = (o.kSway ?? o.k) * o.lu / r, M2 = Math.abs(o.M2), q = M2 > 0 ? o.M1 / o.M2 : -1, ratio = M2 > 0 ? Math.max(-1, Math.min(1, q)) : -1;
  const limit = o.kSway !== undefined ? 22 : Math.min(40, 34 + 12 * (o.transverse ? -1 : ratio)), M2min = Math.max(0, o.Pu) * (0.6 + 0.03 * h), slender = klr > limit && o.Pu > 0;
  // With the minimum moment above the calculated one, Cm is 1 or that of the calculated end moments; 1 is the safe choice (6.6.4.5.4).
  const Cm = o.transverse || M2min > M2 ? 1 : 0.6 - 0.4 * ratio, bd = 1 + (o.betaDns ?? 0.6), Ec = o.Ec ?? EcOf(s.fc), I = o.stiffness === 'c' ? columnInertia(s, h, Ig, Math.max(1e-9, o.Pu), Math.max(M2, M2min)) : 0, EI = o.stiffness === 'a' ? 0.4 * Ec * Ig / bd : o.stiffness === 'c' ? Ec * I / bd : (0.2 * Ec * Ig + ES * Ise) / bd, Pc = o.k * o.lu > 0 ? Math.PI ** 2 * EI / (o.k * o.lu) ** 2 : Infinity;
  const den = 1 - Math.max(0, o.Pu) / (0.75 * Pc), tooSlender = slender && den <= 0, delta = !slender ? 1 : tooSlender ? Infinity : Math.max(1, Cm / den);
  return { r, klr, limit, slender, Cm, EI, Pc, delta, M2min, Mc: slender ? delta * Math.max(M2, M2min) : M2, tooSlender, Ig, Ise, I };
}

// ---- shear (22.5) ---------------------------------------------------------------------------------------------------------
export interface ShearInput { Vu: number; /** Axial force with Vu, compression positive. */ Nu: number; /** Area of the legs across the shear and spacing of the ties [in]. */ Av: number; s: number; fyt: number; lambda?: number }
export interface ShearCheck { bw: number; d: number; rhoW: number; Vc: number; Vs: number; VsMax: number; phiVn: number; AvMin: number; hasMin: boolean; needsMin: boolean; lambdaS: number; ratio: number }
/** One-way shear along z (axis 'z') or y with axial force, Table 22.5.5.1; circular sections with d = 0.8 D (22.5.2.2). */
export function columnShear(c: ColumnSection, axis: 'y' | 'z', o: ShearInput): ShearCheck {
  const lam = o.lambda ?? 1, circ = c.shape === 'circle', h = circ || axis === 'z' ? c.h : c.b, bw = circ ? c.h : axis === 'z' ? c.b : c.h, at = (b: Bar) => (circ || axis === 'z' ? b.z : b.y);
  // d: to the centroid of the bars in the tension half. ρw: bars more than two thirds of the depth from the compression face (R22.5.5.1).
  const tens = c.bars.filter(b => at(b) < -1e-9 * h), At = tens.reduce((t, b) => t + b.A, 0), d = circ ? 0.8 * h : At > 0 ? h / 2 - tens.reduce((t, b) => t + b.A * at(b), 0) / At : 0.8 * h, low = c.bars.filter(b => h / 2 - at(b) > 2 / 3 * h - 1e-9 * h).reduce((t, b) => t + b.A, 0);
  const rootFc = Math.min(100, Math.sqrt(c.fc)), fyt = Math.min(o.fyt, 60000), Ag = grossArea(c), rhoW = low / (bw * d), axial = Math.min(o.Nu / (6 * Ag), 0.05 * c.fc), AvMin = o.s > 0 ? Math.max(0.75 * rootFc, 50) * bw * o.s / fyt : 0, hasMin = o.Av > 0 && o.s > 0 && o.Av >= 0.999 * AvMin;
  const lambdaS = Math.min(1, Math.sqrt(2 / (1 + d / 10))), eqC = 8 * lam * Math.cbrt(rhoW) * rootFc + axial, a = 2 * lam * rootFc + axial, v = hasMin ? Math.max(a, eqC) : 8 * lambdaS * lam * Math.cbrt(rhoW) * rootFc + axial;
  const Vc = Math.max(0, Math.min(v, 5 * lam * rootFc)) * bw * d, VsMax = 8 * rootFc * bw * d, Vs = o.Av > 0 && o.s > 0 ? Math.min(o.Av * fyt * d / o.s, VsMax) : 0, phiVn = 0.75 * (Vc + Vs), Vu = Math.abs(o.Vu);
  return { bw, d, rhoW, Vc, Vs, VsMax, phiVn, AvMin, hasMin, needsMin: Vu > 0.375 * Vc && !hasMin, lambdaS, ratio: phiVn > 0 ? Vu / phiVn : Vu > 0 ? Infinity : 0 };
}

// ---- bar layouts ------------------------------------------------------------------------------------------------------------
/** Bars around a rectangle: `ny` bars along each face parallel to y and `nz` along each face parallel to z, corners counted in both; `cover` to the bar centers. */
export function rectBars(b: number, h: number, ny: number, nz: number, A: number, cover: number): Bar[] {
  if (ny < 2 || nz < 2) throw new Error('A rectangular column needs at least 2 bars along each face (the corner bars)');
  const Y = b / 2 - cover, Z = h / 2 - cover, out: Bar[] = []; if (!(Y > 0 && Z > 0)) throw new Error('The cover to the bar centers is too large for the section');
  for (let i = 0; i < ny; i++) for (const s of [-1, 1]) out.push({ y: -Y + 2 * Y * i / (ny - 1), z: s * Z, A });
  for (let j = 1; j < nz - 1; j++) for (const s of [-1, 1]) out.push({ y: s * Y, z: -Z + 2 * Z * j / (nz - 1), A });
  return out;
}
/** `n` bars on a circle, the first at the top (+z). */
export function ringBars(D: number, n: number, A: number, cover: number): Bar[] {
  const R = D / 2 - cover; if (n < 4) throw new Error('A circular column needs at least 4 bars (6 with spirals)'); if (!(R > 0)) throw new Error('The cover to the bar centers is too large for the section');
  return Array.from({ length: n }, (_, i) => ({ y: R * Math.sin(2 * Math.PI * i / n), z: R * Math.cos(2 * Math.PI * i / n), A }));
}
