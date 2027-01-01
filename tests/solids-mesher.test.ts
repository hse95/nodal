import { describe, it, expect } from 'vitest';
import { meshSolid, MeshError, jacobianBound, dihedral, SolidMesh } from '../src/fe/tet/mesher';
import { orient, inSphere } from '../src/fe/tet/predicates';
import { Delaunay3 } from '../src/fe/tet/delaunay3';
import { readSurface } from '../src/fe/tet/surface';
import { fillPolygon, cone, revolveSolid, prism } from '../src/geom/solids';
import * as ms from '../src/geom/mesh';
import { xRotate, v } from '../src/geom/vec';
import { polyline } from '../src/geom/curve';
import { secI, secRectHollow } from '../src/fe/model';
import { at, box, cylinder, cut, join, mesh } from './solids-kit';

const rnd = (seed: number) => () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const el = (g: SolidMesh, e: number) => Array.from({ length: g.order }, (_, i) => [0, 1, 2].map(d => g.X[3 * g.E[g.order * e + i] + d]));
/** What every mesh must satisfy: positive Jacobians everywhere, each inner face shared by two elements, and the volume of the surface. */
function sound(g: SolidMesh, volume: number, tol = 2e-3): void {
  const faces = new Map<string, number>(), n = g.order, F = [[1, 2, 3], [0, 2, 3], [0, 1, 3], [0, 1, 2]];
  for (let e = 0; e < g.E.length / n; e++) { const X = el(g, e); expect(dihedral(X.slice(0, 4)).volume).toBeGreaterThan(0); if (n === 10) expect(jacobianBound(X)).toBeGreaterThan(0.1); for (const f of F) { const k = f.map(i => g.E[n * e + i]).sort((a, b) => a - b).join(); faces.set(k, (faces.get(k) ?? 0) + 1); } }
  expect(Math.max(...faces.values())).toBe(2);
  // Euler's formula for the skin: a closed surface has an even characteristic.
  const skin = [...faces].filter(([, c]) => c === 1).map(([k]) => k.split(',').map(Number)), verts = new Set(skin.flat()), edges = new Map<string, number>(); for (const f of skin) for (let i = 0; i < 3; i++) { const k = [f[i], f[(i + 1) % 3]].sort((a, b) => a - b).join(); edges.set(k, (edges.get(k) ?? 0) + 1); }
  expect([...edges.values()].every(c => c === 2)).toBe(true); expect((verts.size - edges.size + skin.length) % 2).toBe(0);
  expect(Math.abs(g.report.volume / volume - 1)).toBeLessThan(tol);
}

