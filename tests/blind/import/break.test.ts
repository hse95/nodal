/** What the blind run found outside the given cases. `it.fails` marks a defect that was still there; the others are attempts to break the import that did not succeed, or defects that were repaired. Since the run the default is to join an end that lies on another member; the three cases that were written for the old default say split: 'none'. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { toGraph } from '../../../src/io/import/graph';
import { v } from '../../../src/geom/vec';
import { done, fileOf, has, length, open, refused, take } from './kit';
import { text } from './runs';
import { readModel } from '../../../src/io/import/read';

const T = (f: string) => new TextDecoder().decode(fileOf(f)), ANALYSIS = readFileSync(new URL('../../fixtures/import/analysis-ifc4.ifc', import.meta.url), 'utf8');
const LN = (x: number[], l = 'A') => `0\nLINE\n8\n${l}\n10\n${x[0]}\n20\n${x[1]}\n30\n${x[2]}\n11\n${x[3]}\n21\n${x[4]}\n31\n${x[5]}\n`, DXF = (e: string, u = 4, more = '') => `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n${u}\n0\nENDSEC\n${more}0\nSECTION\n2\nENTITIES\n${e}0\nENDSEC\n0\nEOF\n`;
const CSV = (n: string, m: string, x = '', units = 'Length,Force\nm,kN') => `Units\n${units}\n\nNodes\n${n}\n\nMembers\n${m}\n${x}`, err = async (n: string, s: string) => { try { await text(n, s); return ''; } catch (e) { return (e as Error).message; } };
const PORTAL = DXF(LN([0, 0, 0, 0, 3000, 0]) + LN([0, 3000, 0, 6000, 3000, 0]) + LN([6000, 3000, 0, 6000, 0, 0]));

describe('DXF', () => {
  it('a file that is cut inside a line: no member with an invented end', async () => { const d = await done(await text('a.dxf', PORTAL.slice(0, PORTAL.indexOf('11\n6000\n21\n3000') + 8))); expect(d.m.length).toBe(1); expect(has(d, [0, 3, 0], [6, 0, 0]), 'the beam (0,3)-(6,3) came in as (0,3)-(6,0)').toBeUndefined(); });
  it('a file that is cut between two lines: the loss is said', async () => { const d = await done(await text('a.dxf', PORTAL.slice(0, PORTAL.indexOf('0\nLINE\n8\nA\n10\n6000')))); expect(d.m.length).toBe(2); expect(d.said).toMatch(/cut short|incomplete|damaged|no end/i); });
  it('a block on a frozen layer is left out, or named', async () => { const d = await done(await text('a.dxf', DXF(LN([0, 0, 0, 5000, 0, 0]) + '0\nINSERT\n8\nFRZ\n2\nB1\n10\n1000\n20\n0\n30\n0\n', 4, `0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n70\n1\n0\nLAYER\n2\nFRZ\n70\n1\n62\n7\n6\nCONTINUOUS\n0\nENDTAB\n0\nENDSEC\n0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n8\n0\n2\nB1\n70\n0\n10\n0\n20\n0\n30\n0\n${LN([0, 0, 0, 0, 2000, 0], 'VIS')}0\nENDBLK\n8\n0\n0\nENDSEC\n`))); expect(d.m.length === 1 || /frozen/.test(d.said)).toBe(true); });
  it('an external reference that is not in the file is named', async () => { const d = await done(await text('a.dxf', DXF(LN([0, 0, 0, 5000, 0, 0]) + '0\nINSERT\n8\nA\n2\nX1\n10\n0\n20\n0\n30\n0\n', 4, '0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n8\n0\n2\nX1\n70\n4\n10\n0\n20\n0\n30\n0\n1\nother.dwg\n0\nENDBLK\n8\n0\n0\nENDSEC\n'))); expect(d.said).toMatch(/reference|empty block|not in the file/i); });
  it('a spline given by points is not joined by straight lines in silence', async () => { const d = await done(await open('dxf12_mixed_entities_mm.dxf')); expect(has(d, [0, 0, 0], [1, 0.5, 0]) && has(d, [1, 0.5, 0], [2, 0, 0]) && !/spline/i.test(d.said), 'two straight pieces with a corner of 53 degrees').toBeFalsy(); });
  it('I09 without the notes layer: 6 nodes, 5 members', async () => { const r = await open('dxf09_dirty_mm.dxf'), d = await done(r, { split: 'none', as: { [r.groups.findIndex(g => g.label === 'NOTES')]: 'out' } }); expect([d.nodes, d.m.length]).toEqual([6, 5]); expect(length(d)).toBeCloseTo(16, 3); expect(d.said).toMatch(/1 joint lies on a member between its ends/); });
  it('I09 with the default choices: the 2 m that are drawn twice are called an overlap', async () => { const r = await open('dxf09_dirty_mm.dxf'), d = await done(r, { as: { [r.groups.findIndex(g => g.label === 'NOTES')]: 'out' } }); expect(d.said).toMatch(/overlap|on top of|same line|twice/i); });
  it('I10 without joining: the window says so', async () => { const d = await done(await open('dxf10_tee_and_cross_m.dxf'), { split: 'none' }); expect(d.m.length).toBe(5); expect(d.said).toMatch(/2 joints lie on a member between its ends, without connection/); expect(d.said).toMatch(/1 pair of members cross without connection/); });
  it('empty, one line, no length, reversed duplicates, a far origin, text that is not a number, other scripts', async () => {
    expect(await err('a.dxf', '')).toMatch(/empty/); expect((await done(await text('a.dxf', DXF(LN([0, 0, 0, 5000, 0, 0]))))).m.length).toBe(1); expect(take(await text('a.dxf', DXF(LN([0, 0, 0, 0, 0, 0])))).blocked).toMatch(/Nothing is left/);
    const c = take(await text('a.dxf', DXF(LN([0, 0, 0, 5000, 0, 0]) + LN([5000, 0, 0, 0, 0, 0], 'B') + LN([0, 0, 0, 5000, 0, 0])))); expect([c.stats.members, c.stats.duplicates]).toEqual([1, 2]);
    const f = await done(await text('a.dxf', DXF(LN([1e9, 1e9, 0, 1e9 + 5, 1e9, 0]) + LN([1e9 + 5, 1e9, 0, 1e9 + 5, 1e9 + 3.123456, 0]), 6))); expect(length(f)).toBeCloseTo(8.123456, 5); expect(f.said).toMatch(/It is moved by/);
    expect(await err('a.dxf', DXF(LN([0, 0, 0, 5000, 0, 0])).replace('5000', '5000,5'))).toMatch(/not a number/); expect((await done(await text('a.dxf', DXF(LN([0, 0, 0, 5000, 0, 0], 'Träger_梁'))))).m[0].group).toBe('Träger_梁');
  });
});

describe('IFC', () => {
  it('a slab extruded downward and a wall drawn from the top are read like the others', async () => { const a = T('ifc07_slab_walls_openings_mm.ifc'); expect((await done(await text('a.ifc', a.replace('#35=IFCDIRECTION((0.,0.,-1.))', '#35=IFCDIRECTION((0.,0.,1.))')))).c.stats.plates).toBe(3); expect((await done(await text('a.ifc', a.replace('#46=IFCDIRECTION((0.,0.,1.))', '#46=IFCDIRECTION((0.,0.,-1.))')))).c.stats.plates).toBe(3); });
  it('analysis model: the factor of a load group is used, or named', async () => { const d = await done(await text('a.ifc', ANALYSIS.replace("'Dead',$,$,.LOAD_CASE.,.PERMANENT_G.,.DEAD_LOAD_G.,$,$)", "'Dead',$,$,.LOAD_GROUP.,.PERMANENT_G.,.DEAD_LOAD_G.,1.5,$)"))), q = d.c.loads.find(l => l.kind === 'line') as any; expect(Math.abs(q.q.z + 18000) < 1 || /factor|coefficient/i.test(d.said), `q = ${q.q.z} N/m, 12 kN/m times 1.5 is 18`).toBe(true); });
  it('analysis model: self-weight of a load case is used, or named', async () => { const d = await done(await text('a.ifc', ANALYSIS.replace("IFCSTRUCTURALLOADGROUP('FF8FCE4F21419470AC3157',$,'Dead',$,$,.LOAD_CASE.,.PERMANENT_G.,.DEAD_LOAD_G.,$,$)", "IFCSTRUCTURALLOADCASE('FF8FCE4F21419470AC3157',$,'Dead',$,$,.LOAD_CASE.,.PERMANENT_G.,.DEAD_LOAD_G.,$,$,(0.,0.,-1.))"))); expect(d.said).toMatch(/self-?weight|own weight/i); });
  it('analysis model: an end that is free to slide is released, or named', async () => { const d = await done(await text('a.ifc', ANALYSIS.replace("#72=IFCBOUNDARYNODECONDITION('bc',IFCBOOLEAN(.T.)", "#72=IFCBOUNDARYNODECONDITION('bc',IFCBOOLEAN(.F.)"))); expect(JSON.stringify(d.c.groups.map(g => g.rel)).includes('ux') || /slid|axial|displacement/i.test(d.said)).toBe(true); });
  it('the same column twice is one; no unit is asked for; the numbers are the same in a US project', async () => {
    const b = T('ifc01_frame_ifc4_mm.ifc'), c = take(await text('a.ifc', b.replace('#46=IFCLOCALPLACEMENT(#25,#45)', '#46=IFCLOCALPLACEMENT(#25,#37)'))); expect([c.stats.members, c.stats.duplicates]).toEqual([2, 1]); expect((await text('a.ifc', b.replace('#12=IFCUNITASSIGNMENT((#10,#11));', '#12=IFCUNITASSIGNMENT((#11));'))).unit.known).toBe(false);
    const us = toGraph(take(await open('ifc01_frame_ifc4_mm.ifc')), 'US').graph.nodes, sec = us.find(n => n.label === 'IPE300')!; expect(sec.type).toBe('fe.sec.outline'); /* with its root fillets */ expect(JSON.stringify(us.filter(n => n.type === 'param.panel').map(n => n.state))).toContain('32.808399, 65.616798, 22.965879');
  });
});

