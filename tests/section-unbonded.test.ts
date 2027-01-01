/** Unbonded tendons in Reinforced Section and in everything that is connected to it: against a published table, hand calculations and the code for axial force. */
import { describe, it, expect } from 'vitest';
import '../src/components';
import { Engine, registry } from '../src/core/graph';
import { GB } from '../src/examples';
import { Section, secRect } from '../src/fe/model';
import { secOutline, teeOutline } from '../src/fe/outline';
import { strengthAt, unbondedStress } from '../src/design/column';
import { buildSection, crackingMoment, minimumSteel, RCInput, RCSection, strengthAbout } from '../src/design/section';
import { crackControl, crackedInertia, elasticState, serviceCheck } from '../src/design/cracked';
import type { TableValue } from '../src/core/types';

const IN = 0.0254, KFT = 12000, UP = Math.PI / 2;
const near = (got: number, ref: number, tol = 1e-9) => expect(Math.abs(got - ref) / Math.max(Math.abs(ref), 1e-300), `computed ${got}, reference ${ref}`).toBeLessThanOrEqual(tol);
const make = (section: Section, o: Partial<RCInput> = {}): RCSection => buildSection({ section, fc: 5000, fy: 60000, bars: [], strands: [], side: 1.5, spacing: 2, fpu: 270000, fse: 160000, curve: 0, spiral: false, Ec: 0, lambda: 1, f: 1, fa: 1, spanRatio: 20, ...o });
const rect = (b: number, h: number) => secRect(b * IN, h * IN), tee = (h: number, b: number, tf: number, tw: number) => secOutline('T', teeOutline(h * IN, b * IN, tf * IN, tw * IN)), moment = (p: { My: number; Mz: number }) => Math.hypot(p.My, p.Mz);

describe('stress of unbonded tendons at the bending strength', () => {
  it('twelve beams of 300 x 200 mm with one or two 15.7 mm tendons: the increments of the ACI equation in the paper', () => {
    // "An Experimental Investigation of Twelve Concrete Beams Post-Tensioned with Unbonded Tendons", https://pmc.ncbi.nlm.nih.gov/articles/PMC12472018/
    // f'c = 66.8 MPa, 151 mm² a tendon, ρp = 0.32 and 0.63 % (dp = 159 mm), fpe about 1120 MPa. Increments: 281 and 176 MPa for 3.6 m (L/h = 18), 140 and 105 MPa for 8.4 m (L/h = 42).
    // The paper uses the SI form with 70 MPa for 10,000 psi = 69 MPa, so 1 % is allowed.
    const MPA = 145.0377, get = (n: number, ratio: number) => { const s = make(rect(300 / 25.4, 200 / 25.4), { fc: 66.8 * MPA, fse: 1120 * MPA, side: 0.5, spanRatio: ratio, bars: ['bottom 2 Ø12 mm at 30 mm'], strands: [`${n} x area ${151 / 645.16} unbonded at 41 mm`] }), q = unbondedStress(s.col, UP, 2)!; near(q.rho, n * 151 / (300 * 159), 1e-6); return (q.fps - 1120 * MPA) / MPA; };
    near(get(1, 18), 281, 0.01); near(get(2, 18), 176, 0.01); near(get(1, 42), 140, 0.01); near(get(2, 42), 105, 0.01);
  });
  it('the three limits by hand, at 35 and above, and never more than fpy', () => {
    const q = (o: Partial<RCInput>) => unbondedStress(make(rect(12, 24), { bars: ['bottom 2 #6 at 2.5'], ...o }).col, UP, 4)!, A2 = 2 * 0.153, a = q({ strands: ['2 x 0.5 unbonded at 4'] }); near(a.rho, A2 / (12 * 20)); near(a.fps, 160000 + 10000 + 5000 / (100 * A2 / 240)); near(q({ strands: ['2 x 0.5 unbonded at 4'], spanRatio: 35 }).fps, a.fps); near(q({ strands: ['2 x 0.5 unbonded at 4'], spanRatio: 35.1 }).fps, 160000 + 10000 + 5000 / (300 * A2 / 240));
    near(q({ strands: ['1 x 0.5 unbonded at 4'] }).fps, 220000); near(q({ strands: ['1 x 0.5 unbonded at 4'], spanRatio: 40 }).fps, 190000); near(q({ strands: ['1 x 0.5 unbonded at 4'], fse: 200000 }).fps, 243000);
  });
});

