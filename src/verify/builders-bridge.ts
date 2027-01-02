/**
 * Benchmark builders: moving loads (AASHTO LRFD vehicles) and prestressing tendons.
 *
 * Every reference value is a closed form derived here or in the benchmark file, a published table, or (for the three-span girder) an
 * independent brute-force search on influence ordinates from the three-moment equation. None of them uses src/fe/moving.ts or tendon.ts.
 */
import { v } from '../geom/vec';
import { material, secGeneric, ElementPart, SupportPart, LoadPart, FEModel } from '../fe/model';
import { beamChain, support, pointLoad, lineLoad, combo } from '../fe/parts';
import { movingLoads, aashto, vehicle, Vehicle, MovingResult } from '../fe/moving';
import { makeTendon, secondaryForces, Tendon, TendonOptions } from '../fe/tendon';
import { memberForces, nearestNode } from '../fe/post';
import { solveStatic as runStatic } from '../fe/analysis';
import type { FEResult } from '../fe/system';
import { BUILDERS, mk } from './builders';
import type { Builder, Params } from './builders';

const FT = 0.3048, KIP = 4448.2216152605, KF = KIP * FT;
const mat = (p: Params) => material('Test material', p.E ?? 30e9, 0.2, 0, 40e6, 1e-5), sec = (p: Params) => secGeneric('Test section', p.A ?? 5, p.I ?? 2, p.I ?? 2, 1);
/** Continuous beam along X with supports at the given positions, divided at the given points. */
function line(p: Params, xs: number[], sup: number[], loads: LoadPart[]): FEModel {
  const x = [...new Set([...xs, ...sup].map(q => +q.toFixed(9)))].sort((a, b) => a - b), els: ElementPart[] = [];
  for (let i = 1; i < x.length; i++) els.push(...beamChain(v(x[i - 1], 0, 0), v(x[i], 0, 0), 1, mat(p), sec(p), { id: 'girder' }));
  return mk(els, sup.map((s, i): SupportPart => support(v(s, 0, 0), i ? 'uy uz' : 'ux uy uz rx')), loads);
}
/** One envelope for each model and set of arguments, since several checks read the same one. */
const cache = new WeakMap<FEModel, Map<string, MovingResult>>();
function env(r: FEResult, response: string, vehicles: Vehicle[], stations = 40): MovingResult {
  const key = JSON.stringify([response, vehicles, stations]); let m = cache.get(r.model); if (!m) { m = new Map(); cache.set(r.model, m); }
  let e = m.get(key); if (!e) { e = movingLoads(r.model, { response, vehicles, stations }); m.set(key, e); }
  return e;
}
const hi = (e: MovingResult) => e.stations[e.hi], lo = (e: MovingResult) => e.stations[e.lo];
const at = (e: MovingResult, s: number) => e.stations.reduce((b, q) => (Math.abs(q.s - s) < Math.abs(b.s - s) - 1e-9 ? q : b));
const bare = (vs: Vehicle[]): Vehicle[] => vs.map(q => ({ ...q, im: 0 }));
/** Moment at x of a solved beam along X. */
const momentAt = (r: FEResult, x: number, c = 0): number => { const m = r.model, e = m.beams.findIndex(b => m.nodes[3 * b.n[0]] <= x + 1e-7 && m.nodes[3 * b.n[1]] > x + 1e-7); return memberForces(m, r.cases[c], e, x - m.nodes[3 * m.beams[e].n[0]])[4]; };

/**
 * Simple span L [ft] under the design truck (8, 32, 32 kip at 14 ft) and the tandem (25, 25 kip at 4 ft), without IM and lane.
 * The resultant 72 kip of the truck lies 14/3 ft from the middle axle, so the largest moment is under that axle when midspan
 * halves the distance: M = 72 (L/2 + 7/3)... = 72 (L/2 − 7/3)²/L − 112 = 18 L − 280 + 392/L [kip ft] (the axle beyond the section takes
 * 8 × 14 = 112 or, seen from the other side, 32 × 14). Tandem: resultant 2 ft from an axle, M = 50 (L/2 − 1)²/L = 12.5 L − 50 + 50/L.
 */
