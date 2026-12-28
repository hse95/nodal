import { describe, it, expect } from 'vitest';
import '../src/components';
import { Engine, registry } from '../src/core/graph';
import { GB, EXAMPLES } from '../src/examples';
import { hasIcon } from '../src/ui/icons';
import { calculationReport, reportChecks } from '../src/io/report';
import type { ProjectFile } from '../src/core/types';

const IDS = ['fe.diaphragm', 'fe.masssource', 'fe.addloads', 'fe.load.site', 'fe.load.seismic', 'fe.load.specscale', 'fe.load.wind', 'fe.story'];
const run = async (p: ProjectFile) => { const e = new Engine(); await e.run(p); return e; };
/** A small building from the frame generator; `extra` adds components after the model. */
function building(o: { units?: 'SI' | 'US'; ny?: number; floors?: boolean; mass?: boolean } = {}): GB {
  const g = new GB('t', '', o.units ?? 'SI'), us = o.units === 'US';
  g.n('grid', 'fe.gen.frame', 0, 0, { consts: { 'Bays X': 2, 'Bays Y': o.ny ?? 2, Stories: 3, 'Bay X': us ? 24 : 7, 'Bay Y': us ? 20 : 6, Height: us ? 12 : 3.6 } }); g.n('sec', 'fe.sec.rhs', 0, 1, { consts: us ? { Width: 16, Depth: 16, Thickness: 0.75 } : { Width: 400, Depth: 400, Thickness: 20 } });
  g.n('mat', 'fe.material', 0, 2, { state: { index: 2 } });
  g.n('b', 'fe.beam', 1, 0); for (const k of ['Columns', 'Beams X', 'Beams Y']) if (k !== 'Beams Y' || (o.ny ?? 2) > 0) g.w('grid', 'b', 'Curve', k); g.w('sec', 'b', 'Section').w('mat', 'b', 'Material'); g.n('s', 'fe.support', 1, 1); g.w('grid', 's', 'Point', 'Bases');
  g.n('d', 'fe.diaphragm', 1, 2, { consts: { Levels: us ? [12, 24, 36] : [3.6, 7.2, 10.8] } }); g.n('l', 'fe.load.line', 1, 3, { consts: { Load: us ? '0, 0, -2' : '0, 0, -30', IDs: ['B'], Case: 'D' } }); g.n('ms', 'fe.masssource', 1, 4, { consts: { Cases: ['D'], Factors: [1] } });
  g.n('m', 'fe.assemble', 2, 0); g.w('b', 'm', 'Elements').w('s', 'm', 'Supports').w('l', 'm', 'Loads'); if (o.floors !== false) g.w('d', 'm', 'Supports'); if (o.mass !== false) g.w('ms', 'm', 'Loads');
  return g;
}
const out = (e: Engine, g: GB, k: string, port: string | number): any[] => { const d = registry.get(g.p.graph.nodes.find(n => n.id === g.ids[k])!.type)!; return e.outputs(g.ids[k])[typeof port === 'number' ? port : d.outputs.findIndex(p => p.name === port)].allItems() as any[]; };
const err = (e: Engine, g: GB, k: string): string => { const s = e.status(g.ids[k]); return s.state === 'error' ? s.messages.join(' ') : ''; };

