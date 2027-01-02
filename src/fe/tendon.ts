/**
 * Prestressing tendons as equivalent loads.
 *
 * The tendon is a curve T(s) beside the axis of a chain of frame elements, with the force P(s) after losses along its
 * tangent t. It acts on the concrete with +P t at the first anchor, −P t at the last one and d(P t)/ds in between: the
 * radial pressure P κ and the friction dP/ds in one expression. The resultant of any stretch is the difference of P t at
 * its ends, and its moment about a point O the difference of (T − O) × P t. The loads on each element are set from these
 * two differences, so the internal forces at every node are exactly those of the tendon (N = −P cos θ,
 * M = −P cos θ · e), and all loads together are in equilibrium to round-off for every profile, force variation and mesh.
 *
 * Losses: friction P = Pj exp(−(μ α + K l)); anchorage slip by reverse friction, from the condition that the loss of
 * tendon strain over the slip zone equals the slip; then the loss from elastic shortening and a lump sum for the
 * long-term losses.
 */
import { BeamPart, LoadPart, FEModel, buildModel, beamEnds } from './model';
import type { FEResult } from './system';
import { ModelError } from './system';
import { chain } from './influence';
import { beamKinematics } from './beam';
import { memberForces, caseIndex } from './post';
import { pointLoad, lineLoad } from './parts';
import { V3, v, add, sub, mul, dot, cross, dist, len, lerp, unit } from '../geom/vec';
import { Curve, explodeCurve, curvePoint, curveTangent, divideByCount } from '../geom/curve';

/** Stretch of the profile: offsets from the member axis along local z (up) and lateral y, cubic in τ = s − a [m]. */
export interface ProfilePiece { a: number; b: number; z: number[]; y: number[] }
export interface TendonOptions {
  name?: string; lc?: string;
  /** Control points: distance along the members [m] (empty = evenly spaced) and eccentricity below the axis [m]. */
  ecc?: number[]; at?: number[];
  shape?: 'parabola' | 'straight';
  /** Distance from a high point over a support to the inflection point, as a share of the distance between the points around the low point. */
  inflection?: number;
  /** A curve in space (SI) instead of the control points; the members must then form a straight line. */
  curve?: Curve;
  force: number; area: number; E: number;
  mu: number; K: number; slip: number; jack: 'start' | 'end' | 'both';
  /** Long-term losses as a lump sum of stress [Pa]; share of the full elastic shortening loss (0, (n − 1)/2n for n tendons stressed one after the other, 1 pretensioned). */
  longTerm?: number; shortening?: number;
  /** cos θ = 1 and sin θ = tan θ, the usual hand-calculation simplification. */
  smallAngles?: boolean;
  /** Largest length of an element after dividing the members [m] (0 = a twentieth of the tendon length). */
  size?: number;
}
export interface TendonStation { s: number; P: number; Pjack: number; z: number; y: number; slope: number; p: V3 }
export interface Tendon {
  k: 'tendon'; name: string; lc: string; stations: TendonStation[];
  /** The members divided at the profile's break points, and the equivalent loads for them. */
  elements: BeamPart[]; loads: LoadPart[];
  /** For each of these elements, the index of the member it came from. */
  from: number[];
  /** Forces in the section from the tendon alone (N, Vy, Vz, T, My, Mz in element axes) along every element it runs along, from a to b in the direction of travel: shares t of its length and the forces there. */
  primary: { a: V3; b: V3; s: [number, number]; t: number[]; f: number[][] }[];
  length: number; angle: number;
  /** Elongation at jacking: total, and at the start and end anchors; slip zones from the start and the end [m] (0 = none). */
  elongation: { total: number; start: number; end: number }; zone: [number, number];
  /** Uniform stress losses [Pa] and average stress before them and after everything. */
  lossES: number; lossLT: number; fJack: number; fAverage: number;
  messages: string[]; summary: string;
}

const poly = (c: number[], t: number): number => c[0] + t * (c[1] + t * (c[2] + t * c[3]));
const slope = (c: number[], t: number): number => c[1] + t * (2 * c[2] + 3 * t * c[3]);
const bend = (c: number[], t: number): number => 2 * c[2] + 6 * t * c[3];
const FLAT = [0, 0, 0, 0];

/**
 * Profile through control points (z up). 'straight': a polygon. 'parabola': inner points are low and high points in turn with a level
 * tangent; between a low and a high point two parabolas meet at an inflection point `ratio`·span from the high point
 * (ratio 0: one parabola up to the high point, where the tendon then has a kink). The outer points are anchors with a free slope.
 */