const mvSimple: Builder = p => {
  const L = p.L * FT, x2 = L / 2 + 7 / 3 * FT, pos = [x2 - 14 * FT, x2, x2 + 14 * FT], P = [32, 32, 8].map(q => q * KIP);
  // Middle axle 7/3 ft beyond midspan, heavy rear axle nearer to midspan's other side: the resultant is then 7/3 ft before midspan.
  return {
    model: line(p, pos, [0, L], pos.map((x, i) => pointLoad(v(x, 0, 0), v(0, 0, -P[i])))), options: { kind: 'static' },
    quantities: {
      truck: r => hi(env(r, 'My', bare(aashto('HL-93 truck', true)))).max.value / KF, truckAt: r => Math.abs(hi(env(r, 'My', bare(aashto('HL-93 truck', true)))).s - L / 2) / FT,
      tandem: r => hi(env(r, 'My', bare(aashto('HL-93 tandem', true)))).max.value / KF, tandemAt: r => Math.abs(hi(env(r, 'My', bare(aashto('HL-93 tandem', true)))).s - L / 2) / FT,
      shear: r => { const e = env(r, 'Vz', bare(aashto('HL-93 truck', true))); return Math.max(hi(e).max.value, -lo(e).min.value) / KIP; },
      shearTandem: r => { const e = env(r, 'Vz', bare(aashto('HL-93 tandem', true))); return Math.max(hi(e).max.value, -lo(e).min.value) / KIP; },
      reaction: r => hi(env(r, 'reaction', bare(aashto('HL-93 truck', true)))).max.value / KIP,
      static: r => momentAt(r, x2) / KF,
    },
  };
};
/** HL-93 (truck or tandem, with the lane load) at midspan and at the support of a simple span L [ft]; im = 0 or 1. */
const mvTable: Builder = p => {
  const L = p.L * FT, vs = () => (p.im ? aashto('HL-93', true) : bare(aashto('HL-93', true)));
  return {
    model: line(p, [L / 2], [0, L], [lineLoad(v(0, 0, -0.64 * KIP / FT))]), options: { kind: 'static' },
    quantities: { moment: r => at(env(r, 'My', vs()), L / 2).max.value / KF, shear: r => { const e = env(r, 'Vz', vs()); return Math.max(hi(e).max.value, -lo(e).min.value) / KIP; }, lane: r => momentAt(r, L / 2) / KF },
  };
};
/** Largest value of a function on [a, b]: a scan, then golden section around the best point. */
export function largest(f: (x: number) => number, a: number, b: number, n = 4000): { x: number; v: number } {
  let x = a, w = -Infinity; for (let i = 0; i <= n; i++) { const q = a + (b - a) * i / n, y = f(q); if (y > w) { w = y; x = q; } }
  let u = Math.max(a, x - (b - a) / n), o = Math.min(b, x + (b - a) / n); const g = (Math.sqrt(5) - 1) / 2;
  for (let i = 0; i < 80; i++) { const p = o - g * (o - u), q = u + g * (o - u); if (f(p) >= f(q)) o = q; else u = p; }
  const m = (u + o) / 2; return f(m) > w ? { x: m, v: f(m) } : { x, v: w };
}
/**
 * Own vehicles on two equal spans L (load 1 at s from the outer support: M_B = −s (L² − s²)/(4L²), largest at s = L/√3 with L/(6√3)),
 * and a two-axle vehicle of unequal axles on a simple span.
 */
