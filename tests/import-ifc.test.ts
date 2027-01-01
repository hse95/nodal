import { describe, expect, it } from 'vitest';
import { bytes, fixture, read, run, take } from './import-helpers';
import { readModel } from '../src/io/import/read';
import { StepFile, stepText } from '../src/io/import/step';
import { memberOfBody, plateMeshSized, prism, recognize, slice, triangulate2, area2 } from '../src/io/import/poly';
import { meshArea } from '../src/geom/mesh';
import { v } from '../src/geom/vec';
import { materialSpec } from '../src/io/import/materials';
import { memberAxes } from '../src/fe/model';

describe('import: STEP files', () => {
  it('reads instances, nested lists, typed values, strings with separators, and comments', () => {
    const f = new StepFile("ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n/* #9=IFCNOT(); */\n#1=IFCA('it''s; #2=(x)',$,*,.T.,(1.,(2,-3.5E-1)),#2);\n#2 = IFCB ( IFCLENGTHMEASURE(3.) ) ;\nENDSEC;\nEND-ISO-10303-21;\n");
    expect(f.schema).toBe('IFC4'); expect(f.size).toBe(2); expect(f.args(1)).toEqual(["it's; #2=(x)", null, null, { e: 'T' }, [1, [2, -0.35]], { r: 2 }]); expect(f.args(2)).toEqual([{ t: 'IFCLENGTHMEASURE', v: [3] }]); expect(f.all('IFCB')).toEqual([2]);
    expect(stepText("Tr\\X2\\00E4\\X0\\ger \\S\\d \\X\\E9")).toBe('Träger ä é');
  });
  it('says when a file is cut short or is not IFC', async () => {
    const t = fixture('building-ifc4.ifc'); await expect(read('x.ifc', t.slice(0, t.length - 400))).rejects.toThrow(/cut short/); await expect(read('x.ifc', 'hello')).rejects.toThrow(/not an IFC file/);
    await expect(read('x.ifc', '<?xml version="1.0"?><ifcXML/>')).rejects.toThrow(/XML/); await expect(readModel('x.ifczip', bytes('PK'))).rejects.toThrow(/Unzip/);
    await expect(read('x.ifc', t.replace(/IFC(BEAM|COLUMN|MEMBER|SLAB|WALLSTANDARDCASE|FOOTING)\(/g, 'IFCBUILDINGELEMENTPROXY('))).rejects.toThrow(/no beams, columns.*objects without a class/);
  });
});

describe('import: polygons and bodies', () => {
  const L = [[0, 0], [6, 0], [6, 4], [3, 4], [3, 7], [0, 7]], hole = [[1, 1], [2, 1], [2, 2], [1, 2]], at = (p: number[]) => v(p[0], p[1], 0);
  it('fills outlines with holes exactly', () => {
    expect(triangulate2(L, [hole]).reduce((s, t) => s + area2(t), 0)).toBeCloseTo(32, 9); expect(triangulate2([...L].reverse(), [hole, [[4, 1], [5, 1], [4.5, 3]]]).reduce((s, t) => s + area2(t), 0)).toBeCloseTo(31, 9);
    const m = plateMeshSized(L, [hole], at, 1); expect(meshArea(m)).toBeCloseTo(32, 9); expect(m.f.length).toBeGreaterThan(50); expect(plateMeshSized([[0, 0], [5, 0], [5, 2], [0, 2]], [], at, 1).f).toEqual([[0, 1, 2, 3]]);
  });
  it('finds axis and section of a member in its surface', () => {
    const I = [[-75, -150], [75, -150], [75, -139.3], [3.55, -139.3], [3.55, 139.3], [75, 139.3], [75, 150], [-75, 150], [-75, 139.3], [-3.55, 139.3], [-3.55, -139.3], [-75, -139.3]].map(p => p.map(x => x / 1000));
    const body = prism(I, [], (x, y, top) => v(1 + (top ? 6 : 0), 2 - x, 3 + y)), b = memberOfBody(body)!; expect([b.a, b.b]).toEqual([v(1, 2, 3), v(7, 2, 3)].map(p => expect.objectContaining({ x: expect.closeTo(p.x, 9), y: expect.closeTo(p.y, 9), z: expect.closeTo(p.z, 9) })));
    expect(b.up.z).toBeCloseTo(1, 9); expect(b.constant).toBe(true); expect(recognize(b.outer, b.holes)).toEqual({ kind: 'i', h: 0.3, b: 0.15, tw: 0.0071, tf: 0.0107 });
    const tube = prism([[0, 0], [.2, 0], [.2, .1], [0, .1]], [[[.01, .01], [.19, .01], [.19, .09], [.01, .09]]], (x, y, top) => v(x, y, top ? 3 : 0)), t = memberOfBody(tube)!; expect(recognize(t.outer, t.holes)).toMatchObject({ kind: 'rhs', t: 0.01 }); expect(slice(tube, v(0, 0, 1), v(0, 0, 1), v(1), v(0, 1), 1e-7).length).toBe(2);
    expect(memberOfBody(prism([[0, 0], [2, 0], [2, 2], [0, 2]], [], (x, y, top) => v(x, y, top ? 0.2 : 0)))?.b.x ?? null).not.toBe(0.2);
  });
});

describe('import: IFC building', () => {
  it.each(['building-ifc2x3.ifc', 'building-ifc4.ifc'])('%s: members with axis, section, material and turn', async name => {
    const r = await read(name), c = take(r); expect(r.unit).toMatchObject({ label: 'mm', known: true }); expect(c.stats).toMatchObject({ members: 9, plates: 2, sections: 3 });
    const g = (l: string) => c.groups.find(x => x.label === l)!; expect(g('Beam 300').section).toEqual({ kind: 'i', h: expect.closeTo(0.3, 9), b: expect.closeTo(0.15, 9), tw: expect.closeTo(0.0071, 9), tf: expect.closeTo(0.0107, 9) }); expect(g('Members Brace').section).toMatchObject({ kind: 'tube', d: expect.closeTo(0.1143, 9), t: expect.closeTo(0.005, 9) }); expect(g('Beam 300').material).toMatchObject({ custom: { fy: 275e6, E: 210e9 } });
    // The site stands at (5, 3) m and is turned by 90°: x of the building runs along y, y along −x. Beam B1 runs from 120 to 5880 along x at a height of 3350.
    const b = g('Beam 300').members.find(m => m.name === 'B1')!; expect([b.a.x, b.a.y, b.a.z, b.b.x, b.b.y, b.b.z].map(x => Number(x.toFixed(9)))).toEqual([5, 3.12, 3.35, 5, 8.88, 3.35]); expect(Math.abs(b.up!.z)).toBeCloseTo(1, 9);
    expect(g('Slabs 200 mm').area).toBeCloseTo(28.5, 6); expect(g('Slabs 200 mm').mesh!.v[2]).toBeCloseTo(3.6, 9); expect(g('Walls 200 mm').area).toBeCloseTo(21, 9); expect(g('Footings 500 mm').as).toBe('out');
    expect(c.assumed.join()).toMatch(/Brick.*Concrete C30\/37 is used.*1 opening in walls and slabs/); expect(c.skipped).toEqual([{ what: 'door', count: 1, why: 'it is not part of the structural model' }]);
  });
  it('the axes do not meet until they are joined; columns stay vertical; the joined frame solves', async () => {
    const r = await read('building-ifc4.ifc'), a = take(r); expect(a.stats.free).toBe(14); expect(a.warnings.join()).toMatch(/seldom meet/);
    expect(take(r, { tol: 0.3, split: 'meet' }).stats.free, 'the brace ends 360 mm from the top of a column and 200 mm from its axis').toBe(0);
    const c = take(r, { tol: 0.35, split: 'meet', supports: 'pinned', as: { 3: 'out', 4: 'out' } }); expect(c.stats).toMatchObject({ free: 0, parts: 1, members: 9 }); expect(c.supports.length).toBe(4); expect(c.warnings.join()).toMatch(/moved by up to 361 mm/);
    for (const m of c.groups.find(g => g.label === 'Column 240')!.members) { expect(m.a.x).toBeCloseTo(m.b.x, 9); expect(m.a.y).toBeCloseTo(m.b.y, 9); }
    const g = await run(c); expect(g.errors).toEqual([]); const beams = g.out('fe.assemble', 0)[0]; expect(beams.beams.length).toBe(9);
    // Columns of a building turned by 90°: their depth runs along the x of the building, y of the model.
    const col = g.out('fe.beam', 0, 'Column 240')[0], R = memberAxes(col.a, col.b, null, col.angle); expect(Math.abs(R[6])).toBeCloseTo(1, 6);
  });
});

describe('import: IFC structural analysis model', () => {
  it.each(['analysis-ifc2x3.ifc', 'analysis-ifc4.ifc'])('%s: members, supports, releases and loads, in equilibrium', async name => {
    const r = await read(name), c = take(r), g = await run(c); expect(g.errors).toEqual([]); expect(r.label).toBe('Structural analysis model');
    expect(c.groups.map(q => [q.sectionName, q.as, q.rel?.[1] ?? ''])).toEqual([['W12X26', 'beam', ''], ['R', 'beam', 'ry'], ['R', 'beam', ''], ['W12X26', 'tension', '']]); expect(c.groups[0].section).toEqual({ kind: 'aisc', name: 'W12x26' });
    expect(c.supports.map(s => s.cond).sort()).toEqual(['fixed', 'ux uy uz']); expect([...c.loads].sort((x, y) => x.case.localeCompare(y.case)).reverse()).toEqual([expect.objectContaining({ kind: 'point', case: 'Live', p: { x: 12, y: 0, z: 4 }, f: { x: 5000, y: 0, z: -7000 }, m: { x: 0, y: 2000, z: 0 } }), { kind: 'line', case: 'Dead', members: ['Girder'], q: { x: 0, y: 0, z: -12000 } }]);
    const eq = (k: string) => g.out('fe.static', 0)[0].cases.find((x: any) => x.name === k).equilibrium, n = (a: ArrayLike<number>) => Array.from(a).slice(0, 3).map(x => Math.round(x));
    // 12 kN/m on 8 m; 5 and −7 kN at the tip. The reactions carry them.
    expect(n(eq('Dead').applied)).toEqual([0, 0, -96000]); expect(n(eq('Live').applied)).toEqual([5000, 0, -7000]); expect(eq('Dead').relError).toBeLessThan(1e-8); expect(eq('Live').relError).toBeLessThan(1e-8);
  });
  it('gives the same model in both schemas', async () => {
    const [a, b] = await Promise.all(['analysis-ifc2x3.ifc', 'analysis-ifc4.ifc'].map(async n => { const g = await run(take(await read(n))); return g.out('fe.static', 1)[0]; })); expect(a).toBeGreaterThan(0); expect(a).toBeCloseTo(b, 9);
  });
});

describe('import: names of materials', () => {
  it('recognizes the clear ones and says what stands in for the others', () => {
    expect(materialSpec('S355J2', 'beam')).toMatchObject({ preset: 'Steel S355' }); expect(materialSpec('S355J2', 'beam').assumed).toBeUndefined(); expect(materialSpec('C40/50', 'slab').custom!.E / 1e9).toBeCloseTo(35.2, 1);      // EN 1992-1-1 Table 3.1: 35 GPa
    expect(materialSpec('Concrete 4000 psi', 'slab').custom!.E / 6894757.293).toBeCloseTo(3605, 0); expect(materialSpec('Steel', 'beam').assumed).toMatch(/taken as steel S355/); expect(materialSpec('', 'slab')).toMatchObject({ preset: 'Concrete C30/37', assumed: expect.stringMatching(/without a material/) });
  });
});