export function profile(at: number[], z: number[], shape: 'parabola' | 'straight', ratio: number): { pieces: ProfilePiece[]; cuts: number[] } {
  const n = at.length, pieces: ProfilePiece[] = [], cuts = [...at];
  const quad = (a: number, b: number, z0: number, m0: number, z1: number) => { const h = b - a; pieces.push({ a, b, z: [z0, m0, (z1 - z0 - m0 * h) / (h * h), 0], y: FLAT }); };
  if (shape === 'straight' || n === 2) { for (let i = 1; i < n; i++) pieces.push({ a: at[i - 1], b: at[i], z: [z[i - 1], (z[i] - z[i - 1]) / (at[i] - at[i - 1]), 0, 0], y: FLAT }); return { pieces, cuts }; }
  for (let i = 1; i < n - 1; i++) { const d0 = z[i] - z[i - 1], d1 = z[i + 1] - z[i]; if (d0 * d1 > 0) throw new ModelError(`Tendon point ${i + 1} is neither a low nor a high point of the profile. With the shape "parabola" the points between the anchors must be low and high points in turn (such as start, low point, support, low point, end). Use the shape "straight" for a polygon, or give the profile as a curve.`); }
  for (let i = 1; i < n; i++) {
    const a = at[i - 1], b = at[i], h = b - a;
    if (i === 1) { const m = 2 * (z[1] - z[0]) / h; quad(a, b, z[0], m, z[1]); continue; }          // vertex at the first inner point
    if (i === n - 1) { quad(a, b, z[i - 1], 0, z[i]); continue; }
    if (z[i] === z[i - 1]) { quad(a, b, z[i], 0, z[i]); continue; }
    const up = z[i] > z[i - 1], low = up ? i - 1 : i, lam = ratio * (at[low + 1] - at[low - 1]);
    if (!(lam < h * (1 - 1e-9))) throw new ModelError(`The inflection point between tendon points ${i} and ${i + 1} would lie outside them. Use an Inflection below ${+(h / (at[low + 1] - at[low - 1])).toFixed(3)}.`);
    if (lam <= 1e-9 * h) { if (up) quad(a, b, z[i - 1], 0, z[i]); else quad(a, b, z[i - 1], 2 * (z[i] - z[i - 1]) / h, z[i]); continue; }
    const c = up ? b - lam : a + lam, zc = up ? z[i - 1] + (z[i] - z[i - 1]) * (h - lam) / h : z[i - 1] + (z[i] - z[i - 1]) * lam / h, m = 2 * (z[i] - z[i - 1]) / h;
    quad(a, c, z[i - 1], 0, zc); quad(c, b, zc, m, z[i]); cuts.push(c);
  }
  return { pieces, cuts };
}

interface Frame { o: V3; x: V3; y: V3; z: V3 }
interface Leg { e: number; flip: boolean; s0: number; L: number; f: Frame }
const p3 = (q: V3) => `(${+q.x.toFixed(3)}, ${+q.y.toFixed(3)}, ${+q.z.toFixed(3)}) m`;

