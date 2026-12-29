import { describe, it, expect } from 'vitest';
import '../src/components';
import { registry, Engine, makeNode, emptyProject } from '../src/core/graph';
import type { ProjectFile } from '../src/core/types';
import { hasIcon } from '../src/ui/icons';
import { formatLink, formatUniaxial, parseLink, parseUniaxial, artificialMotion, pulseMotion } from '../src/components/nonlinear';
import { unitSystem } from '../src/fe/units';
import type { FEResult } from '../src/fe/system';
import type { LinkLaw } from '../src/fe/model';

type W = [string, string, string, string];
/** Graph from a list of nodes and named wires. */
function build(nodes: Record<string, [string, Record<string, any>?]>, wires: W[], units: 'SI' | 'US' = 'SI'): ProjectFile {
  const p = emptyProject(); p.units = units;
  for (const [k, [type, consts]] of Object.entries(nodes)) p.graph.nodes.push(makeNode(type, 0, 0, { id: k, consts: consts ?? {} } as any));
  wires.forEach(([a, out, b, inp], i) => { const A = registry.get(nodes[a][0])!, B = registry.get(nodes[b][0])!, o = A.outputs.findIndex(x => x.name === out), n = B.inputs.findIndex(x => x.name === inp); if (o < 0 || n < 0) throw new Error(`${a}.${out} -> ${b}.${inp}`); p.graph.wires.push({ id: 'w' + i, from: a, out: o, to: b, inp: n }); });
  return p;
}
async function run(p: ProjectFile) { const e = new Engine(); await e.run(p); return e; }
const okAll = (e: Engine, p: ProjectFile) => { for (const n of p.graph.nodes) expect(['ok', 'warning'], `${n.id}: ${e.status(n.id).messages.join('; ')}`).toContain(e.status(n.id).state); };
const out = (e: Engine, id: string, name: string, p: ProjectFile) => e.outputs(id)[registry.get(p.graph.nodes.find(n => n.id === id)!.type)!.outputs.findIndex(o => o.name === name)];

