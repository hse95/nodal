/** Slender Column (ACI 318-19, 6.6.4): StructurePoint examples, Column Check, hand calculations, limits, both unit systems. */
import { describe, it, expect } from 'vitest';
import '../src/components';
import { Engine, registry } from '../src/core/graph';
import { GB } from '../src/examples';
import { Section, secCircle, secRect } from '../src/fe/model';
import { secOutline, teeOutline } from '../src/fe/outline';
import { axialLimits, capacity } from '../src/design/column';
import { buildSection, RCInput, RCSection, strengthAbout } from '../src/design/section';
import { slenderColumn, SlenderColumnInput } from '../src/design/slender';
import type { TableValue } from '../src/core/types';

const IN = 0.0254, KFT = 12000;
const near = (got: number, ref: number, tol = 1e-9) => expect(Math.abs(got - ref) / Math.max(Math.abs(ref), 1e-300), `computed ${got}, reference ${ref}`).toBeLessThanOrEqual(tol);
const make = (section: Section, o: Partial<RCInput> = {}): RCSection => buildSection({ section, fc: 4000, fy: 60000, bars: [], strands: [], side: 1.5, spacing: 2, fpu: 270000, fse: 0, curve: 0, spiral: false, Ec: 0, lambda: 1, f: 1, fa: 1, ...o });
const rect = (b: number, h: number) => secRect(b * IN, h * IN), ring = (p: number[][]) => p.map(q => [q[0] * IN, q[1] * IN]);
const col = (s: RCSection, o: Partial<SlenderColumnInput> = {}) => slenderColumn(s, { lu: [144, 144], k: [1, 1], kSway: null, Pu: 0, My: [0, 0], Mz: [0, 0], MyS: [0, 0], MzS: [0, 0], betaDns: 0.6, stiffness: 'b', transverse: false, sway: false, Q: null, sumPu: null, sumPc: null, ...o });

describe('moment magnification: StructurePoint examples, ACI 318-19', () => {
  it('sway frame, exterior column 22 x 22 in. (PCA Notes): δs = 1.378, Pc = 11,120 kip, Mc = 173.2 kip·ft, 1.32 times the first-order moment', () => {
    // https://structurepoint.org/publication/pdf/Slenderness-Effects-for-Concrete-Columns-in-Sway-Frame-Moment-Magnification-Method-ACI-318-19.pdf, load combination 4:
    // 8 #8, f'c = 6 ksi, lu = 13.33 ft, k = 0.690 and 1.693, Pu = 722 kip, βdns = 1, ΣPu = 21,906 and ΣPc = 106,474.52 kip; top 41.80 + δs 13.70, bottom 21.10 + δs 110.40 kip·ft in double curvature.
    const s = make(rect(22, 22), { fc: 6000, bars: ['around 8 #8 at 2.375'] }), r = col(s, { lu: [160, 160], k: [0.69, 0.69], kSway: [1.693, 1.693], Pu: 722000, My: [41.8 * KFT, -21.1 * KFT], MyS: [13.7 * KFT, -110.4 * KFT], betaDns: 1, sway: true, sumPu: [21906000, 21906000], sumPc: [106474520, 106474520] }), q = r.y;
    near(q.s.Ise, 352.6, 1e-3); near(q.s.Ig, 19521, 1e-4); near(q.s.klr, 42.65, 1e-3); expect(q.s.limit).toBe(22); near(q.ds, 1.378, 1e-3); near(q.s.EI, 13.7e9, 3e-3); near(q.s.Pc, 11119570, 1e-3); near(Math.abs(q.M1) / KFT, 60.68, 1e-3); near(Math.abs(q.M2) / KFT, 173.23, 1e-3); near(q.s.Cm, 0.46, 1e-3); expect(q.s.delta).toBe(1); near(q.s.M2min / KFT, 75.81, 1e-3); near(q.Mc / KFT, 173.23, 1e-3); near(q.growth, 173.23 / 131.5, 1e-3);
    const p = strengthAbout(s.col, Math.PI / 2, 722000); near(p.phi * Math.hypot(p.My, p.Mz) / KFT, 474.1, 3e-3); near(p.c, 12.75, 3e-3); expect(r.ok, r.fails.join()).toBe(true); near(r.rho, 6.32 / 484);
  });
  it('sway frame, column 18 x 18 in. (Wight): δs = 1.06, Pc = 3331 kip, Cm = 0.239, Mc = 107.1 kip·ft', () => {
    // https://structurepoint.org/publication/pdf/Slender-Concrete-Column-Design-in-Sway-Frames-Moment-Magnification-Method-ACI-318-19.pdf, load combination 6: 8 #6, lu = 15.5 ft, k = 0.656 and 1.282, Pu = 381.8 kip, ΣPu = 2031, ΣPc = 49,977 kip, βdns = 0.90.
    const s = make(rect(18, 18), { bars: ['around 8 #6 at 2.5'] }), r = col(s, { lu: [186, 186], k: [0.656, 0.656], kSway: [1.282, 1.282], Pu: 381800, My: [96.6 * KFT, -107.1 * KFT], betaDns: 343.2 / 381.8, sway: true, sumPu: [2031000, 2031000], sumPc: [49977000, 49977000] }).y; near(r.ds, 1.06, 3e-3); near(r.s.klr, 45.9, 1e-3); near(r.s.Ise, 111.5, 1e-3); near(r.s.EI, 5.02e9, 2e-3); near(r.s.Pc, 3331000, 2e-3);
    // The moments of the example are those with δs already; here they stand for the sum.
    near(0.6 - 0.4 * 96.6 / 107.1, 0.239, 2e-3); near(r.s.Cm, 0.239, 2e-3); near(r.s.M2min / KFT, 36.3, 2e-3); near(r.Mc / KFT, 107.1, 1e-3);
  });
  it('nonsway frame, column 17 x 17 in. (Pincheira): (EI)eff = 10.56e6 kip·in², Pc = 7871 kip, klu/r = 23.45 below the limit of 34, Mc = 105 kip·ft', () => {
    // https://structurepoint.org/publication/pdf/Slenderness-Concrete-Columns-Non-Sway-Frame-Moment-Magnification-ACI-318-19-v10.pdf : 10 #9 on two sides with Ise = 360 in⁴, f'c = 3 ksi, k = 0.959, Pu = 525 kip, βdns = 0.40, moments 105 and 0 kip·ft. (klu/r and Pc give lu = 10 ft.)
    const d = 8.5 - 6, s = make(rect(17, 17), { fc: 3000, bars: [`bottom 5 #9 at ${d}`, `top 5 #9 at ${d}`] }), r = col(s, { lu: [120, 120], k: [0.959, 0.959], Pu: 525000, My: [105 * KFT, 0], betaDns: 0.4 }).y; near(r.s.Ise, 360); near(r.s.EI, 10.56e9, 2e-3); near(r.s.Pc, 7871000, 2e-3); near(r.s.klr, 23.45, 1e-3); near(r.s.limit, 34); expect(r.s.slender).toBe(false); near(r.Mc, 105 * KFT); near(r.s.M2min / KFT, 48.56, 1e-3);
  });
});

