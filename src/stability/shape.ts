/**
 * The picture of a buckled member or section as plain data: surfaces swept along the member with the movement of every point, and small
 * symbols for supports, braces and loads. src/ui/scene-stability.ts draws it. Lengths in m; rotations are drawn with their true (finite) angle, so
 * that the section keeps its size.
 */
import { V3, v, add, mul, sub, len } from '../geom/vec';
import { FEModel, beamEnds, holesOf, SectionShape } from '../fe/model';
import { kinOf } from '../fe/post';
import type { ThinWalled } from './thinwall';
import { Hold, LineQ, PointQ, MemberBuckling, MemberMode, modeAt } from './member';
import type { TwistInfo } from './frame';
import type { Plates } from './thinwall';
import type { StripMode, StripModel } from './strip';

/** A tube of `loops` closed rings of points, repeated at every station. */
export interface SweptPart { /** Ends of the axis of a member where it was. */ axis?: [V3, V3]; stations: number; loops: number[]; /** x, y, z of every point, station by station, and its movement. */ base: Float32Array; move: Float32Array; /** Corner points that get a line along the member. */ sharp: boolean[]; /** The outline in the plane of the section, for the end faces. */ flat: number[][][]; caps: boolean; kind: 'steel' | 'other'; pick?: number }
export type Mark =
  | { t: 'box'; c: V3; x: V3; y: V3; z: V3; role: 'support' }
  | { t: 'rod'; a: V3; b: V3; r: number; role: 'support' | 'brace'; spring?: boolean; da?: V3 }
  | { t: 'arrow'; a: V3; b: V3; move: V3 };
export interface BuckledShape { k: 'buckled'; title: string; parts: SweptPart[]; marks: Mark[]; /** Lines of the model around the member: pairs of points. */ around?: V3[]; animate?: boolean; /** Largest movement, for the colors. */ most: number; summary: string; /** For the small picture on the component: the top and bottom edges seen from above, and the section where it moves most. */ small?: { x: number[]; top: number[]; bottom: number[]; outline: number[][][]; phi: number; v: number; w: number; L: number; braces: { x: number; top: boolean }[]; supports: number[] } }

const sharpOf = (rings: number[][][]): boolean[] => rings.flatMap(r => r.map((_, k) => { const n = r.length, h = (k + n - 1) % n, j = (k + 1) % n, ax = r[k][0] - r[h][0], ay = r[k][1] - r[h][1], bx = r[j][0] - r[k][0], by = r[j][1] - r[k][1]; return Math.abs(ax * by - ay * bx) > 0.35 * Math.hypot(ax, ay) * Math.hypot(bx, by); }));
/** Sweeps the outline along `n` stations; `at(i)` gives the axis point, the axes of the section there and its movement: translation of the shear center (ys, zs) and the rotation vector, both in global axes. */
function sweep(rings: number[][][], n: number, at: (i: number) => { o: V3; y: V3; z: V3; u: V3; r: V3 }, S: [number, number], kind: SweptPart['kind'], caps = true): SweptPart {
  const pts = rings.flat(), base = new Float32Array(3 * n * pts.length), move = new Float32Array(3 * n * pts.length); let k = 0;
  for (let i = 0; i < n; i++) {
    const { o, y, z, u, r } = at(i), a = len(r), e = a > 1e-12 ? mul(r, 1 / a) : v(1, 0, 0), c = Math.cos(a), s = Math.sin(a);
    for (const [py, pz] of pts) {
      const p = add(o, add(mul(y, py), mul(z, pz))), q = add(mul(y, py - S[0]), mul(z, pz - S[1])), cr = v(e.y * q.z - e.z * q.y, e.z * q.x - e.x * q.z, e.x * q.y - e.y * q.x), d = e.x * q.x + e.y * q.y + e.z * q.z;
      const m = add(u, sub(add(add(mul(q, c), mul(cr, s)), mul(e, d * (1 - c))), q)); base[k] = p.x; move[k++] = m.x; base[k] = p.y; move[k++] = m.y; base[k] = p.z; move[k++] = m.z;
    }
  }
  return { axis: [at(0).o, at(n - 1).o], stations: n, loops: rings.map(r => r.length), base, move, sharp: sharpOf(rings), flat: rings, caps, kind };
}
const most = (parts: SweptPart[]): number => { let m = 0; for (const p of parts) for (let i = 0; i < p.move.length; i += 3) m = Math.max(m, Math.hypot(p.move[i], p.move[i + 1], p.move[i + 2])); return m; };
export const ringsOf = (s: SectionShape | undefined, t: ThinWalled): number[][][] => (s?.outer.length ? [s.outer, ...holesOf(s)] : [[[t.left, t.bottom], [t.right, t.bottom], [t.right, t.top], [t.left, t.top]]]);