export function makeTendon(members: BeamPart[], o: TendonOptions): Tendon {
  const messages: string[] = [], name = o.name || 'Tendon', lc = o.lc || 'PT', small = !!o.smallAngles;
  if (!members.length) throw new ModelError('The tendon has no members to run along. Connect Beam elements, and check the ID.');
  if (members.some(m => m.type !== 'beam')) throw new ModelError('A tendon can only run along frame members (Beam elements), not along trusses or cables.');
  if (!(o.force > 0)) throw new ModelError('The jacking force must be positive.');
  if (!(o.area > 0) || !(o.E > 0)) throw new ModelError('The tendon needs a positive area and Young\'s modulus.');
  for (const [k, x] of [['friction coefficient', o.mu], ['wobble coefficient', o.K], ['anchorage slip', o.slip], ['long-term loss', o.longTerm ?? 0], ['inflection', o.inflection ?? 0], ['elastic shortening factor', o.shortening ?? 0]] as [string, number][]) if (!(x >= 0) || !Number.isFinite(x)) throw new ModelError(`The ${k} must not be negative.`);
  if ((o.shortening ?? 0) > 1) throw new ModelError('The elastic shortening factor lies between 0 and 1.');

  // ---- the chain of members, in the direction of travel
  const m: FEModel = buildModel(members, [], [], 1e-6), legs: Leg[] = []; let total = 0;
  for (const { e, flip } of chain(m, m.beams.map((_, i) => i))) {
    const kin = beamKinematics(m, m.beams[e]), [a, b] = beamEnds(m, m.beams[e]), R = kin.R, x = mul(v(R[0], R[1], R[2]), flip ? -1 : 1), z = v(R[6], R[7], R[8]);
    legs.push({ e, flip, s0: total, L: kin.L, f: { o: flip ? b : a, x, y: cross(z, x), z } }); total += kin.L;
  }
  // The eccentricity is measured along local z: carried around the bend between two members, it must stay on the same side.
  for (let i = 1; i < legs.length; i++) {
    const { x: x0, z: z0 } = legs[i - 1].f, { o: joint, x: x1, z: z1 } = legs[i].f, c = 1 + dot(x0, x1);
    if (c > 1e-9 && dot(sub(z0, mul(add(x0, x1), dot(z0, x1) / c)), z1) < 0) throw new ModelError(`The local z axes of the two members that meet at ${p3(joint)} point to opposite sides, so the tendon would change sides there. Draw both members in the same direction, or set the same reference vector and orientation angle.`);
  }
  const straight = legs.every(l => dot(l.f.x, legs[0].f.x) > 1 - 1e-10 && len(sub(sub(l.f.o, legs[0].f.o), mul(legs[0].f.x, l.s0))) < 1e-6 * total);

  // ---- profile
  let pieces: ProfilePiece[], cuts: number[], common: Frame | null = null;
  if (o.curve) {
    if (!straight) throw new ModelError('A tendon given as a curve needs members that form one straight line. For curved or cranked members give the eccentricities instead.');
    common = legs[0].f; ({ pieces, cuts } = fromCurve(o.curve, common, total));
  } else {
    const e = o.ecc ?? [];
    if (e.length < 2) throw new ModelError('Give the eccentricity at two or more points (positive below the member axis), for example start, middle and end, or connect a curve.');
    if (e.some(x => !Number.isFinite(x))) throw new ModelError('The eccentricities must be numbers.');
    const at = o.at?.length ? [...o.at] : e.map((_, i) => total * i / (e.length - 1));
    if (at.length !== e.length) throw new ModelError(`There are ${e.length} eccentricities but ${at.length} positions. Give one position for each, or none to space them evenly.`);
    if (at.some((x, i) => i > 0 && !(x > at[i - 1] + 1e-6 * total))) throw new ModelError('The tendon positions must increase along the members.');
    if (at[0] < -1e-6 * total || at[at.length - 1] > total * (1 + 1e-6)) throw new ModelError(`The tendon positions must lie between 0 and the length of the members, ${+total.toFixed(3)} m.`);
    at[0] = Math.max(0, at[0]); at[at.length - 1] = Math.min(total, at[at.length - 1]);
    ({ pieces, cuts } = profile(at, e.map(x => -x), o.shape ?? 'parabola', o.inflection ?? 0));
  }
  const s0 = pieces[0].a, s1 = pieces[pieces.length - 1].b, tol = 1e-9 * total;

  // ---- members divided at the break points of the profile and to the largest size
  const size = o.size && o.size > 0 ? o.size : (s1 - s0) / 20, elements: BeamPart[] = [], from: number[] = [];
  interface Bit { leg: Leg; a: number; b: number; el: BeamPart; mat: BeamPart['mat']; sec: BeamPart['sec'] }
  const bits: Bit[] = [], partOf = new Map(legs.map(l => [m.beams[l.e].part, l]));
  members.forEach((part, pi) => {
    const l = partOf.get(pi)!, main = [0, ...cuts.map(c => c - l.s0).filter(c => c > 1e-6 * total && c < l.L - 1e-6 * total).sort((p, q) => p - q), l.L].filter((c, i, a) => i === 0 || c - a[i - 1] > 1e-9 * total), t: number[] = [0];
    for (let i = 1; i < main.length; i++) { const n = Math.max(1, Math.ceil((main[i] - main[i - 1]) / size - 1e-9)); for (let k = 1; k <= n; k++) t.push(k === n ? main[i] : main[i - 1] + (main[i] - main[i - 1]) * k / n); }
    const [ea, eb] = beamEnds(m, m.beams[l.e]), at = (s: number) => lerp(ea, eb, l.flip ? 1 - s / l.L : s / l.L), n = t.length - 1, no = [false, false, false, false, false, false], made: Bit[] = [];
    for (let i = 0; i < n; i++) {
      // Outer ends keep the node, the offset and the releases of the member.
      const first = i === 0, last = i === n - 1, atStart = l.flip ? last : first, atEnd = l.flip ? first : last, sa = l.flip ? t[i + 1] : t[i], sb = l.flip ? t[i] : t[i + 1];
      const el: BeamPart = n === 1 ? part : { ...part, a: atStart ? part.a : at(sa), b: atEnd ? part.b : at(sb), offA: atStart ? part.offA : null, offB: atEnd ? part.offB : null, rel: [...(atStart ? part.rel.slice(0, 6) : no), ...(atEnd ? part.rel.slice(6) : no)], ci: part.ci === 0 && atStart ? 0 : 1, cn: 3 };
      if (n > 1) { const [p0, p1] = part.span ?? [part.ci / part.cn, (part.ci + 1) / part.cn], on = (s: number) => p0 + (p1 - p0) * (l.flip ? 1 - s / l.L : s / l.L); el.span = [on(sa), on(sb)]; }
      if (n > 1) { if (part.ci === part.cn - 1 && atEnd) el.ci = 2; el.summary = part.summary; }
      made.push({ leg: l, a: l.s0 + t[i], b: l.s0 + t[i + 1], el, mat: part.mat, sec: part.sec });
    }
    if (l.flip) made.reverse();
    for (const b of made) { bits.push(b); elements.push(b.el); from.push(pi); }
  });
  bits.sort((p, q) => p.a - q.a);
  const run = bits.filter(b => b.a > s0 - tol && b.b < s1 + tol);
  if (!run.length) throw new ModelError('The tendon is too short for the members it runs along.');

  // ---- tendon geometry on a fine grid; every break point appears twice, before and after it
  interface Pt { s: number; bit: number; T: V3; t: V3; z: number; y: number; l: number; w: number }     // t: tangent (unit, or (1, y′, z′) for small angles); l: tendon length; w: angle change so far
  const place = (bit: Bit, pc: ProfilePiece, s: number) => {
    const f = common ?? bit.leg.f, q = s - pc.a, z = poly(pc.z, q), y = poly(pc.y, q), g = add(f.x, add(mul(f.y, slope(pc.y, q)), mul(f.z, slope(pc.z, q))));
    return { T: add(add(bit.leg.f.o, mul(bit.leg.f.x, s - bit.leg.s0)), add(mul(f.y, y), mul(f.z, z))), t: small ? g : unit(g), z, y };
  };
  const pts: Pt[] = [], fine = (s1 - s0) / 200, GA = [[-0.9061798459386640, 0.2369268850561891], [-0.5384693101056831, 0.4786286704993665], [0, 0.5688888888888889], [0.5384693101056831, 0.4786286704993665], [0.9061798459386640, 0.2369268850561891]];
  let l = 0, w = 0, ip = 0;
  run.forEach((bit, bi) => {
    while (ip < pieces.length - 1 && pieces[ip].b <= bit.a + tol) ip++;
    for (let k = ip; k < pieces.length && pieces[k].a < bit.b - tol; k++) {
      const pc = pieces[k], a = Math.max(bit.a, pc.a), b = Math.min(bit.b, pc.b), n = Math.max(1, Math.ceil((b - a) / fine - 1e-9));
      const g0 = place(bit, pc, a), prev = pts[pts.length - 1];
      if (prev) w += small ? len(sub(g0.t, prev.t)) : Math.atan2(len(cross(prev.t, g0.t)), dot(prev.t, g0.t));     // kink
      pts.push({ s: a, bit: bi, ...g0, l, w });
      for (let i = 1; i <= n; i++) {
        const u0 = a + (b - a) * (i - 1) / n, u1 = i === n ? b : a + (b - a) * i / n;
        // A change of sign of the curvature inside a cubic stretch is handled by halving: |κ| is then integrated on both sides.
        const flex = [pc.z, pc.y].map(c => (c[3] !== 0 ? pc.a - c[2] / (3 * c[3]) : NaN)).filter(x => x > u0 + tol && x < u1 - tol).sort((p, q) => p - q), lim = [u0, ...flex, u1];
        for (let j = 1; j < lim.length; j++) for (const [xi, wt] of GA) {
          const h = (lim[j] - lim[j - 1]) / 2, q = (lim[j] + lim[j - 1]) / 2 + h * xi - pc.a, y1 = slope(pc.y, q), z1 = slope(pc.z, q), y2 = bend(pc.y, q), z2 = bend(pc.z, q), g = 1 + y1 * y1 + z1 * z1;
          l += wt * h * (small ? 1 : Math.sqrt(g)); w += wt * h * (small ? Math.hypot(y2, z2) : Math.sqrt((y1 * z2 - z1 * y2) ** 2 + z2 * z2 + y2 * y2) / g);
        }
        pts.push({ s: u1, bit: bi, ...place(bit, pc, u1), l, w });
      }
    }
  });
  const n = pts.length, EA = o.E * o.area, phi = pts.map(p => o.mu * p.w + o.K * p.l), end = phi[n - 1], lt = pts.map(p => p.l), Lt = lt[n - 1], Pj = o.force;

  // ---- friction and anchorage slip
  const fromA = o.jack !== 'end', fromB = o.jack !== 'start', PA = phi.map(f => Pj * Math.exp(-f)), PB = phi.map(f => Pj * Math.exp(f - end));
  const P0 = pts.map((_, i) => (fromA && fromB ? Math.max(PA[i], PB[i]) : fromA ? PA[i] : PB[i]));
  /** ∫ exp(sg·φ) dl from the start up to grid interval i plus a share t of it (φ and l linear within an interval). */
  const cum = (sg: number): ((i: number, t: number) => number) => {
    const part = (i: number, t: number) => { const dl = t * (lt[i + 1] - lt[i]), d = sg * t * (phi[i + 1] - phi[i]); return dl * Math.exp(sg * phi[i]) * (Math.abs(d) < 1e-5 ? 1 + d / 2 + d * d / 6 : Math.expm1(d) / d); }, c = [0];
    for (let i = 0; i + 1 < n; i++) c.push(c[i] + part(i, 1));
    return (i, t) => c[i] + (i + 1 < n ? part(i, t) : 0);
  };
  const Im = cum(-1), Ip = cum(1), need = o.slip * EA;
  const phiAt = (i: number, t: number) => phi[i] + (i + 1 < n ? t * (phi[i + 1] - phi[i]) : 0), lAt = (i: number, t: number) => lt[i] + (i + 1 < n ? t * (lt[i + 1] - lt[i]) : 0);
  /** Position (grid interval and share) at which an increasing function reaches zero, or null. */
  const solve = (g: (i: number, t: number) => number): [number, number] | null => {
    if (g(n - 1, 0) < 0) return null;
    let a = 0, b = n - 1; while (b - a > 1) { const c = (a + b) >> 1; if (g(c, 0) >= 0) b = c; else a = c; }
    if (g(a, 0) >= 0) return [a, 0];
    let u = 0, x = 1; for (let k = 0; k < 100 && x - u > 1e-15; k++) { const c = (u + x) / 2; if (g(a, c) >= 0) x = c; else u = c; }
    return [a, (u + x) / 2];
  };
  const tot = Im(n - 1, 0), totP = Ip(n - 1, 0), P1 = [...P0], zone: [number, number] = [0, 0];
  if (need > 0) {
    // Loss area of a slip zone that ends at (i, t). From the start: P − P′ = Pj (e^−φ − e^(φ − 2φz)); from the end the same with φ measured from there.
    const areaA = (i: number, t: number) => Pj * (Im(i, t) - Math.exp(-2 * phiAt(i, t)) * Ip(i, t)), areaB = (i: number, t: number) => Pj * Math.exp(-end) * ((totP - Ip(i, t)) - Math.exp(2 * phiAt(i, t)) * (tot - Im(i, t)));
    const zA = fromA ? solve((i, t) => areaA(i, t) - need) : null, zB = fromB ? solve((i, t) => need - areaB(i, t)) : null, okA = !!zA, okB = fromB && areaB(0, 0) >= need;
    const both = fromA && fromB, apart = !both || (okA && okB && phiAt(...zA!) <= end / 2 + 1e-12 && phiAt(...zB!) >= end / 2 - 1e-12);
    const setA = (c: number, upTo: number) => { for (let i = 0; i < n; i++) if (lt[i] <= upTo + 1e-12 * Lt) P1[i] = Math.min(P1[i], c * Math.exp(phi[i])); }, setB = (c: number, from: number) => { for (let i = 0; i < n; i++) if (lt[i] >= from - 1e-12 * Lt) P1[i] = Math.min(P1[i], c * Math.exp(end - phi[i])); };
    const lost = () => new ModelError('The anchorage slip takes away the whole tendon force. Check the slip, the tendon length, its area and its Young\'s modulus.');
    if (apart) {
      if (fromA) { if (okA) { zone[0] = lAt(...zA!); setA(Pj * Math.exp(-2 * phiAt(...zA!)), zone[0]); } else { const c = (Pj * tot - need) / totP; if (!(c > 0)) throw lost(); zone[0] = Lt; setA(c, Lt); } }
      if (fromB) { if (okB) { const f = phiAt(...zB!); zone[1] = Lt - lAt(...zB!); setB(Pj * Math.exp(-2 * (end - f)), Lt - zone[1]); } else { const c = (Pj * Math.exp(-end) * totP - need) / (Math.exp(end) * tot); if (!(c > 0)) throw lost(); zone[1] = Lt; setB(c, 0); } }
    } else {
      // The two zones meet at a point that does not move: both slips and the continuity of the force there give the point and the two force levels.
      const half = solve((i, t) => phiAt(i, t) - end / 2)!, before = (i: number, t: number) => (phiAt(i, t) <= end / 2 ? Pj * Im(i, t) : Pj * (Im(...half) + Math.exp(-end) * (Ip(i, t) - Ip(...half)))), all = before(n - 1, 0);
      const cA = (i: number, t: number) => (before(i, t) - need) / Math.max(Ip(i, t), 1e-300), cB = (i: number, t: number) => (all - before(i, t) - need) / Math.max(Math.exp(end) * (tot - Im(i, t)), 1e-300);
      const at = solve((i, t) => { const a = cA(i, t), b = cB(i, t); return a * Math.exp(phiAt(i, t)) - b * Math.exp(end - phiAt(i, t)); });
      if (!at || !(cA(...at) > 0) || !(cB(...at) > 0)) throw lost();
      zone[0] = lAt(...at); zone[1] = Lt - zone[0]; const a = cA(...at), b = cB(...at);
      for (let i = 0; i < n; i++) P1[i] = Math.min(a * Math.exp(phi[i]), b * Math.exp(end - phi[i]));     // the smaller one, so that at a kink each side gets its own value
    }
    if ((zone[0] === Lt && !fromB) || (zone[1] === Lt && !fromA)) messages.push('The anchorage slip reaches the far end of the tendon: the force is reduced over its whole length.');
  }

  // ---- losses that are the same along the tendon
  const mean = (f: (i: number) => number) => { let s = 0; for (let i = 0; i + 1 < n; i++) s += (f(i) + f(i + 1)) / 2 * (lt[i + 1] - lt[i]); return s / Lt; };
  // Strain of the concrete beside the tendon under the prestress alone, per unit tendon force: (1/A + z²/Iy + y²/Iz)/E.
  const flexible = (i: number) => { const b = run[pts[i].bit], q = b.sec, p = q.Iyz ?? 0, { y, z } = pts[i]; return (1 / q.A + (p ? (z * z * q.Iz - 2 * y * z * p + y * y * q.Iy) / (q.Iy * q.Iz - p * p) : z ** 2 / q.Iy + y ** 2 / q.Iz)) / b.mat.E; }, share = o.shortening ?? 0;
  const lossES = share > 0 ? share * o.E * mean(i => P1[i] * flexible(i)) / (1 + share * EA * mean(flexible)) : 0, lossLT = o.longTerm ?? 0, drop = (lossES + lossLT) * o.area;
  const P = P1.map(p => p - drop);
  if (!(Math.min(...P) > 0)) throw new ModelError('The losses are larger than the tendon force. Check the jacking force, the area and the long-term loss.');

  // ---- equivalent loads
  const G = pts.map((p, i) => mul(p.t, P[i])), O = v(), nodal = new Map<string, { p: V3; F: V3; M: V3 }>(), loads: LoadPart[] = [];
  const onNode = (p: V3, F: V3, M: V3) => { const k = `${p.x.toFixed(7)},${p.y.toFixed(7)},${p.z.toFixed(7)}`, q = nodal.get(k); if (q) { q.F = add(q.F, F); q.M = add(q.M, M); } else nodal.set(k, { p, F, M }); };
  const primary: Tendon['primary'] = [];
  run.forEach((bit, bi) => {
    const own = pts.map((_, i) => i).filter(i => pts[i].bit === bi), i0 = own[0], i1 = own[own.length - 1], el = bit.el, flip = bit.leg.flip, f = bit.leg.f;
    const A = add(el.a, el.offA ?? O), B = add(el.b, el.offB ?? O), x = unit(sub(B, A)), z = f.z, y = cross(z, x), Le = dist(A, B), nodeS = flip ? el.b : el.a, nodeE = flip ? el.a : el.b;
    // Nodes take the difference of P t between the elements that meet there; at the anchors all of it.
    onNode(nodeS, G[i0], cross(sub(pts[i0].T, nodeS), G[i0])); onNode(nodeE, mul(G[i1], -1), mul(cross(sub(pts[i1].T, nodeE), G[i1]), -1));
    const R = sub(G[i1], G[i0]), M = sub(cross(sub(pts[i1].T, A), G[i1]), cross(sub(pts[i0].T, A), G[i0])), lin = (F: number, m1: number) => { const q = 2 * F / Le, t = 6 * m1 / (Le * Le); return [2 * q - t, t - q]; };
    const px = dot(R, x) / Le, [y0, y1] = lin(dot(R, y), dot(M, z)), [z0, z1] = lin(dot(R, z), -dot(M, y)), Mx = dot(M, x);
    const w0 = v(px, y0, z0), w1 = v(px, y1, z1), scale = P[i0] / Le;
    if (Math.max(len(w0), len(w1)) > 1e-13 * scale) loads.push({ ...lineLoad(w0, w1, { ids: [el.id], sys: 'local', lc }), at: [A, B], tendon: true } as LoadPart);
    if (Math.abs(Mx) > 1e-13 * P[i0] * Le) { onNode(el.a, O, mul(x, Mx / 2)); onNode(el.b, O, mul(x, Mx / 2)); }
    // Forces in the section from the tendon alone, on the +x face of the element.
    const force = (i: number): number[] => { const s = flip ? 1 : -1, F = mul(G[i], s), q = mul(cross(sub(pts[i].T, add(f.o, mul(f.x, pts[i].s - bit.leg.s0))), G[i]), s); return [dot(F, x), dot(F, y), dot(F, z), dot(q, x), -dot(q, y), dot(q, z)]; };
    primary.push({ a: flip ? B : A, b: flip ? A : B, s: [bit.a, bit.b], t: own.map(i => (pts[i].s - bit.a) / (bit.b - bit.a)), f: own.map(force) });
  });
  const big = Math.max(...P);
  for (const q of nodal.values()) if (len(q.F) > 1e-12 * big || len(q.M) > 1e-12 * big * total) loads.push({ ...pointLoad(q.p, q.F, q.M, lc), tendon: true });
  // A hinge at an anchor would keep the anchor moment out of the member.
  for (const [bit, i, atS] of [[run[0], 0, true], [run[run.length - 1], n - 1, false]] as [Bit, number, boolean][]) {
    const startEnd = atS !== bit.leg.flip, rel = bit.el.rel.slice(startEnd ? 0 : 6, startEnd ? 6 : 12), e = Math.hypot(pts[i].z, pts[i].y);
    if (rel[0] || rel[2] || ((rel[4] || rel[5]) && e * P[i] > 1e-9 * big * total)) throw new ModelError(`The member is released where the tendon is anchored, at ${p3(pts[i].T)}, so the anchor force cannot enter it. Remove the release and use a pinned support instead.`);
  }
  // ---- summary
  const middle: [number, number] = fromA && fromB ? solve(end > 1e-12 ? (i, t) => phiAt(i, t) - end / 2 : (i, t) => lAt(i, t) - Lt / 2)! : fromA ? [n - 1, 0] : [0, 0];
  const partA = Pj * Im(...middle) / EA, partB = Pj * Math.exp(-end) * (totP - Ip(...middle)) / EA;
  const stations = pts.map((p, i): TendonStation => ({ s: p.s, P: P[i], Pjack: P0[i], z: p.z, y: p.y, slope: dot(p.t, (common ?? run[p.bit].leg.f).z) / dot(p.t, run[p.bit].leg.f.x), p: p.T })).filter((q, i, a) => i === 0 || q.s - a[i - 1].s > tol || Math.abs(q.slope - a[i - 1].slope) > 1e-9);
  const avg = mean(i => P[i]);
  return {
    k: 'tendon', name, lc, stations, elements, loads, from, primary, length: Lt, angle: pts[n - 1].w, elongation: { total: partA + partB, start: partA, end: partB }, zone, lossES, lossLT, fJack: Pj / o.area, fAverage: avg / o.area, messages,
    summary: `${name}: ${+Lt.toFixed(3)} m, jacking force ${+(Pj / 1000).toFixed(1)} kN, ${+(P[0] / 1000).toFixed(1)} kN at the start and ${+(P[n - 1] / 1000).toFixed(1)} kN at the end after losses`,
  };
}

