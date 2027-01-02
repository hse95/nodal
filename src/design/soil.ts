/**
 * Soil under a rigid rectangular footing: pressure without tension for any biaxial eccentricity, bearing capacity and elastic settlement.
 * Kips and inches (any consistent units work for the pressure).
 *
 * Pressure. q = a + b x + c y where it is positive, zero elsewhere. The plane that balances N at (ex, ey) is the minimum of the convex
 * function ½∫q² dA − N (a + b ex + c ey), so Newton's method with a line search finds it from any start, for every resultant inside the footing.
 * The pressed area is a polygon cut from the rectangle, over which the integrals are exact. Closed forms for one corner lifted:
 * R. Irles and F. Irles, Informes de la Construcción (used in the tests).
 *
 * Bearing capacity. qu = c Nc sc dc ic + σ′D Nq sq dq iq + ½ γ′ B′ Nγ sγ dγ iγ with Nq = e^(π tan φ) tan²(45° + φ/2), Nc = (Nq − 1) cot φ and
 *   Vesić   Nγ = 2 (Nq + 1) tan φ;    Hansen  Nγ = 1.5 (Nq − 1) tan φ;    Meyerhof  Nγ = (Nq − 1) tan 1.4φ,
 * and the shape, depth and inclination factors of each author as tabulated in EM 1110-1-1905 (US Army Corps of Engineers, 1992), Chapter 4. That manual gives Hansen the factors
 * sq = 1 + (B/L) tan φ and, for φ = 0, products. Brinch Hansen's own paper (Danish Geotechnical Institute, Bulletin 28, 1970) has sq = 1 + (B/L) iq sin φ and, for φ = 0, sums:
 *   Q/A = (π + 2) su (1 + sc + dc − ic) + q,   sc = 0.2 (1 − ic) B/L,  dc = 0.4 D/B (or arctan),  ic = 0.5 − 0.5 √(1 − H/(A su)).
 * `Hansen` follows the paper, `HansenEM` the manual. For a cohesion with friction both take sc = 1 + (Nq/Nc)(B/L) and dc = 1 + 0.4 D/B, as tabulated by Bowles.
 *
 * Settlement. Flexible rectangle on an elastic layer: s = q B′ (1 − ν²)/E · Is with the influence factors of Steinbrenner (1934).
 */
import { need, solve3 } from './limits';
import type { P2 } from './conn-bolts';

