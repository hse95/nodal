import { describe, it, expect } from 'vitest';
import { v } from '../src/geom/vec';
import { buildModel, secRect, material, SupportPart, DiaphragmPart, FEModel } from '../src/fe/model';
import { beam, support, pointLoad, diaphragm, massSource, lineLoad, link } from '../src/fe/parts';
import { runAnalysis } from '../src/fe/analysis';

const E = 30e9, mat = material('m', E, 0.2, 0, 1, 0), col = secRect(0.4, 0.4), I = 0.4 ** 4 / 12, H = 3;
/** Four columns under a floor without beams: the floor is rigid in plan, column heads are free to rotate about X and Y unless `guided`. */
const table = (o: { heads?: string; load?: [number, number, number]; extra?: (SupportPart | DiaphragmPart)[]; P?: any[]; dia?: boolean } = {}): FEModel => {
  const xy = [[0, 0], [6, 0], [6, 4], [0, 4]], els = xy.map(([x, y], i) => beam(v(x, y, 0), v(x, y, H), mat, col, { id: `C${i}` }));
  const sup: (SupportPart | DiaphragmPart)[] = xy.map(([x, y]) => support(v(x, y, 0), 'fixed'));
  if (o.heads) xy.forEach(([x, y]) => sup.push(support(v(x, y, H), o.heads!)));
  if (o.dia !== false) sup.push(diaphragm(H));
  return buildModel(els, [...sup, ...(o.extra ?? [])], o.P ?? [pointLoad(v(0, 0, H), v(100e3, 0, 0))]);
};
describe('rigid diaphragm', () => {
  it('shares a central load equally and twists under an eccentric one (exact stiffness of the column group)', () => {
    const r = runAnalysis(table({ heads: 'rx ry' }), { kind: 'static' }).cases[0], k = 12 * E * I / H ** 3;
    // Load at the corner y = 0: force 100 kN at the center of stiffness (3, 2) plus a torque of +200 kNm (F at y = -2 from the center).
    const J = 0.1406 * 0.4 ** 4, G = E / 2.4, KT = 4 * k * (3 ** 2 + 2 ** 2) + 4 * G * mat.E / E * J / H;
    const uc = 100e3 / (4 * k), rz = r.u[6 * 4 + 5], node = (x: number, y: number) => { for (let n = 0; n < 8; n++) { const m = table({ heads: 'rx ry' }); if (m.nodes[3 * n] === x && m.nodes[3 * n + 1] === y && m.nodes[3 * n + 2] === H) return n; } return -1; };
    const a = node(0, 0), b = node(6, 4);
    expect((r.u[6 * a] + r.u[6 * b]) / 2).toBeCloseTo(uc, 10);
    expect(r.u[6 * a + 5]).toBeCloseTo(r.u[6 * b + 5], 15);
    expect(r.u[6 * a] - r.u[6 * b]).toBeCloseTo(4 * r.u[6 * a + 5], 12);          // rigid body: difference = dy * rz
    expect(rz === 0 ? r.u[6 * a + 5] : r.u[6 * a + 5]).toBeGreaterThan(0);
    expect(Math.abs(r.u[6 * a + 5] / (200e3 / KT) - 1)).toBeLessThan(2e-3);        // torsion constant of the square is approximate
    expect(r.equilibrium.relError).toBeLessThan(1e-10); expect(r.equilibrium.maxResidual / 100e3).toBeLessThan(1e-9);
  });
  it('supports on a floor: reactions balance the load, for one, just enough and too many supports', () => {
    for (const fixes of [[[0, 0, 'ux uy uz rx ry rz']], [[0, 0, 'ux uy'], [6, 0, 'uy']], [[0, 0, 'ux uy rz'], [6, 4, 'ux uy'], [6, 0, 'uy']]] as [number, number, string][][]) {
      const m = table({ extra: fixes.map(([x, y, f]) => support(v(x, y, H), f)), P: [pointLoad(v(6, 4, H), v(20e3, -70e3, -10e3), v(0, 0, 5e3))] });
      const r = runAnalysis(m, { kind: 'static' }).cases[0];
      expect(r.equilibrium.relError).toBeLessThan(1e-9); expect(r.equilibrium.maxResidual).toBeLessThan(1e-4);
      let Mz = 5e3 + 6 * -70e3 - 4 * 20e3; for (let n = 0; n < 8; n++) Mz += r.reactions[6 * n + 5] + m.nodes[3 * n] * r.reactions[6 * n + 1] - m.nodes[3 * n + 1] * r.reactions[6 * n];
      expect(Math.abs(Mz)).toBeLessThan(1e-3);
    }
  });
  it('a planar frame with out-of-plane restraints on every node keeps equal floor displacements', () => {
    const els = [beam(v(0, 0, 0), v(0, 0, 3), mat, col), beam(v(5, 0, 0), v(5, 0, 3), mat, secRect(0.3, 0.3))];
    const m = buildModel(els, [support(v(0, 0, 0)), support(v(5, 0, 0)), support(v(0, 0, 3), 'uy rx rz'), support(v(5, 0, 3), 'uy rx rz'), diaphragm(3)], [pointLoad(v(0, 0, 3), v(1e4, 0, 0))]);
    const r = runAnalysis(m, { kind: 'static' }).cases[0], k = 3 * E / 27 * (I + 0.3 ** 4 / 12);
    expect(r.u[6 * 1]).toBeCloseTo(1e4 / k, 12); expect(r.u[6 * 3]).toBeCloseTo(1e4 / k, 12);
  });
  it('mass source: period of a one-storey floor from its load', () => {
    const m = table({ heads: 'rx ry', P: [pointLoad(v(0, 0, H), v(0, 0, -98066.5), v(), 'D'), pointLoad(v(6, 4, H), v(0, 0, -98066.5), v(), 'D'), pointLoad(v(6, 0, H), v(0, 0, -98066.5), v(), 'L'), pointLoad(v(0, 4, H), v(0, 0, -98066.5), v(), 'L'), massSource({ D: 1, L: 1 })] });
    const r = runAnalysis(m, { kind: 'modal', modes: 3 });
    expect(r.modes[0].value).toBeCloseTo(Math.sqrt(4 * 12 * E * I / 27 / 40000) / (2 * Math.PI), 8);
  });
  it('rejects a prescribed movement in the plane of the floor and two floors at one node', () => {
    expect(() => runAnalysis(table({ extra: [support(v(0, 0, H), 'ux', { disp: [0.01, 0, 0, 0, 0, 0] })] }), { kind: 'static' })).toThrow(/prescribed movement/);
    expect(() => runAnalysis(table({ extra: [diaphragm(H, { name: 'again' })] }), { kind: 'static' })).toThrow(/two rigid diaphragms/);
  });
});
describe('links in linear analysis', () => {
  it('a link with shear stiffness balances the shear with end moments', () => {
    const lk = link(v(0, 0, 3), v(0, 0, 3.5), [{ t: 'linear', k: 1e9, c: 0 }, { t: 'bilinear', k: 2e6, fy: 1e4, r: 0.1 }, { t: 'linear', k: 2e6, c: 0 }, { t: 'linear', k: 1e8, c: 0 }, { t: 'linear', k: 1e8, c: 0 }, { t: 'linear', k: 1e8, c: 0 }]);
    const m = buildModel([beam(v(0, 0, 0), v(0, 0, 3), mat, col), lk], [support(v(0, 0, 0))], [pointLoad(v(0, 0, 3.5), v(1000, 500, 0))]);
    const r = runAnalysis(m, { kind: 'static' }).cases[0];
    expect(r.reactions[4]).toBeCloseTo(-3500, 5); expect(r.reactions[3]).toBeCloseTo(1750, 5); expect(r.equilibrium.maxResidual).toBeLessThan(1e-5);
  });
});
void lineLoad;
