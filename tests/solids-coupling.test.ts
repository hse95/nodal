import { describe, it, expect } from 'vitest';
import { runAnalysis, ModelError } from '../src/fe/analysis';
import { secRect, ElementPart } from '../src/fe/model';
import { beamChain, shell, support, pointLoad, solidBox } from '../src/fe/parts';
import { memberForces, nearestNode } from '../src/fe/post';
import { v, V3 } from '../src/geom/vec';
import type { CouplingPart, FaceRule } from '../src/fe/faces';
import { box, mesh, steel, solids, build, run, hold, plane, value, near } from './solids-kit';

const E = 210e9, a = 0.1, L1 = 0.5, L = 1, M = steel(0), sec = secRect(a, a), I = a ** 4 / 12, A = a * a, G = E / 2;
const couple = (type: CouplingPart['type'], rule: FaceRule, p: V3 | null, o: Partial<CouplingPart> = {}): CouplingPart => ({ k: 'support', kind: 'couple', name: 'Joint', type, rule, p, ids: null, band: 0, summary: '', ...o });
const block = solids(mesh(box(0, -a / 2, -a / 2, L1, a, a), 0.04), M), wall = hold(block, p => (near(p.x, 0) ? 'ux uy uz' : '')), beam = beamChain(v(L1, 0, 0), v(L, 0, 0), 4, M, sec, { shear: true }), end = plane([L1, 0, 0], [1, 0, 0]);
const tip = (els: ElementPart[], type: 'rigid' | 'distributing', f: V3, m: V3) => { const model = build(els, [...wall, couple(type, end, v(L1, 0, 0))], [pointLoad(v(L, 0, 0), f, m)]), r = run(model), n = nearestNode(model, v(L, 0, 0)); return { r, u: Array.from(r.cases[0].u.subarray(6 * n, 6 * n + 6)) }; };

