/** Section Torsion (ACI 318-19, 22.7): published examples, hand calculations, shapes that are refused, limits, both unit systems. */
import { describe, it, expect } from 'vitest';
import '../src/components';
import { Engine, registry } from '../src/core/graph';
import { GB } from '../src/examples';
import { Section, secCircle, secRect, secRectHollow, secTube } from '../src/fe/model';
import { doubleTeeOutline, secOutline, teeOutline } from '../src/fe/outline';
import { buildSection, RCInput, RCSection } from '../src/design/section';
import { readStirrups, Stirrups } from '../src/design/section-shear';
import { sectionTorsion, TorsionInput } from '../src/design/section-torsion';
import type { TableValue } from '../src/core/types';

const IN = 0.0254, KFT = 12000, UP = Math.PI / 2, MPA = 145.0377, KN = 224.8089, R4 = Math.sqrt(4000);
const near = (got: number, ref: number, tol = 1e-9) => expect(Math.abs(got - ref) / Math.max(Math.abs(ref), 1e-300), `computed ${got}, reference ${ref}`).toBeLessThanOrEqual(tol);
const make = (section: Section, o: Partial<RCInput> = {}): RCSection => buildSection({ section, fc: 4000, fy: 60000, bars: [], strands: [], side: 1.5, spacing: 2, fpu: 270000, fse: 0, curve: 0, spiral: false, Ec: 0, lambda: 1, f: 1, fa: 1, ...o });
const rect = (b: number, h: number) => secRect(b * IN, h * IN), tee = (h: number, b: number, tf: number, tw: number) => secOutline('T', teeOutline(h * IN, b * IN, tf * IN, tw * IN)), ring = (p: number[][]) => p.map(q => [q[0] * IN, q[1] * IN]);
const st = (t: string): Stirrups => readStirrups(t, 1, 1)!, tor = (s: RCSection, o: Partial<TorsionInput> = {}) => sectionTorsion(s, { want: UP, Tu: 0, Vu: 0, Mu: null, Nu: 0, stirrups: st('#4 2 legs at 5'), fyt: 60000, bw: 0, member: 0, detailed: false, Vd: 0, Md: 0, Vp: 0, x: null, compatibility: false, cover: 1.5, x1: 0, y1: 0, Al: null, ...o });