const mvUser: Builder = p => {
  const L = p.L, P = p.P, one = [vehicle('One axle', [{ P, gap: [0, 0] }])], two = (g0: number, g1: number) => [vehicle('Two axles', [{ P, gap: [0, 0] }, { P, gap: [g0, g1] }])];
  const MB = (s: number) => (s <= L ? s * (L * L - s * s) : (2 * L - s) * (L * L - (2 * L - s) ** 2)) / (4 * L * L);
  const simple = () => line(p, [p.a], [0, L], []);
  const uneven = (): MovingResult => movingLoads(simple(), { response: 'My', stations: 40, vehicles: [vehicle('Uneven', [{ P, gap: [0, 0] }, { P: 4 * P, gap: [p.s, p.s] }])] });
  return {
    model: line(p, [L / Math.sqrt(3), 1.5 * L], [0, L, 2 * L], [pointLoad(v(L / Math.sqrt(3), 0, 0), v(0, 0, -P))]), options: { kind: 'static' },
    quantities: {
      pier: r => lo(env(r, 'My', one)).min.value / (P * L), span: r => hi(env(r, 'My', one)).max.value / (P * L), spanAt: r => { const s = hi(env(r, 'My', one)).s; return Math.min(s, 2 * L - s) / L; },
      static: r => momentAt(r, L - 1e-6) / (P * L),
      free: r => lo(env(r, 'My', two(0.2 * L, 1.5 * L))).min.value / (P * L), freeGap: r => lo(env(r, 'My', two(0.2 * L, 1.5 * L))).min.gap / L,
      limited: r => lo(env(r, 'My', two(0.2 * L, 0.5 * L))).min.value / (P * L),
      forward: () => at(uneven(), p.a).max.value / P, reverse: () => at(uneven(), L - p.a).max.value / P, turned: () => at(uneven(), p.a).max.dir * at(uneven(), L - p.a).max.dir,
    },
    reference: () => {
      const f = largest(x => x * (1 - x) - x * x * (1 - x * x) / 4, 0, 1);
      let lim = 0; for (const g of [0.2, 0.3, 0.4, 0.5]) lim = Math.max(lim, largest(s => (s >= 0 ? MB(s) : 0) + (s + g * L <= 2 * L ? MB(s + g * L) : 0), 0, 2 * L).v);
      return { span: f.v, spanAt: f.x, limited: -lim / L };
    },
  };
};
/** Two equal spans under a uniform load that is placed only where it adds to the effect. */
const mvLane: Builder = p => {
  const L = p.L, w = p.w, q = [vehicle('Lane load', [], { lane: w })];
  return {
    model: line(p, [L / 2, 1.5 * L], [0, L, 2 * L], [lineLoad(v(0, 0, -w))]), options: { kind: 'static' },
    quantities: {
      pier: r => lo(env(r, 'My', q)).min.value / (w * L * L), span: r => hi(env(r, 'My', q)).max.value / (w * L * L), spanAt: r => { const s = hi(env(r, 'My', q)).s; return Math.min(s, 2 * L - s) / L; },
      shear: r => { const e = env(r, 'Vz', q); return Math.max(hi(e).max.value, -lo(e).min.value) / (w * L); },
      middle: r => at(env(r, 'reaction', q), L).max.value / (w * L), outer: r => at(env(r, 'reaction', q), 0).max.value / (w * L), uplift: r => at(env(r, 'reaction', q), 0).min.value / (w * L),
      static: r => momentAt(r, L) / (w * L * L),
    },
  };
};
/**
 * Three spans L1, L2, L1 [ft] under HL-93 with IM. Reference: influence ordinates from the three-moment equation
 * (support moments M_B, M_C for a load of 1), then every position of the vehicles in steps of 0.05 ft with a golden-section search at the end, and the
 * lane load by numerical integration of the ordinates of the governing sign.
 */
