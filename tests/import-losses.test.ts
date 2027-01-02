/**
 * Nothing of a file may be lost, guessed or changed without a word: what an independent tester found (January 2027), and
 * relatives of those mistakes. Every file is written here; the numbers come from the sources named beside them.
 */
import { describe, expect, it } from 'vitest';
import { bytes, fixture, read, run, take } from './import-helpers';
import { readModel } from '../src/io/import/read';
import { toGraph } from '../src/io/import/graph';
import { nodeLayout } from '../src/ui/nodeSize';
import { portsOf, registry, emptyProject } from '../src/core/graph';
import { refusal, sniff } from '../src/io/import/kinds';
import { commasOf, separator } from '../src/io/import/tables';
import { meshReport, plateOfBody, prism, rounded, area2 } from '../src/io/import/poly';
import { parseOBJ, parseSTL } from '../src/io/formats';
import type { Converted, RawModel } from '../src/io/import/types';
import { v, V3 } from '../src/geom/vec';
import type { Mesh } from '../src/geom/mesh';

/** Everything the window says about a file. */
const said = (c: Converted): string => [...c.facts, ...c.assumed, ...c.warnings, ...c.skipped.map(s => `${s.count} ${s.what}: ${s.why}`), c.blocked].join('\n');
const has = (c: Converted, a: number[], b: number[]) => c.groups.flatMap(g => g.members).find(m => { const at = (p: V3, q: number[]) => Math.hypot(p.x - q[0], p.y - q[1], p.z - q[2]) < 1e-6; return (at(m.a, a) && at(m.b, b)) || (at(m.a, b) && at(m.b, a)); });
const LN = (x: number[], l = 'A') => `0\nLINE\n8\n${l}\n10\n${x[0]}\n20\n${x[1]}\n30\n${x[2]}\n11\n${x[3]}\n21\n${x[4]}\n31\n${x[5]}\n`, DXF = (e: string, more = '') => `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n${more}0\nSECTION\n2\nENTITIES\n${e}0\nENDSEC\n0\nEOF\n`;

/** A box as triangles; `inward` turns its faces inside out. */
const box = (x: number, y: number, z: number, a: number, b = a, c = a, inward = false): Mesh => { const m = prism([[x, y], [x + a, y], [x + a, y + b], [x, y + b]], [], (p, q, t) => v(p, q, z + (t ? c : 0))); return inward ? { ...m, f: m.f.map(f => [...f].reverse()) } : m; };
const stl = (...ms: Mesh[]) => 'solid t\n' + ms.flatMap(m => m.f.flatMap(f => f.slice(2).map((_, i) => [f[0], f[i + 1], f[i + 2]])).map(t => `facet normal 0 0 0\nouter loop\n${t.map(i => `vertex ${m.v[3 * i]} ${m.v[3 * i + 1]} ${m.v[3 * i + 2]}`).join('\n')}\nendloop\nendfacet\n`)).join('') + 'endsolid t\n';
const join = (...ms: Mesh[]): Mesh => { const o: Mesh = { k: 'mesh', v: [], f: [] }; for (const m of ms) { const n = o.v.length / 3; o.v.push(...m.v); o.f.push(...m.f.map(f => f.map(i => i + n))); } return o; };

