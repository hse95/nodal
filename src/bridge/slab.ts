/**
 * Load rating of reinforced concrete slab bridges: simple or continuous spans, constant depth or haunched.
 *
 * Everything here is a plain calculation. The same input always gives the same rating; nothing is random, nothing is
 * asked of a language model, and nothing depends on the time or on the network. US customary units at the interface
 * (ft, in, kip, ksi, psf), because the specifications, the bridge records and the published examples use them; the
 * analysis itself is Nodal's solver in SI.
 *
 *   LRFR  load and resistance factor rating: AASHTO Manual for Bridge Evaluation, part 6A, with the HL-93 load, the
 *         equivalent strips of AASHTO LRFD 4.6.2.3 and the flexural strength of 5.6.3
 *   LFR   load factor rating: Manual for Bridge Evaluation, part 6B, with the HS20 load, the wheel-line width
 *         E = 4 + 0.06 S and the impact 50/(S + 125) of the Standard Specifications (3.24.3.2, 3.8.2)
 *
 * The slab is analyzed as a strip one foot wide. Shear is not rated: slabs designed for moment with these strips are
 * taken as satisfactory in shear (LRFD 5.12.2.1, Standard Specifications 3.24.4).
 */
import { v } from '../geom/vec';
import { material, buildModel, secRect, type FEModel, type Section, type SupportPart } from '../fe/model';
import { beam, lineLoad, support } from '../fe/parts';
import { solveStatic } from '../fe/analysis';
import { memberForces } from '../fe/post';
import { movingLoads, vehicle, type Axle, type Governing, type Vehicle } from '../fe/moving';

export interface SlabBridge {
  /** Span lengths between bearings [ft]. */
  spans: number[];
  /** Structural depth of the slab [in], without a wearing surface. */
  depth: number;
  /** Deeper slab at the piers: depth there [in] and length from the pier to where the haunch ends [ft]. */
  haunch?: { depth: number; length: number; /** part of that length next to the pier with the full depth [ft] */ flat?: number };
  /** Out-to-out width of the slab and clear roadway [ft]. */
  width: number; roadway: number;
  /** Skew [degrees]. */
  skew: number;
  /** Concrete strength and yield stress of the bars [ksi], unit weight of the concrete [lb/ft³]. */
  fc: number; fy: number; wc: number;
  /** Bars at the bottom of each span: area [in²/ft] and depth from the top of the slab to their center [in]. */
  bottom: { As: number; d: number }[];
  /** Bars at the top over each pier: area [in²/ft] and depth from the bottom of the slab to their center [in]. */
  top: { As: number; d: number }[];
  /** Permanent loads on a strip of one foot [lb/ft²]: components (barriers, an integral surface) and wearing surface or overlay. */
  dc: number; dw: number;
  /** Condition factor φc of the superstructure (1, 0.95 or 0.85); LRFR only. */
  condition: number;
}
export type Method = 'LRFR' | 'LFR';
/** One checked cross-section. Moments in kip·ft per foot of width, positive when the bottom is in tension. */
export interface SlabPoint {
  where: string; span: number; x: number; sign: 1 | -1; depth: number;
  As: number; d: number; a: number; c: number; Mn: number; phi: number; C: number;
  MDC: number; MDW: number; MLL: number; vehicle: string; gov: Governing;
  /** Width over which a lane (LRFR) or a line of wheels (LFR) is spread [in]. */
  E: number; lanes: string; impact: number;
  inventory: number; operating: number;
}
export interface SlabRating {
  method: Method; load: string; points: SlabPoint[]; governing: SlabPoint; inventory: number; operating: number;
  /** HS tons or the rating factor: how the public bridge record states it. */
  tons?: { inventory: number; operating: number };
  notes: string[];
}

const FT = 0.3048, IN = 0.0254, KIP = 4448.2216152605, LB = KIP / 1000, KSI = KIP / IN ** 2, KFT = KIP * FT;
const axle = (P: number, a = 0, b = a): Axle => ({ P: P * KIP, gap: [a * FT, b === Infinity ? Infinity : b * FT] });
const TRUCK = [axle(8), axle(32, 14), axle(32, 14, 30)], SHORT = [axle(8), axle(32, 14), axle(32, 14)], LANE = 0.64 * KIP / FT;

