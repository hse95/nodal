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

describe('import losses: DXF', () => {
  const PORTAL = DXF(LN([0, 0, 0, 0, 3000, 0]) + LN([0, 3000, 0, 6000, 3000, 0]) + LN([6000, 3000, 0, 6000, 0, 0])), third = PORTAL.lastIndexOf('0\nLINE');
  it('a file that is cut anywhere: what is there is right, and the cut is said', async () => {
    const whole = take(await read('a.dxf', PORTAL)); expect(whole.stats.members).toBe(3); expect(whole.warnings.join()).not.toMatch(/cut|end of this file/);
    const end = PORTAL.indexOf('0\nENDSEC', third); let used = 0;
    for (let at = PORTAL.indexOf('ENTITIES'); at < PORTAL.length - 4; at += 1) {
      let c: Converted; try { c = take(await read('a.dxf', PORTAL.slice(0, at))); } catch (e) { expect((e as Error).message, `cut at ${at}`).toMatch(/cut short|damaged/); continue; }
      used++; expect(c.warnings.join(), `cut at ${at}`).toMatch(/cut short/); const m = c.groups.flatMap(g => g.members), ok = [[[0, 0, 0], [0, 3, 0]], [[0, 3, 0], [6, 3, 0]], [[6, 3, 0], [6, 0, 0]]].filter(([a, b]) => has(c, a, b)).length; expect(m.length, `a wrong member after a cut at ${at}`).toBe(ok);
    }
    expect(used).toBeGreaterThan(50);
    expect(take(await read('a.dxf', PORTAL.slice(0, third))).stats.members).toBe(2); expect(take(await read('a.dxf', PORTAL.slice(0, end + 9))).warnings.join()).toMatch(/section with the drawing is complete/);
    // Cut inside of a polyline with its points in records of their own.
    const poly = DXF(LN([0, 0, 0, 1000, 0, 0]) + '0\nPOLYLINE\n8\nA\n66\n1\n70\n0\n' + [0, 1, 2, 3].map(i => `0\nVERTEX\n8\nA\n10\n${i}000\n20\n5000\n30\n0\n`).join('') + '0\nSEQEND\n8\nA\n'), p = take(await read('a.dxf', poly.slice(0, poly.indexOf('10\n3000')))); expect(p.stats.members).toBe(1); expect(p.warnings.join()).toMatch(/last object \(polyline\) is incomplete/);
  });
  const table = (flag: number, color: number) => `0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n70\n1\n0\nLAYER\n2\nFRZ\n70\n${flag}\n62\n${color}\n6\nCONTINUOUS\n0\nENDTAB\n0\nENDSEC\n`, block = (body: string, flag = 0, file = '') => `0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n8\n0\n2\nB1\n70\n${flag}\n10\n0\n20\n0\n30\n0\n${file ? `1\n${file}\n` : ''}${body}0\nENDBLK\n8\n0\n0\nENDSEC\n`, insert = (l: string, n = 'B1') => `0\nINSERT\n8\n${l}\n2\n${n}\n10\n1000\n20\n0\n30\n0\n`;
  it('a block on a frozen layer is left out as a group that can be brought in; a layer that is only off hides its own lines', async () => {
    const b = block(LN([0, 0, 0, 0, 2000, 0], 'VIS')), t = DXF(LN([0, 0, 0, 5000, 0, 0]) + insert('FRZ'), table(1, 7) + b), c = take(await read('a.dxf', t)); expect(c.stats.members).toBe(1); expect(c.groups.find(g => g.label === 'FRZ')).toMatchObject({ as: 'out', off: 'the layer is frozen in the drawing', count: 1 }); expect(c.facts.join()).not.toMatch(/taken apart/);
    expect(take(await read('a.dxf', t), { split: 'none', as: { 1: 'beam' } }).stats.members).toBe(2); expect(take(await read('a.dxf', DXF(LN([0, 0, 0, 5000, 0, 0]) + insert('FRZ'), table(0, -7) + b)), { split: 'none' }).stats.members).toBe(2);
  });
  it('external references, empty and missing blocks are named, and never counted as taken apart', async () => {
    const c = take(await read('a.dxf', DXF(LN([0, 0, 0, 5000, 0, 0]) + insert('A') + insert('A', 'NONE'), block('', 4, 'other.dwg')))); expect(said(c)).toMatch(/1 external reference: “other.dwg” is another file/); expect(said(c)).toMatch(/1 block: its definition is not in the file/); expect(said(c)).not.toMatch(/taken apart/);
    expect(said(take(await read('a.dxf', DXF(LN([0, 0, 0, 5000, 0, 0]) + insert('A'), block('')))))).toMatch(/1 block: its definition is empty/); await expect(read('a.dxf', DXF(insert('A'), block('', 4, 'other.dwg')))).rejects.toThrow(/external reference \(“other.dwg”/);
  });
  it('a spline given by points, a line without an end, a polyline that lost points: each is said', async () => {
    const sp = '0\nSPLINE\n8\nA\n71\n3\n74\n3\n' + [[0, 0], [1000, 500], [2000, 0]].map(p => `11\n${p[0]}\n21\n${p[1]}\n31\n0\n`).join(''), c = take(await read('a.dxf', DXF(sp))); expect(c.stats.members).toBe(2); expect(c.warnings.join()).toMatch(/1 spline of the file is given only by points on it: straight members join these points/);
    const d = take(await read('a.dxf', DXF(LN([0, 0, 0, 5000, 0, 0]) + '0\nLINE\n8\nA\n10\n0\n20\n0\n11\n7000\n' + '0\nLWPOLYLINE\n8\nA\n90\n4\n70\n0\n10\n0\n20\n9000\n10\n1000\n20\n9000\n10\n2000\n20\n9000\n'))); expect(d.stats.members).toBe(3); expect(said(d)).toMatch(/1 line: one of its ends is not in the file/); expect(d.warnings.join()).toMatch(/1 polyline has another number of points than the file announces/);
  });
});

describe('import losses: joints', () => {
  const TEE = DXF(LN([0, 0, 0, 0, 6000, 0], 'COL') + LN([4000, 0, 0, 4000, 6000, 0], 'COL') + LN([0, 3000, 0, 4000, 3000, 0], 'BEAM'));
  it('ends that lie on another member are joined at first, and the window says it', async () => {
    const r = await read('a.dxf', TEE), c = take(r); expect(c.stats).toMatchObject({ members: 5, nodes: 6, split: 2, parts: 1 }); expect(c.warnings.join()).toMatch(/2 ends lie on another member between its ends. That member is split there, so that they are joined/);
    const n = take(r, { split: 'none' }); expect(n.stats.members).toBe(3); expect(n.warnings.join()).toMatch(/without connection/);
  });
  it('an overlap on one line is called an overlap, and its common part counts once', async () => {
    const r = await read('a.dxf', DXF(LN([0, 0, 0, 5000, 0, 0]) + LN([3000, 0, 0, 8000, 0, 0], 'B'))), c = take(r); expect(c.stats).toMatchObject({ members: 3, overlaps: 1, duplicates: 0 }); expect(c.stats.length).toBeCloseTo(8, 9); expect(c.warnings.join()).toMatch(/1 piece of members lies on top of another member on the same line \(an overlap\). It is kept once/);
    const n = take(r, { split: 'none' }); expect(n.stats.length).toBeCloseTo(10, 9); expect(n.warnings.join()).toMatch(/1 pair of members overlap/); expect(take(await read('a.dxf', DXF(LN([0, 0, 0, 5000, 0, 0]) + LN([5000, 0, 0, 8000, 0, 0]))), { split: 'none' }).stats.overlaps, 'end to end').toBe(0);
    // With a common end, as in a drawing with a short line over a long one.
    expect(take(await read('a.dxf', DXF(LN([5000, 0, 0, 8000, 0, 0]) + LN([6000, 0, 0, 8000, 0, 0]))), { split: 'none' }).stats.overlaps).toBe(1);
  });
  it('a removed duplicate with another section is named', async () => { const c = take(await read('a.dxf', DXF(LN([0, 0, 0, 5000, 0, 0], 'W12X26') + LN([5000, 0, 0, 0, 0, 0], 'W18X35')))); expect(c.stats).toMatchObject({ duplicates: 1, unlike: 1 }); expect(c.warnings.join()).toMatch(/1 member that was removed.*another section, material or type/); });
});

describe('import losses: tables', () => {
  const T = (nodes: string, members: string, more = '', units = 'Length,Force\nm,kN') => `Units\n${units}\n\nNodes\n${nodes}\n\nMembers\n${members}\n${more}`, N = 'name,x,y,z\n1,0,0,0\n2,5,0,0', M = 'name,start,end,section\nA,1,2,W12x26', go = async (t: string, o = {}) => take(await read('t.csv', t), o);
  it('the separator and the meaning of commas follow one rule', () => {
    expect(separator('a,b;c\n1,5;2\n2,5;3\n')).toBe(';'); expect(separator('a,b\n1,"x; y"\n')).toBe(','); expect(separator('1,200\t3\n4\t5\n')).toBe('\t');
    const k = (...c: string[]) => commasOf([c]).kind; expect(k('1,5')).toBe('decimal'); expect(k('0,125')).toBe('decimal'); expect(k('6000,500')).toBe('decimal'); expect(k('1.200,5')).toBe('decimal'); expect(k('1,200,000')).toBe('thousands'); expect(k('1,200.5')).toBe('thousands'); expect(k('1,200')).toBe('open'); expect(k('1,200', '4.5')).toBe('thousands'); expect(k('1,200', '4,5')).toBe('decimal'); expect(k('1,5', '1,200,000')).toBe('mixed'); expect(k('12', '1.5', 'W12x26')).toBe('none');
  });
  it('an empty coordinate is not zero', async () => {
    const c = await go(T('name,x,y,z\n1,0,0,0\n2,0,0,\n3,6,0,4', 'name,start,end\nA,1,3\nB,2,3')); expect(c.stats.members).toBe(1); expect(said(c)).toMatch(/1 node: row 8, node 2: no z/); expect(said(c)).toMatch(/1 member: row 14: node 2 could not be read/); expect(said(await go(T('name,x,y\n1,0,0\n2,6,0', 'name,start,end\nA,1,2')))).toMatch(/no column Z: z = 0 for all nodes/);
  });
  it('1,200 beside 240 in a table with tabs: the window asks, and both answers are right', async () => {
    const t = 'Units\nLength\tForce\nft\tkip\n\nNodes\nName\tX\tY\tZ\n1\t0\t0\t0\n2\t1,200\t0\t0\n3\t1,200\t240\t0\n\nMembers\nName\tStart\tEnd\nA\t1\t2\nB\t2\t3\n', r = await read('t.txt', t), c = take(r); expect(c.blocked).toMatch(/Numbers such as 1,200 can be read in two ways/); expect(c.ask!.choices.map(x => x.label)).toEqual(['1,200 is 1200 (comma for thousands)', '1,200 is 1.2 (decimal comma)']); expect(c.ask!.answer).toBeUndefined();
    const a = take(r, { answer: 'thousands' }), b = take(r, { answer: 'decimal' }); expect(a.blocked).toBe(''); expect(a.stats.length / 0.3048).toBeCloseTo(1440, 9); expect(b.stats.length / 0.3048).toBeCloseTo(241.2, 9); expect(a.ask!.answer).toBe('thousands');
    const d = await go(t.replace('240', '240.5')); expect(d.blocked).toBe(''); expect(d.stats.length / 0.3048).toBeCloseTo(1440.5, 9); expect(said(d)).toMatch(/separates thousands/); await expect(go(t.replace('240', '240,5').replace('3\t1,200', '3\t1,200,000'))).rejects.toThrow(/decimals in some numbers of this file and for thousands in others/);
    expect((await go(t.replace(/1,200/g, '1,2'))).stats.length / 0.3048).toBeCloseTo(241.2, 9); expect((await go(t.replace(/1,200/g, '1.200,5').replace('240', '2.400'))).stats.length / 0.3048).toBeCloseTo(3600.5, 9);
  });
  it('columns, rows and tables that are not used are named; a load over a part of a member is not spread', async () => {
    const c = await go(T('name,x,y,z,support\n1,0,0,0,fixed\n2,5,0,0,', M + '\n', '\nSupports\nnode,conditions\n1,fixed\n\nLoads\ncase,member,fz,from,to\nG,A,-3,1,2\nG,A,-2,,\n\nCombinations\nname,factor\nULS,1.4\n')); expect(c.loads.length).toBe(1); expect(said(c)).toMatch(/1 column: “support” of the table Nodes is not one that the import uses \(1 value\). Supports have a table of their own/); expect(said(c)).toMatch(/it acts on a part of member A/); expect(said(c)).toMatch(/1 table: “Combinations” is not one of Units, Nodes/); expect(said(c)).not.toMatch(/“from”/);
    expect(said(await go(T('name,x,y,z\n1,0,0,0\n2,5,0,0\n3,1,5,2,0', M)))).toMatch(/row 9 has more cells than the table Nodes has columns/); expect(said(await go('my model\n' + T(N, M)))).toMatch(/1 row: it stands before the first table/);
  });
  it('a second table with other columns, units in the headings, doubled names', async () => {
    const c = await go(`${T(N, M)}\nNodes\nz,y,x,name\n3,0,5,3\n\nMembers\nname,end,start\nB,3,2\n`); expect(has(c, [5, 0, 0], [5, 0, 3])).toBeTruthy(); expect(c.stats.members).toBe(2);
    const u = await read('t.csv', 'Nodes\nname,x [mm],y [mm],z [mm]\n1,0,0,0\n2,5000,0,0\n\nMembers\nname,start,end\nA,1,2\n'); expect(u.unit).toEqual({ f: 0.001, label: 'mm', known: true }); expect(take(u).stats.length).toBeCloseTo(5, 9); expect(said(await go(T('name,x [mm],y,z\n1,0,0,0\n2,5000,0,0', M)))).toMatch(/table Units gives m for lengths, but a heading says mm/);
    expect(said(await go(T(N + '\n2,9,0,0', M, '\nSections\nname,shape,depth,width\nR,rect,500,300\nR,rect,600,300\n')))).toMatch(/the name 2 is used twice[\s\S]*the name R is used twice/);
  });
  it('points: decimal commas, a column with numbers, bad rows, missing z', async () => {
    const p = async (t: string) => read('p.csv', t); expect((await p('1,5;2\n2,5;3\n3,5;4\n')).points[0]).toEqual(v(1.5, 2, 0)); const n = await p('node,x,y\n1,0,0\n2,6,0\n3,6,4\n'); expect(n.points).toEqual([v(0, 0, 0), v(6, 0, 0), v(6, 4, 0)]); expect(said(take(n, { unit: 'm' }))).toMatch(/“node” is not used.*\n?/); expect(n.warnings.join()).toMatch(/no z: z = 0/);
    const b = await p('0,0,0\n1,0,0\nabc,0,0\n3,0,\n4,0,0\n5,0,0\n'); expect(b.points.length).toBe(4); expect(b.skipped.map(s => s.why).join()).toMatch(/row 3: “abc” is not a number/); expect(b.skipped.length).toBe(2); expect((await p('1,0,0\n2,5,0\n3,5,5\n')).warnings.join()).toMatch(/counts 1, 2, 3/); await expect(p('node,x,y,z\n1,0,0,0\n2,1,0,0\n')).rejects.toThrow(/table of nodes without members/); await expect(p('member,start,end\nA,1,2\n')).rejects.toThrow(/table of members without nodes/);
  });
});

describe('import losses: kinds of files', () => {
  it('a file with the wrong ending is called what it is, and can be read as that', async () => {
    const ifc = fixture('building-ifc4.ifc'), e = await read('b.dxf', ifc).catch(x => x); expect(e.message).toMatch(/^This is an IFC file, not a DXF file, although its name ends in \.dxf/); expect(e.readAs).toBe('IFC'); const r = await readModel('b.dxf', bytes(ifc), 'IFC'); expect(take(r).stats.members).toBe(9); expect(r.facts[0]).toMatch(/Read as IFC/);
    await expect(read('b.ifc', fixture('two-blocks.stl'))).rejects.toThrow(/This is an STL file, not an IFC file/); await expect(read('b.stl', fixture('frame.dxf'))).rejects.toThrow(/This is a DXF drawing/); await expect(read('b.stl', fixture('block.obj'))).rejects.toThrow(/This is an OBJ file/); await expect(readModel('b.obj', bytes('%PDF-1.4'))).rejects.toThrow(/This is a PDF, not an OBJ file.*cannot import it/);
    expect(sniff(bytes('hello'))).toBeNull(); expect(sniff(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer)?.kind).toBe('a PNG picture'); for (const f of ['frame.dxf', 'building-ifc2x3.ifc', 'two-blocks.stl', 'open-box.stl', 'block.obj']) expect(sniff(bytes(fixture(f)))?.format, f).toBe(f.split('.')[1].toUpperCase()); expect(refusal('a.dwg', 5)).toMatch(/Save the drawing as DXF/);
  });
});

describe('import losses: the canvas', () => {
  it('no component covers another one', async () => {
    const files: [string, RawModel][] = []; for (const f of ['frame.dxf', 'building-ifc4.ifc', 'analysis-ifc4.ifc', 'beam-us.csv']) files.push([f, await read(f)]); files.push(['long names', await read('frame.dxf', fixture('frame.dxf').replace(/COLUMNS/g, 'S-COLUMNS-EXISTING-TO-BE-STRENGTHENED-PHASE-2'))]);
    for (const [f, r] of files) for (const u of ['SI', 'US'] as const) { const g = toGraph(take(r, { supports: 'file' }), u).graph, p = { ...emptyProject(), units: u, graph: g }, B = g.nodes.map(n => { const q = portsOf(n, p), l = nodeLayout(n, registry.get(n.type), q.inputs, q.outputs, 'short'); return { n: `${n.type} ${n.label}`, x: n.x, y: n.y, w: l.w, h: l.h }; }); for (let i = 0; i < B.length; i++) for (let j = 0; j < i; j++) { const a = B[i], b = B[j]; expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, `${f}: ${a.n} at ${a.x}, ${a.y} (${a.w} × ${a.h}) on ${b.n} at ${b.x}, ${b.y} (${b.w} × ${b.h})`).toBe(false); } }
  });
});

