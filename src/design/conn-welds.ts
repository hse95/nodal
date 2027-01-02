/**
 * Fillet welds by AISC 360-22 (or 360-16), Section J2, and groups of them treated as lines. Kips, inches, ksi.
 *
 *   J2-4, J2-5   Rn = 0.60 FEXX (1 + 0.50 sin^1.5 θ) Awe,  throat 0.707 w,  φ = 0.75, Ω = 2.00
 *   J2-1         end-loaded welds longer than 100 w: β = 1.2 − 0.002 l/w <= 1;  180 w counts beyond 300 w
 *   Table J2.4   smallest size by the thinner part;  largest size along an edge: t, or t − 1/16 in. from 1/4 in.
 *
 * In the plane of the group:
 *   elastic: P/L and M r/Ip for a line of unit width, with the strength at θ = 0;
 *   instantaneous center (Commentary J2.4 of AISC 360; Part 8 of the Manual, Equations 8-3 to 8-7): every piece of weld carries
 *            0.60 FEXX (1 + 0.50 sin^1.5 θ) [p (1.9 − 0.9 p)]^0.3,  p = Δ/Δm,  Δm = 0.209 (θ + 2)^−0.32 w,  Δu = 1.087 (θ + 6)^−0.65 w <= 0.17 w
 *            (θ in degrees), with Δ in proportion to the distance from the center and the piece with the least Δu/r at its Δu.
 */
import { GroupLoad, instantaneous, P2, Center } from './conn-bolts';
import { need } from './limits';

export interface Seg { a: P2; b: P2 }
export interface WeldProps { L: number; cx: number; cy: number; Ix: number; Iy: number; Ixy: number; Ip: number }
export function weldProps(s: Seg[]): WeldProps {
  let L = 0, mx = 0, my = 0; const len = s.map(q => Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y)); s.forEach((q, i) => { L += len[i]; mx += len[i] * (q.a.x + q.b.x) / 2; my += len[i] * (q.a.y + q.b.y) / 2; }); need(L > 0, 'The weld group has no length.'); const cx = mx / L, cy = my / L; let Ix = 0, Iy = 0, Ixy = 0;
  s.forEach((q, i) => { const dx = q.b.x - q.a.x, dy = q.b.y - q.a.y, x = (q.a.x + q.b.x) / 2 - cx, y = (q.a.y + q.b.y) / 2 - cy; Ix += len[i] * (dy * dy / 12 + y * y); Iy += len[i] * (dx * dx / 12 + x * x); Ixy += len[i] * (dx * dy / 12 + x * y); }); return { L, cx, cy, Ix, Iy, Ixy, Ip: Ix + Iy };
}
export const PATTERNS = ['one vertical line', 'two vertical lines', 'C: vertical line with two legs', 'L: vertical line with a leg at the bottom', 'closed rectangle', 'two horizontal lines', 'H-shape: both sides of two flanges and of the web'];
/** Lines of a pattern of height d and width b, with the lower left corner at (0, 0). */
export function pattern(k: number, d: number, b: number, tw = 0, tf = 0): Seg[] {
  const l = (x0: number, y0: number, x1: number, y1: number): Seg => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 } }); need(d > 0 || k === 5, 'The height of the weld group must be positive.'); need(k === 0 || b > 0, 'This pattern needs a width.');
  switch (k) {
    case 0: return [l(0, 0, 0, d)]; case 1: return [l(0, 0, 0, d), l(b, 0, b, d)]; case 2: return [l(b, d, 0, d), l(0, d, 0, 0), l(0, 0, b, 0)]; case 3: return [l(0, d, 0, 0), l(0, 0, b, 0)];
    case 4: return [l(0, 0, b, 0), l(b, 0, b, d), l(b, d, 0, d), l(0, d, 0, 0)]; case 5: return [l(0, 0, b, 0), l(0, d, b, d)];
    case 6: { const c = b / 2, h = tw / 2; return [l(0, 0, b, 0), l(0, d, b, d), l(0, tf, c - h, tf), l(c + h, tf, b, tf), l(0, d - tf, c - h, d - tf), l(c + h, d - tf, b, d - tf), l(c - h, tf, c - h, d - tf), l(c + h, tf, c + h, d - tf)]; }
    default: throw new Error(`Pattern must be 0 to ${PATTERNS.length - 1}`);
  }
}
/** Nominal strength of a fillet per inch of length, at an angle θ [rad] between the load and the weld. */
export const filletStrength = (w: number, FEXX: number, th = 0): number => 0.6 * FEXX * 0.707106781 * w * (1 + 0.5 * Math.abs(Math.sin(th)) ** 1.5);
export const lengthFactor = (l: number, w: number): number => (l <= 100 * w ? 1 : l <= 300 * w ? Math.min(1, 1.2 - 0.002 * l / w) : 180 * w / l);
/** Table J2.4 [in], by the thickness of the thinner part. */
export const minFillet = (t: number): number => (t <= 0.2501 ? 1 / 8 : t <= 0.5001 ? 3 / 16 : t <= 0.7501 ? 1 / 4 : 5 / 16);
export const maxFillet = (t: number): number => (t < 0.2499 ? t : t - 1 / 16);

