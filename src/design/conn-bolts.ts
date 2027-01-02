/**
 * Bolts by AISC 360-22 (or 360-16), Section J3, and groups of bolts under an eccentric load. Kips, inches, ksi.
 *
 *   J3-1   Rn = Fn Ab,  φ = 0.75, Ω = 2.00         Table J3.2: Group 120 (A325) 90, 54 N, 68 X;  Group 150 (A490) 113, 68 N, 84 X;  A307 45, 27
 *   J3-3   F′nt = 1.3 Fnt − Fnt frv/(φ Fnv) <= Fnt                 (ASD: Ω Fnt/Fnv)
 *   J3-4   slip: Rn = μ Du hf Tb ns,  Du = 1.13,  φ = 1.00 / 0.85 / 0.70 by the kind of hole;  J3-5  ksc = 1 − Tu/(Du Tb nb)
 *   Table J3.2, note: end-loaded joints with a pattern longer than 38 in. (950 mm) along the force count with 83.3 % of Fnv
 *   J3-6   bearing 2.4 d t Fu (3.0 without regard to the deformation), tearout 1.2 lc t Fu (1.5);  slots across the force 2.0 and 1.0
 *
 * The same equations stand in Section J3.10 of 360-16 and J3.11 of 360-22; 360-22 writes bearing and tearout as J3-6a to J3-6f too.
 *
 * Eccentric load in the plane of the bolts:
 *   elastic: every bolt carries P/n, and M r/Σr² across its radius;
 *   instantaneous center (Crawford and Kulak, J. Struct. Div. ASCE 97(ST3), 1971; Brandt, Engineering Journal 19(2), 1982):
 *            R = Rult (1 − e^(−10 Δ))^0.55, with Δ = 0.34 in. at the farthest bolt and in proportion to the distance at the others.
 */
import type { Edition, Method } from './aisc360';
import { need, solve3 } from './limits';

