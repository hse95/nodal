/**
 * Moving loads: the largest and smallest value of a response while vehicles cross the structure.
 *
 * The influence line of a frame is known exactly. With y = K⁻¹a (see influence.ts) the influence ordinate at a
 * position is the displacement of the path in the field y, and between nodes that field follows the exact shape
 * functions of the beam (cubic, with or without shear deformation). A load inside the element that carries the
 * response adds the fixed-end part, which is cubic on each side of the section as well. The influence line is
 * therefore kept here as exact cubic pieces, not as sampled ordinates.
 *
 * The effect of a train of axles, R(x) = Σ Pᵢ η(x + oᵢ), is then also a piecewise cubic of the position x, with breaks
 * wherever an axle stands on a break of η. On every piece the extreme is at an end or at a root of a quadratic, so the
 * governing position is found in closed form and does not depend on a step size. One variable axle spacing is handled
 * the same way: at the governing position the spacing is at one of its limits, or both groups of axles stand at an
 * extreme of their own.
 *
 * One factorization serves all responses; each response costs one or two solutions.
 */
import { FEModel, FEBeam, FELoad, nodeXYZ, beamEnds, principalSection } from './model';
import { FESystem, ModelError } from './system';
import { checkModel } from './analysis';
import { BeamKin, turn12 } from './beam';
import { chain, parseResponse, Response, SECTION_FORCES } from './influence';
import type { Factor } from './sparse';
import { V3, v, add, sub, mul, dot, cross, dist, unit, len } from '../geom/vec';

// ---- vehicles ---------------------------------------------------------------------------------------------------
/** One axle: its load [N] and the distance to the axle in front of it [m], as a range (equal limits = fixed). */
export interface Axle { P: number; gap: [number, number] }
export interface Vehicle {
  k: 'vehicle'; name: string;
  /** Front axle first. At most one spacing may be variable. */
  axles: Axle[];
  /** Lane load [N/m], placed only where it adds to the effect. */
  lane: number;
  /** Dynamic load allowance on the axles (0.33 = 33 %); never applied to the lane load. */
  im: number;
  /** Factors on the axles and on the lane load (0.9 and 0.9 for the two-truck combination). */
  fAxle: number; fLane: number;
  /** Leave out axles that reduce the effect (AASHTO LRFD 3.6.1.3.1). */
  neglect: boolean;
  /** 'pier': only for negative moment between the points of contraflexure and for reactions at interior supports. */
  scope: 'all' | 'pier';
  summary: string;
}
const KIP = 4448.2216152605, FT = 0.3048;
export function vehicle(name: string, axles: Axle[], o: Partial<Omit<Vehicle, 'k' | 'name' | 'axles' | 'summary'>> = {}): Vehicle {
  if (!axles.length && !((o.lane ?? 0) > 0)) throw new ModelError(`Vehicle "${name}" has no axles and no lane load.`);
  axles.forEach((a, i) => {
    if (!(a.P > 0) || !Number.isFinite(a.P)) throw new ModelError(`Vehicle "${name}": axle load ${i + 1} must be a positive number.`);
    if (i && !(a.gap[0] >= 0 && a.gap[1] >= a.gap[0])) throw new ModelError(`Vehicle "${name}": the spacing before axle ${i + 1} must not be negative, and its largest value must not be below its smallest.`);
  });
  if (axles.slice(1).filter(a => a.gap[1] > a.gap[0]).length > 1) throw new ModelError(`Vehicle "${name}" has more than one variable spacing. Only one spacing may vary.`);
  const x = { lane: 0, im: 0, fAxle: 1, fLane: 1, neglect: true, scope: 'all' as const, ...o };
  if (!(x.lane >= 0) || !(x.im >= 0) || !(x.fAxle >= 0) || !(x.fLane >= 0)) throw new ModelError(`Vehicle "${name}": the lane load, the dynamic load allowance and the factors must not be negative.`);
  const kN = axles.reduce((s, a) => s + a.P, 0) / 1000;
  return { k: 'vehicle', name, axles, ...x, summary: `${name}: ${axles.length} axle${axles.length === 1 ? '' : 's'}, ${+kN.toFixed(1)} kN${x.im ? `, IM ${+(100 * x.im).toFixed(1)} %` : ''}${x.lane ? `, lane load ${+(x.lane / 1000).toFixed(2)} kN/m` : ''}${x.fAxle !== 1 || x.fLane !== 1 ? `, factors ${x.fAxle} and ${x.fLane}` : ''}` };
}
export const VEHICLE_TYPES = ['HL-93', 'HL-93 truck', 'HL-93 tandem', 'HL-93 deflection', 'Fatigue', 'Custom'];
/**
 * AASHTO LRFD live load (article 3.6.1.2 and 3.6.1.3; fatigue 3.6.1.4; IM 3.6.2). `us` picks the values in kip and ft; otherwise the
 * rounded values of the SI edition (35 + 145 + 145 kN at 4.3 m, 110 + 110 kN at 1.2 m, 9.3 kN/m).
 */
export function aashto(type: string, us: boolean): Vehicle[] {
  const a = us
    ? { P1: 8 * KIP, P2: 32 * KIP, Pt: 25 * KIP, d: 14 * FT, dMax: 30 * FT, dt: 4 * FT, w: 0.64 * KIP / FT, two: 50 * FT, fat: 30 * FT }
    : { P1: 35e3, P2: 145e3, Pt: 110e3, d: 4.3, dMax: 9, dt: 1.2, w: 9.3e3, two: 15, fat: 9 };
  const fix = (P: number, g = 0): Axle => ({ P, gap: [g, g] }), truck: Axle[] = [fix(a.P1), fix(a.P2, a.d), { P: a.P2, gap: [a.d, a.dMax] }], short = [fix(a.P1), fix(a.P2, a.d), fix(a.P2, a.d)];
  const lane = { lane: a.w, im: 0.33 };
  switch (type) {
    case 'HL-93': return [
      vehicle('HL-93 truck + lane', truck, lane), vehicle('HL-93 tandem + lane', [fix(a.Pt), fix(a.Pt, a.dt)], lane),
      vehicle('HL-93 two trucks + lane (90 %)', [...short, { P: a.P1, gap: [a.two, Infinity] }, ...short.slice(1)], { ...lane, fAxle: 0.9, fLane: 0.9, scope: 'pier' })];
    case 'HL-93 truck': return [vehicle('HL-93 truck', truck, { im: 0.33 })];
    case 'HL-93 tandem': return [vehicle('HL-93 tandem', [fix(a.Pt), fix(a.Pt, a.dt)], { im: 0.33 })];
    case 'HL-93 deflection': return [vehicle('HL-93 truck alone', truck, { im: 0.33 }), vehicle('25 % of HL-93 truck + lane', truck, { ...lane, fAxle: 0.25 })];
    case 'Fatigue': return [vehicle('Fatigue truck', [fix(a.P1), fix(a.P2, a.d), fix(a.P2, a.fat)], { im: 0.15, neglect: false })];
    default: throw new ModelError(`Vehicle type "${type}" is not known. Use one of: ${VEHICLE_TYPES.join(', ')}.`);
  }
}