const mvThree: Builder = p => {
  const a = p.L1, b = p.L2, tot = 2 * a + b, S = [0, a, a + b, tot];
  const ends = (s: number): [number, number] => {
    // 2 (l1 + l2) M_B + l2 M_C = −r1 and l2 M_B + 2 (l2 + l3) M_C = −r2, with r = P u (l² − u²)/l from each loaded span, u measured from the far support.
    let r1 = 0, r2 = 0; if (s < a) r1 = s * (a * a - s * s) / a; else if (s <= a + b) { const u = a + b - s, x = s - a; r1 = u * (b * b - u * u) / b; r2 = x * (b * b - x * x) / b; } else { const u = tot - s; r2 = u * (a * a - u * u) / a; }
    const d = 2 * (a + b), det = d * d - b * b; return [-(d * r1 - b * r2) / det, -(d * r2 - b * r1) / det];
  };
  const moment = (x: number) => (s: number) => { const [B, C] = ends(s), k = x <= a ? 0 : x <= a + b ? 1 : 2, l = S[k + 1] - S[k], u = x - S[k], e = [0, B, C, 0], own = s > S[k] && s < S[k + 1] ? (s - S[k] <= u ? (s - S[k]) * (l - u) / l : u * (S[k + 1] - s) / l) : 0; return own + e[k] + (e[k + 1] - e[k]) * u / l; };
  const pier = (s: number) => { const [B, C] = ends(s), own = s <= a ? s / a : s <= a + b ? (a + b - s) / b : 0; return own - B / a + (C - B) / b; };
  const search = (y: (s: number) => number, sign: number, two: boolean): number => {
    const f = (s: number) => (s >= 0 && s <= tot ? Math.max(0, sign * y(s)) : 0), n = 20000; let area = 0; for (let i = 0; i < n; i++) area += f((i + 0.5) * tot / n) * tot / n;
    const lane = 0.64 * area, axles = (P: number[], d: number[], dir: number) => (x: number) => P.reduce((q, w, i) => q + w * f(x - dir * d[i]), 0), step = Math.round((tot + 130) / 0.05), best = (g: (x: number) => number) => largest(g, -65, tot + 65, step).v;
    let truck = best(axles([25, 25], [0, 4], 1)); for (const dir of [1, -1]) for (let g = 14; g <= 30; g += 1) truck = Math.max(truck, best(axles([8, 32, 32], [0, 14, 14 + g], dir)));
    let v0 = 1.33 * truck + lane;
    if (two) for (const dir of [1, -1]) { const t = axles([8, 32, 32], [0, 14, 28], dir), N = Math.round((tot + 60) / 0.05), val = Array.from({ length: N + 1 }, (_, i) => t(dir > 0 ? i * 0.05 : tot - i * 0.05)); let m = 0, top = 0; const lag = Math.round((28 + 50) / 0.05); for (let i = 0; i <= N; i++) { if (i >= lag) m = Math.max(m, val[i - lag]); top = Math.max(top, val[i] + m); } v0 = Math.max(v0, 0.9 * (1.33 * top + lane)); }
    return sign * v0;
  };
  const x1 = 0.4 * a, x2 = a + b / 2;
  return {
    model: line(p, [x1 * FT, x2 * FT], S.map(s => s * FT), [lineLoad(v(0, 0, -0.64 * KIP / FT))]), options: { kind: 'static' },
    quantities: {
      span1: r => at(env(r, 'My', aashto('HL-93', true), 26), x1 * FT).max.value / KF, span1min: r => at(env(r, 'My', aashto('HL-93', true), 26), x1 * FT).min.value / KF, span2: r => at(env(r, 'My', aashto('HL-93', true), 26), x2 * FT).max.value / KF,
      pierM: r => at(env(r, 'My', aashto('HL-93', true), 26), a * FT).min.value / KF, pierR: r => at(env(r, 'reaction', aashto('HL-93', true)), a * FT).max.value / KIP,
      static: r => momentAt(r, a * FT) / KF,
    },
    reference: () => ({ span1: search(moment(x1), 1, false), span1min: search(moment(x1), -1, false), span2: search(moment(x2), 1, false), pierM: search(moment(a - 1e-9), -1, true), pierR: search(pier, 1, true) }),
  };
};

