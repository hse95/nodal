import { describe, it, expect } from 'vitest';
import '../src/components';
import { Engine, emptyProject, registry } from '../src/core/graph';
import { GB, EXAMPLES } from '../src/examples';
import { hasIcon } from '../src/ui/icons';
import type { ProjectFile } from '../src/core/types';
import type { FEModel } from '../src/fe/model';

/** The project after saving and loading again. */
const saved = (p: ProjectFile): ProjectFile => JSON.parse(JSON.stringify(p));
/** Two spans of 20 (project length units), a girder, supports. */
function girder(units: 'SI' | 'US' = 'SI'): GB {
  const g = new GB('t', '', units);
  g.n('l1', 'crv.line', 0, 0, { consts: { A: '0, 0, 0', B: '20, 0, 0' } }); g.n('l2', 'crv.line', 0, 1, { consts: { A: '20, 0, 0', B: '40, 0, 0' } }); g.n('sec', 'fe.sec.rect', 0, 2, { consts: units === 'SI' ? { Width: 600, Depth: 1500 } : { Width: 24, Depth: 60 } });
  g.n('b', 'fe.beam', 1, 0, { consts: { ID: 'girder' } }); g.w('l1', 'b', 'Curve').w('l2', 'b', 'Curve').w('sec', 'b', 'Section');
  g.n('s1', 'fe.support', 1, 2, { consts: { Point: '0, 0, 0', Conditions: 'ux uy uz rx' } }); g.n('p', 'param.panel', 0, 5, { state: { text: '20, 0, 0\n40, 0, 0' } }); g.n('s2', 'fe.support', 1, 3, { consts: { Conditions: 'uy uz' } }); g.w('p', 's2', 'Point');
  return g;
}
const assemble = (g: GB, els: string, out: string | number = 0) => { g.n('m', 'fe.assemble', 3, 0); g.w(els, 'm', 'Elements', out).w('s1', 'm', 'Supports').w('s2', 'm', 'Supports'); };
async function run(g: GB) { const e = new Engine(), p = saved(g.p); await e.run(p); const o = (k: string, name: string) => { const n = p.graph.nodes.find(q => q.id === g.ids[k])!, i = registry.get(n.type)!.outputs.findIndex(q => q.name === name); if (i < 0) throw new Error(name); return e.outputs(n.id)[i]; }; return { e, all: (k: string, name: string) => o(k, name)?.allItems() as any[], one: (k: string, name: string) => o(k, name)?.first() as any, st: (k: string) => e.status(g.ids[k]) }; }