export type Holes = 'STD' | 'OVS' | 'SSL' | 'LSL';
export const HOLES: Holes[] = ['STD', 'OVS', 'SSL', 'LSL'];
export const HOLE_NAMES: Record<Holes, string> = { STD: 'standard holes', OVS: 'oversized holes', SSL: 'short slots', LSL: 'long slots' };
export interface Bolt { name: string; d: number; Ab: number; metric: boolean; grade: string; threads: 'N' | 'X'; Fnt: number; Fnv: number; /** Minimum pretension [kip]; 0 = not in Table J3.1. */ Tb: number; /** Length of the pattern along the force when it is so long that Fnv is reduced (see `longPattern`). */ long?: number }
const MPA = 1 / 6.894757293, KN = 1 / 4.4482216152605, MM = 1 / 25.4;
/** Nominal strengths of Table J3.2 [ksi]; for metric bolts the values that the table gives in MPa. */
const GRADES: Record<string, { label: string; t: number; n: number; x: number; tm: number; nm: number; xm: number }> = {
  A325: { label: 'A325 (Group 120)', t: 90, n: 54, x: 68, tm: 620, nm: 372, xm: 469 }, A490: { label: 'A490 (Group 150)', t: 113, n: 68, x: 84, tm: 780, nm: 469, xm: 579 },
  F3148: { label: 'F3148 (Group 144)', t: 108, n: 65, x: 81, tm: 745, nm: 448, xm: 558 }, A307: { label: 'A307', t: 45, n: 27, x: 27, tm: 310, nm: 186, xm: 186 },
};
const US_SIZES: [string, number, number, number][] = [['1/2', 0.5, 12, 15], ['5/8', 0.625, 19, 24], ['3/4', 0.75, 28, 35], ['7/8', 0.875, 39, 49], ['1', 1, 51, 64], ['1-1/8', 1.125, 64, 80], ['1-1/4', 1.25, 81, 102], ['1-3/8', 1.375, 97, 121], ['1-1/2', 1.5, 118, 148]];
const M_SIZES: [number, number, number][] = [[16, 91, 114], [20, 142, 179], [22, 176, 221], [24, 205, 257], [27, 267, 334], [30, 326, 408], [36, 475, 595]];
/** "3/4 in A325-N", "7/8 A490-X", "M20 A325-N", "M24 8.8-X". Classes 8.8 and 10.9 are read as Groups 120 and 150. */
export function readBolt(text: string): Bolt {
  const t = String(text ?? '').trim(), m = /^(?:M\s*(\d+)|([\d./ -]*\d)\s*(?:in\.?|"|″)?|(\d+)\s*mm)\s*[,\s]\s*(?:ASTM\s*)?(?:F3125\s*)?(?:Gr(?:ade|\.)?\s*)?(A325|A490|F1852|F2280|F3148|A307|8\.8|10\.9|Group\s*1[245]0|Group\s*144)M?\s*(?:-?\s*(?:SC-?)?([NX]))?$/i.exec(t.replace(/[–—]/g, '-'));
  need(!!m, `"${t}" is not understood. Write the bolt as size, grade and threads, for example "3/4 in A325-N" or "M20 A490-X" (N = threads in the shear plane, X = excluded).`);
  const g = m![4].toUpperCase().replace(/\s+/g, ''), key = g === 'F1852' || g === '8.8' || g === 'GROUP120' ? 'A325' : g === 'F2280' || g === '10.9' || g === 'GROUP150' ? 'A490' : g === 'GROUP144' ? 'F3148' : g, G = GRADES[key], threads = (m![5]?.toUpperCase() ?? 'N') as 'N' | 'X', hi = key === 'A490', has = key === 'A325' || key === 'A490', mm = m![1] ?? m![3];
  if (mm) { const s = M_SIZES.find(q => q[0] === Number(mm)); need(!!s, `M${mm} is not in the tables. Sizes: ${M_SIZES.map(q => 'M' + q[0]).join(', ')}.`); const d = s![0] * MM; return { name: `M${mm} ${G.label}`, d, Ab: Math.PI * d * d / 4, metric: true, grade: key, threads, Fnt: G.tm * MPA, Fnv: (threads === 'X' ? G.xm : G.nm) * MPA, Tb: has ? s![hi ? 2 : 1] * KN : 0 }; }
  const q = /^(?:(\d+)[ -]+)?(\d+)\/(\d+)$/.exec(m![2].trim()), d = q ? Number(q[1] ?? 0) + Number(q[2]) / Number(q[3]) : Number(m![2]), s = US_SIZES.find(r => Math.abs(r[1] - d) < 0.002); need(!!s, `A bolt of ${m![2].trim()} in is not in the tables. Sizes: ${US_SIZES.map(r => r[0]).join(', ')} in.`);
  return { name: `${s![0]} in ${G.label}`, d: s![1], Ab: Math.PI * s![1] ** 2 / 4, metric: false, grade: key, threads, Fnt: G.t, Fnv: threads === 'X' ? G.x : G.n, Tb: has ? s![hi ? 3 : 2] : 0 };
}
/** Hole of Tables J3.3 and J3.3M: width across and length along the slot [in]. */
export function holeSize(b: Bolt, h: Holes): { w: number; l: number } {
  if (b.metric) {
    const d = Math.round(b.d / MM), i = [16, 20, 22, 24, 27, 30].indexOf(d), big = i < 0, std = big ? d + 3 : [18, 22, 24, 27, 30, 33][i], ovs = big ? d + 8 : [20, 24, 28, 30, 35, 38][i], ssl = big ? d + 10 : [22, 26, 30, 32, 37, 40][i], lsl = big ? 2.5 * d : [40, 50, 55, 60, 67, 75][i];
    return h === 'STD' ? { w: std * MM, l: std * MM } : h === 'OVS' ? { w: ovs * MM, l: ovs * MM } : { w: std * MM, l: (h === 'SSL' ? ssl : lsl) * MM };
  }
  const d = b.d, std = d >= 0.999 ? d + 1 / 8 : d + 1 / 16, ovs = d < 0.55 ? 5 / 8 : d < 0.95 ? d + 3 / 16 : d < 1.05 ? 1.25 : d + 5 / 16, ssl = d < 0.55 ? 11 / 16 : d < 0.95 ? d + 1 / 4 : d < 1.05 ? 1 + 5 / 16 : d + 3 / 8;
  return h === 'STD' ? { w: std, l: std } : h === 'OVS' ? { w: ovs, l: ovs } : { w: std, l: h === 'SSL' ? ssl : 2.5 * d };
}
/** Damage of the edge of a hole that counts in net areas, B4.3b: 1/16 in. (2 mm). */
export const holeDamage = (b: Bolt): number => (b.metric ? 2 * MM : 1 / 16);
/** Least distance from the center of a standard hole to an edge, Tables J3.4 and J3.4M. */
export function minEdge(b: Bolt): number {
  if (b.metric) { const d = Math.round(b.d / MM), i = [16, 20, 22, 24, 27, 30, 36].indexOf(d); return (i < 0 ? 1.25 * d : [22, 26, 28, 30, 34, 38, 46][i]) * MM; }
  const t: [number, number][] = [[0.5, 0.75], [0.625, 0.875], [0.75, 1], [0.875, 1.125], [1, 1.25], [1.125, 1.5], [1.25, 1.625]], q = t.find(r => Math.abs(r[0] - b.d) < 0.002); return q ? q[1] : 1.25 * b.d;
}
/** The bolt as it counts in a pattern of this length along the force: beyond 38 in. (950 mm) with 83.3 % of Fnv (note to Table J3.2, for end-loaded joints; used for every joint here, which is on the safe side for the end of a beam). */
export const longPattern = (b: Bolt, length: number): Bolt => (length > (b.metric ? 950 * MM : 38) + 1e-6 && !b.long ? { ...b, Fnv: 0.833 * b.Fnv, long: length } : b);
export const longText = (b: Bolt) => (f: { d: (x: number) => string; s: (x: number) => string }): string => `The pattern is ${f.d(b.long!)} long in the direction of the force, more than 38 in. (950 mm): $F_{nv}$ counts with 83.3 %, ${f.s(b.Fnv)}  (note to Table J3.2)`;
/** Length of a pattern along a direction. */
export const extent = (pts: P2[], ux: number, uy: number): number => { const q = pts.map(p => p.x * ux + p.y * uy); return Math.max(...q) - Math.min(...q); };
/** Refuses holes that overlap. */
export function apart(pts: P2[], h: HoleShape): void { for (let i = 0; i < pts.length; i++) for (let k = i + 1; k < pts.length; k++) { const dx = pts[i].x - pts[k].x, dy = pts[i].y - pts[k].y; need(Math.hypot(dx / h.x, dy / h.y) > 1, `The holes overlap: bolts ${(Math.hypot(dx, dy)).toFixed(2)} in (${(25.4 * Math.hypot(dx, dy)).toFixed(0)} mm) apart have holes of ${h.x.toFixed(2)} × ${h.y.toFixed(2)} in (${(25.4 * h.x).toFixed(0)} × ${(25.4 * h.y).toFixed(0)} mm).`); } }
/** Nominal strength of one bolt in shear. */
export const boltShear = (b: Bolt, planes = 1): number => b.Fnv * b.Ab * planes;
/** Nominal tensile stress reduced by the shear stress that is required of the bolt (J3-3a, J3-3b). */
export function tensionWithShear(b: Bolt, frv: number, m: Method): number { const k = m === 'ASD' ? 2 * b.Fnt / b.Fnv : b.Fnt / (0.75 * b.Fnv); return Math.max(0, Math.min(b.Fnt, 1.3 * b.Fnt - k * frv)); }
/** Factors for slip: φ and Ω by the kind of hole and the direction of the slot (J3.8 of 360-16, J3.9 of 360-22). */
export function slipFactors(h: Holes, along: boolean): { phi: number; omega: number; text: string } { return h === 'STD' || (h === 'SSL' && !along) ? { phi: 1, omega: 1.5, text: h === 'STD' ? 'standard holes' : 'short slots across the force' } : h === 'LSL' ? { phi: 0.7, omega: 2.14, text: 'long slots' } : { phi: 0.85, omega: 1.76, text: h === 'OVS' ? 'oversized holes' : 'short slots along the force' }; }
export const slipStrength = (b: Bolt, mu: number, planes: number, hf = 1): number => mu * 1.13 * hf * b.Tb * planes;

// ---- eccentric load ------------------------------------------------------------------------------------------------------
export interface P2 { x: number; y: number }
export interface GroupLoad { Px: number; Py: number; /** Moment about the centroid of the group, counterclockwise. */ M: number }
/** Force that the plate puts on each bolt for the given load. */
export function elasticForces(pts: P2[], L: GroupLoad): P2[] {
  const n = pts.length, cx = pts.reduce((s, q) => s + q.x, 0) / n, cy = pts.reduce((s, q) => s + q.y, 0) / n, J = pts.reduce((s, q) => s + (q.x - cx) ** 2 + (q.y - cy) ** 2, 0); need(J > 0 || Math.abs(L.M) < 1e-9, 'One bolt alone cannot resist a moment in its plane.');
  return pts.map(q => ({ x: L.Px / n - (J > 0 ? L.M * (q.y - cy) / J : 0), y: L.Py / n + (J > 0 ? L.M * (q.x - cx) / J : 0) }));
}
export interface Center { /** Strength of the group over that of one unit: |P|/Rult, or |M|/Rult for a moment alone. */ C: number; /** Instantaneous center, from the centroid; null when the load is not eccentric. */ at: P2 | null; /** Force on each unit for a load of one. */ f: P2[] }
/** The instantaneous center: `start` is a first guess; `resist` gives the force of every unit (as a share of Rult) for a center, along the motion of a counterclockwise turn. Coordinates from the centroid. */
export function instantaneous(pts: P2[], L: GroupLoad, J: number, n: number, resist: (c: P2) => P2[], start?: P2): Center {
  const P = Math.hypot(L.Px, L.Py), size = Math.sqrt(J / n), s = L.M < 0 ? -1 : 1, moment = P * 1e7 * size < Math.abs(L.M), px = moment ? 0 : L.Px / P, py = moment ? 0 : L.Py / P, e = moment ? 1 : Math.abs(L.M) / P;
  const sum = (c: P2) => { const f = resist(c).map(q => ({ x: s * q.x, y: s * q.y })); let x = 0, y = 0, m = 0; f.forEach((q, i) => { x += q.x; y += q.y; m += pts[i].x * q.y - pts[i].y * q.x; }); return { f, x, y, m }; };
  // Residuals: the resultant must be parallel to the load (component across it is zero), and its moment about the centroid must be e times its size.
  const res = (c: P2): [number, number] => { const q = sum(c); return moment ? [q.x, q.y] : [q.x * py - q.y * px, (q.m * s - e * (q.x * px + q.y * py)) / (size + e)]; };
  let c: P2 = start ? start : moment ? { x: 0, y: 0 } : { x: -s * py * J / (n * e), y: s * px * J / (n * e) }, r = res(c), best = Math.hypot(...r);
  for (let it = 0; it < 200 && best > 1e-11 * n; it++) {
    const h = 1e-6 * (size + Math.hypot(c.x, c.y)), a = res({ x: c.x + h, y: c.y }), b = res({ x: c.x, y: c.y + h }), d = solve3([[(a[0] - r[0]) / h, (b[0] - r[0]) / h], [(a[1] - r[1]) / h, (b[1] - r[1]) / h]], [-r[0], -r[1]]); if (!d) break;
    let t = 1, done = false; for (let k = 0; k < 30; k++, t /= 2) { const q = { x: c.x + t * d[0], y: c.y + t * d[1] }, v = res(q), g = Math.hypot(...v); if (g < best) { c = q; r = v; best = g; done = true; break; } } if (!done) break;
  }
  need(best < 1e-6 * n, 'The instantaneous center was not found for this group and load. Use the elastic method.');
  const q = sum(c), C = moment ? Math.abs(q.m) : q.x * px + q.y * py; return { C, at: c, f: q.f.map(v => ({ x: v.x / C, y: v.y / C })) };
}
/**
 * Coefficient C of a bolt group by the instantaneous center method (Part 7 of the AISC Manual uses the same law). With `own`, the strength of bolt i in a direction as a share of
 * Rult, this is the modified method of Denavit et al. (Bolt tearout, AISC reports of 2021 and FRR-2024-04): every bolt follows the law up to the least of its own strengths in
 * shear, bearing and tearout in the direction of its force. Sixteen tests of theirs reached 1.25 times its prediction on average. Without eccentricity it is the sum over the bolts.
 */
export function boltCenter(pts: P2[], L: GroupLoad, own?: (i: number, ux: number, uy: number) => number): Center {
  const n = pts.length, cx = pts.reduce((s, q) => s + q.x, 0) / n, cy = pts.reduce((s, q) => s + q.y, 0) / n, o = pts.map(q => ({ x: q.x - cx, y: q.y - cy })), J = o.reduce((s, q) => s + q.x ** 2 + q.y ** 2, 0), P = Math.hypot(L.Px, L.Py);
  if (Math.abs(L.M) <= 1e-7 * P * Math.max(1, Math.sqrt(J / n))) { const k = pts.map((_, i) => own?.(i, L.Px / P, L.Py / P) ?? 1), C = k.reduce((a, q) => a + q, 0); return { C, at: null, f: k.map(q => ({ x: L.Px / P * q / (C || 1), y: L.Py / P * q / (C || 1) })) }; }
  need(n > 1, 'One bolt alone cannot resist a moment in its plane.');
  const s = L.M < 0 ? -1 : 1, free = own ? boltCenter(pts, L).at! : undefined; return instantaneous(o, L, J, n, c => { const r = o.map(q => Math.hypot(q.x - c.x, q.y - c.y)), rm = Math.max(...r); return o.map((q, i) => { if (r[i] < 1e-12 * rm) return { x: 0, y: 0 }; const ux = -(q.y - c.y) / r[i], uy = (q.x - c.x) / r[i], R = (1 - Math.exp(-10 * 0.34 * r[i] / rm)) ** 0.55 * (own?.(i, s * ux, s * uy) ?? 1); return { x: -R * (q.y - c.y) / r[i], y: R * (q.x - c.x) / r[i] }; }); }, free);
}

// ---- bearing and tearout --------------------------------------------------------------------------------------------------
/** A connected part around the bolts: thickness, tensile strength, and its edges as distances from the outermost bolts (Infinity = far). */
export interface Ply { name: string; t: number; Fu: number; left: number; right: number; bottom: number; top: number }
export interface HoleShape { /** Size along x and y [in]. */ x: number; y: number; slot: null | 'x' | 'y'; kind: Holes }
export const holeShape = (b: Bolt, h: Holes, dir: 'x' | 'y'): HoleShape => { const s = holeSize(b, h), slotted = h === 'SSL' || h === 'LSL'; return { x: slotted && dir === 'x' ? s.l : s.w, y: slotted && dir === 'y' ? s.l : s.w, slot: slotted ? dir : null, kind: h }; };
/** Half of the hole along a direction (a rectangle with round corners, taken as an ellipse for directions in between). */
const halfHole = (h: HoleShape, ux: number, uy: number): number => 1 / (2 * Math.hypot(ux / h.x, uy / h.y));
/** Clear distance in the direction (ux, uy) from the edge of hole i to the next hole or the edge of the part. */
export function clearDistance(pts: P2[], i: number, ux: number, uy: number, p: Ply, h: HoleShape): { lc: number; to: 'edge' | 'hole' } {
  const q = pts[i], x0 = Math.min(...pts.map(a => a.x)) - p.left, x1 = Math.max(...pts.map(a => a.x)) + p.right, y0 = Math.min(...pts.map(a => a.y)) - p.bottom, y1 = Math.max(...pts.map(a => a.y)) + p.top, own = halfHole(h, ux, uy);
  let t = Infinity, to: 'edge' | 'hole' = 'edge'; if (ux > 1e-9) t = Math.min(t, (x1 - q.x) / ux); if (ux < -1e-9) t = Math.min(t, (x0 - q.x) / ux); if (uy > 1e-9) t = Math.min(t, (y1 - q.y) / uy); if (uy < -1e-9) t = Math.min(t, (y0 - q.y) / uy); t -= own;
  pts.forEach((a, k) => { if (k === i) return; const dx = (a.x - q.x) / (h.x / 2), dy = (a.y - q.y) / (h.y / 2), vx = ux / (h.x / 2), vy = uy / (h.y / 2), A = vx * vx + vy * vy, B = dx * vx + dy * vy, D = B * B - A * (dx * dx + dy * dy - 1); if (B <= 0 || D < 1e-12) return; const s = (B - Math.sqrt(D)) / A - own; if (s < t) { t = s; to = 'hole'; } });
  return { lc: Math.max(0, t), to };
}
/** Nominal bearing and tearout strength of one bolt on a part (J3-6). `deform`: deformation at the bolt hole at service load is a design consideration. */
export function bearing(b: Bolt, lc: number, p: Ply, h: HoleShape, ux: number, uy: number, deform: boolean): { bear: number; tear: number; Rn: number; cb: number; ct: number } {
  const across = h.kind === 'LSL' && Math.abs(h.slot === 'x' ? uy : ux) > 0.9, cb = across ? 2 : deform ? 2.4 : 3, ct = across ? 1 : deform ? 1.2 : 1.5, bear = cb * b.d * p.t * p.Fu, tear = ct * lc * p.t * p.Fu; return { bear, tear, Rn: Math.min(bear, tear), cb, ct };
}

// ---- prying ------------------------------------------------------------------------------------------------------------------
/**
 * Width of plate for one bolt along the web or stem: half of the distance to the next bolt on each side, at the end the distance to the end of the plate, and never more than 1.75 b
 * on a side, 3.5 b in all ("A Slightly Longer Look at Prying", Modern Steel Construction, July 2016; Part 9 of the AISC Manual). `end` null = not known.
 */
export function tributary(b: number, spacing: number, end: number | null): number { const s = Math.min(spacing / 2, 1.75 * b), e = end === null ? s : Math.min(end, 1.75 * b); return Number.isFinite(spacing) ? Math.min(2 * s, s + e) : 2 * e; }
/**
 * Prying on a tee stub or an end plate (Thornton, Engineering Journal 22(2), 1985; Part 9 of the AISC Manual, with Fu since the 14th edition):
 * b and a from the bolt to the face of the web and to the edge, p the width of plate for each bolt.
 */
export function prying(b: Bolt, hole: number, o: { b: number; a: number; p: number; t: number; Fu: number; B: number; T: number }, m: Method): { bp: number; ap: number; rho: number; delta: number; tc: number; alpha: number; q: number; Tavail: number; treq: number } {
  need(o.b > b.d / 2 && o.a > 0 && o.p > hole, 'Prying: b must be more than half of the bolt, a positive, and the width for each bolt more than the hole.');
  const bp = o.b - b.d / 2, ap = Math.min(o.a + b.d / 2, 1.25 * o.b + b.d / 2), rho = bp / ap, delta = 1 - hole / o.p, k = m === 'ASD' ? 1.67 * 4 : 4 / 0.9, tc = Math.sqrt(k * o.B * bp / (o.p * o.Fu)), ap2 = ((tc / o.t) ** 2 - 1) / (delta * (1 + rho)), Q = ap2 < 0 ? 1 : ap2 <= 1 ? (o.t / tc) ** 2 * (1 + delta * ap2) : (o.t / tc) ** 2 * (1 + delta);
  // Thickness and prying force for the demand T: α between 0 and 1.
  const beta = o.T > 0 ? (o.B / o.T - 1) / rho : Infinity, al = beta >= 1 ? 1 : Math.min(1, beta / (1 - beta) / delta), treq = o.T > 0 ? Math.sqrt(k * o.T * bp / (o.p * o.Fu * (1 + delta * Math.max(0, al)))) : 0, aT = o.T > 0 ? Math.max(0, Math.min(1, (k * o.T * bp / (o.p * o.Fu * o.t ** 2) - 1) / delta)) : 0;
  return { bp, ap, rho, delta, tc, alpha: ap2, q: o.T * delta * aT * rho / (1 + delta * aT), Tavail: o.B * Q, treq };
}
export const SPACING_MIN = 8 / 3;
export const editionRef = (e: Edition | undefined, a16: string, a22: string): string => (e === '360-16' ? a16 : a22);