describe('moment magnification by hand and against Column Check', () => {
  const s = make(rect(14, 20), { fc: 5000, bars: ['around 3x4 #8 at 2.5'] }), Ec = 57000 * Math.sqrt(5000), Ig = 14 * 20 ** 3 / 12;
  it('single curvature with equal moments: two values of the same sign; the three stiffnesses', () => {
    const Ise = 6 * 0.79 * 7.5 ** 2 + 4 * 0.79 * 2.5 ** 2, M = 90 * KFT, P = 300000, lu = 200, EI = { a: 0.4 * Ec * Ig, b: 0.2 * Ec * Ig + 29e6 * Ise, c: 0 }, A = 7.9, Po = 4250 * (280 - A) + 60000 * A, Mm = Math.max(M, P * 1.2); EI.c = Ec * Ig * Math.min(0.875, Math.max(0.35, (0.8 + 25 * A / 280) * (1 - Mm / (P * 20) - 0.5 * P / Po)));
    for (const k of ['a', 'b', 'c'] as const) { const r = col(s, { lu: [lu, 1], Pu: P, My: [M, M], stiffness: k }).y, Pc = Math.PI ** 2 * EI[k] / 1.6 / lu ** 2; near(r.s.Pc, Pc); expect(r.s.Cm).toBe(1); near(r.s.limit, 22); near(r.s.delta, 1 / (1 - P / (0.75 * Pc))); near(r.Mc, M * r.s.delta); near(r.growth, r.s.delta); }
    near(col(s, { lu: [lu, 1], Pu: P, My: [M, -M] }).y.s.limit, 40); near(col(s, { lu: [lu, 1], Pu: P, My: [M, M], transverse: true }).y.s.Cm, 1);
  });
  it('the minimum moment about one axis at a time; without moments both directions are tried', () => { const r = col(s, { lu: [200, 200], Pu: 300000 }); near(r.y.Mc, r.y.s.delta * 300000 * 1.2); near(r.z.Mc, r.z.s.delta * 300000 * (0.6 + 0.42)); expect(r.Muy === 0 || r.Muz === 0).toBe(true); near(r.ratio, Math.max(capacity(s.col, 300000, r.y.Mc, 0).ratio, capacity(s.col, 300000, 0, r.z.Mc).ratio)); });
  it('a T-section: the weaker direction of an end moment of the other sign is checked too', () => { const t = make(secOutline('T', teeOutline(24 * IN, 30 * IN, 6 * IN, 12 * IN)), { fc: 5000, bars: ['bottom 4 #8 at 2.5', 'top 6 #8 at 2.5'] }), o = { lu: [60, 60] as [number, number], Pu: 100000 }, r = col(t, { ...o, My: [200 * KFT, -190 * KFT] }); near(r.ratio, Math.max(capacity(t.col, 100000, 200 * KFT, 0).ratio, capacity(t.col, 100000, -190 * KFT, 0).ratio)); });
  it('round sections and tension', () => { const c = make(secCircle(20 * IN), { bars: ['around 8 #9 at 2.5'] }), r = col(c, { lu: [180, 180], Pu: 300000, My: [80 * KFT, 80 * KFT] }); near(r.y.s.Ig, Math.PI * 1e4 / 4, 1e-9); near(r.y.s.r, 5, 1e-9); const t = col(c, { lu: [400, 400], Pu: -50000, My: [20 * KFT, 20 * KFT] }); expect(t.y.s.slender).toBe(false); near(t.y.Mc, 20 * KFT); });
  it('longer, more load, more sustained load: never less moment; no step where the limit does not matter', () => { let a = 0; for (let l = 60; l <= 300; l += 20) { const r = col(s, { lu: [l, l], Pu: 250000, My: [80 * KFT, 80 * KFT] }).y; expect(r.Mc).toBeGreaterThanOrEqual(a - 1e-6); a = r.Mc; } a = 0; for (let P = 0; P <= 500000; P += 50000) { const r = col(s, { lu: [220, 220], Pu: P, My: [80 * KFT, 80 * KFT] }).y; expect(r.Mc).toBeGreaterThanOrEqual(a - 1e-6); a = r.Mc; } expect(col(s, { lu: [220, 1], Pu: 3e5, My: [1e6, 1e6], betaDns: 0.9 }).y.Mc).toBeGreaterThan(col(s, { lu: [220, 1], Pu: 3e5, My: [1e6, 1e6], betaDns: 0.3 }).y.Mc); });
  it('more than 1.4 times the first-order moment is not accepted (6.2.5.3); steel outside 1 % to 8 %', () => { const r = col(s, { lu: [260, 1], Pu: 330000, My: [40 * KFT, 40 * KFT] }); expect(r.y.growth).toBeGreaterThan(1.4); expect(r.ratio).toBeLessThan(1); expect(r.ok).toBe(false); expect(r.fails.join()).toMatch(/6\.2\.5\.3/); expect(col(make(rect(20, 20), { bars: ['around 4 #6 at 2.5'] }), { Pu: 1000 }).fails.join()).toMatch(/10\.6\.1\.1/); });
  it('sway: δs from Q and from the loads, the larger one; stops at instability', () => {
    const o = { sway: true, kSway: [1.5, 1.5] as [number, number], Pu: 200000, My: [20 * KFT, -10 * KFT] as [number, number], MyS: [60 * KFT, -80 * KFT] as [number, number] }, q = col(s, { ...o, Q: [0.2, 0.2] }).y; near(q.ds, 1.25); near(q.M[0], 95 * KFT); near(q.M[1], -110 * KFT); near(q.growth, 110 / 90); near(col(s, { ...o, Q: [0.05, 0.05], sumPu: [1e6, 1e6], sumPc: [5e6, 5e6] }).y.ds, 1 / (1 - 1 / 3.75)); near(col(s, { ...o, Q: [0.3, 0.3], sumPu: [1e6, 1e6], sumPc: [2e7, 2e7] }).y.ds, 1 / 0.7);
    for (const [x, re] of [[{}, /stability index Q/], [{ Q: [0.4, 0.4] }, /more than 1\.5/], [{ sumPu: [4e6, 4e6], sumPc: [5e6, 5e6] }, /unstable/], [{ Q: [0.1, 0.1], kSway: null }, /k Sway/]] as [Partial<SlenderColumnInput>, RegExp][]) expect(() => col(s, { ...o, ...x })).toThrow(re); expect(() => col(s, { MyS: [1, 1] })).toThrow(/Sway is off/); expect(col(s, { Q: [0.1, 0.1] }).notes.join()).toMatch(/sway frame/);
  });
  it('refuses what the method does not cover', () => { expect(() => col(s, { lu: [500, 500], Pu: 900000, My: [1e5, 1e5] })).toThrow(/buckles/); const ell = make(secOutline('L', ring([[0, 0], [24, 0], [24, 10], [10, 10], [10, 30], [0, 30]])), { bars: ['bottom 3 #8 at 2.5', 'top 2 #8 at 2.5'] }); expect(() => col(ell, { Pu: 1e5 })).toThrow(/principal/); expect(() => col(s, { k: [1.2, 1.2] })).toThrow(/k Sway/); expect(() => col(make(rect(12, 24), { fse: 160000, bars: ['bottom 2 #6 at 2.5'], strands: ['2 x 0.5 unbonded at 4'], spanRatio: 10 }), { Pu: 1e5 })).toThrow(/unbonded/); });
});