describe('exact geometry under the mesher', () => {
  it('points in one plane and on one sphere are recognized, where plain arithmetic gives a sign by chance', () => {
    // A plane tilted so that its points are not exact: x + y + z = 4.5 with coordinates that are.
    const P = [1.5, 1.5, 1.5, 1.5 + 2 ** -50, 1.5 - 2 ** -50, 1.5, 1.5, 1.5 + 2 ** -49, 1.5 - 2 ** -49, 1.25, 1.75, 1.5, 1.25, 1.75, 1.5 + 2 ** -52];
    expect(orient(P, 0, 1, 2, 3)).toBe(0); expect(orient(P, 0, 1, 2, 4)).not.toBe(0);
    const Q = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 1], [1, 1, 0]].flatMap(p => p.map(x => 1.25 + x / 4)); expect(orient(Q, 0, 1, 2, 3)).toBeGreaterThan(0); expect(inSphere(Q, 0, 1, 2, 3, 4)).toBe(0); expect(inSphere(Q, 0, 1, 2, 3, 5)).toBe(0);
  });
  it('a grid of points, the worst case of points on common spheres, gives a valid Delaunay triangulation', () => {
    const n = 9, d = new Delaunay3(n ** 3), ids: number[] = []; for (let i = 0; i < n ** 3; i++) ids.push(d.addPoint(1.48 + (i % n) / 256, 1.48 + (Math.floor(i / n) % n) / 256, 1.48 + Math.floor(i / n / n) / 256)); d.insertMany(ids); let count = 0;
    for (let t = 0; t < d.nt; t++) { const o = 4 * t; if (d.tv[o] < 0) continue; count++; expect(orient(d.P, d.tv[o], d.tv[o + 1], d.tv[o + 2], d.tv[o + 3])).toBeGreaterThan(0); for (let i = 0; i < 4; i++) { const q = d.tn[o + i]; if (q < 0) continue; const j = [0, 1, 2, 3].find(k => d.tn[4 * q + k] === t)!; expect(j).toBeDefined(); expect(inSphere(d.P, d.tv[o], d.tv[o + 1], d.tv[o + 2], d.tv[o + 3], d.tv[4 * q + j])).toBeLessThanOrEqual(0); } }
    expect(count).toBeGreaterThan(5 * (n - 1) ** 3);
  });
  it('outlines with holes are filled, and the caps of an L or an I are right', () => {
    const sq = [[0, 0], [4, 0], [4, 4], [0, 4]] as [number, number][], h1 = [[1, 1], [1, 2], [2, 2], [2, 1]] as [number, number][], h2 = [[3, 3], [3.5, 3], [3.5, 3.5]] as [number, number][], all = [...sq, ...h1, ...h2];
    const area = fillPolygon(sq, [h1, h2]).reduce((s, [a, b, c]) => s + ((all[b][0] - all[a][0]) * (all[c][1] - all[a][1]) - (all[b][1] - all[a][1]) * (all[c][0] - all[a][0])) / 2, 0); expect(area).toBeCloseTo(16 - 1 - 0.125, 12);
    const L = ms.extrudeSolid(polyline([v(0, 0, 0), v(3, 0, 0), v(3, 1, 0), v(1, 1, 0), v(1, 3, 0), v(0, 3, 0)], true), v(0, 0, 1)); expect(ms.meshVolume(L)).toBeCloseTo(5, 12); expect(ms.meshArea(L)).toBeCloseTo(2 * 5 + 12, 12); expect(() => readSurface(L)).not.toThrow();
  });
  it('cones, revolved bodies and members have the volume of their polygons', () => {
    const k = 96 * Math.sin(2 * Math.PI / 96) / (2 * Math.PI), vol = (m: ms.Mesh) => { const s = readSurface(m); return s.volume / s.scale ** 3; };
    expect(vol(cone(at(0, 0, 0), 1, 0.5, 2, 96)) / (k * Math.PI * 2 / 3 * 1.75)).toBeCloseTo(1, 10); expect(vol(cone(at(0, 0, 0), 0, 1, 2, 96)) / (k * Math.PI * 2 / 3)).toBeCloseTo(1, 10);
    const ring = [v(1, 0, 0), v(2, 0, 0), v(2, 0, 1), v(1, 0, 1)]; for (const [a, f] of [[2 * Math.PI, 1], [Math.PI, 0.5], [-Math.PI / 2, 0.25]]) expect(vol(revolveSolid(ring, v(), v(0, 0, 1), a, 96)) / (k * 3 * Math.PI * f)).toBeCloseTo(1, 10);
    for (const s of [secI(0.3, 0.15, 0.0071, 0.0107), secRectHollow(0.1, 0.2, 0.01)]) expect(vol(prism(s.shape!.outer, s.shape!.inner ? [s.shape!.inner] : [], v(), v(2, 0, 0), v(0, 1, 0), v(0, 0, 1))) / (2 * s.A)).toBeCloseTo(1, 10);
  });
});