export interface MemberPicture { s: ThinWalled; rings: number[][][]; L: number; holds: Hold[]; lines: LineQ[]; points: PointQ[]; /** Place and axes of the member. */ o: V3; x: V3; y: V3; z: V3; /** Factor on the automatic size of the movement. */ amplitude: number; /** Axial compression at the ends (only its sign is used). */ push?: number }
/** The buckled member. The movement is drawn so that it can be seen: about the depth of the section, and at most a turn of 35°. */
export function memberShape(r: MemberBuckling, m: MemberMode, p: MemberPicture, title: string): BuckledShape {
  const { s, L } = p, depth = Math.max(s.top - s.bottom, s.right - s.left), n = 72; let phi = 0, mid = 0, far = -1;
  for (let i = 0; i <= 200; i++) { const q = modeAt(r, m, L * i / 200), a = Math.hypot(q.v, q.w) + Math.abs(q.phi) * depth / 2; phi = Math.max(phi, Math.abs(q.phi)); if (a > far) { far = a; mid = L * i / 200; } }
  const amp = p.amplitude * Math.min(Math.max(0.9 * depth, L / 20), phi > 0 ? 0.6 / phi : Infinity), G = (a: number, b: number, c: number) => add(mul(p.x, a), add(mul(p.y, b), mul(p.z, c))), at = (x: number) => modeAt(r, m, x);
  const part = sweep(p.rings, n + 1, i => { const q = at(L * i / n); return { o: add(p.o, mul(p.x, L * i / n)), y: p.y, z: p.z, u: G(0, amp * q.v, amp * q.w), r: G(amp * q.phi, -amp * q.dw, amp * q.dv) }; }, [s.ys, s.zs], 'steel');
  /** Movement of the point (y, z) of the section at x. */
  const moved = (x: number, y: number, z: number): V3 => { const q = at(x), f = amp * q.phi, c = Math.cos(f), t = Math.sin(f), a = y - s.ys, b = z - s.zs; return G(0, amp * q.v + a * c - b * t - a, amp * q.w + a * t + b * c - b); };
  const marks: Mark[] = [], P = (x: number, y: number, z: number) => add(p.o, G(x, y, z)), d = depth, b0 = s.left, b1 = s.right, k = 0.045 * d, box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => marks.push({ t: 'box', c: P((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), x: G((x1 - x0) / 2, 0, 0), y: G(0, (y1 - y0) / 2, 0), z: G(0, 0, (z1 - z0) / 2), role: 'support' });
  for (const h of p.holds) {
    const X = h.x, side = X < 1e-6 * L ? -1 : X > L * (1 - 1e-6) ? 1 : 0, z = h.z ?? s.zs, t = 0.05 * d;
    if (h.kind === 'support' && h.vertical && h.major && side) { box(side < 0 ? X - 2 * t : X, side < 0 ? X : X + 2 * t, b0 - 0.35 * d, b1 + 0.35 * d, s.bottom - 0.3 * d, s.top + 0.3 * d); continue; }
    const c = X - side * 0.5 * t;
    if (h.vertical) { box(c - 2.4 * t, c + 2.4 * t, b0 - 0.2 * d, b1 + 0.2 * d, s.bottom - 3 * t, s.bottom); }
    if (h.twist === Infinity && h.kind === 'support') for (const g of [b0 - 2.2 * t, b1 + 0.2 * t]) box(c - t, c + t, g, g + 2 * t, h.vertical ? s.bottom : s.bottom - 0.1 * d, s.top + 0.12 * d);
    const rod = (zz: number, stiff: number | undefined) => { const y0 = b0, a = P(X, y0, zz), spring = stiff !== Infinity; marks.push({ t: 'rod', a, b: P(X, y0 - 0.9 * d, zz), r: k * 0.7, role: 'brace', spring, da: spring ? moved(X, y0, zz) : undefined }); box(X - 0.12 * d, X + 0.12 * d, y0 - 0.9 * d - 0.8 * t, y0 - 0.9 * d, zz - 0.12 * d, zz + 0.12 * d); };
    if (h.kind === 'brace') { if (h.twist) { rod(s.top - 0.02 * d, h.twist); rod(s.bottom + 0.02 * d, h.twist); } else if (h.lateral) rod(z, h.lateral); } else if (h.lateral && !h.twist) rod(z, h.lateral);
  }
  const q0 = Math.max(...p.lines.flatMap(q => [Math.abs(q.q0), Math.abs(q.q1)]), 0), long = Math.max(0.9 * d, 0.055 * L), zone = (X: number, y: number, z: number, F: number, size: number) => { if (!F) return; const tip = P(X, y, z), mv = moved(X, y, z), dir = mul(p.z, Math.sign(F)); marks.push({ t: 'arrow', a: sub(tip, mul(dir, size)), b: tip, move: mv }); };
  for (const q of p.lines) { if (q.x1 - q.x0 < 1e-6 * L) continue; const c = Math.max(2, Math.round(18 * (q.x1 - q.x0) / L)); for (let i = 0; i <= c; i++) { const t = i / c, f = q.q0 + (q.q1 - q.q0) * t; if (Math.abs(f) > 0.02 * q0) zone(q.x0 + (q.x1 - q.x0) * t, s.ys, q.z, f, (0.35 + 0.35 * Math.abs(f) / q0) * long); } }
  for (const q of p.points) zone(q.x, s.ys, q.z, q.F, 1.25 * long);
  if (p.push) for (const e of [0, 1]) { const q = at(e * L), c = G(0, amp * q.v, amp * q.w), tip = P(e * L, 0, 0), out = mul(p.x, (e ? 1 : -1) * 1.5 * long), gap = mul(p.x, (e ? 1 : -1) * 0.12 * d), far2 = add(tip, add(gap, out)), by = add(tip, gap); if (e || !p.holds.some(h => h.vertical && h.major && h.x < 1e-6 * L)) marks.push(p.push > 0 ? { t: 'arrow', a: far2, b: by, move: c } : { t: 'arrow', a: by, b: far2, move: c }); }
  const xs = Array.from({ length: 61 }, (_, i) => L * i / 60), edge = (x: number, z: number) => { const q = at(x); return q.v - (z - s.zs) * q.phi; }, w = at(mid);
  return { k: 'buckled', title, parts: [part], marks, most: most([part]), summary: title, small: { x: xs, top: xs.map(x => edge(x, s.top)), bottom: xs.map(x => edge(x, s.bottom)), outline: p.rings, phi: amp / p.amplitude * w.phi, v: amp / p.amplitude * w.v, w: amp / p.amplitude * w.w, L, braces: p.holds.filter(h => h.kind === 'brace').map(h => ({ x: h.x, top: (h.z ?? 0) >= s.zs })), supports: p.holds.filter(h => h.kind === 'support' && (h.vertical || h.lateral)).map(h => h.x) } };
}

/** Members of a whole model in a mode of the analysis with warping and twist; `size` is the largest movement to draw [m]. */
export function twistParts(m: FEModel, info: TwistInfo, mode: number, size: number): { parts: SweptPart[]; most: number } {
  const S = info.shapes[mode], parts: SweptPart[] = []; let phi = 0, o = 0;
  info.members.forEach((e, k) => { const R = kinOf(m, e).R; for (let i = 0; i <= info.steps[k]; i++, o += 6) phi = Math.max(phi, Math.abs(R[0] * S[o + 3] + R[1] * S[o + 4] + R[2] * S[o + 5])); });
  const amp = Math.min(size, phi > 0 ? 0.6 / phi : Infinity); o = 0;
  info.members.forEach((e, k) => {
    const n = info.steps[k], b = m.beams[e], [pa, pb] = beamEnds(m, b), R = kinOf(m, e).R, sec = m.sections[b.sec], start = o; o += 6 * (n + 1); if (!sec.shape?.outer.length) return;
    const y = v(R[3], R[4], R[5]), z = v(R[6], R[7], R[8]), kind = m.materials[b.mat].rho > 7000 || m.materials[b.mat].rho === 0 ? 'steel' : 'other', fine = 2;
    // Between two steps the movement is interpolated with the slopes, as in the element.
    const val = (i: number, c: number) => S[start + 6 * i + c], x = v(R[0], R[1], R[2]), L = len(sub(pb, pa)) / n, at = (t: number): { u: V3; r: V3 } => {
      const i = Math.min(n - 1, Math.floor(t)), f = t - i, u0 = v(val(i, 0), val(i, 1), val(i, 2)), u1 = v(val(i + 1, 0), val(i + 1, 1), val(i + 1, 2)), r0 = v(val(i, 3), val(i, 4), val(i, 5)), r1 = v(val(i + 1, 3), val(i + 1, 4), val(i + 1, 5)), slope = (r: V3) => v(r.y * x.z - r.z * x.y, r.z * x.x - r.x * x.z, r.x * x.y - r.y * x.x);
      return { u: add(add(mul(u0, 1 - 3 * f * f + 2 * f ** 3), mul(u1, 3 * f * f - 2 * f ** 3)), add(mul(slope(r0), L * (f - 2 * f * f + f ** 3)), mul(slope(r1), L * (f ** 3 - f * f)))), r: add(mul(r0, 1 - f), mul(r1, f)) };
    };
    const p = sweep([sec.shape.outer, ...holesOf(sec.shape)], n * fine + 1, i => { const t = i / fine, q = at(t); return { o: add(mul(pa, 1 - t / n), mul(pb, t / n)), y, z, u: mul(q.u, amp), r: mul(q.r, amp) }; }, [0, 0], kind); p.pick = e; parts.push(p);
  });
  return { parts, most: most(parts) };
}

/** A piece of the member with its buckled section: as many half-waves as make a good picture. */
export function sectionShape(p: Plates, model: StripModel, mode: StripMode, a: number, amplitude: number, title: string, shearCenterY = 0): BuckledShape {
  const ys = model.nodes.map(q => q[0]), zs = model.nodes.map(q => q[1]), size = Math.hypot(Math.max(...ys) - Math.min(...ys), Math.max(...zs) - Math.min(...zs)), waves = Math.max(1, Math.min(6, Math.round(2.6 * size / a))), n = Math.max(24, 12 * waves), squeeze = a > 6 * size ? 6 * size / a : 1, L = waves * a * squeeze;
  // A section that opens to +y is turned about its depth, so that the usual view looks into it.
  const open2 = shearCenterY < -1e-6 * size ? -1 : 1;
  // Edges across a plate: the strips in order from one end to the other.
  const parts: SweptPart[] = p.plates.map((pl, e) => {
    const list = model.strips.filter(q => q.plate === e), ids = [list[0].i, ...list.map(q => q.j)], A = p.nodes[pl.i], B = p.nodes[pl.j], l = Math.hypot(B[0] - A[0], B[1] - A[1]), ny = [-(B[1] - A[1]) / l, (B[0] - A[0]) / l], h = pl.t / 2, flat = [...ids.map(i => [model.nodes[i][0] + h * ny[0], model.nodes[i][1] + h * ny[1]]), ...[...ids].reverse().map(i => [model.nodes[i][0] - h * ny[0], model.nodes[i][1] - h * ny[1]])], who = [...ids.map(i => ({ i, h })), ...[...ids].reverse().map(i => ({ i, h: -h }))];
    const amp = amplitude * 0.16 * size, s0 = open2, base = new Float32Array(3 * (n + 1) * flat.length), move = new Float32Array(base.length); let k = 0;
    for (let s = 0; s <= n; s++) { const c = Math.sin(Math.PI * waves * s / n); flat.forEach((q, f) => { const { i, h: o } = who[f], t = mode.d[4 * i + 3]; base[k] = s0 * L * (s / n - 0.5); move[k++] = 0; base[k] = s0 * q[0]; move[k++] = s0 * amp * c * (mode.d[4 * i] - Math.max(-2 / size, Math.min(2 / size, t)) * o * ny[1]); base[k] = q[1]; move[k++] = amp * c * (mode.d[4 * i + 2] + Math.max(-2 / size, Math.min(2 / size, t)) * o * ny[0]); }); }
    return { stations: n + 1, loops: [flat.length], base, move, sharp: flat.map((_, i) => i === 0 || i === ids.length - 1 || i === ids.length || i === flat.length - 1), flat: [flat], caps: true, kind: 'steel' };
  });
  return { k: 'buckled', title: squeeze < 1 ? `${title}; the length is drawn ${Math.round(1 / squeeze)} times shorter` : title, parts, marks: [], most: most(parts), summary: title };
}
