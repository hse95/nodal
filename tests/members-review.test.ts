/** Cases found by the independent review of the members package. Each of them failed before its correction. */
import { describe, it, expect } from 'vitest';
import '../src/components';
import { v, V3 } from '../src/geom/vec';
import { buildModel, ElementPart, material, secRect } from '../src/fe/model';
import { beam, beamChain, support, pointLoad, lineLoad } from '../src/fe/parts';
import { solveStatic, solveSecondOrder, solveBuckling, NO_TORSIONAL_BUCKLING } from '../src/fe/analysis';
import { solvePushover } from '../src/fe/pushover';
import { memberForces, memberDeflected, nearestNode } from '../src/fe/post';
import { builtUpI, findShape, sectionOf } from '../src/design/shapes';
import { compression, flexure, MemberData } from '../src/design/aisc360';
import { physicalMembers } from '../src/design/physical';
import { checkSteel, DEFAULT_SETTINGS, SteelOptions, SteelSettings } from '../src/design/steel-frame';
import { solveDirect } from '../src/design/direct';
import { checkSection, rectBars } from '../src/design/column';

const near = (got: number, ref: number, tol = 1e-9) => expect(Math.abs(got - ref) / Math.max(Math.abs(ref), 1e-300), `computed ${got}, reference ${ref}`).toBeLessThanOrEqual(tol);
const A992 = material('Steel', 200e9, 0.3, 7850, 345e6, 1.2e-5), S = (n: string) => sectionOf(findShape(n)!), IN = 0.0254;
const OPT: SteelOptions = { method: 'LRFD', edition: '360-22', settings: [] }, set = (o: Partial<SteelSettings>): SteelSettings => ({ ...DEFAULT_SETTINGS, ...o });

describe('torsional buckling is not part of the frame analysis', () => {
  // W16x36 cantilever column, held sideways at every metre: it buckles about its strong axis at π²EI/(4L²). With a twist term
  // but no warping stiffness it was reported to buckle at GJ A/(Iy + Iz), 89 MPa.
  const model = (P: number) => buildModel(beamChain(v(), v(0, 0, 4), 8, A992, S('W16x36'), { id: 'c' }), [support(v(), 'fixed'), ...Array.from({ length: 8 }, (_, i) => support(v(0, 0, (i + 1) / 2), 'uy'))], [pointLoad(v(0, 0, 4), v(1e3, 0, -P))]);
  it('buckling analysis finds the flexural load of an open section, and says what it leaves out', () => {
    const r = solveBuckling(model(1), { kind: 'buckling', modes: 1 }); near(r.modes[0].value, Math.PI ** 2 * 200e9 * 448 * IN ** 4 / (4 * 16), 1e-4); expect(r.notes).toContain(NO_TORSIONAL_BUCKLING);
  });
  it('second-order analysis passes the stress at which uniform torsion gives way, with the exact beam-column moment', () => {
    const P = 2e6, k = Math.sqrt(P / (200e9 * 448 * IN ** 4)), m = model(P), r = solveSecondOrder(m, { kind: 'second-order' }); expect(P / m.sections[0].A).toBeGreaterThan(290e6); near(Math.abs(memberForces(m, r.cases[0], 0, 0)[4]), 1e3 * Math.tan(4 * k) / k, 1e-4); expect(r.notes).toContain(NO_TORSIONAL_BUCKLING);
  });
});

