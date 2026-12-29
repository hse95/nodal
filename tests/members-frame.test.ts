import { describe, it, expect } from 'vitest';
import '../src/components';
import { v, V3, xRotate, xPoint } from '../src/geom/vec';
import { buildModel, ElementPart, FEModel, material, secRect, LoadPart, SupportPart } from '../src/fe/model';
import { beam, beamChain, support, pointLoad, lineLoad, combo, gravityLoad, pressureLoad, shell, diaphragm } from '../src/fe/parts';
import { solveStatic, solveSecondOrder } from '../src/fe/analysis';
import { memberForces, kinOf } from '../src/fe/post';
import { executeJob } from '../src/fe/client';
import { findShape, sectionOf } from '../src/design/shapes';
import { physicalMembers, forcesAt, stations, cbFactor } from '../src/design/physical';
import { checkSteel, steelDesign, DEFAULT_SETTINGS, SteelOptions, SteelSettings, designCases } from '../src/design/steel-frame';
import { solveDirect, notionalLoads, tauB, crossSectionStrength } from '../src/design/direct';
import type { FEResult } from '../src/fe/system';

const near = (got: number, ref: number, tol = 1e-9) => expect(Math.abs(got - ref) / Math.max(Math.abs(ref), 1e-300), `computed ${got}, reference ${ref}`).toBeLessThanOrEqual(tol);
const A992 = material('Steel', 200e9, 0.3, 7850, 345e6, 1.2e-5), S = (n: string) => sectionOf(findShape(n)!), IN = 0.0254;
const OPT: SteelOptions = { method: 'LRFD', edition: '360-22', settings: [] }, set = (o: Partial<SteelSettings>): SteelSettings => ({ ...DEFAULT_SETTINGS, ...o });
const simple = (L: number, n: number, name: string, loads: LoadPart[]): FEModel => buildModel(beamChain(v(), v(L, 0, 0), n, A992, S(name), { id: 'b' }), [support(v(), 'ux uy uz rx'), support(v(L, 0, 0), 'uy uz')], loads);

describe('second-order member moments (post.ts)', () => {
  it('the moment at both ends of every element is in equilibrium on the deflected shape: a cantilever with an axial load has no moment at its tip', () => {
    // Before version 0.16 the term N times the deflection was missing inside elements: the tip of this column showed 54 kN m.
    const L = 5, H = 1e4, P = 5e5, m = material('S', 210e9, 0.3, 0, 355e6, 0), EI = 210e9 * 0.15 ** 4 / 12, k = Math.sqrt(P / EI);
    for (const n of [1, 2, 8]) {
      const model = buildModel(beamChain(v(), v(0, 0, L), n, m, secRect(0.15, 0.15)), [support(v(), 'fixed')], [pointLoad(v(0, 0, L), v(H, 0, -P))]), c = solveSecondOrder(model, { kind: 'second-order' }).cases[0], end = (e: number, last: boolean) => memberForces(model, c, e, last ? kinOf(model, e).L : 0)[4];
      expect(Math.abs(end(n - 1, true))).toBeLessThan(1e-3); for (let e = 0; e + 1 < n; e++) near(end(e, true), end(e + 1, false), 1e-6);
      // Exact moment of the beam-column at every station: H (tan kL cos kx − sin kx)/k.
      if (n === 8) for (let e = 0; e < n; e++) for (const t of [0.25, 0.5, 0.8]) { const x = (e + t) * L / n; near(-memberForces(model, c, e, t * L / n)[4], H * (Math.tan(k * L) * Math.cos(k * x) - Math.sin(k * x)) / k, 1e-4); }
    }
  });
  it('linear results are unchanged', () => { const m = simple(6, 3, 'W12x26', [lineLoad(v(0, 0, -1e4)), pointLoad(v(6, 0, 0), v(-1e5, 0, 0))]), c = solveStatic(m).cases[0]; expect(c.axial).toBeUndefined(); near(memberForces(m, c, 1, 1)[4], 1e4 * 36 / 8, 1e-9); });
});