// ---- piecewise cubics ------------------------------------------------------------------------------------------
/** Contiguous cubic pieces: piece i covers s[i]…s[i+1] with value c0 + c1 τ + c2 τ² + c3 τ³, τ = s − s[i]. Zero outside. */
export interface Pieces { s: number[]; c: number[][] }
const poly = (c: number[], t: number): number => c[0] + t * (c[1] + t * (c[2] + t * c[3]));
/** Roots of c1 + 2 c2 τ + 3 c3 τ² strictly inside (0, h). */
function stationary(c1: number, c2: number, c3: number, h: number): number[] {
  const a = 3 * c3, b = 2 * c2, out: number[] = [], scale = Math.max(Math.abs(c1), Math.abs(b) * h, Math.abs(a) * h * h);
  if (scale === 0) return out;
  if (Math.abs(a) * h * h < 1e-13 * scale) { if (b !== 0) out.push(-c1 / b); }
  else { const D = b * b - 4 * a * c1; if (D >= 0) { const q = -0.5 * (b + (b >= 0 ? 1 : -1) * Math.sqrt(D)); out.push(q / a); if (q !== 0) out.push(c1 / q); } }
  return out.filter(t => t > 0 && t < h);
}
/** Zero crossings of a cubic inside (0, h), by bisection between its stationary points. */
function zeros(c: number[], h: number, tiny: number): number[] {
  const t = [0, ...stationary(c[1], c[2], c[3], h).sort((x, y) => x - y), h], out: number[] = [];
  for (let i = 1; i < t.length; i++) {
    let a = t[i - 1], b = t[i], fa = poly(c, a); const fb = poly(c, b);
    if (Math.abs(fa) <= tiny || Math.abs(fb) <= tiny || fa * fb > 0) { if (i < t.length - 1 && Math.abs(fb) <= tiny) out.push(b); continue; }
    for (let k = 0; k < 80 && b - a > 1e-15 * h; k++) { const m = (a + b) / 2, fm = poly(c, m); if (fm * fa > 0) { a = m; fa = fm; } else b = m; }
    out.push((a + b) / 2);
  }
  return out.filter(x => x > 1e-12 * h && x < h * (1 - 1e-12));
}
const shift = (c: number[], d: number): number[] => [poly(c, d), c[1] + d * (2 * c[2] + 3 * d * c[3]), c[2] + 3 * d * c[3], c[3]];
const integral = (c: number[], h: number): number => h * (c[0] + h * (c[1] / 2 + h * (c[2] / 3 + h * c[3] / 4)));
export const peakOf = (f: Pieces): number => { let m = 0; f.c.forEach((c, i) => { const h = f.s[i + 1] - f.s[i]; for (const t of [0, h, ...stationary(c[1], c[2], c[3], h)]) m = Math.max(m, Math.abs(poly(c, t))); }); return m; };
/** Value at s; at a break the side −1 or +1 picks the piece before or after it. */
export function valueAt(f: Pieces, s: number, side = 0): number {
  const n = f.c.length, L = f.s[n], tol = 1e-9 * L;
  if (s < -tol || s > L + tol || (side < 0 && s < tol) || (side > 0 && s > L - tol)) return 0;
  const q = Math.min(L, Math.max(0, s + side * tol * 2));
  let a = 0, b = n; while (b - a > 1) { const m = (a + b) >> 1; if (f.s[m] <= q) a = m; else b = m; }
  return poly(f.c[a], s - f.s[a]);
}
/**
 * Joins the pieces between two breaks into one: an unloaded prismatic beam follows a single cubic, however finely it is divided. The cubic is set from
 * the values and slopes at both ends of the run and used only if it meets the values at all inner points.
 */
function joined(f: Pieces, stop: boolean[]): Pieces {
  const s = [0], c: number[][] = [], n = f.c.length, tol = 1e-9 * Math.max(...f.c.map((q, i) => Math.max(Math.abs(q[0]), Math.abs(poly(q, f.s[i + 1] - f.s[i])))));
  for (let i = 0, j; i < n; i = j) {
    j = i + 1; while (j < n && !stop[j]) j++;
    const a = f.c[i], z = f.c[j - 1], h = f.s[j] - f.s[i], hz = f.s[j] - f.s[j - 1], v1 = poly(z, hz), d1 = z[1] + hz * (2 * z[2] + 3 * hz * z[3]), one = [a[0], a[1], (3 * (v1 - a[0]) / h - 2 * a[1] - d1) / h, (2 * (a[0] - v1) / h + a[1] + d1) / (h * h)];
    let fits = j > i + 1; for (let k = i + 1; k < j && fits; k++) fits = Math.abs(poly(one, f.s[k] - f.s[i]) - f.c[k][0]) <= tol;
    if (fits) { s.push(f.s[j]); c.push(one); } else for (let k = i; k < j; k++) { s.push(f.s[k + 1]); c.push(f.c[k]); }
  }
  return { s, c };
}
/** ∫ f over [a, b]. */
export function areaOver(f: Pieces, a: number, b: number): number {
  let sum = 0;
  f.c.forEach((c, i) => { const lo = Math.max(a, f.s[i]), hi = Math.min(b, f.s[i + 1]); if (hi > lo) sum += integral(shift(c, lo - f.s[i]), hi - lo); });
  return sum;
}
/** max(0, sign·f), with extra breaks at the zeros; also returns its area and the stretches where it is positive. */
function positivePart(f: Pieces, sign: number, peak: number): { f: Pieces; area: number; where: [number, number][] } {
  const s = [0], c: number[][] = [], where: [number, number][] = [], L = f.s[f.s.length - 1]; let area = 0;
  f.c.forEach((c0, i) => {
    const h = f.s[i + 1] - f.s[i], cc = c0.map(x => sign * x), cut = [0, ...zeros(cc, h, 1e-13 * peak).sort((x, y) => x - y), h];
    for (let k = 1; k < cut.length; k++) {
      const a = cut[k - 1], b = cut[k], on = poly(cc, (a + b) / 2) > 1e-9 * peak, piece = on ? shift(cc, a) : [0, 0, 0, 0];
      s.push(f.s[i] + b); c.push(piece);
      if (on) { area += integral(piece, b - a); const p = where[where.length - 1], A = f.s[i] + a, B = f.s[i] + b; if (p && A - p[1] < 1e-9 * L) p[1] = B; else where.push([A, B]); }
    }
  });
  return { f: { s, c }, area, where };
}

// ---- extreme of a train of axles --------------------------------------------------------------------------------
interface Cand { x: number; side: number; v: number }
/**
 * Runs over all positions x at which any axle x + off[i] is on the path. On each interval between breaks the effect is one cubic:
 * returns its best value, or (with `all`) every local maximum, in order of x.
 */
