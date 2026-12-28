import { describe, it, expect } from 'vitest';
import { findShape, builtUpI, SteelShape } from '../src/design/shapes';
import { check, compression, tension, flexure, shear, torsion, MemberData } from '../src/design/aisc360';

/**
 * Published values: AISC, Companion to the Steel Construction Manual, Volume 1: Design Examples, v15.1 (chapters D to H; Fy
 * and lengths as given there) and First Semester Design Examples v16.0 (AISC 360-22). They are printed to three
 * significant figures, and each step of an example is rounded, so the tolerance is 1 % unless stated.
 */
const S = (n: string): SteelShape => { const s = findShape(n); if (!s) throw new Error(`no shape ${n}`); return s; };
const near = (got: number, ref: number, tol = 0.01) => expect(Math.abs(got - ref) / Math.abs(ref), `computed ${got}, published ${ref}`).toBeLessThanOrEqual(tol);
const M = (o: Partial<MemberData>): MemberData => ({ Fy: 50, Lcx: 0, Lcy: 0, Lb: 0, ...o });
const both = (f: (m: MemberData) => { avail: number }, m: Partial<MemberData>, lrfd: number, asd: number, k = 1, tol = 0.01) => { near(f(M(m)).avail / k, lrfd, tol); near(f(M({ ...m, method: 'ASD' })).avail / k, asd, tol); };