/** Direction of a curve; at its ends from a second-order difference to one side. */
function tangent(c: Curve, t: number): V3 {
  const h = 1e-4;
  if (c.k === 'arc' || (t > h && t < 1 - h)) return curveTangent(c, t);
  const d = t < 0.5 ? h : -h, a = curvePoint(c, t), b = curvePoint(c, t + d), e = curvePoint(c, t + 2 * d);
  return unit(mul(sub(sub(mul(b, 4), mul(a, 3)), e), Math.sign(d)));
}
/** Offsets of a curve from a straight member line, as cubic pieces with the slopes of the curve. */
function fromCurve(c: Curve, f: Frame, total: number): { pieces: ProfilePiece[]; cuts: number[] } {
  type Q = { s: number; y: number; z: number; dy: number; dz: number };
  const at = (p: V3, t: V3): Q => { const d = sub(p, f.o), g = dot(t, f.x); return { s: dot(d, f.x), y: dot(d, f.y), z: dot(d, f.z), dy: dot(t, f.y) / g, dz: dot(t, f.z) / g }; };
  let segs = explodeCurve(c).filter(q => dist(curvePoint(q, 0), curvePoint(q, 1)) > 1e-9 * total).map(q => { const ts = q.k === 'line' ? [0, 1] : [...divideByCount(q, 48).slice(0, 48), 1]; return ts.map(t => at(curvePoint(q, t), q.k === 'line' ? sub(q.b, q.a) : tangent(q, t))); });
  if (!segs.length) throw new ModelError('The tendon curve has no length.');
  if (segs[0][0].s > segs[segs.length - 1][segs[segs.length - 1].length - 1].s) segs = segs.reverse().map(q => [...q].reverse());
  const pieces: ProfilePiece[] = [], cuts: number[] = [];
  for (const q of segs) {
    cuts.push(q[0].s, q[q.length - 1].s);
    for (let i = 1; i < q.length; i++) {
      const a = q[i - 1], b = q[i], h = b.s - a.s;
      if (!(h > 1e-9 * total) || ![a.dy, a.dz, b.dy, b.dz].every(x => Math.abs(x) < 1e3)) throw new ModelError('The tendon curve must run forward along the members: it turns back or stands square to them somewhere.');
      const cub = (p: number, dp: number, r: number, dr: number) => [p, dp, (3 * (r - p) / h - 2 * dp - dr) / h, (2 * (p - r) / h + dp + dr) / (h * h)];
      pieces.push({ a: a.s, b: b.s, y: cub(a.y, a.dy, b.y, b.dy), z: cub(a.z, a.dz, b.z, b.dz) });
    }
  }
  const s0 = pieces[0].a, s1 = pieces[pieces.length - 1].b;
  if (s0 < -1e-6 * total || s1 > total * (1 + 1e-6)) throw new ModelError(`The tendon curve reaches past the ends of the members (from ${+s0.toFixed(3)} m to ${+s1.toFixed(3)} m along ${+total.toFixed(3)} m). Shorten it, or anchor it at the end sections.`);
  if (s0 < 0) pieces[0].a = 0;
  if (s1 > total) pieces[pieces.length - 1].b = total;
  return { pieces, cuts: cuts.map(x => Math.min(total, Math.max(0, x))) };
}