/** Integrals of 1, x, y, x², y², xy over a polygon (counterclockwise positive). */
export function moments(p: P2[]): { A: number; x: number; y: number; xx: number; yy: number; xy: number } {
  const r = { A: 0, x: 0, y: 0, xx: 0, yy: 0, xy: 0 }; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length], c = a.x * b.y - b.x * a.y; r.A += c / 2; r.x += c * (a.x + b.x) / 6; r.y += c * (a.y + b.y) / 6; r.xx += c * (a.x * a.x + a.x * b.x + b.x * b.x) / 12; r.yy += c * (a.y * a.y + a.y * b.y + b.y * b.y) / 12; r.xy += c * (a.x * b.y + 2 * a.x * a.y + 2 * b.x * b.y + b.x * a.y) / 24; } return r;
}
/** Part of a convex polygon where a + b x + c y >= 0. */
export function clip(p: P2[], a: number, b: number, c: number): P2[] {
  const out: P2[] = [], f = (q: P2) => a + b * q.x + c * q.y; for (let i = 0; i < p.length; i++) { const u = p[i], v = p[(i + 1) % p.length], fu = f(u), fv = f(v); if (fu >= 0) out.push(u); if ((fu > 0 && fv < 0) || (fu < 0 && fv > 0)) { const t = fu / (fu - fv); out.push({ x: u.x + t * (v.x - u.x), y: u.y + t * (v.y - u.y) }); } } return out;
}
export const rectangle = (x0: number, x1: number, y0: number, y1: number): P2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
export interface Pressure { N: number; ex: number; ey: number; /** q = a + b x + c y, from the center. */ a: number; b: number; c: number; qmax: number; qmin: number; /** Share of the base that is pressed, and its outline. */ contact: number; area: P2[]; corners: number[]; L: number; B: number }
export function soilPressure(L: number, B: number, N: number, ex: number, ey: number): Pressure | null {
  need(L > 0 && B > 0, 'The footing needs a length and a width.'); if (!(N > 0) || Math.abs(ex) >= L / 2 * (1 - 1e-9) || Math.abs(ey) >= B / 2 * (1 - 1e-9)) return null; const R = rectangle(-0.5, 0.5, -0.5, 0.5), u = ex / L, v = ey / B;
  // In the unit square with unit force; each coordinate over its own side.
  const solve = (u: number, v: number, x0: number[]): { x: number[]; err: number } => {
    const at = (w: number[]) => { const m = moments(clip(R, w[0], w[1], w[2])); return { m, F: 0.5 * (w[0] ** 2 * m.A + w[1] ** 2 * m.xx + w[2] ** 2 * m.yy + 2 * (w[0] * w[1] * m.x + w[0] * w[2] * m.y + w[1] * w[2] * m.xy)) - (w[0] + w[1] * u + w[2] * v), g: [w[0] * m.A + w[1] * m.x + w[2] * m.y - 1, w[0] * m.x + w[1] * m.xx + w[2] * m.xy - u, w[0] * m.y + w[1] * m.xy + w[2] * m.yy - v] }; };
    let x = x0, s = at(x); for (let it = 0; it < 100 && Math.hypot(...s.g) > 1e-13; it++) { const d = solve3([[s.m.A, s.m.x, s.m.y], [s.m.x, s.m.xx, s.m.xy], [s.m.y, s.m.xy, s.m.yy]], s.g.map(q => -q)); if (!d) break; const slope = d[0] * s.g[0] + d[1] * s.g[1] + d[2] * s.g[2]; let t = 1, n = s, ok = false; for (let k = 0; k < 40; k++, t /= 2) { n = at(x.map((q, i) => q + t * d[i])); if (n.F <= s.F + 1e-4 * t * slope || Math.hypot(...n.g) < 0.5 * Math.hypot(...s.g)) { ok = true; break; } } if (!ok) break; x = x.map((q, i) => q + t * d[i]); s = n; } return { x, err: Math.hypot(...s.g) };
  };
  let w = solve(u, v, [1, 12 * u, 12 * v]);
  // Far out: move the resultant there in steps, each time halving its distance to the edges.
  if (!(w.err < 1e-9)) { let x = [1, 0, 0]; for (let g = 0.5; ; g *= 0.6) { const gu = Math.max(g, 0.5 - Math.abs(u)), gv = Math.max(g, 0.5 - Math.abs(v)), last = gu > g && gv > g; w = solve(Math.sign(u) * (0.5 - gu), Math.sign(v) * (0.5 - gv), x); x = w.x; if (last || g < 1e-9) break; } }
  const x = w.x;
  if (!(w.err < 1e-7)) return null; const k = N / (L * B), a = k * x[0], b = k * x[1] / L, c = k * x[2] / B, full = rectangle(-L / 2, L / 2, -B / 2, B / 2), area = clip(full, a, b, c), corners = full.map(q => a + b * q.x + c * q.y); return { N, ex, ey, a, b, c, qmax: Math.max(...corners), qmin: Math.max(0, Math.min(...corners)), contact: moments(area).A / (L * B), area, corners: corners.map(q => Math.max(0, q)), L, B };
}
/** Force of the pressure (less an even load w over the whole part) on the piece of the footing inside x0..x1, y0..y1, with its moments about a point. */
export function pressureOn(p: Pressure, x0: number, x1: number, y0: number, y1: number, w = 0, about: P2 = { x: 0, y: 0 }): { F: number; Mx: number; My: number } {
  if (x1 <= x0 || y1 <= y0) return { F: 0, Mx: 0, My: 0 }; const R = rectangle(x0 - about.x, x1 - about.x, y0 - about.y, y1 - about.y), a = p.a + p.b * about.x + p.c * about.y, m = moments(clip(R, a, p.b, p.c)), r = moments(R); return { F: a * m.A + p.b * m.x + p.c * m.y - w * r.A, My: a * m.x + p.b * m.xx + p.c * m.xy - w * r.x, Mx: a * m.y + p.b * m.xy + p.c * m.yy - w * r.y };
}