describe('building components', () => {
  it('are registered, described, drawn and documented by an example', () => {
    for (const id of IDS) { const d = registry.get(id)!; expect(d, id).toBeTruthy(); expect(d.example, id).toBeTruthy(); expect(d.desc.length, id).toBeGreaterThan(80); expect(hasIcon(id), id).toBe(true); for (const p of [...d.inputs, ...d.outputs]) expect(p.desc, `${id} ${p.name}`).toBeTruthy(); }
  });
  it('floors, masses and lateral loads work together, and the saved file gives the same numbers', async () => {
    const g = building(); g.n('E', 'fe.load.seismic', 3, 0, { consts: { 'Computed Period': true } }); g.w('m', 'E', 'Model'); g.n('a', 'fe.addloads', 4, 0); g.w('m', 'a', 'Model').w('E', 'a', 'Loads'); g.n('r', 'fe.static', 5, 0); g.w('a', 'r', 'Model'); g.n('st', 'fe.story', 6, 0, { consts: { Case: 'E', Cd: 5.5 } }); g.w('r', 'st', 'Result');
    const e = await run(g.p), V = out(e, g, 'E', 'Base Shear')[0], F = out(e, g, 'E', 'Forces') as number[], W = out(e, g, 'E', 'Weights') as number[];
    expect(err(e, g, 'st')).toBe(''); expect(F.reduce((a, x) => a + x, 0)).toBeCloseTo(V, 8); expect(out(e, g, 'E', 'Cs')[0] * W.reduce((a, x) => a + x, 0)).toBeCloseTo(V, 8); expect(out(e, g, 'st', 'Shear')[0]).toBeCloseTo(V, 6); expect(out(e, g, 'st', 'Shear')[2]).toBeCloseTo(F[2], 6);
    expect(out(e, g, 'E', 'Levels').map((x: number) => +x.toFixed(9))).toEqual([3.6, 7.2, 10.8]); expect(out(e, g, 'st', 'Ax')).toEqual([1, 1, 1]);
    const again = await run(JSON.parse(JSON.stringify(g.p))); expect(out(again, g, 'st', 'Drift')).toEqual(out(e, g, 'st', 'Drift')); expect(out(again, g, 'E', 'Table')[0].calc.steps.length).toBe(4);
    // Results travel to and from the worker as plain data.
    const res = out(e, g, 'r', 0)[0]; expect(structuredClone(res).cases.length).toBe(res.cases.length); expect(structuredClone(res).model.diaphragms.length).toBe(3);
  });
  it('SI and US projects of the same building agree', async () => {
    const f = { len: 0.3048, w: 14593.902937206 }, mk2 = (units: 'SI' | 'US') => { const g = building({ units }), u = units === 'US'; const set = (k: string, c: any) => Object.assign(g.p.graph.nodes.find(n => n.id === g.ids[k])!.consts, c);
      if (!u) { set('grid', { 'Bay X': 24 * f.len, 'Bay Y': 20 * f.len, Height: 12 * f.len }); set('sec', { Width: 406.4, Depth: 406.4, Thickness: 19.05 }); set('d', { Levels: [12, 24, 36].map(x => x * f.len) }); set('l', { Load: { x: 0, y: 0, z: -2 * f.w / 1000 } }); }
      g.n('E', 'fe.load.seismic', 3, 0, { consts: { Edition: 1 } }); g.w('m', 'E', 'Model'); g.n('W', 'fe.load.wind', 3, 1, { consts: { Speed: u ? 115 : 115 * 0.44704, 'Load Case': 2 } }); g.w('m', 'W', 'Model'); g.n('a', 'fe.addloads', 4, 0); g.w('m', 'a', 'Model').w('E', 'a', 'Loads').w('W', 'a', 'Loads'); g.n('r', 'fe.static', 5, 0); g.w('a', 'r', 'Model'); g.n('st', 'fe.story', 6, 0, { consts: { Case: 'W' } }); g.w('r', 'st', 'Result'); return g; };
    const a = mk2('SI'), b = mk2('US'), ea = await run(a.p), eb = await run(b.p), kip = 4.4482216152605;
    // SI projects use the constant 0.613 of the SI form, which is 0.06 % smaller than 0.00256 in US units.
    const k = 0.613 / (0.00256 * 47.880258980336 / 0.44704 ** 2);
    expect(out(ea, a, 'E', 'Base Shear')[0] / (out(eb, b, 'E', 'Base Shear')[0] * kip)).toBeCloseTo(1, 9); expect(out(ea, a, 'W', 'Total')[0] / (out(eb, b, 'W', 'Total')[0] * kip)).toBeCloseTo(k, 9); expect(out(ea, a, 'st', 'Moment')[0] / (out(eb, b, 'st', 'Moment')[0] * 1.3558179483314)).toBeCloseTo(k, 7); expect(out(ea, a, 'st', 'Drift Ratio')[0] / out(eb, b, 'st', 'Drift Ratio')[0]).toBeCloseTo(k, 7);
    expect(out(eb, b, 'W', 'Table')[0].calc.given[0][1]).toContain('115 mph'); expect(out(ea, a, 'E', 'Table')[0].calc.steps[1].lines[0]).toContain('12.8-2');
  });
  it('two eccentricities with two case names give two load cases; one name for both is an error', async () => {
    const make = (names: string[]) => { const g = building(); g.n('E', 'fe.load.seismic', 3, 0, { consts: { Eccentricity: 0.05 } }); g.w('m', 'E', 'Model'); g.n('e', 'param.panel', 2, 1, { state: { text: '0.05\n-0.05' } }); g.n('c', 'param.panel', 2, 2, { state: { text: names.join('\n') } }); g.w('e', 'E', 'Eccentricity').w('c', 'E', 'Case'); g.n('a', 'fe.addloads', 4, 0); g.w('m', 'a', 'Model').w('E', 'a', 'Loads'); return g; };
    const a = make(['Ex+', 'Ex-']), e = await run(a.p); expect(out(e, a, 'a', 0)[0].cases).toEqual(['D', 'Ex+', 'Ex-']); const M = out(e, a, 'a', 0)[0].loads.filter((l: any) => l.t === 'node').map((l: any) => l.f[5]); expect(M[0]).toBeCloseTo(-M[3], 6); expect(Math.abs(M[0])).toBeGreaterThan(1);
    const b = make(['Ex', 'Ex']); expect(err(await run(b.p), b, 'a')).toMatch(/two different lateral load patterns/);
  });
  it('wind load cases 1 to 4 have the resultants of Figure 27.3-8', async () => {
    const R: number[][] = []; let F1 = 0, F2 = 0;
    for (const wc of [1, 2, 3, 4]) { const g = building(); g.n('W', 'fe.load.wind', 3, 0, { consts: { 'Load Case': wc, Speed: 55 } }); g.w('m', 'W', 'Model'); g.n('Y', 'fe.load.wind', 3, 1, { consts: { Direction: 'y', Speed: 55 } }); g.w('m', 'Y', 'Model'); const e = await run(g.p); expect(err(e, g, 'W')).toBe(''); F1 = out(e, g, 'W', 'Total')[0] * 1000; F2 = out(e, g, 'Y', 'Total')[0] * 1000;
      const l = out(e, g, 'W', 0), r = [0, 0, 0]; for (const x of l) { r[0] += x.f.x; r[1] += x.f.y; r[2] += x.m.z + (x.p.x - 7) * x.f.y - (x.p.y - 6) * x.f.x; } R.push(r); }
    const near = (a: number[], b: number[]) => a.forEach((x, i) => expect(Math.abs(x - b[i])).toBeLessThan(1e-6 * F1));
    near(R[0], [F1, 0, 0]); near(R[1], [0.75 * F1, 0, 0.75 * F1 * 0.15 * 12]); near(R[2], [0.75 * F1, 0.75 * F2, 0]); near(R[3], [0.563 * F1, 0.563 * F2, 0.563 * 0.15 * (12 * F1 + 14 * F2)]);
  });
  it('reads story results of a spectrum, a time history and a second-order result', async () => {
    const g = building(); g.n('sp', 'fe.spectrum', 3, 0, { consts: { Direction: 'y', Scale: 0.125 } }); g.n('th', 'fe.history', 3, 1, { consts: { Record: ['0, 0', '0.2, 0.1', '0.4, 0'], 'Time Step': 0.02, Duration: 1, Frames: 60 } }); g.n('so', 'fe.second', 3, 2); for (const k of ['sp', 'th', 'so']) { g.w('m', k, 'Model'); g.n(`s${k}`, 'fe.story', 4, 0); g.w(k, `s${k}`, 'Result'); }
    const e = await run(g.p); for (const k of ['ssp', 'sth', 'sso']) expect(err(e, g, k), k).toBe(''); expect(out(e, g, 'ssp', 'Table')[0].title).toContain('direction Y'); expect(out(e, g, 'ssp', 'Shear')[0]).toBeCloseTo(out(e, g, 'sp', 'Base Shear')[0], 6);
    const V = out(e, g, 'th', 'Base Shear').map(Math.abs); expect(out(e, g, 'sth', 'Shear')[0]).toBeCloseTo(Math.max(...V), 6);
    // The scale helper: Ie/R raised to 100 % of V.
    const h = new GB('t', ''); h.n('k', 'fe.load.specscale', 0, 0, { consts: { Vt: 800, V: 1000, R: 8, Ie: 1 } }); const eh = await run(h.p); expect(out(eh, h, 'k', 0)[0]).toBeCloseTo(1.25 / 8, 12); expect(out(eh, h, 'k', 1)[0]).toBeCloseTo(1 / 8, 12);
  });
  it('error messages say what to do', async () => {
    const one = async (id: string, consts: any, o: Parameters<typeof building>[0] = {}) => { const g = building(o); g.n('x', id, 3, 0, { consts }); g.w('m', 'x', 'Model'); return err(await run(g.p), g, 'x'); };
    expect(await one('fe.load.seismic', { Direction: 'z' })).toMatch(/x or y/); expect(await one('fe.load.seismic', { Case: 'D' })).toMatch(/already has loads in a case named "D"/); expect(await one('fe.load.seismic', { Ax: 4 })).toMatch(/between 1 and 3/); expect(await one('fe.load.seismic', { Edition: 3 })).toMatch(/Edition/); expect(await one('fe.load.seismic', { R: 0 })).toMatch(/R must be positive/);
    expect(await one('fe.load.wind', { Exposure: 'A' })).toMatch(/B, C or D/); expect(await one('fe.load.wind', { Enclosure: 'open' })).toMatch(/open building/i); expect(await one('fe.load.wind', { 'Load Case': 5 })).toMatch(/1, 2, 3 or 4/); expect(await one('fe.load.wind', { 'Roof Height': 5 })).toMatch(/below the top level/); expect(await one('fe.load.wind', {}, { ny: 0 })).toMatch(/flat in plan.*Width/); expect(await one('fe.load.wind', { 'Width Y': 8 }, { ny: 0 })).toBe('');
    const bad = async (id: string, consts: any) => { const g = new GB('t', ''); g.n('x', id, 0, 0, { consts }); return err(await run(g.p), g, 'x'); };
    expect(await bad('fe.masssource', { 'Include Self': false })).toMatch(/Nothing gives mass/); expect(await bad('fe.masssource', { 'Shift X': 5 })).toMatch(/fraction/); expect(await bad('fe.diaphragm', { Levels: [3], Tolerance: 0 })).toMatch(/Tolerance/); expect(await bad('fe.load.site', { 'Site Class': 'F' })).toMatch(/site response analysis/);
    const g = building(); g.n('r', 'fe.static', 3, 0); g.w('m', 'r', 'Model'); g.n('st', 'fe.story', 4, 0, { consts: { 'Risk Category': 2, Case: 'nope' } }); g.w('r', 'st', 'Result'); expect(err(await run(g.p), g, 'st')).toMatch(/"nope" is not in the results/);
  });
  it('an outline limits a floor, and a level without nodes is reported', async () => {
    const g = building(); g.p.graph.nodes.find(n => n.id === g.ids.d)!.consts = { Levels: [3.6, 5], Name: 'Part' }; g.n('o', 'crv.polyline', 0, 5, { consts: { Closed: true } }); g.n('p', 'param.panel', 0, 6, { state: { text: '-1, -1, 0\n8, -1, 0\n8, 13, 0\n-1, 13, 0' } }); g.w('p', 'o', 0).w('o', 'd', 'Outline');
    const e = await run(g.p), m = out(e, g, 'm', 0)[0]; expect(m.diaphragms.length).toBe(1); expect(m.diaphragms[0].slaves.length).toBe(5); expect(m.warnings.join()).toMatch(/"Part 2" at level 5 m found 0 nodes/);
  });
});
describe('in the calculation report', () => {
  it('the seismic and wind calculations and the drift check are printed', async () => {
    const g = building(); g.n('E', 'fe.load.seismic', 3, 0); g.n('W', 'fe.load.wind', 3, 1); g.w('m', 'E', 'Model').w('m', 'W', 'Model'); g.n('a', 'fe.addloads', 4, 0); g.w('m', 'a', 'Model').w('E', 'a', 'Loads').w('W', 'a', 'Loads'); g.n('r', 'fe.static', 5, 0); g.w('a', 'r', 'Model'); g.n('st', 'fe.story', 6, 0, { consts: { Case: 'E' } }); g.w('r', 'st', 'Result');
    const e = await run(g.p), src = { project: g.p, outputs: (id: string) => e.outputs(id) }, c = reportChecks(src); expect(c.map(x => x.node.type).sort()).toEqual(['fe.load.seismic', 'fe.load.wind', 'fe.story']);
    const t = [...Buffer.from(calculationReport(src, { title: 'T', date: 'd', version: '1', paper: 'A4' })).toString('latin1').matchAll(/\((.*?)(?<!\\)\) Tj/g)].map(m => m[1]).join('|'); for (const w of ['Loads by code', 'Code checks', 'rigid diaphragms', 'Mass source', '27.3-1', 'Vertical distribution']) expect(t).toContain(w); expect(t).not.toMatch(/NaN|undefined|Infinity/);
  });
  it('the example is in the gallery', () => { expect(EXAMPLES.some(e => e.id === 'five-story')).toBe(true); });
});