const column = (units: 'SI' | 'US' = 'SI') => {
  const s = units === 'SI', L = s ? 3 : 3 / 0.3048, d = (x: number) => (s ? x : x / 25.4), S = (x: number) => (s ? x : x / 6.8947572931783), F = (x: number) => (s ? x : x / 4.4482216152605);
  return build({
    line: ['crv.line', { A: '0,0,0', B: `0,0,${L}` }], sec: ['fe.sec.rect', { Width: d(400), Depth: d(400) }], mat: ['fe.material.custom', { E: S(30000), Nu: 0.2, Density: s ? 2500 : 2500 / 16.01846337396, Strength: S(30) }], beam: ['fe.beam'],
    rc: ['fe.fiber.rc', { fy: S(420), Cover: d(40), 'Bar Diameter': d(20), 'Hoop Diameter': d(10), 'Hoop Spacing': d(100), 'Hoop fy': S(420) }], mk: ['fe.fiber.mk', { 'Axial Force': F(-500), Curvature: [s ? 0.1 : 0.1 * 0.3048] }],
    sup: ['fe.support', { Point: '0,0,0' }], g: ['fe.load.point', { Point: `0,0,${L}`, Force: `0,0,${F(-500)}`, Case: 'G' }], h: ['fe.load.point', { Point: `0,0,${L}`, Force: `${F(1)},0,0`, Case: 'H' }],
    model: ['fe.assemble'], nls: ['fe.nlstatic', { Gravity: 'G', Pattern: 'H', Control: `0,0,${L}`, Targets: [d(30), d(-30), d(60)], Step: d(2) }], plot: ['fe.nlplot', { What: 'section' }], en: ['fe.nlplot', { What: 'energy', Component: 'members' }],
  }, [['line', 'Line', 'beam', 'Curve'], ['sec', 'Section', 'beam', 'Section'], ['mat', 'Material', 'beam', 'Material'], ['beam', 'Elements', 'rc', 'Elements'], ['rc', 'Elements', 'mk', 'Elements'], ['rc', 'Elements', 'model', 'Elements'], ['sup', 'Support', 'model', 'Supports'], ['g', 'Load', 'model', 'Loads'], ['h', 'Load', 'model', 'Loads'], ['model', 'Model', 'nls', 'Model'], ['nls', 'Result', 'plot', 'Result'], ['nls', 'Result', 'en', 'Result']], units);
};
describe('nonlinear components', () => {
  it('have icons and examples', () => { const ids = registry.all().map(d => d.id).filter(id => /^fe\.(fiber|link|nl)/.test(id)); expect(ids.length).toBe(12); for (const id of ids) { expect(hasIcon(id), id).toBe(true); expect(registry.get(id)!.example, id).toBeTruthy(); } });
  it('reinforced concrete column: moment–curvature, cyclic push and plots, in SI and US units, before and after saving', async () => {
    const p = column(), e = await run(p); okAll(e, p);
    const nls = out(e, 'nls', 'Result', p).first() as FEResult; expect(nls.nl!.completed).toBe(true); expect(nls.nl!.disp!.length).toBeGreaterThan(70);
    const Mmax = Math.max(...(out(e, 'mk', 'Moment', p).allItems() as number[])), V = out(e, 'nls', 'Peak', p).first() as number; expect(out(e, 'mk', 'Ductility', p).first()).toBeGreaterThan(3);
    // Statics: V L + N Δ = M at the base, close to the moment capacity.
    expect((V * 3 + 500 * 0.06) / Mmax).toBeGreaterThan(0.9); expect((V * 3 + 500 * 0.06) / Mmax).toBeLessThan(1.05);
    expect(out(e, 'plot', 'Peak Y', p).first() as number).toBeLessThan(1.03 * Mmax); expect(out(e, 'en', 'Peak Y', p).first() as number).toBeGreaterThan(0);
    const q = JSON.parse(JSON.stringify(p)) as ProjectFile, e2 = await run(q); expect(out(e2, 'nls', 'Load', q).allItems()).toEqual(out(e, 'nls', 'Load', p).allItems());
    const us = column('US'), e3 = await run(us); okAll(e3, us); expect((out(e3, 'nls', 'Peak', us).first() as number) * 4.4482216152605 / V).toBeCloseTo(1, 5); expect((out(e3, 'mk', 'Yield Moment', us).first() as number) * 1.3558179483314 / (out(e, 'mk', 'Yield Moment', p).first() as number)).toBeCloseTo(1, 5);
  });
  it('isolated mass, damper, gap and steel fibers in a time history from a synthetic motion', async () => {
    const p = build({
      iso: ['crv.line', { A: '0,0,0', B: '0,0,0.3' }], col: ['crv.line', { A: '0,0,0.3', B: '0,0,3.3' }], dl: ['crv.line', { A: '2,0,0.3', B: '0,0,3.3' }], gl: ['crv.line', { A: '-1,0,0.3', B: '0,0,0.3' }], sec: ['fe.sec.i', { Depth: 300, Width: 300, Web: 12, Flange: 20 }], beam: ['fe.beam'], fib: ['fe.fiber.steel'],
      isolator: ['fe.link.isolator', { Type: 1, Radius: 1.5, Friction: 0.04 }], damper: ['fe.link.damper', { C: 20 }], gap: ['fe.link.gap', { Opening: 30 }], mass: ['fe.mass', { Point: '0,0,3.3', Mass: 20000 }], mass2: ['fe.mass', { Point: '0,0,0.3', Mass: 20000 }],
      s1: ['fe.support', { Point: '0,0,0' }], s2: ['fe.support', { Point: '2,0,0.3' }], s3: ['fe.support', { Point: '-1,0,0.3' }], s4: ['fe.support', { Point: '0,0,0.3', Conditions: 'uy rx ry rz' }], s5: ['fe.support', { Point: '0,0,3.3', Conditions: 'uy' }],
      w: ['fe.load.point', { Point: '0,0,3.3', Force: '0,0,-392', Case: 'G' }], model: ['fe.assemble'], gm: ['fe.nlmotion', { Duration: 6 }], tha: ['fe.nlhistory', { Gravity: 'G', Monitor: ['0,0,3.3'] }], p1: ['fe.nlplot', { Item: 'Isolator', Component: 'uz' }], p2: ['fe.nlplot', { Item: 'Damper' }],
    }, [['iso', 'Line', 'isolator', 'Curve'], ['col', 'Line', 'beam', 'Curve'], ['sec', 'Section', 'beam', 'Section'], ['beam', 'Elements', 'fib', 'Elements'], ['dl', 'Line', 'damper', 'Curve'], ['gl', 'Line', 'gap', 'Curve'], ...['isolator', 'fib', 'damper', 'gap', 'mass', 'mass2'].map(k => [k, 'Elements', 'model', 'Elements'] as W), ...['s1', 's2', 's3', 's4', 's5'].map(k => [k, 'Support', 'model', 'Supports'] as W), ['w', 'Load', 'model', 'Loads'], ['model', 'Model', 'tha', 'Model'], ['gm', 'Record', 'tha', 'Ground X'], ['tha', 'Result', 'p1', 'Result'], ['tha', 'Result', 'p2', 'Result']]);
    const e = await run(p); okAll(e, p); expect(out(e, 'tha', 'Energy Error', p).first() as number).toBeLessThan(1e-6);
    expect(out(e, 'p1', 'Peak Y', p).first() as number).toBeGreaterThan(0.04 * 392); expect(out(e, 'p1', 'Area', p).first() as number).toBeGreaterThan(0); expect(out(e, 'p2', 'Peak Y', p).first() as number).toBeGreaterThan(0);
  });
  it('laws written as text come back unchanged', () => {
    for (const n of ['SI', 'US'] as const) { const u = unitSystem(n); const laws: LinkLaw[] = [{ t: 'linear', k: 3e6, c: 2e4 }, { t: 'damper', k: 1e8, c: 3e5, alpha: 0.35 }, { t: 'bilinear', k: 1e7, fy: 4e4, r: 0.05 }, { t: 'boucwen', k: 1e7, fy: 4e4, r: 0.05, exp: 2 }, { t: 'gap', k: 1e8, open: 0.02 }, { t: 'hook', k: 1e8, open: 0.02 }];
      for (const l of laws) for (const d of [0, 4]) { const [e, q] = parseLink(formatLink(d, l, u), u); expect(e).toBe(d); for (const k of Object.keys(l)) { const a = (l as any)[k], b = (q as any)[k]; if (typeof a === 'number') expect(b / a).toBeCloseTo(1, 12); else expect(b).toBe(a); } }
      expect(parseUniaxial(formatUniaxial({ t: 'concrete', fc: 3e7, ec0: 0.002, fcu: 6e6, ecu: 0.006 }, u.stress.f), u.stress.f).t).toBe('concrete'); }
    const u = unitSystem('SI'); expect(() => parseLink('ux linear', u)).toThrow(/direction, a colon and a law/); expect(() => parseLink('ux: linear k', u)).toThrow(/name=number/); expect(() => parseLink('ux: magic k=1', u)).toThrow(/Unknown link law/); expect(() => parseUniaxial('bilinear E=1', 1)).toThrow(/fy is missing/);
  });
  it('synthetic motions: peak, length, repeatability; the pulse ends at rest', () => {
    const a = artificialMotion(0.4, 20, 0.01, 2.5, 1), b = artificialMotion(0.4, 20, 0.01, 2.5, 1), c = artificialMotion(0.4, 20, 0.01, 2.5, 2); expect(a).toEqual(b); expect(a).not.toEqual(c); expect(Math.max(...a.map(x => Math.abs(x[1])))).toBeCloseTo(0.4, 12); expect(a.length).toBe(2001);
    const p = pulseMotion(0.3, 0.005, 1.5, 2, Math.PI / 2), vel = p.slice(1).reduce((s, x, i) => s + (x[1] + p[i][1]) / 2 * 0.005, 0); expect(Math.abs(vel)).toBeLessThan(1e-3);
  });
  it('says how to repair wrong connections', async () => {
    const one = async (nodes: any, wires: W[], id: string) => (await run(build(nodes, wires))).status(id).messages.join();
    const t = { l: ['crv.line', { A: '0,0,0', B: '1,0,0' }], s: ['fe.sec.rect'], r: ['fe.truss'], b: ['fe.beam'], f: ['fe.fiber.steel'], c: ['fe.fiber.rc'], d: ['fe.sec.tube'], b2: ['fe.beam'], k: ['fe.fiber.mk'] } as any;
    expect(await one(t, [['l', 'Line', 'r', 'Curve'], ['s', 'Section', 'r', 'Section'], ['r', 'Elements', 'f', 'Elements']], 'f')).toMatch(/No frame elements/);
    expect(await one(t, [['l', 'Line', 'b2', 'Curve'], ['d', 'Section', 'b2', 'Section'], ['b2', 'Elements', 'c', 'Elements']], 'c')).toMatch(/Rectangular Section or the Circular Section/);
    expect(await one(t, [['l', 'Line', 'b', 'Curve'], ['s', 'Section', 'b', 'Section'], ['b', 'Elements', 'c', 'Elements']], 'c')).toMatch(/concrete material/);
    expect(await one(t, [['l', 'Line', 'b', 'Curve'], ['s', 'Section', 'b', 'Section'], ['b', 'Elements', 'k', 'Elements']], 'k')).toMatch(/No element with a fiber section/);
  });
});
