/**
 * Load rating of girder bridges with a concrete deck: prestressed concrete girders, composite (or bare) steel girders
 * and reinforced concrete T-beams, simple or continuous. One interior girder with its share of the deck and of the lanes.
 *
 * A plain calculation, like slab.ts: the same input always gives the same rating. US customary units at the interface.
 *
 *   loads      deck and girder on the girder alone (DC1), barriers and overlay on the composite section (DC2, DW)
 *   lanes      LRFD 4.6.2.2 (interior girder) or the wheel-line factors S/5.5 and S/6.0 of the Standard Specifications, 3.23
 *   strength   prestressed: LRFD 5.6.3, or the average strand stress of the Standard Specifications, 9.17
 *              steel: plastic moment of the composite section with LRFD 6.10.7.1.2 in sagging, 6.10.8 in hogging
 *              T-beam: LRFD 5.6.3
 *   service    Service III (tension in the concrete) for prestressed, Service II (0.95 Fy) for steel
 *   shear      prestressed: LRFD 5.7.3.4.2, or the smaller of Vci and Vcw (Standard Specifications 9.20), with stirrups; steel: LRFD 6.10.9; T-beam: 2√f'c and stirrups
 */
import { v } from '../geom/vec';
import { material, buildModel, secGeneric, type FEModel, type SupportPart } from '../fe/model';
import { beam, lineLoad, support } from '../fe/parts';
import { solveStatic } from '../fe/analysis';
import { memberForces } from '../fe/post';
import { movingProbe } from '../fe/moving';
import { HL93, lfdImpact, phiFlexure, standardLoad, TONS, type OldLoad } from './slab';

/** A steel I-girder from plates or a rolled shape [in]. */
export interface Plates { bt: number; tt: number; D: number; tw: number; bb: number; tb: number; A?: number; I?: number }
export interface GirderBridge {
  kind: 'prestressed' | 'steel' | 'tbeam'; spans: number[]; /** Girder spacing [ft] and number. */ spacing: number; count: number;
  width: number; roadway: number; skew: number;
  /** Structural deck thickness [in], its concrete [ksi] and the gap between girder and deck [in]. */
  deck: { t: number; fc: number; haunch: number };
  /** Loads on one girder [kip/ft]: DC1 with the girder itself, DC2, DW. */
  dc1: number; dc2: number; dw: number; condition: number;
  prestressed?: { /** outline [in], bottom at 0 */ outline?: number[][]; A: number; I: number; yb: number; h: number; /** width of the top flange and of the web */ bf: number; bw: number; fc: number; Aps: number; /** strands below the centroid at midspan and at the ends */ e: number; eEnd: number; fpu: number; /** after all losses */ fpe: number; stirrups?: { Av: number; s: number; fy: number }; /** bars in the deck over the piers that make the girders continuous for live load: area for one girder, height above its bottom, width of the bottom flange */ top?: { As: number; d: number; b: number; fy: number } };
  steel?: { Fy: number; positive: Plates; negative?: Plates; /** share of the span on each side of a pier with the heavier section */ heavy?: number; composite: boolean; /** distance of the cross-frames and of the web stiffeners [in] */ brace: number; stiffeners?: number; /** deck bars over the piers in the effective width [in²], their height above the top flange */ bars?: { As: number; y: number } };
  tbeam?: { bw: number; h: number; fc: number; fy: number; As: number; d: number; top?: { As: number; d: number }; stirrups?: { Av: number; s: number; fy: number } };
}
export type Check = 'bending' | 'shear' | 'service';
export interface GirderPoint { where: string; x: number; sign: 1 | -1; check: Check; C: number; D1: number; D2: number; DW: number; LL: number; unit: string; inventory: number; operating: number; detail: Record<string, number>; vehicle: string; rule: string }
export interface GirderRating { method: 'LRFR' | 'LFR'; load: string; points: GirderPoint[]; governing: GirderPoint; inventory: number; operating: number; tons?: { inventory: number; operating: number }; factors: Lanes; notes: string[] }

const FT = 0.3048, IN = 0.0254, KIP = 4448.2216152605, KSI = KIP / IN ** 2, KFT = KIP * FT, ES = 29000;
export const Ec = (fc: number, w = 0.15) => 33000 * w ** 1.5 * Math.sqrt(fc);