describe('automatic mesh of solids', () => {
  const bodies: [string, () => Promise<ms.Mesh>, number, number][] = [
    ['a block', async () => box(0, 0, 0, 0.3, 0.2, 0.1), 0.03, 0.006],
    ['a cylinder', async () => cylinder(0, 0, 0, 0.1, 0.3), 0.03, 96 * Math.sin(2 * Math.PI / 96) / 2 * 0.01 * 0.3],
    ['a plate with a hole', async () => cut(box(0, 0, 0, 0.3, 0.2, 0.02), cylinder(0.15, 0.1, -0.05, 0.03, 0.2)), 0.02, 0.0012 - 96 * Math.sin(2 * Math.PI / 96) / 2 * 0.0009 * 0.02],
    ['a block with a hollow ball inside', async () => cut(box(0, 0, 0, 0.2, 0.2, 0.2), ms.meshSphere(v(0.1, 0.1, 0.1), 0.04, 64, 32)), 0.04, 0.008 - ms.meshVolume(ms.meshSphere(v(), 0.04, 64, 32))],
    ['an angle', async () => join(box(0, 0, 0, 0.02, 0.15, 0.2), box(0, 0, 0, 0.15, 0.15, 0.02)), 0.02, 0.15 * (0.02 * 0.2 + 0.13 * 0.02)],
  ];
  for (const [name, make, h, V] of bodies) it(`${name}: sound, with no angle under 15°, the right volume, and the same every time`, async () => {
    const b = await make(), g = mesh(b, h); sound(g, V); expect(g.report.minAngle).toBeGreaterThan(15); expect(g.report.maxAspect).toBeLessThan(8); expect(mesh(b, h).X).toEqual(g.X);
    const t = mesh(b, h, { order: 4 }); expect(t.report.elements).toBe(g.report.elements); expect(t.E.length).toBe(4 * g.report.elements);
  });
  it('flat faces, sharp edges and corners are kept exactly, also on a turned body', async () => {
    const flat = (g: SolidMesh, n: number[], d: number) => { let c = 0; for (let i = 0; i < g.X.length; i += 3) if (Math.abs(n[0] * g.X[i] + n[1] * g.X[i + 1] + n[2] * g.X[i + 2] - d) < 1e-12) c++; return c; };
    const b = box(0.1, -0.2, 0.3, 0.3, 0.2, 0.1), g = mesh(b, 0.05); for (const [n, d] of [[[1, 0, 0], 0.1], [[1, 0, 0], 0.4], [[0, 1, 0], 0], [[0, 0, 1], 0.4]] as [number[], number][]) expect(flat(g, n, d)).toBeGreaterThan(20);
    for (const c of [[0.1, -0.2, 0.3], [0.4, 0, 0.4]]) { let m = Infinity; for (let i = 0; i < g.X.length; i += 3) m = Math.min(m, Math.hypot(g.X[i] - c[0], g.X[i + 1] - c[1], g.X[i + 2] - c[2])); expect(m).toBeLessThan(1e-13); }
    // No node outside the block, and as many on its skin in the turned position.
    for (let i = 0; i < g.X.length; i += 3) { expect(g.X[i]).toBeGreaterThan(0.1 - 1e-13); expect(g.X[i]).toBeLessThan(0.4 + 1e-13); }
    const R = xRotate(v(), v(1, 2, 3), 0.7), t = mesh(ms.xformMesh(b, R), 0.05); expect(t.report.flatFaces).toBe(6); expect(Math.abs(t.report.volumeError)).toBeLessThan(1e-12);
  });
  it('midside nodes lie on curved faces: the volume of a ball is right to a few parts in 10,000', () => {
    const b = ms.meshSphere(v(), 0.1, 192, 96), g = mesh(b, 0.04), e4 = mesh(b, 0.04, { order: 4 }); expect(Math.abs(g.report.volume / (4 / 3 * Math.PI * 1e-3) - 1)).toBeLessThan(1e-3); expect(e4.report.volumeError).toBeLessThan(-0.01);
    let far = 0; for (let i = 0; i < g.X.length; i += 3) far = Math.max(far, Math.hypot(g.X[i], g.X[i + 1], g.X[i + 2])); expect(far).toBeLessThan(0.1 + 1e-12);
  });
  it('thin parts get the elements asked for through their thickness, or the mesh says so', async () => {
    const b = box(0, 0, 0, 0.3, 0.2, 0.01), two = mesh(b, 0.05, { through: 2 }); expect(two.report.through).toBe(2); expect(two.report.warnings).toEqual([]); const inner = new Set<number>(); for (let i = 2; i < two.X.length; i += 3) inner.add(Math.round(two.X[i] * 1e5)); expect(inner.size).toBeGreaterThan(5);
    const few = mesh(b, 0.05, { through: 2, most: 8000 }); expect(few.report.warnings.join()).toMatch(/one element through the thickness/); expect(few.report.elements).toBeLessThan(8000);
  });
  it('places can have a size of their own', () => { const b = box(0, 0, 0, 0.3, 0.2, 0.1), a = mesh(b, 0.05), g = mesh(b, 0.05, { local: [{ p: [0, 0, 0], h: 0.008, r: 0.02 }] }); expect(g.report.elements).toBeGreaterThan(1.5 * a.report.elements); let near = 0; for (let i = 0; i < g.X.length; i += 3) if (Math.hypot(g.X[i], g.X[i + 1], g.X[i + 2]) < 0.02) near++; expect(near).toBeGreaterThan(50); });
  it('without a size, one is chosen for about 9,000 elements', () => { const g = mesh(box(0, 0, 0, 3, 2, 1), 0); expect(g.report.elements).toBeGreaterThan(4500); expect(g.report.elements).toBeLessThan(16000); });
});