describe('physical members', () => {
  const run = (els: ElementPart[], sups: SupportPart[] = [support(v(), 'fixed')]) => physicalMembers(buildModel(els, sups, []));
  it('the pieces of a subdivided member are one member, also when other members are connected along it', () => {
    const l = run([...beamChain(v(), v(8, 0, 0), 4, A992, S('W12x26'), { id: 'g' }), beam(v(4, 0, 0), v(4, 3, 0), A992, S('W12x26'), { id: 'j' })]); expect(l.map(p => [p.id, p.els.length, p.L])).toEqual([['g', 4, 8], ['j', 1, 3]]); expect(l[0].joints).toEqual([4]); expect(l[0].free).toEqual([false, true]); expect(l[1].free).toEqual([false, true]);
  });
  it('separate lines in one line are one member only when nothing else is at the joint', () => {
    const two = (extra: ElementPart[] = [], id = 'b', sec = 'W12x26', sups?: SupportPart[]) => run([beam(v(), v(3, 0, 0), A992, S('W12x26'), { id: 'b' }), beam(v(3, 0, 0), v(7, 0, 0), A992, S(sec), { id }), ...extra], sups).length;
    expect(two()).toBe(1); expect(two([], 'c')).toBe(2); expect(two([], 'b', 'W12x30')).toBe(2); expect(two([beam(v(3, 0, 0), v(3, 2, 0), A992, S('W12x26'), { id: 'x' })])).toBe(3); expect(two([], 'b', 'W12x26', [support(v(), 'fixed'), support(v(3, 0, 0), 'uz')])).toBe(2);
    expect(run([beam(v(), v(3, 0, 0), A992, S('W12x26')), beam(v(3, 0, 0), v(5, 1, 0), A992, S('W12x26'))]).length).toBe(2); expect(run([beam(v(), v(3, 0, 0), A992, S('W12x26'), { relEnd: 'ry' }), beam(v(3, 0, 0), v(5, 0, 0), A992, S('W12x26'))]).length).toBe(2);
    expect(run([beam(v(), v(3, 0, 0), A992, S('W12x26')), beam(v(3, 0, 0), v(5, 0, 0), A992, S('W12x26'), { angle: Math.PI / 2 })]).length).toBe(2);
  });
  it('two chains with the same ID that touch end to end at a column stay two members, and shells count as joints', () => {
    const g = [...beamChain(v(), v(5, 0, 0), 3, A992, S('W12x26'), { id: 'g' }), ...beamChain(v(5, 0, 0), v(10, 0, 0), 3, A992, S('W12x26'), { id: 'g' })]; expect(run(g).length).toBe(1); expect(run([...g, beam(v(5, 0, -3), v(5, 0, 0), A992, S('W12x26'), { id: 'c' })]).filter(p => p.id === 'g').map(p => p.L)).toEqual([5, 5]);
    expect(run([beam(v(), v(1, 0, 0), A992, S('W12x26')), beam(v(1, 0, 0), v(2, 0, 0), A992, S('W12x26')), shell([v(1, 0, 0), v(2, 1, 0), v(1, 1, 0)], A992, 0.1)]).length).toBe(2);
  });
  it('a closed ring of equal elements does not loop forever, and every element belongs to one member', () => { const q = [v(), v(1, 0, 0), v(2, 0, 0), v(2, 2, 0), v(0, 2, 0)], l = run(q.map((a, i) => beam(a, q[(i + 1) % 5], A992, S('W12x26')))); expect(l.flatMap(p => p.els.map(e => e.e)).sort()).toEqual([0, 1, 2, 3, 4]); expect(l.length).toBe(4); });
  it('forces read along a member do not depend on how it is divided or on the direction of its pieces', () => {
    const loads = [lineLoad(v(0, 500, -9e3)), pointLoad(v(5, 0, 0), v(-3e4, 2e3, -8e3))], sup = [support(v(), 'fixed'), support(v(8, 0, 0), 'uy uz')], sec = S('W12x26'), one = [...beamChain(v(), v(5, 0, 0), 1, A992, sec), ...beamChain(v(5, 0, 0), v(8, 0, 0), 1, A992, sec)], back = [beam(v(), v(5, 0, 0), A992, sec), beam(v(8, 0, 0), v(5, 0, 0), A992, sec)], many = beamChain(v(), v(8, 0, 0), 8, A992, sec);
    const f = (els: ElementPart[]) => { const m = buildModel(els, sup, loads), r = solveStatic(m), p = physicalMembers(m); expect(p.length).toBe(1); return (x: number) => forcesAt(m, r.cases[0], p[0], x); }, a = f(one), b = f(back), c = f(many);
    for (const x of [0, 1.3, 4.9, 5.7, 8]) for (let k = 0; k < 6; k++) { expect(Math.abs(a(x)[k] - b(x)[k]), `reversed, force ${k} at ${x}`).toBeLessThan(1e-4); expect(Math.abs(a(x)[k] - c(x)[k]), `divided, force ${k} at ${x}`).toBeLessThan(1e-4); }
  });
  it('stations include the largest moment wherever it is, also between the regular stations', () => { const m = simple(7.3, 1, 'W12x26', [lineLoad(v(0, 0, -1e3), v(0, 0, -9e3))]), r = solveStatic(m), max = Math.max(...stations(m, r.cases[0], physicalMembers(m)[0], 4).map(s => s.f[4])), a = 1e3, b = 8e3 / 7.3, R = 7.3 * (1e3 / 2 + 8e3 / 6), x = (-a + Math.sqrt(a * a + 2 * b * R)) / b; near(max, R * x - a * x * x / 2 - b * x ** 3 / 6, 1e-9); });
  it('Cb: the values of Equation F1-1 for known diagrams', () => { near(cbFactor(1, 1, 1, 1), 1); near(cbFactor(1, 0.5, 0, 0.5), 12.5 / 5.5); near(cbFactor(1, 0.75, 0.5, 0.25), 12.5 / 7.5); near(cbFactor(1, 0.75, 1, 0.75), 12.5 / 11); expect(cbFactor(0, 0, 0, 0)).toBe(1); });
});