describe('tables', () => {
  const N = 'name,x,y,z\n1,0,0,0\n2,5,0,0', M = 'name,start,end,section\nA,1,2,W12x26';
  it('I34: a missing z is named and not read as 0', async () => { const d = await done(await text('t.csv', CSV('name,x,y,z\n1,0,0,0\n2,0,0,\n3,6,0,4', 'name,start,end\nA,1,3\nB,2,3'))); expect(/row 8|no z|missing/i.test(d.said), `member B starts at ${JSON.stringify(has(d, [0, 0, 0], [6, 0, 4])?.a)}`).toBe(true); });
  it('points: “1,5;2” is not the point (1, 5, 2)', async () => { const r = await text('p.csv', '1,5;2\n2,5;3\n3,5;4\n'); expect(r.points[0]).toEqual(v(1.5, 2, 0)); });
  it('points with a column of numbers of the nodes: the number is not read as x', async () => { const r = await text('p.csv', 'node,x,y\n1,0,0\n2,6,0\n3,6,4\n'); expect(r.points[1]).toEqual(v(6, 0, 0)); });
  it('a row of points that cannot be read is named', async () => { const r = await text('p.csv', '0,0,0\n1,0,0\nabc,0,0\n3,0,0\n'); expect(r.points.length).toBe(3); expect(r.skipped.length + r.assumed.length).toBeGreaterThan(0); });
  it('a column that the import does not use is named: supports in the table of nodes', async () => { const d = await done(await text('t.csv', `Nodes\n${T('csv01_nodes_m.csv')}\nMembers\n${T('csv01_members.csv')}`)); expect([d.nodes, d.m.length, length(d)]).toEqual([4, 3, 14]); expect(d.c.supports.length === 2 || /column/i.test(d.said)).toBe(true); });
  it('a load over a part of a member is not spread over all of it in silence', async () => { const d = await done(await text('t.csv', CSV(N, M, '\nSupports\nnode,conditions\n1,fixed\n\nLoads\ncase,member,fz,from,to\nG,A,-3,1,2\n'))); expect(d.c.loads.length === 0 || /column|whole length/i.test(d.said)).toBe(true); });
  it('tabs and thousands commas in feet: 1,200 is not 1.2', async () => { const d = await done(await text('t.txt', 'Units\nLength\tForce\nft\tkip\n\nNodes\nName\tX\tY\tZ\n1\t0\t0\t0\n2\t1,200\t0\t0\n\nMembers\nName\tStart\tEnd\nA\t1\t2\n')); expect(Math.abs(length(d) - 365.76) < 0.01 || /unit right|comma/i.test(d.said), `length ${length(d)} m, 1,200 ft is 365.76 m`).toBe(true); });
  it('the files of I33 and I34 in one table file: lengths, names of the bad rows', async () => {
    const d = await done(await text('t.csv', `Nodes\n${T('csv02_nodes_mm_semicolon.csv').replace('\uFEFF', '').replace('Knoten', 'Node')}\nMembers\n${T('csv02_members_semicolon.csv').replace('\uFEFF', '').replace('Stab;Anfang;Ende;Querschnitt', 'Name;Start;End;Section')}`), { unit: 'mm' }); expect(d.m.map(m => Number(m.L.toFixed(6))).sort()).toEqual([4, 6.0005]);
    const e = await done(await text('t.csv', `Nodes\n${T('csv01_nodes_m.csv')}\nMembers\n${T('csv03_members_bad_reference.csv')}`)); expect(e.said).toMatch(/row 11: node 9 is not in the table Nodes/); expect(e.c.stats.zero).toBe(1);
  });
  it('unknown sections and materials are named; loads, moments and supports arrive', async () => { const d = await done(await text('t.csv', CSV(N, 'name,start,end,section,material\n梁,1,2,IPE300,Zement XY', '\nSupports\nnode,conditions\n1,fixed\n\nLoads\ncase,node,fx,fy,fz,my\nG,2,0,0,-10,5\n'))); expect(d.said).toMatch(/Section “IPE300” is not in the table/); expect(d.said).toMatch(/“Zement XY” is not a material/); expect(d.c.loads[0]).toMatchObject({ f: v(0, 0, -10000), m: v(0, 5000, 0) }); });
});

