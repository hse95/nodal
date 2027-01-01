/** Section Shear (ACI 318-19, 22.5): published examples, hand calculations, the older code for rectangles, limits, both unit systems. */
import { describe, it, expect } from 'vitest';
import '../src/components';
import { Engine, registry } from '../src/core/graph';
import { GB } from '../src/examples';
import { Section, secCircle, secRect, secRectHollow, secTube } from '../src/fe/model';
import { doubleTeeOutline, secOutline, teeOutline } from '../src/fe/outline';
import { columnShear } from '../src/design/column';
import { checkBeam } from '../src/design/concrete';
import { buildSection, RCInput, RCSection } from '../src/design/section';
import { readStirrups, sectionShear, ShearInput, Stirrups } from '../src/design/section-shear';
import type { TableValue } from '../src/core/types';

const IN = 0.0254, KFT = 12000, UP = Math.PI / 2, MPA = 145.0377, KN = 224.8089;
const near = (got: number, ref: number, tol = 1e-9) => expect(Math.abs(got - ref) / Math.max(Math.abs(ref), 1e-300), `computed ${got}, reference ${ref}`).toBeLessThanOrEqual(tol);
const make = (section: Section, o: Partial<RCInput> = {}): RCSection => buildSection({ section, fc: 4000, fy: 60000, bars: [], strands: [], side: 1.5, spacing: 2, fpu: 270000, fse: 0, curve: 0, spiral: false, Ec: 0, lambda: 1, f: 1, fa: 1, ...o });
const rect = (b: number, h: number) => secRect(b * IN, h * IN), tee = (h: number, b: number, tf: number, tw: number) => secOutline('T', teeOutline(h * IN, b * IN, tf * IN, tw * IN)), ring = (p: number[][]) => p.map(q => [q[0] * IN, q[1] * IN]);
const st = (t: string): Stirrups => readStirrups(t, 1, 1)!, shear = (s: RCSection, o: Partial<ShearInput> = {}) => sectionShear(s, { want: UP, Vu: 0, Mu: null, Nu: 0, stirrups: null, fyt: 60000, bw: 0, member: 0, detailed: false, Vd: 0, Md: 0, Vp: 0, x: null, ...o });