describe('bridge components', () => {
  it('every component has an icon, an example and complete ports', () => {
    for (const id of ['fe.vehicle', 'fe.moving', 'fe.moving.step', 'fe.tendon', 'fe.tendon.secondary', 'fe.res.fiber']) { const d = registry.get(id)!; expect(hasIcon(id), id).toBeTruthy(); expect(d.example, id).toBeTruthy(); expect(d.desc.length).toBeGreaterThan(80); for (const p of [...d.inputs, ...d.outputs]) expect(p.desc, `${id} ${p.name}`).toBeTruthy(); expect(new Set(d.inputs.map(p => p.name)).size).toBe(d.inputs.length); }
    expect(emptyProject('x').format).toBe('nodal');
  });
  it('vehicle and envelope: a saved project gives the same answer in SI and US units', async () => {
    const vals: number[][] = [];
    for (const units of ['SI', 'US'] as const) {
      const f = units === 'SI' ? 1 : 1 / 0.3048, F = units === 'SI' ? 1 : 1000 / 4448.2216152605, g = new GB('t', '', units), X = [0, 20 * f, 40 * f];
      g.n('l1', 'crv.line', 0, 0, { consts: { A: '0, 0, 0', B: `${X[1]}, 0, 0` } }); g.n('l2', 'crv.line', 0, 1, { consts: { A: `${X[1]}, 0, 0`, B: `${X[2]}, 0, 0` } }); g.n('sec', 'fe.sec.i', 0, 2); g.n('b', 'fe.beam', 1, 0); g.w('l1', 'b', 'Curve').w('l2', 'b', 'Curve').w('sec', 'b', 'Section');
      g.n('s1', 'fe.support', 1, 2, { consts: { Point: '0, 0, 0', Conditions: 'ux uy uz rx' } }); g.n('p', 'param.panel', 0, 5, { state: { text: `${X[1]}, 0, 0\n${X[2]}, 0, 0` } }); g.n('s2', 'fe.support', 1, 3, { consts: { Conditions: 'uy uz' } }); g.w('p', 's2', 'Point'); assemble(g, 'b');
      g.n('v', 'fe.vehicle', 2, 0, { consts: { Axles: [50 * F, 100 * F, 100 * F], Spacings: [3 * f, 1.5 * f], 'Max Spacing': 6 * f, 'Lane Load': 9 * F / f, IM: 20, Name: 'Mine' } }); g.n('e', 'fe.moving', 4, 0, { consts: { Distribution: 0.6, Lanes: 2, Presence: 1 } }); g.w('m', 'e', 'Model').w('v', 'e', 'Vehicles');
      g.n('st', 'fe.static', 5, 0); g.w('e', 'st', 'Model', 'Model'); g.n('env', 'fe.res.forces', 6, 0, { consts: { Case: 'LL min', Stations: 1 } }); g.w('st', 'env', 'Result');
      const r = await run(g); expect(r.st('v').messages).toEqual([]); expect(r.st('e').messages).toEqual([]); expect(r.st('e').state).toBe('ok');
      const M = units === 'SI' ? 1 : 1.3558179483314; vals.push([r.one('e', 'Highest') * M, r.one('e', 'Lowest') * M, r.one('e', 'Lowest At') / f]);
      expect(Math.min(...r.all('env', 'My')) / r.one('e', 'Lowest')).toBeCloseTo(1, 7); expect(r.all('e', 'Max').length).toBe(r.all('e', 'Position').length); expect(r.all('e', 'Curves')).toHaveLength(2); expect(r.one('e', 'Table').rows.length).toBeGreaterThan(10); expect(r.all('e', 'Governing')[1]).toMatch(/Smallest My = .* at 20.*|Smallest My = .* at 65.62.*/); expect(r.all('e', 'Governing')[1]).toContain('Mine');
    }
    vals[0].forEach((x, i) => expect(vals[1][i] / x).toBeCloseTo(1, 7)); expect(vals[0][2]).toBeCloseTo(20, 6);
  });
  it('HL-93 follows the units of the project', async () => {
    for (const [units, text] of [['US', '8 – 14 ft – 32 – 14 to 30 ft – 32 kip'], ['SI', '35 – 4.3 m – 145 – 4.3 to 9 m – 145 kN']] as const) { const g = new GB('t', '', units); g.n('v', 'fe.vehicle', 0, 0); const r = await run(g); expect(r.all('v', 'Vehicle')).toHaveLength(3); expect(r.all('v', 'Info')[0]).toContain(text); }
    const g = new GB('t', '', 'US'); g.n('v', 'fe.vehicle', 0, 0, { consts: { Type: 'fatigue' } }); const r = await run(g); expect(r.all('v', 'Info')[0]).toBe('Fatigue truck: 8 – 14 ft – 32 – 30 ft – 32 kip, IM 15 %');
  });
  it('reactions, deflections and vehicle positions', async () => {
    const g = girder(); assemble(g, 'b'); g.n('v', 'fe.vehicle', 2, 0, { consts: { Axles: 100, IM: 0 } });
    g.n('r', 'fe.moving', 4, 0, { consts: { Response: 'reaction' } }); g.n('d', 'fe.moving', 4, 1, { consts: { Response: 'deflection' } }); for (const k of ['r', 'd']) g.w('m', k, 'Model').w('v', k, 'Vehicles');
    g.n('q', 'fe.moving.step', 4, 2, { consts: { Position: [5, 20, 60] } }); g.w('m', 'q', 'Model').w('v', 'q', 'Vehicle'); g.n('st', 'fe.static', 5, 0); g.w('q', 'st', 'Model'); g.n('re', 'fe.res.react', 6, 0, { consts: { Case: 'LL 2' } }); g.w('st', 're', 'Result');
    const x = await run(g); expect(x.all('r', 'Position').map((s: number) => +s.toFixed(6))).toEqual([0, 20, 40]); expect(x.one('r', 'Highest')).toBeCloseTo(100, 8); expect(x.one('r', 'Lowest')).toBeCloseTo(-9.6225, 3); expect(x.one('d', 'Lowest')).toBeLessThan(0); expect(x.one('q', 'Path Length')).toBeCloseTo(40, 9);
    expect(x.one('re', 'Sum').z).toBeCloseTo(100, 6); expect(x.one('q', 'Model').cases).toEqual(['LL 1', 'LL 2', 'LL 3']); expect(x.st('st').state).not.toBe('error');
  });
  it('tendon: elements and loads go to the model, the secondary moment and the fiber stresses come back', async () => {
    const g = girder(); g.n('t', 'fe.tendon', 2, 0, { consts: { Eccentricity: [0, 500, -400, 500, 0], Force: 4000, Area: 28, Slip: 6, Jacking: 'both', 'Long-Term Loss': 120 } }); g.w('b', 't', 'Elements'); assemble(g, 't', 'Elements'); g.w('t', 'm', 'Loads', 'Loads');
    g.n('st', 'fe.static', 4, 0); g.w('m', 'st', 'Model'); g.n('x', 'fe.tendon.secondary', 5, 0); g.w('st', 'x', 'Result').w('t', 'x', 'Tendons', 'Tendon'); g.n('f', 'fe.res.fiber', 5, 2); g.w('st', 'f', 'Result');
    const r = await run(g); for (const k of ['t', 'm', 'st', 'x', 'f']) expect(r.st(k).messages, k).toEqual([]);
    const m = r.one('m', 'Model') as FEModel; expect(m.cases).toEqual(['PT']); const s = r.all('x', 'Position') as number[], sec = r.all('x', 'Secondary') as number[], i = s.findIndex(q => Math.abs(q - 20) < 1e-9), k = sec[i] / 20; expect(k).not.toBe(0); s.forEach((q, j) => expect(Math.abs(sec[j] - k * (q <= 20 ? q : 40 - q))).toBeLessThan(1e-6 * Math.abs(sec[i])));
    // Fiber stresses at the first anchor: pure compression of the anchor force, P cos θ/A.
    const P = r.all('t', 'Force')[0]; expect(r.all('f', 'Top')[0] / r.all('f', 'Bottom')[0]).toBeCloseTo(1, 6); expect(-r.all('f', 'Top')[0] / (P / 0.9 / 1000)).toBeCloseTo(1, 2);
    expect(r.all('t', 'Info').join(' ')).toMatch(/Elongation at jacking: .* mm \(.* at the start, .* at the end\).*Long-term loss 120 MPa/); expect(r.one('t', 'Elongation')).toBeGreaterThan(100);
  });
  it('errors tell the user what to do', async () => {
    const msg = async (type: string, consts: any, wire?: (g: GB) => void) => { const g = girder(); assemble(g, 'b'); g.n('v', 'fe.vehicle', 2, 0); g.n('x', type, 4, 0, { consts }); wire?.(g); const r = await run(g); return r.st('x').messages.join(' '); };
    expect(await msg('fe.vehicle', { Axles: [1, 2, 3], Spacings: [1, 2, 3] })).toMatch(/3 axles need 2 spacings/); expect(await msg('fe.vehicle', { Type: 'HS20' })).toMatch(/not known/); expect(await msg('fe.vehicle', { Type: 'custom' })).toMatch(/axle loads/); expect(await msg('fe.vehicle', { Axles: [1, 2], Spacings: 4, 'Max Spacing': 3 })).toMatch(/must not be smaller/);
    const m = (g: GB) => { g.w('m', 'x', 'Model').w('v', 'x', 'Vehicles'); }; expect(await msg('fe.moving', { Response: 'stress' }, m)).toMatch(/not known/); expect(await msg('fe.moving', { Path: ['deck'] }, m)).toMatch(/No line element has the ID "deck"/); expect(await msg('fe.moving', { Lanes: 0 }, m)).toMatch(/Lanes must be greater/); expect(await msg('fe.moving', { Vehicles: ['truck'] }, g => { g.w('m', 'x', 'Model'); })).toMatch(/Connect the Vehicle output/);
    const t = (g: GB) => { g.w('b', 'x', 'Elements'); }; expect(await msg('fe.tendon', {}, t)).toMatch(/Give the eccentricity/); expect(await msg('fe.tendon', { Eccentricity: [0, 1], Jacking: 'left' }, t)).toMatch(/Jacking must be/); expect(await msg('fe.tendon', { Eccentricity: [0, 1], IDs: ['q'] }, t)).toMatch(/No beam element has the ID "q"/);
  });
  it('the elements that went into the tendon, connected by mistake, are reported', async () => {
    const g = girder(); g.n('t', 'fe.tendon', 2, 0, { consts: { Eccentricity: [0, 500, -400, 500, 0], Force: 4000, Area: 28 } }); g.w('b', 't', 'Elements'); assemble(g, 'b'); g.w('t', 'm', 'Loads', 'Loads'); const r = await run(g); expect(r.st('m').messages.join(' ')).toMatch(/Connect the Elements output of the Tendon/);
  });
  it('the example is in the gallery', () => { expect(EXAMPLES.some(e => e.id === 'hl93-girder')).toBe(true); });
});