// ---- tendons -------------------------------------------------------------------------------------------------------
/** The parts of a tendon model with a name of its own for every element, so that the model can also be written out as ordinary components. */
function named(t: Tendon): { els: ElementPart[]; loads: LoadPart[] } {
  const els = t.elements.map((e, i) => ({ ...e, id: `g${i + 1}`, ci: 0, cn: 1, span: undefined }));
  return { els, loads: t.loads.map(l => { if (l.kind !== 'line' || !l.at) return l; const i = els.findIndex(e => Math.abs(e.a.x - l.at![0].x) < 1e-9); return { ...l, ids: [els[i].id], at: undefined }; }) };
}
const spec = (p: Params, o: Partial<TendonOptions>): TendonOptions => ({ force: p.P, area: p.Ap ?? 0.01, E: p.Ep ?? 195e9, mu: 0, K: 0, slip: 0, jack: 'start', smallAngles: true, ...o });
const supports = (xs: number[]) => xs.map((x, i) => support(v(x, 0, 0), i ? 'uy uz' : 'ux uy uz rx'));
const beamOf = (p: Params, xs: number[]) => xs.slice(1).flatMap((x, i) => beamChain(v(xs[i], 0, 0), v(x, 0, 0), 1, mat(p), sec(p), { id: 'girder' }));
const solved = (p: Params, xs: number[], t: Tendon): FEResult => { const q = named(t); return runStatic(mk(q.els, supports(xs), q.loads)); };

/** Load balancing: a parabolic tendon of sag a carries w = 8 P a/L² (small angles). The second model uses the exact geometry. */
const ptBalance: Builder = p => {
  const L = p.L, w = 8 * p.P * p.a / (L * L), t = makeTendon(beamOf(p, [0, L]), spec(p, { ecc: [0, p.a, 0], size: L / 4 })), q = named(t), u = (r: FEResult, c: number) => r.cases[c].u[6 * nearestNode(r.model, v(L / 2, 0, 0)) + 2];
  const exact = () => makeTendon(beamOf(p, [0, L]), spec(p, { ecc: [0, p.a, 0], size: L / 4, smallAngles: false }));
  return {
    model: mk(q.els, supports([0, L]), [...q.loads, lineLoad(v(0, 0, -w), undefined, { lc: 'DL' }), combo('PT + DL', { PT: 1, DL: 1 })]), options: { kind: 'static' },
    quantities: {
      load: () => { const l = t.loads.find(x => x.kind === 'line'); return l?.kind === 'line' ? l.w1.z : NaN; }, camber: r => u(r, 0), net: r => u(r, 2) / u(r, 0),
      moment: r => momentAt(r, L / 2, 2) / (p.P * p.a), axial: r => memberForces(r.model, r.cases[2], 0, 0)[0], midMoment: r => momentAt(r, L / 2, 0),
      exactMid: () => momentAt(solved(p, [0, L], exact()), L / 2), exactEnd: () => { const r = solved(p, [0, L], exact()); return memberForces(r.model, r.cases[0], 0, 0)[0]; }, exactShear: () => { const r = solved(p, [0, L], exact()); return memberForces(r.model, r.cases[0], 0, 0)[2]; },
    },
  };
};
/** Friction, slip and elongation of a parabolic tendon. Small angles: the loss rate λ = 8 μ a/L² + K is constant, so all integrals are elementary. */
const ptLosses: Builder = p => {
  const L = p.L, o = (x: Partial<TendonOptions>) => makeTendon(beamOf(p, [0, L]), spec(p, { ecc: [0, p.a, 0], mu: p.mu, K: p.K, size: L / 4, ...x })), first = (t: Tendon) => t.stations[0].P, last = (t: Tendon) => t.stations[t.stations.length - 1].P, t0 = o({}), q = named(t0), mid = (t: Tendon) => t.stations.reduce((b, s) => (Math.abs(s.s - L / 2) < Math.abs(b.s - L / 2) ? s : b)).P;
  return {
    model: mk(q.els, supports([0, L]), q.loads), options: { kind: 'static' },
    quantities: {
      end: () => last(t0), axialEnd: r => { const e = r.model.beams.length - 1; return -memberForces(r.model, r.cases[0], e, L / r.model.beams.length)[0]; },
      elongation: () => t0.elongation.total, zone: () => o({ slip: p.slip }).zone[0], seated: () => first(o({ slip: p.slip })),
      long: () => last(o({ slip: p.big })), bothMid: () => mid(o({ jack: 'both' })), bothEnd: () => first(o({ jack: 'both', slip: p.big })),
      exactLength: () => o({ smallAngles: false }).length, exactEnd: () => last(o({ smallAngles: false })),
    },
  };
};
/**
 * Two equal spans L. Tendon: a parabola of sag a in each span, with eccentricity b above the axis over the middle support. The load
 * w = 8 P a/L² gives the total moment w L²/8 = P a over the support, the tendon itself P b, so the secondary moment is P (a − b): zero for b = a
 * (concordant), and the total does not depend on b (linear transformation; Lin and Burns).
 */