// ---- sections --------------------------------------------------------------------------------------------------------------
export interface Props { A: number; I: number; y: number; h: number }
export function plateProps(p: Plates): Props {
  const h = p.tb + p.D + p.tt, parts = [[p.bb * p.tb, p.tb / 2, p.bb * p.tb ** 3 / 12], [p.D * p.tw, p.tb + p.D / 2, p.tw * p.D ** 3 / 12], [p.bt * p.tt, h - p.tt / 2, p.bt * p.tt ** 3 / 12]], A = parts.reduce((s, q) => s + q[0], 0), y = parts.reduce((s, q) => s + q[0] * q[1], 0) / A;
  return { A: p.A ?? A, I: p.I ?? parts.reduce((s, q) => s + q[2] + q[0] * (q[1] - y) ** 2, 0), y, h };
}
/** The girder with an area `a` at the height `at`, with its own moment of inertia `i`. */
const join = (g: Props, a: number, at: number, i: number): Props => { const A = g.A + a, y = (g.A * g.y + a * at) / A; return { A, y, I: g.I + g.A * (g.y - y) ** 2 + i + a * (at - y) ** 2, h: g.h }; };
export function composite(g: Props, b: number, deck: GirderBridge['deck'], n: number): Props { const a = b * deck.t / n; return join(g, a, g.h + deck.haunch + deck.t / 2, a * deck.t ** 2 / 12); }
/** Plastic moment of a steel girder with its deck in sagging [kip·in], with the depth of the neutral axis from the top of the deck [in]. */
export function plasticMoment(p: Plates, Fy: number, b: number, deck: GirderBridge['deck'] | null): { Mp: number; Dp: number; Dt: number } {
  const t = deck?.t ?? 0, gap = deck?.haunch ?? 0, top = t + gap, L: [number, number, number, number][] = []; if (deck) L.push([0, t, 0.85 * deck.fc * b, 0]);   // from, to, compression and tension per inch
  L.push([top, top + p.tt, Fy * p.bt, Fy * p.bt], [top + p.tt, top + p.tt + p.D, Fy * p.tw, Fy * p.tw], [top + p.tt + p.D, top + p.tt + p.D + p.tb, Fy * p.bb, Fy * p.bb]);
  const net = (c: number) => L.reduce((s, [a, e, fc, ft]) => s + fc * (Math.min(c, e) - Math.min(c, a)) - ft * (Math.max(c, e) - Math.max(c, a)), 0), H = L[L.length - 1][1]; let lo = 0, hi = H; for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (net(m) < 0) lo = m; else hi = m; }
  const c = (lo + hi) / 2, arm = (a: number, e: number) => (e - a) * Math.abs((a + e) / 2 - c);
  return { Mp: L.reduce((s, [a, e, fc, ft]) => s + fc * arm(Math.min(c, a), Math.min(c, e)) + ft * arm(Math.max(c, a), Math.max(c, e)), 0), Dp: c, Dt: H };
}

// ---- lanes on one girder -----------------------------------------------------------------------------------------------------
/** Lanes on one inner girder; `rule`: which formula gave the larger number, `skewM` and `skewV`: the corrections for the skew. */
export interface Lanes { moment: number; momentOne: number; shear: number; shearOne: number; rule?: { moment: 'one' | 'two' | 'lever1' | 'lever2'; shear: 'one' | 'two'; skewM: number; skewV: number } }
/** LRFD tables 4.6.2.2.2b-1 and 4.6.2.2.3a-1, types a, e and k, interior girder; the corrections for a skew above 30°. */
export function lrfdLanes(S: number, L: number, ts: number, Kg: number, n: number, skew: number): Lanes {
  const k = (Kg / (12 * L * ts ** 3)) ** 0.1, one = 0.06 + (S / 14) ** 0.4 * (S / L) ** 0.3 * k, two = 0.075 + (S / 9.5) ** 0.6 * (S / L) ** 0.2 * k, lever = S > 6 ? (2 * S - 6) / (2 * S) : 0.5;
  const t = Math.min(60, skew), c1 = t < 30 ? 0 : 0.25 * (Kg / (12 * L * ts ** 3)) ** 0.25 * (S / L) ** 0.5, r = 1 - c1 * Math.tan(t * Math.PI / 180) ** 1.5, q = 1 + 0.2 * (12 * L * ts ** 3 / Kg) ** 0.3 * Math.tan(skew * Math.PI / 180);
  // Three girders: the smaller of the formula and the lever rule, each for its own number of lanes. Two girders: the lever rule alone.
  const lever2 = [0, 4, 6, 10].reduce((s, a) => s + Math.max(0, S - a), 0) / (2 * S), m1 = n < 3 ? 1.2 * lever : n === 3 ? Math.min(one, 1.2 * lever) : one, m2 = n < 3 ? lever2 : n === 3 ? Math.min(two, lever2) : two;
  return { moment: Math.max(m1, m2) * r, momentOne: m1 * r, shear: Math.max(0.36 + S / 25, 0.2 + S / 12 - (S / 35) ** 2) * q, shearOne: (0.36 + S / 25) * q, rule: { moment: m1 > m2 ? (m1 === one ? 'one' : 'lever1') : m2 === two ? 'two' : 'lever2', shear: 0.36 + S / 25 > 0.2 + S / 12 - (S / 35) ** 2 ? 'one' : 'two', skewM: r, skewV: q } };
}