function scan(f: Pieces, off: number[], P: number[], all?: Cand[]): Cand {
  const n = f.c.length, L = f.s[n], m = off.length, tol = 1e-10 * L, xs = new Float64Array((n + 1) * m), best: Cand = { x: -off[0], side: 0, v: 0 };
  let k = 0; for (let i = 0; i < m; i++) for (let j = 0; j <= n; j++) xs[k++] = f.s[j] - off[i];
  xs.sort();
  const at = new Int32Array(m).fill(-1), put = (x: number, side: number, val: number) => { if (all) all.push({ x, side, v: val }); if (val > best.v) { best.v = val; best.x = x; best.side = side; } };
  for (let q = 1; q < xs.length; q++) {
    const xa = xs[q - 1], h = xs[q] - xa;
    if (h <= tol) continue;
    const mid = xa + h / 2; let c0 = 0, c1 = 0, c2 = 0, c3 = 0;
    for (let i = 0; i < m; i++) {
      const p = mid + off[i];
      while (at[i] < n && f.s[at[i] + 1] <= p) at[i]++;
      if (at[i] < 0 || at[i] >= n) continue;
      const c = f.c[at[i]], d = xa + off[i] - f.s[at[i]], w = P[i];
      c0 += w * (c[0] + d * (c[1] + d * (c[2] + d * c[3]))); c1 += w * (c[1] + d * (2 * c[2] + 3 * d * c[3])); c2 += w * (c[2] + 3 * d * c[3]); c3 += w * c[3];
    }
    const dEnd = c1 + h * (2 * c2 + 3 * h * c3), vEnd = c0 + h * (c1 + h * (c2 + h * c3)), eps = 1e-12 * (Math.abs(c0) + Math.abs(vEnd)) / h;
    if (!all || c1 <= eps) put(xa, 1, c0);
    for (const t of stationary(c1, c2, c3, h)) if (2 * c2 + 6 * c3 * t <= 0) put(xa + t, 0, c0 + t * (c1 + t * (c2 + t * c3)));
    if (!all || dEnd >= -eps) put(xa + h, -1, vEnd);
  }
  return best;
}
interface TrainMax { v: number; dir: 1 | -1; gap: number; pos: number[]; side: number[] }
/** Largest effect of the axles of a vehicle, in both directions of travel. Positions are distances along the path, front axle first. */
export function trainMax(f: Pieces, axles: Axle[], both = true): TrainMax {
  const L = f.s[f.s.length - 1], P = axles.map(a => a.P), out: TrainMax = { v: 0, dir: 1, gap: 0, pos: [], side: [] };
  if (!axles.length) return out;
  const iv = axles.findIndex((a, i) => i > 0 && a.gap[1] > a.gap[0]), n = axles.length;
  const back = (gap: number): number[] => { const d = [0]; for (let i = 1; i < n; i++) d.push(d[i - 1] + (i === iv ? gap : axles[i].gap[0])); return d; };
  const lo = iv > 0 ? axles[iv].gap[0] : 0, reach = back(lo)[n - 1] + L, hi = iv > 0 ? Math.min(axles[iv].gap[1], lo + reach + L) : 0;
  const same = P.every((p, i) => Math.abs(p - P[n - 1 - i]) < 1e-12 * p) && iv < 0 && back(0).every((d, i, a) => Math.abs(d + a[n - 1 - i] - a[n - 1]) < 1e-9 * L);
  for (const dir of (both && !same ? [1, -1] : [1]) as (1 | -1)[]) {
    for (const gap of hi > lo ? [lo, hi] : [lo]) {
      const off = back(gap).map(d => -dir * d), b = scan(f, off, P);
      if (b.v > out.v) Object.assign(out, { v: b.v, dir, gap, pos: off.map(o => b.x + o), side: off.map(() => b.side) });
    }
    if (!(hi > lo)) continue;
    // Spacing strictly between its limits: both groups at a local maximum. x is the front axle for group A and the first axle after the variable gap for group B.
    const d = back(0), offA = d.slice(0, iv).map(q => -dir * q), offB = d.slice(iv).map(q => -dir * (q - d[iv])), A: Cand[] = [], B: Cand[] = [];
    scan(f, offA, P.slice(0, iv), A); scan(f, offB, P.slice(iv), B);
    // B stands at xB = xA − dir (d + gap); a sliding window over B with the largest value kept in a queue.
    const D = d[iv], wide = 2 * reach + 2 * L; A.push({ x: -wide, side: 0, v: 0 }, { x: wide, side: 0, v: 0 }); B.push({ x: -wide, side: 0, v: 0 }, { x: wide, side: 0, v: 0 });
    const as = A.map(a => ({ ...a, u: dir * a.x })).sort((p, q) => p.u - q.u), bs = B.map(b => ({ ...b, u: dir * b.x })).sort((p, q) => p.u - q.u), Q: number[] = []; let head = 0, next = 0;
    for (const a of as) {
      const w0 = a.u - D - hi, w1 = a.u - D - lo;
      while (next < bs.length && bs[next].u <= w1) { while (Q.length > head && bs[Q[Q.length - 1]].v <= bs[next].v) Q.pop(); Q.push(next++); }
      while (head < Q.length && bs[Q[head]].u < w0) head++;
      if (head >= Q.length) continue;
      const b = bs[Q[head]], val = a.v + b.v;
      if (val > out.v * (1 + 1e-12)) Object.assign(out, { v: val, dir, gap: a.u - b.u - D, pos: [...offA.map(o => a.x + o), ...offB.map(o => b.x + o)], side: [...offA.map(() => a.side), ...offB.map(() => b.side)] });
    }
  }
  return out;
}

// ---- influence functions of a model ------------------------------------------------------------------------------
type Row = Float64Array;
/** Shape functions of the beam as polynomials in ξ (coefficients of 1, ξ, ξ², ξ³); phi is the shear parameter. */
const shapes = (L: number, phi: number): number[][] => { const d = 1 / (1 + phi); return [[1, -phi * d, -3 * d, 2 * d], [0, L * (1 + phi / 2) * d, -L * (2 + phi / 2) * d, L * d], [0, phi * d, 3 * d, -2 * d], [0, -L * phi / 2 * d, L * (phi / 2 - 1) * d, L * d]]; };
const lin = (a: number, b: number): number[] => [a, b - a, 0, 0];
const plus = (a: number[], b: number[], k = 1): number[] => a.map((x, i) => x + k * b[i]);
/** Section force k at x as a combination of the six local forces at the start of the element. */
const sectionRow = (k: number, x: number): [number, number][] => (k === 0 ? [[0, -1]] : k === 1 ? [[1, -1]] : k === 2 ? [[2, -1]] : k === 3 ? [[3, -1]] : k === 4 ? [[4, 1], [2, x]] : [[5, -1], [1, x]]);