const ptTwoSpan: Builder = p => {
  const L = p.L, xs = [0, L, 2 * L], make = (b: number): Tendon => { const x = L / 2 * (1 - b / (4 * p.a)), e = 4 * p.a * (x / L) * (1 - x / L) - b * x / L; return makeTendon(beamOf(p, xs), spec(p, { ecc: [0, e, -b, e, 0], at: [0, x, L, 2 * L - x, 2 * L], inflection: 0, size: L / 4 })); };
  const t = make(p.b), q = named(t), over = (r: FEResult, k: Tendon) => secondaryForces(r, [k]).reduce((b, s) => (Math.abs(s.p.x - L) < Math.abs(b.p.x - L) - 1e-9 ? s : b));
  const flat = () => makeTendon(beamOf(p, xs), spec(p, { ecc: [p.a, p.a, p.a], shape: 'straight' }));
  return {
    model: mk(q.els, supports(xs), q.loads), options: { kind: 'static' },
    quantities: {
      total: r => over(r, t).total[4], primary: r => over(r, t).primary[4], secondary: r => { const s = over(r, t); return s.total[4] - s.primary[4]; },
      linear: r => Math.max(...secondaryForces(r, [t]).map(s => Math.abs(s.total[4] - s.primary[4] - p.P * (p.a - p.b) * (s.p.x <= L ? s.p.x : 2 * L - s.p.x) / L))) / (p.P * p.a),
      reaction: r => r.cases[0].reactions[6 * nearestNode(r.model, v(L, 0, 0)) + 2],
      concordant: () => { const k = make(p.a); return Math.max(...secondaryForces(solved(p, xs, k), [k]).map(s => Math.abs(s.total[4] - s.primary[4]))) / (p.P * p.a); },
      moved: r => { const k = make(p.b / 3), a = solved(p, xs, k); return Math.max(...[0.1, 0.25, 0.5, 0.75, 0.9].map(x => Math.abs(momentAt(a, x * L) - momentAt(r, x * L)))) / (p.P * p.a); },
      straight: () => { const k = flat(), s = over(solved(p, xs, k), k); return s.total[4] / (p.P * p.a); }, straight2: () => { const k = flat(), s = over(solved(p, xs, k), k); return (s.total[4] - s.primary[4]) / (p.P * p.a); },
    },
  };
};
/**
 * Girder profile with inflection points at β L from the middle support and low points at 0.4 L. Force method: with M₀ = −P e the redundant moment over the
 * support is X = −(3/L²) ∫₀ᴸ M₀ x dx. The integral is done here by hand for the three parabolas (e positive below the axis).
 */