/** HL-93: truck or tandem with lane, and 90 % of two trucks with 90 % of the lane for the negative moment over piers. IM 33 % on the axles. */
export const HL93: Vehicle[] = [
  vehicle('HL-93 truck + lane', TRUCK, { lane: LANE, im: 0.33 }), vehicle('HL-93 tandem + lane', [axle(25), axle(25, 4)], { lane: LANE, im: 0.33 }),
  vehicle('HL-93 two trucks + lane (90 %)', [...SHORT, { P: 8 * KIP, gap: [50 * FT, Infinity] }, ...SHORT.slice(1)], { lane: LANE, im: 0.33, fAxle: 0.9, fLane: 0.9, scope: 'pier' })];
/** Live loads of the Standard Specifications, 3.7: H and HS trucks and their lane loads. HS20 is 1; H15 and HS15 are 3/4 of the 20-ton load, H10 is 1/2, HS25 is 5/4. */
export type OldLoad = 'H10' | 'H15' | 'HS15' | 'H20' | 'HS20' | 'HS25';
const SCALE: Record<OldLoad, number> = { H10: 0.5, H15: 0.75, HS15: 0.75, H20: 1, HS20: 1, HS25: 1.25 };
/** The truck, or the lane load with one 18 kip load (two over piers), with the impact I on all of it. */
export const standardLoad = (name: OldLoad, I: number): Vehicle[] => {
  const f = SCALE[name] * (1 + I), axles = name.startsWith('HS') ? TRUCK : [axle(8), axle(32, 14)];
  return [vehicle(`${name} truck`, axles, { fAxle: f, neglect: false }), vehicle(`${name} lane + 18 kip`, [axle(18)], { lane: LANE, fAxle: f, fLane: f }), vehicle(`${name} lane + two 18 kip`, [axle(18), axle(18, 0, Infinity)], { lane: LANE, fAxle: f, fLane: f, scope: 'pier' })];
};
/** Gross weight of the truck in US tons. */
export const TONS: Record<OldLoad, number> = { H10: 10, H15: 15, HS15: 27, H20: 20, HS20: 36, HS25: 45 };
export const HS20 = (I: number): Vehicle[] => standardLoad('HS20', I);

/** Flexural strength of a strip one foot wide with tension steel only [kip·ft]: Mn = As fy (d − a/2), a = As fy / (0.85 f'c b). */
export function flexure(As: number, d: number, fc: number, fy: number): { a: number; c: number; Mn: number; et: number } {
  const a = As * fy / (0.85 * fc * 12), b1 = Math.min(0.85, Math.max(0.65, 0.85 - 0.05 * (fc - 4))), c = a / b1;
  return { a, c, Mn: As * fy * (d - a / 2) / 12, et: c > 0 ? 0.003 * (d - c) / c : Infinity };
}
/** Strength reduction of LRFD 5.5.4.2 between compression control (0.75) and tension control (0.90), with the limits for the yield strain of the bars. */
export function phiFlexure(et: number, fy: number): number { const ty = Math.min(0.002, fy / 29000), tl = Math.max(0.005, fy > 60 ? 0.005 + 0.003 * (fy - 60) / 40 : 0.005); return Math.min(0.9, Math.max(0.75, 0.75 + 0.15 * (et - ty) / (tl - ty))); }

/** Strips of LRFD 4.6.2.3 [in]; L and W in ft. The single-lane formula includes the multiple presence factor. */
export function lrfdStrip(L: number, width: number, roadway: number, skew: number): { E: number; lanes: string; single: number; multi: number } {
  const L1 = Math.min(L, 60), single = 10 + 5 * Math.sqrt(L1 * Math.min(width, 30)), NL = Math.max(1, roadway >= 20 && roadway < 24 ? 2 : Math.floor(roadway / 12)), multi = Math.min(84 + 1.44 * Math.sqrt(L1 * Math.min(width, 60)), 12 * width / NL);
  const two = NL > 1 && multi < single, r = Math.min(1, 1.05 - 0.25 * Math.tan(skew * Math.PI / 180));
  return { E: (two ? multi : Math.min(single, 12 * width)) / r, lanes: two ? 'two or more lanes loaded' : 'one lane loaded', single, multi };
}
/** Wheel-line width of the Standard Specifications, 3.24.3.2 (main reinforcement parallel to traffic) [ft]. */
export const lfdWheelWidth = (S: number): number => Math.min(7, 4 + 0.06 * S);
export const lfdImpact = (S: number): number => Math.min(0.3, 50 / (S + 125));