/** The path and everything needed to get exact influence lines from one factorization. */
export class InfluenceSet {
  readonly sys: FESystem; readonly path: { e: number; flip: boolean }[]; readonly start: number[] = []; readonly L: number[]; readonly length: number;
  readonly d: V3; readonly messages: string[]; solves = 0;
  /** Whether the influence lines can have a break between path elements i − 1 and i: at supports, joints with other elements, releases, offsets, bends and changes of section. */
  private readonly breaks: boolean[] = [];
  private readonly f: Factor; private readonly cache = new Map<string, Row>(); private readonly dl: number[][] = []; private readonly feq = new Map<number, number[][]>(); private readonly maps = new Map<number, { M: Float64Array; dofs: Int32Array }>();
  constructor(readonly model: FEModel, ids: string[], dir: V3, cancelled?: () => boolean) {
    this.messages = checkModel(model);
    if (!(len(dir) > 0)) throw new ModelError('The load direction must not be zero');
    this.d = unit(dir);
    const want = ids.map(x => x.trim()).filter(Boolean), els = model.beams.map((_, i) => i).filter(i => !want.length || want.includes(model.beams[i].id));
    if (!els.length) throw new ModelError(want.length ? `No line element has the ID ${want.map(x => `"${x}"`).join(' or ')}. IDs in the model: ${[...new Set(model.beams.map(b => b.id))].map(x => `"${x}"`).join(', ')}.` : 'The model has no line elements for the load to move along.');
    this.path = chain(model, els);
    if (model.beams.some(b => b.type === 'cable' || b.type === 'tension' || b.type === 'compression')) this.messages.push('Moving loads need a linear structure: cables and tension- or compression-only members are treated as ordinary two-way bars.');
    this.sys = new FESystem({ ...model, loads: [], cases: ['LC1'], combos: [], supports: model.supports.map(s => ({ ...s, disp: null })) }, cancelled);
    this.L = this.sys.kin.map(k => k.L);
    let s = 0; for (const p of this.path) { this.start.push(s); s += this.L[p.e]; }
    this.length = s;
    const used = new Map<number, number>(), count = (n: number) => used.set(n, (used.get(n) ?? 0) + 1);
    for (const nd of this.sys.elNodes) nd.forEach(count); for (const q of model.supports) count(q.node); for (const g of model.diaphragms ?? []) [g.master, ...g.slaves].forEach(count);
    this.path.forEach(({ e, flip }, i) => {
      if (!i) { this.breaks.push(true); return; }
      const p = this.path[i - 1], a = model.beams[p.e], b = model.beams[e], node = b.n[flip ? 1 : 0], Ra = this.sys.kin[p.e].R, Rb = this.sys.kin[e].R, sg = p.flip === flip ? 1 : -1;
      this.breaks.push(a.type !== 'beam' || b.type !== 'beam' || used.get(node) !== 2 || a.mat !== b.mat || a.sec !== b.sec || a.shear !== b.shear || !!a.off || !!b.off || a.rel.some(Boolean) || b.rel.some(Boolean) || Ra.some((x, j) => Math.abs(x - (j < 6 ? sg : 1) * Rb[j]) > 1e-9));
    });
    const D = [this.d.x, this.d.y, this.d.z];
    this.sys.kin.forEach((k, e) => { this.dl[e] = [0, 1, 2].map(i => k.R[3 * i] * D[0] + k.R[3 * i + 1] * D[1] + k.R[3 * i + 2] * D[2]); });
    for (const { e } of this.path) for (const n of model.beams[e].n) if (!this.sys.nodeAxes.has(n)) for (let i = 0; i < 3; i++) if (this.sys.fixed[6 * n + i] === 2 && Math.abs(D[i]) > 1e-9) { const p = nodeXYZ(model, n); throw new ModelError(`Nothing in the model can carry a load in that direction at (${+p.x.toFixed(3)}, ${+p.y.toFixed(3)}, ${+p.z.toFixed(3)}) m. Use frame members, or change the load direction.`); }
    this.f = this.sys.factor(this.sys.assembleK());
  }
  dispose(): void { this.f.dispose?.(); }
  /** Component of the unit load along local axis i (0 = x, 1 = y, 2 = z) of element e. */
  loadAlong(e: number, i: number): number { return this.dl[e][i]; }
  /** True when path elements i − 1 and i are parts of one straight, prismatic beam drawn in one direction: every response is the same on both sides of their joint. */
  plain(i: number): boolean { return i > 0 && !this.breaks[i] && this.path[i].flip === this.path[i - 1].flip; }
  private solve(key: string, a: () => Row, direct?: Row): Row {
    let y = this.cache.get(key);
    if (!y) {
      if (this.sys.cancelled()) throw new Error('Analysis cancelled');
      y = this.sys.expand(this.f.solve(this.sys.gather(a()))); this.solves++;
      if (direct) for (let i = 0; i < y.length; i++) y[i] += direct[i];
      this.cache.set(key, y);
      if (this.cache.size > 24) this.cache.delete(this.cache.keys().next().value!);
    }
    return y;
  }
  /** Local fixed-end load vector for a load of 1 at ξ of element e, as polynomials in ξ. */
  private loadPoly(e: number): number[][] {
    let f = this.feq.get(e);
    if (!f) {
      const k = this.sys.kin[e], pr = k.pr, w = pr ? [this.dl[e][0], pr.c * this.dl[e][1] + pr.s * this.dl[e][2], -pr.s * this.dl[e][1] + pr.c * this.dl[e][2]] : this.dl[e], Ny = shapes(k.L, k.phiY), Nz = shapes(k.L, k.phiZ), s = (a: number[], c: number) => a.map(x => x * c);
      f = [s(lin(1, 0), w[0]), s(Ny[0], w[1]), s(Nz[0], w[2]), [0, 0, 0, 0], s(Nz[1], -w[2]), s(Ny[1], w[1]), s(lin(0, 1), w[0]), s(Ny[2], w[1]), s(Nz[2], w[2]), [0, 0, 0, 0], s(Nz[3], -w[2]), s(Ny[3], w[1])];
      // Unsymmetric section: formed in the principal axes, turned back into y and z.
      if (pr) { const g = f; f = g.slice(); for (const i of [1, 4, 7, 10]) { f[i] = plus(s(g[i], pr.c), g[i + 1], -pr.s); f[i + 1] = plus(s(g[i], pr.s), g[i + 1], pr.c); } }
      this.feq.set(e, f);
    }
    return f;
  }
  /** Displacement of element e along the load direction in the field y, as a polynomial in ξ. */
  private field(e: number, y: Row): number[] {
    let m = this.maps.get(e);
    if (!m) {
      // Load vector polynomials times B: four coefficients from the twelve nodal values.
      const k = this.sys.kin[e], B = this.sys.B[e], w = this.dl[e], g = k.axialOnly ? Array.from({ length: 12 }, (_, i) => (i % 6 < 3 ? (i < 6 ? lin(1, 0) : lin(0, 1)).map(x => x * w[i % 6]) : [0, 0, 0, 0])) : this.loadPoly(e), M = new Float64Array(48);
      for (let i = 0; i < 12; i++) for (let q = 0; q < 4; q++) if (g[i][q] !== 0) for (let j = 0; j < 12; j++) M[12 * q + j] += g[i][q] * B[i][j];
      m = { M, dofs: Int32Array.from(this.sys.elementDofs(e)) }; this.maps.set(e, m);
    }
    const p = [0, 0, 0, 0], { M, dofs } = m;
    for (let j = 0; j < 12; j++) { const v0 = y[dofs[j]]; if (v0 !== 0) { p[0] += M[j] * v0; p[1] += M[12 + j] * v0; p[2] += M[24 + j] * v0; p[3] += M[36 + j] * v0; } }
    return p;
  }
  /** Joins the polynomials of all path elements; `inside` gives the extra part in the element that carries the response, before and after the section. */
  private pieces(ys: { y: Row; c: number }[], el = -1, xi = 0, inside?: { before: number[]; after: number[] }): Pieces {
    const s = [0], c: number[][] = [], stop: boolean[] = [];
    this.path.forEach(({ e, flip }, i) => {
      let p = [0, 0, 0, 0]; for (const { y, c: k } of ys) p = plus(p, this.field(e, y), k);
      const L = this.L[e], parts: { a: number; b: number; p: number[] }[] = [];
      if (e === el && inside) { if (xi > 0) parts.push({ a: 0, b: xi, p: plus(p, inside.before) }); if (xi < 1) parts.push({ a: xi, b: 1, p: plus(p, inside.after) }); } else parts.push({ a: 0, b: 1, p });
      if (flip) parts.reverse();
      for (const q of parts) {
        stop.push(q !== parts[0] || this.breaks[i]);
        // ξ = a + τ/L in the direction of the element, ξ = b − τ/L against it.
        const t = shift(q.p, flip ? q.b : q.a), g = (flip ? -1 : 1) / L;
        s.push(this.start[i] + (flip ? 1 - q.a : q.b) * L); c.push([t[0], t[1] * g, t[2] * g * g, t[3] * g * g * g]);
      }
    });
    s[s.length - 1] = this.length;
    return joined({ s, c }, stop);
  }
  /** Fixed-end forces at the start of the element from the load itself, with released directions condensed: q = −G f. */
  private endPoly(e: number, j: number): number[] {
    const k = this.sys.kin[e], f = this.loadPoly(e); let p = f[j].map(x => -x);
    if (k.kccInv) k.released.forEach((ci, a) => k.released.forEach((cj, b) => { const c = k.k[j][ci] * k.kccInv![a][b]; if (c !== 0) p = plus(p, f[cj], c); }));
    return p;
  }
  /** Influence line of section force k (N, Vy, Vz, T, My, Mz) at distance x along element e, on the side of the element. */
  section(e: number, x: number, k: number): Pieces {
    const kin = this.sys.kin[e], row = sectionRow(k, x), ys = row.filter(([, c]) => c !== 0).map(([j, c]) => ({ c, y: this.solve(`q${e}_${j}`, () => { const a = new Float64Array(6 * this.sys.nn), dofs = this.sys.elementDofs(e), B = this.sys.B[e]; for (let r = 0; r < 12; r++) { const kr = kin.k[j][r]; if (kr !== 0) for (let i = 0; i < 12; i++) a[dofs[i]] += kr * B[r][i]; } return a; }) }));
    if (kin.axialOnly) return this.pieces(ys);
    let after = [0, 0, 0, 0]; for (const [j, c] of row) after = plus(after, this.endPoly(e, j), c);
    // A load at a < x adds its own resultant on the piece [0, x].
    const w = this.dl[e], L = kin.L, own = k < 3 ? [-w[k], 0, 0, 0] : k === 4 ? [x * w[2], -L * w[2], 0, 0] : k === 5 ? [x * w[1], -L * w[1], 0, 0] : [0, 0, 0, 0];
    return this.pieces(ys, e, x / L, { before: plus(after, own), after });
  }
  /** Influence line of the displacement along a global direction g at distance x along element e. */
  displacement(e: number, x: number, g: V3): Pieces {
    const kin = this.sys.kin[e], pr = kin.pr, L = kin.L, xi = x / L, G = [g.x, g.y, g.z], inP = (q: number[]) => (pr ? [q[0], pr.c * q[1] + pr.s * q[2], -pr.s * q[1] + pr.c * q[2]] : q), gl = inP([0, 1, 2].map(i => kin.R[3 * i] * G[0] + kin.R[3 * i + 1] * G[1] + kin.R[3 * i + 2] * G[2]));
    let row = new Array<number>(12).fill(0), Ny = shapes(L, kin.phiY).map(c => poly(c, xi)), Nz = shapes(L, kin.phiZ).map(c => poly(c, xi));
    row[0] = gl[0] * (1 - xi); row[6] = gl[0] * xi;
    if (kin.axialOnly) for (const i of [1, 2]) { row[i] = gl[i] * (1 - xi); row[i + 6] = gl[i] * xi; }
    else { row[1] = gl[1] * Ny[0]; row[5] = gl[1] * Ny[1]; row[7] = gl[1] * Ny[2]; row[11] = gl[1] * Ny[3]; row[2] = gl[2] * Nz[0]; row[4] = -gl[2] * Nz[1]; row[8] = gl[2] * Nz[2]; row[10] = -gl[2] * Nz[3]; if (pr) row = turn12(row, pr.c, -pr.s); }
    const y = this.solve(`u${e}_${x}_${G}`, () => { const a = new Float64Array(6 * this.sys.nn), dofs = this.sys.elementDofs(e), B = this.sys.B[e]; for (let r = 0; r < 12; r++) if (row[r] !== 0) for (let i = 0; i < 12; i++) a[dofs[i]] += row[r] * B[r][i]; return a; });
    if (kin.axialOnly) return this.pieces([{ y, c: 1 }]);
    // Load inside the element: released end movements, and the deflection of the element with both ends held.
    let both = [0, 0, 0, 0]; const f = this.loadPoly(e), b = this.model.beams[e], m = this.model.materials[b.mat], s0 = this.model.sections[b.sec], s = principalSection(s0)?.sec ?? s0, w = inP(this.dl[e]);
    if (kin.kccInv) kin.released.forEach((ci, a) => kin.released.forEach((cj, q) => { const c = row[ci] * kin.kccInv![a][q]; if (c !== 0) both = plus(both, f[cj], c); }));
    let before = both, after = both; const ax = gl[0] * w[0] * L / (m.E * s.A);
    before = plus(before, [0, 1 - xi, 0, 0], ax); after = plus(after, [xi, -xi, 0, 0], ax);
    const bend = (EI: number, phi: number, N: number[], c: number) => {
      if (c === 0) return;
      // Cantilever fixed at the start with the load at a = Lξ, plus the end movements that bring its tip back to zero.
      const g3 = L ** 3 / EI, sh = phi / 12, tip = [0, sh, 1 / 2, -1 / 6], rot = [0, 0, 1 / 2 / L, 0], back = plus(tip.map(q => -N[2] * q), rot, -N[3]);
      before = plus(before, plus([0, sh, xi / 2, -1 / 6], back), c * g3); after = plus(after, plus([-(xi ** 3) / 6 + sh * xi, xi * xi / 2, 0, 0], back), c * g3);
    };
    bend(m.E * s.Iz, kin.phiY, Ny, gl[1] * w[1]); bend(m.E * s.Iy, kin.phiZ, Nz, gl[2] * w[2]);
    return this.pieces([{ y, c: 1 }], e, xi, { before, after });
  }
  /** Influence line of a support reaction: global component k (Fx, Fy, Fz, Mx, My, Mz) at a node. */
  reaction(node: number, k: number): Pieces {
    const sys = this.sys, nd = 6 * sys.nn, direct = new Float64Array(nd), g = k % 3, o = 6 * node + (k > 2 ? 3 : 0), Q = sys.nodeAxes.get(node), a = new Float64Array(nd);
    for (let j = 0; j < 3; j++) {
      const w = Q ? Q[3 * j + g] : j === g ? 1 : 0, i = o + j;
      if (w === 0) continue;
      if (sys.fixed[i] === 3) throw new ModelError('The reaction of a support that lies on a rigid diaphragm is not available for moving loads in the plane of the floor.');
      if (sys.fixed[i] === 1) { direct[i] -= w; for (let e = 0; e < sys.elNodes.length; e++) if (sys.elNodes[e].includes(node)) { const ds = sys.elementDofs(e), r = ds.indexOf(i); ds.forEach((dj, q) => { a[dj] += w * sys.Ke[e][r][q]; }); } }
      else if (sys.spring[i] > 0) a[i] -= w * sys.spring[i];
    }
    return this.pieces([{ y: this.solve(`r${node}_${k}`, () => a, direct), c: 1 }]);
  }
  /** Point at a distance along the path, with its element and fraction. */
  place(s: number, side = 0): { i: number; e: number; t: number; p: V3 } {
    let i = 0; const tol = 1e-9 * this.length; while (i < this.path.length - 1 && (s > this.start[i + 1] + tol || (side >= 0 && s > this.start[i + 1] - tol))) i++;
    const { e, flip } = this.path[i], f = Math.min(1, Math.max(0, (s - this.start[i]) / this.L[e])), t = flip ? 1 - f : f, [a, b] = beamEnds(this.model, this.model.beams[e]);
    return { i, e, t, p: add(a, mul(sub(b, a), t)) };
  }
}