describe('one-way shear: published examples', () => {
  it('StructurePoint, simply supported beam: φVc = 20.85 kip, Vs = 10.23 kip, 0.0100 in²/in, d/2 = 8.78 in', () => {
    // https://structurepoint.org/publication/pdf/Simply%20Supported%20Reinforced%20Concrete%20Beam%20Analysis%20and%20Design%20(ACI%20318-14).pdf
    // b = 12, h = 20, d = 17.56 in., 3 #9, f'c = 4.35 ksi, #3 with two legs at 8.3 in., Vu = 28.52 kip at d. With minimum stirrups Vc = 2√f'c bw d also in ACI 318-19.
    const r = shear(make(rect(12, 20), { fc: 4350, bars: ['bottom 3 #9 at 2.44'] }), { Vu: 28520, stirrups: st('#3 2 legs at 8.3 in') }); near(0.75 * r.Vc, 20850, 1e-3); near(r.VsReq, 10230, 3e-3); near(r.AvMin, 0.01, 1e-9); near(r.sMax, 8.78, 1e-9); near(r.sReq!, 8.78, 1e-9); expect(r.ok).toBe(true); near(r.Vs, 0.22 * 60000 * 17.56 / 8.3, 1e-9);
  });
  it('Dlubal KB 001666, ACI 318-19: (a) 35.0, (b) 24.5, limit 87.5 kip; minimum stirrups above 13.13 kip; Av/s = 0.41 in²/ft', () => {
    // https://www.dlubal.com/en/support-and-learning/support/knowledge-base/001666 : 11 x 25 in., d = 22.5 in., f'c = 5000 psi, As = 1.33 in², Vu = 61.10 kip.
    const r = shear(make(rect(11, 25), { fc: 5000, bars: ['bottom 2 area 0.665 at 2.5'] }), { Vu: 61100, stirrups: st('#4 2 legs at 6 in') }), A = 11 * 22.5; near(r.abc[0] * A, 35000, 1e-3); near(r.abc[1] * A, 24520, 2e-3); near(r.VcMax, 87500, 1e-3); near(r.threshold, 13130, 2e-3); near(r.AvMin * 12, 0.12, 0.03); near(r.AvSReq * 12, 0.41, 0.01); near(r.Vc + r.VsMax, 175000, 1e-3); near(r.Vc, 35000, 1e-3);
  });
  it('mento, one-way slab without stirrups, ACI 318-19: φVc = 115.0 kN (the SI edition rounds 8√f′c psi to 0.66√f′c MPa)', () => {
    // https://mento-docs.readthedocs.io/en/latest/examples/OneWaySlab_check_ACI_318-19.html : 150 x 20 cm, d = 17.2 cm, f'c = 25 MPa, As = 15.08 cm², λs = 1.
    const r = shear(make(rect(150 / 2.54, 20 / 2.54), { fc: 25 * MPA, bars: [`bottom 8 area ${15.08 / 8 / 6.4516} at ${2.8 / 2.54}`] }), { Vu: 50 * KN, member: 1 }); near(r.rhoW, 0.00584, 2e-3); expect(r.lambdaS).toBe(1); near(r.phiVn / KN, 115.02, 0.007); expect(r.ok).toBe(true); expect(r.needs).toBe(false);
  });
  it('PCI Journal 68(1), 2023, Shin and others, Example 1: Vci = 47.3 kN, Vcw = 80.7 kN', () => {
    // https://www.pci.org/PCI_Docs/Publications/PCI%20Journal/2023/January-February/21-0046_Shin_JF23.pdf : h = 200, bw = 150, d = 160 mm (0.8h), f'c = 35 MPa, Aps = 394.8 mm², fse = 930 MPa,
    // fpc = 5.48, fpe = 11.12 MPa, Mcr = 48.12 kN·m, Vu = 14.22 kN with Mu = 17.07 kN·m, 1 m from the end (ltr = 635 mm). The slab is replaced by an I-section with the same A, I/y, bw and fpe.
    const t = 39.98, b = 612.7, o = [[-b / 2, 0], [b / 2, 0], [b / 2, t], [75, t], [75, 200 - t], [b / 2, 200 - t], [b / 2, 200], [-b / 2, 200], [-b / 2, 200 - t], [-75, 200 - t], [-75, t], [-b / 2, t]].map(q => [q[0] / 1000, q[1] / 1000]), s = make(secOutline('equivalent', o), { fc: 35 * MPA, fse: 930 * MPA, fpu: 1860 * MPA, strands: [`point 0 47.5 mm area ${197.4 / 645.16}`, `point 60 mm 47.5 mm area ${197.4 / 645.16}`, `bogus`].slice(0, 2) });
    const r = shear(s, { Vu: 14.22 * KN, Mu: 17.07 * KN * 1000 / 25.4, detailed: true, x: 1000 / 25.4 }), q = r.detail!; near(q.dv * 25.4, 160, 1e-6); near(r.bw * 25.4, 150, 1e-6); near(q.fpc / MPA, 5.48, 2e-3); near(q.fpe / MPA, 11.12, 5e-3); near(q.Mcre / KN / 1000 * 25.4, 48.12, 5e-3); near(q.Vcw / KN, 80.73, 5e-3); near(q.Vci / KN, 47.31, 5e-3); near(r.Vc, q.Vci); expect(r.method).toBe('detailed');
  });
});