const ptProfile: Builder = p => {
  const L = p.L, xs = [0, L, 2 * L], c = 0.4 * L, i = L - p.beta * L, d = p.e1 + p.e2, t = makeTendon(beamOf(p, xs), spec(p, { ecc: [0, p.e1, -p.e2, p.e1, 0], at: [0, c, L, 2 * L - c, 2 * L], inflection: p.beta, size: L / 8 })), q = named(t);
  // Drop from the low point to the support: d in total, split at the inflection point in proportion to the two lengths.
  const h1 = d * (i - c) / (L - c), h2 = d * (L - i) / (L - c);
  // ∫ e x dx: [0,c] e = e1 (1 − (1 − x/c)²); [c,i] e = e1 − h1 ((x − c)/(i − c))²; [i,L] e = −e2 + h2 ((L − x)/(L − i))².
  const I1 = p.e1 * c * c * 5 / 12, I2 = p.e1 * (i * i - c * c) / 2 - h1 * ((i - c) * c / 3 + (i - c) ** 2 / 4), I3 = -p.e2 * (L * L - i * i) / 2 + h2 * ((L - i) * L / 3 - (L - i) ** 2 / 4);
  const over = (r: FEResult) => { const s = secondaryForces(r, [t]).find(x => Math.abs(x.p.x - L) < 1e-9)!; return s.total[4] - s.primary[4]; };
  const harped = (): FEResult => solved(p, [0, L], makeTendon(beamOf(p, [0, L]), spec(p, { ecc: [0, p.e1, 0], shape: 'straight' })));
  return {
    model: mk(q.els, supports(xs), q.loads), options: { kind: 'static' },
    quantities: { secondary: over, atInflection: r => momentAt(r, i) - over(r) * i / L, angle: () => t.angle, harped: () => { const r = harped(); return r.cases[0].u[6 * nearestNode(r.model, v(L / 2, 0, 0)) + 2]; } },
    reference: () => ({ secondary: 3 * p.P / (L * L) * (I1 + I2 + I3), atInflection: -p.P * (p.e1 - h1), angle: 2 * (2 * p.e1 / c + 2 * h1 / (i - c) + 2 * h2 / (L - i)) }),
  };
};
/** Straight strand at eccentricity e in a simple beam: elastic shortening at transfer, camber and end stresses. */
const ptTransfer: Builder = p => {
  const L = p.L, t = makeTendon(beamOf(p, [0, L]), spec(p, { ecc: [p.e, p.e], shape: 'straight', shortening: 1, longTerm: p.lt, size: L / 4 })), q = named(t);
  const sums = (): number => {
    // All forces and moments of a tendon with friction, slip and exact geometry, about a point beside the beam.
    const k = makeTendon(beamOf(p, [0, L, 2 * L]), spec(p, { ecc: [0.1, p.e, -p.e, p.e, 0.2], at: [0, 0.4 * L, L, 1.6 * L, 2 * L], inflection: 0.1, mu: 0.2, K: 0.001, slip: 0.004, jack: 'both', smallAngles: false }));
    const F = [0, 0, 0], M = [0, 0, 0], add3 = (x: number[], f: number[], m: number[]) => { const c = [x[1] * f[2] - x[2] * f[1], x[2] * f[0] - x[0] * f[2], x[0] * f[1] - x[1] * f[0]]; for (let i = 0; i < 3; i++) { F[i] += f[i]; M[i] += m[i] + c[i]; } }, O = [3, -2, 5];
    for (const l of k.loads) if (l.kind === 'point') add3([l.p.x - O[0], l.p.y - O[1], l.p.z - O[2]], [l.f.x, l.f.y, l.f.z], [l.m.x, l.m.y, l.m.z]); else if (l.kind === 'line' && l.at) { const [a, b] = l.at, h = b.x - a.x, g = [l.w1, l.w2].map(w => [w.x, w.y, w.z]); for (const [s, wt] of [[(1 - 1 / Math.sqrt(3)) / 2, 0.5], [(1 + 1 / Math.sqrt(3)) / 2, 0.5]]) add3([a.x + s * h - O[0], a.y - O[1], a.z - O[2]], g[0].map((x, i) => wt * h * (x + s * (g[1][i] - x))), [0, 0, 0]); }
    return Math.max(...F.map(x => Math.abs(x) / p.P), ...M.map(x => Math.abs(x) / (p.P * L)));
  };
  return {
    model: mk(q.els, supports([0, L]), q.loads), options: { kind: 'static' },
    quantities: { loss: () => t.lossES, force: r => -memberForces(r.model, r.cases[0], 0, 0)[0], camber: r => r.cases[0].u[6 * nearestNode(r.model, v(L / 2, 0, 0)) + 2], sums },
  };
};
Object.assign(BUILDERS, { mvSimple, mvTable, mvUser, mvLane, mvThree, ptBalance, ptLosses, ptTwoSpan, ptProfile, ptTransfer });