describe('bending strength with unbonded tendons', () => {
  const s = make(rect(12, 24), { bars: ['bottom 2 #6 at 2.5'], strands: ['4 x 0.5 unbonded at 4'] });
  it('rectangle by hand: a, c, Mn and φ from the bars', () => {
    // ρp = 0.612/(12·20) = 0.00255: fps = 160 + 10 + 5/(100·0.00255) = 189.6 ksi. T = 0.612·189.6 + 0.88·60 = 168.8 kip, a = T/(0.85·5·12) = 3.311 in.
    const fps = 170 + 5 / (100 * 0.612 / 240), T1 = 0.612 * fps, T2 = 0.88 * 60, a = (T1 + T2) / (0.85 * 5 * 12), M = T1 * (20 - a / 2) + T2 * (21.5 - a / 2), p = strengthAbout(s.col, UP); near(fps, 189.6, 1e-3); near(a, 3.311, 1e-3); near(moment(p) / 1000, M, 1e-6); near(p.c, a / 0.8, 1e-6); near(p.epsT, 0.003 * (21.5 - a / 0.8) / (a / 0.8), 1e-6); expect(p.phi).toBe(0.9); near(M / 12, 264.7, 1e-4); // 116.0·(20 − 1.656) + 52.8·(21.5 − 1.656) = 3176 kip·in
  });
  it('less than the same strands bonded; more than the bars alone; longer spans are not stronger', () => { const M = (o: Partial<RCInput>) => moment(strengthAbout(make(rect(12, 24), { bars: ['bottom 2 #6 at 2.5'], ...o }).col, UP)), u = M({ strands: ['4 x 0.5 unbonded at 4'] }); expect(u).toBeLessThan(M({ strands: ['4 x 0.5 at 4'] })); expect(u).toBeGreaterThan(M({})); expect(M({ strands: ['4 x 0.5 unbonded at 4'], spanRatio: 40 })).toBeLessThan(u); });
  it('T-section with the block in the web: b is the mean width, on the safe side of the flange width', () => { const t = make(tee(30, 24, 3, 12), { bars: ['bottom 4 #9 at 2.5'], strands: ['6 x 0.5 unbonded at 5'], spacing: 1.5 }), p = strengthAbout(t.col, UP), q = unbondedStress(t.col, UP, p.c)!, a = 0.8 * p.c; expect(a).toBeGreaterThan(3); near(q.b, (24 * 3 + 12 * (a - 3)) / a); expect(q.fps).toBeLessThan(170000 + 5000 * 24 * 25 / (100 * 0.918)); near(0.85 * 5000 * (72 + 12 * (a - 3)), 0.918 * q.fps + 4 * 60000, 1e-6); });
  it('for the opposite moment the tendons near the compressed face keep fse', () => { const t = make(rect(12, 24), { bars: ['bottom 2 #6 at 2.5', 'top 3 #8 at 2.5'], strands: ['2 x 0.5 unbonded at 4'] }), p = strengthAt(t.col, -UP, 4), a = 3.2, f = 4250; expect(unbondedStress(t.col, -UP, 4)).toBeNull(); near(p.Pn, f * 12 * a + 0.88 * (87000 * 1.5 / 4 - f) - 2.37 * 60000 - 0.306 * 160000, 1e-9); });
  it('bonded bars: 0.004 Act, by hand for a T-section and both faces', () => { const t = make(tee(30, 48, 6, 14), { bars: ['bottom 2 #8 at 2.5', 'top 2 #8 at 2.5'], strands: ['2 x 0.5 unbonded at 4'] }), zb = (48 * 6 * 27 + 14 * 24 * 12) / (288 + 336), m = (w: number) => minimumSteel(t, w, strengthAbout(t.col, w), { Pu: 0, Mu: 0, bw: 0, determinate: false }); near(m(UP).needed, 0.004 * 14 * zb); near(m(-UP).needed, 0.004 * (624 - 14 * zb), 1e-9); expect(m(UP).rule).toBe('9.6.2.3'); near(m(UP).given, 1.58); expect(m(UP).ok).toBe(true); expect(minimumSteel(make(rect(12, 24), { strands: ['2 x 0.5 unbonded at 4'] }), UP, strengthAbout(make(rect(12, 24), { strands: ['2 x 0.5 unbonded at 4'] }).col, UP), { Pu: 0, Mu: 0, bw: 0, determinate: false }).ok).toBe(false); });
  it('refuses what the table does not cover', () => { expect(() => strengthAbout(s.col, UP, 1000)).toThrow(/without axial force/); expect(() => strengthAbout(make(rect(12, 24), { strands: ['2 x 0.5 unbonded at 4'], fse: 130000 }).col, UP)).toThrow(/0\.50 fpu/); expect(() => make(rect(12, 24), { strands: ['2 x 0.5 unbonded at 4'], spanRatio: 0 })).toThrow(/Span\/Depth/); expect(() => make(rect(12, 24), { strands: ['2 x 0.5 unbonded at 4', '2 x 0.5 at 6'] })).toThrow(/every line/); expect(make(rect(12, 24), { strands: ['point 0 4 0.5 Unbonded'] }).unbonded).toBe(true); });
});