describe('one-way shear by hand', () => {
  it('size effect: λs = 0.707 at d = 30 in. (PCI Journal 69(2), 2024, Ghosh); Equation (c) and axial force', () => {
    const s = make(rect(14, 33), { bars: ['bottom 4 #9 at 3'] }), r = shear(s), rho = 4 / (14 * 30); near(r.lambdaS, Math.SQRT1_2, 1e-9); near(r.Vc, 8 * Math.SQRT1_2 * Math.cbrt(rho) * Math.sqrt(4000) * 420);
    near(shear(s, { Nu: 90000 }).Vc - r.Vc, 90000 / (6 * 462) * 420); near(shear(s, { Nu: 1e6 }).axial, 200); expect(shear(s, { Nu: 1e6 }).axialLimited).toBe(true); near(r.Vc - shear(s, { Nu: -60000 }).Vc, 60000 / (6 * 462) * 420); expect(shear(s, { Nu: -1e6 }).Vc).toBe(0);
  });
  it('no more than 5λ√f′c; (b) governs with much steel; lightweight concrete', () => { const s = make(rect(12, 24), { bars: ['bottom 5 #11 at 3'] }), r = shear(s, { stirrups: st('#4 2 legs at 8') }), v = 8 * Math.cbrt(7.8 / 252) * Math.sqrt(4000); near(r.Vc, v * 252); near(shear(s, { stirrups: st('#4 2 legs at 8'), Nu: 4e5 }).Vc, 5 * Math.sqrt(4000) * 252); near(shear(make(rect(12, 24), { bars: ['bottom 5 #11 at 3'], lambda: 0.75, Ec: 2.5e6 }), { stirrups: st('#4 2 legs at 8') }).Vc, 0.75 * v * 252); });
  it('√f′c above 100 psi counts only in beams with minimum stirrups (22.5.3.2)', () => { const s = make(rect(14, 24), { fc: 14400, bars: ['bottom 4 #9 at 3'] }), A = 14 * 21; near(shear(s, { stirrups: st('#4 2 legs at 8') }).Vc, 2 * 120 * A); expect(shear(s).root).toBe(100); expect(shear(s, { stirrups: st('#4 2 legs at 8'), member: 2 }).root).toBe(100); });
  it('solid round section: d = 0.8D, bw = D; hollow: twice the wall', () => {
    const s = make(secCircle(24 * IN), { bars: ['around 8 #8 at 2.5'] }), r = shear(s, { stirrups: st('#4 2 legs at 6') }); near(r.d, 19.2); near(r.bw, 24); near(r.Vs, 0.4 * 60000 * 19.2 / 6); near(r.Vc, 2 * Math.sqrt(4000) * 24 * 19.2); near(r.AsW, 3 * 0.79); // of the eight bars three lie deeper than 16 in.: at 12 + 9.5·(1, 0.707, 0.707)
    const t = shear(make(secTube(36 * IN, 6 * IN), { bars: ['around 12 #8 at 3'] })); near(t.bw, 12); near(t.d, 28.8);
  });
  it('T-, box and double-T sections: bw is the sum of the webs; the flange in tension changes nothing', () => {
    const t = make(tee(30, 40, 6, 12), { bars: ['bottom 4 #8 at 3', 'top 4 #8 at 2.5'] }); near(shear(t).bw, 12); near(shear(t, { want: -UP }).bw, 12); near(shear(t).d, 27); near(shear(t, { want: -UP }).d, 27.5); near(shear(make(secRectHollow(30 * IN, 40 * IN, 6 * IN), { bars: ['bottom 6 #8 at 3'] })).bw, 12);
    const d = make(secOutline('DT', doubleTeeOutline(24 * IN, 96 * IN, 2 * IN, 48 * IN, 5.75 * IN, 3.75 * IN)), { bars: ['bottom 2 #8 at 3'] }), b = shear(d).bw; expect(b).toBeGreaterThan(2 * 3.75 - 1e-9); expect(b).toBeLessThan(2 * 4.1);
  });
  it('prestressed, Table 22.5.6.2: the three rows, d of at least 0.8h, and the transfer length of 50 diameters', () => {
    const s = make(rect(12, 24), { fc: 6000, fse: 160000, strands: ['6 x 0.5 at 6'], spacing: 1.5 }), R = Math.sqrt(6000), A = 12 * 19.2, r = shear(s, { Vu: 30000, Mu: 100 * KFT }); near(r.d, 19.2); near(r.dp, 18); near(r.Vc, (0.6 * R + 700 * 30 * 18 / 1200) * A); near(shear(s, { Vu: 30000, Mu: 2000 * KFT }).Vc, 2 * R * A); near(shear(s, { Vu: 90000, Mu: 0 }).Vc, 5 * R * A); expect(r.method).toBe('approximate');
    // 20 in. from the end 0.8 of the prestress counts: Vcw = (3.5√f'c + 0.3·0.8 P/A) bw dp is the upper limit.
    const q = shear(s, { Vu: 90000, Mu: 50 * KFT, x: 20 }); near(q.share, 0.8); near(q.approx!.cap, (3.5 * R + 0.3 * 0.8 * 0.918 * 160000 / 288) * A); near(q.Vc, Math.min(5 * R * A, q.approx!.cap)); expect(shear(s, { Vu: 90000, Mu: 50 * KFT, x: 5 }).method).toBe('detailed');
  });
  it('Vci and Vcw with the dead load apart, by hand', () => {
    const s = make(rect(12, 24), { fc: 6000, fse: 160000, strands: ['6 x 0.5 at 4'], spacing: 1.5 }), R = Math.sqrt(6000), P = 146880, r = shear(s, { Vu: 40000, Mu: 150 * KFT, Vd: 5000, Md: 30 * KFT, Vp: 2000, detailed: true }), fpe = P / 288 + P * 8 / 1152, fd = 30 * KFT / 1152, Mcr = 1152 * (6 * R + fpe - fd), Vci = 0.6 * R * 12 * 20 + 5000 + 35000 * Mcr / (120 * KFT), Vcw = (3.5 * R + 0.3 * P / 288) * 240 + 2000; near(r.detail!.Vci, Vci); near(r.detail!.Vcw, Vcw); near(r.Vc, Math.min(Vci, Vcw)); near(shear(s, { Vu: 1000, Mu: 400 * KFT, detailed: true }).detail!.Vci, 2 * R * 240);
    // Less than 40 % of the prestress: 1.7 in place of 2, and Table 22.5.6.2 is not used.
    const w = make(rect(12, 24), { fc: 6000, fse: 100000, bars: ['bottom 2 #8 at 2.5'], strands: ['2 x 0.5 at 4'] }), q = shear(w, { Vu: 1000, Mu: 400 * KFT }); expect(q.method).toBe('detailed'); near(q.Vc, 1.7 * R * 12 * q.d); expect(q.notes.join()).toMatch(/0\.40/);
  });
  it('fpc where the web meets the flange when the centroid lies in the flange', () => { const s = make(tee(24, 96, 8, 8), { fc: 5000, fse: 160000, strands: ['2 x 0.5 at 3', '2 x 0.5 at 5'] }), r = shear(s, { Vu: 50000, Mu: 50 * KFT, detailed: true }), A = 768 + 128, zb = (768 * 20 + 128 * 8) / A; expect(zb).toBeGreaterThan(16); expect(r.detail!.fpc).toBeLessThanOrEqual(0.612 * 160000 / A + 1e-6); });
  it('unbonded tendons count with fse and need no transfer length', () => { const a = make(rect(12, 24), { fc: 5000, fse: 160000, bars: ['bottom 2 #5 at 2.5'], strands: ['6 x 0.5 unbonded at 4'], spacing: 1.5, spanRatio: 20 }), r = shear(a, { Vu: 30000, Mu: 100 * KFT, x: 5 }); expect(r.share).toBe(1); expect(r.method).toBe('approximate'); near(r.level, 0.918 * 160000 / (0.918 * 270000 + 0.62 * 60000)); });
});