describe('component Slender Column', () => {
  it('the numbers of Column Check for a rectangular column, about both axes; SI and US give the same', async () => {
    const run = async (us: boolean) => { const L = us ? 1 : 25.4, S = us ? 1 : 6.8947572931783, F = us ? 1 : 4.4482216152605, M = us ? 1 : 1.3558179483314, l = us ? 1 : 0.3048, g = new GB('t', '', us ? 'US' : 'SI'); g.n('s', 'fe.sec.rect', 0, 0, { consts: { Width: 14 * L, Depth: 20 * L } }); g.n('rc', 'fe.rc.section', 1, 0, { consts: { fc: 5 * S, fy: 60 * S, Bars: ['around 3x4 #8 at 2.5 in'] } }); g.w('s', 'rc', 'Section'); g.n('x', 'fe.rc.slender', 2, 0, { consts: { Pu: 300 * F, Length: [15 * l], My: [45 * M, 90 * M], Mz: [20 * M, 40 * M] } }); g.w('rc', 'x', 'Section');
      g.n('c', 'fe.check.column', 2, 6, { consts: { b: 14 * L, h: 20 * L, 'Bars Y': 3, 'Bars Z': 4, 'Bar Area': us ? 0.79 : 0.79 * 6.4516, Cover: 2.5 * L, fc: 5 * S, fy: 60 * S, Pu: 300 * F, My: 90 * M, Mz: 40 * M, Lu: 15 * l, k: 1, Curvature: -0.5, Beta: 0.6 } }); const e = new Engine(); await e.run(g.p); return { o: (k: string, t: string, n: string) => e.outputs(g.ids[k])[registry.get(t)!.outputs.findIndex(q => q.name === n)], st: (k: string) => e.status(g.ids[k]) }; };
    const a = await run(true), b = await run(false), T = 'fe.rc.slender'; for (const k of ['x', 'c']) expect(a.st(k).state, a.st(k).messages.join()).not.toBe('error'); const r = a.o('x', T, 'Ratio').first() as number; near(r, a.o('c', 'fe.check.column', 'Ratio').first() as number, 1e-6); near(b.o('x', T, 'Ratio').first() as number, r, 1e-7); near(b.o('x', T, 'Mcy').first() as number, (a.o('x', T, 'Mcy').first() as number) * 1.3558179483314, 1e-7); expect(a.o('x', T, 'Magnifier').allItems().length).toBe(2); expect(Math.max(...(a.o('x', T, 'Magnifier').allItems() as number[]))).toBeGreaterThan(1.05);
    const t = JSON.stringify((a.o('x', T, 'Report').first() as TableValue).rows); for (const q of ['6.6.4.4.4(b)', '6.2.5.3', '6.6.4.5.2', '22.4.2', 'delta_{ns}']) expect(t).toContain(q); expect(t).not.toMatch(/NaN|undefined|Infinity/); expect(axialLimits(make(rect(14, 20), { fc: 5000, bars: ['around 3x4 #8 at 2.5'] }).col).phiPmax).toBeGreaterThan(300000);
  });
});

describe('guards from the independent review', () => { it('Q and the sums of the story that contradict each other do not pass', () => {
  const s = make(rect(16, 16), { bars: ['around 8 #8 at 2.5'] }), two = (x: number): [number, number] => [x, x], f = (q: number | null, p = 1000000) => col(s, { Pu: 200000, sway: true, kSway: two(1.5), MyS: two(600000), Q: q === null ? null : two(q), sumPu: two(p), sumPc: two(10000000) });
  expect(f(null).ok).toBe(true); for (const q of [0.34, 0.6, 0.95]) { const r = f(q); expect(r.ok, `Q ${q}`).toBe(false); expect(r.fails.join()).toMatch(/one of them is wrong/); } expect(f(0.12).fails).toEqual([]); expect(f(0.3).notes.join()).toMatch(/Check the inputs/); expect(f(0.3).y.ds).toBeCloseTo(1 / 0.7, 9);
}); });