describe('import losses: surfaces', () => {
  it('a hollow space is taken away from its body, whichever way the file is turned', async () => {
    for (const inward of [false, true]) {
      const c = take(await read('a.stl', stl(box(0, 0, 0, 100, 100, 100, inward), box(30, 30, 30, 40, 40, 40, !inward))), { unit: 'mm', use: 'solid' });
      expect(c.mesh).toMatchObject({ closed: true, bodies: 1, cavities: 1, overlaps: 0, checked: true }); expect(c.mesh!.volume).toBeCloseTo(1e-3 - 0.064e-3, 12); expect(c.bodies.length).toBe(1); expect(c.bodies[0].solid).toBe(true); expect(c.bodies[0].f.length).toBe(24);
      // The signed volume of what goes onto the canvas is that of the hollow body: its inner faces point into the hollow space.
      let V = 0; const b = c.bodies[0], P = (i: number) => [b.v[3 * i], b.v[3 * i + 1], b.v[3 * i + 2]]; for (const f of b.f) for (let k = 1; k + 1 < f.length; k++) { const [p, q, r] = [P(f[0]), P(f[k]), P(f[k + 1])]; V += (p[0] * (q[1] * r[2] - q[2] * r[1]) + p[1] * (q[2] * r[0] - q[0] * r[2]) + p[2] * (q[0] * r[1] - q[1] * r[0])) / 6; } expect(V).toBeCloseTo(0.936e-3, 12);
    }
    // A body inside a hollow space counts again.
    const k = meshReport([box(0, 0, 0, 10), box(1, 1, 1, 8, 8, 8, true), box(3, 3, 3, 2)]).report; expect(k).toMatchObject({ bodies: 2, cavities: 1, overlaps: 0 }); expect(k.volume).toBeCloseTo(1000 - 512 + 8, 9);
  });
  it('bodies that share space are reported, neighbors that touch are not', () => {
    const R = (...m: Mesh[]) => meshReport([join(...m)]).report, far = R(box(0, 0, 0, 10), box(5, 5, 5, 10)); expect(far).toMatchObject({ bodies: 2, overlaps: 1, cavities: 0 });
    expect(R(box(0, 0, 0, 10), box(5, 0, 0, 10)).overlaps, 'sides in one plane').toBe(1); expect(R(box(0, 4, 4, 10, 2, 2), box(4, 0, 4.5, 2, 10, 1)).overlaps, 'a cross: no corner lies in the other').toBe(1); expect(R(box(0, 0, 0, 10), box(3, 3, 3, 2)).overlaps, 'a body in a body, both outward').toBe(1); expect(meshReport([box(0, 0, 0, 10), box(0, 0, 0, 10)]).report.overlaps, 'the same body twice').toBe(1);
    for (const [name, b] of [['beside', box(10, 0, 0, 10)], ['beside, smaller', box(10, 2, 3, 4)], ['beside, longer', box(10, 0, -5, 10, 10, 20)], ['on an edge', box(10, 10, 0, 10)], ['apart', box(20, 0, 0, 5)]] as [string, Mesh][]) expect(meshReport([box(0, 0, 0, 10), b]).report.overlaps, name).toBe(0);
    const t = box(0, 0, 0, 10), n = { ...t, v: t.v.map((x, i) => x + 1e-6 * Math.sin(7 * i)) }; expect(meshReport([n, box(10, 0, 0, 10)]).report.overlaps, 'rounded numbers').toBe(0);
  });
  it('an overlap is said before the surface is added', async () => { const c = take(await read('a.stl', stl(box(0, 0, 0, 100), box(50, 50, 50, 100))), { unit: 'mm', use: 'solid' }); expect(c.warnings.join()).toMatch(/1 pair of bodies overlap: they fill the same space, and the volume counts it twice/); });
  it('STL: capital letters, a corner that is no number, a file that is cut, bytes behind the end', async () => {
    const s = stl(box(0, 0, 0, 100)), r = async (t: string) => take(await read('a.stl', t), { unit: 'mm' }); expect((await r(s.toUpperCase())).mesh!.volume).toBeCloseTo(1e-3, 12);
    // The bad triangle alone is missing; the others stay whole (they were shifted by one corner before).
    let k = 0; const nan = await r(s.replace(/vertex .*/g, m => (++k === 5 ? 'vertex nan nan nan' : m))); expect(nan.mesh).toMatchObject({ faces: 11, open: 3 }); expect(said(nan)).toMatch(/1 triangle: a coordinate of it is not a number/);
    const cut = await r(s.slice(0, s.lastIndexOf('vertex'))); expect(cut.mesh!.closed).toBe(false); expect(said(cut)).toMatch(/1 triangle: the file ends in the middle of it/); expect(cut.warnings.join()).toMatch(/end of this file is missing/); expect(said(await r(s.replace('endsolid t\n', '')))).toMatch(/end of this file is missing/); expect(said(await r(s))).not.toMatch(/missing|Not/);
    const bin = (n: number, have: number, extra = 0) => { const b = new ArrayBuffer(84 + 50 * have + extra), d = new DataView(b), m = box(0, 0, 0, 1), t = m.f.flatMap(f => f.slice(2).map((_, i) => [f[0], f[i + 1], f[i + 2]])); d.setUint32(80, n, true); for (let i = 0; i < have; i++) for (let c = 0; c < 9; c++) d.setFloat32(84 + 50 * i + 12 + 4 * c, m.v[3 * t[i % 12][Math.floor(c / 3)] + c % 3], true); return b; };
    await expect(readModel('a.stl', bin(512, 7))).rejects.toThrow(/only 7 of the 512 triangles.*cut short/); await expect(readModel('a.stl', bin(4_000_000_000, 12))).rejects.toThrow(/only 12 of the 4,000,000,000/); const tail = await readModel('a.stl', bin(12, 12, 77)); expect(tail.bodies[0].f.length).toBe(12); expect(tail.warnings.join()).toMatch(/goes on after the 12 triangles/); expect(parseSTL(bin(12, 12)).f.length).toBe(12);
    await expect(read('a.stl', 'solid empty\nendsolid empty\n')).rejects.toThrow(/No triangles/);
  });
  it('OBJ: lines count back with negative numbers; what names a missing point, and free-form curves, are named', async () => {
    const t = 'v 0 0 0\nv 0 0 4\nv 6 0 4\nv 6 0 0\nl 1 2\nl -3 -2\nl -2 -1\n', c = take(await read('a.obj', t), { unit: 'm' }); expect(c.stats.members).toBe(3); expect(has(c, [0, 0, 4], [6, 0, 4])).toBeTruthy();
    const d = take(await read('a.obj', t + 'l 1 9\nl 2\ncurv 0 1 1 2 3\nl 1 \\\n4\np 2\n'), { unit: 'm' }); expect(d.stats.members).toBe(4); expect(said(d)).toMatch(/1 line: it names a point that is not there/); expect(said(d)).toMatch(/1 line: it has fewer than two points/); expect(said(d)).toMatch(/1 free-form curve or surface/); expect(said(d)).toMatch(/1 point of the file is left out/); expect(parseOBJ('v 0 0 0\nv 1 0 0\n').length).toBe(2);
  });
  it('3DM: solids without a render mesh, other kinds of objects and hidden ones are named; polylines keep their corners', async () => {
    const { createRequire } = await import('node:module'), m = createRequire(import.meta.url)('rhino3dm'), rh = await (m.default ?? m)(), doc = new rh.File3dm(), add = (g: unknown, a: unknown = null) => doc.objects().add(g, a);
    add(new rh.LineCurve([0, 0, 0], [0, 0, 3000])); add(new rh.Sphere([0, 0, 0], 500).toBrep()); add(rh.Extrusion.create(new rh.Circle(300).toNurbsCurve(), 1000, true)); const l = new rh.Point3dList(3); l.add(0, 0, 3000); l.add(4000, 0, 3000); l.add(4000, 0, 0); add(new rh.PolylineCurve(l)); add(new rh.TextDot('here', [0, 0, 0])); const h = new rh.ObjectAttributes(); h.visible = false; add(new rh.LineCurve([0, 0, 0], [0, 5000, 0]), h);
    const b = doc.toByteArray() as Uint8Array, r = await readModel('a.3dm', b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer), c = take(r, { unit: 'mm' }); expect(c.stats.members).toBe(4); expect(has(c, [0, 0, 3], [4, 0, 3])).toBeTruthy(); expect(has(c, [4, 0, 3], [4, 0, 0])).toBeTruthy();
    expect(said(c)).toMatch(/2 solid or surface: the file holds no render mesh of it/); expect(said(c)).toMatch(/1 text or dimension/); expect(c.warnings.join()).toMatch(/1 object of the file is hidden there, and comes in all the same/);
  });
});