describe('surfaces', () => {
  it('OBJ: lines with negative numbers of points are read, or named', async () => { const d = await done(await text('a.obj', 'v 0 0 0\nv 0 0 4\nv 6 0 4\nv 6 0 0\nl 1 2\nl -3 -2\nl -2 -1\n'), { unit: 'm' }); expect(d.m.length === 3 || d.c.skipped.length > 0, `${d.m.length} of 3 lines`).toBe(true); });
  it('STL in capital letters is read', async () => { expect(await err('a.stl', T('stl01_box_ascii_mm.stl').toUpperCase())).toBe(''); });
  it('a vertex that is not a number, and a text file that is cut: never a closed surface', async () => { let k = 0; const s = T('stl01_box_ascii_mm.stl'); for (const q of [s.replace(/vertex .*/g, m => (++k === 5 ? 'vertex nan nan nan' : m)), s.slice(0, s.length * 0.7)]) expect(take(await text('a.stl', q), { use: 'solid' }).mesh!.closed).toBe(false); });
  it('3DM: a solid without a render mesh is named', async () => { const { createRequire } = await import('node:module'), m = createRequire(import.meta.url)('rhino3dm'), rh = await (m.default ?? m)(), doc = new rh.File3dm(); doc.objects().add(new rh.LineCurve([0, 0, 0], [0, 0, 3000]), null); doc.objects().add(new rh.Sphere([0, 0, 0], 500).toBrep(), null); const b = doc.toByteArray() as Uint8Array, r = await readModel('a.3dm', b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer); expect(r.members.length).toBe(1); expect(r.bodies.length + r.skipped.length, 'one of two objects is lost').toBeGreaterThan(0); });
  it('refusals', async () => { for (const f of ['stl13_wrong_count.stl', 'stl16_empty_solid.stl', 'bad03_stl_named.ifc', 'bad02_ifc_named.dxf']) expect(await refused(f)).not.toBe(''); });
});