describe('chapter D and E: published examples', () => {
  it('D.1, D.2, D.3, D.6 tension yielding and rupture', () => {
    both(m => tension(S('W8x21'), m), {}, 277, 184); both(m => tension(S('L4x4x1/2'), m), {}, 169, 113); both(m => tension(S('WT6x20'), m), {}, 263, 175); both(m => tension(S('2L4x4x1/2'), m), {}, 338, 225);
    const u = tension(S('W8x21'), M({ Fu: 65, Ae: 211 / 0.75 / 65 })); near(u.avail, 211, 1e-9); expect(u.governs.name).toBe('tension rupture'); expect(u.phi).toBe(0.75);
  });
  it('E.1C, E.1D W-shapes', () => { const r = compression(S('W14x132'), M({ Lcx: 360, Lcy: 360 })); near(r.avail, 892); near(compression(S('W14x90'), M({ Lcx: 360, Lcy: 180 })).avail, 927); near(compression(S('W14x90'), M({ Lcx: 360, Lcy: 180, method: 'ASD' })).avail, 617); });
  it('E.5 double angle 2L4x3-1/2x3/8 LLBB with a 3/4 in. gap and two connectors', () => {
    const s = S('2L4x3-1/2x3/8x3/4LLBB'), r = compression(s, M({ Fy: 36, Lcx: 96, Lcy: 96, connectors: 2 }));
    near(s.ry, 1.69); near(s.H!, 0.813); near(r.Fe, 48.5); near(r.Fcr, 26.4); near(r.Rn, 142); near(r.avail, 128); expect(r.governs.name).toContain('about x');
    // About the y axis alone: E4-3 with the published Fey = 76.9 ksi (modified slenderness 61.0), Fez = 102 ksi and H = 0.813.
    const y = compression(s, M({ Fy: 36, Lcx: 1, Lcy: 96, connectors: 2 })), Fe = (76.9 + 102) / (2 * 0.813) * (1 - Math.sqrt(1 - 4 * 76.9 * 102 * 0.813 / (76.9 + 102) ** 2)); expect(y.governs.name).toContain('torsional'); near(y.Fe, Fe);
  });
  it('E.6 double angle 2L5x3x1/4 with a slender leg', () => { const r = compression(S('2L5x3x1/4x3/4LLBB'), M({ Fy: 36, Lcx: 96, Lcy: 96, connectors: 2 })); near(r.Fe, 26.8, 0.02); near(r.Fcr, 20.5); near(r.Ae, 3.66); near(r.Rn, 75.0); near(r.avail, 67.5); });
  it('E.7, E.8 tees', () => {
    both(m => compression(S('WT7x34'), m), { Lcx: 240, Lcy: 240 }, 128, 85.0); const s = compression(S('WT7x34'), M({ Lcx: 240, Lcy: 240 })); near(s.Fe, 16.2); near(s.Fcr, 14.2);
    const r = compression(S('WT7x15'), M({ Lcx: 240, Lcy: 240 })); near(r.Fe, 10.5); near(r.Fcr, 9.21); near(r.Rn, 40.7); expect(r.slender).toBe(true); expect(r.Ae).toBe(4.42); expect(r.governs.name).toContain('flexural-torsional');
  });
  it('E.9, E.10 rectangular HSS, without and with slender walls', () => {
    both(m => compression(S('HSS12x10x3/8'), m), { Lcx: 192, Lcy: 192 }, 556, 370);
    const t = S('HSS12x8x3/16'); for (const [ft, Fcr, Ae, Pn] of [[24, 29.1, 5.77, 168], [18, 36.9, 5.35, 197], [40, 12.2, 6.76, 82.5]]) { const r = compression(t, M({ Lcx: 12 * ft, Lcy: 12 * ft })); near(r.Fcr, Fcr); near(r.Ae, Ae); near(r.Rn, Pn); }
  });
  it('E.11 pipe', () => both(m => compression(S('Pipe10STD'), m), { Fy: 35, Lcx: 360, Lcy: 360 }, 221, 147));
  it('E.14 single angle L8x4x1/2 (concentric strength)', () => { const r = compression(S('L8x4x1/2'), M({ Fy: 36, Lcx: 60, Lcy: 60 })); near(r.Fe, 59.3); near(r.Fcr, 27.9); near(r.Ae, 5.61); near(r.Rn, 157); near(r.avail, 141); });
});
describe('chapter F: published examples', () => {
  it('F.2 channel C15x33.9', () => { const s = S('C15x33.9'); both(m => flexure(s, m, 'x'), { Fy: 36 }, 137, 91.0, 12); both(m => flexure(s, m, 'x'), { Fy: 36, Lb: 60 }, 131, 86.8, 12); });
  it('F.3B, F.5 W-shapes', () => { both(m => flexure(S('W21x48'), m, 'x'), {}, 398, 265, 12); both(m => flexure(S('W12x58'), m, 'y'), {}, 122, 81.4, 12); });
  it('F.6, F.7B, F.8B HSS with compact, noncompact and slender flanges', () => {
    both(m => flexure(S('HSS3-1/2x3-1/2x1/8'), m, 'x'), {}, 7.21, 4.79, 12, 0.02);
    const r = flexure(S('HSS10x6x3/16'), M({ Lb: 252, Cb: 1.14 }), 'x'); near(r.Rn, 796); near(r.avail / 12, 59.8); expect(r.states.find(s => s.name.startsWith('lateral'))!.value).toBeCloseTo(900, 6);
    const q = flexure(S('HSS8x8x3/16'), M({}), 'x'); near(q.Rn, 605); near(q.avail / 12, 45.4);
  });
  it('F.9B pipe 8 x-strong', () => both(m => flexure(S('Pipe8XS'), m, 'x'), { Fy: 35 }, 81.4, 54.1, 12));
  it('F.10 tee WT5x6 with the stem in tension', () => { const r = flexure(S('WT5x6'), M({}), 'x', true); near(r.Rn, 97.6); near(r.avail / 12, 7.32); });
  it('F.11C single angle L4x4x1/4 about both axes, no restraint', () => {
    const s = S('L4x4x1/4'), base = { Fy: 36, Lcx: 72, Lcy: 72, Lb: 72, Cb: 1.14 }, r = check(s, M(base), { P: 0, Mx: 0.945 * 12, My: 0.540 * 12, Vx: 0, Vy: 0, T: 0 });
    near(r.mx!.Rn, 79.4); near(r.my!.Rn, 42.0); near(r.my!.states.find(x => x.ref === 'F10-6')!.value, 45.0); near(r.mx!.states.find(x => x.ref === 'F10-6')!.value, 92.5); near(r.ratio, 0.381); expect(r.equation).toBe('H2-1');
    near(check(s, M({ ...base, method: 'ASD' }), { P: 0, Mx: 0.734 * 12, My: 0.243 * 12, Vx: 0, Vy: 0, T: 0 }).ratio, 0.417);
  });
  it('F.15 welded plate girder: noncompact web (F4) and shear', () => {
    const g = builtUpI(66, 14, 0.5, 2), m = M({ Lb: 150, Cb: 1.25 }), r = flexure(g, m, 'x'), v = shear(g, m, 'y');
    near(g.Ix, 67300); near(g.Sx, 2040); near(g.Zx, 2270); near(g.J, 77.3, 0.015); near(r.Rn / 12, 8760, 0.01); near(r.avail / 12, 7880, 0.01); near(v.Rn, 489); near(v.avail, 440);
  });
});
describe('chapter G and H: published examples', () => {
  it('G.1 to G.7', () => {
    both(m => shear(S('W24x62'), m, 'y'), {}, 306, 204); both(m => shear(S('C15x33.9'), m, 'y'), {}, 162, 108); both(m => shear(S('C15x33.9'), m, 'y'), { Fy: 36 }, 117, 77.8);
    both(m => shear(S('L5x3x1/4'), m, 'y'), { Fy: 36 }, 24.3, 16.2); both(m => shear(S('HSS6x4x3/8'), m, 'y'), {}, 93.6, 62.3); both(m => shear(S('HSS16.000x0.375'), m, 'y'), { Fy: 46, Lv: 192 }, 213, 142);
    both(m => shear(S('W21x48'), m, 'x'), {}, 189, 126); both(m => shear(S('C9x20'), m, 'x'), { Fy: 36 }, 42.6, 28.3);
  });
  it('H.1B, H.3, H.4 combined forces on W-shapes', () => {
    const d = (P: number, Mx: number, My: number) => ({ P, Mx: 12 * Mx, My: 12 * My, Vx: 0, Vy: 0, T: 0 });
    const a = check(S('W14x99'), M({ Lcx: 168, Lcy: 168, Lb: 168 }), d(-400, 250, 80)); near(a.ratio, 0.929); expect(a.equation).toBe('H1-1a'); near(check(S('W14x99'), M({ Lcx: 168, Lcy: 168, Lb: 168, method: 'ASD' }), d(-267, 167, 53.3)).ratio, 0.933);
    // H.3: Cb = 1.41 of the example includes the increase for tension of Section H1.2.
    const b = check(S('W14x82'), M({ Lcx: 360, Lcy: 360, Lb: 360, Cb: 1.41 }), d(174, 192, 67.6)); near(b.ratio, 0.873); expect(b.equation).toBe('H1-1b');
    near(check(S('W10x33'), M({ Lcx: 168, Lcy: 168, Lb: 168, Cb: 1.14 }), d(-0.119 * 253, 91.8, 13.1)).ratio, 0.979);
  });
  it('H.5 torsion of HSS, alone and combined', () => {
    const q = S('HSS6x4x1/4'); both(m => torsion(q, m), {}, 273, 181); both(m => torsion(S('HSS5.000x0.250'), m), { Fy: 46, Lv: 168 }, 197, 131);
    const c = (Mx: number, Vy: number, T: number) => check(q, M({ Lb: 96, Lcx: 96, Lcy: 96 }), { P: 0, Mx, My: 0, Vx: 0, Vy, T });
    near(c(0, 11.0, 66.2).ratios.combined, 0.166); near(c(84.6, 9.07, 0.2001 * 273).ratios.combined, 0.333, 0.015); expect(c(84.6, 9.07, 60).equation).toBe('H3-6');
  });
});