describe('cracked section with unbonded tendons', () => {
  it('equal to the bars alone under the axial force A fse and the moment M − P e', () => {
    const o = { bars: ['bottom 3 #8 at 2.5', 'top 2 #5 at 2.5'] }, a = make(tee(30, 36, 5, 12), { ...o, strands: ['4 x 0.5 unbonded at 4'] }), b = make(tee(30, 36, 5, 12), o), P = 0.612 * 160000, e = a.g.bottom - 4, M = 260 * KFT, x = elasticState(a, 0, M, 0, true), y = elasticState(b, P, M - P * e, 0, true); near(x.c, y.c); near(x.fc, y.fc); near(x.bars[0], y.bars[0]); expect(x.bars[0]).toBeLessThan(0); near(x.strands[0], 160000); expect(x.dfps[0]).toBe(0); near(crackedInertia(a, UP).Icr, crackedInertia(b, UP).Icr);
  });
  it('rectangle by hand: force and moment equilibrium; Mcr = S(fr + P/A + P e/S); only bars count for crack control', () => {
    const s = make(rect(12, 24), { Ec: 4e6, bars: ['bottom 2 #6 at 2.5'], strands: ['4 x 0.5 unbonded at 4'] }), P = 97920, M = 160 * KFT, n = 29 / 4, st = elasticState(s, 0, M, 0, true), x = st.c, C = 6 * x * st.fc, T = -st.bars[0] * 0.88; near(T, n * st.fc * (21.5 - x) / x * 0.88); near(C - T, P, 1e-8); near(C * (12 - x / 3) + T * 9.5, M - P * 8, 1e-8);
    near(crackingMoment(s, UP).Mcr, 1152 * (7.5 * Math.sqrt(5000) + P / 288 + P * 8 / 1152)); const k = crackControl(s, st)!; expect(k.kind).toBe('bars'); near(k.fs, -st.bars[0]); expect(serviceCheck(s, 0, M, 0).one!.Ie).toBeLessThan(13824); expect(serviceCheck(make(rect(12, 24), { strands: ['4 x 0.5 unbonded at 4'] }), 0, 155 * KFT, 0).notes.join()).toMatch(/no bonded bars/);
  });
});

describe('components with unbonded tendons', () => {
  it('SI and US give the same; the report names the table; downstream components that cannot treat them refuse with a reason', async () => {
    const port = (id: string, name: string) => registry.get(id)!.outputs.findIndex(p => p.name === name), go = async (us: boolean) => { const L = us ? 1 : 25.4, S = us ? 1 : 6.8947572931783, M = us ? 1 : 1.3558179483314, g = new GB('t', '', us ? 'US' : 'SI'); g.n('s', 'fe.sec.rect', 0, 0, { consts: { Width: 12 * L, Depth: 24 * L } }); g.n('rc', 'fe.rc.section', 1, 0, { consts: { fc: 5 * S, fy: 60 * S, fpu: 270 * S, 'Effective Stress': 160 * S, 'Side Cover': 1.5 * L, 'Strand Spacing': 2 * L, 'Span/Depth': 20, Bars: ['bottom 2 #6 at 2.5 in'], Strands: ['4 x 0.5 in unbonded at 4 in'] } }); g.w('s', 'rc', 'Section'); g.n('a', 'fe.rc.strength', 2, 0, { consts: { Mu: 200 * M } }); g.w('rc', 'a', 'Section'); g.n('b', 'fe.rc.cracked', 2, 2, { consts: { My: 160 * M } }); g.w('rc', 'b', 'Section'); for (const [k, t] of [['m', 'fe.rc.curvature'], ['i', 'fe.rc.interaction'], ['p', 'fe.rc.prestress']]) { g.n(k, t, 2, 5); g.w('rc', k, 'Section'); } const e = new Engine(); await e.run(g.p); return { out: (k: string, t: string, n: string) => e.outputs(g.ids[k])[port(t, n)]?.first() as any, st: (k: string) => e.status(g.ids[k]) }; };
    const a = await go(true), b = await go(false); near(a.out('a', 'fe.rc.strength', 'phiMn'), 0.9 * 264.71, 1e-4); near(b.out('a', 'fe.rc.strength', 'phiMn') / 1.3558179483314, a.out('a', 'fe.rc.strength', 'phiMn'), 1e-8); near(b.out('b', 'fe.rc.cracked', 'fs') / 6.8947572931783, a.out('b', 'fe.rc.cracked', 'fs'), 1e-8); expect(a.out('a', 'fe.rc.strength', 'OK')).toBe(true);
    const text = JSON.stringify((a.out('a', 'fe.rc.strength', 'Report') as TableValue).rows); for (const q of ['20.3.2.4.1', '9.6.2.3', 'rho_p']) expect(text).toContain(q); expect(JSON.stringify((a.out('b', 'fe.rc.cracked', 'Report') as TableValue).rows)).toContain('outside force');
    for (const [k, re] of [['m', /deformation of the whole member/], ['i', /without axial force/], ['p', /pretensioned/]] as [string, RegExp][]) { expect(a.st(k).state).toBe('error'); expect(a.st(k).messages.join()).toMatch(re); }
  });
});