describe('torsion: published examples', () => {
  it('StructurePoint, equilibrium torsion of a cantilever: every number', () => {
    // https://structurepoint.org/publication/pdf/DE-Equilibrium-Torsion-ACI-14-spBeam-v1000.pdf : 14 x 24 in., d = 21.5 in., #4 at 5 in., cover 1.5 in., f'c = 4 ksi, Vu = 57.14 kip, Tu = 28 kip·ft.
    const r = tor(make(rect(14, 24), { bars: ['top 4 #8 at 2.5'] }), { want: -UP, Vu: 57140, Tu: 28 * KFT, Al: 1.3 }); near(r.Acp, 336); near(r.pcp, 76); near(r.phiTcr, 281848.81, 1e-6); near(r.phiTth / KFT, 5.87, 1e-3); near(r.Aoh, 215.25); near(r.ph, 62); near(r.Ao, 182.96, 1e-4); near(r.stress.sum, 325.55, 1e-3); near(r.stress.limit, 474.34, 1e-4);
    near(r.AvS, 0.0295, 3e-3); near(r.AtS, 0.0204, 2e-3); near(r.AvS + 2 * r.AtS, 0.0704, 2e-3); near(r.totalMin, 0.0117, 5e-3); near(r.AlT, 1.265, 2e-3); near(r.AlMin, 0.506, 3e-3); near(r.ph / 8, 7.75); near(r.shear.sMax, 10.75); expect(r.ok, r.fails.join()).toBe(true); near(r.sReq!, 0.2 / (0.0704 / 2), 2e-3); expect(r.ratio).toBeLessThan(1);
  });
  it('ACI SP-17 (2009), Chapter 2, Example 12: φTcr = 32.6 kip·ft and #4 ties at 4 in.', () => {
    // https://by.genie.uottawa.ca/~murat/Chapter%202%20-%20SHEAR%20DESIGN%20SP%2017%20-%2009-07.pdf : b = 16, h = 24 in., f'c = 5 ksi, Vu = 61 kip, Tu = 53 kip·ft.
    const s = make(rect(16, 24), { fc: 5000, bars: ['bottom 4 #8 at 2.5'] }), r = tor(s, { Vu: 61000, Tu: 53 * KFT, stirrups: st('#4 2 legs at 4') }); near(r.phiTcr / KFT, 32.6, 2e-3); expect(Math.floor(r.sReq! * 2) / 2).toBe(4); expect(r.ok, r.fails.join()).toBe(true); expect(tor(s, { Vu: 61000, Tu: 53 * KFT, stirrups: st('#4 2 legs at 5') }).ok).toBe(false);
  });
  it('ACI 445.1R-12, Example 2, prestressed box: At/s = 0.414 mm²/mm and Al = 4086 mm² with θ = 37.5° and its Ao', () => {
    // https://concrete.org/Portals/0/Files/PDF/4451R12ed.pdf : Acp = 2.32e6 mm², pcp = 6185 mm, Ag = 1.20e6 mm², Aoh = 2.04e6 mm², ph = 5813 mm, f'c = 48 MPa, 64 strands with 6076 kN, Tu = 752 kN·m, cover 40 mm.
    // The box with sloped webs is replaced by a rectangular one with the same Acp, pcp and Ag: 1812.5 x 1280 mm with walls of 227.5 mm. A stirrup of 13 mm puts its centerline 46.5 mm from the face.
    const s = make(secRectHollow(1.8125, 1.28, 0.2275), { fc: 48 * MPA, fse: 1100 * MPA, fpu: 1860 * MPA, fy: 420 * MPA, strands: [`32 x area ${(6076 / 64 / 1.1 / 645.16).toFixed(6)} at 70 mm`, `32 x area ${(6076 / 64 / 1.1 / 645.16).toFixed(6)} at 130 mm`], side: 1 });
    const r = tor(s, { Tu: 752 * KN * 1000 / 25.4, Vu: 1094 * KN, Mu: 9347 * KN * 1000 / 25.4, fyt: 420 * MPA, cover: 40 / 25.4, stirrups: { d: 13 / 25.4, Ab: 2 * 113 / 645.16, legs: 2, s: 300 / 25.4 } }); near(r.Acp * 645.16, 2.32e6, 1e-3); near(r.pcp * 25.4, 6185, 1e-3); near(r.Ag * 645.16, 1.2e6, 5e-3); near(r.Aoh * 645.16, 2.04e6, 2e-3); near(r.ph * 25.4, 5813, 1e-3); near(r.theta * 180 / Math.PI, 37.5); near(r.fpc / MPA, 6076e3 / 1.2e6, 5e-3);
    // The example takes Ao = 2.21e6 mm² from the path of the shear flow; here Ao = 0.85Aoh = 1.73e6 mm², so more steel comes out, in proportion. fy counts with 60 ksi = 413.7 MPa here and 420 MPa there.
    const k = 420 / 413.7 * 2.21e6 / (r.Ao * 645.16); near(r.AtS * 25.4, 0.414 * k, 3e-3); near(r.AlT * 645.16, 4086 * k, 3e-3); expect(k).toBeGreaterThan(1.2); expect(r.hollow).toBe(true); expect(r.stress.thin).toBe(true); near(r.stress.sum, r.stress.v + r.stress.t);
  });
});

