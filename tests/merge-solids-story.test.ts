import { describe, it, expect } from 'vitest';
import { v } from '../src/geom/vec';
import { buildModel, material, secRect } from '../src/fe/model';
import { beam, solid, support, pointLoad, diaphragm, tempLoad, massSource } from '../src/fe/parts';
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

describe('packages together: second-order analysis of solids', () => {
  it('the base moment of a solid column includes P times its deflection (and H times its shortening)', () => {
    const els: any[] = [], a = 0.2, nz = 20, L = 4, h = L / nz;
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) for (let k = 0; k < nz; k++) { const q = (dx: number, dy: number, dz: number) => v((i + dx) * a / 2, (j + dy) * a / 2, (k + dz) * h); els.push(solid([q(0, 0, 0), q(1, 0, 0), q(1, 1, 0), q(0, 1, 0), q(0, 0, 1), q(1, 0, 1), q(1, 1, 1), q(0, 1, 1)], mat, 'col')); }
    const sup = [0, 1, 2].flatMap(i => [0, 1, 2].map(j => support(v(i * a / 2, j * a / 2, 0), 'ux uy uz')));
    const H = 100, P = 200e3, m = buildModel(els, sup, [pointLoad(v(a / 2, a / 2, L), v(H, 0, -P))]);
    const r = runAnalysis(m, { kind: 'second-order' }).cases[0];
    let Mb = 0, V = 0, top = -1; for (let n = 0; n < m.nodes.length / 3; n++) { V += r.reactions[6 * n]; Mb += -(m.nodes[3 * n] - a / 2) * r.reactions[6 * n + 2]; if (m.nodes[3 * n] === a / 2 && m.nodes[3 * n + 1] === a / 2 && Math.abs(m.nodes[3 * n + 2] - L) < 1e-9) top = n; }
    const d = r.u[6 * top], EI = 30e9 * a ** 4 / 12, k = Math.sqrt(P / EI), exact = H / P * (Math.tan(k * L) / k - L);
    expect(V).toBeCloseTo(-H, 5);
    expect(Math.abs(d / exact - 1)).toBeLessThan(0.01);
    expect(Math.abs(Math.abs(Mb) / (H * (L + r.u[6 * top + 2]) + P * d) - 1)).toBeLessThan(1e-5);
  });
});

describe('packages together: nonlinear engine with solids, rigid floors and the mass source', () => {
  // Eccentric floor on a solid wall and a column, with masses from loads: nothing yields, so the linear analyses are the reference.
  const model = () => { const m = wall(); return addLoads(m, [pointLoad(v(5, 0, 4), v(0, 0, -200e3), v(), 'D'), pointLoad(v(0, 0, 4), v(0, 0, -100e3), v(), 'D'), pointLoad(v(1.5, 0.3, 4), v(0, 0, -100e3), v(), 'D'), massSource({ D: 1 })]); };
  const node = (m: any, x: number, y: number, z: number) => { for (let n = 0; n < m.nodes.length / 3; n++) if (Math.hypot(m.nodes[3 * n] - x, m.nodes[3 * n + 1] - y, m.nodes[3 * n + 2] - z) < 1e-9) return n; return -1; };
  it('nonlinear static equals linear static', () => {
    const m = model(), c = node(m, 5, 0, 4), lin = runAnalysis(m, { kind: 'static' }).cases[0], nl = runAnalysis(m, { kind: 'nl-static', nl: { geometry: 'linear', control: 'load', pattern: 'LC1', node: c, protocol: [1], step: 0.5 } });
    const last = nl.cases[nl.cases.length - 1]; let e = 0, mx = 0; for (let i = 0; i < lin.u.length; i++) { e = Math.max(e, Math.abs(last.u[i] - lin.u[i])); mx = Math.max(mx, Math.abs(lin.u[i])); }
    expect(nl.nl!.completed).toBe(true); expect(e / mx).toBeLessThan(1e-7);
  });
  it('nonlinear time history equals the linear one', () => {
    const m = model(), c = node(m, 5, 0, 4), rec = Array.from({ length: 101 }, (_, i) => [i * 0.01, 0.2 * Math.sin(2 * Math.PI * i * 0.01 / 0.3)]), T = { periodA: 0.3, periodB: 0.05 };
    const lin = runAnalysis(m, { kind: 'history', record: rec, input: 'ground', direction: 'x', dt: 0.01, duration: 1, damping: 0.05, monitor: { node: c, dof: 0 }, consistentMass: false, ...T }).history!;
    const nl = runAnalysis(m, { kind: 'nl-history', nl: { geometry: 'linear', ground: [rec, null, null], dt: 0.01, duration: 1, damping: 0.05, consistentMass: false, monitors: [c], dof: 0, ...T } }).history!;
    const pk = Math.max(...lin.monitor.map(Math.abs)); expect(pk).toBeGreaterThan(1e-5); expect(nl.monitor.length).toBe(lin.monitor.length);
    expect(Math.max(...lin.monitor.map((x, i) => Math.abs(x - nl.monitor[i]))) / pk).toBeLessThan(1e-6);
  });
});