// ---- envelope ----------------------------------------------------------------------------------------------------
export interface MovingOptions {
  /** moment, shear, axial, reaction or deflection, or an exact name as in influence.ts. */
  response: string;
  vehicles: Vehicle[];
  /** IDs of the members the vehicles move along (empty = all line elements). */
  ids?: string[];
  /** IDs of the members where the response is read (empty = the path). */
  members?: string[];
  dir?: V3;
  /** Number of intervals between stations along the path, about. */
  stations?: number;
  /** Factor on everything: loaded lanes × multiple presence factor × distribution factor. */
  factor?: number;
  /** Load case name for the two governing positions in the returned model. */
  lc?: string;
}
/** The governing load position of one extreme. Loads include the dynamic load allowance and all factors. */
export interface Governing { value: number; vehicle: string; dir: 1 | -1; gap: number; axles: { s: number; P: number; side: number }[]; lane: [number, number][]; w: number; concurrent: number[] }
export interface MovingStation { s: number; e: number; x: number; node: number; p: V3; max: Governing; min: Governing }
export interface MovingResult {
  k: 'moving'; response: Response; name: string; stations: MovingStation[]; hi: number; lo: number; length: number;
  /** Names of the concurrent forces listed with every extreme. */
  concurrent: string[];
  /** The model with the loads of the two governing positions as load cases, its path members divided at the wheels. */
  model: FEModel; cases: string[];
  solves: number; messages: string[]; summary: string;
}
const NOTHING = (n: number): Governing => ({ value: 0, vehicle: '', dir: 1, gap: 0, axles: [], lane: [], w: 0, concurrent: new Array<number>(n).fill(0) });

