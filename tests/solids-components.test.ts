/** The components of meshed solids through the graph engine, in SI and US projects, with the messages for what cannot work. */
import { describe, it, expect } from 'vitest';
import '../src/components';
import { Engine } from '../src/core/graph';
import { GB } from '../src/examples';
import { unitSystem } from '../src/fe/units';
import type { FEResult } from '../src/fe/system';

type Init = Record<string, unknown>;
/** Nodes as key: [type, constants], wires as [from, output, to, input]. */
async function graph(units: 'SI' | 'US', nodes: Record<string, [string, Init?]>, wires: [string, string | number, string, string][]) {
  const g = new GB('Test', '', units); Object.entries(nodes).forEach(([k, [type, consts]], i) => g.n(k, type, i % 8, 4 * Math.floor(i / 8), { consts: consts ?? {} } as never)); for (const [a, o, b, i] of wires) g.w(a, b, i, o);
  const e = new Engine(); await e.run(g.p); return { st: (k: string) => e.status(g.ids[k]), out: (k: string, i = 0) => e.outputs(g.ids[k])[i]?.first() as any, all: (k: string, i = 0) => (e.outputs(g.ids[k])[i]?.allItems() ?? []) as any[] };
}
const P = (x: number, y: number, z: number) => ({ x, y, z });
/** A cantilever 1 m × 0.1 m × 0.2 m with 50 kN at its free end (no side strain, so that the wall does not hold anything that beam theory leaves free), in the units of the project. */
const cantilever = (units: 'SI' | 'US', fix: string, more: Record<string, [string, Init?]> = {}, wires: [string, string | number, string, string][] = [], F = 50e3) => {
  const u = unitSystem(units), L = u.len.f, q = (x: number) => x / L;
  return graph(units, { mat: ['fe.material.custom', { Name: 'S', E: 210e9 / u.stress.f, Nu: 0, G: 210e9 / 2 / u.stress.f, Density: 7850 / u.density.f, Strength: 355e6 / u.stress.f, Alpha: 1.2e-5 / u.alpha.f }], box: ['solid.box', { X: q(1), Y: q(0.1), Z: q(0.2) }], mesh: ['fe.solid.mesh', { Size: q(0.06) }], wall: ['fe.solid.pick', { Direction: P(-1, 0, 0) }], end: ['fe.solid.pick', { Point: P(q(1), q(0.05), q(0.1)) }], hold: ['fe.solid.hold', { Conditions: fix }], force: ['fe.solid.force', { Force: P(0, 0, -F / u.force.f) }], model: ['fe.assemble'], run: ['fe.static'], sum: ['fe.res.solidcheck'], ...more },
    [['box', 0, 'mesh', 'Mesh'], ['mat', 0, 'mesh', 'Material'], ['mesh', 0, 'wall', 'Elements'], ['mesh', 0, 'end', 'Elements'], ['wall', 0, 'hold', 'Faces'], ['end', 0, 'force', 'Faces'], ['mesh', 0, 'model', 'Elements'], ['hold', 0, 'model', 'Supports'], ['force', 0, 'model', 'Loads'], ['model', 0, 'run', 'Model'], ['run', 0, 'sum', 'Result'], ...wires]);
};
const errors = (g: { st: (k: string) => { state: string; messages: string[] } }, ...keys: string[]) => keys.map(k => `${k}: ${g.st(k).messages.join(' | ')}`).join('\n');

