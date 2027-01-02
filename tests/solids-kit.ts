/** Helpers for the tests of meshed solids: bodies, meshes, supports on planes, and values at points. */
import { meshSolid, MeshRequest, SolidMesh } from '../src/fe/tet/mesher';
import { solidsFromMesh } from '../src/fe/solid-mesh';
import { buildModel, material, Material, SolidPart, FEModel, ElementPart, LoadPart } from '../src/fe/model';
import { support } from '../src/fe/parts';
import { SolidFinder, quantityAt } from '../src/fe/solid-post';
import { runAnalysis } from '../src/fe/analysis';
import type { FEResult } from '../src/fe/system';
import type { SolidQuantity } from '../src/fe/solid';
import type { FaceRule } from '../src/fe/faces';
import * as ms from '../src/geom/mesh';
import { meshBoolean } from '../src/components/geometry';
import { revolveSolid } from '../src/geom/solids';
import { V3, v, WORLD_XY } from '../src/geom/vec';

export const at = (x: number, y: number, z: number) => ({ ...WORLD_XY, o: v(x, y, z) });
export const box = (x: number, y: number, z: number, a: number, b: number, c: number) => ms.meshBox(at(x, y, z), a, b, c);
export const cylinder = (x: number, y: number, z: number, r: number, h: number, n = 96) => ms.meshCylinder(at(x, y, z), r, h, n);
export const cut = (a: ms.Mesh, b: ms.Mesh) => meshBoolean(a, b, 'difference'), keep = (a: ms.Mesh, b: ms.Mesh) => meshBoolean(a, b, 'intersection'), join = (a: ms.Mesh, b: ms.Mesh) => meshBoolean(a, b, 'union');
/** A quarter of a ring with radii a and b and height t. */
export const quarterRing = (a: number, b: number, t: number, n = 192) => revolveSolid([v(a, 0, 0), v(b, 0, 0), v(b, 0, t), v(a, 0, t)], v(), v(0, 0, 1), Math.PI / 2, n);
export const mesh = (m: ms.Mesh, size: number, o: Partial<MeshRequest> = {}): SolidMesh => meshSolid({ v: m.v, f: m.f, size, order: 10, ...o });
export const steel = (nu = 0.3, E = 210e9, fy = 240e6) => material('Test steel', E, nu, 7850, fy, 1.2e-5);
export const points = (els: ElementPart[]): V3[] => [...new Set(els.flatMap(e => (e as SolidPart).pts))];
/** Supports on all nodes for which `on` gives a list of directions. */
export const hold = (els: ElementPart[], on: (p: V3) => string) => points(els).flatMap(p => { const s = on(p); return s ? [support(p, s)] : []; });
export const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
export const symmetric = (p: V3, top?: number) => [near(p.x, 0) ? 'ux' : '', near(p.y, 0) ? 'uy' : '', near(p.z, 0) || (top !== undefined && near(p.z, top)) ? 'uz' : ''].filter(Boolean).join(' ');
export const pressure = (rule: FaceRule, q: number, dir: V3 | null = null): LoadPart => ({ k: 'load', kind: 'face', p: v(), angle: 30, q, dir, projected: false, rule, lc: 'LC1', summary: '' });
export const force = (rule: FaceRule, f: V3, m: V3 = v(), p: V3 | null = null): LoadPart => ({ k: 'load', kind: 'resultant', rule, f, m, at: p, lc: 'LC1', summary: '' });
export const solids = (g: SolidMesh, m: Material, id = 'V') => solidsFromMesh(g, m, id);
export const build = (els: ElementPart[], sup: Parameters<typeof buildModel>[1], loads: LoadPart[], tol = 1e-3): FEModel => buildModel(els, sup, loads, tol);
export const run = (m: FEModel) => runAnalysis(m, { kind: 'static' });
export const value = (r: FEResult, p: number[], q: SolidQuantity, c = 0) => { const h = new SolidFinder(r.model).find(p); if (!h) throw new Error(`No element at ${p.join(', ')}`); return quantityAt(r.model, r.cases[c], h, q); };
export const plane = (o: number[], n: number[]): FaceRule => ({ plane: { o, n } });
export const patch = (p: number[], angle = 30): FaceRule => ({ patch: { p, angle } });
