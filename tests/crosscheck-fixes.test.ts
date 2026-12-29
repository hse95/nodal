/** Defects that the comparison with OpenSees brought to light. Expected values are closed forms. */
import { describe, it, expect } from 'vitest';
import { v } from '../src/geom/vec';
import { material, secRect, secCircle, secGeneric, buildModel } from '../src/fe/model';
import { beam, beamChain, shell, support, pointLoad, lineLoad, tempLoad, combo, massSource } from '../src/fe/parts';
import { solveStatic, solveSecondOrder, solveBuckling, solveModal } from '../src/fe/analysis';
import { solveSpectrum, solveHistory } from '../src/fe/dynamics';

const E = 2e11, mat = material('M', E, 0.3, 7850, 355e6, 1.2e-5), S = secRect(0.2, 0.3), I = 0.2 * 0.3 ** 3 / 12, L = 4;

describe('support movements', () => {
  const m = (loads: any[]) => buildModel([beam(v(), v(L, 0, 0), mat, S)], [support(v()), support(v(L, 0, 0), 'uz', { disp: [0, 0, -0.01, 0, 0, 0] })], loads);
  it('act once in a combination, whatever its factors', () => {
    const P = 1000, r = solveStatic(m([lineLoad(v(0, 0, -P), v(0, 0, -P), { lc: 'D' }), lineLoad(v(0, 0, -P), v(0, 0, -P), { lc: 'L' }), combo('1.2D + 1.6L', { D: 1.2, L: 1.6 })]));
    const c = r.cases[2]; expect(c.u[6 + 2]).toBeCloseTo(-0.01, 14);
    // Propped cantilever: R = 3 q L / 8 less 3 E I d / L^3 for the settlement d of the prop.
    expect(c.reactions[6 + 2] / (3 * 2.8 * P * L / 8 - 3 * E * I * 0.01 / L ** 3)).toBeCloseTo(1, 10);
  });
  it('of a statically determinate beam give no false equilibrium warning', () => {
    const r = solveStatic(buildModel([beam(v(), v(3, 1, 0), mat, S), beam(v(3, 1, 0), v(6, 2, 0), mat, S)], [support(v(), 'ux uy uz rx rz'), support(v(6, 2, 0), 'uy uz', { disp: [0, 0, -0.01, 0, 0, 0] })], []));
    expect(r.messages).toEqual([]); expect(Math.max(...r.cases[0].beamQ.map(Math.abs))).toBeLessThan(1e-5);
  });
  it('act through the geometric stiffness in a second-order analysis', () => {
    // Fixed base, top guided against rotation, moved sideways by d under the axial force P: V = d P / (L (tan u / u - 1)), u = k L / 2.
    const n = 8, d = 0.02, P = 0.4 * Math.PI ** 2 * E * I / L ** 2, els = beamChain(v(), v(0, 0, L), n, mat, secGeneric('s', 0.06, I, I, 2 * I));
    const r = solveSecondOrder(buildModel(els, [support(v()), support(v(0, 0, L), 'ux uy rx ry rz', { disp: [d, 0, 0, 0, 0, 0] })], [pointLoad(v(0, 0, L), v(0, 0, -P))]), { kind: 'second-order', tol: 1e-12 }), c = r.cases[0], u = Math.sqrt(P / (E * I)) * L / 2;
    expect(c.reactions[6 * n] / (d * P / (L * (Math.tan(u) / u - 1)))).toBeCloseTo(1, 4);
  });
  it('do not pull on a slack cable', () => {
    // The ground anchor of a cable comes closer: the cable goes slack and the post is not loaded.
    const m2 = buildModel([beam(v(), v(0, 0, 3), mat, S), beam(v(0, 0, 3), v(3, 0, 0), mat, secCircle(0.02), { type: 'cable' })], [support(v()), support(v(3, 0, 0), 'ux uy uz', { disp: [-0.01, 0, 0, 0, 0, 0] })], [pointLoad(v(0, 0, 3), v(0, 100, 0))]);
    const c = solveStatic(m2).cases[0]; expect(c.active![1]).toBe(0); expect(Math.abs(c.beamQ[12 + 6])).toBeLessThan(0.1); expect(Math.abs(c.u[6])).toBeLessThan(1e-9); expect(c.equilibrium.relError).toBeLessThan(1e-9);
  });
});
it('a slack cable that is heated carries no force', () => {
  const m = buildModel([beam(v(), v(0, 0, 3), mat, S, { id: 'post' }), beam(v(0, 0, 3), v(3, 0, 0), mat, secCircle(0.02), { type: 'cable', id: 'cable' })], [support(v()), support(v(3, 0, 0), 'ux uy uz')], [tempLoad(30, 0, 0, ['cable']), pointLoad(v(0, 0, 3), v(0, 100, 0))]);
  const c = solveStatic(m).cases[0]; expect(c.active![1]).toBe(0); expect(Math.abs(c.beamQ[12 + 6])).toBeLessThan(1); expect(Math.abs(c.u[6])).toBeLessThan(1e-8);
});
it('second-order reactions of a shell balance the loads on the deflected structure', () => {
  const m0 = material('M', E, 0, 7850, 1, 0), t = 0.02, n = 12, H = 3, P = 0.5 * Math.PI ** 2 * E * (t ** 3 / 12) / (4 * H * H), els = [];
  for (let i = 0; i < n; i++) els.push(shell([v(0, 0, H * i / n), v(1, 0, H * i / n), v(1, 0, H * (i + 1) / n), v(0, 0, H * (i + 1) / n)], m0, t));
  const m = buildModel(els, [support(v()), support(v(1, 0, 0))], [0, 1].map(x => pointLoad(v(x, 0, H), v(0, 10, -P / 2)))), c = solveSecondOrder(m, { kind: 'second-order', tol: 1e-12 }).cases[0];
  const at = (z: number) => Array.from({ length: m.nodes.length / 3 }, (_, i) => i).filter(i => Math.abs(m.nodes[3 * i + 2] - z) < 1e-9), sum = (d: number) => at(0).reduce((s, i) => s + c.reactions[6 * i + d], 0), uy = c.u[6 * at(H)[0] + 1], k = Math.sqrt(P / (E * t ** 3 / 12));
  expect(sum(1)).toBeCloseTo(-20, 6); expect(sum(2) / P).toBeCloseTo(1, 8); expect(sum(3) / (20 * H + P * uy)).toBeCloseTo(1, 5);
  expect(uy / (20 / P * (Math.tan(k * H) / k - H))).toBeCloseTo(1, 2);
});
it('a temperature change adds no mass through the mass source', () => {
  const m = (warm: boolean) => buildModel([beam(v(), v(3, 0, 3), mat, S)], [support(v())], [pointLoad(v(3, 0, 3), v(0, 0, -9806.65)), ...(warm ? [tempLoad(30)] : []), massSource({ LC1: 1 }, false)]);
  const f = (warm: boolean) => solveModal(m(warm), { kind: 'modal', modes: 1 }).modes[0].value; expect(f(true)).toBeCloseTo(f(false), 10);
  expect(f(false)).toBeCloseTo(Math.sqrt(3 * E * Math.min(I, 0.3 * 0.2 ** 3 / 12) / Math.hypot(3, 3) ** 3 / 1000) / (2 * Math.PI), 6);
});
describe('buckling factors', () => {
  it('no mode is missing or inaccurate when other members are in tension', () => {
    // Separate columns with the critical loads pi^2 E I / (4 L^2), each beside strongly tensioned ones.
    const els: any[] = [], sups: any[] = [], loads: any[] = [], f: number[] = [];
    for (let i = 0; i < 8; i++) {
      const s = secGeneric(`s${i}`, 0.01, 1e-5 * (1 + 0.05 * i), 1e-4 * (1 + 0.05 * i), 1.1e-4), a = v(3 * i, 0, 0), b = v(3 * i, 0, 4), c = v(3 * i, 9, 0), d = v(3 * i, 9, 4);
      els.push(...beamChain(a, b, 4, mat, s, { id: `C${i}` }), ...beamChain(c, d, 4, mat, s, { id: `T${i}` }));
      sups.push(support(a), support(c)); loads.push(pointLoad(b, v(0, 0, -1e5)), pointLoad(d, v(0, 0, 3e7 + 1e6 * i))); f.push(Math.PI ** 2 * E * 1e-5 * (1 + 0.05 * i) / (4 * 16) / 1e5);
    }
    const m = buildModel(els, sups, loads);
    for (const n of [3, 8]) { const r = solveBuckling(m, { kind: 'buckling', modes: n }); expect(r.modes).toHaveLength(n); r.modes.forEach((q, i) => expect(q.value / f[i]).toBeCloseTo(1, 4)); }
  });
  it('a load set without forces has nothing to buckle', () => {
    const m = buildModel([beam(v(), v(5, 1.3, 0.7), mat, S), beam(v(5, 1.3, 0.7), v(10, 3.6, 0.7), mat, S)], [support(v(), 'ux uy uz rx rz'), support(v(10, 3.6, 0.7), 'uy uz', { disp: [0, 0, -0.01, 0, 0, 0] })], []);
    expect(() => solveBuckling(m, { kind: 'buckling' })).toThrow(/nothing to buckle/);
  });
});
describe('ground motion with a consistent mass matrix', () => {
  // Fixed-free prismatic bar under axial ground motion: the effective mass of mode 1 is 8 / pi^2 of the total mass, and
  // of a cantilever in bending 0.6131 (Chopra, "Dynamics of Structures"). The mass next to the support takes part.
  const col = (n: number) => buildModel(beamChain(v(), v(0, 0, 10), n, mat, S), [support(v())], []), total = 7850 * 0.06 * 10;
  it('effective masses approach the exact values of a uniform cantilever, and add up to the mass that can move', () => {
    for (const [dir, exact, tol] of [['z', 8 / Math.PI ** 2, 0.001], ['x', 0.61308, 0.001]] as const) {
      const r = solveSpectrum(col(6), { kind: 'spectrum', direction: dir, modes: 30, SDS: 1, SD1: 0.4 }).spectrum!, mass = Math.max(...r.modes.map(x => x.mEff)) / total;
      expect(Math.abs(mass / exact - 1), dir).toBeLessThan(tol);
    }
    const all = solveSpectrum(col(3), { kind: 'spectrum', direction: 'z', modes: 18, SDS: 1, SD1: 0.4 }).spectrum!; expect(all.modes.at(-1)!.cumRatio).toBeCloseTo(1, 8);
  });
  it('a slow ground acceleration gives the static deflection under m a: 2 elements are exact at the free end', () => {
    const n = 2, a = 0.1, rec = [[0, 0], [200, a], [400, a]], h = solveHistory(col(n), { kind: 'history', input: 'ground', direction: 'x', record: rec, dt: 0.5, damping: 0.3, periodA: 0.7, periodB: 0.1, monitor: { node: n, dof: 0 }, frames: 2 }).history!;
    const Ib = 0.3 * 0.2 ** 3 / 12, It = 0.2 * 0.3 ** 3 / 12, w = 7850 * 0.06 * a * 9.80665, exact = [Ib, It].map(i => -w * 10 ** 4 / (8 * E * i));
    expect(Math.min(...exact.map(x => Math.abs(h.monitor.at(-1)! / x - 1)))).toBeLessThan(1e-4);
  });
});