// ---- analysis of a strip one foot wide ---------------------------------------------------------------------------------
interface Strip { model: FEModel; /** start of every element [ft] and its length */ x: number[]; h: number[]; ends: number[]; depthAt(x: number): number; total: number }
export function slabStrip(b: SlabBridge, parts = 40): Strip {
  const ends = b.spans.reduce((l, s) => [...l, l[l.length - 1] + s], [0]), total = ends[ends.length - 1];
  const depthAt = (x: number): number => { if (!b.haunch) return b.depth; let d = b.depth; for (const p of ends.slice(1, -1)) { const f = b.haunch.flat ?? 0, q = Math.max(0, Math.abs(x - p) - f) / (b.haunch.length - f); if (q < 1) d = Math.max(d, b.haunch.depth - (b.haunch.depth - b.depth) * q); } return d; };
  // Element ends at every 1/parts of a span and at the ends of the haunches. Rounding keeps equal points equal.
  const cut = new Set<number>(); const put = (x: number) => cut.add(Math.round(x * 1e6) / 1e6);
  b.spans.forEach((s, i) => { for (let k = 0; k <= parts; k++) put(ends[i] + s * k / parts); });
  if (b.haunch) for (const p of ends.slice(1, -1)) { for (const q of [b.haunch.length, b.haunch.flat ?? 0]) { put(p - q); put(p + q); } }
  const x = [...cut].filter(q => q >= 0 && q <= total + 1e-9).sort((p, q) => p - q), h = x.slice(1).map((q, i) => q - x[i]);
  const E = 33000 * (b.wc / 1000) ** 1.5 * Math.sqrt(b.fc) * KSI, mat = material('Concrete', E, 0.2, 0, b.fc * KSI, 0), secs = new Map<number, Section>();
  const sec = (d: number) => { const k = Math.round(d * 1e6) / 1e6; let s = secs.get(k); if (!s) secs.set(k, s = secRect(FT, k * IN)); return s; };
  const els = h.map((l, i) => beam(v(x[i] * FT, 0, 0), v((x[i] + l) * FT, 0, 0), mat, sec(depthAt(x[i] + l / 2)), { id: `s${i}`, shear: false }));
  const sups: SupportPart[] = ends.map((p, i) => support(v(p * FT, 0, 0), i ? 'uy uz rx' : 'ux uy uz rx'));
  const w = (q: number) => v(0, 0, -q * LB / FT), loads = h.flatMap((l, i) => {
    const d0 = depthAt(x[i] + 1e-9), d1 = depthAt(x[i] + l - 1e-9), q = (d: number) => b.wc * d / 12 + b.dc;
    return [lineLoad(w(q(d0)), w(q(d1)), { lc: 'DC', ids: [`s${i}`] }), lineLoad(w(1), undefined, { lc: 'DW', ids: [`s${i}`] })];
  });
  return { model: buildModel(els, sups, loads, 1e-5), x, h, ends, depthAt, total };
}

