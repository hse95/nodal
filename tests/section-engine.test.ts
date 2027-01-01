/** The engine behind the components for any cross-section: against published examples, closed forms, and the older code for rectangles, circles, T-beams and girders. */
import { describe, it, expect } from 'vitest';
import { Section, secCircle, secRect, secRectHollow, secTube } from '../src/fe/model';
import { doubleTeeOutline, outlineProperties, secOutline, teeOutline } from '../src/fe/outline';
import { momentCurvature } from '../src/fe/fiber';
import { axialLimits, Bar, capacity, ColumnSection, interactionCurve, neutralAxis, rectBars, ringBars, Strand, strengthAt, strengthSurface } from '../src/design/column';
import { buildSection, crackingMoment, minimumSteel, RCInput, RCSection, strandStress, strengthAbout } from '../src/design/section';
import { crackedInertia, crackControl, effectiveInertia, elasticState, serviceCheck } from '../src/design/cracked';
import { fibersOf, sectionCurvature } from '../src/design/section-curvature';
import { prestressedBeam, PrestressInput, relaxationC } from '../src/design/prestressed-beam';
import { compositeBeam, CompositeInput } from '../src/design/composite-beam';
import { checkBeam } from '../src/design/concrete';
import { findPrecast } from '../src/design/precast';
import { builtUpI, findShape } from '../src/design/shapes';
import { GirderBridge, plasticMoment, rateGirder, teeStrength } from '../src/bridge/girder';

const IN = 0.0254, LB = 4.4482216152605, KFT = 12000, UP = Math.PI / 2;
const near = (got: number, ref: number, tol = 1e-9) => expect(Math.abs(got - ref) / Math.max(Math.abs(ref), 1e-300), `computed ${got}, reference ${ref}`).toBeLessThanOrEqual(tol);
/** A section in inches and psi. */
const make = (section: Section, o: Partial<RCInput> = {}): RCSection => buildSection({ section, fc: 4000, fy: 60000, bars: [], strands: [], side: 1.5, spacing: 2, fpu: 270000, fse: 0, curve: 0, spiral: false, Ec: 0, lambda: 1, f: 1, fa: 1, ...o });
const ring = (p: number[][]) => p.map(q => [q[0] * IN, q[1] * IN]), rect = (b: number, h: number) => secRect(b * IN, h * IN), tee = (h: number, b: number, tf: number, tw: number) => secOutline(`T${h}x${b}x${tf}x${tw}`, teeOutline(h * IN, b * IN, tf * IN, tw * IN));
const moment = (p: { My: number; Mz: number }) => Math.hypot(p.My, p.Mz);
const random = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
/** An L-shaped section with a hole: no symmetry at all. */
const ell = () => secOutline('L with a hole', ring([[0, 0], [24, 0], [24, 9], [10, 9], [10, 30], [0, 30]]), [ring([[3, 14], [7, 14], [7, 20], [3, 20]])]), ellBars = ['point -6 2.5 #8', 'point 2 2.5 #8', 'point 12 2.5 #8', 'point -6 27 #6', 'point -1 27 #6', 'point 12 6.5 #6'];
/** Independent check: the section cut into small cells. */
function cells(s: RCSection, th: number, c: number, n = 1200): [number, number, number] {
  const o = s.section.shape!, rings = [o.outer, ...(o.inner ? [o.inner] : []), ...(o.more ?? [])].map(r => r.map(q => [q[0] / IN, q[1] / IN])), inR = (r: number[][], y: number, z: number) => { let on = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > z) !== (r[j][1] > z) && y < (r[j][0] - r[i][0]) * (z - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) on = !on; return on; };
  const ny = Math.cos(th), nz = Math.sin(th), top = Math.max(...rings[0].map(q => q[0] * ny + q[1] * nz)), a = c * (s.col.fc <= 4000 ? 0.85 : 0.8), { left, right, top: t, bottom: b } = s.g, dy = (left + right) / n, dz = (t + b) / n; let P = 0, My = 0, Mz = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const y = -left + (i + 0.5) * dy, z = -b + (j + 0.5) * dz; if (top - y * ny - z * nz <= a && inR(rings[0], y, z) && !rings.slice(1).some(r => inR(r, y, z))) { P++; My += z; Mz += y; } }
  const k = 0.85 * s.col.fc * dy * dz; P *= k; My *= k; Mz *= k;
  for (const q of s.bars) { const d = top - q.y * ny - q.z * nz; let f = Math.max(-s.col.fy, Math.min(s.col.fy, 29e6 * 0.003 * (c - d) / c)); if (d <= a) f -= 0.85 * s.col.fc; P += f * q.A; My += f * q.A * q.z; Mz += f * q.A * q.y; } return [P, My, Mz];
}