describe('surfaces with faults', () => {
  const b = box(0, 0, 0, 0.3, 0.2, 0.1), fails = (m: ms.Mesh, re: RegExp) => { let e: unknown; try { mesh(m, 0.05); } catch (x) { e = x; } expect(e).toBeInstanceOf(MeshError); expect((e as Error).message).toMatch(re); return (e as MeshError).problem; };
  it('loose corners, turned faces and triangles without an area are repaired', () => {
    const soup = ms.joinMeshes(ms.explodeMesh(ms.triangulate(b))), turned = { ...b, f: b.f.map((f, i) => (i % 2 ? [...f].reverse() : f)) };
    expect(mesh(soup, 0.05).report.repairs.join()).toMatch(/joined/); expect(mesh(turned, 0.05).report.repairs.join()).toMatch(/turned around/); expect(mesh({ ...b, f: b.f.map(f => [...f].reverse()) }, 0.05).report.volume).toBeCloseTo(0.006, 12);
    // A vertex on an edge that one side does not know: a triangle without an area fills the gap.
    const t = ms.triangulate(b), P = [...t.v, 0.15, 0, 0], n = P.length / 3 - 1, f = t.f.map(q => [...q]), i = f.findIndex(q => q.includes(0) && q.includes(1)), q = f[i], k = q.findIndex((x, j) => (x === 0 && q[(j + 1) % 3] === 1) || (x === 1 && q[(j + 1) % 3] === 0)), [x, y, z] = [q[k], q[(k + 1) % 3], q[(k + 2) % 3]]; f.splice(i, 1, [x, n, z], [n, y, z], [x, y, n]);
    const g = mesh({ k: 'mesh', v: P, f }, 0.05); expect(g.report.repairs.join()).toMatch(/without an area/); expect(g.report.volume).toBeCloseTo(0.006, 12);
  });
  it('an open surface, more than one body, overlaps, one-sided and empty surfaces are refused, with the place', () => {
    expect(fails({ ...b, f: b.f.slice(1) }, /not closed: 4 edges/)!.lines.length).toBe(4);
    expect(fails(ms.joinMeshes([b, box(1, 0, 0, 0.1, 0.1, 0.1)]), /2 separate bodies/)!.points.length).toBe(2);
    fails(ms.joinMeshes([b, box(0.3, 0, 0, 0.1, 0.2, 0.1)]), /More than two faces meet/);
    // A box that goes in and out of itself: its top pushed below its bottom at one corner.
    const t = ms.triangulate(b), twisted = { ...t, v: t.v.map((x, i) => (i === 3 * 6 + 2 ? -0.1 : x)) }; fails(twisted, /cuts through itself/);
    fails({ k: 'mesh', v: b.v.map((x, i) => (i === 4 ? NaN : x)), f: b.f }, /not a number/); fails({ k: 'mesh', v: [0, 0, 0, 1, 0, 0, 0, 1, 0], f: [[0, 1, 2], [0, 2, 1]] }, /no volume|touches/);
    expect(() => meshSolid({ v: b.v, f: b.f, size: NaN, order: 10 })).toThrow(/element size/); expect(() => mesh(b, 0.0005)).toThrow(/A size of about/);
  });
  it('blocks of any shape in any position', () => { const r = rnd(5); for (let i = 0; i < 6; i++) { const m = ms.xformMesh(box(0, 0, 0, 0.1 + r(), 0.1 + r(), 0.1 + r()), xRotate(v(), v(r(), r(), r() + 0.1), 6 * r())), g = mesh(m, 0.2 + 0.2 * r()); expect(g.report.minAngle).toBeGreaterThan(12); expect(Math.abs(g.report.volumeError)).toBeLessThan(1e-10); } });
});