describe('steel design of models', () => {
  const beamW = 3e4, L = 9;
  it('unbraced lengths: full length, brace points, factors and lengths', () => {
    const r = solveStatic(simple(L, 6, 'W18x50', [lineLoad(v(0, 0, -beamW))])), d = (s?: Partial<SteelSettings>) => checkSteel(r, { ...OPT, settings: s ? [set(s)] : [] }).rows[0].data, Li = L / IN;
    near(d().Lb, Li); near(d().Lcx, Li); near(d().Lcy, Li); near(d().Cb!, 12.5 / 11, 1e-9); const b = d({ braces: [1 / 3, 2 / 3] }); near(b.Lb, Li / 3); near(b.Lcy, Li / 3); near(b.Lcx, Li); near(b.Cb!, 1.0135135, 1e-6);
    near(d({ Lb: 0.5 }).Cb!, 1.2987013, 1e-6); near(d({ Lb: 0.5 }).Lb, Li / 2); near(d({ Lb: 2, factors: false }).Lb, 2 / IN); expect(d({ Lb: 2, factors: false }).Cb).toBe(1); expect(checkSteel(r, { ...OPT, settings: [set({ Lb: 2, factors: false })] }).rows[0].notes.join()).toMatch(/Cb = 1/); expect(d({ Lb: 0 }).Lb).toBe(0); near(d({ Cb: 1.2 }).Cb!, 1.2); near(d({ Lcx: 2, Lcy: 0.5 }).Lcx, 2 * Li); near(d({ Lcx: 2, Lcy: 0.5 }).Lcy, Li / 2); near(d({ Lcx: 2, Lcy: 0.5 }).Lcz!, Li / 2);
  });
  it('a cantilever has Cb = 1, whatever its moment diagram', () => { const m = buildModel(beamChain(v(), v(3, 0, 0), 3, A992, S('W12x26'), { id: 'c' }), [support(v(), 'fixed')], [pointLoad(v(3, 0, 0), v(0, 0, -1e4))]); expect(checkSteel(solveStatic(m), OPT).rows[0].data.Cb).toBe(1); });
  it('joints brace a member only when asked, with a message when they are left out', () => {
    const els = [...beamChain(v(), v(9, 0, 0), 6, A992, S('W18x50'), { id: 'g' }), ...[3, 6].map(x => beam(v(x, 0, 0), v(x, 4, 0), A992, S('W12x26'), { id: 'j' }))], sups = [support(v(), 'ux uy uz rx'), support(v(9, 0, 0), 'uy uz'), support(v(3, 4, 0), 'fixed'), support(v(6, 4, 0), 'fixed')], r = solveStatic(buildModel(els, sups, [lineLoad(v(0, 0, -beamW), v(0, 0, -beamW), { ids: ['g'] })]));
    const a = checkSteel(r, OPT), b = checkSteel(r, { ...OPT, settings: [set({ ids: ['g'], joints: true })] }); near(a.rows[0].data.Lb, 9 / IN); expect(a.messages.join()).toMatch(/other members are connected/); near(b.rows[0].data.Lb, 3 / IN); expect(b.messages.join()).not.toMatch(/other members/); expect(b.rows[0].ratio).toBeLessThan(a.rows[0].ratio);
  });
  it('design does not depend on the orientation of the model in space or on the number of elements', () => {
    const axis = xRotate(v(), v(0.3, -0.5, 0.8), 0.9), T = (p: V3) => xPoint(axis, p), make = (rot: boolean, n: number) => { const f = rot ? T : (p: V3) => p; return solveStatic(buildModel(beamChain(f(v()), f(v(6, 0, 0)), n, A992, S('C12x20.7'), { id: 'b', ref: f(v(0, 0, 1)) }), [support(f(v()), 'fixed'), support(f(v(6, 0, 0)), 'fixed')], [lineLoad(f(v(0, 900, -8e3))), ...[1, 2].map(() => pointLoad(f(v(6, 0, 0)), v()))])); };
    const a = checkSteel(make(false, 3), OPT).rows[0]; for (const [rot, n] of [[true, 3], [true, 1], [false, 7]] as [boolean, number][]) { const b = checkSteel(make(rot, n), OPT).rows[0]; near(b.ratio, a.ratio, 2e-3); expect(b.governs).toBe(a.governs); near(b.data.Cb!, a.data.Cb!, 1e-6); }
  });
  it('picks the governing combination, and uses load cases when there are no combinations', () => {
    const cases = [lineLoad(v(0, 0, -1e4), v(0, 0, -1e4), { lc: 'D' }), lineLoad(v(0, 0, -2e4), v(0, 0, -2e4), { lc: 'L' })], a = checkSteel(solveStatic(simple(L, 4, 'W18x50', cases)), OPT).rows[0], b = checkSteel(solveStatic(simple(L, 4, 'W18x50', [...cases, combo('1.4D', { D: 1.4 }), combo('1.2D+1.6L', { D: 1.2, L: 1.6 })])), OPT).rows[0]; expect(a.combo).toBe('L'); expect(b.combo).toBe('1.2D+1.6L'); near(b.ratio / a.ratio, 4.4 / 2, 1e-9);
  });
  it('W-shapes on their side bend about the weak axis; tees know which side is in compression', () => {
    const m = (name: string, w: number, angle = 0) => checkSteel(solveStatic(buildModel(beamChain(v(), v(3, 0, 0), 2, A992, S(name), { id: 'b', angle }), [support(v(), 'ux uy uz rx'), support(v(3, 0, 0), 'uy uz')], [lineLoad(v(0, 0, -w))])), OPT).rows[0]; expect(m('W12x26', 1e4, Math.PI / 2).governs).toMatch(/about y/); expect(m('W12x26', 1e4).governs).toMatch(/about x/);
    const down = m('WT7x34', 2e4), up = m('WT7x34', -2e4); near(up.ratio / down.ratio, 1.6, 0.01);                                    // 1.6 My against My (F9-2, F9-4)
    expect(up.demand.Mx).toBeLessThan(0); near(m('WT7x34', 2e4, Math.PI).ratio, up.ratio, 1e-9);
  });
  it('tension rupture is checked when Ae and Fu are given', () => { const r = solveStatic(simple(3, 1, 'W8x21', [pointLoad(v(3, 0, 0), v(8e5, 0, 0))])), A = 6.16 * IN ** 2, q = checkSteel(r, { ...OPT, settings: [set({ ae: 0.7, Fu: 450e6 })] }).rows[0]; expect(q.governs).toBe('tension rupture'); near(q.ratio, 8e5 / (0.75 * 450e6 * 0.7 * A), 1e-6); near(checkSteel(r, OPT).rows[0].ratio, 8e5 / (0.9 * 345e6 * A), 1e-6); });
  it('truss bars and ordinary sections: bars are designed for axial force, sections without a shape are listed', () => {
    const els = [beam(v(), v(3, 0, 0), A992, S('L4x4x1/4'), { id: 'bar', type: 'truss' }), beam(v(3, 0, 0), v(0, 0, 3), A992, S('L4x4x1/4'), { id: 'bar', type: 'truss' }), ...beamChain(v(0, 0, 5), v(3, 0, 5), 1, A992, secRect(0.1, 0.2), { id: 'other' })], r = solveStatic(buildModel(els, [support(v(), 'ux uy uz'), support(v(0, 0, 3), 'ux uy uz'), support(v(3, 0, 0), 'uy'), support(v(0, 0, 5), 'fixed')], [pointLoad(v(3, 0, 0), v(0, 0, -5e4))])), d = checkSteel(r, OPT); expect(d.rows.length).toBe(2); expect(d.skipped).toEqual(['other']); expect(d.messages.join()).toMatch(/Not checked/); expect(d.rows.map(q => q.governs).sort()).toEqual(['flexural buckling about z', 'tension yielding']);
  });
  it('errors say what to do: no shapes, unsigned results, unknown candidates', () => {
    const plain = solveStatic(buildModel(beamChain(v(), v(3, 0, 0), 1, A992, secRect(0.1, 0.2)), [support(v(), 'fixed')], [pointLoad(v(3, 0, 0), v(0, 0, -1))])); expect(() => checkSteel(plain, OPT)).toThrow(/AISC Shape/);
    const ok = solveStatic(simple(3, 1, 'W8x21', [lineLoad(v(0, 0, -1e3))])); expect(() => steelDesign(ok, { ...OPT, candidates: ['W99x1'] })).toThrow(/W99x1/); expect(() => designCases({ ...ok, kind: 'spectrum' } as FEResult)).toThrow(/unsigned/); expect(() => designCases({ ...ok, kind: 'modal' } as FEResult)).toThrow(/modal/); expect(() => designCases({ ...ok, cases: [] })).toThrow(/no load cases/);
  });
  it('the check of a second-order result takes all its combinations, and warns about ASD', () => { const m = simple(6, 4, 'W12x40', [lineLoad(v(0, 0, -5e3), v(0, 0, -5e3), { lc: 'D' }), pointLoad(v(6, 0, 0), v(-1e5, 0, 0), v(), 'P'), combo('a', { D: 1, P: 1 }), combo('b', { D: 2, P: 2 })]), r = solveSecondOrder(m, { kind: 'second-order' }); expect(designCases(r).map(c => c.name)).toEqual(['a', 'b']); expect(checkSteel(r, OPT).rows[0].combo).toBe('b'); expect(checkSteel(r, { ...OPT, method: 'ASD' }).messages.join()).toMatch(/1\.6 times/); });
});