describe('reinforced section', () => {
  it('rows: cover to the bar surface, depth to the centers, sizes and areas', () => {
    const s = make(tee(40, 30, 5, 14), { bars: ['bottom 3 #11 cover 2', 'top 5 #8 at 2.5', 'bottom 2 Ø20 mm at 200 mm', 'point 0 20 area 0.5'] }), zb = s.g.bottom, b = s.bars;
    expect(b.length).toBe(11); near(b[0].z + zb, 2.705); near(b[0].y, -7 + 2.705); near(b[2].y, 7 - 2.705); near(b[1].y + 1, 1); near(b[0].A, 1.56); near(40 - zb - b[3].z, 2.5); near(b[3].y, -15 + 2); near(b[8].z + zb, 200 / 25.4); near(b[8].A, Math.PI / 4 * (20 / 25.4) ** 2); near(b[10].A, 0.5); near(b[10].z + zb, 20);
  });
  it('bars around a rectangle and a circle are those of Column Check; 12 bars on a square go 4 to a side', () => {
    const key = (l: Bar[]) => l.map(q => `${q.y.toFixed(6)} ${q.z.toFixed(6)}`.replace(/-0\.000000/g, '0.000000')).sort().join('|'), at = (t: string, s: Section) => key(make(s, { bars: [t] }).bars);
    expect(at('around 3x4 #9 at 2.5', rect(16, 24))).toBe(key(rectBars(16, 24, 3, 4, 1, 2.5))); expect(at('around 3 × 4 #9 at 2.5', rect(16, 24))).toBe(at('around 3x4 #9 at 2.5', rect(16, 24))); expect(at('around 12 #9 at 2.5', rect(20, 20))).toBe(key(rectBars(20, 20, 4, 4, 1, 2.5))); expect(at('around 8 #10 at 2.635', secCircle(20 * IN))).toBe(key(ringBars(20, 8, 1.27, 2.635)));
  });
  it('a row is shared by the stems of a double tee and the webs of a box', () => {
    const d = make(secOutline('DT', doubleTeeOutline(24 * IN, 96 * IN, 2 * IN, 48 * IN, 5.75 * IN, 3.75 * IN)), { strands: ['2 x 0.5 at 3', '2 x 0.5 at 5'], fse: 150000 }); expect(d.strands.map(q => Math.round(q.y * 1e6) / 1e6)).toEqual([-24, 24, -24, 24]); near(d.strands[0].A, 0.153);
    const b = make(secRectHollow(30 * IN, 40 * IN, 6 * IN), { bars: ['bottom 4 #5 at 20'] }); expect(b.bars.map(q => q.y).sort((x, y) => x - y)[0]).toBeLessThan(-9); expect(() => make(secRectHollow(30 * IN, 40 * IN, 6 * IN), { bars: ['bottom 3 #5 at 20'] })).toThrow(/2 separate parts/);
  });
  it('gross properties: outlines and true circles', () => {
    const s = make(ell(), { bars: ellBars }), p = outlineProperties(s.section.shape!.outer, [s.section.shape!.inner!]); near(s.g.A, p.A / IN ** 2, 1e-9); near(s.g.Iy, p.Iy / IN ** 4, 1e-9); near(s.g.Iyz, p.Iyz / IN ** 4, 1e-9);
    const t = make(secTube(30 * IN, 5 * IN), { bars: ['around 10 #8 at 2.5'] }); near(t.g.A, Math.PI * (225 - 100), 1e-12); near(t.g.Iy, Math.PI / 4 * (15 ** 4 - 10 ** 4), 1e-12);
  });
  it('refuses what is missing or impossible, in plain words', () => {
    const r = rect(12, 20), bad = (o: Partial<RCInput>, re: RegExp, s: Section = r) => expect(() => make(s, o)).toThrow(re), b = { bars: ['bottom 3 #8 cover 2'] };
    bad({}, /no reinforcement/); bad({ bars: ['three bars'] }, /not understood.*bottom 4 #8/); bad({ bars: ['bottom 3 #12 cover 2'] }, /no bar #12/); bad({ bars: ['bottom 12 #11 cover 2'] }, /overlap|not fit/); bad({ bars: ['bottom 3 #8 at 25'] }, /no concrete/); bad({ bars: ['point 5.9 3 #8'] }, /not inside/); bad({ bars: ['around 7 #8 cover 2'] }, /evenly/); bad({ bars: ['bottom 3 #8 cover 50'] }, /concrete|fit/); bad({ bars: ['bottom 3 Ø25 cover 2'] }, /635 mm/);
    bad({ ...b, fc: 28 }, /Check the units/); bad({ ...b, fc: 28000 }, /2\.5 to 20 ksi/); bad({ ...b, fy: 420000 }, /Check the units/); bad({ ...b, lambda: 0.5 }, /λ/); bad({ strands: ['4 x 0.5 at 2'], fpu: 300000 }, /grade/); bad({ strands: ['4 x 0.55 at 2'] }, /strand size/); bad({ strands: ['4 x 0.5 at 2'], fse: 230000 }, /0\.80 fpu/); bad({ bars: ['around 8 #8 cover 2'] }, /re-entrant/, tee(40, 30, 5, 14));
    bad(b, /steel shape/, { ...r, name: 'W12x26' }); bad(b, /true shape/, { ...r, shape: { outer: r.shape!.outer, standIn: true } });
  });
});

describe('bending strength: published examples', () => {
  it('StructurePoint, "Strength of T Section (Investigation) 4.4.5", ACI 318-14: 9 #11 in three layers, 5 #8 at the top, block in the web', () => {
    // bf = 30, hf = 5, bw = 14, h = 40 in., f'c = 4 ksi: a = 7.27, c = 8.55 in., φ = 0.9, Mn = 2240.1 kip·ft.
    const s = make(tee(40, 30, 5, 14), { bars: ['bottom 3 #11 at 2.705 side 2', 'bottom 3 #11 at 5.115 side 2', 'bottom 3 #11 at 7.525 side 2', 'top 5 #8 at 2.5'] }), p = strengthAbout(s.col, UP); near(moment(p) / KFT, 2240.1, 5e-4); near(p.c, 8.55, 3e-3); near(0.85 * p.c, 7.27, 3e-3); near(p.epsT, 0.010, 0.01); expect(p.phi).toBe(0.9); expect(Math.abs(p.Mz)).toBeLessThan(1e-3);
  });
  it('StructurePoint, "Strength of T Section (Investigation) 4.4.1": 8 #8 at d = 25 in., block in the flange', () => {
    const s = make(tee(28.5, 78, 4.5, 13), { fc: 4500, bars: ['bottom 4 #8 at 2.5', 'bottom 4 #8 at 4.5'] }), p = strengthAbout(s.col, UP); near(moment(p) / KFT, 770, 1e-3); near(p.c, 1.53, 0.01); near(p.phi * moment(p) / KFT, 693, 1e-3);
  });
  it('strain compatibility with two layers of strand: J. Ramirez, Purdue CE 572, Example 24.4 (the curve of the PCI Design Handbook)', () => {
    // b = 12 in., f'c = 5 ksi; 2 strands at 20 in. without prestress, 4 at 22 in. with a strain of 0.0059: c = 5.6 in., 220 and 265 ksi, Mn = 365 kip·ft.
    const stress = strandStress(270000, 0), st = (d: number, A: number, e0: number): Strand => ({ y: 0, z: 12 - d, A, fse: 0, e0, Ep: 28.5e6, stress }), c: ColumnSection = { shape: 'rect', b: 12, h: 24, bars: [], strands: [st(20, 0.306, 0), st(22, 0.612, 0.0059)], fc: 5000, fy: 60000 }, p = neutralAxis(c, UP, 0);
    near(p.c, 5.6, 5e-3); near(stress(0.003 * (20 - p.c) / p.c) / 1000, 220, 6e-3); near(stress(0.0059 + 0.003 * (22 - p.c) / p.c) / 1000, 265, 2e-3); near(p.My / KFT, 365, 3e-3);
  });
  it('strand curves: continuous, with the stress of ASTM A416 (0.9 fpu at 1 %) in the lower bound, never above fpu', () => {
    const f = strandStress(270000, 0), g = strandStress(250000, 0), l = strandStress(270000, 1); near(f(0.0086), 245100, 1e-9); near(f(0.00861), 245100, 1e-2); near(g(0.0076), 216600, 1e-9); near(g(0.00761), 216600, 1e-2); near(l(0.01), 243000, 1e-3); near(l(0.001), 28500, 1e-3);
    for (const q of [f, g, l]) { let a = 0; for (let e = 0; e < 0.15; e += 1e-4) { const s = q(e); expect(s).toBeGreaterThanOrEqual(a - 1e-6); expect(s).toBeLessThanOrEqual(270000); a = s; } } expect(l(0.015)).toBeLessThan(f(0.015)); expect(() => strandStress(250000, 1)).toThrow(/Grade 270/);
  });
});

describe('bending strength against the older code and closed forms', () => {
  it('rectangular beams: the numbers of ACI 318 Beam Check, with and without compression steel', () => {
    for (const [n, fc, top] of [[3, 4000, 0], [4, 5000, 2], [6, 3000, 3], [2, 8000, 0]]) { const s = make(rect(14, 24), { fc, bars: [`bottom ${n} #8 at 2.5`, ...(top ? [`top ${top} #6 at 2.5`] : [])] }), r = checkBeam({ b: 14, h: 24, d: 21.5, As: n * 0.79, fc, fy: 60000, AsPrime: top * 0.44, dPrime: 2.5 }), p = strengthAbout(s.col, UP); near(moment(p), r.Mn, 1e-9); near(p.c, r.c, 1e-9); near(p.epsT, r.epsT, 1e-8); near(p.phi, r.phi, 1e-9); }
  });
  it('rectangular and round columns: every point of the older interaction curve, also for inclined axes', () => {
    const r = random(5), a: ColumnSection = { shape: 'rect', b: 16, h: 24, bars: rectBars(16, 24, 3, 4, 1, 2.5), fc: 5000, fy: 60000 }, b = make(rect(16, 24), { fc: 5000, bars: ['around 3x4 #9 at 2.5'] }).col, c: ColumnSection = { shape: 'circle', b: 0, h: 20, bars: ringBars(20, 8, 1.27, 2.635), fc: 5000, fy: 60000, spiral: true }, d = make(secCircle(20 * IN), { fc: 5000, spiral: true, bars: ['around 8 #10 at 2.635'] }).col;
    for (let i = 0; i < 40; i++) { const th = 2 * Math.PI * r(), x = 3 + 30 * r(); for (const [p, q] of [[strengthAt(a, th, x), strengthAt(b, th, x)], [strengthAt(c, th, x), strengthAt(d, th, x)]]) { near(q.Pn, p.Pn, 1e-9); expect(Math.hypot(q.My - p.My, q.Mz - p.Mz)).toBeLessThan(1e-3); near(q.phi, p.phi, 1e-9); } } near(axialLimits(b).Po, axialLimits(a).Po, 1e-12); near(axialLimits(d).phiPmax, axialLimits(c).phiPmax, 1e-12);
  });
  it('T-beams: teeStrength of the bridge rating, block in the flange and in the web', () => {
    const r = random(7); let web = 0; for (let i = 0; i < 20; i++) { const h = 24 + 24 * r(), b = 22 + 40 * r(), tf = 3 + 4 * r(), tw = 12 + 6 * r(), A = 2 + 18 * r(), s = make(tee(h, b, tf, tw), { bars: [`point 0 4 area ${A.toFixed(3)}`] }), q = teeStrength(s.bars[0].A, h - 4, b, tw, tf, 4, 60); if (q.et < 0.003) continue; const p = strengthAbout(s.col, UP); near(moment(p) / KFT, q.Mn, 1e-9); near(p.c, q.c, 1e-9); if (q.a > tf) web++; } expect(web).toBeGreaterThan(3);
  });
  it('prestressed girder with its deck: within 2 % of the LRFD formula in the bridge rating', () => {
    // A rectangular girder 16 x 36 in. and a deck of 7.5 in. of the same concrete, 12 strands.
    const b: GirderBridge = { kind: 'prestressed', spans: [60], spacing: 6, count: 6, width: 36, roadway: 33, skew: 0, deck: { t: 7.5, fc: 6, haunch: 0 }, dc1: 1, dc2: 0.1, dw: 0.1, condition: 1, prestressed: { A: 576, I: 16 * 36 ** 3 / 12, yb: 18, h: 36, bf: 16, bw: 16, fc: 6, Aps: 12 * 0.153, e: 15, eEnd: 15, fpu: 270, fpe: 160 } }, g = rateGirder(b, 'LRFR', [0.5]).points.find(q => q.check === 'bending')!.detail;
    const s = make(tee(43.5, 72, 7.5, 16), { fc: 6000, fse: 160000, strands: ['6 x 0.5 at 2', '6 x 0.5 at 4'] }), p = strengthAbout(s.col, UP); near(moment(p) / KFT, g.Mn, 0.02); expect(s.strands.reduce((t, q) => t + q.A, 0)).toBeCloseTo(g.Aps, 9);
  });
  it('any shape, any direction: equal to a section cut into a million cells', () => {
    const s = make(ell(), { bars: ellBars }); for (const [th, c] of [[0.4, 9], [2.1, 14], [3.9, 7], [5.3, 20]]) { const p = strengthAt(s.col, th, c), [P, My, Mz] = cells(s, th, c), F = 0.85 * 4000 * s.g.A; expect(Math.abs(p.Pn - P) / F).toBeLessThan(2e-3); expect(Math.abs(p.My - My) / (F * 30)).toBeLessThan(1e-3); expect(Math.abs(p.Mz - Mz) / (F * 30)).toBeLessThan(1e-3); }
  });
  it('a section without symmetry: the neutral axis turns until the other moment is zero', () => {
    const s = make(ell(), { bars: ellBars }); for (const w of [UP, -UP, 0, Math.PI]) for (const P of [0, 80000]) { const p = strengthAbout(s.col, w, P); near(Math.cos(Math.atan2(p.My, p.Mz) - w), 1, 1e-9); expect(Math.abs(p.phi * p.Pn - P)).toBeLessThan(1); } expect(Math.abs(strengthAbout(s.col, UP).theta - UP)).toBeGreaterThan(0.1);
  });
  it('symmetry, a turn by 90 degrees, and both faces', () => {
    const s = make(rect(14, 24), { bars: ['around 3x4 #8 at 2.5'] }), t = make(rect(24, 14), { bars: ['around 4x3 #8 at 2.5'] }), M = (x: RCSection, w: number) => moment(strengthAbout(x.col, w, 50000)); near(M(s, UP), M(s, -UP)); near(M(s, 0), M(s, Math.PI)); near(M(s, UP), M(t, 0)); near(M(s, 0), M(t, UP));
    const a = make(tee(40, 30, 5, 14), { bars: ['bottom 4 #9 at 3', 'top 3 #7 at 2.5'] }), o = teeOutline(40, 30, 5, 14), b = make(secOutline('T on its side', ring(o.map(q => [q[1], -q[0]]))), { bars: a.bars.map(q => `point ${q.z} ${(-q.y + 15).toFixed(9)} area ${q.A}`) }); near(M(a, UP), M(b, 0), 1e-7); near(M(a, -UP), M(b, Math.PI), 1e-7);
  });
  it('pure compression, pure tension and the balanced point by hand; with strands 22.4.2.3', () => {
    const s = make(tee(30, 30, 6, 12), { bars: ['bottom 4 #8 at 2.5', 'top 4 #8 at 2.5'] }), A = 30 * 6 + 24 * 12, l = axialLimits(s.col); near(l.Po, 3400 * (A - 6.32) + 60000 * 6.32, 1e-12); near(l.phiPt, 0.9 * 60000 * 6.32, 1e-12); const c = interactionCurve(s.col, UP, 20); near(c[0].Pn, l.Po, 1e-5); near(c[20].Pn, -60000 * 6.32, 1e-5);
    const d = 27.5, cb = d * 0.003 / (0.003 + 60 / 29000), a = 0.85 * cb, fs = Math.min(60000, 87000 * (cb - 2.5) / cb), P = 3400 * (30 * 6 + 12 * (a - 6)) + 3.16 * (fs - 3400) - 3.16 * 60000, p = strengthAt(s.col, UP, cb); near(p.Pn, P, 1e-9); near(p.epsT, 60 / 29000, 1e-9); near(p.phi, 0.65);
    const q = make(rect(16, 16), { fc: 6000, fse: 150000, strands: ['2 x 0.5 at 2.5', '2 x 0.5 at 13.5'] }); near(axialLimits(q.col).Po, 0.85 * 6000 * (256 - 0.612) - (150000 - 0.003 * 28.5e6) * 0.612, 1e-12);
  });
  it('more tension steel never lowers the nominal strength, nor the design strength while the section is tension-controlled', () => {
    let a = 0, b = 0; for (let A = 0.5; A < 16; A += 0.5) { const p = strengthAbout(make(tee(30, 30, 5, 12), { bars: [`point 0 3 area ${A}`] }).col, UP), M = moment(p); expect(M).toBeGreaterThan(a); if (p.phi === 0.9) expect(p.phi * M).toBeGreaterThan(b); a = M; b = p.phi * M; }
  });
  it('axial force: at the strength φPn equals Pu, and too much is refused', () => { const s = make(tee(30, 30, 6, 12), { bars: ['bottom 4 #8 at 2.5', 'top 4 #8 at 2.5'] }); for (const P of [-200000, 0, 300000, 700000]) { const p = strengthAbout(s.col, UP, P); expect(Math.abs(p.phi * p.Pn - P)).toBeLessThan(1); } expect(() => strengthAbout(s.col, UP, 3e6)).toThrow(/φPn,max/); expect(() => strengthAbout(s.col, UP, -5e5)).toThrow(/tension/); });
  it('minimum steel and 1.2 Mcr by hand', () => {
    const t = make(tee(28, 48, 6, 12), { bars: ['bottom 2 #8 at 2.5', 'top 6 #8 at 2.5'] }), m = (w: number, det = false, Mu = 0) => minimumSteel(t, w, strengthAbout(t.col, w), { Pu: 0, Mu, bw: 0, determinate: det }); near(m(UP).needed, 200 / 60000 * 12 * 25.5, 1e-9); near(m(-UP).needed, 200 / 60000 * 12 * 25.5, 1e-9); near(m(-UP, true).needed, 200 / 60000 * 24 * 25.5, 1e-9); expect(m(UP).ok).toBe(true);
    const w = make(tee(28, 48, 6, 12), { bars: ['bottom 1 #5 at 2.5'] }), p = strengthAbout(w.col, UP), q = (Mu: number) => minimumSteel(w, UP, p, { Pu: 0, Mu, bw: 0, determinate: false }); expect(q(0).ok).toBe(false); expect(q(0.7 * p.phi * moment(p)).waived).toBe(true); expect(q(0.8 * p.phi * moment(p)).ok).toBe(false);
    const s = make(rect(12, 24), { fc: 5000, fse: 160000, strands: ['4 x 0.5 at 3'] }), P = 0.612 * 160000, S = 12 * 24 ** 2 / 6, M = S * (7.5 * Math.sqrt(5000) + P / 288 + P * 9 / S); near(crackingMoment(s, UP).Mcr, M, 1e-12); near(crackingMoment(s, -UP).Mcr, S * (7.5 * Math.sqrt(5000) + P / 288 - P * 9 / S), 1e-9); near(minimumSteel(s, UP, strengthAbout(s.col, UP), { Pu: 0, Mu: 0, bw: 0, determinate: false }).needed, 1.2 * M, 1e-12);
  });
});

describe('axial force with bending about both axes', () => {
  it('StructurePoint, biaxial square column (ACI 318-19): c = 12.66 in., neutral axis at 30 degrees', () => {
    const s = make(rect(16, 16), { bars: ['around 8 #8 at 2.4'] }).col, p = strengthAt(s, Math.PI / 3, 12.66); near(p.Pn, 485540, 1e-3); near(p.My, 197.11 * KFT, 1e-3); near(p.Mz, 95.56 * KFT, 1e-3); near(capacity(s, p.phi * p.Pn, p.phi * p.My, p.phi * p.Mz).ratio, 1, 1e-8);
  });
  it('a demand on the surface has the ratio 1, and the ratio grows in proportion, for shapes without symmetry and with strands', () => {
    // The force of a bar jumps by 0.85 f'c As where the edge of the stress block passes it, so the surface has steps of less than 0.1 %.
    const a = make(ell(), { bars: ellBars }).col, b = make(tee(30, 30, 6, 12), { fc: 6000, fse: 150000, bars: ['top 4 #6 at 2.5'], strands: ['4 x 0.5 at 2.5', '4 x 0.5 at 4.5'] }).col; for (const s of [a, b]) for (const [th, c] of [[1.2, 10], [2.4, 8], [0.3, 12]]) { const p = strengthAt(s, th, c), q = (k: number) => capacity(s, k * p.phi * p.Pn, k * p.phi * p.My, k * p.phi * p.Mz); if (q(1).capped) continue; near(q(1).ratio, 1, 1e-3); near(q(0.5).ratio, 0.5, 1e-3); near(q(1.7).ratio, 1.7, 1e-3); }
  });
});

describe('steel that is not symmetric, under an axial force', () => {
  const s = () => make(tee(30, 48, 6, 14), { fc: 5000, bars: ['bottom 4 #8 cover 1.5', 'top 4 #6 cover 1.5'] });
  it('axial tension at the centroid of the concrete: less than all the steel, by hand', () => {
    // The moment about the centroid is zero only with some concrete compressed at the bottom face: depth c there, top bars at yield.
    const x = s(), zb = x.g.bottom, z1 = zb - 2, z2 = 30 - 1.875 - zb, T2 = 1.76 * 60, f = (c: number): [number, number] => { const a = 0.8 * c, C = 0.85 * 5 * 14 * a, F1 = 3.16 * (Math.max(-60, 87 * (c - 2) / c) - (a >= 2 ? 4.25 : 0)); return [C * (zb - a / 2) + F1 * z1 + T2 * z2, C + F1 - T2]; }; let lo = 0.1, hi = 6; for (let i = 0; i < 100; i++) { const m = (lo + hi) / 2; if (f(m)[0] < 0) lo = m; else hi = m; }
    const q = capacity(x.col, -1000, 0, 0); near(q.point.c, lo, 1e-6); near(q.phiPn / 1000, 0.9 * f(lo)[1], 1e-6); expect(-q.phiPn).toBeLessThan(0.6 * axialLimits(x.col).phiPt);
  });
  it('every demand: the ratio lies within the accuracy of the triangulated surface, which does not search for it', () => {
    const r = random(3), x = s().col, y = make(ell(), { bars: ellBars }).col; for (const c of [x, y]) { const est = strengthSurface(c, 72, 72), P0 = axialLimits(c).Po; for (let i = 0; i < 60; i++) { const P = (r() - 0.3) * 0.5 * P0, M = r() ** 2 * 0.1 * P0 * c.h, w = 2 * Math.PI * r(), a = capacity(c, P, M * Math.sin(w), M * Math.cos(w)).ratio, b = est(P, M * Math.sin(w), M * Math.cos(w)); expect(Math.abs(b / a - 1), `P ${P} M ${M} w ${w}: ${a} ${b}`).toBeLessThan(0.05); } }
  });
});

describe('cracked section', () => {
  it('rectangle with tension steel: the textbook quadratic', () => {
    const n = 29 / 3.625, s = make(rect(12, 20), { Ec: 3.625e6, bars: ['bottom 3 #8 at 2.5'] }), A = 2.37, d = 17.5, x = (-n * A + Math.sqrt((n * A) ** 2 + 2 * 12 * n * A * d)) / 12, M = 60 * KFT, I = 12 * x ** 3 / 3 + n * A * (d - x) ** 2, st = elasticState(s, 0, M, 0, true); near(st.c, x); near(-st.bars[0], M / (A * (d - x / 3))); near(st.fc, 2 * M / (12 * x * (d - x / 3))); near(st.Iy, I); near(crackedInertia(s, UP).Icr, I); expect(n).toBe(8);
  });
  it('T-section with the neutral axis in the web and compression steel, by hand', () => {
    const s = make(tee(30, 24, 4, 12), { Ec: 3.625e6, bars: ['bottom 4 #11 at 3', 'top 2 #8 at 2.5'] }), A = 6.24, B = 1.58, n = 8; // 12 x²/2 + 12·4 (x − 2) + 7 B (x − 2.5) = 8 A (27 − x)
    const q = 48 + 7 * B + n * A, x = (-q + Math.sqrt(q * q + 24 * (96 + 7 * B * 2.5 + n * A * 27))) / 12, I = 12 * x ** 3 / 3 + 12 * 64 / 12 + 48 * (x - 2) ** 2 + 7 * B * (x - 2.5) ** 2 + n * A * (27 - x) ** 2, M = 200 * KFT, st = elasticState(s, 0, M, 0, true); expect(x).toBeGreaterThan(4); near(st.c, x); near(crackedInertia(s, UP).Icr, I); near(-st.bars[0], n * M * (27 - x) / I); near(st.bars[4], n * M * (x - 2.5) / I);
  });
  it('prestressed rectangle: force and moment equilibrium of a hand solution by bisection', () => {
    const s = make(rect(12, 24), { fc: 6000, Ec: 4.5e6, fse: 150000, strands: ['6 x 0.5 at 3'], spacing: 1.5 }), A = 0.918, n = 28.5 / 4.5, P = A * 150000, e0 = 150000 / 28.5e6 + (P / 288 + P * 81 / 13824) / 4.5e6, M = 240 * KFT; near(s.strands[0].e0, e0, 1e-12);
    // For a depth x: C = b x fc/2, T = A Ep (e0 + (fc/Ec)(21 − x)/x) = C, and C (21 − x/3) = M.
    let lo = 1, hi = 24; for (let i = 0; i < 200; i++) { const x = (lo + hi) / 2, fc = 2 * M / (12 * x * (21 - x / 3)), T = A * 28.5e6 * (e0 + fc / 4.5e6 * (21 - x) / x); if (T > 6 * x * fc) lo = x; else hi = x; } const st = elasticState(s, 0, M, 0, true); near(st.c, lo, 1e-9); near(st.strands[0], A ? 2 * M / (12 * lo * (21 - lo / 3)) * 6 * lo / A : 0, 1e-9); near(st.dfps[0], n * st.fc * (21 - lo) / lo, 1e-9);
    const v = serviceCheck(s, 0, M, 0); expect(v.cracks).toBe(true); near(v.one!.Icr, crackedInertia(make(rect(12, 24), { Ec: 4.5e6, bars: [`point 0 3 area ${A * 28.5 / 29}`] }), UP).Icr, 1e-9);
  });
  it('without load the strands have the given effective stress', () => { const s = make(rect(12, 24), { fc: 6000, fse: 150000, strands: ['6 x 0.5 at 3'], spacing: 1.5 }), v = elasticState(s, 0, 0, 0, false); near(v.strands[0], 150000, 1e-3); });
  it('equal to the fiber section code with linear concrete, for an L-shape with a hole, axial force and bending about y', () => {
    const s = make(ell(), { Ec: 3.6e6, bars: ellBars }), P = 60000, f = fibersOf(s, { ec0: 0.002, e20: 0.005, residual: 0, tension: false, et: 0, hard: 0, cells: 160 }), PSI = LB / IN ** 2; f.mats[0] = { t: 'concrete', fc: 3.6e6 * PSI * 5, ec0: 10, fcu: 0, ecu: 20 };
    const r = momentCurvature(f, { N: -P * LB, angle: Math.PI, path: [0.002], dk: 0.0002 }), i = 10, M = r.M[i] / LB / IN, st = elasticState(s, P, M, 0, true); near(Math.max(...st.bars.map(x => -x)), r.es[i] * 29e6, 2e-3); near(st.fc, r.ec[i] * 3.6e6, 1e-2); near(-st.e0, r.e0[i], 3e-3);
  });
  it('full compression and full tension', () => {
    const s = make(rect(12, 20), { bars: ['bottom 2 #8 at 2.5', 'top 2 #8 at 2.5'] }), n = 29e6 / s.Ec, c = elasticState(s, 200000, 10000, 0, true); expect(c.c).toBe(Infinity); near(c.At, 240 + (n - 1) * 3.16, 1e-9); const t = elasticState(s, -50000, 0, 0, true); expect(t.c).toBe(0); near(-t.bars[0], 50000 / 3.16, 1e-9); const q = elasticState(make(rect(12, 20), { bars: ['bottom 2 #8 at 2.5'] }), -50000, -1e6, 0, true); near(-q.bars[0] * 1.58 - 6 * q.c * q.fc + 0, 50000, 1e-6);
  });
  it('a turn by 90 degrees and bending about both axes', () => { const a = make(rect(12, 20), { bars: ['around 3x4 #7 at 2.5'] }), b = make(rect(20, 12), { bars: ['around 4x3 #7 at 2.5'] }), p = elasticState(a, 20000, 6e5, 2e5, true), q = elasticState(b, 20000, 2e5, 6e5, true); near(p.fc, q.fc); near(Math.min(...p.bars), Math.min(...q.bars)); });
  it('effective moment of inertia and bar spacing of ACI 318-19', () => {
    near(effectiveInertia(2 / 3 * 100, 100, 1000, 400, false), 1000); near(effectiveInertia(1e9, 100, 1000, 400, false), 400, 1e-9); near(effectiveInertia(150, 100, 1000, 400, false), 400 / (1 - (100 / 225) ** 2 * 0.6)); near(effectiveInertia(150, 100, 1000, 400, true), (8 / 27) * 1000 + (19 / 27) * 400); expect(effectiveInertia(90, 100, 1000, 400, true)).toBe(1000);
    // Commentary R24.3.2: with 2 in. clear cover and fs = 40,000 psi the bars may be 10 in. apart.
    const s = make(rect(24, 20), { bars: ['bottom 3 #8 cover 2'] }), one = -elasticState(s, 0, 1e6, 0, true).bars[0], st = elasticState(s, 0, 1e6 * 40000 / one, 0, true), q = crackControl(s, st)!; near(q.fs, 40000); near(q.cc, 2); near(q.sMax, 10); near(q.s, 9.5); expect(q.ok).toBe(true);
  });
});

describe('moment–curvature', () => {
  const o = { P: 0, want: UP, kmax: 0, ec0: 0.002, e20: 0.005, residual: 0.2, ecu: 0.003, tension: true, et: 0.001, hard: 0, esu: 0.1, cells: 24 }, lbin = (x: number) => x / LB / IN;
  const T = () => make(tee(40, 30, 5, 14), { bars: ['bottom 3 #11 at 2.705 side 2', 'bottom 3 #11 at 5.115 side 2', 'top 5 #8 at 2.5'] });
  it('elastic stiffness, cracking and ultimate moment', () => {
    const s = T(), r = sectionCurvature(s, o), u = sectionCurvature(s, { ...o, kmax: 2e-7, cells: 40 }), E0 = 2 * 4000 / 0.002, v = elasticState({ ...s, Ec: E0 }, 0, 1, 0, false); near(lbin(u.ultimate.M) / (u.ultimate.k * IN), 1 / (v.a), 2e-3); near(lbin(r.peak.M), moment(strengthAbout(s.col, UP)), 0.02);
    // Brittle tension: the stiffness drops when the tension of the transformed section reaches the modulus of rupture.
    const Mcr = 7.5 * Math.sqrt(4000) / v.ft, b = sectionCurvature(s, { ...o, et: 1.25e-4, cells: 60 }), i = b.k.findIndex((k, j) => j > 2 && (b.M[j] - b.M[j - 1]) / (k - b.k[j - 1]) < 0.5 * b.EI); near(lbin(b.M[i - 1]), Mcr, 0.03);
  });
  it('without tension, the yield point is that of the cracked section with nearly linear concrete', () => {
    const s = make(tee(40, 60, 6, 14), { fc: 8000, bars: ['bottom 4 #8 at 3'] }), r = sectionCurvature(s, { ...o, tension: false, ec0: 0.003, e20: 0.006, ecu: 0.0035, cells: 60 }), E0 = 2 * 8000 / 0.003, st = (M: number) => elasticState({ ...s, Ec: E0 }, 0, M, 0, true), My = 1e6 * 60000 / -st(1e6).bars[0]; near(lbin(r.first!.M), My, 0.01); near(r.first!.k * IN, st(My).a, 0.03);
  });
  it('strands: the curve starts at the camber curvature with zero moment and ends near the ACI strength', () => {
    const s = make(rect(12, 24), { fc: 6000, fse: 150000, strands: ['4 x 0.5 at 3'] }), r = sectionCurvature(s, o), P = 0.612 * 150000, E0 = 2 * 6000 / 0.002; near(r.k0 * IN, -P * 9 / (E0 * 13824), 0.1); expect(Math.abs(r.M[0])).toBeLessThan(1e-6 * r.peak.M); near(lbin(r.peak.M), moment(strengthAbout(s.col, UP)), 0.02);
  });
  it('converges with finer fibers; symmetric sections give equal curves in both directions; axial force raises the moment of a lightly reinforced section', () => {
    const s = make(rect(12, 24), { bars: ['around 3x3 #8 at 2.5'] }), m = (cells: number, x = {}) => lbin(sectionCurvature(s, { ...o, cells, ...x }).peak.M), fine = m(80); expect(Math.abs(m(40) - fine)).toBeLessThanOrEqual(Math.abs(m(6) - fine) + 1e-9); near(m(20), fine, 5e-3); near(m(20, { want: -UP }), m(20), 1e-6); expect(m(20, { P: 100000 })).toBeGreaterThan(m(20)); near(m(20, { want: 0 }), m(20, { want: Math.PI }), 1e-6);
  });
  it('circles and tubes', () => { const s = make(secCircle(24 * IN), { bars: ['around 8 #8 at 2.5'] }); near(lbin(sectionCurvature(s, o).peak.M), moment(strengthAbout(s.col, UP)), 0.05); expect(sectionCurvature(make(secTube(30 * IN, 6 * IN), { bars: ['around 10 #8 at 3'] }), o).peak.M).toBeGreaterThan(0); });
});

describe('prestressed beam', () => {
  // 10 ft double tee, 32 in. deep, 2 in. flange, sand-lightweight: the properties of the PCI double tee 10LDT32, 12 half-inch strands, straight here.
  const dt = () => { const p = findPrecast('10DT32')!; return make(secOutline(p.name, ring(p.outline)), { fc: 5000, strands: ['4 x 0.5 at 3', '4 x 0.5 at 5', '4 x 0.5 at 7'], side: 0.5, spacing: 2 }); };
  const base: PrestressInput = { L: 720, w0: 50, wd: 8, wl: 25, fpj: 202500, fci: 3500, Eci: 0, RH: 70, VS: 0, Kcr: 2, zEnd: null, harp: 0.4, lump: 0, mult: [1.85, 1.8, 2.7, 2.45, 3] };
  it('losses: every term of the method of Zia and others by hand', () => {
    const s = dt(), r = prestressedBeam(s, base), A = s.g.A, I = s.g.Iy, e = s.g.bottom - 5, P = 1.836 * 202.5, Mg = 0.05 * 720 ** 2 / 8, f = 0.9 * (P / A + P * e * e / I) - Mg * e / I, Ec = 57 * Math.sqrt(5000), Eci = 57 * Math.sqrt(3500), ES = 28500 / Eci * f, CR = 2 * 28500 / Ec * (f - 0.008 * 720 ** 2 / 8 * e / I), SH = 8.2e-6 * 28500 * (1 - 0.06 * r.loss.VS) * 30, RE = 5 - 0.04 * (ES + CR + SH), l = r.loss;
    near(l.fcir, 1000 * f); near(l.ES, 1000 * ES); near(l.CR, 1000 * CR); near(l.SH, 1000 * SH); near(l.RE, 1000 * RE); near(l.fse, 202500 - 1000 * (ES + CR + SH + RE)); near(r.section.fse, l.fse); expect(A).toBeCloseTo(615, 0); expect(Math.abs(I - 59720) / 59720).toBeLessThan(2e-3); near(l.VS, A / (120 + 4 + 104.5 + 4 * Math.hypot(30, 1.5) + 9.5)); expect(l.total / 202500).toBeGreaterThan(0.1); expect(l.total / 202500).toBeLessThan(0.3);
  });
  it('the table of the relaxation factor C agrees with the formula of the PCI Design Handbook', () => { for (let r = 0.56; r <= 0.8; r += 0.01) expect(Math.abs(relaxationC(r) - r / 0.21 * (r / 0.9 - 0.55))).toBeLessThan(0.02); near(relaxationC(0.75), 1); near(relaxationC(0.7), 0.75); near(relaxationC(0.5), 0.5 / 4.25); });
  it('elastic shortening is that of the transformed section, without the factor 0.9', () => {
    // Exact: the strand shortens with the concrete beside it, P = A fpj/(1 + n A (1/Ac + e²/I)). The method takes 0.9 of the jacking force instead: here the exact factor is 0.94.
    const s = make(rect(12, 24), { fc: 5000, strands: ['6 x 0.5 at 4'], spacing: 1.5 }), r = prestressedBeam(s, { ...base, L: 480, w0: 0 }), n = 28.5e6 / r.Eci, k = 1 / 288 + 64 / 13824, exact = n * 0.918 * 202500 * k / (1 + n * 0.918 * k); near(r.loss.ES, exact, 0.06); near(1 / (1 + n * 0.918 * k), 0.94, 5e-3);
  });
  it('stresses at transfer and in service by hand, with the limits of 24.5', () => {
    const s = make(rect(12, 24), { fc: 6000, strands: ['6 x 0.5 at 4'], spacing: 1.5 }), r = prestressedBeam(s, { ...base, L: 480, w0: 25, wd: 10, wl: 40, fci: 4000, lump: 45000 }), A = 288, S = 1152, Pe = 0.918 * 157500, Mf = 75 * 480 ** 2 / 8, mid = r.checks.find(c => c.stage === 'service')!, end = r.checks[0], Pt = 0.918 * (202500 - r.loss.ES), Me = 25 * 25 * 455 / 2; near(mid.bottom, Pe / A + Pe * 8 / S - Mf / S); near(mid.top, Pe / A - Pe * 8 / S + Mf / S); near(end.top, Pt / A - Pt * 8 / S + Me / S); near(end.x, 25); near(end.comp, 2800); near(end.tens, 6 * Math.sqrt(4000)); near(r.checks[1].comp, 2400); near(r.checks[1].tens, 3 * Math.sqrt(4000)); near(mid.comp, 3600); near(r.checks.find(c => c.stage === 'sustained')!.comp, 2700);
    const k = (wl: number) => prestressedBeam(s, { ...base, L: 480, w0: 25, wd: 10, wl, fci: 4000, lump: 45000 }).klass; expect([20, 50, 90].map(k)).toEqual(['U', 'T', 'C']);
  });
  it('camber of straight and depressed strands: double integration of the curvature', () => {
    const s = dt(), yb = s.g.bottom; for (const [zEnd, harp] of [[null, 0.4], [14, 0.4], [12, 0.5], [10, 0.33]] as [number | null, number][]) { const r = prestressedBeam(s, { ...base, zEnd, harp }), P = 1.836 * (202500 - r.loss.ES), EI = r.Eci * s.g.Iy, n = 4000, h = 720 / n, e = (x: number) => { const a = zEnd === null ? yb - 5 : yb - zEnd, b = yb - 5; return a + (b - a) * Math.min(1, Math.min(x, 720 - x) / (harp * 720)); }; let d = 0, w = 0; for (let i = 0; i < n; i++) { const x = (i + 0.5) * h, v = Math.min(x, 720 - x) / 2; d += P * e(x) / EI * v * h; w += 50 * x * (720 - x) / 2 / EI * v * h; } near(r.camber.p, d, 1e-5); near(r.camber.w, w, 1e-5); near(r.camber.erection, 1.8 * d - 1.85 * w, 1e-4); near(r.camber.final, 2.45 * d - 2.7 * w - 3 * 5 * 8 * 720 ** 4 / (384 * s.Ec * s.g.Iy), 1e-4); }
  });
  it('live load deflection: gross section while uncracked, less stiff after', () => { const s = make(rect(12, 24), { fc: 6000, strands: ['6 x 0.5 at 4'], spacing: 1.5 }), d = (wl: number) => prestressedBeam(s, { ...base, L: 480, w0: 25, wd: 10, wl, fci: 4000, lump: 45000 }).camber; near(d(20).live, 5 * 20 * 480 ** 4 / (384 * s.Ec * 13824)); expect(d(90).Ie).toBeLessThan(13824); expect(d(90).Ie).toBeGreaterThan(d(90).Icr); });
  it('refuses wrong input', () => { const s = dt(), bad = (o: Partial<PrestressInput>, re: RegExp) => expect(() => prestressedBeam(s, { ...base, ...o })).toThrow(re); bad({ fpj: 230000 }, /0\.80 fpu/); bad({ fpj: 1400 }, /units/); bad({ fci: 6000 }, /f′c/); bad({ RH: 120 }, /humidity/); bad({ harp: 0.7 }, /hold-down/); bad({ L: 60 }, /transfer lengths/); bad({ zEnd: 40 }, /inside the section/); expect(() => prestressedBeam(make(rect(12, 24), { bars: ['bottom 2 #8 at 3'] }), base)).toThrow(/no strands/); expect(() => prestressedBeam(make(rect(12, 24), { strands: ['point 2 3 0.5'] }), base)).toThrow(/symmetric/); });
});

describe('composite steel beam', () => {
  const w21 = findShape('W21x50')!, base: CompositeInput = { Fy: 50, L: 540, left: 60, right: 60, tc: 4.5, hr: 3, wr: 6, across: true, fc: 4, wc: 145, ds: 0.75, Hs: 4.5, Fu: 65, n: 23, perRib: 1, strong: false, method: 'LRFD', Mu: 0, w: 1 / 12 };
  /** Any force between slab and steel, by a fractional number of studs of suitable strength. */
  const withForce = (V: number, o: Partial<CompositeInput> = {}) => { const q = compositeBeam(w21, { ...base, ...o, n: 1 }), n = Math.ceil(V / q.Qn), Fu = V / n / (q.Rg * q.Rp * q.Asa); return compositeBeam(w21, { ...base, ...o, n, Fu }); };
  it('AISC Design Examples V15.1, Example I.1: W21x50, 45 ft, 7 1/2 in. slab on 3 in. deck', () => {
    // ΣQn = 386 kips: a = 0.946 in., φMn = 769 kip·ft, live load (1.0 kip/ft) deflection 1.26 in.
    const r = withForce(386); near(r.sumQ, 386, 1e-9); near(r.a, 0.946, 1e-3); near(r.Mavail / 12, 769, 2e-3); near(r.defl, 1.26, 5e-3); expect(r.b).toBe(120); near(r.ILB, 2520, 5e-3); near(r.share, 0.525, 2e-3); near(withForce(386, { method: 'ASD' }).Mavail / 12, 512, 2e-3);
  });
  it('web and steel alone: AISC Example I.1 (W21x50: 237 kip, 158 kip, 413 kip·ft), G.1 (W24x62: 306 and 204 kip), F.1-1 to F.1-3 (W18x50: 379, 302 and 222 kip·ft)', () => {
    // https://help.trimble.com/doc/tekla-tedds/2026/ver_verification_example_composite_steel_beam_design_secondary_member_lrfd_asd and
    // https://www.aisc.org/globalassets/aisc/university-programs/teaching-aids/first-semester-design-examples---v16.0.pdf ; 302 and 222 kip·ft are those of Table 3-10 with Cb = 1.
    const r = compositeBeam(w21, { ...base, Vu: 100, wetMu: 3000 }), a = compositeBeam(w21, { ...base, method: 'ASD', Vu: 100 }); near(r.shear.avail, 237, 1e-3); near(a.shear.avail, 158, 1e-3); near(r.wet!.avail / 12, 413, 2e-3); near(r.ratioV!, 100 / r.shear.avail); near(r.ratio, 3000 / r.wet!.avail); expect(a.wet).toBeNull();
    const g = findShape('W24x62')!, w = findShape('W18x50')!, lb = (ft: number) => compositeBeam(w, { ...base, wetMu: 1, wetLb: 12 * ft }).wet!.avail / 12; near(compositeBeam(g, base).shear.avail, 306, 2e-3); near(compositeBeam(g, { ...base, method: 'ASD' }).shear.avail, 204, 2e-3); near(lb(0), 379, 1e-3); near(lb(11.7), 302, 1e-3); near(lb(17.5), 222, 4e-3); let m = Infinity; for (let L = 0; L < 45; L++) { expect(lb(L)).toBeLessThanOrEqual(m); m = lb(L); }
    expect(compositeBeam(w21, { ...base, Vu: 250 }).ok).toBe(false); expect(compositeBeam(w21, { ...base, wetMu: 6000 }).notes.join()).toMatch(/wet concrete/); expect(compositeBeam(w21, base).ok).toBe(true); expect(() => compositeBeam(w21, { ...base, wetMu: 1, wetLb: -1 })).toThrow(/unbraced/); expect(() => compositeBeam(w21, { ...base, hr: 0, tc: 7.5, wetMu: 4200 })).toThrow(/solid slab has no deck/); near(compositeBeam(w21, { ...base, hr: 0, tc: 7.5, wetMu: 4200, wetLb: 540 }).wet!.avail / 12, 45.9, 5e-3); expect(compositeBeam(w21, { ...base, across: false, perRib: 1, wetMu: 100 }).notes.join()).toMatch(/ribs run along/);
  });
  it('strength of a 3/4 in. stud: AISC Manual, 15th edition, Table 3-21', () => { const q = (o: Partial<CompositeInput>) => compositeBeam(w21, { ...base, ...o }).Qn; for (const [o, k] of [[{ hr: 0, Hs: 3.5 }, 21.5], [{ hr: 0, Hs: 3.5, fc: 3 }, 21.0], [{}, 17.2], [{ perRib: 2 }, 14.6], [{ strong: true }, 21.5], [{ strong: true, perRib: 2 }, 18.3], [{ strong: true, perRib: 3 }, 15.1]] as [Partial<CompositeInput>, number][]) near(q(o), k, 4e-3); });
  it('the steel alone has the tabulated plastic modulus', () => { for (const n of ['W21x50', 'W18x35', 'W24x55', 'W16x26', 'W14x90', 'W36x150']) { const s = findShape(n)!; near(compositeBeam(s, { ...base, n: 1 }).Mp / 50, s.Zx, 6e-3); } });
  it('full composite action: the plastic moment of the bridge rating, neutral axis in the slab and in the steel', () => {
    const plates = { bt: 8, tt: 0.5, D: 20, tw: 0.375, bb: 8, tb: 0.5 }, s = builtUpI(21, 8, 0.375, 0.5); for (const [half, tc] of [[60, 5], [15, 4], [6, 4]]) { const r = compositeBeam(s, { ...base, left: half, right: half, tc, hr: 0, Hs: 3, n: 400 }), m = plasticMoment(plates, 50, 2 * half, { t: tc, fc: 4, haunch: 0 }); near(r.Mn, m.Mp, 1e-6); expect(r.share).toBe(1); expect(r.pna > 0).toBe(m.Dp > tc); }
  });
  it('more studs give more strength and stiffness, up to full composite action', () => { let M = 0, I = 0; for (let n = 1; n < 60; n += 4) { const r = compositeBeam(w21, { ...base, n }); expect(r.Mn).toBeGreaterThanOrEqual(M); expect(r.ILB).toBeGreaterThanOrEqual(I); M = r.Mn; I = r.ILB; } const f = compositeBeam(w21, { ...base, n: 100 }); expect(f.governs).toBe('steel'); near(f.Mn, 50 * w21.A * (f.Y2 + w21.d / 2), 1e-12); });
  it('effective width and refusals', () => {
    near(compositeBeam(w21, { ...base, left: 200, right: 20 }).b, 67.5 + 20); const bad = (o: Partial<CompositeInput>, re: RegExp, s = w21) => expect(() => compositeBeam(s, { ...base, ...o })).toThrow(re); bad({ hr: 4 }, /3 in/); bad({ Hs: 4 }, /1 1\/2 in/); bad({ Hs: 7.4 }, /1\/2 in/); bad({ ds: 1 }, /3\/4 in/); bad({ tc: 1 }, /2 in/); bad({ n: 0 }, /number of studs/); bad({ fc: 28 }, /units/); bad({ Fy: 345 }, /units/); bad({}, /I-shape/, findShape('HSS8x4x1/4')!); bad({}, /too slender/, builtUpI(40, 10, 0.25, 0.5));
  });
});

describe('guards: nothing unsafe passes in silence', () => {
  const o = { P: 0, want: UP, kmax: 0, ec0: 0.002, e20: 0.005, residual: 0.2, ecu: 0.003, tension: true, et: 0.001, hard: 0, esu: 0.1, cells: 24 };
  it('steel that overlaps is refused, close steel and thin cover are named', () => {
    const row = 'bottom 4 #8 cover 1.5'; expect(() => make(tee(30, 48, 6, 14), { bars: [row, row] })).toThrow(/overlap/); expect(() => make(rect(14, 24), { strands: ['6 x 0.5 at 3', '6 x 0.5 at 3'] })).toThrow(/overlap/); expect(() => make(rect(14, 24), { strands: ['6 x 0.5 at 3'], spacing: 0.2 })).toThrow(/overlap/); expect(() => make(rect(14, 24), { bars: ['point 0 3 #8', 'point 0.2 3 #8'] })).toThrow(/overlap/); expect(() => make(rect(14, 24), { bars: ['point 0 3 #8'], strands: ['point 0.3 3 0.5'] })).toThrow(/overlap/);
    expect(make(tee(30, 48, 6, 14), { bars: [row, 'bottom 4 #8 cover 3.5'] }).notes).toEqual([]); expect(make(rect(14, 24), { bars: ['bottom 9 #8 cover 1.5'] }).notes.join()).toMatch(/clear distance between two bars is 0\.25 in.*25\.2\.1/); expect(make(rect(14, 24), { bars: ['bottom 2 #8 cover 0.1'] }).notes.join()).toMatch(/cover is only 0\.1 in/); expect(make(rect(14, 24), { strands: ['4 x 0.6 at 3'], spacing: 1.5 }).notes.join()).toMatch(/25\.2\.4/); expect(make(rect(14, 24), { bars: ['point 0 3 #8', 'point 1 3 #8'] }).notes.join()).toMatch(/bundled/);
  });
  it('a flange beyond 8 times its thickness and lightweight concrete without Ec are named', () => {
    const bars = ['bottom 4 #8 cover 1.5']; expect(make(tee(30, 14 + 2 * 48, 6, 14), { bars }).notes).toEqual([]); expect(make(tee(30, 14 + 2 * 51, 6, 14), { bars }).notes.join()).toMatch(/6\.3\.2\.1/); expect(make(rect(14, 24), { bars, lambda: 0.75 }).notes.join()).toMatch(/Give Ec/); expect(make(rect(14, 24), { bars, lambda: 0.75, Ec: 2.5e6 }).notes).toEqual([]); expect(make(secCircle(24 * IN), { bars: ['around 8 #8 cover 1.5'] }).notes).toEqual([]);
  });
  it('axial tension: strands count with fpy = 0.9 fpu at most, 22.4.3.1', () => {
    const s = make(rect(14, 24), { fc: 5000, fse: 160000, strands: ['4 x 0.5 at 3', '4 x 0.5 at 21'] }), limit = 0.9 * 0.9 * 270000 * 8 * 0.153; near(axialLimits(s.col).phiPt, limit); near(capacity(s.col, -280000, 0, 0).ratio, 280000 / limit); expect(capacity(s.col, -280000, 1000, 0).ratio).toBeGreaterThan(1); expect(() => strengthAbout(s.col, UP, -280000)).toThrow(/axial tension/);
  });
  it('sustained compression counts at the ends too: by hand at the transfer length', () => {
    const s = make(rect(12, 24), { fc: 5000, strands: ['4 x 0.6 at 3', '4 x 0.6 at 5', '4 x 0.6 at 16'] }), L = 480, w0 = 25, r = prestressedBeam(s, { L, w0, wd: 20, wl: 20, fpj: 202500, fci: 4900, Eci: 0, RH: 70, VS: 0, Kcr: 2, zEnd: null, harp: 0.4, lump: 0, mult: [1.85, 1.8, 2.7, 2.45, 3] }), P = 12 * 0.217 * r.loss.fse, e = 12 - 8, x = 30, M = 45 * x * (L - x) / 2, S = 12 * 24 ** 2 / 6, f = P / 288 + P * e / S - M / S, c = r.checks.find(q => q.stage === 'sustained' && /End/.test(q.where))!; near(c.bottom, f); expect(f).toBeGreaterThan(0.45 * 5000); expect(c.ok).toBe(false); expect(r.ok).toBe(false);
  });
  it('one bar: the width of the face counts, 24.3.3', () => {
    for (const [b, ok] of [[10, true], [24, false]] as [number, boolean][]) { const s = make(rect(b, 24), { bars: ['bottom 1 #8 cover 2'] }), one = -elasticState(s, 0, 1e6, 0, true).bars[0], q = crackControl(s, elasticState(s, 0, 1e6 * 36000 / one, 0, true))!; expect(q.single).toBe(true); near(q.s, b, 1e-4); expect(q.ok).toBe(ok); }
  });
  it('round sections: with one lowest bar the distance to the next bars counts', () => {
    const s = make(secCircle(48 * IN), { bars: ['point 0 2.705 #11', ...[60, 120, 180, 240, 300].map(d => `point ${(21.295 * Math.sin(d * Math.PI / 180)).toFixed(6)} ${(24 - 21.295 * Math.cos(d * Math.PI / 180)).toFixed(6)} #11`)] }), q = crackControl(s, elasticState(s, 0, 600 * 12000, 0, true))!; expect(q.single).toBe(false); near(q.s, 21.295, 1e-4); expect(q.ok).toBe(false);
  });
  it('ordinary sections give no false warning', () => {
    for (const d of ['8DT24', '10DT32']) { const p = findPrecast(d)!; expect(make(secOutline(p.name, ring(p.outline)), { fc: 5000, strands: ['4 x 0.5 at 3'], side: 0.5 }).notes, d).toEqual([]); } expect(make(rect(12, 24), { bars: [`point 0 3 #8`, `point ${1 + 25 / 25.4} 3 #8`] }).notes).toEqual([]);
  });
  it('moment–curvature ends when the edge of the concrete, or a strand with its prestrain, reaches its limit', () => {
    const s = make(tee(40, 30, 5, 14), { bars: ['bottom 3 #11 at 2.705 side 2', 'bottom 3 #11 at 5.115 side 2', 'top 5 #8 at 2.5'] }); for (const cells of [12, 24, 60]) { const r = sectionCurvature(s, { ...o, cells }), i = r.k.length - 1; near(r.ec[i], 0.003, 1e-3); near(r.k[i] * s.g.top * IN - r.e0[i], 0.003, 1e-3); } near(sectionCurvature(s, { ...o, cells: 12 }).ultimate.k, sectionCurvature(s, { ...o, cells: 60 }).ultimate.k, 0.01);
    const p = make(tee(30, 48, 6, 14), { fc: 6000, fse: 160000, strands: ['4 x 0.5 at 3'] }), r = sectionCurvature(p, { ...o, ecu: 0.02, e20: 0.05 }); near(r.es[r.es.length - 1], 0.035, 1e-3); expect(r.ultimate.why).toMatch(/A416/);
  });
});