// ---- a girder line ------------------------------------------------------------------------------------------------------------
export interface Line { model: FEModel; x: number[]; h: number[]; ends: number[] }
/** `EI(x)` in kip·in²; joined spans are continuous, otherwise every span is a simple beam. */
export function line(spans: number[], EI: (x: number, i: number) => number, cuts: number[], parts = 40): Line {
  const ends = spans.reduce((l, s) => [...l, l[l.length - 1] + s], [0]), set = new Set<number>(), put = (x: number) => set.add(Math.round(x * 1e6) / 1e6); spans.forEach((s, i) => { for (let k = 0; k <= parts; k++) put(ends[i] + s * k / parts); }); cuts.forEach(put);
  const x = [...set].filter(q => q >= 0 && q <= ends[ends.length - 1] + 1e-9).sort((a, b) => a - b), h = x.slice(1).map((q, i) => q - x[i]), mat = material('E', 1e9 * 200, 0.3, 0, 1e9, 0), secs = new Map<number, ReturnType<typeof secGeneric>>();
  const els = h.map((l, i) => { const m = x[i] + l / 2, e = Math.round(EI(m, ends.findIndex(q => q > m) - 1)), I = e * KIP * IN ** 2 / 200e9; let s = secs.get(e); if (!s) secs.set(e, s = secGeneric(`EI ${e}`, 1, I, I, I)); return beam(v(x[i] * FT, 0, 0), v((x[i] + l) * FT, 0, 0), mat, s, { id: `g${i}`, shear: false }); });
  const sups: SupportPart[] = ends.map((p, i) => support(v(p * FT, 0, 0), i ? 'uy uz rx' : 'ux uy uz rx'));
  return { model: buildModel(els, sups, [lineLoad(v(0, 0, -KIP / FT), undefined, { lc: 'w' })], 1e-5), x, h, ends };
}
/** Moment and shear of one kip/ft on the whole line, at the start or end of an element [kip·ft, kip]. */
const unit = (l: Line) => { const c = solveStatic(l.model).cases[0]; return (e: number, t: number) => { const f = memberForces(l.model, c, e, t * l.h[e] * FT); return { M: f[4] / KFT, V: Math.abs(f[2]) / KIP }; }; };