describe('direct analysis method', () => {
  it('τb: 1 up to half of the strength, 4q(1 − q) beyond, continuous', () => { expect(tauB(0)).toBe(1); expect(tauB(0.5)).toBe(1); near(tauB(0.75), 0.75); expect(tauB(1)).toBe(0); near(tauB(0.5 + 1e-9), 1, 1e-12); });
  it('Pns uses the effective area for shapes with slender elements', () => { const m = simple(3, 1, 'W18x35', [lineLoad(v(0, 0, -1))]); expect(crossSectionStrength(m, 0)).toBeLessThan(345e6 * m.sections[0].A); const c = simple(3, 1, 'W14x90', [lineLoad(v(0, 0, -1))]); near(crossSectionStrength(c, 0), 345e6 * c.sections[0].A, 1e-9); });
  const frame = (loads: LoadPart[], sec = 'W12x40', n = 4) => buildModel([...beamChain(v(), v(0, 0, 4), n, A992, S(sec), { id: 'c' }), ...beamChain(v(6, 0, 0), v(6, 0, 4), n, A992, S(sec), { id: 'c' }), ...beamChain(v(0, 0, 4), v(6, 0, 4), n, A992, S('W16x36'), { id: 'b' })], [support(v(), 'fixed'), support(v(6, 0, 0), 'fixed')], loads);
  it('with ASD the results are those of 1.6 times the loads divided by 1.6, and equilibrium holds for the unfactored loads', () => {
    const l = (k: number) => [lineLoad(v(0, 0, -4e4 * k), v(0, 0, -4e4 * k), { ids: ['b'], lc: 'D' }), pointLoad(v(0, 0, 4), v(2e4 * k, 0, 0), v(), 'D'), combo('C', { D: 1 })], a = solveDirect(frame(l(1)), { method: 'ASD', tau: true }), b = solveDirect(frame(l(1.6)), { method: 'LRFD', tau: true }); for (let i = 0; i < a.cases[0].beamQ.length; i++) expect(Math.abs(a.cases[0].beamQ[i] - b.cases[0].beamQ[i] / 1.6)).toBeLessThan(1e-3);
    near(-a.cases[0].equilibrium.reactions[2], -4e4 * 6, 1e-9); for (const e of [0, 5, 9]) for (const t of [0, 0.5, 1]) { const x = t * kinOf(a.model, e).L, p = memberForces(a.model, a.cases[0], e, x)[4], q = memberForces(b.model, b.cases[0], e, x)[4] / 1.6; expect(Math.abs(p - q)).toBeLessThan(1e-3 * Math.abs(q) + 1); }
  });
  it('for small axial forces it approaches the linear analysis, whose forces do not depend on the 0.8', () => { const m = frame([pointLoad(v(0, 0, 4), v(10, 0, 0))]), d = solveDirect(m, { method: 'LRFD', tau: true }), s = solveStatic(m); for (let i = 0; i < 12; i++) expect(Math.abs(d.cases[0].beamQ[i] - s.cases[0].beamQ[i])).toBeLessThan(1e-3 * 25); near(d.cases[0].u[6 * 4] * 0.8, s.cases[0].u[6 * 4], 1e-3); });
  it('open sections with a high axial force are not reported as unstable because of twist', () => {
    // W16x36 braced sideways at every metre with 700 kN (102 MPa). Uniform torsion alone would give way at GJ A/(Iy + Iz) = 89 MPa; the frame analysis leaves torsional buckling to the member checks.
    const m = buildModel(beamChain(v(), v(0, 0, 4), 4, A992, S('W16x36'), { id: 'c' }), [support(v(), 'fixed'), ...[1, 2, 3, 4].map(z => support(v(0, 0, z), 'uy'))], [pointLoad(v(0, 0, 4), v(1e3, 0, -7e5))]); expect(solveSecondOrder(m, { kind: 'second-order' }).cases.length).toBe(1); expect(solveDirect(m, { method: 'LRFD', tau: true }).cases.length).toBe(1);
  });
  it('keeps the model usable: names and shapes of sections, and works with rigid diaphragms', () => { const m = frame([pointLoad(v(0, 0, 4), v(1e4, 0, -1e5), v(), 'D')]); const m2 = { ...m, diaphragms: buildModel(beamChain(v(), v(0, 0, 4), 1, A992, S('W12x40')).concat(beamChain(v(6, 0, 0), v(6, 0, 4), 1, A992, S('W12x40'))), [support(v(), 'fixed'), diaphragm(4)], []).diaphragms } as FEModel; expect(m2.diaphragms!.length).toBe(1); const d = solveDirect(m, { method: 'LRFD', tau: true }); expect(d.model.sections.map(s => s.name)).toEqual(m.sections.map(s => s.name)); expect(checkSteel(d, OPT).rows.length).toBe(3); const els = [...beamChain(v(), v(0, 0, 4), 2, A992, S('W12x40'), { id: 'c' }), ...beamChain(v(6, 0, 0), v(6, 0, 4), 2, A992, S('W12x40'), { id: 'c' })], dm = buildModel(els, [support(v(), 'fixed'), support(v(6, 0, 0), 'fixed'), diaphragm(4)], [pointLoad(v(0, 0, 4), v(1e4, 0, -1e5))]), q = solveDirect(dm, { method: 'LRFD', tau: true }), u = q.cases[0].u, at = (x: number) => dm.nodes.findIndex((_, i) => i % 3 === 0 && dm.nodes[i] === x && dm.nodes[i + 2] === 4) / 3; near(u[6 * at(0)], u[6 * at(6)], 1e-9); });
  it('stops with a clear message at the squash load', () => { expect(() => solveDirect(frame([pointLoad(v(0, 0, 4), v(0, 0, -2.7e6)), pointLoad(v(6, 0, 4), v(0, 0, -2.7e6))], 'W12x40', 8), { method: 'LRFD', tau: true })).toThrow(/strength|buckling/); });
});