// ---- bearing capacity ------------------------------------------------------------------------------------------------------------
export type Bearer = 'Vesic' | 'Hansen' | 'Meyerhof' | 'Terzaghi' | 'HansenEM';
export const BEARERS: Bearer[] = ['Vesic', 'Hansen', 'Meyerhof', 'Terzaghi', 'HansenEM'];
export const BEARER_NAMES: Record<Bearer, string> = { Vesic: 'Vesić', Hansen: 'Hansen (1970)', Meyerhof: 'Meyerhof', Terzaghi: 'Terzaghi', HansenEM: 'Hansen in EM 1110-1-1905' };
export interface BearingInput { /** Cohesion and friction angle [rad]; effective values, or cu with φ = 0. */ c: number; phi: number; /** Unit weights above and below the base; the saturated one below the water table; of water. */ gD: number; gB: number; gsat: number; gw: number; /** Depth of the water table below the ground (Infinity = none). */ zw: number; B: number; L: number; D: number; /** Eccentricities along B and L. */ eB: number; eL: number; /** Load along and across, for the inclination (H along B or L). */ V: number; H: number; along: 'B' | 'L'; method: Bearer; /** Depth factors count the soil above the base as sound. */ depth: boolean }
export interface BearingCapacity { Nc: number; Nq: number; Ng: number; s: [number, number, number]; d: [number, number, number]; i: [number, number, number]; /** For φ = 0 after Hansen (1970) the factors of the cohesion are added: s, d and i hold what is added. */ sum: boolean; Bp: number; Lp: number; sD: number; g: number; terms: [number, number, number]; qu: number; notes: string[] }
export function bearingCapacity(o: BearingInput): BearingCapacity {
  const { phi, c } = o, t = Math.tan(phi), sn = Math.sin(phi), notes: string[] = []; need(phi >= 0 && phi <= 50 * Math.PI / 180, 'The friction angle is outside 0° to 50°.'); need(c >= 0, 'The cohesion cannot be negative.'); need(c > 0 || phi > 0, 'The soil needs a cohesion or a friction angle.'); need(o.B > 0 && o.L > 0 && o.D >= 0, 'The footing needs a width, a length and a depth.'); need(Math.abs(o.eB) < o.B / 2 && Math.abs(o.eL) < o.L / 2, 'The load acts outside of the footing.'); need(o.gD > 0 && o.gB > 0, 'The unit weights must be positive.');
  let Bp = o.B - 2 * Math.abs(o.eB), Lp = o.L - 2 * Math.abs(o.eL), along = o.along; if (Bp > Lp) { [Bp, Lp] = [Lp, Bp]; along = along === 'B' ? 'L' : 'B'; } const r = Bp / Lp, Np = Math.tan(Math.PI / 4 + phi / 2) ** 2, dr = o.D / o.B, k = dr <= 1 ? dr : Math.atan(dr), strip = o.L / o.B > 50;
  // Effective surcharge at the base and effective unit weight in the wedge of depth B below it, by the depth of the water table.
  const zw = o.zw, sD = zw >= o.D ? o.gD * o.D : o.gD * Math.max(0, zw) + (o.gsat - o.gw) * (o.D - Math.max(0, zw)), sub = o.gsat - o.gw, wedge = o.B, below = zw - o.D, g = below >= wedge ? o.gB : below <= 0 ? sub : sub + (o.gB - sub) * below / wedge; need(!(zw < o.D + wedge) || o.gsat > o.gw, 'With a water table the saturated unit weight must be more than that of water.');
  let Nq = Math.exp(Math.PI * t) * Np, Nc = phi > 1e-9 ? (Nq - 1) / t : Math.PI + 2, Ng = 0, s: [number, number, number] = [1, 1, 1], d: [number, number, number] = [1, 1, 1], i: [number, number, number] = [1, 1, 1]; const th = o.V > 0 ? Math.abs(o.H) / o.V : 0, inc = th > 1e-12, A = Bp * Lp;
  if (o.method === 'Terzaghi') {
    const a = Math.exp((0.75 * Math.PI - phi / 2) * t); Nq = a * a / (2 * Math.cos(Math.PI / 4 + phi / 2) ** 2); Nc = phi > 1e-9 ? (Nq - 1) / t : 1.5 * Math.PI + 1; Ng = 2 * (Nq + 1) * t / (1 + 0.4 * Math.sin(4 * phi)); notes.push('Nγ of Terzaghi is taken from the approximation of Coduto, 2(Nq + 1)tan φ/(1 + 0.4 sin 4φ), within 10 % of his table.'); need(!inc, 'The method of Terzaghi has no factors for inclined loads. Choose Vesic, Hansen or Meyerhof.'); const sq = !strip ? r : 0; s = [1 + 0.3 * sq, 1, 1 - 0.2 * sq];
  } else if (o.method === 'Meyerhof') {
    Ng = (Nq - 1) * Math.tan(1.4 * phi); const big = phi > 10 * Math.PI / 180, a = Math.atan(th); s = strip ? [1, 1, 1] : [1 + 0.2 * Np * r, big ? 1 + 0.1 * Np * r : 1, big ? 1 + 0.1 * Np * r : 1]; d = [1 + 0.2 * Math.sqrt(Np) * dr, big ? 1 + 0.1 * Math.sqrt(Np) * dr : 1, big ? 1 + 0.1 * Math.sqrt(Np) * dr : 1]; i = [(1 - a / (Math.PI / 2)) ** 2, (1 - a / (Math.PI / 2)) ** 2, phi > 0 ? Math.max(0, 1 - a / phi) ** 2 : inc ? 0 : 1];
  } else {
    const V = o.method === 'Vesic'; Ng = V ? 2 * (Nq + 1) * t : 1.5 * (Nq - 1) * t; if (!strip) s = phi > 1e-9 ? [1 + r * Nq / Nc, 1 + r * t, 1 - 0.4 * r] : [1 + 0.2 * r, 1, 1]; d = phi > 1e-9 ? [1 + 0.4 * k, 1 + 2 * t * (1 - sn) ** 2 * k, 1] : [1 + 0.4 * k, 1, 1];
    if (inc) { const H = Math.abs(o.H), ca = phi > 1e-9 ? A * c / t : 0, T = V ? H / (o.V + ca) : 0; if (V) { const q = along === 'B' ? Bp / Lp : Lp / Bp, m = (2 + q) / (1 + q); need(T < 1, 'The horizontal load is more than the soil can take under this footing.'); const iq = (1 - T) ** m, ig = (1 - T) ** (m + 1); i = phi > 1e-9 ? [iq - (1 - iq) / (Nq - 1), iq, ig] : [1 - m * H / (A * c * Nc), 1, 1]; } else { const q = H / (o.V + ca); need(0.7 * q < 1, 'The horizontal load is more than the soil can take under this footing.'); const iq = (1 - 0.5 * q) ** 5; i = phi > 1e-9 ? [iq - (1 - iq) / (Nq - 1), iq, (1 - 0.7 * q) ** 5] : [0.5 + 0.5 * Math.sqrt(Math.max(0, 1 - H / (A * c))), 1, 1]; } need(phi > 1e-9 || H <= A * c, 'The horizontal load is more than the soil can take under this footing.'); need(i.every(q => q >= 0), 'The horizontal load is more than the soil can take under this footing.'); }
  }
  const own = o.method === 'Hansen', sum = own && phi <= 1e-9; if (own) { if (sum) { const ic = inc ? 1 - i[0] : 0; s = [strip ? 0 : 0.2 * r * (1 - ic), 1, 1]; d = [0.4 * k, 1, 1]; i = [-ic, 1, 1]; } else if (!strip) s[1] = 1 + r * sn * i[1]; }
  if (!o.depth) d = [sum ? 0 : 1, 1, 1]; const terms: [number, number, number] = [c * Nc * (sum ? 1 + s[0] + d[0] + i[0] : s[0] * d[0] * i[0]), sD * Nq * s[1] * d[1] * i[1], 0.5 * g * Bp * Ng * s[2] * d[2] * i[2]]; if (zw < o.D) notes.push('The water table is above the base: effective stresses are used, and the buoyancy of the footing is not included.'); return { Nc, Nq, Ng, s, d, i, sum, Bp, Lp, sD, g, terms, qu: terms[0] + terms[1] + terms[2], notes };
}