/** An IFC4 file in mm with elements at a storey, each [class, profile, direction, length, more]. */
const ifc = (els: [string, string, string, number, string?][], more = '') => `ISO-10303-21;
HEADER;
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#2=IFCUNITASSIGNMENT((#1));
#3=IFCPROJECT('a',$,$,$,$,$,$,$,#2);
#4=IFCCARTESIANPOINT((0.,0.,0.));
#5=IFCAXIS2PLACEMENT3D(#4,$,$);
#6=IFCDIRECTION((1.,0.,0.));
#7=IFCDIRECTION((0.,1.,0.));
${els.map(([cls, profile, dir, L], i) => { const k = 100 * (i + 1), turn = /BEAM|COLUMN|MEMBER/.test(cls); return `#${k}=IFCCARTESIANPOINT((0.,${turn ? 2000 * i : 0}.,0.));
#${k + 1}=IFCAXIS2PLACEMENT3D(#${k},${turn ? '#6,#7' : '$,$'});
#${k + 2}=IFCLOCALPLACEMENT($,#${k + 1});
#${k + 3}=${profile};
#${k + 4}=IFCDIRECTION(${dir});
#${k + 5}=IFCEXTRUDEDAREASOLID(#${k + 3},#5,#${k + 4},${L}.);
#${k + 6}=IFCSHAPEREPRESENTATION($,'Body','SweptSolid',(#${k + 5}));
#${k + 7}=IFCPRODUCTDEFINITIONSHAPE($,$,(#${k + 6}));
#${k + 8}=${cls}('e${i}',$,'E${i}',$,$,#${k + 2},#${k + 7},$,$);`; }).join('\n')}
${more}
ENDSEC;
END-ISO-10303-21;
`;
const UP = '(0.,0.,1.)', DOWN = '(0.,0.,-1.)';
describe('import losses: IFC building', () => {
  it.each([UP, DOWN, '(0.,0.5,-1.)'])('a slab and a wall extruded along %s', async dir => {
    const c = take(await read('a.ifc', ifc([['IFCSLAB', 'IFCRECTANGLEPROFILEDEF(.AREA.,$,$,8000.,5000.)', dir, 200], ['IFCWALL', 'IFCRECTANGLEPROFILEDEF(.AREA.,$,$,8000.,240.)', dir === UP ? UP : DOWN, 3000]]))), s = c.groups.find(g => g.role === 'slab')!; expect(c.skipped).toEqual([]); expect(c.stats.plates).toBe(2);
    expect(s.area).toBeCloseTo(40, 6); if (dir !== UP && dir !== DOWN) return; expect(s.thickness).toBeCloseTo(0.2, 9); for (let i = 2; i < s.mesh!.v.length; i += 3) expect(s.mesh!.v[i]).toBeCloseTo(dir === UP ? 0.1 : -0.1, 9); expect(c.groups.find(g => g.role === 'wall')!.area).toBeCloseTo(24, 6);
  });
  it('faces of a body point outward, whatever its direction; a plate whose faces all point inward is read', () => {
    const r = [[0, 0], [4, 0], [4, 3], [0, 3]], hole = [[1, 1], [2, 1], [2, 2], [1, 2]]; for (const d of [1, -1]) { const m = prism(r, [hole], (x, y, t) => v(x, y, t ? 0.2 * d : 0)); expect(meshReport([m]).report).toMatchObject({ closed: true, bodies: 1, cavities: 0 }); let V = 0; for (const f of m.f) for (let k = 1; k + 1 < f.length; k++) { const [a, b, c] = [f[0], f[k], f[k + 1]].map(i => m.v.slice(3 * i, 3 * i + 3)); V += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6; } expect(V).toBeCloseTo(11 * 0.2, 9); const inward = { ...m, f: m.f.map(f => [...f].reverse()) }, p = plateOfBody(inward)!; expect(p.thickness).toBeCloseTo(0.2, 9); expect(p.holes.length).toBe(1); }
  });
  it('rolled and hollow sections have their fillets and corner radii: table values', async () => {
    // IPE 300 and HE 200 B as steel producers tabulate them (see theory manual 16.10), and the equations of EN 10219-2 Annex B for a hollow section 200 × 100 × 8 with radii of 16 and 8 mm. Units: cm², cm⁴.
    const T = 8, B = 100, H = 200, ro = 16, ri = 8, Rc = (ro + ri) / 2, h = 2 * (B - T + H - T) - 2 * Rc * (4 - Math.PI), Ah = (B - T) * (H - T) - Rc * Rc * (4 - Math.PI), K = 2 * Ah * T / h, g = (r: number) => (1 - Math.PI / 4) * r * r, xi = (r: number) => (1 / 3 - Math.PI / 16 - 1 / (3 * (12 - 3 * Math.PI))) * r ** 4, z = (D: number, r: number) => D / 2 - (10 - 3 * Math.PI) / (12 - 3 * Math.PI) * r, I = (B * H ** 3 - (B - 2 * T) * (H - 2 * T) ** 3) / 12 - 4 * (xi(ro) + g(ro) * z(H, ro) ** 2) + 4 * (xi(ri) + g(ri) * z(H - 2 * T, ri) ** 2);
    const want: Record<string, [number, number, number, number]> = { IPE300: [53.81, 8356, 603.8, 20.12], HEB200: [78.08, 5696, 2003, 59.28], RHS: [(2 * T * (B + H - 2 * T) - (4 - Math.PI) * (ro * ro - ri * ri)) / 100, I / 1e4, NaN, (T ** 3 * h / 3 + 2 * K * Ah) / 1e4] };
    const c = take(await read('a.ifc', ifc([['IFCBEAM', "IFCISHAPEPROFILEDEF(.AREA.,'IPE300',$,150.,300.,7.1,10.7,15.,$,$)", UP, 3000], ['IFCCOLUMN', "IFCISHAPEPROFILEDEF(.AREA.,'HEB200',$,200.,200.,9.,15.,18.,$,$)", UP, 3000], ['IFCMEMBER', "IFCRECTANGLEHOLLOWPROFILEDEF(.AREA.,'RHS',$,100.,200.,8.,8.,16.)", UP, 3000]]))), r = await run(c); expect(r.errors).toEqual([]);
    for (const part of r.graph.nodes.filter(n => n.type === 'fe.beam')) { const s = (r.e.outputs(part.id)[0].allItems()[0] as any).sec, k = Object.keys(want).find(x => part.label!.includes(x))!, w = want[k], near = (a: number, b: number, tol: number, what: string) => { if (Number.isFinite(b)) expect(Math.abs(a / b - 1), `${k} ${what}: ${a} against ${b}`).toBeLessThan(tol); }; near(s.A * 1e4, w[0], 0.002, 'A'); near(s.Iy * 1e8, w[1], 0.002, 'Iy'); near(s.Iz * 1e8, w[2], 0.002, 'Iz'); near(s.J * 1e8, w[3], 0.03, 'J'); }
    expect(said(c)).not.toMatch(/radii/); expect(take(await read('a.ifc', ifc([['IFCBEAM', "IFCRECTANGLEHOLLOWPROFILEDEF(.AREA.,'RHS',$,100.,200.,8.,$,$)", UP, 3000]]))).warnings.join()).toMatch(/no corner radii for 1 hollow member \(RHS\).*2 to 10 % smaller/); expect(take(await read('a.ifc', ifc([['IFCBEAM', "IFCISHAPEPROFILEDEF(.AREA.,'X',$,150.,300.,7.1,10.7,$,$,$)", UP, 3000]]))).assumed.join()).toMatch(/no fillet radii for 1 member \(X\)/);
  });
  it('rounding: area of a square with rounded corners, inside corners, radii that do not fit', () => { const q = [[0, 0], [10, 0], [10, 10], [0, 10]]; expect(area2(rounded(q, [2, 2, 2, 2], 64)!)).toBeCloseTo(100 - (4 - Math.PI) * 4, 2); expect(area2(rounded([[0, 0], [10, 0], [10, 2], [2, 2], [2, 10], [0, 10]], [0, 0, 0, 3, 0, 0], 64)!)).toBeCloseTo(36 + (1 - Math.PI / 4) * 9, 2); expect(rounded(q, [6, 6, 6, 6])).toBeNull(); expect(area2(rounded(q, [5, 5, 5, 5], 64)!)).toBeCloseTo(Math.PI * 25, 1); });
  it('the axis at the centroid, openings in members, classes that are not read, outlines with a curve that is not read: all said', async () => {
    const L = "IFCLSHAPEPROFILEDEF(.AREA.,'L',$,100.,75.,8.,10.,5.,$)", more = `#50=IFCOPENINGELEMENT('o',$,$,$,$,#102,#107,$,$);\n#51=IFCRELVOIDSELEMENT('v',$,$,$,#108,#50);\n#52=IFCTRANSPORTELEMENT('t',$,'Lift',$,$,#102,#107,$,$);\n#60=IFCCARTESIANPOINT((0.,0.));\n#61=IFCCARTESIANPOINT((100.,0.));\n#62=IFCPOLYLINE((#60,#61));\n#63=IFCBSPLINECURVE(3,(#60,#61),$,$,$);\n#64=IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,.T.,#62);\n#65=IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,.T.,#63);\n#66=IFCCOMPOSITECURVE((#64,#65),.F.);`;
    const c = take(await read('a.ifc', ifc([['IFCBEAM', L, UP, 3000], ['IFCBEAM', 'IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#66)', UP, 3000]], more))), s = said(c); expect(c.stats.members).toBe(1); expect(s).toMatch(/axis of a member runs through the centroid of its section. For 1 member that is not the origin of the profile in the file: up to 2\d\.?\d* mm/); expect(s).toMatch(/1 opening in beams and columns is not cut out/); expect(s).toMatch(/1 IFCTRANSPORTELEMENT object: Nodal does not read objects of this class/); expect(s).toMatch(/1 beam: its shape \(extrudedareasolid\)/);
    expect(said(take(await read('building-ifc4.ifc')))).toMatch(/1 opening in walls and slabs.*is not cut out/);
  });
});