/** Sections of one girder with its share of the deck, and where they change. */
export function sectionsOf(b: GirderBridge, lrfr = false) {
  const S = b.spacing;
  const eff = lrfr ? 12 * S : Math.min(12 * S, 3 * Math.min(...b.spans), 12 * b.deck.t + (b.prestressed?.bw ?? b.steel?.positive.tw ?? b.tbeam?.bw ?? 0));
  const P = b.prestressed, T = b.steel, B = b.tbeam, ratio = P ? Ec(b.deck.fc) / Ec(P.fc) : 1 / Math.max(6, Math.round(ES / Ec(b.deck.fc)));
  const bare: Props = P ? { A: P.A, I: P.I, y: P.yb, h: P.h } : T ? plateProps(T.positive) : { A: B!.bw * (B!.h - b.deck.t), I: B!.bw * (B!.h - b.deck.t) ** 3 / 12, y: (B!.h - b.deck.t) / 2, h: B!.h - b.deck.t };
  const comp = B ? composite(bare, eff, { ...b.deck, haunch: 0 }, 1) : T && !T.composite ? bare : composite(bare, eff, b.deck, 1 / ratio), comp3 = T && T.composite ? composite(bare, eff, b.deck, 3 / ratio) : comp, E = P ? Ec(P.fc) : T ? ES : Ec(B!.fc);
  const neg = T ? plateProps(T.negative ?? T.positive) : bare, negC = T && T.composite ? composite(neg, eff, b.deck, 1 / ratio) : neg, negB = T?.bars ? join(neg, T.bars.As, neg.h + T.bars.y, 0) : neg, heavy = T?.negative ? T.heavy ?? 0.25 : 0;
  const ends = b.spans.reduce((l, s) => [...l, l[l.length - 1] + s], [0]), near = (x: number) => heavy > 0 && ends.slice(1, -1).some((p, i) => x > p - heavy * b.spans[i] && x < p + heavy * b.spans[i + 1]), cuts = ends.slice(1, -1).flatMap((p, i) => [p - heavy * b.spans[i], p + heavy * b.spans[i + 1]]);
  return { eff, P, T, B, ratio, bare, comp, comp3, E, neg, negC, negB, ends, near, cuts };
}
export function rateGirder(b: GirderBridge, method: 'LRFR' | 'LFR', only?: number[], load: OldLoad = 'HS20', parts = 40, shears = true): GirderRating {
  const lrfr = method === 'LRFR', n = b.spans.length, L = (i: number, pier = false) => (pier ? (b.spans[i] + b.spans[i + 1]) / 2 : b.spans[i]), notes: string[] = [], S = b.spacing;
  const { eff, P, T, B, ratio, bare, comp, comp3, E, neg, negC, negB, ends, near, cuts: steps } = sectionsOf(b, lrfr);
  // Shear is taken at the support of a steel girder, at dv (LRFD), h/2 (prestressed) or d (T-beam) from it in a concrete one. These sections are nodes, so the result does not depend on the mesh.
  const H0 = P ? P.h + b.deck.haunch + b.deck.t : 0, off = T ? 0.1 : P ? (lrfr ? Math.max(0.9 * (H0 - P.yb + P.eEnd), 0.72 * H0) : H0 / 2) / 12 : (lrfr ? Math.max(0.9 * B!.d, 0.72 * B!.h) : B!.d) / 12, cuts = [...steps, ...b.spans.flatMap((s, i) => [ends[i] + Math.min(off, s / 3), ends[i + 1] - Math.min(off, s / 3)])];
  // ---- analysis: the girder carries the deck, the composite girder the rest. Prestressed girders are simple beams until the deck is cast.
  const EI1 = (x: number) => E * (near(x) ? neg.I : bare.I), EI2 = (x: number) => E * (near(x) ? negC.I : comp.I), whole = line(b.spans, EI2, cuts, parts), w2 = unit(whole), w1 = P ? null : unit(line(b.spans, EI1, cuts, parts));
  const shore = (x: number, i: number) => { const a = x - ends[i], l = b.spans[i]; return { M: a * (l - a) / 2, V: Math.abs(l / 2 - a) }; };
  const eg = bare.h - bare.y + b.deck.haunch + b.deck.t / 2, Kg = (1 / ratio) * (bare.I + bare.A * eg * eg) , wheel = B ? 12 : 11;
  const lanes = (l: number) => (lrfr ? lrfdLanes(S, l, b.deck.t, B ? bare.I + bare.A * eg * eg : Kg, b.count, b.skew) : { moment: S / wheel, momentOne: S / (B ? 13 : 14), shear: S / wheel, shearOne: S / 14 });
  const runs = new Map<string, ReturnType<typeof movingProbe>>(), run = (what: 'moment' | 'shear') => { let q = runs.get(what); if (!q) runs.set(what, q = movingProbe(whole.model, { response: what, vehicles: lrfr ? HL93 : standardLoad(load, 0, what === 'shear') })); return q; };
  const live = (what: 'moment' | 'shear', x: number, l: number, sign: 1 | -1) => { const r = run(what), g = what === 'moment' ? [...r.at(x * FT, sign)].sort((p, q) => sign * (q.value - p.value))[0] : r.at(x * FT, 1).flatMap((p, i) => [p, r.at(x * FT, -1)[i]]).sort((p, q) => Math.abs(q.value) - Math.abs(p.value))[0]; return g && !lrfr ? { ...g, value: g.value * (1 + lfdImpact(l)) } : g; };
  const g = lrfr ? { dc: 1.25, dw: 1.5, inv: 1.75, op: 1.35 } : { dc: 1.3, dw: 1.3, inv: 2.17, op: 1.3 }, phic = lrfr ? Math.max(0.85, b.condition) : 1, system = b.count <= 2 ? 0.85 : b.count === 3 && S <= 6 ? 0.85 : b.count === 4 && S <= 4 ? 0.95 : 1, phis = lrfr ? Math.max(0.85, phic * system) : 1, points: GirderPoint[] = [];
  const at = (e: number, t: number, i: number) => { const x = whole.x[e] + t * whole.h[e], q = w2(e, t), p = w1 ? w1(e, t) : shore(x, i); return { x, D1: p.M * b.dc1, D2: q.M * b.dc2, DW: q.M * b.dw, V1: p.V * b.dc1, V2: q.V * b.dc2, VW: q.V * b.dw }; };
  const strength = (where: string, a: ReturnType<typeof at>, sign: 1 | -1, C: number, LL: number, detail: Record<string, number>, vehicle: string, rule: string) => { const rest = C - sign * (g.dc * (a.D1 + a.D2) + g.dw * a.DW), q = sign * LL; points.push({ where, x: a.x, sign, check: 'bending', C, D1: a.D1, D2: a.D2, DW: a.DW, LL, unit: 'kip·ft', inventory: q > 1e-9 ? rest / (g.inv * q) : Infinity, operating: q > 1e-9 ? rest / (g.op * q) : Infinity, detail, vehicle, rule }); };

  /** Spare strength of a pier [kip·ft] while the span carries its largest moment `LL`: the truck in the span brings at most half as much to the pier. */
  const hog = T && n > 1 ? (i: number, LL: number) => { const a = at(whole.x.findIndex(q => Math.abs(q - ends[i + 1]) < 1e-6) - 1, 1, i); return T.Fy * negB.I / negB.y / 12 + g.dc * (a.D1 + a.D2) + g.dw * a.DW - g.inv * 0.5 * LL; } : null;
  const sagging = (e: number, i: number): void => {
    const a = at(e, 1, i), l = L(i), q = live('moment', a.x, l, 1), gm = lanes(l).moment, LL = q.value / KFT * gm, frac = (a.x - ends[i]) / b.spans[i], where = `Span ${i + 1}, ${frac.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')} L`, vehicle = q.vehicle;
    if (P) {
      const ecc = P.eEnd + (P.e - P.eEnd) * Math.min(1, Math.min(frac, 1 - frac) / 0.4), dp = P.h + b.deck.haunch + b.deck.t - (P.yb - ecc), f = b.deck.fc, b1 = Math.min(0.85, Math.max(0.65, 0.85 - 0.05 * (f - 4)));
      let Mn: number, fps: number, aa: number, c: number;
      if (lrfr) { const k = 0.28; c = P.Aps * P.fpu / (0.85 * f * b1 * eff + k * P.Aps * P.fpu / dp); if (b1 * c > b.deck.t) c = (P.Aps * P.fpu - 0.85 * f * (eff - P.bf) * b.deck.t) / (0.85 * f * b1 * P.bf + k * P.Aps * P.fpu / dp); fps = P.fpu * (1 - k * c / dp); aa = b1 * c; }
      else { const rho = P.Aps / (eff * dp); fps = P.fpu * (1 - 0.28 / b1 * rho * P.fpu / f); aa = P.Aps * fps / (0.85 * f * eff); if (aa > b.deck.t) aa = (P.Aps * fps - 0.85 * f * (eff - P.bf) * b.deck.t) / (0.85 * f * P.bf); c = aa / b1; }
      Mn = aa <= b.deck.t ? P.Aps * fps * (dp - aa / 2) : P.Aps * fps * (dp - aa / 2) + 0.85 * f * (eff - P.bf) * b.deck.t * (aa - b.deck.t) / 2; Mn /= 12;
      const phi = 1; strength(where, a, 1, phis * phi * Mn, LL, { Mn, phi, fps, a: aa, c, dp, b: eff, Aps: P.Aps }, vehicle, 'ps');
      // Service: tension in the concrete at the bottom; inventory only.
      const pe = P.Aps * P.fpe, Sb = P.I / P.yb, Sc = comp.I / comp.y, fp = pe / P.A + pe * ecc / Sb, fd = 12 * (a.D1 / Sb + (a.D2 + a.DW) / Sc), fl = 12 * LL / Sc, allow = (lrfr ? Math.min(0.6, 0.19 * Math.sqrt(P.fc)) : 6 * Math.sqrt(1000 * P.fc) / 1000), k = lrfr ? 0.8 : 1, rf = (fp + allow - fd) / (k * fl);
      points.push({ where, x: a.x, sign: 1, check: 'service', C: fp + allow, D1: fd, D2: 0, DW: 0, LL: fl, unit: 'ksi', inventory: rf, operating: Infinity, detail: { fp, allow, fd, fl, k, pe, Sb, Sc, e: ecc, A: P.A }, vehicle, rule: 'ps3' });
    } else if (T) {
      const pl = near(a.x) ? T.negative! : T.positive, bp = near(a.x) ? neg : bare, c1 = near(a.x) ? negC : comp, c3 = T.composite ? composite(bp, eff, b.deck, 3 / ratio) : bp, { Mp, Dp, Dt } = plasticMoment(pl, T.Fy, eff, T.composite ? b.deck : null), s1 = bp.I / bp.y, s3 = c3.I / c3.y, s0 = c1.I / c1.y, D1 = 12 * g.dc * a.D1, D2 = 12 * (g.dc * a.D2 + g.dw * a.DW), My = D1 + D2 + s0 * (T.Fy - D1 / s1 - D2 / s3);
      let Mn = Dp <= 0.1 * Dt || !T.composite ? Mp : Mp * (1.07 - 0.7 * Math.min(0.42, Dp / Dt)); if (!T.composite && pl.D / pl.tw > 3.76 * Math.sqrt(ES / T.Fy)) Mn = Math.min(Mn, T.Fy * s1);
      if (lrfr && n > 1) Mn = Math.min(Mn, 1.3 * My);
      if (!lrfr && n > 1 && hog) Mn = Math.min(Mp, My + 0.4 * Math.max(0, 12 * Math.min(...[i - 1, i].filter(q => q >= 0 && q < n - 1).map(q => hog(q, LL)))));   // 10.50.1.1.2, continuous spans with a noncompact section at the pier
      else if (!lrfr && T.composite) { const D1p = (T.Fy > 40 ? 0.7 : 0.9) * (Dt) / 7.5; Mn = Dp <= D1p ? Mp : Math.max(0.85 * My, Math.min(Mp, (5 * Mp - 0.85 * My) / 4 + (0.85 * My - Mp) / 4 * (Dp / D1p))); } Mn /= 12;
      strength(where, a, 1, phis * Mn, LL, { Mn, phi: 1, Mp: Mp / 12, My: My / 12, Dp, Dt }, vehicle, 'steel+');
      const fd = 12 * (a.D1 / s1 + (a.D2 + a.DW) / s3), fl = 12 * LL / s0, R = (T.composite ? 0.95 : 0.8) * T.Fy, [ki, ko] = lrfr ? [1.3, 1] : [5 / 3, 1]; points.push({ where, x: a.x, sign: 1, check: 'service', C: R, D1: fd, D2: 0, DW: 0, LL: fl, unit: 'ksi', inventory: (R - fd) / (ki * fl), operating: (R - fd) / (ko * fl), detail: { fd, fl, R, ki, ko, s1, s3, s0 }, vehicle, rule: 'steel2' });
    } else if (B) { const r = teeStrength(B.As, B.d, eff, B.bw, b.deck.t, B.fc, B.fy), phi = lrfr ? phiFlexure(r.et, B.fy) : 0.9; strength(where, a, 1, phis * phi * r.Mn, LL, { ...r, phi, As: B.As, d: B.d, b: eff, fc: B.fc, fy: B.fy }, vehicle, 'rc'); }
  };
  const hogging = (e: number, i: number): void => {
    const a = at(e, 1, i), l = L(i, true), q = live('moment', a.x, l, -1), LL = q.value / KFT * lanes(l).moment, where = `Pier ${i + 1}`;
    if (T) {
      const pl = T.negative ?? T.positive, s = negB.I / negB.y, Dc = negB.y - pl.tb, rt = pl.bb / Math.sqrt(12 * (1 + Dc * pl.tw / (3 * pl.bb * pl.tb))), r = Math.sqrt(ES / T.Fy), Lp = rt * r, Lr = Math.PI * rt * Math.sqrt(ES / (0.7 * T.Fy)), Lb = T.brace;
      // Moment gradient from the permanent loads, which fall away fast beside a pier.
      const back = whole.x.findIndex(x => x >= a.x - Lb / 12 - 1e-9), aw = at(Math.max(0, back - 1), 1, i), f = Math.max(0, Math.min(1, (aw.D1 + aw.D2) / (a.D1 + a.D2))), Cb = Math.min(2.3, 1.75 - 1.05 * f + 0.3 * f * f), lam = pl.bb / (2 * pl.tb), flb = lam <= 0.38 * r ? 1 : lam <= 0.56 * Math.sqrt(ES / (0.7 * T.Fy)) ? 1 - 0.3 * (lam - 0.38 * r) / (0.56 * Math.sqrt(ES / (0.7 * T.Fy)) - 0.38 * r) : 0.5;
      const ltb = Lb <= Lp ? 1 : Lb <= Lr ? Math.min(1, Cb * (1 - 0.3 * (Lb - Lp) / (Lr - Lp))) : Math.min(1, Cb * Math.PI ** 2 * ES / (Lb / rt) ** 2 / T.Fy), awc = 2 * Dc * pl.tw / (pl.bb * pl.tb), Rb = Math.min(1, 1 - awc / (1200 + 300 * awc) * (2 * Dc / pl.tw - 5.7 * r)), Fnc = Rb * T.Fy * Math.min(flb, ltb), Mn = Fnc * s / 12, ss = neg.I / neg.y;
      // The deck was cast on the girder alone: its moment counts with the smaller modulus, as stresses add up by stage.
      strength(where, { ...a, D1: a.D1 * s / ss }, -1, phis * Mn, LL, { Mn, phi: 1, Fnc, s, ss, M1: a.D1, Rb, Cb, rt, Lp, Lr, Lb }, q.vehicle, 'steel-');
    } else if (B?.top) { const r = teeStrength(B.top.As, B.top.d, B.bw, B.bw, 0, B.fc, B.fy), phi = lrfr ? phiFlexure(r.et, B.fy) : 0.9; strength(where, a, -1, phis * phi * r.Mn, LL, { ...r, phi, As: B.top.As, d: B.top.d, b: B.bw, fc: B.fc, fy: B.fy }, q.vehicle, 'rc'); }
    else if (P?.top) { const r = teeStrength(P.top.As, P.top.d, P.top.b, P.top.b, 0, P.fc, P.top.fy), phi = lrfr ? phiFlexure(r.et, P.top.fy) : 0.9; strength(where, { ...a, D1: 0 }, -1, phis * phi * r.Mn, LL, { ...r, phi, As: P.top.As, d: P.top.d, b: P.top.b, fc: P.fc, fy: P.top.fy }, q.vehicle, 'rc'); }
  };
  const shear = (x: number, i: number, where: string): void => {
    if (!shears) return;
    const e = Math.max(0, whole.x.findIndex(q => q >= x - 1e-6) - 1), a = at(e, 1, i), l = L(i), q = live('shear', whole.x[e + 1], l, 1), xl = Math.min(x - ends[i], ends[i + 1] - x), wheels = [0, 4, 6, 10].reduce((s, a) => s + Math.max(0, S - a), 0) / (2 * S), heavy0 = !lrfr && q.vehicle.includes('lane') ? 26 : 32, VL = Math.abs(q.value) / KIP * lanes(l).shear + (lrfr ? 0 : Math.max(0, wheels - lanes(l).shear) * heavy0 * TONS[load] / (load.startsWith('HS') ? 36 : 20) * (1 + lfdImpact(l)) * (1 - xl / l)), VD = a.V1 + a.V2; let Vn = 0, phi = 0.9, detail: Record<string, number> = {}, rule = '';
    if (T) { const pl = T.negative && near(x) ? T.negative : T.positive, Vp = 0.58 * T.Fy * pl.D * pl.tw, d0 = T.stiffeners ?? Infinity, k = Number.isFinite(d0) && d0 <= 3 * pl.D ? 5 + 5 / (d0 / pl.D) ** 2 : 5, h = pl.D / pl.tw, r = Math.sqrt(ES * k / T.Fy), C = h <= 1.12 * r ? 1 : h <= 1.4 * r ? 1.12 * r / h : 1.57 / h ** 2 * ES * k / T.Fy; Vn = Vp * (k > 5 && where.startsWith('Pier') || k > 5 && !where.startsWith('End') ? C + 0.87 * (1 - C) / Math.sqrt(1 + (d0 / pl.D) ** 2) : C); phi = 1; detail = { Vp, C, k, Vn, D: pl.D, tw: pl.tw }; rule = 'steelV'; }
    else {
      const st = P ? P.stirrups : B!.stirrups; if (!st) return;
      if (P) {
        const frac = (x - ends[i]) / b.spans[i], ecc = P.eEnd + (P.e - P.eEnd) * Math.min(1, Math.min(frac, 1 - frac) / 0.4), H = H0, dp = H - (P.yb - ecc), aa = P.Aps * P.fpu * 0.95 / (0.85 * b.deck.fc * eff), dv = Math.max(dp - aa / 2, 0.9 * dp, 0.72 * H), pe = P.Aps * P.fpe, Mnc = 12 * a.D1, Vp = pe * (P.e - P.eEnd) / (0.4 * b.spans[i] * 12), root = Math.sqrt(P.fc), Mll = Math.abs((live('moment', whole.x[e + 1], l, 1)?.value ?? 0) / KFT * lanes(l).moment);
        if (lrfr) {
          // LRFD 5.7.3.4.2, the general procedure: the strain in the strands under the factored loads gives β and θ.
          const Vu = 1.25 * VD + 1.5 * a.VW + g.inv * VL, Mu = Math.max(12 * (1.25 * (a.D1 + a.D2) + 1.5 * a.DW + g.inv * Mll), (Vu - Vp) * dv), pull = Mu / dv + Math.max(0, Vu - Vp) - P.Aps * 0.7 * P.fpu, es = pull > 0 ? Math.min(0.006, pull / (28500 * P.Aps)) : Math.max(-0.0004, pull / (28500 * P.Aps + Ec(P.fc) * P.A / 2)), beta = 4.8 / (1 + 750 * es), theta = 29 + 3500 * es, cot = 1 / Math.tan(theta * Math.PI / 180), Vc = 0.0316 * beta * root * P.bw * dv, Vs = st.Av * st.fy * dv * cot / st.s;
          Vn = Math.min(Vc + Vs, (where.startsWith('End') || !P.top ? 0.18 : 0.25) * P.fc * P.bw * dv) + Vp; detail = { es, beta, theta, Vc, Vp, dv, Vs, bw: P.bw, Vn }; rule = 'psV';
        } else {
          // Standard Specifications 9.20: the smaller of Vci and Vcw.
          const fpc = pe / P.A - pe * ecc * (comp.y - P.yb) / P.I + Mnc * (comp.y - P.yb) / P.I, dd = Math.max(dp, 0.8 * H), psi = Math.sqrt(1000), Vcw = (3.5 / psi * root + 0.3 * fpc) * P.bw * dd + Vp, fcpe = pe / P.A + pe * ecc * P.yb / P.I, Mcre = comp.I / comp.y * (6 / psi * root + fcpe - Mnc * P.yb / P.I), Vi = g.inv * VL, Vci = Math.max(0.6 / psi * root * P.bw * dd + VD + Vi * Mcre / Math.max(12 * Mll * g.inv, 1e-9), 1.7 / psi * root * P.bw * dd), Vs = st.Av * st.fy * dd / st.s;
          Vn = Math.min(Vci, Vcw) + Math.min(Vs, 8 / psi * root * P.bw * dd); detail = { Vci, Vcw, Vp, fpc, dv: dd, cot: 1, Vs, bw: P.bw, Vn }; rule = 'psV';
        }
      } else { const dv = lrfr ? Math.max(0.9 * B!.d, 0.72 * B!.h) : B!.d; Vn = Math.min(0.0316 * 2 * Math.sqrt(B!.fc) * B!.bw * dv + st.Av * st.fy * dv / st.s, 0.25 * B!.fc * B!.bw * dv); if (!lrfr) phi = 0.85; detail = { dv, Vc: 0.0632 * Math.sqrt(B!.fc) * B!.bw * dv, Vs: st.Av * st.fy * dv / st.s, bw: B!.bw, Vn }; rule = 'rcV'; }
    }
    const C = phic * phi * Vn, rest = C - g.dc * VD - g.dw * a.VW; points.push({ where, x: whole.x[e + 1], sign: 1, check: 'shear', C, D1: a.V1, D2: a.V2, DW: a.VW, LL: VL, unit: 'kip', inventory: rest / (g.inv * VL), operating: rest / (g.op * VL), detail: { ...detail, phi }, vehicle: q.vehicle, rule });
  };
  for (let i = 0; i < n; i++) {
    const first = points.length; whole.h.forEach((_, e) => { const x = whole.x[e + 1], r = (x - ends[i]) / b.spans[i]; if (x > ends[i] + 1e-6 && x < ends[i + 1] - 1e-6 && (only ? only.some(q => Math.abs(q - r) < 1e-6) : r > 0.299 && r < 0.701)) sagging(e, i); });
    for (const k of ['bending', 'service'] as const) { const mine = points.slice(first).filter(p => p.check === k); if (mine.length > 1) { const low = mine.reduce((p, q) => (q.inventory < p.inventory ? q : p)); for (const p of mine) if (p !== low && !only) points.splice(points.indexOf(p), 1); } }
    const o = Math.min(off, b.spans[i] / 3); shear(ends[i] + o, i, i === 0 ? 'End of span 1' : `Pier ${i}, right`); if (i === n - 1 && n > 1) shear(ends[n] - o, i, `End of span ${n}`); if (i < n - 1) { const e = whole.x.findIndex(q => Math.abs(q - ends[i + 1]) < 1e-6) - 1; hogging(e, i); shear(ends[i + 1] - o, i, `Pier ${i + 1}, left`); }
  }
  runs.forEach(r => r.dispose());
  if (!lrfr && b.kind === 'prestressed') notes.push('Not checked here: the stress in the strands and the compression in the concrete under daily traffic, which a load factor rating also asks for.');
  if (!points.some(p => p.check === 'shear')) notes.push('Shear is not rated. The Manual for Bridge Evaluation does not ask for it in a concrete bridge in service that shows no sign of distress in shear (6A.5.8). Give the stirrups to include it.');
  else if (P) notes.push('The strands also have to anchor the shear at the support (LRFD 5.7.3.5). That check needs their layout at the end of the girder and is not made here.');
  // The outer girder by the lever rule: wheels 2 ft from the curb.
  const de = (b.width - (b.count - 1) * S) / 2 - Math.max(0, (b.width - b.roadway) / 2), r1 = (Math.max(0, S + de - 2) + Math.max(0, S + de - 8)) / (2 * S), r2 = (Math.max(0, S + de - 12) + Math.max(0, S + de - 18)) / (2 * S), inner = lanes(b.spans[0]).moment, outer = lrfr ? Math.max(1.2 * r1, r1 + r2, b.count > 3 ? inner * (0.77 + de / 9.1) : 0) : r1 + r2;
  if (outer > 1.02 * inner) notes.push(`The rating is for an inner girder. The outer one takes about ${Math.round(100 * (outer / inner - 1))} % more of the truck here, so check it too.`);
  const governing = points.reduce((a, p) => (p.inventory < a.inventory ? p : a)), inventory = governing.inventory, operating = Math.min(...points.map(p => p.operating)), f = lanes(b.spans[0]);
  return { method, load: lrfr ? 'HL-93' : load, points, governing, inventory, operating, ...(lrfr ? {} : { tons: { inventory: TONS[load] * inventory, operating: TONS[load] * operating } }), factors: f, notes: [...new Set(notes)] };
}
/** Strength of a T or rectangular section with tension bars [kip·ft]. */
export function teeStrength(As: number, d: number, b: number, bw: number, hf: number, fc: number, fy: number): { Mn: number; a: number; c: number; et: number } {
  const b1 = Math.min(0.85, Math.max(0.65, 0.85 - 0.05 * (fc - 4))); let a = As * fy / (0.85 * fc * b), Mn = As * fy * (d - a / 2); if (hf > 0 && a > hf) { const F = 0.85 * fc * (b - bw) * hf; a = (As * fy - F) / (0.85 * fc * bw); Mn = F * (d - hf / 2) + (As * fy - F) * (d - a / 2); } const c = a / b1; return { Mn: Mn / 12, a, c, et: 0.003 * (d - c) / c };
}
