import { describe, it, expect } from 'vitest';
import { v } from '../src/geom/vec';
import { buildModel, material, secRect } from '../src/fe/model';
import { beam, solid, support, pointLoad, diaphragm, tempLoad } from '../src/fe/parts';
import { runAnalysis } from '../src/fe/analysis';
import { cutForce } from '../src/fe/story';
import { addLoads } from '../src/fe/addloads';

const mat = material('m', 30e9, 0.2, 0, 1, 1e-5);
/** A solid wall of n x 1 x 4 hexahedra next to a frame column, joined by a rigid floor at the top. */
function wall() {
  const els: any[] = [], n = 3, a = 0.5, nz = 8, h = 0.5;
  for (let i = 0; i < n; i++) for (let k = 0; k < nz; k++) { const x = i * a, z = k * h, q = (dx: number, dy: number, dz: number) => v(x + dx * a, dy * 0.3, z + dz * h); els.push(solid([q(0, 0, 0), q(1, 0, 0), q(1, 1, 0), q(0, 1, 0), q(0, 0, 1), q(1, 0, 1), q(1, 1, 1), q(0, 1, 1)], mat, 'wall')); }
  els.push(beam(v(5, 0, 0), v(5, 0, 2), mat, secRect(0.4, 0.4), { id: 'c' }), beam(v(5, 0, 2), v(5, 0, 4), mat, secRect(0.4, 0.4), { id: 'c' }));
  const sup = [support(v(5, 0, 0)), diaphragm(4)]; for (let i = 0; i <= n; i++) for (const y of [0, 0.3]) sup.unshift(support(v(i * a, y, 0), 'ux uy uz'));
  return buildModel(els, sup, [pointLoad(v(5, 0, 4), v(80e3, 25e3, 0))]);
}
describe('packages together: solids, rigid floors and story shears', () => {
  it('the cut through a solid wall and a column carries the story shear, moment and torque of the load', () => {
    const m = wall(), r = runAnalysis(m, { kind: 'static' }).cases[0], inside = Uint8Array.from({ length: m.nodes.length / 3 }, (_, i) => (m.nodes[3 * i + 2] > 1.9 ? 1 : 0));
    const F = cutForce(m, r, inside, { x: 0, y: 0, z: 0 });
    [80e3, 25e3, 0, -4 * 25e3, 4 * 80e3, 5 * 25e3].forEach((x, i) => expect(Math.abs(F[i] - x) / 80e3).toBeLessThan(1e-7));
    expect(r.equilibrium.relError).toBeLessThan(1e-9);
  });
  it('loads added to an assembled model reach solids', () => {
    const m = wall(), a = addLoads(m, [tempLoad(20, 0, 0, ['wall'], 'T'), { k: 'load', kind: 'face', lc: 'P', p: v(0, 0.15, 2), angle: 20, q: 1000, dir: null, projected: false, summary: '' } as any]);
    expect(a.loads.filter(l => l.t === 'solidTemp').length).toBe(24); expect(a.loads.filter(l => l.t === 'face').length).toBe(8);
    const r = runAnalysis(a, { kind: 'static' }), P = r.cases[a.cases.indexOf('P')];
    expect(Math.abs(P.equilibrium.applied[0] - 1000 * 0.3 * 4)).toBeLessThan(1e-6);
  });
});

describe('packages together: tendons and construction stages', () => {
  it('stages with P-Delta refuse tendon loads; without it they take them', async () => {
    const { lineLoad } = await import('../src/fe/parts');
    const m = buildModel([beam(v(0, 0, 0), v(5, 0, 0), mat, secRect(0.3, 0.6), { id: 'b' }), beam(v(5, 0, 0), v(10, 0, 0), mat, secRect(0.3, 0.6), { id: 'b' })], [support(v(0, 0, 0), 'ux uy uz rx'), support(v(10, 0, 0), 'uy uz')], [{ ...lineLoad(v(0, 0, 1e3), undefined, { lc: 'PT' }), tendon: true as const }]);
    const stages: any = [{ name: 'S1', days: 0, add: [], remove: [], supAdd: [], supRemove: [], loads: [{ name: 'PT', factor: 1 }], unload: [], age: 28 }];
    expect(() => runAnalysis(m, { kind: 'staged', stages, pDelta: true } as any)).toThrow(/tendon/);
    expect(runAnalysis(m, { kind: 'staged', stages } as any).cases.length).toBeGreaterThan(0);
  });
});
