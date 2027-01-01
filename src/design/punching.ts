/**
 * Two-way (punching) shear at a column by ACI 318-19, Sections 22.6 and 8.4.4.2. Kips, inches, ksi; √f′c is that of psi.
 *
 *   Table 22.6.5.2   vc = least of 4 λs λ √f′c,  (2 + 4/β) λs λ √f′c,  (2 + αs d/bo) λs λ √f′c;   λs = √(2/(1 + d/10)) <= 1;  αs = 40, 30, 20
 *   8.4.4.2          vu = Vu/(bo d) + γv Msc c/Jc about each axis,  γv = 1 − 1/(1 + (2/3)√(b1/b2)),  Jc as in R8.4.4.2.3, with the term b d³/12 of each side
 *                    parallel to the span
 *   Table 22.6.6.1   with stirrups vc = 2 λs λ √f′c, with headed studs the least of 3, 2 + 4/β and 2 + αs d/bo times λs λ √f′c;
 *                    2 λs λ √f′c at the section d/2 beyond the last line;   vs = Av fyt/(bo s)
 *   Table 22.6.6.3   vu <= φ 6 √f′c (stirrups), φ 8 √f′c (studs);   22.6.8.3  Av/s >= 2 √f′c bo/fyt for studs;   22.6.6.2  then λs = 1
 *   22.6.4.3         an opening within 4h of the column takes away the part of the perimeter between its tangents from the center of the column
 *
 * The perimeter is made of short pieces, so columns near an edge or a corner and openings are treated alike. Both moments act about the centroid
 * of the perimeter, each with its own γv and J; the product of inertia of a corner perimeter is left out, as in the commentary of the Code.
 */
import { need, root } from './limits';
import type { P2 } from './conn-bolts';

export interface Opening { /** Center from the center of the column, and size. */ x: number; y: number; w: number; h: number }
export interface Reinf { kind: 'studs' | 'stirrups'; /** Area on one line around the column, yield strength, distance from the column to the first line, spacing, number of lines. */ Av: number; fyt: number; s0: number; s: number; n: number }
export interface PunchInput { /** Column along x and y (round: diameter in both). */ cx: number; cy: number; round: boolean; d: number; h: number; fc: number; lambda: number; /** From the faces of the column to the edges of the slab (Infinity = far). */ left: number; right: number; bottom: number; top: number; /** Shear at the center of the column and moments passed on there: My > 0 gives more stress at +x, Mx > 0 at +y. `load`: even load on the slab, taken off inside of the perimeter. */ V: number; Mx: number; My: number; load: number; openings: Opening[]; size: boolean; reinf: Reinf | null; phi?: number }
export interface Perimeter { /** Straight parts in order, and whether the group of pieces is broken by an opening. */ segs: [P2, P2][]; open: string[]; bo: number; xc: number; yc: number; b1: number; b2: number; Jx: number; Jy: number; gx: number; gy: number; cut: number; area: number }
export interface Punch { per: Perimeter; ca: P2; beta: number; alphaS: number; lambdaS: number; abc: [number, number, number]; vc: number; V: number; Mx: number; My: number; vuv: number; vx: number; vy: number; vu: number; at: P2; vs: number; vn: number; vmax: number; phi: number; ratio: number; outer: null | { per: Perimeter; vu: number; vc: number; a: number; ratio: number }; fails: string[]; notes: string[] }