describe('notional loads', () => {
  it('turns every kind of gravity load sideways and keeps the original loads', () => {
    const q = [shell([v(), v(2, 0, 0), v(2, 2, 0), v(0, 2, 0)], A992, 0.1, 's'), ...beamChain(v(0, 0, 0), v(2, 0, 0), 1, A992, S('W12x26'), { id: 'b' })], sups = [v(), v(2, 0, 0), v(2, 2, 0), v(0, 2, 0)].map(p => support(p, 'fixed')), raw = [gravityLoad(v(0, 0, -1), 'D'), lineLoad(v(0, 0, -1000), v(0, 0, -3000), { ids: ['b'], lc: 'D' }), pointLoad(v(2, 2, 0), v(0, 0, -5000), v(), 'D'), pressureLoad(700, { dir: v(0, 0, -1), lc: 'L', projected: true }), lineLoad(v(0, 0, -400), v(0, 0, -400), { ids: ['b'], sys: 'projected', lc: 'L' })], n = notionalLoads(raw, { ratio: 0.002, axes: 'x', always: false }), r = solveStatic(buildModel(q, sups, n.loads)), R = (name: string) => r.cases.find(c => c.name === name)!.equilibrium.applied;
    for (const c of ['D', 'L']) { const g = R(c)[2]; expect(g).toBeLessThan(0); near(R(`N+X(${c})`)[0], -0.002 * g, 1e-9); expect(Math.abs(R(`N+X(${c})`)[2])).toBeLessThan(1e-9); near(R(`N−X(${c})`)[0], 0.002 * g, 1e-9); near(R(`${c} + N+X`)[2], g, 1e-9); }
  });
  it('explains itself when there is nothing to do, and leaves out what it cannot turn', () => { expect(() => notionalLoads([pointLoad(v(), v(1, 0, 0))], { ratio: 0.002, axes: 'both', always: false })).toThrow(/No gravity loads/); const n = notionalLoads([lineLoad(v(0, 0, -1), v(0, 0, -1), { sys: 'local', lc: 'A' }), pointLoad(v(), v(0, 0, -1), v(), 'B')], { ratio: 0.002, axes: 'y', always: false }); expect(n.info.join()).toMatch(/member axes/); expect(n.loads.filter(l => l.kind === 'combo').map(l => l.lc)).toEqual(['A', 'B + N+Y', 'B + N−Y']); });
});