/** Rate a slab bridge. `only` limits the sagging moment to these fractions of each span, to compare with an example that checks the tenth points. */
export function rateSlab(b: SlabBridge, method: Method, only?: number[], load: OldLoad = 'HS20'): SlabRating {
  check(b);
  const st = slabStrip(b), dead = solveStatic(st.model), notes: string[] = [], n = b.spans.length;
  const dc = dead.cases.find(c => c.name === 'DC')!, dw = dead.cases.find(c => c.name === 'DW')!;
  /** Bending moment at the start (t = 0) or the end (t = 1) of an element, in kip·ft per foot; sagging positive. */
  const M = (cr: typeof dc, e: number, t: number) => memberForces(st.model, cr, e, t * st.h[e] * FT)[4] / KFT;
  const mv = (vs: Vehicle[]) => movingLoads(st.model, { response: 'moment', vehicles: vs, stations: st.h.length }).stations;
  const points: SlabPoint[] = [], spanOf = (x: number) => { let i = 0; while (i < n - 1 && x > st.ends[i + 1] + 1e-9) i++; return i; };
  const lrfr = method === 'LRFR', g = lrfr ? { DC: 1.25, DW: 1.5, inv: 1.75, op: 1.35 } : { DC: 1.3, DW: 1.3, inv: 2.17, op: 1.3 };
  // Live load moments for one lane; each span has its own impact (LFR) and width.
  const S = (i: number, pier: boolean) => (pier ? (b.spans[i] + b.spans[i + 1]) / 2 : b.spans[i]);
  const lrfd = lrfr ? mv(HL93) : null, cache = new Map<number, ReturnType<typeof mv>>();
  const live = (I: number) => { if (lrfd) return lrfd; let q = cache.get(I); if (!q) cache.set(I, q = mv(standardLoad(load, I))); return q; };
  const at = (e: number, t: number, i: number, pier: boolean, sign: 1 | -1): SlabPoint => {
    const x = st.x[e] + t * st.h[e], bar = sign > 0 ? b.bottom[i] : b.top[i], depth = st.depthAt(x), extra = depth - (sign > 0 ? b.depth : b.haunch?.depth ?? b.depth);
    const d = bar.d + extra, f = flexure(bar.As, d, b.fc, b.fy), I = lrfr ? 0.33 : lfdImpact(S(i, pier));
    const q = live(I).filter(s => Math.abs(s.p.x / FT - x) < 1e-6).map(s => (sign > 0 ? s.max : s.min)).sort((p, r) => sign * (r.value - p.value))[0];
    const strip = lrfr ? lrfdStrip(S(i, pier), b.width, b.roadway, b.skew) : { E: 12 * lfdWheelWidth(S(i, pier)), lanes: 'one line of wheels' };
    const MLL = q.value / KFT * (lrfr ? 12 / strip.E : 12 / (2 * strip.E)), MDC = M(dc, e, t), MDW = M(dw, e, t) * b.dw;
    const phi = lrfr ? phiFlexure(f.et, b.fy) : 0.9, C = phi * (lrfr ? Math.max(0.85, b.condition) : 1) * f.Mn;
    const rest = C - sign * (g.DC * MDC + g.DW * MDW), rf = (k: number) => (sign * MLL > 1e-9 ? rest / (k * sign * MLL) : Infinity);
    return { where: '', span: i, x, sign, depth, As: bar.As, d, a: f.a, c: f.c, Mn: f.Mn, phi, C, MDC, MDW, MLL, vehicle: q.vehicle, gov: q, E: strip.E, lanes: strip.lanes, impact: I, inventory: rf(g.inv), operating: rf(g.op) };
  };
  for (let i = 0; i < n; i++) {
    // Sagging: every station of the span between the tenth points 2 and 8; the lowest rating counts.
    let low: SlabPoint | null = null;
    st.h.forEach((l, e) => { const x = st.x[e + 1], r = (x - st.ends[i]) / b.spans[i]; if (spanOf(x) === i && (only ? only.some(q => Math.abs(q - r) < 1e-6) : r > 0.199 && r < 0.801)) { const p = at(e, 1, i, false, 1); if (!low || p.inventory < low.inventory - 1e-12) low = p; } void l; });
    const p = low as SlabPoint | null; if (p) { p.where = `Span ${i + 1}, ${((p.x - st.ends[i]) / b.spans[i]).toFixed(3).replace(/0+$/, '').replace(/\.$/, '')} L`; points.push(p); }
    if (i < n - 1) { const e = st.x.findIndex(q => Math.abs(q - st.ends[i + 1]) < 1e-6) - 1, q = at(e, 1, i, true, -1); q.where = `Pier ${i + 1}`; points.push(q); }
  }
  const governing = points.reduce((a, p) => (p.inventory < a.inventory ? p : a));
  const inventory = Math.min(...points.map(p => p.inventory)), operating = Math.min(...points.map(p => p.operating));
  for (const p of points) if (p.c / p.d > 0.42) notes.push(`${p.where}: the section is heavily reinforced (c/d = ${(p.c / p.d).toFixed(2)}); its failure would not be ductile.`);
  if (b.skew > 20) notes.push(`The skew is ${b.skew}°. The strip method does not show the larger shear and torsion at the obtuse corners.`);
  return { method, load: lrfr ? 'HL-93' : load, points, governing, inventory, operating, ...(lrfr ? {} : { tons: { inventory: TONS[load] * inventory, operating: TONS[load] * operating } }), notes };
}
function check(b: SlabBridge): void {
  const bad = (t: string) => { throw new Error(t); }, pos = (x: number, n: string) => { if (!(x > 0) || !Number.isFinite(x)) bad(`${n} must be a positive number`); };
  if (!b.spans.length) bad('The bridge needs at least one span'); b.spans.forEach((s, i) => pos(s, `Span ${i + 1}`)); pos(b.depth, 'The slab depth'); pos(b.width, 'The width'); pos(b.roadway, 'The roadway'); pos(b.fc, "f'c"); pos(b.fy, 'fy'); pos(b.wc, 'The unit weight');
  if (b.bottom.length !== b.spans.length) bad('Give the bottom bars of every span'); if (b.top.length !== b.spans.length - 1) bad('Give the top bars over every pier');
  for (const q of [...b.bottom, ...b.top]) { pos(q.As, 'The bar area'); pos(q.d, 'The depth of the bars'); }
  if (b.haunch && (b.haunch.depth < b.depth || !(b.haunch.length > 0) || b.haunch.length > Math.min(...b.spans) / 2)) bad('The haunch must be deeper than the slab and end before the middle of the spans');
}
