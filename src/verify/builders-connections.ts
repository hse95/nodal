/**
 * Benchmark builders for steel connections and foundations. They call the same functions as the components; the reference values are
 * published worked examples (named in each benchmark) or closed forms. Units of these examples: kips, inches, ksi. Checks without an
 * analysis show a short member or block as their model, because every benchmark opens with one.
 */
import { v } from '../geom/vec';
import { material, secRect, secGeneric } from '../fe/model';
import { beam, beamChain, support, pointLoad } from '../fe/parts';
import { BUILDERS, mk, uAt } from './builders';
import type { Built, Builder } from './builders';
import { findShape } from '../design/shapes';
import { boltCenter, boltShear, P2, readBolt, slipStrength, tensionWithShear } from '../design/conn-bolts';
import { elasticWeld, filletStrength, lengthFactor, pattern, weldCenter } from '../design/conn-welds';
import { doubleAngle, shearTab, TabInput } from '../design/conn-shear';
import { concentrated, ForceInput } from '../design/conn-forces';
import { flangePlates } from '../design/conn-moment';
import { basePlate, BaseInput } from '../design/conn-base';
import { anchorGroup, AnchorInput, readRod } from '../design/anchors';
import { bearingCapacity, settlement, soilPressure } from '../design/soil';
import { footing } from '../design/footing';
import { punching, PunchInput } from '../design/punching';
import { retainingWall } from '../design/retaining';
import { memberForces } from '../fe/post';
import type { Limit } from '../design/limits';

const I = Infinity, KSF = 1 / 144, D = Math.PI / 180, W = (n: string) => findShape(n)!;
const get = (l: Limit[], n: string): Limit => { const q = l.find(x => x.name.startsWith(n)); if (!q) throw new Error(`No limit state ${n}`); return q; };
/** The model of a benchmark that checks formulas: a cantilever that stands for the part. */
const check = (quantities: Record<string, () => number>): Built => ({ model: mk(beamChain(v(), v(1, 0, 0), 1, material('Steel', 2e11, 0.3, 7850, 345e6, 1.2e-5), secRect(0.1, 0.1)), [support(v(), 'fixed')], [pointLoad(v(1, 0, 0), v(0, 0, -1000))]), options: { kind: 'static' }, quantities });