describe('torsion by hand', () => {
  const s = make(rect(14, 24), { bars: ['bottom 4 #8 at 2.5'] });
  it('below the threshold torsion is neglected and only shear counts', () => { const r = tor(s, { Tu: 5.8 * KFT, Vu: 40000 }); expect(r.neglect).toBe(true); expect(r.T).toBe(0); near(r.ratio, r.shear.ratio); expect(r.ok).toBe(true); expect(tor(s, { Tu: 5.9 * KFT, Vu: 40000 }).neglect).toBe(false); });
  it('compatibility torsion is reduced to φTcr, equilibrium torsion is not', () => { const a = tor(s, { Tu: 40 * KFT, compatibility: true }), b = tor(s, { Tu: 40 * KFT }); near(a.T, a.phiTcr); near(b.T, 40 * KFT); expect(a.reduced).toBe(true); expect(a.notes.join()).toMatch(/adjoining members/); near(tor(s, { Tu: 15 * KFT, compatibility: true }).T, 15 * KFT); });
  it('axial force: √(1 + Nu/(4 Ag λ√f′c)), zero under a large tension', () => { near(tor(s, { Nu: 60000 }).phiTth / tor(s).phiTth, Math.sqrt(1 + 60000 / (4 * 336 * R4))); near(tor(s, { Nu: -40000 }).kp, Math.sqrt(1 - 40000 / (4 * 336 * R4))); const t = tor(s, { Nu: -2e5, Tu: 1000 }); expect(t.phiTth).toBe(0); expect(t.neglect).toBe(false); });
  it('prestress: √(1 + fpc/(4λ√f′c)) and θ = 37.5°', () => { const p = make(rect(14, 24), { fc: 6000, fse: 160000, strands: ['6 x 0.5 at 4'], spacing: 1.5 }), r = tor(p, { Tu: 30 * KFT, Mu: 1000 }); near(r.kp, Math.sqrt(1 + 0.918 * 160000 / 336 / (4 * Math.sqrt(6000)))); near(r.theta * 180 / Math.PI, 37.5); near(r.AtS, 30 * KFT / (0.75 * 2 * 0.85 * 215.25 * 60000 / Math.tan(37.5 * Math.PI / 180))); });
  it('hollow box: Ag² in the threshold, the sum of the stresses, t for a thin wall, and the concrete inside the stirrup', () => {
    const b = make(secRectHollow(40 * IN, 40 * IN, 5 * IN), { bars: ['bottom 8 #8 at 2.5'] }), r = tor(b, { Tu: 100 * KFT, Vu: 60000, cover: 1.5 }), Aoh = 36.5 ** 2, ph = 146; near(r.phiTth, 0.75 * R4 * 700 ** 2 / 160); near(r.phiTcr, 3 * R4 * 1600 ** 2 / 160); near(r.Aoh, Aoh); near(r.wall!, 5); expect(r.stress.thin).toBe(true); near(r.stress.t, 100 * KFT / (1.7 * Aoh * 5)); near(r.stress.v, 60000 / (10 * 37.5)); near(r.stress.sum, r.stress.v + r.stress.t); near(r.inside!, 3.25); near(r.insideNeed, 0.5 * Aoh / ph); expect(r.fails.join()).toMatch(/inside face/); expect(r.ok).toBe(false);
    const thick = tor(make(secRectHollow(40 * IN, 40 * IN, 10 * IN), { bars: ['bottom 8 #8 at 2.5'] }), { Tu: 100 * KFT, Vu: 60000, stirrups: st('#5 2 legs at 8') }); expect(thick.stress.thin).toBe(false); expect(thick.ok, thick.fails.join()).toBe(true);
  });
  it('a small void counts as solid; round sections, solid and hollow', () => {
    const small = make(secOutline('duct', ring([[0, 0], [20, 0], [20, 20], [0, 20]]), [ring([[8, 8], [11, 8], [11, 11], [8, 11]])]), { bars: ['bottom 3 #8 at 2.5'] }); expect(tor(small).hollow).toBe(false); near(tor(small).phiTth, 0.75 * R4 * 160000 / 80, 1e-9);
    const c = tor(make(secCircle(24 * IN), { bars: ['around 8 #8 at 2.5'] }), { Tu: 30 * KFT }), ro = 12 - 1.75; near(c.Aoh, Math.PI * ro * ro); near(c.ph, 2 * Math.PI * ro); near(c.phiTcr, 3 * R4 * (Math.PI * 144) ** 2 / (24 * Math.PI)); const t = tor(make(secTube(36 * IN, 8 * IN), { bars: ['around 12 #8 at 3'] }), { Tu: 60 * KFT }); expect(t.hollow).toBe(true); near(t.wall!, 8); near(t.stress.v + t.stress.t, t.stress.sum);
  });
  it('T-section: flanges by 9.2.4.4, stirrup in the web as given', () => {
    const a = tor(make(tee(30, 48, 6, 14), { bars: ['bottom 4 #8 at 2.5'] }), { x1: 10.5, y1: 26.5, Tu: 30 * KFT }), b = tor(make(tee(30, 96, 6, 14), { bars: ['bottom 4 #8 at 2.5'] }), { x1: 10.5, y1: 26.5, Tu: 30 * KFT }); near(a.Acp, 624, 1e-6); near(a.pcp, 156, 1e-6); near(a.Aoh, 10.5 * 26.5); near(a.ph, 74); // overhang of 41 in. limited to 4·6 = 24 in.
    near(b.Acp, 62 * 6 + 14 * 24, 1e-6); near(b.pcp, 2 * (62 + 30), 1e-6); const thin = tor(make(tee(30, 60, 2, 14), { bars: ['bottom 4 #8 at 2.5'] }), { x1: 10.5, y1: 26.5 }); near(thin.Acp, 420, 1e-6); near(thin.pcp, 88, 1e-6); // (30·2 + 14·28)²/120 is less than 420²/88: the flanges are neglected
  });
  it('strength and ratio belong together: T/φTn = 1 at the strength; the spacing given back is enough', () => {
    const r = tor(s, { Tu: 25 * KFT, Vu: 30000 }), q = tor(s, { Tu: r.phiTn, Vu: 30000 }); near(q.ratio, 1, 1e-9); expect(tor(s, { Tu: r.phiTn * 1.001, Vu: 30000 }).ok).toBe(false); for (const [T, V] of [[10, 20000], [25, 60000], [35, 10000]]) { const x = tor(s, { Tu: T * KFT, Vu: V }).sReq!; expect(tor(s, { Tu: T * KFT, Vu: V, stirrups: { d: 0.5, Ab: 0.2, legs: 2, s: x } }).ok, `T ${T}`).toBe(true); expect(tor(s, { Tu: T * KFT, Vu: V, stirrups: { d: 0.5, Ab: 0.2, legs: 2, s: x * 1.02 } }).ok, `T ${T}`).toBe(false); }
    let a = Infinity; for (let V = 0; V <= 120000; V += 10000) { const x = tor(s, { Tu: 20 * KFT, Vu: V }).phiTn; expect(x).toBeLessThanOrEqual(a); a = x; } expect(a).toBeGreaterThanOrEqual(0); a = 0; for (let k = 8; k >= 2; k--) { const x = tor(s, { Tu: 20 * KFT, stirrups: { d: 0.5, Ab: 0.2, legs: 2, s: k } }).phiTn; expect(x).toBeGreaterThanOrEqual(a); a = x; }
  });
  it('more than two legs: only the outer ones for torsion; longitudinal steel that is given is compared; sections that are too small', () => { const r = tor(s, { Tu: 25 * KFT, Vu: 60000, stirrups: st('#4 4 legs at 5') }); near(r.legNeed, r.AtS + r.AvS / 4); expect(r.notes.join()).toMatch(/outer legs/); expect(tor(s, { Tu: 25 * KFT, Al: 0.5 }).fails.join()).toMatch(/longitudinal/); expect(tor(s, { Tu: 25 * KFT }).notes.join()).toMatch(/Long Steel/); expect(tor(s, { Tu: 90 * KFT, Vu: 80000, stirrups: st('#5 2 legs at 2') }).fails.join()).toMatch(/too small/); });
  it('refuses shapes for which the outline moved inward is not a stirrup, and says why', () => {
    const bad = (x: RCSection, re: RegExp, o: Partial<TorsionInput> = {}) => expect(() => tor(x, { Tu: 1e5, ...o })).toThrow(re), b = { bars: ['bottom 2 #8 at 3'] };
    bad(make(tee(30, 48, 6, 14), b), /re-entrant/); bad(make(tee(30, 48, 6, 14), b), /does not fit/, { x1: 13, y1: 26 }); bad(make(secOutline('DT', doubleTeeOutline(24 * IN, 96 * IN, 2 * IN, 48 * IN, 5.75 * IN, 3.75 * IN)), b), /several webs/, { x1: 2, y1: 20 }); bad(make(secOutline('tri', ring([[0, 0], [20, 0], [10, 34]])), b), /60°/); bad(s, /cover is too large/, { cover: 6.9 }); bad(s, /both/, { x1: 10 }); bad(s, /two legs/, { stirrups: st('#4 1 leg at 5') });
    const box = secOutline('box with flanges', ring([[0, 0], [30, 0], [30, 30], [45, 30], [45, 36], [-15, 36], [-15, 30], [0, 30]]), [ring([[6, 6], [24, 6], [24, 30], [6, 30]])]); bad(make(box, { bars: ['bottom 4 #8 at 3'] }), /hollow section with flanges/i);
  });
});

