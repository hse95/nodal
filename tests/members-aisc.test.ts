import { describe, it, expect } from 'vitest';
import { findShape, builtUpI, SteelShape } from '../src/design/shapes';
import { check, compression, tension, flexure, shear, torsion, MemberData, Demand } from '../src/design/aisc360';
import { checkW, findW, wNames } from '../src/design/steel';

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
  it('E.2, E.3 welded I-shapes with a slender web and with slender flanges', () => {
    const a = compression(builtUpI(17, 8, 0.25, 1), M({ Lcx: 180, Lcy: 180 })); near(a.Fe, 38.3); near(a.Fcr, 28.9); near(a.Ae, 19.2); near(a.Rn, 555);
    const b = compression(builtUpI(8, 10.5, 0.25, 0.375), M({ Lcx: 180, Lcy: 180 })); near(b.Fe, 65.9); near(b.Fcr, 36.4); expect(b.slender).toBe(true); near(b.Ae, 9.69); near(b.Rn, 353);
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

const dem = (o: Partial<Demand>): Demand => ({ P: 0, Mx: 0, My: 0, Vx: 0, Vy: 0, T: 0, ...o });
const FAMILY = ['W14x90', 'W10x12', 'W18x50', 'S12x35', 'M12.5x12.4', 'HP12x53', 'C12x20.7', 'MC18x42.7', 'WT7x34', 'WT7x15', 'ST6x25', 'L6x4x1/2', 'L4x4x1/4', 'L8x4x7/16', '2L4x3x3/8x3/8LLBB', '2L5x3x1/4x3/4SLBB', 'HSS8x4x1/4', 'HSS12x8x3/16', 'HSS6.625x0.280', 'Pipe8STD'];
/** Largest jump of a function over tiny steps across the points where its formulas change; `f` must be continuous there. */
const continuous = (f: (x: number) => number, at: number[], what: string, tol = 2e-3) => { for (const x of at) { const a = f(x * (1 - 1e-9)), b = f(x * (1 + 1e-9)); expect(Math.abs(a - b) / Math.abs(a), `${what} at ${x}: ${a} and ${b}`).toBeLessThan(tol); } };

describe('the new checks against the earlier ones and against the equations written out here', () => {
  it('W-shapes: every strength and ratio equals that of the AISC 360 Check of earlier versions (360-16), for all 289 shapes', () => {
    let n = 0; for (const name of wNames()) for (const method of ['LRFD', 'ASD'] as const) for (const [Fy, Lb, Lx, Ly, Cb, P, Mx, My, V] of [[50, 60, 180, 120, 1, -200, 900, 100, 40], [50, 240, 300, 240, 1.3, -80, 400, 0, 20], [36, 500, 700, 500, 1.1, 50, 200, 60, 10], [65, 0, 0, 0, 1, 0, 700, 0, 90]]) {
      const w = findW(name)!, o = checkW(w, { Fy, Lb, Lcx: Lx, Lcy: Ly, Cb, Pr: P, Mrx: Mx, Mry: My, Vr: V, method }); if (o.web !== 'compact') continue; n++;
      const r = check(S(name), { Fy, Lb, Lcx: Lx, Lcy: Ly, Cb, method, edition: '360-16' }, dem({ P, Mx, My, Vy: V }));
      near(r.ratios.axial, o.ratios.axial || 1e-300, P === 0 ? 1 : 1e-9); near(r.ratios.mx, o.ratios.flexureX, 1e-9); if (My) near(r.ratios.my, o.ratios.flexureY, 1e-9); near(r.ratios.vy, o.ratios.shear, 1e-9); near(r.ratios.combined, o.ratios.combined, 1e-9);
    }
    expect(n).toBeGreaterThan(2000);
  });
  it('360-22 differs from 360-16 only for slender flanges in minor-axis bending (F6-4: 0.70 against 0.69)', () => {
    for (const n of FAMILY.filter(x => !/^L/.test(x))) for (const ax of ['x', 'y'] as const) { const m = M({ Lb: 100, Lcx: 200, Lcy: 200 }); expect(flexure(S(n), { ...m, edition: '360-22' }, ax).Rn).toBe(flexure(S(n), { ...m, edition: '360-16' }, ax).Rn); expect(compression(S(n), { ...m, edition: '360-22' }).Rn).toBe(compression(S(n), { ...m, edition: '360-16' }).Rn); }
    const g = builtUpI(20, 20, 0.5, 0.375), a = flexure(g, M({ edition: '360-22' }), 'y').Rn, b = flexure(g, M({ edition: '360-16' }), 'y').Rn; near(a / b, 0.70 / 0.69, 1e-12); near(a, 0.70 * 29000 / (20 / 0.75) ** 2 * g.Sy, 1e-12);
  });
  it('channel: flexural-torsional buckling with the shear center from the plates', () => {
    // E4-3 written out for C10x20, 10 ft: Fex from rx, Fez with Cw, H = 1 − xo²/ro²; xo = x̄ + eo of the tables (0.606 + 0.636 in.).
    const s = S('C10x20'), L = 120, xo = 0.606 + 0.636, ro2 = xo ** 2 + (s.Ix + s.Iy) / s.A, H = 1 - xo ** 2 / ro2, Fex = Math.PI ** 2 * 29000 / (L / s.rx) ** 2, Fez = (Math.PI ** 2 * 29000 * s.Cw / L ** 2 + 11200 * s.J) / (s.A * ro2), Fe = (Fex + Fez) / (2 * H) * (1 - Math.sqrt(1 - 4 * Fex * Fez * H / (Fex + Fez) ** 2));
    const r = compression(s, M({ Lcx: L, Lcy: 1, Lcz: L })); expect(r.governs.name).toBe('flexural-torsional buckling'); near(r.Fe, Fe, 0.01);
  });
  it('W-shape with a long torsional length: E4-2', () => { const s = S('W14x90'), r = compression(s, M({ Lcx: 100, Lcy: 100, Lcz: 600 })), Fe = (Math.PI ** 2 * 29000 * s.Cw / 600 ** 2 + 11200 * s.J) / (s.Ix + s.Iy); expect(r.governs.name).toBe('torsional buckling'); near(r.Fe, Fe, 1e-12); expect(compression(s, M({ Lcx: 100, Lcy: 100, Lcz: 100 })).governs.name).toContain('flexural'); });
  it('single angles: E5 slenderness for all four cases, and its limits', () => {
    // L6x4x1/2: rx = 1.91, ry = 1.14 in., leg ratio 1.5. Connected through the long leg: ra = ry.
    const s = S('L6x4x1/2'), sl = (angle: MemberData['angle'], L: number) => compression(s, M({ Fy: 36, Lcx: L, Lcy: L, angle })).slenderness;
    near(sl('a-long', 60), 72 + 0.75 * 60 / s.ry, 1e-12); near(sl('a-long', 120), 32 + 1.25 * 120 / s.ry, 1e-12); near(sl('b-long', 60), 60 + 0.8 * 60 / s.ry, 1e-12); near(sl('b-long', 120), 45 + 120 / s.ry, 1e-12);
    near(sl('a-short', 120), Math.max(72 + 0.75 * 120 / s.rx + 4 * (1.5 ** 2 - 1), 0.95 * 120 / s.rz!), 1e-12); near(sl('b-short', 120), Math.max(60 + 0.8 * 120 / s.rx + 6 * (1.5 ** 2 - 1), 0.82 * 120 / s.rz!), 1e-12);
    const far = compression(s, M({ Fy: 36, Lcx: 180, Lcy: 180, angle: 'a-long' })); expect(far.covered).toBe(false); expect(far.notes.join()).toMatch(/200/); expect(compression(S('L8x4x1/2'), M({ Fy: 36, Lcx: 60, Lcy: 60, angle: 'a-long' })).covered).toBe(false);
  });
  it('slender web (F5) and slender flange of a welded girder, written out', () => {
    const s = builtUpI(62, 12, 0.375, 1), Fy = 50, h = 60, lw = h / 0.375, r = Math.sqrt(29000 / Fy), aw = h * 0.375 / (12 * 1), Rpg = 1 - aw / (1200 + 300 * aw) * (lw - 5.7 * r), rt = 12 / Math.sqrt(12 * (1 + aw / 6)), Lp = 1.1 * rt * r, Lr = Math.PI * rt * Math.sqrt(29000 / 35);
    near(flexure(s, M({}), 'x').Rn, Rpg * Fy * s.Sx, 1e-12); const Lb = (Lp + Lr) / 2; near(flexure(s, M({ Lb }), 'x').Rn, Rpg * s.Sx * (50 - 15 * 0.5), 1e-9); near(flexure(s, M({ Lb: 2 * Lr }), 'x').Rn, Rpg * s.Sx * Math.PI ** 2 * 29000 / (2 * Lr / rt) ** 2, 1e-9);
  });
  it('tee with the stem in compression: LTB, stem buckling and yield (F9), and the y axis by the Commentary', () => {
    const s = S('WT7x34'), Lb = 120, B = -2.3 * s.d / Lb * Math.sqrt(s.Iy / s.J), Mcr = 1.95 * 29000 / Lb * Math.sqrt(s.Iy * s.J) * (B + Math.sqrt(1 + B * B)), lam = s.d / s.tw, r = Math.sqrt(29000 / 50), Fcr = lam <= 0.84 * r ? 50 : (1.43 - 0.515 * lam / r) * 50;
    const c = flexure(s, M({ Lb }), 'x', false); near(c.Rn, Math.min(50 * s.Sx, Mcr, Fcr * s.Sx), 1e-12); expect(flexure(s, M({ Lb }), 'x', true).Rn).toBeGreaterThan(c.Rn);
    const My = 50 * s.Sy, My2 = Math.PI / 400 * Math.sqrt(29000 * s.Iy * 11200 * s.J), y = flexure(s, M({ Lb: 400 }), 'y'); near(y.states.find(q => q.name.startsWith('lateral'))!.value, My / My2 <= 1 ? Math.min(1.5 * My, (1.92 - 1.17 * Math.sqrt(My / My2)) * My) : (0.92 - 0.17 * My2 / My) * My2, 1e-12);
    // Reversed curvature: the stem is in compression elsewhere in the unbraced length, so the smaller strength counts at every station.
    expect(flexure(s, M({ Lb: 400, reversed: true }), 'x', true).Rn).toBeLessThan(flexure(s, M({ Lb: 400 }), 'x', true).Rn);
  });
});
describe('limits, continuity and symmetry', () => {
  it('compression falls steadily with length, starts at the squash load and is continuous between its formulas', () => {
    for (const n of FAMILY) { const s = S(n), P = (L: number) => compression(s, M({ Lcx: L, Lcy: L })).Rn; let last = P(0); expect(last, n).toBeLessThanOrEqual(50 * s.A * (1 + 1e-12)); for (let L = 6; L < 700; L += 6) { const q = P(L); expect(q, `${n} ${L}`).toBeLessThanOrEqual(last * (1 + 1e-9)); expect(q).toBeGreaterThan(0); expect(last - q, `${n} jump at ${L}`).toBeLessThan(0.12 * P(0)); last = q; } }
    // The two column curves meet at Fy/Fe = 2.25 to 0.03 %.
    const s = S('W14x90'); continuous(L => compression(s, M({ Lcx: 0, Lcy: L })).Rn, [Math.sqrt(2.25 * Math.PI ** 2 * 29000 / 50) * s.ry], 'E3');
  });
  it('flexure is continuous at Lp and Lr, and never above the plastic moment', () => {
    for (const n of FAMILY.filter(x => !/^L/.test(x))) { const s = S(n), Mn = (L: number) => flexure(s, M({ Lb: L }), 'x').Rn, top = Mn(0); let last = top; for (let L = 3; L < 900; L += 3) { const q = Mn(L); expect(q, `${n} ${L}`).toBeLessThanOrEqual(last * (1 + 1e-9)); expect(last - q, `${n} jump at ${L}`).toBeLessThan(0.06 * top); last = q; } expect(top).toBeLessThanOrEqual(50 * s.Zx * (1 + 1e-12)); }
    const g = S('W18x50'), r = Math.sqrt(580), Lp = 1.76 * g.ry * r, q = g.J / (g.Sx * g.ho!), Lr = 1.95 * g.rts! * 29000 / 35 * Math.sqrt(q + Math.sqrt(q * q + 6.76 * (35 / 29000) ** 2)); continuous(L => flexure(g, M({ Lb: L }), 'x').Rn, [Lp], 'F2', 1e-6); continuous(L => flexure(g, M({ Lb: L }), 'x').Rn, [Lr], 'F2', 2e-3);
  });
  it('local buckling is continuous at the width-to-thickness limits (welded shapes of varying thickness)', () => {
    const r = Math.sqrt(580), web = (l: number) => builtUpI(42, 14, 40 / l, 1), fl = (l: number) => builtUpI(30, 2 * 0.75 * l, 0.5, 0.75);
    // Web: F2 to F4 at λpw, F4 to F5 at λrw.
    continuous(l => flexure(web(l), M({}), 'x').Rn, [3.76 * r], 'web λp', 1e-3); continuous(l => flexure(web(l), M({}), 'x').Rn, [5.70 * r], 'web λr', 1e-3); continuous(l => flexure(web(l), M({ Lb: 200 }), 'x').Rn, [5.70 * r], 'web λr with LTB', 0.03);
    continuous(l => flexure(fl(l), M({}), 'x').Rn, [0.38 * r], 'flange λp', 1e-6); continuous(l => flexure(fl(l), M({}), 'y').Rn, [0.38 * r], 'flange λp, y', 1e-6); continuous(l => flexure(fl(l), M({}), 'y').Rn, [r], 'flange λr, y (0.7Fy against 0.70E/λ²)', 1e-9);
    // Compression: E7 begins where the element is still fully effective.
    for (const f of [web, fl]) { let last = 0; for (let l = 8; l < 200; l *= 1.01) { const s = f === web ? web(Math.max(20, l)) : fl(Math.min(l, 60)), q = compression(s, M({ Lcx: 60, Lcy: 60 })); const e = q.Ae / s.A; expect(e).toBeLessThanOrEqual(1 + 1e-12); if (last) expect(Math.abs(e - last)).toBeLessThan(0.02); last = e; } }
  });
  it('HSS: compact, noncompact and slender limits of round and rectangular shapes meet', () => {
    const round = (D: number): SteelShape => { const t = 0.25, d = D * t, i = d - 2 * t, A = Math.PI / 4 * (d * d - i * i), I = Math.PI / 64 * (d ** 4 - i ** 4); return { ...S('HSS6.625x0.280'), d, bf: d, tf: t, tw: t, A, Ix: I, Iy: I, Sx: 2 * I / d, Sy: 2 * I / d, Zx: (d ** 3 - i ** 3) / 6, Zy: (d ** 3 - i ** 3) / 6, J: 2 * I, rx: Math.sqrt(I / A), ry: Math.sqrt(I / A) }; };
    continuous(D => flexure(round(D), M({}), 'x').Rn, [0.07 * 580], 'F8 λp', 0.03); continuous(D => flexure(round(D), M({}), 'x').Rn, [0.31 * 580], 'F8 λr', 0.01); continuous(D => compression(round(D), M({})).Rn, [0.11 * 580], 'E7 round', 0.013);
    const r = Math.sqrt(580), box = (l: number): SteelShape => { const t = 0.25, b = (l + 3) * t, h = 12, i = [b - 2 * t, h - 2 * t], A = b * h - i[0] * i[1], Ix = (b * h ** 3 - i[0] * i[1] ** 3) / 12; return { ...S('HSS12x8x3/16'), d: h, bf: b, tf: t, tw: t, A, Ix, Sx: Ix / 6, Zx: (b * h * h - i[0] * i[1] ** 2) / 4 }; };
    continuous(l => flexure(box(l), M({}), 'x').Rn, [1.12 * r], 'F7 λp', 2e-3); continuous(l => flexure(box(l), M({}), 'x').Rn, [1.40 * r], 'F7 λr', 0.02);
  });
  it('shear coefficients meet at their limits', () => { for (const kv of [1.2, 5]) { const q = Math.sqrt(kv * 580), s = (l: number): SteelShape => (kv === 1.2 ? { ...S('WT7x34'), d: 10, tw: 10 / l } : { ...S('HSS12x8x3/16'), d: 12, tf: 12 / (l + 3) }); continuous(l => shear(s(l), M({}), 'y').Rn / (kv === 1.2 ? 100 / l : 2 * l * (12 / (l + 3)) ** 2), [1.10 * q, 1.37 * q], `Cv2, kv = ${kv}`, 3e-3); } });
  it('interaction: H1-1a and H1-1b meet at Pr/Pc = 0.2, and ratios do not depend on the signs for symmetric shapes', () => {
    // The two lines cross at Pr/Pc = 0.2 where the ratio is 1, so that no member changes between passing and failing there.
    const s = S('W12x58'), m = M({ Lcx: 150, Lcy: 150, Lb: 100 }), Pc = compression(s, m).avail, Mc = flexure(s, m, 'x').avail; continuous(k => check(s, m, dem({ P: -k * Pc, Mx: 0.9 * Mc })).ratios.combined, [0.2], 'H1', 1e-6); near(check(s, m, dem({ P: -0.2 * Pc, Mx: 0.9 * Mc })).ratios.combined, 1, 1e-12);
    for (const n of ['W12x58', 'HSS8x4x1/4', 'HP12x53', 'Pipe8STD']) { const base = check(S(n), m, dem({ P: -20, Mx: 100, My: 30, Vx: 2, Vy: 5 })).ratio; for (const [a, b, c, d] of [[-1, 1, 1, 1], [1, -1, 1, 1], [-1, -1, -1, -1]]) near(check(S(n), m, dem({ P: -20, Mx: 100 * a, My: 30 * b, Vx: 2 * c, Vy: 5 * d })).ratio, base, 1e-12); }
  });
  it('round shapes: the direction of the moment does not matter', () => { const m = M({ Lcx: 100, Lcy: 100, Lb: 100, Lv: 100 }); const f = (a: number) => check(S('HSS6.625x0.280'), m, dem({ P: -30, Mx: 200 * Math.cos(a), My: 200 * Math.sin(a), Vx: 5 * Math.sin(a), Vy: 5 * Math.cos(a) })).ratio; for (const a of [0.3, 1, 2, 4]) near(f(a), f(0), 1e-12); });
  it('single angles: exchanging the legs of an equal-leg angle changes nothing, and an unequal angle is weaker with its long leg in compression', () => {
    const e = S('L4x4x3/8'), m = M({ Fy: 36, Lcx: 80, Lcy: 80, Lb: 80 }), r = (Mx: number, My: number, s = e, P = 0) => check(s, m, dem({ Mx, My, P })).ratio; for (const [a, b] of [[10, 4], [-10, 4], [5, -9], [7, 0]]) near(r(a, b), r(b, a), 1e-9);
    const u = S('L8x4x1/2'), g = [Math.cos(Math.atan(u.tanA!)), Math.sin(Math.atan(u.tanA!))]; expect(r(100 * g[0], -100 * g[1], u)).toBeGreaterThan(r(-100 * g[0], 100 * g[1], u));
    // Moments about the principal axes add up with the axial force at one of the three corners.
    const c = check(e, m, dem({ P: -10, Mx: 8, My: 3 })); expect(c.ratio).toBeGreaterThan(c.ratios.axial); expect(c.ratio).toBeLessThanOrEqual(c.ratios.axial + c.ratios.mx + c.ratios.my + 1e-12);
  });
  it('LRFD and ASD strengths are in the ratio φΩ = 1.503 (1.5 for rolled webs in shear)', () => { for (const n of FAMILY) { const m = M({ Lcx: 100, Lcy: 100, Lb: 100 }); near(compression(S(n), m).avail / compression(S(n), { ...m, method: 'ASD' }).avail, 0.9 * 1.67, 1e-12); near(shear(S(n), m, 'y').avail / shear(S(n), { ...m, method: 'ASD' }, 'y').avail, S(n).kind === 'I' && S(n).name !== 'M12.5x12.4' ? 1.5 : 1.503, 1e-9); } });
});
describe('unusual input', () => {
  it('no force gives a ratio of zero, and round-off forces do not create a check', () => { const r = check(S('W12x58'), M({}), dem({})); expect(r.ratio).toBe(0); expect(r.ok).toBe(true); expect(check(S('W12x58'), M({}), dem({ P: 1e-10, Vx: -1e-12 })).governs).toBe('no force'); });
  it('refuses impossible data with a message', () => { expect(() => check(S('W12x58'), M({ Fy: 0 }), dem({ P: 1 }))).toThrow(/Fy/); expect(() => check(S('W12x58'), M({ Lb: -1 }), dem({ P: 1 }))).toThrow(/negative/); expect(() => torsion(S('W12x58'), M({}))).toThrow(/HSS/); });
  it('marks what the Specification section does not cover, and never passes it', () => {
    const c = S('C12x20.7'), hi = check(c, M({ Fy: 130 }), dem({ Mx: 1 })); expect(hi.covered).toBe(false); expect(hi.ok).toBe(false); expect(hi.notes.join()).toMatch(/not compact/);
    const box = { ...S('HSS12x8x3/16'), tf: 0.05, tw: 0.05 }; expect(check(box, M({}), dem({ Mx: 1 })).covered).toBe(false); expect(torsion({ ...box, tf: 0.04 }, M({})).covered).toBe(false);
  });
  it('torsion of an open section is reported, not silently ignored; torsion of HSS is checked', () => { expect(check(S('W12x58'), M({}), dem({ Mx: 100, T: 60 })).notes.join()).toMatch(/Torsion of open sections/); const h = check(S('HSS8x4x1/4'), M({ Lcx: 60, Lcy: 60 }), dem({ T: 300 })); expect(h.ratio).toBeGreaterThan(0.5); expect(h.equation).toBe('H3-6'); });
  it('a member with a shorter unbraced length is never weaker, for random members and forces', () => {
    // Not for angles: a smaller term can relieve less at the corner that governs (H2-1 has signs), nor for 2L (fixed connectors).
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; for (let i = 0; i < 1500; i++) { const s = S(FAMILY[Math.floor(rnd() * FAMILY.length)]), L = 400 * rnd(), d = dem({ P: (rnd() - 0.6) * 20 * s.A, Mx: (rnd() - 0.5) * 60 * s.Sx, My: (rnd() - 0.5) * 30 * s.Sy, Vy: 5 * rnd(), Vx: 3 * rnd() }), f = (k: number) => check(s, M({ Lcx: k * L, Lcy: k * L, Lb: k * L }), d); const a = f(1), b = f(0.7); expect(Number.isFinite(a.ratio), s.name).toBe(true); if (s.kind !== '2L' && s.kind !== 'L') expect(b.ratio, `${s.name} ${JSON.stringify(d)} ${L}`).toBeLessThanOrEqual(a.ratio * (1 + 1e-9)); }
  });
});
