import { describe, expect, it, afterEach } from 'vitest';
import { fixture, read, run, take, bytes } from './import-helpers';
import { registry } from '../src/core/graph';
import { C } from '../src/components/basic';
import { P } from '../src/core/graph';
import { toGraph } from '../src/io/import/graph';
import { hasSolidMesher, SOLID_MESH } from '../src/io/import/solid-handoff';
import { export3dm, collect, exportSTL } from '../src/io/formats';
import { meshBox } from '../src/geom/mesh';
import { WORLD_XY } from '../src/geom/vec';
import { readModel } from '../src/io/import/read';
import { LIMITS } from '../src/io/import/types';
import { refusal } from '../src/io/import/kinds';

describe('import: surfaces', () => {
  it('reports whether a surface is closed, its bodies, volume and size, in the chosen unit', async () => {
    const r = await read('two-blocks.stl'); expect(r.unit.known).toBe(false); const c = take(r, { unit: 'mm' });
    expect(c.mesh).toMatchObject({ closed: true, bodies: 2, faces: 24, open: 0 }); expect(c.mesh!.volume).toBeCloseTo(0.2 * 0.1 * 0.05 + 0.04 ** 3, 9); expect(c.mesh!.size.x).toBeCloseTo(0.34, 9); expect(c.bodies.every(b => b.solid)).toBe(true);
    expect(take(r, { unit: 'in' }).mesh!.size.x).toBeCloseTo(340 * 0.0254, 6);
    const o = take(await read('open-box.stl'), { unit: 'mm', use: 'solid' }); expect(o.mesh).toMatchObject({ closed: false, open: 3, bodies: 1 }); expect(o.warnings.join()).toMatch(/not closed \(3 open edges\)/);
  });
  it('a face turned inside out counts as not closed; a body with all faces inward is turned', async () => {
    const t = fixture('two-blocks.stl'), bad = t.replace(/vertex (\S+ \S+ \S+)\n(\s+)vertex (\S+ \S+ \S+)/, 'vertex $3\n$2vertex $1'); expect(take(await read('a.stl', bad), { unit: 'mm' }).mesh).toMatchObject({ closed: false, flipped: 3 });
    const inward = t.replace(/vertex (\S+ \S+ \S+)\n(\s+)vertex (\S+ \S+ \S+)/g, 'vertex $3\n$2vertex $1'), c = take(await read('a.stl', inward), { unit: 'mm' }); expect(c.mesh!.closed).toBe(true); expect(c.mesh!.volume).toBeCloseTo(0.001064, 9);
  });
  it('OBJ with faces and a line: geometry keeps both', async () => {
    const r = await read('block.obj'), c = take(r, { unit: 'm' }); expect(c.mesh).toMatchObject({ closed: true, volume: expect.closeTo(1, 9) }); expect(c.loose.length).toBe(1); const g = await run(c); expect(g.errors).toEqual([]); expect(g.out('param.file').length).toBe(2);
    const s = take(r, { unit: 'm', use: 'shell' }); expect(s.warnings.join()).toMatch(/1 line of the file is left out/); const q = await run(s); expect(q.errors).toEqual([]); expect(q.out('fe.shell').length).toBe(6);
  });
  it('3DM: the unit comes from the file when it has one', async () => {
    const buf = (await export3dm(collect([meshBox(WORLD_XY, 2, 1, 1)]))).slice().buffer as ArrayBuffer, r = await readModel('b.3dm', buf); expect(r.bodies.length).toBe(1); expect(take(r, { unit: 'm' }).mesh).toMatchObject({ closed: true, volume: expect.closeTo(2, 9) });
  });
  describe('hand-over to the solid mesher', () => {
    const had = hasSolidMesher(); afterEach(() => { if (!had) (registry as any).defs?.delete?.(SOLID_MESH.type); });
    it('wires the surface into it when it exists, and says so when it does not', async () => {
      const c = take(await read('two-blocks.stl'), { unit: 'mm', use: 'solid' });
      if (!had) { const g = toGraph(c, 'SI'); expect(g.graph.nodes.map(n => n.type)).toEqual(['param.file']); expect(g.notes.join()).toMatch(/no component that fills a surface/); C(SOLID_MESH.type, 'Stand-in', 'x', 'Structure', 'A stand-in for the test.', [P('Size', 'number', 'x', { d: 1 }), P(SOLID_MESH.input, 'mesh', 'x')], [P('Elements', 'element', 'x', { list: true })], () => [[]]); }
      const g = toGraph(c, 'US'), s = g.graph.nodes.find(n => n.type === SOLID_MESH.type)!, w = g.graph.wires.find(x => x.to === s.id)!; expect(registry.get(s.type)!.inputs[w.inp].name).toBe(SOLID_MESH.input); expect(g.graph.nodes.find(n => n.id === w.from)!.state.data.flatMap((m: any) => m.v).reduce((a: number, b: number) => Math.max(a, b))).toBeCloseTo(0.34 / 0.3048, 6);
    });
  });
  it('stops before a file that is too large, with the number', async () => {
    expect(refusal('a.stl', LIMITS.bytes + 1)).toMatch(/up to 200 MB/); expect(refusal('a.stl', 70e6, true)).toMatch(/up to 60 MB on a phone/); expect(refusal('a.stl', 100)).toBe(''); expect(refusal('a.step', 5)).toMatch(/STL, IFC or DXF/); expect(refusal('a.docx', 5)).toMatch(/does not import files of this kind \(\.docx\)/);
    const big = take(await readModel('a.stl', exportSTL([meshBox(WORLD_XY, 1, 1, 1)])), { unit: 'm' }); expect(big.blocked).toBe(''); await expect(readModel('a.stl', bytes('solid\nendsolid'))).rejects.toThrow(/No triangles/);
  });
  it('ten thousand members are converted in a few seconds', async () => {
    const rows = ['Units', 'Length', 'm', 'Nodes', 'Name,X,Y,Z'], mem = ['Members', 'Name,Start,End,Section']; for (let i = 0; i < 50; i++) for (let j = 0; j < 101; j++) { rows.push(`${i}_${j},${i * 3},${j * 3},0`); if (i) mem.push(`x${i}_${j},${i - 1}_${j},${i}_${j},W12x26`); if (j) mem.push(`y${i}_${j},${i}_${j - 1},${i}_${j},W12x26`); }
    const t0 = performance.now(), c = take(await read('big.csv', [...rows, ...mem].join('\n')), { split: 'cross' }); expect(c.stats.members).toBe(49 * 101 + 50 * 100); expect(c.stats.parts).toBe(1); expect(c.stats.crossing).toBe(0); expect(performance.now() - t0).toBeLessThan(15000);
  });
});