/** What every station needs: the influence lines and the governing position of one extreme. */
function reader(model: FEModel, opt: MovingOptions, cancelled?: () => boolean) {
  const resp = parseResponse(opt.response), vs = opt.vehicles ?? [], factor = opt.factor ?? 1;
  if (!vs.length) throw new ModelError('Connect at least one Vehicle.');
  if (!(factor >= 0) || !Number.isFinite(factor)) throw new ModelError('The factor on the live load (lanes × presence × distribution) must not be negative.');
  const set = new InfluenceSet(model, opt.ids ?? [], opt.dir ?? v(0, 0, -1), cancelled);
  try {
    const onPath = new Map(set.path.map((p, i) => [p.e, i])), want = (opt.members ?? []).map(x => x.trim()).filter(Boolean), L = set.length;
    // Forces listed next to the extreme: the moment with the shear and the other way round, and the axial force.
    const extra = resp.kind === 'section' ? ({ 0: [4], 1: [5], 2: [4], 3: [4], 4: [2], 5: [1] } as Record<number, number[]>)[resp.k] : [];
    const lines = (st: { e: number; x: number; node: number }): Pieces[] => (resp.kind === 'reaction' ? [set.reaction(st.node, resp.k)] : resp.kind === 'displacement' ? [set.displacement(st.e, st.x, v(+(resp.k === 0), +(resp.k === 1), +(resp.k === 2)))] : [resp.k, ...extra].map(k => set.section(st.e, st.x, k)));
    if (resp.kind === 'displacement' && resp.k > 2) throw new ModelError('Rotations are not available for moving loads. Use ux, uy or uz.');
    /** Whether the two-truck combination applies to an extreme of this sign. */
    const pier = (f: Pieces, sign: number, st: { e: number; s: number; node: number }): boolean => {
      const full = areaOver(f, 0, L);
      // Hogging is the negative My (Mz) when the load acts along −z (−y), and the positive one when the section is turned over.
      if (resp.kind === 'section') { if (resp.k < 4 || !onPath.has(st.e)) return false; const w = set.loadAlong(st.e, resp.k === 4 ? 2 : 1); return Math.abs(w) > 1e-6 && sign * w > 0 && full * sign > 0; }
      return resp.kind === 'reaction' && resp.k < 3 && full * sign > 0 && st.s > 0.01 * L && st.s < 0.99 * L;
    };
    const extreme = (fs: Pieces[], sign: number, st: { e: number; s: number; node: number }, detail: boolean): Governing => {
      const f = fs[0], peak = peakOf(f), best = NOTHING(extra.length);
      // Round-off instead of an influence line (for example the axial force of a level beam).
      if (peak < (resp.kind === 'displacement' ? 1e-300 : 1e-9 * (resp.k < 3 ? 1 : L))) return best;
      const pos = positivePart(f, sign, peak), whole: Pieces = { s: f.s, c: f.c.map(c => c.map(x => sign * x)) }; let bv: Vehicle | null = null, bt: TrainMax | null = null;
      for (const q of vs) {
        if (q.scope === 'pier' && !pier(f, sign, st)) continue;
        const t = trainMax(q.neglect ? pos.f : whole, q.axles), val = factor * (q.fAxle * (1 + q.im) * t.v + q.fLane * q.lane * pos.area);
        if (val > best.value * (1 + 1e-12) + 1e-14 * peak) { best.value = val; bv = q; bt = t; }
      }
      if (!bv || !bt) { best.value = 0; return best; }
      const value = best.value; best.value = sign * value;
      if (!detail) return best;
      best.vehicle = bv.name; best.dir = bt.dir; best.gap = bt.gap; best.w = factor * bv.fLane * bv.lane; best.lane = best.w > 0 ? pos.where : [];
      bt.pos.forEach((s, i) => {
        if (s < -1e-9 * L || s > L * (1 + 1e-9)) return;
        if (bv!.neglect && !(sign * valueAt(f, s, bt!.side[i]) > 0)) return;      // left out: it would reduce the effect
        const jump = Math.abs(valueAt(f, s, -1) - valueAt(f, s, 1)) > 1e-7 * peak;
        best.axles.push({ s: Math.min(L, Math.max(0, s)), P: factor * bv!.fAxle * (1 + bv!.im) * bv!.axles[i].P, side: jump ? bt!.side[i] : 0 });
      });
      best.concurrent = extra.map((_, j) => best.axles.reduce((q, a) => q + a.P * valueAt(fs[j + 1], a.s, a.side), 0) + best.lane.reduce((q, [a, b]) => q + best.w * areaOver(fs[j + 1], a, b), 0));
      return best;
    };
    const station = (st: { s: number; e: number; x: number; node: number; p: V3 }): MovingStation => { const fs = lines(st); return { ...st, max: extreme(fs, 1, st, true), min: extreme(fs, -1, st, true) }; };
    return { set, resp, vs, extra, onPath, want, L, lines, extreme, station };
  } catch (e) { set.dispose(); throw e; }
}
/**
 * The same extremes as `movingLoads`, but only where they are asked for: at path distances that are nodes of the model, on
 * both sides of the node, for one sign. For a design that rates hundreds of trial sections. Call `dispose` at the end.
 */
export function movingProbe(model: FEModel, opt: MovingOptions): { at(s: number, sign: 1 | -1): Governing[]; dispose(): void } {
  const { set, lines, extreme } = reader(model, opt), kept = new Map<string, Governing[]>();
  return {
    at(s, sign) {
      const key = `${sign}:${s}`; let q = kept.get(key); if (q) return q; q = []; const tol = 1e-6 * set.length;
      set.path.forEach(({ e, flip }, i) => {
        for (const end of [0, 1]) {
          const at = set.start[i] + end * set.L[e]; if (Math.abs(at - s) > tol) continue;
          if (end === 0 && q!.length && set.plain(i)) { q!.push(q![q!.length - 1]); continue; }
          const t = flip ? 1 - end : end, [a, b] = beamEnds(model, model.beams[e]), st = { s: at, e, x: t * set.L[e], node: -1, p: add(a, mul(sub(b, a), t)) }; q!.push(extreme(lines(st), sign, st, true));
        }
      });
      kept.set(key, q); return q;
    },
    dispose: () => set.dispose(),
  };
}