describe('stirrups: minimum, spacing, limits', () => {
  const s = make(rect(14, 24), { bars: ['bottom 4 #9 at 3'] }), A = 14 * 21, R = Math.sqrt(4000);
  it('where minimum stirrups are required: beam, shallow beam, slab, column, prestressed', () => {
    const t = 0.75 * R * A; near(shear(s).threshold, t); expect(shear(s, { Vu: 1.01 * t }).ok).toBe(false); expect(shear(s, { Vu: 1.01 * t }).fails.join()).toMatch(/Minimum stirrups/); expect(shear(s, { Vu: 0.99 * t }).ok).toBe(true); expect(shear(s, { Vu: 1.2 * t, member: 1 }).ok).toBe(true); near(shear(s, { member: 2 }).threshold, 0.375 * shear(s).Vc); near(shear(s, { Nu: 0.11 * 4000 * 336 }).threshold, 0.375 * shear(s, { Nu: 0.11 * 4000 * 336 }).Vc); near(shear(make(rect(14, 10), { bars: ['bottom 4 #5 at 2'] })).threshold, shear(make(rect(14, 10), { bars: ['bottom 4 #5 at 2'] })).phiVn);
    const p = make(rect(12, 24), { fc: 6000, fse: 160000, strands: ['6 x 0.5 at 4'], spacing: 1.5 }), q = shear(p, { Vu: 20000, Mu: 100 * KFT }); near(q.threshold, 0.375 * q.Vc); near(q.AvMin, Math.min(0.75 * Math.sqrt(6000) * 12 / 60000, 0.918 * 270 / (80 * 60 * 20) * Math.sqrt(20 / 12))); near(q.sMax, 18);
  });
  it('minimum area by hand; less of it gives the strength without stirrups', () => { near(shear(s).AvMin, 50 * 14 / 60000); near(shear(make(rect(14, 24), { fc: 8000, bars: ['bottom 4 #9 at 3'] })).AvMin, 0.75 * Math.sqrt(8000) * 14 / 60000); const a = shear(s, { stirrups: st('#3 1 leg at 10') }); expect(a.hasMin).toBe(false); near(a.Vc, shear(s).Vc); });
  it('spacing d/2 and 24 in., half of it above 4√f′c bw d, and a spacing that lets a crack pass counts as nothing', () => { near(shear(s, { Vu: 50000, stirrups: st('#4 2 legs at 8') }).sMax, 10.5); const V = 0.75 * (2 + 4.1) * R * A; near(shear(s, { Vu: V, stirrups: st('#5 2 legs at 5') }).sMax, 5.25); const far = shear(s, { Vu: 30000, stirrups: st('#5 2 legs at 22') }); expect(far.Vs).toBe(0); expect(far.ok).toBe(false); expect(shear(s, { Vu: 40000, stirrups: st('#5 2 legs at 12') }).fails.join()).toMatch(/Table 9\.7\.6\.2\.2/); });
  it('section too small, and Vs at most 8√f′c bw d', () => { const a = shear(s, { Vu: 0.76 * 10 * R * A, stirrups: st('#6 4 legs at 4') }); expect(a.fails.join()).toMatch(/too small/); near(a.Vs, 8 * R * A); expect(a.sReq).toBeNull(); near(a.phiVn, a.phiVmax); });
  it('fyt counts with 60 ksi at most', () => near(shear(s, { stirrups: st('#4 2 legs at 8'), fyt: 80000 }).Vs, 0.4 * 60000 * 21 / 8));
  it('the spacing that is given back is enough, and a little more is not; more stirrups and concrete never weaken the section', () => {
    for (const V of [25000, 45000, 70000, 110000]) { const q = shear(s, { Vu: V, stirrups: st('#4 2 legs at 6') }).sReq!, w = (k: number): Stirrups => ({ d: 0.5, Ab: 0.2, legs: 2, s: q * k }); expect(shear(s, { Vu: V, stirrups: w(1) }).ok, `V ${V}`).toBe(true); expect(shear(s, { Vu: V, stirrups: w(1.02) }).ok, `V ${V}`).toBe(false); }
    let a = 0; for (let x = 12; x >= 2; x--) { const q = shear(s, { stirrups: { d: 0.5, Ab: 0.2, legs: 2, s: x } }).phiVn; expect(q).toBeGreaterThanOrEqual(a); a = q; } a = 0; for (let fc = 3000; fc <= 14000; fc += 500) { const q = shear(make(rect(14, 24), { fc, bars: ['bottom 4 #9 at 3'] })).phiVn; expect(q).toBeGreaterThanOrEqual(a); a = q; }
  });
  it('rectangles: the numbers of ACI 318 Beam Check and of the column check', () => {
    for (const [b, h, n, fc] of [[12, 20, 3, 4000], [16, 30, 5, 6000], [14, 36, 2, 5000]]) for (const sp of [0, 7]) { const x = make(rect(b, h), { fc, bars: [`bottom ${n} #8 at 2.5`] }), q = shear(x, { stirrups: sp ? st(`#4 2 legs at ${sp}`) : null }), o = checkBeam({ b, h, d: h - 2.5, As: n * 0.79, fc, fy: 60000, Av: sp ? 0.4 : 0, s: sp }); if (sp) expect(q.Vc).toBeGreaterThanOrEqual(o.Vc * (1 - 1e-9)); else near(q.Vc, o.Vc, 1e-9); near(q.Vs + 1, o.Vs + 1); }
    const c = make(rect(18, 18), { fc: 5000, bars: ['around 3x4 #9 at 2.5'] }); for (const Nu of [0, 150000, -40000]) { const q = shear(c, { Nu, member: 2, stirrups: st('#4 2 legs at 6') }), o = columnShear({ ...c.col, shape: 'rect' }, 'z', { Vu: 0, Nu, Av: 0.4, s: 6, fyt: 60000 }); near(q.Vc, o.Vc, 1e-9); near(q.phiVn, o.phiVn, 1e-9); }
  });
  it('reads stirrups and refuses what makes no sense', () => {
    expect(st('#4 2 legs at 8 in')).toEqual({ d: 0.5, Ab: 0.2, legs: 2, s: 8 }); near(readStirrups('Ø10 mm 4 legs at 150 mm', 1 / 25.4, 1)!.s, 150 / 25.4); near(readStirrups('Ø10 4 legs @ 150', 1 / 25.4, 1)!.Ab, Math.PI * 25 / 645.16); near(st('area 0.2, 2 legs at 8').Ab, 0.2); expect(readStirrups('', 1, 1)).toBeNull(); expect(readStirrups('none', 1, 1)).toBeNull();
    expect(() => st('#4 at 8 in')).toThrow(/legs/); expect(() => st('two legs')).toThrow(/not understood/); expect(() => st('#4 2 legs at 0.2 in')).toThrow(/units/); expect(() => shear(make(rect(12, 24), { bars: ['top 2 #8 at 2.5'] }))).toThrow(/no steel in the half/);
    const p = make(rect(12, 24), { fse: 160000, strands: ['4 x 0.5 at 4'] }); expect(() => shear(p, { Vu: 1 })).toThrow(/needs Mu/); expect(() => shear(p, { Mu: 1, Nu: -5 })).toThrow(/tension/); expect(() => shear(p, { Vu: 1, Mu: 1, Md: 5, detailed: true })).toThrow(/dead load/); expect(shear(p, { Vu: 1, Mu: 1 }).notes.join()).toMatch(/End Distance/); expect(shear(s, { bw: 20 }).notes.join()).toMatch(/unsafe/);
  });
});