describe('selection of shapes', () => {
  const W = ['W12x26', 'W12x40', 'W14x48', 'W16x36', 'W18x50', 'W21x44', 'W24x62', 'W10x33'];
  it('the chosen shape passes, and every lighter candidate fails (determinate beam, tried one by one)', () => {
    const load = [lineLoad(v(0, 0, -3e4))], B = { ...OPT, settings: [set({ Lb: 0 })] }, pick = steelDesign(solveStatic(simple(8, 4, 'W10x33', load)), { ...B, candidates: W }), row = pick.rows[0], w = (n: string) => findShape(n)!.W; expect(pick.converged).toBe(true); expect(row.ratio).toBeLessThanOrEqual(1); for (const n of W) { const u = checkSteel(solveStatic(simple(8, 4, n, load)), B).rows[0].ratio; if (n === row.shape) near(u, row.ratio, 1e-9); else if (w(n) < w(row.shape)) expect(u, n).toBeGreaterThan(1); }
    near(pick.mass, 7850 * findShape(row.shape)!.A * IN ** 2 * 8, 1e-9);
  });
  it('statically indeterminate frame with the direct analysis: settles, passes and hands on a model with full stiffness', () => {
    const els = [...beamChain(v(), v(0, 0, 4), 3, A992, S('W10x33'), { id: 'c' }), ...beamChain(v(7, 0, 0), v(7, 0, 4), 3, A992, S('W10x33'), { id: 'c' }), ...beamChain(v(0, 0, 4), v(7, 0, 4), 4, A992, S('W12x26'), { id: 'b' })], m = buildModel(els, [support(v(), 'fixed'), support(v(7, 0, 0), 'fixed')], [lineLoad(v(0, 0, -6e4), v(0, 0, -6e4), { ids: ['b'], lc: 'D' }), pointLoad(v(0, 0, 4), v(4e4, 0, 0), v(), 'D'), gravityLoad(v(0, 0, -1), 'D'), combo('C', { D: 1 })]), d = steelDesign(solveDirect(m, { method: 'LRFD', tau: true }), { ...OPT, settings: [set({ ids: ['b'], Lb: 0 }), set({ ids: ['c'], shapes: ['W10x33', 'W12x40', 'W14x90'] })], candidates: W });
    expect(d.converged, d.log.join('\n')).toBe(true); expect(d.rows.every(r => r.ok)).toBe(true); near(d.model.materials[0].E, 200e9, 1e-12); expect(d.rows.find(r => r.id === 'c')!.shape).toMatch(/W10x33|W12x40|W14x90/); near(Math.max(...checkSteel(solveDirect(d.model, { method: 'LRFD', tau: true }), { ...OPT, settings: [set({ ids: ['b'], Lb: 0 })] }).rows.map(r => r.ratio)), Math.max(...d.rows.map(r => r.ratio)), 1e-6);
  });
  it('says so when no candidate is strong enough', () => { const d = steelDesign(solveStatic(simple(12, 4, 'W10x33', [lineLoad(v(0, 0, -9e4))])), { ...OPT, candidates: ['W12x26', 'W10x33'] }); expect(d.rows[0].ok).toBe(false); expect(d.log.join()).toMatch(/no candidate passes/); });
  it('runs as a job with plain data in and out', () => { const r = solveStatic(simple(8, 4, 'W18x50', [lineLoad(v(0, 0, -1e4))])), d = executeJob(structuredClone({ type: 'steel-design', result: r, options: { ...OPT, candidates: W } })) as any; expect(() => structuredClone(d)).not.toThrow(); expect(d.k).toBe('steel-design'); expect(() => executeJob({ type: 'steel-design', result: r, options: OPT }, () => true)).toThrow(/Cancel/); const q = executeJob({ type: 'direct', model: r.model, options: { method: 'LRFD', tau: true } }) as FEResult; expect(() => structuredClone(q)).not.toThrow(); });
});
