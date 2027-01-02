import { describe, expect, it } from 'vitest';
import { bytes, fixture, read, run, take } from './import-helpers';
import { readModel } from '../src/io/import/read';
import { exportDXF, collect } from '../src/io/formats';
import { line } from '../src/geom/curve';
import { v } from '../src/geom/vec';

const near = (p: { x: number; y: number; z: number }, x: number, y: number, z: number, d = 6) => { expect(p.x).toBeCloseTo(x, d); expect(p.y).toBeCloseTo(y, d); expect(p.z).toBeCloseTo(z, d); };
const dxf = (...body: (string | number)[]) => ['0', 'SECTION', '2', 'ENTITIES', ...body.map(String), '0', 'ENDSEC', '0', 'EOF'].join('\n') + '\n';

describe('import: DXF', () => {
  it('reads units, layers, members, arcs, blocks in blocks and faces', async () => {
    const r = await read('frame.dxf'); expect(r.unit).toEqual({ f: 0.001, label: 'mm', known: true });
    expect(r.groups.map(g => g.label)).toEqual(['COLUMNS', 'W12X26', 'SLAB', 'GRID']);
    expect(r.groups[1].section).toEqual({ kind: 'aisc', name: 'W12x26' }); expect(r.groups[3]).toMatchObject({ as: 'out', off: 'the layer is switched off in the drawing' });
    expect(r.skipped).toEqual([{ what: 'text', count: 1, why: 'text is not part of a model' }]);
    // KNEE has its base point at (100, 0, 0), so its line runs from 0 to (500, 0, 500); PAIR holds it twice, once mirrored; PAIR is doubled, turned by 90° and put at (0, 5000, 3000).
    const on = r.members.filter(m => m.g === 1 && m.a.y >= 5000 && m.a.z === 3000); expect(on.length).toBe(2);
    near(on[0].a, 0, 5000, 3000); near(on[0].b, 0, 6000, 4000); near(on[1].a, 0, 15000, 3000); near(on[1].b, 0, 14000, 4000);
    // Bulge tan(90°/4): a quarter circle of radius 2000 about (8000, 0).
    expect(r.arcs.length).toBe(2); const a = r.arcs[0]; near(a.c, 8000, 0, 0, 5); expect(Math.hypot(a.x.x, a.x.y)).toBeCloseTo(2000, 5); expect(a.sweep).toBeCloseTo(Math.PI / 2, 9);
  });
  it('joins near ends, removes what is drawn twice, splits where ends meet unless told not to, and crossings only when asked', async () => {
    const r = await read('frame.dxf'), a = take(r, { split: 'none' }); expect(a.stats).toMatchObject({ duplicates: 1, merged: 1, split: 0, crossing: 1, members: 16 }); expect(a.stats.moved).toBeCloseTo(0.0004, 9);
    expect(a.warnings.join()).toMatch(/on a member between its ends, without connection/); expect(a.warnings.join()).toMatch(/1 pair of members cross/);
    expect(take(r, { tol: 1e-5, split: 'none' }).stats.merged).toBe(0);
    const b = take(r); expect(take(r, { split: 'meet' }).stats).toEqual(b.stats); expect(b.warnings.join()).toMatch(/lie on another member between its ends. That member is split there/); expect(b.stats.touching).toBeGreaterThan(0); expect(b.stats.parts).toBeLessThan(a.stats.parts); expect(b.stats.members).toBeGreaterThan(a.stats.members); expect(b.stats.length).toBeCloseTo(a.stats.length, 2);
    const c = take(r, { split: 'cross' }); expect(c.stats.members).toBe(b.stats.members + 2); expect(c.warnings.join()).not.toMatch(/cross without/);
    // The braces cross in the middle of the bay.
    const X = c.groups[0].members.flatMap(m => [m.a, m.b]).filter(p => Math.abs(p.x - 3) < 1e-9 && Math.abs(p.z - 2) < 1e-9); expect(X.length).toBe(4);
  });
  it('divides curves as finely as asked', async () => {
    const r = await read('frame.dxf'), arc = (deg: number) => take(r, { arc: deg }).groups[1].members.filter(m => m.a.x > 7.99 && m.b.x > 7.99 && m.a.z === 0);
    expect(arc(15).length).toBe(6); expect(arc(45).length).toBe(2); for (const m of arc(15)) expect(Math.hypot(m.a.x - 8, m.a.y)).toBeCloseTo(2, 9);
  });
  it('asks for the unit when the header has none, and takes the chosen one', async () => {
    const t = fixture('frame.dxf').replace('$INSUNITS\n70\n4', '$INSUNITS\n70\n0'), r = await read('frame.dxf', t); expect(r.unit.known).toBe(false);
    expect(take(r, { unit: 'mm' }).stats.longest).toBeCloseTo(7.2111, 4); expect(take(r, { unit: 'in' }).stats.longest).toBeCloseTo(7211.1 * 0.0254, 1); expect(take(r, { unit: 'in' }).unit.known).toBe(true);
    expect((await read('frame.dxf', fixture('frame.dxf').replace('$INSUNITS\n70\n4', '$INSUNITS\n70\n2'))).unit).toEqual({ f: 0.3048, label: 'ft', known: true });
  });
  it('turns an elevation upright and moves site coordinates to the origin', async () => {
    const r = await read('e.dxf', dxf(0, 'LINE', 8, 'A', 10, 500000, 20, 4000000, 11, 500000, 21, 4000004, 0, 'LINE', 8, 'A', 10, 500000, 20, 4000004, 11, 500006, 21, 4000004));
    const c = take(r, { unit: 'm' }); expect(c.flat).toBe(true); expect(c.shift).toEqual({ x: -500000, y: -4000000, z: -0 }); expect(c.stats.max).toMatchObject({ x: 6, y: 4 });
    const s = take(r, { unit: 'm', standUp: true, supports: 'fixed' }); expect(s.stats.max).toMatchObject({ x: 6, z: 4 }); expect(s.supports).toEqual([{ p: { x: 0, y: -0, z: 0 }, cond: 'fixed' }]);
    expect(take(r, { unit: 'm', toOrigin: false }).stats.max.x).toBe(500006);
  });
  it('an arc seen from below (extrusion 0, 0, −1) is mirrored, as the format says', async () => {
    const r = await read('o.dxf', dxf(0, 'ARC', 8, 'A', 10, 5, 20, 1, 30, 0, 40, 2, 210, 0, 220, 0, 230, -1, 50, 0, 51, 90)), a = r.arcs[0]; near(a.c, -5, 1, 0); near(a.p0, -7, 1, 0); near(a.p1, -5, 3, 0);
  });
  it('puts ordinary components on the canvas, a few for each group, and every layer solves', async () => {
    const c = take(await read('frame.dxf'), { split: 'cross', supports: 'fixed' }), g = await run(c); expect(g.errors).toEqual([]);
    expect(g.of('fe.beam').map(n => n.label)).toEqual(['COLUMNS', 'W12X26']); expect(g.of('fe.sec.aisc')[0].consts.Name).toBe('W12x26'); expect(g.of('fe.shell').length).toBe(1); expect(g.graph.nodes.length).toBeLessThan(22); expect(g.graph.groups.length).toBe(1);
    expect(g.out('fe.assemble', 0)[0].beams.length).toBe(c.stats.members);
    const us = await run(c, 'US'); expect(us.errors).toEqual([]); expect(us.out('fe.assemble', 2)[0] * 0.45359237 / g.out('fe.assemble', 2)[0]).toBeCloseTo(1, 1);      // the stand-ins are round in each system: W12x26 and 8 in, I 300 and 200 mm
  });
  it('leaves groups out, makes bars of them, and refuses an empty choice', async () => {
    const r = await read('frame.dxf'), c = take(r, { as: { 0: 'truss', 2: 'out', 3: 'beam' } }); expect(c.groups.map(g => g.as)).toEqual(['truss', 'beam', 'out', 'beam']); expect((await run(c)).of('fe.truss').length).toBe(1);
    expect(take(r, { as: { 0: 'out', 1: 'out', 2: 'out' } }).blocked).toMatch(/Nothing is left/);
  });
  it('says what is wrong with a file', async () => {
    await expect(readModel('a.dxf', bytes('AutoCAD Binary DXF\r\n\x1a\x00'))).rejects.toThrow(/binary DXF/); await expect(readModel('a.dxf', bytes('AC1032 something'))).rejects.toThrow(/DWG drawing/);
    await expect(readModel('a.dxf', bytes('hello\nworld\n'))).rejects.toThrow(/not a readable DXF/); await expect(readModel('a.dxf', new ArrayBuffer(0))).rejects.toThrow(/empty/); await expect(readModel('a.dwg', bytes('x'))).rejects.toThrow(/closed format/);
    await expect(readModel('a.dxf', bytes(dxf(0, 'TEXT', 8, '0', 1, 'hi')))).rejects.toThrow(/no lines, polylines, arcs or 3D faces.*1 text/);
  });
  it('numbers that cannot be read are reported, never taken as zero', async () => {
    const t = fixture('frame.dxf').replace('\n11\n6000\n21\n0\n31\n4000\n', '\n11\nnan\n21\n0\n31\n4000\n').replace('10\n3000\n20\n0\n30\n4000\n11\n6000', '10\n1.#QNAN\n20\n0\n30\n4000\n11\n6000').replace('42\n0.414213562373095', '42\nx'), r = await read('n.dxf', t), c = take(r);
    expect(r.skipped).toEqual(expect.arrayContaining([{ what: 'member', count: 1, why: 'a coordinate or value of it is not a number' }, { what: '3D face', count: 1, why: 'a number of it cannot be read' }, { what: 'arc', count: 1, why: 'a number of it cannot be read' }]));
    expect(Object.values(c.stats.max).every(Number.isFinite)).toBe(true); expect((await run(c)).errors).toEqual([]);
    await expect(read('n.dxf', dxf(0, 'LINE', 8, 'A', 10, 'inf', 20, 0, 11, 1, 21, 0))).rejects.toThrow(/Nothing in this file can be used: 1 member \(a coordinate/);
  });
  it('a block that contains itself ends with a message, not with a hang', async () => {
    const t = ['0', 'SECTION', '2', 'BLOCKS', '0', 'BLOCK', '2', 'A', '10', '0', '20', '0', '30', '0', '0', 'LINE', '8', '0', '10', '0', '20', '0', '11', '1', '21', '0', '0', 'INSERT', '8', '0', '2', 'A', '10', '5', '20', '0', '0', 'ENDBLK', '0', 'ENDSEC'].join('\n') + '\n' + dxf(0, 'INSERT', 8, 'L', 2, 'A', 10, 0, 20, 0);
    const r = await read('s.dxf', t); expect(r.members.length).toBe(1); expect(r.skipped[0]).toMatchObject({ what: 'block', why: 'it contains itself' });
  });
  it('Nodal\'s own export comes back with its unit', async () => {
    const r = await read('n.dxf', exportDXF(collect([line(v(0, 0, 0), v(3, 0, 4))]), 'US')); expect(r.unit).toMatchObject({ label: 'ft', known: true }); expect(take(r).stats.length).toBeCloseTo(5 * 0.3048, 9);
    expect(exportDXF(collect([line(v(), v(1))]))).not.toContain('INSUNITS');
  });
});