describe('component Section Shear', () => {
  it('SI and US give the same; the report has the steps', async () => {
    const run = async (us: boolean) => { const L = us ? 1 : 25.4, S = us ? 1 : 6.8947572931783, F = us ? 1 : 4.4482216152605, M = us ? 1 : 1.3558179483314, g = new GB('t', '', us ? 'US' : 'SI'); g.n('s', 'fe.sec.rect', 0, 0, { consts: { Width: 14 * L, Depth: 24 * L } }); g.n('rc', 'fe.rc.section', 1, 0, { consts: { fc: 4 * S, fy: 60 * S, 'Side Cover': 1.5 * L, Bars: ['bottom 4 #9 at 3 in'] } }); g.w('s', 'rc', 'Section'); g.n('v', 'fe.rc.shear', 2, 0, { consts: { Stirrups: '#4 2 legs at 8 in', fyt: 60 * S, Vu: 60 * F, Nu: 10 * F } }); g.w('rc', 'v', 'Section'); g.n('ps', 'fe.rc.section', 1, 4, { consts: { fc: 6 * S, fy: 60 * S, fpu: us ? 270 : 270 * S, 'Effective Stress': 160 * S, 'Side Cover': 1.5 * L, 'Strand Spacing': 1.5 * L, Strands: ['6 x 0.5 in at 4 in'] } }); g.w('s', 'ps', 'Section'); g.n('p', 'fe.rc.shear', 2, 4, { consts: { fyt: 60 * S, Vu: 30 * F, Mu: 100 * M, 'End Distance': us ? 1.5 : 0.4572 } }); g.w('ps', 'p', 'Section'); const e = new Engine(); await e.run(g.p); return { o: (k: string, n: string) => e.outputs(g.ids[k])[registry.get('fe.rc.shear')!.outputs.findIndex(q => q.name === n)]?.first() as any, st: (k: string) => e.status(g.ids[k]) }; };
    const a = await run(true), b = await run(false); for (const k of ['v', 'p']) { expect(a.st(k).state, a.st(k).messages.join()).not.toBe('error'); for (const n of ['phiVn', 'Vc', 'Vs']) near(b.o(k, n) + 1e-9, a.o(k, n) * 4.4482216152605 + 1e-9, 1e-8); near(b.o(k, 'Ratio'), a.o(k, 'Ratio'), 1e-8); } near(b.o('v', 'Spacing'), a.o('v', 'Spacing') * 25.4, 1e-8);
    near(a.o('v', 'Vc'), (2 * Math.sqrt(4000) + 10000 / (6 * 336)) * 294 / 1000, 1e-9); const t = JSON.stringify((a.o('v', 'Report') as TableValue).rows) + JSON.stringify((a.o('p', 'Report') as TableValue).rows); for (const q of ['22.5.8.5', '22.5.5.1', '9.7.6.2.2', 'Table 22.5.6.2', '22.5.7', '9.6.3']) expect(t).toContain(q); expect(t).not.toMatch(/NaN|undefined|Infinity/);
  });
});

describe('guards from the independent review', () => {
  it('legs too far apart across a wide web, and an axial force beyond the section, do not pass', () => {
    const wide = make(rect(30, 20), { bars: ['bottom 6 #8 at 2.5'] }), q = shear(wide, { Vu: 120000, stirrups: st('#4 2 legs at 4') }); expect(q.ok).toBe(false); expect(q.fails.join()).toMatch(/legs are 26\.5 in.*apart across the width/); expect(shear(wide, { Vu: 120000, stirrups: st('#4 4 legs at 8') }).fails.join()).not.toMatch(/across/);
    const p = shear(make(rect(12, 24), { bars: ['bottom 3 #8 at 2.5', 'top 2 #5 at 2.5'] }), { Nu: -5000000, stirrups: st('#4 2 legs at 6') }); expect(p.ok).toBe(false); expect(p.fails.join()).toMatch(/axial force alone/);
    const c = shear(make(rect(24, 24), { bars: ['around 12 #9 at 2.5'] }), { Vu: 60000, Nu: 600000, member: 2, stirrups: st('#4 2 legs at 8') }); expect(c.fails).toEqual([]); expect(c.notes.join()).toMatch(/for beams, allows/);
  });
});