describe('a beam that continues into a solid', () => {
  for (const type of ['rigid', 'distributing'] as const) it(`${type}: force, bending, pull and twist pass as if the beam went on (beam theory, no side strain)`, () => {
    const P = 1e3, bend = tip([...block, ...beam], type, v(0, 0, -P), v()); expect(Math.abs(bend.u[2] / (-P * L ** 3 / 3 / E / I - P * L / (5 / 6 * G * A)) - 1)).toBeLessThan(2e-3); expect(bend.r.cases[0].equilibrium.relError).toBeLessThan(1e-9);
    // The moment where the beam ends is P times its length: nothing is lost in the joint.
    expect(memberForces(bend.r.model, bend.r.cases[0], 0, 0)[4]).toBeCloseTo(-P * (L - L1), 5); expect(bend.r.messages.join()).not.toMatch(/hinged/);
    expect(tip([...block, ...beam], type, v(P, 0, 0), v()).u[0] / (P * L / E / A)).toBeCloseTo(1, 6);
    const m = tip([...block, ...beam], type, v(), v(0, P, 0)); expect(Math.abs(m.u[4] / (P * L / E / I) - 1)).toBeLessThan(2e-5);
    // Stress of the beam in the solid, also right beside the joint.
    for (const x of [0.2, 0.45, 0.499]) expect(Math.abs(value(m.r, [x, 0, 0.049], 'sxx') / (P * 0.049 / I) - 1)).toBeLessThan(2e-3);
    const t = tip([...block, ...beam], type, v(), v(P, 0, 0)); expect(Math.abs(t.u[3] / (P * L / (0.1406 * a ** 4 * G)) - 1)).toBeLessThan(0.02);
  });
  it('without a connection the program says that the member is hinged there', () => { const model = build([...block, ...beam], [...wall, support(v(L, 0, 0), 'uy uz rx')], [pointLoad(v(L, 0, 0), v(1, 0, 0))]); expect(run(model).messages.join()).toMatch(/hinged/); });
  it('the distributing type lets the face widen, the rigid type does not', () => {
    const els = solids(mesh(box(0, -a / 2, -a / 2, L1, a, a), 0.04), steel(0.3)), at = (type: 'rigid' | 'distributing') => { const m = build([...els, ...beam], [...hold(els, p => (near(p.x, 0) ? (near(p.y, 0) && near(p.z, 0) ? 'ux uy uz' : 'ux' + (near(p.y, 0) ? ' uy' : '') + (near(p.z, 0) ? ' uz' : '')) : '')), couple(type, end, v(L1, 0, 0))], [pointLoad(v(L, 0, 0), v(1e5, 0, 0))]); return value(run(m), [L1, 0, a / 2], 'uz'); };
    expect(at('distributing') / (-0.3 * 1e5 / A / E * a / 2)).toBeCloseTo(1, 3); expect(Math.abs(at('rigid'))).toBeLessThan(1e-9);
  });
  it('buckling and natural frequencies of the joined column are those of one column', () => {
    const sup = [...wall, couple('distributing', end, v(L1, 0, 0))], P = 1e6, b = runAnalysis(build([...block, ...beam], sup, [pointLoad(v(L, 0, 0), v(-P, 0, 0))]), { kind: 'buckling', modes: 1 }).modes[0].value * P, Pe = Math.PI ** 2 * E * I / 4 / L ** 2; expect(Math.abs(b / (Pe / (1 + Pe / (5 / 6 * G * A))) - 1)).toBeLessThan(0.006);
    const f = runAnalysis(build([...block, ...beam], sup, []), { kind: 'modal', modes: 8 }).modes.map(m => m.value), ax = Math.sqrt(E / 7850) / 4 / L; expect(Math.min(...f.map(x => Math.abs(x / ax - 1)))).toBeLessThan(3e-3);
  });
  it('a member drawn as one element is divided for buckling and second-order, and the connection stays where it is', () => {
    const L = 2, one = beamChain(v(L1, 0, 0), v(L, 0, 0), 1, M, sec, { shear: true, id: 'B' }), P = 1e6; for (const type of ['rigid', 'distributing'] as const) {
      const sup = [...wall, couple(type, end, v(L1, 0, 0))], m = build([...block, ...one], sup, [pointLoad(v(L, 0, 0), v(-P, 0, -1e3))]), n = nearestNode(m, v(L, 0, 0)), Pe = Math.PI ** 2 * E * I / 4 / L ** 2, Pc = Pe / (1 + Pe / (5 / 6 * G * A)), b = runAnalysis(m, { kind: 'buckling', modes: 1 }); expect(Math.abs(b.modes[0].value * P / Pc - 1)).toBeLessThan(0.006); expect(b.notes.join()).toMatch(/divided into shorter/); expect(b.modes[0].shape.length).toBe(2 * m.nodes.length);
      // Beam-column with a force F at the tip: w = F (tan kL / k − L) / P, k² = P / EI; shear adds F L / (G A κ) before amplification, 0.1 % here.
      const N = 0.4 * Pe, q = build([...block, ...one], sup, [pointLoad(v(L, 0, 0), v(-N, 0, -1e3))]), k = Math.sqrt(N / E / I), r = runAnalysis(q, { kind: 'second-order' }), w = 1e3 * (Math.tan(k * L) / k - L) / N; expect(Math.abs(-r.cases[0].u[6 * n + 2] / w - 1)).toBeLessThan(0.012); expect(r.cases[0].equilibrium.relError).toBeLessThan(1e-6); expect(r.errors).toBeUndefined();
    }
  });
  it('a support at a reference point (rigid) carries the whole load, with its moment', () => {
    const m = build(block, [couple('rigid', plane([0, 0, 0], [1, 0, 0]), v(-0.5, 0, 0)), support(v(-0.5, 0, 0), 'fixed'), couple('distributing', end, v(1, 0, 0))], [pointLoad(v(1, 0, 0), v(0, 0, -1e3))]), r = run(m), n = nearestNode(m, v(-0.5, 0, 0)), q = r.cases[0].reactions.subarray(6 * n, 6 * n + 6); expect(q[2]).toBeCloseTo(1e3, 5); expect(q[4]).toBeCloseTo(-1e3 * 1.5, 4); expect(r.cases[0].equilibrium.relError).toBeLessThan(1e-9);
  });
  it('what cannot work is refused with the reason', () => {
    const load = [pointLoad(v(L, 0, 0), v(1, 0, 0))], bad = (sup: Parameters<typeof build>[1], re: RegExp) => expect(() => run(build([...block, ...beam], sup, load))).toThrow(re);
    bad([...wall, couple('rigid', plane([0, 0, 0], [1, 0, 0]), v(L1, 0, 0))], /is supported and also follows/); bad([...wall, couple('rigid', end, v(L1, 0, 0)), couple('rigid', { normal: { n: [0, 0, 1], angle: 1 }, box: { lo: [0.2, -1, -1], hi: [1, 1, 1] } }, v(0.2, 0, 0.3), { name: 'Top' })], /two connections/);
    const m = build([...block, ...beam], [...wall, couple('rigid', end, v(L1, 0, 0))], load); expect(() => runAnalysis(m, { kind: 'nonlinear' })).toThrow(ModelError); expect(build([...block, ...beam], [...wall, couple('rigid', plane([9, 0, 0], [1, 0, 0]), v(L1, 0, 0))], load).warnings.join()).toMatch(/found no face/);
  });
});
describe('a shell that continues into a solid', () => {
  it('bending and shear pass: a strip that is half solid, half shell bends like one strip', () => {
    const t = 0.02, w = 0.1, els = solids(mesh(box(0, 0, -t / 2, 0.3, w, t), 0.02), M), sh = Array.from({ length: 40 }, (_, k) => { const i = k % 10, j = Math.floor(k / 10), q = (x: number, y: number) => v(0.3 + 0.03 * x, w * y / 4, 0); return shell([q(i, j), q(i + 1, j), q(i + 1, j + 1), q(i, j + 1)], M, t, 'S'); });
    const m = build([...els, ...sh], [...hold(els, p => (near(p.x, 0) ? 'ux uy uz' : '')), couple('shell', plane([0.3, 0, 0], [1, 0, 0]), null)], [0, 1, 2, 3, 4].map(j => pointLoad(v(0.6, w * j / 4, 0), v(0, 0, -25 * (j % 4 ? 1 : 0.5))))), r = run(m), n = nearestNode(m, v(0.6, w / 2, 0)), I2 = w * t ** 3 / 12;
    expect(Math.abs(r.cases[0].u[6 * n + 2] / (-100 * 0.6 ** 3 / 3 / E / I2 - 100 * 0.6 / (5 / 6 * G * w * t)) - 1)).toBeLessThan(2e-3); expect(r.cases[0].equilibrium.relError).toBeLessThan(1e-9); expect(r.messages).toEqual([]);
  });
  it('a wall of shells on a wide block: too few nodes in the strip are reported', () => {
    const els = solidBox([0, 1].flatMap(k => [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => v(x, y, k * 0.3))), [4, 4, 2], M), sh = [0, 1, 2, 3].map(i => shell([v(i / 4, 0.5, 0.3), v((i + 1) / 4, 0.5, 0.3), v((i + 1) / 4, 0.5, 0.6), v(i / 4, 0.5, 0.6)], M, 0.05, 'W')); const m = build([...els, ...sh], [...hold(els, p => (near(p.z, 0) ? 'ux uy uz' : '')), couple('shell', plane([0, 0, 0.3], [0, 0, 1]), null)], [pointLoad(v(0, 0.5, 0.6), v(0, 1, 0))]); expect(m.warnings.join()).toMatch(/too few to pass a moment/);
  });
});