describe('component Section Torsion', () => {
  it('SI and US give the same; the report has the steps', async () => {
    const run = async (us: boolean) => { const L = us ? 1 : 25.4, S = us ? 1 : 6.8947572931783, F = us ? 1 : 4.4482216152605, M = us ? 1 : 1.3558179483314, A = us ? 1 : 6.4516, g = new GB('t', '', us ? 'US' : 'SI'); g.n('s', 'fe.sec.rect', 0, 0, { consts: { Width: 14 * L, Depth: 24 * L } }); g.n('rc', 'fe.rc.section', 1, 0, { consts: { fc: 4 * S, fy: 60 * S, 'Side Cover': 1.5 * L, Bars: ['bottom 4 #8 at 2.5 in'] } }); g.w('s', 'rc', 'Section'); g.n('t', 'fe.rc.torsion', 2, 0, { consts: { Stirrups: '#4 2 legs at 5 in', fyt: 60 * S, Tu: 28 * M, Vu: 57.14 * F, Cover: 1.5 * L, 'Long Steel': 1.3 * A } }); g.w('rc', 't', 'Section'); const e = new Engine(); await e.run(g.p); return { o: (n: string) => e.outputs(g.ids.t)[registry.get('fe.rc.torsion')!.outputs.findIndex(q => q.name === n)]?.first() as any, st: () => e.status(g.ids.t) }; };
    const a = await run(true), b = await run(false); expect(a.st().state, a.st().messages.join()).not.toBe('error'); for (const [n, f] of [['phiTn', 1.3558179483314], ['Threshold', 1.3558179483314], ['Cracking', 1.3558179483314], ['Design Torsion', 1.3558179483314], ['Long Required', 6.4516], ['Spacing', 25.4], ['Ratio', 1]] as [string, number][]) near(b.o(n), a.o(n) * f, 1e-7); expect(a.o('OK')).toBe(true); near(a.o('Long Required'), 1.265, 2e-3);
    const t = JSON.stringify((a.o('Report') as TableValue).rows); for (const q of ['22.7.7.1', '9.6.4.3', '9.7.6.3.3', 'A_{oh}', '22.7.6.1.2']) expect(t).toContain(q); expect(t).not.toMatch(/NaN|undefined|Infinity/);
  });
});

describe('guards from the independent review', () => {
  it('what fails in shear fails here too: legs across a wide web, an axial force beyond the section', () => {
    const q = tor(make(rect(36, 20), { bars: ['bottom 6 #8 at 2.5', 'top 6 #8 at 2.5'] }), { Tu: 60 * KFT, Vu: 80000, stirrups: st('#5 2 legs at 4') }); expect(q.ok).toBe(false); expect(q.fails.join()).toMatch(/across the width/);
    const a = tor(make(rect(14, 24), { bars: ['bottom 3 #8 at 2.5', 'top 2 #8 at 2.5'] }), { Tu: 30 * KFT, Vu: 30000, Nu: -5000000, stirrups: st('#4 2 legs at 5') }); expect(a.ok).toBe(false); expect(a.fails.join()).toMatch(/axial force alone/);
  });
});
