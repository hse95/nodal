/** Defects found in the blind run outside the expected values, each as small as it could be made. They are kept as failing tests: one that starts to pass must lose its `.fails`. */
import { describe, it, expect } from 'vitest';
import { Job, res, disp, reaction, nodesWhere, P, pct } from './kit';
import { ring } from './runs1';
import { MeshReport } from '../../../src/fe/tet/mesher';

void (0 as unknown as MeshReport);
const said = (j: Job) => { const l = j.log(); return [...l.errors, ...l.warnings].join(' | '); };
/** A bar of two cubes of 0.1 m, fixed at one end and pulled with 1 MPa: as two Mesh Solids with a gap, or as one body. */
async function cubes(gap: number | null, h: number) {
  const j = new Job(), x = 0.1 + (gap ?? 0), a = j.mesh(j.box([0, 0, 0], gap === null ? 0.2 : 0.1, 0.1, 0.1), j.mat(), { Size: h }, 'A'), b = gap === null ? a : j.mesh(j.box([x, 0, 0], 0.1, 0.1, 0.1), j.mat(), { Size: h, ID: 'W' }, 'B'), s = j.add('fe.static', { Model: j.model(gap === null ? [a] : [a, b], [j.hold(j.plane(a, [0, 0, 0], [1, 0, 0]), 'fixed')], [j.press(j.plane(b, [x + 0.1, 0, 0], [1, 0, 0]), -1e6)]) }); await j.go(); const r = j.one(s); return { u: r ? disp(res(r), [x + 0.1, 0.05, 0.05])[0] : NaN, said: said(j) };
}
async function hydrostatic(nu: number) { const x = await ring({ a: 0.1, b: 0.2, t: 0.05, p: 100e6, mat: { E_Pa: 1e9, nu } }, { Size: 0.025 }), c = x.j.add('fe.res.solidcheck', { Result: x.key }); await x.j.go(); const exact = 200e6 * (1 + nu) / 9; return { off: Math.max(...nodesWhere(x, () => true).map(q => Math.abs((q.s[0] + q.s[1] + q.s[2]) / 3 - exact))) / 1e6, error: x.j.one(c, 'Error') as number, said: said(x.j) }; }

describe('blind run of solids: defects', () => {
  it('reference: two cubes as one body stretch by 0.93 to 0.95 µm', async () => { const a = await cubes(null, 0.05); expect(Math.abs(pct(a.u, 1e6 * 0.2 / 210e9))).toBeLessThan(3); });
  it('two Mesh Solids that share a face are joined only where nodes happen to meet, without a word (2.5 times too soft at size 0.05)', async () => { const a = await cubes(null, 0.05), b = await cubes(0, 0.05); expect(Math.abs(pct(b.u, a.u)) < 2 || /touch|join|connect|separate/i.test(b.said), `${b.u} against ${a.u}; messages: ${b.said}`).toBe(true); }, 60000);
  it('two Mesh Solids with a gap of 0.9 mm are joined by the tolerance of Assemble Model (1 mm), without a word', async () => { const b = await cubes(0.0009, 0.05); expect(b.said).toMatch(/separate|gap|no support/i); }, 60000);
  it('with a gap of 2 mm the loose body is named', async () => { expect((await cubes(0.002, 0.05)).said).toMatch(/separate parts.*no support/); }, 60000);
  it('Elastic-Plastic Solids: a rigid punch pressed 3 cm into a half space (hexahedra): plastic strain of 1e20 and a false limit load', async () => {
    const j = new Job(), f = (o: number[], n: [number, number, number]) => j.plane('@mesh', o, n), els = j.add('fe.solid.box', { Corner: P([0, 0, -3]), Size: P([6, 0.15, 3]), Nx: 24, Ny: 1, Nz: 12, Material: j.mat({ yield_Pa: 250e6 }) }, 'mesh'), top = f([0, 0, 0], [0, 0, 1]); await j.go(); const S = j.nodes(top).filter(p => p[0] < 1 + 1e-6);
    const k = j.add('fe.solid.plastic', { Model: j.model([els], [j.hold(f([0, 0, 0], [0, 1, 0]), 'uy'), j.hold(f([0, 0.15, 0], [0, 1, 0]), 'uy'), j.hold(f([0, 0, 0], [1, 0, 0]), 'ux'), j.hold(f([6, 0, 0], [1, 0, 0]), 'ux'), j.hold(f([0, 0, -3], [0, 0, 1]), 'fixed'), j.move(S, 'uz', S.map(() => [0, 0, -0.03]))]), Steps: 10 }); await j.go();
    expect(j.one(k, 'Plastic Strain')).toBeLessThan(1); expect(j.one(k, 'Reached')).toBe(1); const p = -reaction(res(j.one(k)), q => Math.abs(q[2]) < 1e-7).f[2] / 0.15 / 144.338e6; expect(Math.abs(pct(p, 5.14159))).toBeLessThan(8);
  }, 120000);
  it('nearly incompressible material (ν = 0.4999): the mean stress at the nodes is hundreds of MPa off, the estimated error is 3 % and nothing is said', async () => { const a = await hydrostatic(0.4999); expect(a.off < 15 || /Poisson|incompressible/i.test(a.said), `off by ${a.off} MPa at a pressure of 100 MPa; estimated error ${a.error} %`).toBe(true); }, 60000);
  it('the same with ν = 0.3: within 5 MPa', async () => { expect((await hydrostatic(0.3)).off).toBeLessThan(5); }, 60000);
  it('Temperature Load for an ID that is not in the model is dropped without a word', async () => { const j = new Job(), els = j.mesh(j.box([0, 0, 0], 0.1, 0.1, 0.1), j.mat(), { Size: 0.05 }, 'mesh'); j.add('fe.static', { Model: j.model([els], [j.hold(j.plane(els, [0, 0, 0], [1, 0, 0]), 'fixed')], [j.add('fe.load.temp', { Change: 50, IDs: ['nope'] })]) }); await j.go(); expect(said(j)).toMatch(/nope|temperature/i); });
  it('the gradients of Temperature Load are dropped for solids without a word', async () => { const j = new Job(), els = j.mesh(j.box([0, 0, 0], 0.1, 0.1, 0.1), j.mat(), { Size: 0.05 }, 'mesh'); j.add('fe.static', { Model: j.model([els], [j.hold(j.plane(els, [0, 0, 0], [1, 0, 0]), 'fixed')], [j.add('fe.load.temp', { Change: 0, 'Gradient Z': 100 })]) }); await j.go(); expect(said(j)).toMatch(/gradient|temperature/i); });
  it('Solid Summary calls the bore stress of a thick pipe "without limit", because it lies on a plane of symmetry', async () => { const x = await ring({ a: 0.1, b: 0.2, t: 0.05, p: 100e6 }, { Size: 0.025 }), c = x.j.add('fe.res.solidcheck', { Result: x.key }); await x.j.go(); expect(Math.abs(pct(x.j.one(c, 'Max Stress'), 231.32))).toBeLessThan(2); expect(x.j.st(c).messages.join()).not.toMatch(/no limit/); });
  it('a quarter pipe with 24 facets around a full circle: bore stress 19 % high, and the warning about coarse facets does not come', async () => { const x = await ring({ a: 0.1, b: 0.2, t: 0.05, p: 100e6, seg: 24 }, { Size: 0.02 }); expect(said(x.j)).toMatch(/facets/); });
});