/** Properties of a perimeter from its parts; pieces that openings take away are left out. b1, b2: extents along x and y. */
function perimeter(parts: [P2, P2][], open: string[], d: number, cut: ((p: P2) => boolean) | null, area: number, b1: number, b2: number): Perimeter {
  const pieces: [P2, P2, number, number][] = []; let gone = 0, full = 0; for (const [a, b] of parts) { const L = Math.hypot(b.x - a.x, b.y - a.y), n = cut ? 400 : 1; full += L; const par = [Math.abs(b.x - a.x) / (L || 1), Math.abs(b.y - a.y) / (L || 1)]; for (let i = 0; i < n; i++) { const p = { x: a.x + i / n * (b.x - a.x), y: a.y + i / n * (b.y - a.y) }, q = { x: a.x + (i + 1) / n * (b.x - a.x), y: a.y + (i + 1) / n * (b.y - a.y) }; if (cut && cut({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 })) { gone += L / n; continue; } pieces.push([p, q, par[0], par[1]]); } }
  let bo = 0, sx = 0, sy = 0; for (const [a, b] of pieces) { const l = Math.hypot(b.x - a.x, b.y - a.y); bo += l; sx += l * (a.x + b.x) / 2; sy += l * (a.y + b.y) / 2; } need(bo > 0.15 * full, 'The openings take away nearly the whole perimeter around the column.'); const xc = sx / bo, yc = sy / bo; let Jx = 0, Jy = 0;
  for (const [a, b, px, py] of pieces) { const l = Math.hypot(b.x - a.x, b.y - a.y), x = (a.x + b.x) / 2 - xc, y = (a.y + b.y) / 2 - yc; Jy += d * l * (x * x + (b.x - a.x) ** 2 / 12) + px * l * d ** 3 / 12; Jx += d * l * (y * y + (b.y - a.y) ** 2 / 12) + py * l * d ** 3 / 12; }
  const g = (p: number, q: number) => 1 - 1 / (1 + 2 / 3 * Math.sqrt(p / q)), segs: [P2, P2][] = []; for (const [a, b] of pieces) { const l = segs[segs.length - 1]; if (l && Math.hypot(l[1].x - a.x, l[1].y - a.y) < 1e-9 && Math.abs((l[1].x - l[0].x) * (b.y - a.y) - (l[1].y - l[0].y) * (b.x - a.x)) < 1e-9 * full * Math.hypot(b.x - a.x, b.y - a.y)) l[1] = b; else segs.push([a, b]); }
  return { segs, open, bo, xc, yc, b1, b2, Jx, Jy, gx: g(b2, b1), gy: g(b1, b2), cut: gone, area };
}
const stress = (p: Perimeter, d: number, V: number, Mx: number, My: number): { v: number; a: number; x: number; y: number; at: P2 } => { let best = { v: -Infinity, a: 0, x: 0, y: 0, at: { x: 0, y: 0 } }; const a = V / (p.bo * d); for (const q of p.segs.flat()) { const x = p.gy * My * (q.x - p.xc) / p.Jy, y = p.gx * Mx * (q.y - p.yc) / p.Jx, v = a + x + y; if (v > best.v + 1e-12) best = { v, a, x, y, at: q }; } return best; };
export const sizeFactor = (d: number): number => Math.min(1, Math.sqrt(2 / (1 + d / 10)));
export function punching(o: PunchInput): Punch {
  const { d } = o, phi = o.phi ?? 0.75, k = o.round ? Math.sqrt(Math.PI) / 2 : 1, cx = o.cx * k, cy = (o.round ? o.cx : o.cy) * k, notes: string[] = [], fails: string[] = [], sh = (o.cx - cx) / 2; need(cx > 0 && cy > 0 && d > 0 && o.h > d, 'The column and the effective depth must be positive, and the slab thicker than its effective depth.'); need(o.fc >= 2.49 && o.fc <= 20, 'f′c is outside 2.5 to 20 ksi (17 to 138 MPa). Check the units.'); need([o.left, o.right, o.bottom, o.top].every(q => q >= 0), 'The distances to the edges of the slab cannot be negative.');
  const e = { left: o.left + sh, right: o.right + sh, bottom: o.bottom + sh, top: o.top + sh }, near = (Object.keys(e) as (keyof typeof e)[]).filter(q => Number.isFinite(e[q]) && e[q] < 10 * d + Math.max(cx, cy));
  // Openings: the angle that each covers, seen from the center of the column.
  const face = (q: Opening) => Math.hypot(Math.max(0, Math.abs(q.x) - q.w / 2 - cx / 2), Math.max(0, Math.abs(q.y) - q.h / 2 - cy / 2)), cones = o.openings.filter(q => face(q) < 4 * o.h).map(q => { need(q.w > 0 && q.h > 0, 'Openings need a width and a height.'); need(Math.abs(q.x) >= (q.w + cx) / 2 - 1e-6 || Math.abs(q.y) >= (q.h + cy) / 2 - 1e-6, 'An opening overlaps the column.'); const a0 = Math.atan2(q.y, q.x), a = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(s => { const t = Math.atan2(q.y + s[1] * q.h / 2, q.x + s[0] * q.w / 2) - a0; return Math.atan2(Math.sin(t), Math.cos(t)); }); return { a0, lo: Math.min(...a), hi: Math.max(...a) }; }), cut = cones.length ? (p: P2) => cones.some(c => { const t0 = Math.atan2(p.y, p.x) - c.a0, t = Math.atan2(Math.sin(t0), Math.cos(t0)); return t >= c.lo && t <= c.hi; }) : null; if (o.openings.length > cones.length) notes.push('Openings farther than four slab thicknesses from the column do not count (22.6.4.3).');
  /** Perimeter at the distance a from the faces, open at the given sides; `bevel` cuts the corners as around lines of studs. */
  const make = (a: number, open: string[], bevel: boolean): Perimeter => {
    const at = (s: string) => open.includes(s), x0 = at('left') ? -cx / 2 - e.left : -cx / 2 - a, x1 = at('right') ? cx / 2 + e.right : cx / 2 + a, y0 = at('bottom') ? -cy / 2 - e.bottom : -cy / 2 - a, y1 = at('top') ? cy / 2 + e.top : cy / 2 + a, P = (x: number, y: number): P2 => ({ x, y }), c: [string, string, P2, P2, P2][] = [['right', 'top', P(x1, y1), P(x1, cy / 2), P(cx / 2, y1)], ['top', 'left', P(x0, y1), P(-cx / 2, y1), P(x0, cy / 2)], ['left', 'bottom', P(x0, y0), P(x0, -cy / 2), P(-cx / 2, y0)], ['bottom', 'right', P(x1, y0), P(cx / 2, y0), P(x1, -cy / 2)]];
    // Corner points in order counterclockwise from the right side; a bevel exists only where both sides are closed.
    const pt = c.map(([s1, s2, full, p, q]) => (bevel && !at(s1) && !at(s2) ? [p, q] : [full, full])), sides: [string, P2, P2][] = [['right', pt[3][1], pt[0][0]], ['top', pt[0][1], pt[1][0]], ['left', pt[1][1], pt[2][0]], ['bottom', pt[2][1], pt[3][0]]], parts: [P2, P2][] = [];
    sides.forEach(([s, p, q], i) => { if (!at(s) && Math.hypot(p.x - q.x, p.y - q.y) > 1e-9) parts.push([p, q]); const g = pt[i]; if (Math.hypot(g[0].x - g[1].x, g[0].y - g[1].y) > 1e-9) parts.push([g[0], g[1]]); });
    let area = (x1 - x0) * (y1 - y0); pt.forEach(g => { area -= Math.abs(g[0].x - g[1].x) * Math.abs(g[0].y - g[1].y) / 2; }); return perimeter(parts, open, d, cut, area, x1 - x0, y1 - y0);
  };
  const sets: string[][] = [[]]; for (const s of near) for (const q of [...sets]) if (!(q.includes('left') && s === 'right') && !(q.includes('bottom') && s === 'top')) sets.push([...q, s]); const beta = Math.max(cx, cy) / Math.min(cx, cy), f = o.lambda * root(o.fc), R = o.reinf;
  const one = (a: number, open: string[], bevel: boolean) => { const per = make(a, open, bevel), V = o.V - o.load * per.area, My = o.My - V * per.xc, Mx = o.Mx - V * per.yc; return { per, V, Mx, My, s: stress(per, d, V, Mx, My), alphaS: open.length >= 2 ? 20 : open.length === 1 ? 30 : 40 }; };
  const possible = (a: number, open: string[]) => near.every(s => open.includes(s) || e[s] >= a - 1e-9); let best: Punch | null = null;
  for (const open of sets) {
    if (!possible(d / 2, open)) continue; const q = one(d / 2, open, false), bo = q.per.bo, enough = !!R && R.Av / R.s >= 2 * root(o.fc) * bo / R.fyt - 1e-9, ls = !o.size || enough ? 1 : sizeFactor(d); let abc: [number, number, number] = [4, 2 + 4 / beta, 2 + q.alphaS * d / bo].map(v => v * ls * f) as any, vmax = Infinity, vs = 0;
    if (R) { if (R.kind === 'studs') { abc = [3, 2 + 4 / beta, 2 + q.alphaS * d / bo].map(v => v * ls * f) as any; vmax = 8 * root(o.fc); } else { abc = [2 * ls * f, Infinity, Infinity]; vmax = 6 * root(o.fc); } vs = R.Av * Math.min(R.fyt, 60) / (bo * R.s); }
    const vc = Math.min(...abc), vn = Math.min(vc + vs, vmax), ratio = Math.max(0, q.s.v) / (phi * vn), p: Punch = { per: q.per, ca: { x: cx, y: cy }, beta, alphaS: q.alphaS, lambdaS: ls, abc, vc, V: q.V, Mx: q.Mx, My: q.My, vuv: q.s.a, vx: q.s.x, vy: q.s.y, vu: q.s.v, at: q.s.at, vs, vn, vmax, phi, ratio, outer: null, fails: [], notes: [] }; if (!best || p.ratio > best.ratio * (1 + 1e-9) || (best.ratio === 0 && bo < best.per.bo)) best = p;
  }
  const b = best!; if (!b) throw new Error('No critical section was found for this column and these edges.'); if (b.ratio > 1 && !R) notes.push('Punching shear is too large: a thicker slab, a larger column, or shear reinforcement is needed.');
  if (R) {
    need(R.Av > 0 && R.fyt > 0 && R.s > 0 && R.s0 > 0 && R.n >= 2, 'Shear reinforcement needs an area, a yield strength, both distances and at least two lines.'); const a = R.s0 + (R.n - 1) * R.s + d / 2; for (const open of sets) { if (!possible(a, open)) continue; const q = one(a, open, true), ls = o.size ? sizeFactor(d) : 1, vc = 2 * ls * f, ratio = Math.max(0, q.s.v) / (phi * vc); if (!b.outer || ratio > b.outer.ratio) b.outer = { per: q.per, vu: q.s.v, vc, a, ratio }; } if (!b.outer) notes.push('The lines of reinforcement reach beyond the edge of the slab: the outer section was not checked.');
    const sm = R.kind === 'studs' ? (b.vu <= phi * 6 * root(o.fc) ? 0.75 : 0.5) * d : d / 2; if (R.s0 > d / 2 + 1e-6) fails.push('The first line of shear reinforcement is farther than d/2 from the column (8.7.6.3, 8.7.7.1.2).'); if (R.s > sm + 1e-6) fails.push(`The lines of shear reinforcement are farther apart than ${R.kind === 'studs' ? (sm > 0.6 * d ? '3d/4' : 'd/2') : 'd/2'} (${R.kind === 'studs' ? '8.7.7.1.2' : '8.7.6.3'}).`);
    if (R.kind === 'stirrups' && d < 6) fails.push('Stirrups need an effective depth of at least 6 in. (150 mm) and 16 bar diameters (22.6.7.1).'); if (R.kind === 'studs' && R.Av / R.s < 2 * root(o.fc) * b.per.bo / R.fyt - 1e-9) fails.push('The studs are fewer than the minimum of 22.6.8.3.');
  }
  b.fails = fails; b.notes = notes; return b;
}