export interface SecondaryStation { s: number; p: V3; total: number[]; primary: number[] }
/**
 * Total and primary section forces of the prestress at the ends of all elements along a tendon. The primary part is that of the tendons
 * alone, −P e for the moment; the rest is the secondary (hyperstatic) part, from the reactions the supports add.
 */
export function secondaryForces(r: FEResult, tendons: Tendon[], lcase?: string): SecondaryStation[] {
  if (!tendons.length) throw new ModelError('Connect at least one Tendon.');
  if (!r.cases.length) throw new ModelError('This result has no load cases.');
  const c = r.cases[caseIndex(r, lcase || tendons[0].lc)], out: SecondaryStation[] = [], m = r.model;
  let size = 0; for (const t of tendons) for (const q of t.primary) size = Math.max(size, dist(q.a, tendons[0].primary[0].a), dist(q.b, tendons[0].primary[0].a));
  const tol = 1e-6 * size;
  // Every element of the model that lies on a piece of a tendon's path.
  const on = (p: V3, q: Tendon['primary'][number]): number | null => { const d = sub(q.b, q.a), L2 = dot(d, d), t = dot(sub(p, q.a), d) / L2; return t > -tol / Math.sqrt(L2) && t < 1 + tol / Math.sqrt(L2) && len(sub(p, add(q.a, mul(d, t)))) < tol ? Math.min(1, Math.max(0, t)) : null; };
  const rows: { s: number; e: number; end: number; p: V3; f: number[]; mid: number }[] = [];
  m.beams.forEach((b, e) => {
    if (b.type !== 'beam') return;
    const [a, z] = beamEnds(m, b), f = [new Array<number>(6).fill(0), new Array<number>(6).fill(0)]; let s: [number, number] | null = null;
    for (const td of tendons) for (const q of td.primary) {
      const ta = on(a, q), tz = on(z, q);
      if (ta === null || tz === null || Math.abs(ta - tz) < 1e-9) continue;
      s ??= [q.s[0] + ta * (q.s[1] - q.s[0]), q.s[0] + tz * (q.s[1] - q.s[0])];
      [ta, tz].forEach((u, k) => { let j = 1; while (j < q.t.length - 1 && q.t[j] < u) j++; const h = q.t[j] - q.t[j - 1], c0 = h > 0 ? Math.min(1, Math.max(0, (u - q.t[j - 1]) / h)) : 1; for (let i = 0; i < 6; i++) f[k][i] += q.f[j - 1][i] + c0 * (q.f[j][i] - q.f[j - 1][i]); });
    }
    if (s) for (const k of [0, 1]) rows.push({ s: (s as [number, number])[k], e, end: k, p: k ? z : a, f: f[k], mid: ((s as [number, number])[0] + (s as [number, number])[1]) / 2 });
  });
  if (!rows.length) throw new ModelError('No element of the result lies along the tendon. Use the result of the model that was built with the Elements and Loads of the Tendon component.');
  rows.sort((p, q) => p.mid - q.mid || p.s - q.s);
  for (const q of rows) { const [a, z] = beamEnds(m, m.beams[q.e]); out.push({ s: q.s, p: q.p, total: memberForces(m, c, q.e, q.end ? dist(a, z) : 0), primary: q.f }); }
  return out;
}