// ---- settlement -------------------------------------------------------------------------------------------------------------------
/** Steinbrenner's influence factor for the corner of a flexible rectangle B x L (L >= B) on a layer of thickness H (Infinity = half-space). */
export function steinbrenner(B: number, L: number, H: number, nu: number): number {
  const M = Math.max(B, L) / Math.min(B, L), N = H / Math.min(B, L); if (!Number.isFinite(N)) return (M * Math.log((1 + Math.sqrt(M * M + 1)) / M) + Math.log(M + Math.sqrt(M * M + 1))) / Math.PI;
  const a = Math.sqrt(M * M + N * N), b = Math.sqrt(M * M + N * N + 1), I1 = (M * Math.log((1 + Math.sqrt(M * M + 1)) * a / (M * (1 + b))) + Math.log((M + Math.sqrt(M * M + 1)) * Math.sqrt(1 + N * N) / (M + b))) / Math.PI, I2 = N / (2 * Math.PI) * Math.atan(M / (N * b)); return I1 + (1 - 2 * nu) / (1 - nu) * I2;
}
export interface Settlement { center: number; corner: number; /** About 0.93 of the center of the flexible area (Bowles). */ rigid: number; Ic: number; Ik: number }
export function settlement(q: number, B: number, L: number, H: number, E: number, nu: number): Settlement { need(E > 0, 'The modulus of the soil must be positive.'); need(nu >= 0 && nu <= 0.5, 'Poisson’s ratio lies between 0 and 0.5.'); need(H > 0, 'The thickness of the layer must be positive.'); const Ic = steinbrenner(B / 2, L / 2, H, nu), Ik = steinbrenner(B, L, H, nu), b = Math.min(B, L), k = q * (1 - nu * nu) / E, center = 4 * k * b / 2 * Ic; return { center, corner: k * b * Ik, rigid: 0.93 * center, Ic, Ik }; }