describe('member diagrams', () => {
  it('pushover with P-Δ: the moment is in equilibrium on the deflected member, inside elements and at their far ends', () => {
    // Cantilever: gravity stage first order, 2 kN sideways with 500 kN down; then a push H with the geometric stiffness of 500 kN.
    const L = 5, P = 5e5, m0 = material('S', 210e9, 0.3, 0, 355e6, 0), k = Math.sqrt(P / (210e9 * 0.15 ** 4 / 12));
    for (const n of [1, 2, 8]) {
      const m = buildModel(beamChain(v(), v(0, 0, L), n, m0, secRect(0.15, 0.15)), [support(v(), 'fixed')], [pointLoad(v(0, 0, L), v(2e3, 0, -P), v(), 'G'), pointLoad(v(0, 0, L), v(1e3, 0, 0), v(), 'H')]);
      const r = solvePushover(m, { kind: 'pushover', gravity: 'G', pattern: 'H', control: nearestNode(m, v(0, 0, L)), target: 0.1, pDelta: true, direction: 'x' }), c = r.cases[r.cases.length - 1], H = 1e3 * r.pushover!.steps[r.cases.length - 1].lambda, M = (e: number, t: number) => memberForces(m, c, e, t * L / n)[4];
      expect(Math.abs(M(n - 1, 1))).toBeLessThan(1e-3); for (let e = 0; e + 1 < n; e++) near(M(e, 1), M(e + 1, 0), 1e-9);
      if (n === 8) for (let e = 0; e < n; e++) for (const t of [0.3, 0.7]) { const x = (e + t) * L / n; near(-M(e, t), 2e3 * (L - x) + H * (Math.tan(k * L) * Math.cos(k * x) - Math.sin(k * x)) / k, 1e-4); }
      // Before the push the diagram is that of the first-order gravity stage.
      const g = r.cases[r.pushover!.gravitySteps - 1]; near(-memberForces(m, g, 0, 0)[4], 2e3 * L, 1e-9); expect(Math.abs(memberForces(m, g, n - 1, L / n)[4])).toBeLessThan(1e-3);
    }
  });
  it('a pin-ended beam of one element deflects by 5wL⁴/384EI at midspan', () => {
    const sec = secRect(0.1, 0.3), m = buildModel([beam(v(), v(6, 0, 0), A992, sec, { relStart: 'ry', relEnd: 'ry' })], [support(v(), 'fixed'), support(v(6, 0, 0), 'fixed')], [lineLoad(v(0, 0, -1e4))]); near(memberDeflected(m, solveStatic(m).cases[0], 0, 0.5).z, -5 * 1e4 * 6 ** 4 / (384 * 200e9 * sec.Iy), 1e-9);
  });
});

describe('unbraced length of members drawn in pieces', () => {
  const sup = [support(v(), 'fixed'), support(v(0, 0, 8), 'ux uy rz')], load = [pointLoad(v(0, 0, 8), v(0, 0, -6e5))], col = (id: string, sec: string, extra: ElementPart[] = []) => solveStatic(buildModel([...beamChain(v(), v(0, 0, 4), 4, A992, S('W12x40'), { id: 'c' }), ...beamChain(v(0, 0, 4), v(0, 0, 8), 4, A992, S(sec), { id }), ...extra], sup, load));
  it('a joint where only the next piece is connected does not brace a column, whatever its ID or shape', () => {
    const one = checkSteel(col('c', 'W12x40'), OPT).rows[0]; expect(one.ratio).toBeGreaterThan(1.3);
    for (const [id, sec] of [['d', 'W12x40'], ['c', 'W12x45']]) { const d = checkSteel(col(id, sec), OPT); expect(d.rows.length).toBe(2); near(d.rows[0].ratio, one.ratio, 1e-9); for (const r of d.rows) { near(r.data.Lb, 8 / IN); near(r.data.Lcx, 8 / IN); near(r.data.Lcy, 8 / IN); expect(r.data.Cb).toBe(1); } expect(d.messages.join()).toMatch(/does not brace/); }
  });
  it('lengths and brace points given by the user are kept', () => { const d = checkSteel(col('d', 'W12x40'), { ...OPT, settings: [set({ Lb: 1, Lcx: 1, Lcy: 1 })] }); near(d.rows[0].data.Lcy, 4 / IN); near(d.rows[0].data.Lb, 4 / IN); expect(d.messages.join()).not.toMatch(/does not brace/); });
  it('a joint with other members counts as a brace, and the message says so', () => { const d = checkSteel(col('d', 'W12x40', [beam(v(0, 0, 4), v(3, 0, 4), A992, S('W12x26'), { id: 'b' })]), OPT); near(d.rows[0].data.Lcy, 4 / IN); expect(d.messages.join()).toMatch(/c, d: drawn as separate members/); expect(d.messages.join()).not.toMatch(/does not brace/); });
  it('the chords of an arch are not braced at every chord point, but a square corner ends a member', () => {
    const p = (i: number): V3 => v(-10 * Math.cos(Math.PI * i / 12), 0, 10 * Math.sin(Math.PI * i / 12)), els = Array.from({ length: 12 }, (_, i) => beam(p(i), p(i + 1), A992, S('W12x26'), { id: 'arch' })), l = physicalMembers(buildModel(els, [support(p(0), 'fixed'), support(p(12), 'fixed')], [])); expect(l.length).toBe(12); for (const q of l) near(q.run, 240 * Math.sin(Math.PI / 24), 1e-9);
    const c = physicalMembers(buildModel([beam(v(), v(0, 0, 4), A992, S('W12x26')), beam(v(0, 0, 4), v(5, 0, 4), A992, S('W12x26'))], [support(v(), 'fixed')], [])); expect(c.map(q => q.run)).toEqual([4, 5]);
  });
  it('a linear analysis of a column without moments also gets the warning about K = 1', () => expect(checkSteel(col('c', 'W12x40'), OPT).messages.join()).toMatch(/K = 1 is not safe/));
});