describe('import losses: IFC analysis model', () => {
  const A = fixture('analysis-ifc4.ifc'), G = "#113=IFCSTRUCTURALLOADGROUP('FF8FCE4F21419470AC3157',$,'Dead',$,$,.LOAD_CASE.,.PERMANENT_G.,.DEAD_LOAD_G.,$,$);", get = async (from: string | RegExp, to: string) => { const t = A.replace(from, to); expect(t).not.toBe(A); return take(await read('a.ifc', t)); }, dead = (c: Converted) => c.loads.filter(l => l.kind === 'line').map(l => [l.case, Math.round((l as any).q.z)]);
  it('the factor of a load group, also through groups in a load case', async () => {
    const c = await get(G, G.replace('.LOAD_CASE.', '.LOAD_GROUP.').replace('.,$,$);', '.,1.5,$);')); expect(dead(c)).toEqual([['Dead', -18000]]); expect(said(c)).toMatch(/Loads in “Dead” are multiplied by the factor 1\.5/);
    const d = await get(G, G.replace('.LOAD_CASE.', '.LOAD_GROUP.').replace("'Dead'", "'Floor'").replace('.,$,$);', '.,1.5,$);') + "\n#200=IFCSTRUCTURALLOADCASE('c',$,'DL',$,$,.LOAD_CASE.,.PERMANENT_G.,.DEAD_LOAD_G.,2.,$,$);\n#201=IFCRELASSIGNSTOGROUP('r',$,$,$,(#113),$,#200);\n#202=IFCSTRUCTURALLOADGROUP('u',$,'ULS',$,$,.LOAD_COMBINATION.,.NOTDEFINED.,.NOTDEFINED.,1.35,$);\n#203=IFCRELASSIGNSTOGROUP('s',$,$,$,(#200),$,#202);"); expect(dead(d)).toEqual([['DL', -36000]]); expect(said(d)).toMatch(/1 load combination: “ULS” is not read/);
  });
  it('the self-weight of a load case becomes a Self Weight component, and its sum is the weight of the model', async () => {
    const c = await get(G, "#113=IFCSTRUCTURALLOADCASE('FF8FCE4F21419470AC3157',$,'Dead',$,$,.LOAD_CASE.,.PERMANENT_G.,.DEAD_LOAD_G.,$,$,(0.,0.,-1.));"); expect(said(c)).toMatch(/“Dead” holds the self-weight of all members/); for (const u of ['SI', 'US'] as const) { const g = await run(c, u); expect(g.errors).toEqual([]); const fe = g.out('fe.assemble')[0], P = (i: number) => fe.nodes.slice(3 * i, 3 * i + 3), W = fe.beams.reduce((s: number, b: any) => s + Math.hypot(...[0, 1, 2].map(k => P(b.n[0])[k] - P(b.n[1])[k])) * fe.sections[b.sec].A * fe.materials[b.mat].rho * 9.80665, 0), q = g.out('fe.static')[0].cases.find((x: any) => x.name === 'Dead').equilibrium.applied[2]; expect(Math.abs((q + 96000) / -W - 1)).toBeLessThan(1e-3); }
  });
  it('an end that can slide is released; conditions that are not read are named', async () => {
    const c = await get("#72=IFCBOUNDARYNODECONDITION('bc',IFCBOOLEAN(.T.)", "#72=IFCBOUNDARYNODECONDITION('bc',IFCBOOLEAN(.F.)"); expect(c.groups.map(g => g.rel?.[1] ?? '')).toContain('ux ry'); expect(said(c)).toMatch(/1 end of a member can slide/); const g = await run(c); expect(g.errors).toEqual([]); expect(g.of('fe.release').map(n => n.consts.End)).toContain('ux ry');
    const d = await get("#72=IFCBOUNDARYNODECONDITION('bc',IFCBOOLEAN(.T.)", "#72=IFCBOUNDARYNODECONDITION('bc',$"); expect(d.groups.map(x => x.rel?.[1] ?? '')).toContain('ry'); expect(said(d)).toMatch(/do not say whether an end can slide/); expect((await get('#66,#36,#72,$,$,$)', '#66,#36,#72,$,$,#5)')).warnings.join()).toMatch(/axes of its own/); expect((await get(/IFCRELCONNECTSSTRUCTURALMEMBER\('82D68571715DE9F13B52C6',(.*)\);/, "IFCRELCONNECTSWITHECCENTRICITY('82D68571715DE9F13B52C6',$1,$);")).warnings.join()).toMatch(/1 eccentric connection is taken as centric/);
  });
  it('a line load over a part of its member is not spread; varying loads and loads without a case are named', async () => {
    const half = await get("#108=IFCSTRUCTURALLINEARACTION('79DCAD7BE090E3D87C6042',$,'q',$,$,#11,$", "#300=IFCCARTESIANPOINT((4.,0.,4.));\n#301=IFCVERTEXPOINT(#300);\n#302=IFCEDGE(#15,#301);\n#303=IFCTOPOLOGYREPRESENTATION(#6,'Reference','Edge',(#302));\n#304=IFCPRODUCTDEFINITIONSHAPE($,$,(#303));\n#108=IFCSTRUCTURALLINEARACTION('79DCAD7BE090E3D87C6042',$,'q',$,$,#11,#304"); expect(dead(half)).toEqual([]); expect(said(half)).toMatch(/1 line load: it covers only a part of its member/);
    expect(dead(await get("'79DCAD7BE090E3D87C6042',$,'q',$,$,#11,$", "'79DCAD7BE090E3D87C6042',$,'q',$,$,#11,#64"))).toEqual([['Dead', -12000]]); expect(said(await get('IFCSTRUCTURALLINEARACTION(', 'IFCSTRUCTURALCURVEACTION(')), 'constant').not.toMatch(/not uniform/); expect(said(await get(/IFCSTRUCTURALLINEARACTION\((.*)\.CONST\.\)/, 'IFCSTRUCTURALCURVEACTION($1.LINEAR.)'))).toMatch(/1 line load: it is not uniform \(linear\)/); expect(said(await get(/#114=.*\n/, ''))).toMatch(/1 load without a load case is put in “LC1”/);
  });
});