export interface ElasticWeld { /** Largest force per inch and where. */ f: number; at: P2; fx: number; fy: number; fz: number; ends: { p: P2; f: [number, number, number] }[] }
/** Elastic method with forces in the plane (Px, Py, M) and out of it (T tension, Mx and My about the axes through the centroid; Mx > 0 pulls at the top, My > 0 at the right). */
export function elasticWeld(s: Seg[], L: GroupLoad, out: { T: number; Mx: number; My: number } = { T: 0, Mx: 0, My: 0 }): ElasticWeld {
  const g = weldProps(s), D = g.Ix * g.Iy - g.Ixy ** 2; need((out.Mx === 0 && out.My === 0) || D > 1e-9 * g.Ip ** 2 || (out.My === 0 && g.Ix > 0), 'This weld group has no stiffness against the moment out of its plane.');
  const ends = s.flatMap(q => [q.a, q.b]).map(p => { const x = p.x - g.cx, y = p.y - g.cy, kx = D > 1e-9 * g.Ip ** 2 ? (out.My * g.Ix - out.Mx * g.Ixy) / D : 0, ky = D > 1e-9 * g.Ip ** 2 ? (out.Mx * g.Iy - out.My * g.Ixy) / D : g.Ix > 0 ? out.Mx / g.Ix : 0; return { p, f: [L.Px / g.L - L.M * y / g.Ip, L.Py / g.L + L.M * x / g.Ip, out.T / g.L + kx * x + ky * y] as [number, number, number] }; });
  const size = (q: typeof ends[0]) => Math.hypot(...q.f), w = ends.reduce((a, q) => (size(q) > size(a) * (1 + 1e-9) ? q : a)); return { f: size(w), at: w.p, fx: w.f[0], fy: w.f[1], fz: w.f[2], ends };
}
/** Instantaneous center: C is the nominal strength of the group over that of one inch of longitudinal weld (an effective length). */
export function weldCenter(s: Seg[], L: GroupLoad, pieces = 40): Center & { pts: P2[]; len: number[] } {
  const g = weldProps(s), pts: P2[] = [], len: number[] = [], dir: P2[] = []; s.forEach(q => { const l = Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y); if (!(l > 0)) return; const n = Math.max(8, Math.round(pieces * s.length * l / g.L)); for (let i = 0; i < n; i++) { const t = (i + 0.5) / n; pts.push({ x: q.a.x + t * (q.b.x - q.a.x) - g.cx, y: q.a.y + t * (q.b.y - q.a.y) - g.cy }); len.push(l / n); dir.push({ x: (q.b.x - q.a.x) / l, y: (q.b.y - q.a.y) / l }); } });
  const P = Math.hypot(L.Px, L.Py), sinOf = (i: number, ux: number, uy: number) => Math.min(1, Math.abs(ux * dir[i].y - uy * dir[i].x));
  /** Strengths of the pieces when they move by `move` [any scale] in the directions `u`. */
  const pull = (u: P2[], move: number[]) => { const th = u.map((q, i) => Math.asin(sinOf(i, q.x, q.y)) * 180 / Math.PI), dm = th.map(t => 0.209 * (t + 2) ** -0.32), du = th.map(t => Math.min(0.17, 1.087 * (t + 6) ** -0.65)); let k = Infinity; move.forEach((r, i) => { if (r > 1e-9) k = Math.min(k, du[i] / r); }); return u.map((q, i) => { const p = move[i] * k / dm[i], R = len[i] * (1 + 0.5 * Math.sin(th[i] * Math.PI / 180) ** 1.5) * Math.max(0, p * (1.9 - 0.9 * p)) ** 0.3; return { x: R * q.x, y: R * q.y }; }); };
  if (Math.abs(L.M) <= 1e-7 * P * Math.sqrt(g.Ip / g.L)) { const u = { x: L.Px / P, y: L.Py / P }, f = pull(pts.map(() => u), pts.map(() => 1)), C = f.reduce((t, q) => t + q.x * u.x + q.y * u.y, 0); return { C, at: null, f: f.map(q => ({ x: q.x / C, y: q.y / C })), pts, len }; }
  const r = instantaneous(pts, L, g.Ip * pts.length / g.L, pts.length, c => { const d = pts.map(q => Math.hypot(q.x - c.x, q.y - c.y) || 1e-12), u = pts.map((q, i) => ({ x: -(q.y - c.y) / d[i], y: (q.x - c.x) / d[i] })); return pull(u, d); });
  return { ...r, pts, len };
}
/** A custom group: one line of the text for each weld, "x1 y1 to x2 y2". */
export function readLines(rows: string[], f: number): Seg[] {
  return rows.flatMap(r => String(r).split('\n')).map(r => r.trim()).filter(Boolean).map(r => { const m = r.replace(/\bto\b|→|->/g, ' ').split(/[,;\s]+/).filter(Boolean).map(Number); need(m.length === 4 && m.every(Number.isFinite), `"${r}" is not understood. Write each weld as its two ends, for example: 0, 0 to 0, 200`); return { a: { x: m[0] * f, y: m[1] * f }, b: { x: m[2] * f, y: m[3] * f } }; });
}