describe('one-way members', () => {
  it('second-order and direct analysis take the slack diagonal out, so the other one is designed for the full story shear', () => {
    const br = S('L6x6x1/2'), els = [...beamChain(v(), v(0, 0, 4), 4, A992, S('W10x33'), { id: 'c' }), ...beamChain(v(6, 0, 0), v(6, 0, 4), 4, A992, S('W10x33'), { id: 'c' }), ...beamChain(v(0, 0, 4), v(6, 0, 4), 4, A992, S('W12x26'), { id: 'b' }), beam(v(), v(6, 0, 4), A992, br, { id: 'x', type: 'tension' }), beam(v(6, 0, 0), v(0, 0, 4), A992, br, { id: 'x', type: 'tension' })], sup = [v(), v(6, 0, 0)].map(p => support(p, 'ux uy uz rz')).concat([v(0, 0, 4), v(6, 0, 4)].map(p => support(p, 'uy')));
    const m = buildModel(els, sup, [pointLoad(v(0, 0, 4), v(6e4, 0, 0))]), a = checkSteel(solveDirect(m, { method: 'LRFD', tau: true }), OPT), b = checkSteel(solveStatic(m), OPT), x = a.rows.filter(r => r.id === 'x');
const y = b.rows.filter(r => r.id === 'x');
    // Story shear 60 kN on one diagonal: N = 60 / cos θ, plus the small second-order part. The slack one carries nothing.
    const need = Math.max(...x.map(r => r.ratio)), lin = Math.max(...y.map(r => r.ratio)); expect(need).toBeGreaterThan(0.995 * lin); expect(need).toBeLessThan(1.1 * lin); expect(Math.min(...x.map(r => r.ratio))).toBeLessThan(0.05 * need);
    expect(x.every(r => r.ok)).toBe(true); expect(a.messages.join()).not.toMatch(/ordinary bars/);
  });
});

describe('member strengths', () => {
  const m = (o: Partial<MemberData>): MemberData => ({ Fy: 50, Lcx: 120, Lcy: 60, Lb: 0, ...o });
  it('a channel held against twist along its length buckles in bending, and E4-3 has no round-off for short lengths', () => {
    const s = findShape('C10x20')!, E = Math.PI ** 2 * 29000 / (120 / s.rx) ** 2; near(compression(s, m({ Lcz: 0, Lcy: 0 })).Fe, E, 1e-12);
    // The flexural-torsional stress tends to that about the axis of symmetry as the torsional length goes to zero.
    near(compression(s, m({ Lcz: 1e-6, Lcy: 0 })).Fe, E, 1e-9); expect(compression(s, m({ Lcz: 0, Lcy: 0 })).Rn).toBeGreaterThan(200);
  });
  it('webs beyond the limits of Section F13.2 without stiffeners are not covered: 260, 0.40E/Fy, and ten times the flange area', () => {
    const f = (h: number, tw: number, bf: number, tf: number, Fy: number) => flexure(builtUpI(h + 2 * tf, bf, tw, tf), m({ Fy }), 'x'); expect(f(50, 0.25, 16, 1, 50).covered).toBe(true); expect(f(60, 0.25, 16, 1, 50).covered).toBe(false); expect(f(50, 0.25, 16, 1, 65).covered).toBe(false); expect(f(60, 0.25, 16, 1, 36).covered).toBe(true); expect(f(70, 0.25, 16, 1, 36).covered).toBe(false); expect(f(60, 0.3125, 5, 0.3125, 36).notes.join()).toMatch(/10 times/);
  });
  it('the effective area of a round HSS is never more than its gross area', () => { const s = findShape('HSS10.000x0.188')!, Fy = 0.1105 * 29000 / (s.d / s.tf); expect(compression(s, m({ Fy })).Ae).toBe(s.A); });
  it('bars above 100 ksi are refused', () => expect(() => checkSection({ shape: 'rect', b: 16, h: 16, bars: rectBars(16, 16, 3, 3, 1, 2.5), fc: 5000, fy: 120e3 })).toThrow(/100 ksi/));
});