export function movingLoads(model: FEModel, opt: MovingOptions, cancelled?: () => boolean): MovingResult {
  const { set, resp, vs, extra, onPath, want, L, lines, extreme, station } = reader(model, opt, cancelled);
  try {
    // ---- stations
    const list: { s: number; e: number; x: number; node: number; p: V3 }[] = [], n = Math.min(2000, Math.max(1, Math.round(opt.stations ?? 60)));
    if (resp.kind === 'reaction') {
      for (const sp of model.supports) {
        const held = (i: number) => sp.fix[i] || (sp.spring?.[i] ?? 0) > 0;
        if (!(sp.axes ? [0, 1, 2].some(i => held(i + (resp.k > 2 ? 3 : 0))) : held(resp.k))) continue;
        const p = nodeXYZ(model, sp.node); let s = 0, bd = Infinity;
        set.path.forEach(({ e, flip }, i) => { const [a, b] = beamEnds(model, model.beams[e]), ax = sub(b, a), t = Math.min(1, Math.max(0, dot(sub(p, a), ax) / dot(ax, ax))), q = add(a, mul(ax, t)), h = sub(p, q), away = len(sub(h, mul(set.d, dot(h, set.d)))) + 1e-6 * len(h); if (away < bd - 1e-9 * L) { bd = away; s = set.start[i] + (flip ? 1 - t : t) * set.L[e]; } });
        list.push({ s, e: -1, x: 0, node: sp.node, p });
      }
      if (!list.length) throw new ModelError(`No support restrains that direction, so there is no reaction "${opt.response}".`);
      list.sort((a, b) => a.s - b.s);
    } else {
      const els = want.length ? model.beams.map((_, i) => i).filter(i => want.includes(model.beams[i].id)) : set.path.map(p => p.e);
      if (!els.length) throw new ModelError(`No line element has the ID ${want.map(x => `"${x}"`).join(' or ')}. IDs in the model: ${[...new Set(model.beams.map(b => b.id))].map(x => `"${x}"`).join(', ')}.`);
      const total = els.reduce((s, e) => s + set.L[e], 0), used = els.filter(e => model.beams[e].type === 'beam' || resp.kind === 'displacement' || resp.k === 0);
      if (!used.length) throw new ModelError(`Truss members carry only an axial force. Use the response "axial" for them.`);
      if (used.every(e => onPath.has(e))) used.sort((a, b) => onPath.get(a)! - onPath.get(b)!);
      let run = 0;
      for (const e of used) {
        const i = onPath.get(e), flip = i !== undefined && set.path[i].flip, s0 = used.every(q => onPath.has(q)) ? set.start[i!] : run, m = model.beams[e].type === 'beam' ? Math.max(1, Math.round(n * set.L[e] / total)) : 1, [a, b] = beamEnds(model, model.beams[e]);
        for (let j = 0; j <= m; j++) { const f = j / m, t = flip ? 1 - f : f; list.push({ s: s0 + f * set.L[e], e, x: t * set.L[e], node: -1, p: add(a, mul(sub(b, a), t)) }); }
        run += set.L[e];
      }
    }
    const stations: MovingStation[] = [];
    list.forEach((q, i) => {
      const before = stations[i - 1], k = onPath.get(q.e);
      stations.push(before && k !== undefined && onPath.get(before.e) === k - 1 && Math.abs(q.s - before.s) < 1e-9 * L && set.plain(k) ? { ...q, max: before.max, min: before.min } : station(q));
    });
    // ---- the largest value is rarely at a station: search between the neighbours of every station that comes close to it
    if (resp.kind !== 'reaction') for (const sign of [1, -1]) {
      const val = (q: MovingStation) => sign * (sign > 0 ? q.max.value : q.min.value), top = Math.max(...stations.map(val));
      if (!(top > 0)) continue;
      const found: MovingStation[] = [];
      const next = (i: number, d: number) => { let j = i + d; while (stations[j] && Math.abs(stations[j].s - stations[i].s) < 1e-9 * L) j += d; return stations[j]; };
      stations.forEach((q, i) => {
        if (val(q) < 0.9 * top || model.beams[q.e].type !== 'beam') return;
        const near = [next(i, -1), next(i, 1)];
        if (near.some(r => r && val(r) > val(q) * (1 + 1e-9))) return;
        for (const j of [i - 1, i + 1]) {
          const r = stations[j];
          if (!r || r.e !== q.e) continue;
          // Golden section on [q, r]; the envelope has one maximum between two stations when they are close enough.
          const g = (Math.sqrt(5) - 1) / 2, [pa, pb] = beamEnds(model, model.beams[q.e]), Le = set.L[q.e], at = (x: number) => { const st = { s: q.s + Math.sign(r.s - q.s) * Math.abs(x - q.x), e: q.e, x, node: -1, p: add(pa, mul(sub(pb, pa), x / Le)) }; return { st, v: Math.abs(extreme(lines(st).slice(0, 1), sign, st, false).value) }; };
          let a = q.x, b = r.x, x1 = b - g * (b - a), x2 = a + g * (b - a), f1 = at(x1).v, f2 = at(x2).v;
          for (let it = 0; it < 60 && Math.abs(b - a) > 1e-9 * Le; it++) { if (f1 >= f2) { b = x2; x2 = x1; f2 = f1; x1 = b - g * (b - a); f1 = at(x1).v; } else { a = x1; x1 = x2; f1 = f2; x2 = a + g * (b - a); f2 = at(x2).v; } }
          const m = at((a + b) / 2);
          if (m.v > val(q) * (1 + 1e-9)) found.push(station(m.st));
        }
      });
      if (found.length) { found.sort((a, b) => val(b) - val(a)); const best = found[0], i = stations.findIndex((q, k) => q.e === best.e && stations[k + 1]?.e === best.e && q.s < best.s && stations[k + 1].s > best.s); if (i >= 0) stations.splice(i + 1, 0, best); }
    }
    let hi = 0, lo = 0; stations.forEach((q, i) => { if (q.max.value > stations[hi].max.value * (1 + 1e-9)) hi = i; if (q.min.value < stations[lo].min.value * (1 + 1e-9)) lo = i; });
    const lc = opt.lc || 'LL', cases = [`${lc} max`, `${lc} min`];
    const out = withPositions(set, [{ name: cases[0], g: stations[hi].max }, { name: cases[1], g: stations[lo].min }], [stations[hi], stations[lo]]);
    const name = resp.kind === 'section' ? SECTION_FORCES[resp.k] : resp.kind === 'reaction' ? (resp.k < 3 ? 'R' : 'M') + 'xyz'[resp.k % 3] : ['ux', 'uy', 'uz'][resp.k];
    return { k: 'moving', response: resp, name, stations, hi, lo, length: L, concurrent: extra.map(k => SECTION_FORCES[k]), model: out, cases, solves: set.solves, messages: [...set.messages, ...set.sys.messages], summary: `Envelope of ${name}: ${stations.length} stations, ${vs.length} vehicle${vs.length === 1 ? '' : 's'} over ${+L.toFixed(3)} m, 1 factorization, ${set.solves} solutions` };
  } finally { set.dispose(); }
}