const connCenter: Builder = (): Built => {
  const grid = (n: number, m: number, s: number, g: number): P2[] => Array.from({ length: n * m }, (_, i) => ({ x: (i % m) * g, y: Math.floor(i / m) * s })), C = (p: P2[], e: number) => () => boltCenter(p, { Px: 0, Py: -1, M: -e }).C, t = 75 * D;
  const s = pattern(2, 10, 5), a = -150 * D, L = { Px: Math.cos(a), Py: Math.sin(a), M: 5 * Math.sin(a) }, r = filletStrength(0.25, 70) / 2;
  return check({ brandt: C(grid(3, 1, 3, 0), 4), a20: C(grid(4, 1, 3, 0), 2.5), a24: C(grid(6, 2, 3, 5.5), 16), slant: () => boltCenter(grid(3, 2, 3, 3), { Px: Math.cos(t), Py: Math.sin(t), M: 2 * Math.sin(t) }).C, weld: () => weldCenter(s, L).C * r, elastic: () => r / elasticWeld(s, L).f });
};
const connBolts: Builder = (): Built => { const b = readBolt('3/4 in A325-N'); return check({ shear: () => 0.75 * boltShear(b), combined: () => 0.75 * tensionWithShear(b, 8 / b.Ab, 'LRFD') * b.Ab, combinedASD: () => tensionWithShear(b, 5.33 / b.Ab, 'ASD') * b.Ab / 2, slip: () => slipStrength(b, 0.3, 2), long: () => 0.75 * lengthFactor(27, 3 / 16) * filletStrength(3 / 16, 70) * 54, angle: () => filletStrength(5 / 16, 70, 60 * D) }); };
const TAB: TabInput = { V: 39.8, bolt: readBolt('3/4 in A325-N'), holes: 'STD', n: 4, m: 1, s: 3, g: 3, a: 3, t: 0.25, L: 11.5, Fy: 50, Fu: 65, Lev: 1.25, Leh: 1.5, w: 0.1875, FEXX: 70, beam: { shape: W('W18x35'), Fy: 50, Fu: 65, Leh: 2, Lev: 1.5, setback: 0.5, cope: { c: 4.25, top: 2, bottom: 0 } }, support: { t: 0.4, Fu: 65 }, config: 0, method: 'LRFD', edition: '360-22' };
const connTab: Builder = (): Built => { const r = (n: string) => () => get(shearTab(TAB).limits, n).strength; return check({ bolts: r('Bolts in shear'), rupture: r('Shear rupture of the plate'), block: r('Block shear of the plate'), yield: r('Shear yielding of the plate'), web: r('Block shear of the coped web'), support: r('Shear rupture of the support') }); };
const connAngles: Builder = (): Built => { const l = (n: string) => () => get(doubleAngle({ V: 226, bolt: readBolt('3/4 in A325-N'), holes: 'STD', n: 8, s: 3, t: 0.3125, L: 23.5, Fy: 50, Fu: 65, Lev: 1.25, Leh: 1.375, Leo: 1.375, beam: { shape: W('W36x231'), Fy: 50, Fu: 65, Leh: 1.75, Lev: 0, cope: null, setback: 0.5 }, support: { t: 0.71, Fu: 65, both: false }, method: 'LRFD', edition: '360-22' }).limits, n).strength; return check({ yield: l('Shear yielding'), rupture: l('Shear rupture'), block: l('Block shear'), angles: l('Bearing and tearout of the angles'), web: l('Bearing and tearout of the beam web'), bolts: l('Bolts at the support') }); };
const connMoment: Builder = (): Built => {
  const f = (o: Partial<ForceInput>, n: string) => () => get(concentrated({ shape: W('W14x99'), Fy: 50, T: 161, C: 161, lb: 0.75, bp: 7, x: 100, opposite: false, sway: 0, Lb: 0, yields: false, V: 100, db: 18, Pr: 0, inelastic: false, method: 'LRFD', ...o }).limits, n).strength;
  const p = (n: string) => () => get(flangePlates({ beam: W('W18x50'), column: W('W14x99'), Fyb: 50, Fub: 65, Fyc: 50, Fuc: 65, M: 252 * 12, V: 42, Pr: 0, Vs: 0, M2: 0, bolt: readBolt('7/8 in A325-N'), holes: 'STD', n: 4, s: 3, g: 4, Le: 1.5, Lb: 1.25, a: 2, bp: 7, tp: 0.75, Fyp: 50, Fup: 65, w: 0.375, FEXX: 70, nw: 3, sw: 3, Lev: 1.5, Leh: 2, tw: 0.375, ww: 0.25, x: 100, method: 'LRFD', edition: '360-22' }).limits, n).strength;
  return check({ beam: () => p('Beam at the holes')() / 12, bolts: p('Bolts of a flange'), tension: p('Flange plate in tension, rupture'), block: p('Block shear of the flange plate'), bending: f({}, 'Flange local bending'), yielding: f({}, 'Web local yielding'), crippling: f({}, 'Web local crippling'), panel: f({}, 'Shear of the panel zone') });
};
const connBase: Builder = (): Built => {
  const o: BaseInput = { shape: W('W12x96'), N: 22, B: 20, t: 1.75, Fy: 36, fc: 3, N2: 22, B2: 20, P: 700, M: 0, Vn: 0, Vb: 0, weak: false, rod: readRod('1-1/8 in F1554-36'), nB: 3, nN: 2, eN: 1.5, eB: 1.5, mu: 0, w: 0.3125, FEXX: 70, hef: 0, con: { lambda: 1, cracked: false, suppl: false, ha: 40, psiCV: 1 }, grout: false, welded: false, seismic: false, method: 'LRFD' }, s = { ...o, N: 19, B: 19, N2: 19, B2: 19, fc: 4, P: 376, M: 940 }, l = { ...s, N: 20, B: 20, N2: 20, B2: 20, M: 3600, t: 2 };
  return check({ bearing: () => get(basePlate(o).limits, 'Bearing').strength, t1: () => basePlate(o).tReq, Y: () => basePlate(s).Y, ecrit: () => basePlate(s).ecrit, t2: () => basePlate(s).tReq, t3: () => basePlate(l).tReq, V: () => { const r = basePlate(l); return r.fp * 20 * r.Y - r.T; }, M: () => { const r = basePlate(l); return r.fp * 20 * r.Y * (10 - r.Y / 2) + r.T * r.f; } });
};
const connAnchors: Builder = (): Built => {
  const con = { fc: 4, lambda: 1, cracked: true, suppl: false, ha: 60, left: I, right: I, bottom: I, top: I, psiCV: 1 }, o: AnchorInput = { rod: readRod('1/2 in F1554-36', 0.291), pts: [{ x: 0, y: 0 }], hef: 7, con: { ...con, right: 2.75 }, T: 1, Mx: 0, My: 0, Vx: 1, Vy: 0, grout: false, welded: false, seismic: false }, g: AnchorInput = { ...o, rod: readRod('3/4 in F1554-105'), pts: [[0, 0], [6, 0], [0, 5], [6, 5]].map(q => ({ x: q[0], y: q[1] })), hef: 12, T: 20, Vx: 0, con: { ...con, ha: 15, left: 8, right: 8, bottom: 8.5, top: 8.5 } }, s = (a: AnchorInput, n: string) => () => get(anchorGroup(a).limits, n).strength;
  return check({ breakout: s(o, 'Concrete breakout in tension'), pullout: s(o, 'Pullout'), side: s(o, 'Side-face'), shear: s(o, 'Concrete breakout in shear'), pryout: s(o, 'Pryout'), steel: s(o, 'Steel of an anchor in shear'), hef: () => anchorGroup(g).hef, group: s(g, 'Concrete breakout') });
};
const foundSoil: Builder = (): Built => {
  const q = (ex: number, ey: number) => soilPressure(1, 1, 1, ex, ey)!, e = { c: 0, phi: 30 * D, gD: 0.12, gB: 0.13, gsat: 0.13, gw: 0.0625, zw: 3, B: 3, L: 6, D: 2, eB: 0, eL: 0, V: 10, H: 2, along: 'B' as const, method: 'Vesic' as const, depth: true }, n = { ...e, V: 1, H: 0, zw: I, B: 1.5, L: 1.5, D: 0.7, gD: 18, gB: 18, eB: 0.15, eL: 0.3 };
  return check({ one: () => q(0.3, 0).qmax, two: () => q(0.2, 0.1).qmax, three: () => q(0.2, 0.2).qmax, corner: () => Math.max(q(0.2, 0.1).corners[1], q(0.2, 0.1).corners[3]), Nq: () => bearingCapacity(e).Nq, Ng: () => bearingCapacity(e).Ng, hansen: () => bearingCapacity({ ...e, method: 'Hansen' }).Ng, qu: () => bearingCapacity(n).qu, clay: () => bearingCapacity({ ...e, phi: 0, c: 1, H: 0, D: 0, L: 1000 }).qu, center: () => settlement(1, 1, 1, I, 0.91, 0.3).center });
};
const foundFooting: Builder = (): Built => {
  const r = () => footing({ L: 144, B: 144, h: 30, aspect: 1, cx: 24, cy: 24, round: false, plateX: 0, plateY: 0, ox: 0, oy: 0, fc: 4, fy: 60, fcCol: 4, lambda: 1, cover: 3, bar: { name: '#8', db: 1, Ab: 0.79 }, nx: 13, ny: 13, dowels: { n: 8, db: 0.75, Ab: 0.44 }, qa: 5.6 * KSF, net: false, factored: false, uniform: false, gs: 0, gc: 0, cover0: 0, surcharge: 0, mu: 0.4, passive: 0, FSo: 1.5, FSs: 1.5, size: false, metric: false, service: [{ name: 'D + L', P: 735, Vx: 0, Vy: 0, Mx: 0, My: 0, wf: 1 }], strength: [{ name: '1.2D + 1.6L', P: 960, Vx: 0, Vy: 0, Mx: 0, My: 0, wf: 1 }] }).limits;
  return check({ moment: () => get(r(), 'Bending, bars along x').demand / 12, least: () => get(r(), 'Least steel').demand, one: () => get(r(), 'One-way shear along y').demand, two: () => get(r(), 'Two-way').strength, bearing: () => get(r(), 'Bearing of the column').strength, dowels: () => get(r(), 'Dowels').demand, ld: () => get(r(), 'Development, bars along x').demand });
};
const foundPunching: Builder = (): Built => {
  const b: PunchInput = { cx: 16, cy: 16, round: false, d: 5.75, h: 7, fc: 4, lambda: 1, left: I, right: I, bottom: I, top: I, V: 75.91, Mx: 0, My: 11.52 * 12, load: 0, openings: [], size: false, reinf: null }, e = { ...b, left: 0, V: 36.03, My: 69.32 * 12 }, c = { ...b, cx: 34, cy: 34, round: true, d: 10.3, h: 12, fc: 5, V: 354.04, My: 0, load: 0.986 / 144 }, s = { ...b, cx: 12, cy: 20, d: 5.625, V: 110, My: 600, reinf: { kind: 'studs' as const, Av: 1.1, fyt: 51, s0: 2.25, s: 2.75, n: 10 } };
  return check({ Jc: () => punching(b).per.Jy, vu: () => punching(b).vu * 1000, JcE: () => punching(e).per.Jy, vuE: () => punching(e).vu * 1000, round: () => punching(c).ratio, outer: () => punching(s).outer!.a, vcOut: () => punching(s).outer!.vc * 1000 });
};
const foundWall: Builder = (): Built => {
  const P = 1e-3 / 1728, bar = (name: string, db: number, Ab: number, s: number) => ({ name, db, Ab, s }), r = () => retainingWall({ H: 162, tTop: 8, tBot: 16, toe: 45, heel: 56, tf: 18, key: 0, g: 120 * P, phi: 30 * D, beta: 0, q: 0.4 / 144, coulomb: false, delta: 0, front: 24, passive: false, mu: 0.5, qa: 5 / 144, gc: 150 * P, fc: 4.5, fy: 60, lambda: 1, cover: 2, coverF: 3, stem: bar('#7', 0.875, 0.6, 8), toeBars: null, heelBars: null, size: true, FSo: 2, FSs: 1.5, lfH: 1.6 });
  return check({ H: () => (r().Pa + r().Ps) * 12, Mo: () => r().Mo, stem: () => r().stemMu, As: () => r().As[0] * 12 });
};
/** A strip footing with a load in the middle on one-way springs, as Soil Springs makes them: bars that carry compression only. SI units. */
const foundStrip: Builder = (p): Built => {
  const n = Math.round(p.n), EI = p.E * p.b * p.h ** 3 / 12, k = p.ks * p.b, a = (k / (4 * EI)) ** 0.25, x = a * p.L, mat = material('Soil', 1e9, 0, 0, 1e30, 0), con = material('Concrete', p.E, 0.2, 2400, 30e6, 1e-5), dx = p.L / n, t = 0.25;
  const els = [...beamChain(v(), v(p.L, 0, 0), n, con, secRect(p.b, p.h)), ...Array.from({ length: n + 1 }, (_, i) => beam(v(i * dx, 0, -t), v(i * dx, 0, 0), mat, secGeneric('Soil', k * dx * (i && i < n ? 1 : 0.5) * t / 1e9, 1e-12, 1e-12, 1e-12), { type: 'compression' }))], mid = v(p.L / 2, 0, 0), model = mk(els, [...Array.from({ length: n + 1 }, (_, i) => support(v(i * dx, 0, -t), 'fixed')), support(v(), 'ux uy rx rz')], [pointLoad(mid, v(0, 0, -p.P))]), d = Math.sinh(x) + Math.sin(x);
  return { model, options: { kind: 'static' }, quantities: { y: r => -uAt(r, mid, 2), M: r => Math.abs(memberForces(r.model, r.cases[0], n / 2, 0)[4]) }, reference: () => ({ y: p.P * a / (2 * k) * (Math.cosh(x) + Math.cos(x) + 2) / d, M: p.P / (4 * a) * (Math.cosh(x) - Math.cos(x)) / d }) };
};
Object.assign(BUILDERS, { connCenter, connBolts, connTab, connAngles, connMoment, connBase, connAnchors, foundSoil, foundFooting, foundPunching, foundWall, foundStrip });