describe('components of meshed solids', () => {
  const tips: number[] = [];
  for (const units of ['SI', 'US'] as const) it(`${units}: a cantilever from box to result, with the same answer in both unit systems`, async () => {
    const u = unitSystem(units), g = await cantilever(units, 'fixed', { line: ['fe.res.solidline', { From: P(0.5 / u.len.f, 0.05 / u.len.f, 1e-6), To: P(0.5 / u.len.f, 0.05 / u.len.f, 0.2 / u.len.f - 1e-6), Quantity: 'sxx' }] }, [['run', 0, 'line', 'Result']]);
    for (const k of ['mesh', 'wall', 'end', 'hold', 'force', 'model', 'run', 'line']) expect(g.st(k).state, errors(g, k)).toBe('ok');
    expect(g.out('mesh', 3) * u.len.f ** 3 / 0.02).toBeCloseTo(1, 9); expect(g.out('end', 3) * u.len.f ** 2 / 0.02).toBeCloseTo(1, 9);
    const r = g.out('run') as FEResult, c = r.cases[0], x = r.model.nodes, tip = Math.min(...Array.from({ length: x.length / 3 }, (_, n) => c.u[6 * n + 2])), I = 0.1 * 0.2 ** 3 / 12, w = 50e3 / 3 / 210e9 / I + 50e3 / (5 / 6 * 210e9 / 2 * 0.02); tips.push(tip);
    expect(Math.abs(-tip / w - 1)).toBeLessThan(0.01); expect(c.equilibrium.reactions[2]).toBeCloseTo(50e3, 3); expect(c.equilibrium.relError).toBeLessThan(1e-9);
    // Across the section in the middle: bending stress M c / I = 25 kNm · 0.1 / I, no mean value.
    const s = 25e3 * 0.1 / I / u.stress.f; expect(Math.abs(g.out('line', 3) / s)).toBeLessThan(0.01); expect(Math.abs(Math.abs(g.out('line', 4)) / s - 1)).toBeLessThan(0.02);
    expect(g.st('sum').messages.join()).toMatch(/support/); if (tips.length === 2) expect(tips[1] / tips[0]).toBeCloseTo(1, 4);
  });
  it('a member joined to the solid passes its moment; without the connection a warning says that it is hinged', async () => {
    for (const on of [true, false]) {
      const g = await cantilever('SI', 'fixed', { join: ['fe.solid.join', { Point: P(1, 0.05, 0.1) }], sec: ['fe.sec.rect', { Width: 100, Depth: 200 }], ln: ['crv.line', { A: P(1, 0.05, 0.1), B: P(2, 0.05, 0.1) }], beam: ['fe.beam', { Shear: true }], pl: ['fe.load.point', { Point: P(2, 0.05, 0.1), Force: P(0, 0, -10) }] },
        [['end', 0, 'join', 'Faces'], ['ln', 0, 'beam', 'Curve'], ['sec', 0, 'beam', 'Section'], ['mat', 0, 'beam', 'Material'], ['beam', 0, 'model', 'Elements'], ['pl', 0, 'model', 'Loads'], ...(on ? [['join', 0, 'model', 'Supports'] as [string, number, string, string]] : [])], 0);
      if (!on) { expect(errors(g, 'model', 'run')).toMatch(/hinge|mechanism/i); continue; }
      expect(g.st('run').state, errors(g, 'run')).toBe('ok'); const r = g.out('run') as FEResult, I = 0.1 * 0.2 ** 3 / 12, w = 10e3 * 8 / 3 / 210e9 / I + 10e3 * 2 / (5 / 6 * 210e9 / 2 * 0.02); expect(Math.abs(-Math.min(...Array.from({ length: r.model.nodes.length / 3 }, (_, n) => r.cases[0].u[6 * n + 2])) / w - 1)).toBeLessThan(0.005);
    }
  });
  it('the elastic-plastic analysis turns red when the load cannot be carried, and keeps the state at the limit load', async () => {
    // Full plastic moment at the wall: fy b h² / 4 = 355 MPa → 355 kNm → 355 kN at 1 m. The clamped end and the shear change it a little.
    const g = await cantilever('SI', 'fixed', { pl: ['fe.solid.plastic', { Steps: 6 }] }, [['model', 0, 'pl', 'Model']], 500e3); expect(g.st('pl').state).toBe('error'); expect(g.st('pl').messages.join()).toMatch(/cannot be carried.*limit load/); const k = g.out('pl', 4) * 500 / 355; expect(k).toBeGreaterThan(0.97); expect(k).toBeLessThan(1.12); expect((g.out('pl') as FEResult).errors?.length).toBe(1);
  }, 60000);
  it('what cannot be meshed or picked is refused with the reason', async () => {
    const tri = { Vertices: [P(0, 0, 0), P(1, 0, 0), P(0, 1, 0), P(0, 0, 1)], Faces: ['0;2;1', '0;1;3', '1;2;3'] }, g = await graph('SI', { open: ['mesh.construct', tri], mesh: ['fe.solid.mesh'], chk: ['fe.solid.check'], box: ['solid.box'], m2: ['fe.solid.mesh', { Size: 0.5 }], bad: ['fe.solid.mesh', { Size: NaN }], far: ['fe.solid.pick', { Direction: P(1, 1, 1), Angle: 5 }], hold: ['fe.solid.hold', { Conditions: 'rx' }], ok: ['fe.solid.pick'] },
      [['open', 0, 'mesh', 'Mesh'], ['open', 0, 'chk', 'Mesh'], ['box', 0, 'm2', 'Mesh'], ['box', 0, 'bad', 'Mesh'], ['m2', 0, 'far', 'Elements'], ['m2', 0, 'ok', 'Elements'], ['ok', 0, 'hold', 'Faces']]);
    expect(g.st('mesh').state).toBe('error'); expect(errors(g, 'mesh')).toMatch(/open/); expect(g.out('chk', 0)).toBe(false); expect(g.all('chk', 2).length).toBe(3); expect(g.st('bad').state).toBe('error'); expect(errors(g, 'far')).toMatch(/No face of the body fits the direction/); expect(errors(g, 'hold')).toMatch(/no rotations/);
  });
});