// ---- positions as load cases ---------------------------------------------------------------------------------------
/** A wheel whose effect jumps at its position (at the section or at a support) is moved by this share of the path into the side that governs. */
export const NUDGE = 2e-4;
type Position = { name: string; g: Pick<Governing, 'axles' | 'lane' | 'w'> };
/** The model with load positions added as load cases. Frame members of the path are divided where a wheel or a lane load ends. */
function withPositions(set: InfluenceSet, cases: Position[], marks: { e: number; x: number }[] = []): FEModel {
  const m = set.model, L = set.length, cuts = new Map<number, Set<number>>(), frame = (e: number) => m.beams[e].type === 'beam';
  const spots = cases.map(c => c.g.axles.map(a => { const q = set.place(Math.min(L, Math.max(0, a.s + a.side * NUDGE * L)), a.side); return { ...q, P: a.P }; }));
  // Fractions close to an end or to another cut use that place, so that no sliver of an element appears.
  const snap = (e: number, t: number): number => { const tol = 1e-7 * L / set.L[e]; if (t < tol) return 0; if (t > 1 - tol) return 1; const s = cuts.get(e) ?? new Set<number>(); cuts.set(e, s); for (const x of s) if (Math.abs(x - t) < tol) return x; s.add(t); return t; };
  for (const list of spots) for (const q of list) if (frame(q.e)) q.t = snap(q.e, q.t);
  // A node at the section itself, so that its value can be read off.
  for (const q of marks) if (q.e >= 0 && frame(q.e)) snap(q.e, q.x / set.L[q.e]);
  const lanes = cases.map(c => c.g.lane.flatMap(([a, b]) => set.path.flatMap(({ e, flip }, i) => { const f = (s: number) => Math.min(1, Math.max(0, (s - set.start[i]) / set.L[e])), f0 = f(a), f1 = f(b); if (f1 - f0 < 1e-9) return []; const t = flip ? [1 - f1, 1 - f0] : [f0, f1]; return [{ e, t0: frame(e) ? snap(e, t[0]) : t[0], t1: frame(e) ? snap(e, t[1]) : t[1] }]; })));
  const { model, parts } = divideBeams(m, cuts), D = [set.d.x, set.d.y, set.d.z], loads: FELoad[] = [...model.loads], names = [...model.cases];
  // An empty first case ("LC1" without loads) only takes up space.
  if (names.length === 1 && !loads.length && !model.combos.length) names.length = 0;
  cases.forEach((c, k) => {
    let name = c.name; for (let i = 2; names.includes(name); i++) name = `${c.name} (${i})`;
    const lc = names.length; names.push(name);
    const joint = (e: number, end: 0 | 1, F: number) => { const b = m.beams[e], o = b.off?.[end], f = v(D[0] * F, D[1] * F, D[2] * F), M = o ? cross(v(o[0], o[1], o[2]), f) : v(); loads.push({ lc, t: 'node', node: b.n[end], f: [f.x, f.y, f.z, M.x, M.y, M.z] }); };
    for (const q of spots[k]) {
      if (q.t === 0 || q.t === 1) joint(q.e, q.t, q.P);
      else if (!frame(q.e)) { joint(q.e, 0, q.P * (1 - q.t)); joint(q.e, 1, q.P * q.t); }
      else { const p = parts[q.e]; loads.push({ lc, t: 'node', node: p.nodes[p.t.indexOf(q.t)], f: [...D.map(x => x * q.P), 0, 0, 0] }); }
    }
    for (const q of lanes[k]) {
      const w = D.map(x => x * c.g.w), p = parts[q.e];
      if (!frame(q.e)) { const F = c.g.w * set.L[q.e], m1 = (q.t1 ** 2 - q.t0 ** 2) / 2; joint(q.e, 0, F * (q.t1 - q.t0 - m1)); joint(q.e, 1, F * m1); continue; }
      p.el.forEach((el, i) => { if (p.t[i] >= q.t0 - 1e-12 && p.t[i + 1] <= q.t1 + 1e-12) loads.push({ lc, t: 'line', el, w1: w, w2: w, sys: 'global' }); });
    }
  });
  const nn = model.nodes.length / 3;
  return { ...model, loads, cases: names, combos: model.combos.map(c => ({ ...c, factors: names.map((_, i) => c.factors[i] ?? 0) })), summary: `Model: ${nn} nodes, ${model.beams.length} line elements, ${names.length} load case${names.length === 1 ? '' : 's'} (with ${cases.map(c => `"${c.name}"`).join(', ').slice(0, 60)})` };
}
/** Divides frame members at the given fractions and carries their loads over. */
export function divideBeams(m: FEModel, cuts: Map<number, Iterable<number>>): { model: FEModel; parts: { el: number[]; t: number[]; nodes: number[] }[] } {
  const nodes = [...m.nodes], beams: FEBeam[] = [], none = [false, false, false, false, false, false];
  const parts = m.beams.map((b, e) => {
    const t = [0, ...[...(cuts.get(e) ?? [])].filter(x => x > 0 && x < 1).sort((x, y) => x - y), 1], [a, c] = beamEnds(m, b), ns = [b.n[0]], el: number[] = [];
    for (let i = 1; i < t.length - 1; i++) { const q = add(a, mul(sub(c, a), t[i])); ns.push(nodes.length / 3); nodes.push(q.x, q.y, q.z); }
    ns.push(b.n[1]);
    for (let i = 0; i + 1 < t.length; i++) {
      const first = i === 0, last = i === t.length - 2;
      el.push(beams.length);
      beams.push({ ...b, n: [ns[i], ns[i + 1]], rel: [...(first ? b.rel.slice(0, 6) : none), ...(last ? b.rel.slice(6) : none)], off: b.off && (first || last) ? [first ? b.off[0] : [0, 0, 0], last ? b.off[1] : [0, 0, 0]] : null });
    }
    return { el, t, nodes: ns };
  });
  const mix = (a: number[], b: number[], t: number) => a.map((x, i) => x + t * (b[i] - x));
  const loads = m.loads.flatMap((l): FELoad[] => {
    if (l.t === 'line') { const p = parts[l.el]; return p.el.map((el, i) => ({ ...l, el, w1: mix(l.w1, l.w2, p.t[i]), w2: mix(l.w1, l.w2, p.t[i + 1]) })); }
    if (l.t === 'temp') return parts[l.el].el.map(el => ({ ...l, el }));
    return [l];
  });
  return { model: { ...m, nodes, beams, loads }, parts };
}

export interface StepOptions { vehicle: Vehicle; positions: number[]; ids?: string[]; dir?: V3; reverse?: boolean; factor?: number; lc?: string }
/** One load case per position of the front axle; axles that are not on the path are left out. A variable spacing takes its smallest value. */
export function vehicleSteps(model: FEModel, opt: StepOptions, cancelled?: () => boolean): { k: 'steps'; model: FEModel; length: number; messages: string[] } {
  const q = opt.vehicle, f = (opt.factor ?? 1) * q.fAxle * (1 + q.im), dir = opt.reverse ? -1 : 1;
  if (!q.axles.length) throw new ModelError(`Vehicle "${q.name}" has no axles to place.`);
  if (!opt.positions.length || opt.positions.some(x => !Number.isFinite(x))) throw new ModelError('Give at least one position of the front axle.');
  if (opt.positions.length > 500) throw new ModelError(`${opt.positions.length} positions are too many: each one is a load case. Use at most 500.`);
  const set = new InfluenceSet(model, opt.ids ?? [], opt.dir ?? v(0, 0, -1), cancelled);
  try {
    const L = set.length, cases = opt.positions.map((x, i): Position => {
      let d = 0; const axles = q.axles.map((a, j) => { d += j ? a.gap[0] : 0; return { s: x - dir * d, P: a.P * f, side: 0 }; }).filter(a => a.s >= -1e-9 * L && a.s <= L * (1 + 1e-9)).map(a => ({ ...a, s: Math.min(L, Math.max(0, a.s)) }));
      return { name: opt.positions.length === 1 ? opt.lc || 'LL' : `${opt.lc || 'LL'} ${i + 1}`, g: { axles, lane: [], w: 0 } };
    });
    return { k: 'steps', model: withPositions(set, cases), length: L, messages: set.messages };
  } finally { set.dispose(); }
}
export type { BeamKin };
