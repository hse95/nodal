/** Component library: solid elements and staged construction with creep and shrinkage. */
import { P } from '../core/graph';
import type { SolveContext } from '../core/types';
import { C, num, int, pt, vec } from './basic';
import { toMesh } from './geometry';
import { analyze, statsInfo } from './structure';
import { V3, v, add, sub, mul, dot, cross, unit, len } from '../geom/vec';
import * as cv from '../geom/curve';
import * as sf from '../geom/surface';
import * as ms from '../geom/mesh';
import { unitSystem } from '../fe/units';
import * as fm from '../fe/model';
import { solid, solidBox, quadraticTet, facePressure } from '../fe/parts';
import { orientSolid, outerFaces, growFace, faceVectors, faceCorners, solidElementValue, solidNodalValues, solidSlots, SOLID_QUANTITIES, SolidQuantity } from '../fe/solid';
import { ACI209_DEFAULT, CreepLaw, creepFunctions, notionalSize } from '../fe/creep';
import type { FEResult } from '../fe/system';
import type { StageDef } from '../fe/staged';
import * as post from '../fe/post';

const U = (ctx: SolveContext) => unitSystem(ctx.units);
const txt = (n: string, d: string, def?: string, o: any = {}) => P(n, 'text', d, { d: def, ...o });
const bool = (n: string, d: string, def = false, o: any = {}) => P(n, 'boolean', d, { d: def, ...o });
const CONCRETE = fm.MATERIAL_PRESETS['Concrete C30/37'];
const mat = () => P('Material', 'material', 'Material', { d: CONCRETE, nick: 'M' });
const id = (d = 'V') => txt('ID', 'Element ID, used by loads, stages and results', d, { nick: 'Id' });
const elemOut = [P('Elements', 'element', 'Solid elements', { list: true, nick: 'E' })];
const si = (p: V3, ctx: SolveContext): V3 => mul(p, U(ctx).len.f);
const arr = (p: V3): number[] => [p.x, p.y, p.z];
/** Solid with its corners turned to the right order, for meshes made here. */
const turned = (pts: V3[], m: fm.Material, name: string): fm.SolidPart => { const o = orientSolid(pts.map(arr), name).order; return solid(o ? o.map(i => pts[i]) : pts, m, name); };
const counts = (n: number[]) => { const q = n.map(x => Math.max(1, Math.round(x))); if (q.reduce((a, b) => a * b, 1) > 60000) throw new Error('That is more than 60,000 elements, which is too many for the browser. Use fewer divisions.'); return q; };

// ======================================================================= Solid elements
C('fe.solid', 'Solid Elements', 'Solid', 'Structure', 'Solid elements from their corner points, one after the other in one list: 8 points per hexahedron (bottom face around, then the four points above them), 6 per wedge (bottom triangle, then the top one), or 4 per tetrahedron. Hexahedra bend correctly with one or two elements through the thickness. 4-node tetrahedra are much too stiff in bending: turn on Quadratic to add midside nodes. Solids have no rotations: a beam that ends on a solid is hinged there.',
  [P('Points', 'point', 'Corner points of all elements, one element after the other', { list: true, nick: 'P' }), int('Corners', 'Points per element: 8, 6 or 4', 8, { nick: 'n' }), mat(), id(), bool('Quadratic', 'Tetrahedra with 10 nodes (midside nodes are added)', false, { nick: 'Q' })], elemOut,
  ([pts, n, m, name, quad], ctx) => {
    if (![4, 6, 8].includes(n)) throw new Error('Corners must be 8 (hexahedra), 6 (wedges) or 4 (tetrahedra)');
    if (!pts.length || pts.length % n) throw new Error(`The number of points (${pts.length}) is not a multiple of ${n}`);
    const out: fm.SolidPart[] = [];
    for (let i = 0; i < pts.length; i += n) { const c = pts.slice(i, i + n).map((p: V3) => si(p, ctx)); out.push(solid(n === 4 && quad ? quadraticTet(c) : c, m, name)); }
    return [out];
  }, { example: 'Panel with 8 points -> Solid Elements -> Assemble Model' });
C('fe.solid.box', 'Solid Box', 'SBox', 'Structure', 'A block of hexahedra, Nx × Ny × Nz elements. The block runs from the corner point along X, Y and Z by the given size; or give 8 corner points (bottom face around, then the top face) for a block of any shape. Blocks that meet must have matching divisions, so that their nodes coincide.',
  [pt('Corner', 'Corner with the smallest coordinates', v(), { nick: 'P' }), vec('Size', 'Lengths along X, Y and Z', v(1, 1, 1), { u: 'len', nick: 'S' }), int('Nx', 'Elements along X (corner 1 to 2)', 4), int('Ny', 'Elements along Y (corner 2 to 3)', 4), int('Nz', 'Elements along Z (bottom to top)', 4), mat(), id(), P('Corners', 'point', 'Optional: 8 corner points that replace Corner and Size', { list: true, opt: true, nick: '8P' })], elemOut,
  ([o, s, nx, ny, nz, m, name, c8], ctx) => {
    const n = counts([nx, ny, nz]);
    let c: V3[];
    if (c8?.length) { if (c8.length !== 8) throw new Error(`Corners needs 8 points, not ${c8.length}`); c = c8; }
    else { if (!(s.x > 0 && s.y > 0 && s.z > 0)) throw new Error('The size must be positive in X, Y and Z'); c = [0, 1].flatMap(k => [[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, b]) => v(o.x + a * s.x, o.y + b * s.y, o.z + k * s.z))); }
    const els = solidBox(c.map(p => si(p, ctx)), n, m, name);
    return [els.map(e => turned(e.pts, m, name))];
  }, { example: 'Solid Box 2 x 0.4 x 0.6 with 10 x 2 x 4 elements -> Assemble Model' });
/** Faces of a mesh as quads and triangles (larger faces are split into triangles). */
const cells = (m: ms.Mesh): number[][] => m.f.flatMap(f => (f.length <= 4 ? [f] : Array.from({ length: f.length - 2 }, (_, i) => [f[0], f[i + 1], f[i + 2]])));
const between = (f: number[], a: V3[], b: V3[], m: fm.Material, name: string) => turned([...f.map(i => a[i]), ...f.map(i => b[i])], m, name);
C('fe.solid.extrude', 'Extrude Solid', 'SExt', 'Structure', 'Sweeps a mesh or surface into layers of solid elements, along a vector or along a curve: quads become hexahedra, triangles become wedges. Along a curve, the section turns with the direction of the curve if Turn is on.',
  [P('Mesh', 'brep', 'Section to sweep: a mesh, or a surface (divided by Size)', { nick: 'M' }), vec('Direction', 'Extrusion vector', v(0, 0, 1), { u: 'len', nick: 'D' }), int('Layers', 'Number of layers of elements', 4, { nick: 'n' }), mat(), id(), P('Path', 'curve', 'Optional curve to follow instead of the vector; the section stays where it is drawn and its movement follows the curve', { opt: true, nick: 'C' }), bool('Turn', 'Turn the section with the curve', true, { nick: 'T' }), num('Size', 'Target element size for a surface (0 = 4 x 4)', 0, { u: 'len', nick: 'h' })], elemOut,
  ([g, d, n, m, name, path, turn, h], ctx) => {
    let mesh: ms.Mesh;
    if (sf.isSurface(g)) { const [lu, lv] = sf.srfSize(g); mesh = sf.surfaceToMesh(g, h > 0 ? Math.max(1, Math.ceil(lu / h)) : 4, h > 0 ? Math.max(1, Math.ceil(lv / h)) : 4); } else mesh = toMesh(g);
    mesh = ms.weld(mesh, 1e-9);
    const f = cells(mesh); counts([n, f.length, 1]);
    const p0 = ms.meshVertices(mesh), layers: V3[][] = [p0], N = Math.max(1, Math.round(n));
    if (!path) { if (!(len(d) > 0)) throw new Error('The extrusion vector has no length'); for (let k = 1; k <= N; k++) layers.push(p0.map(p => add(p, mul(d, k / N)))); }
    else {
      // Rotation from each tangent to the next about their common normal (no twist).
      let c0 = cv.curvePoint(path, 0), t0 = cv.curveTangent(path, 0), cur = p0;
      for (let k = 1; k <= N; k++) {
        const c1 = cv.curvePoint(path, k / N), t1 = cv.curveTangent(path, k / N), ax = cross(t0, t1), s = len(ax), cs = dot(t0, t1), a = s > 1e-12 ? mul(ax, 1 / s) : null;
        cur = cur.map(p => { let q = sub(p, c0); if (turn && a) q = add(add(mul(q, cs), mul(cross(a, q), s)), mul(a, dot(a, q) * (1 - cs))); return add(c1, q); });
        layers.push(cur); c0 = c1; t0 = t1;
      }
    }
    const L = layers.map(l => l.map(p => si(p, ctx)));
    return [L.slice(1).flatMap((b, k) => f.map(q => between(q, L[k], b, m, name)))];
  }, { example: 'Plane Surface -> Extrude Solid (0, 0, 3) in 6 layers -> Assemble Model' });
C('fe.solid.loft', 'Loft Solid', 'SLoft', 'Structure', 'Solid elements between two meshes that have the same faces in the same order, with a number of layers in between: a tapered block, a haunch, a shell with thickness.',
  [P('Start', 'mesh', 'First mesh', { nick: 'A' }), P('End', 'mesh', 'Second mesh, with the same faces', { nick: 'B' }), int('Layers', 'Number of layers of elements', 2, { nick: 'n' }), mat(), id()], elemOut,
  ([a, b, n, m, name], ctx) => {
    if (a.v.length !== b.v.length || JSON.stringify(a.f) !== JSON.stringify(b.f)) throw new Error('The two meshes must have the same number of vertices and the same faces. Make the second one by moving or deforming the first.');
    const f = cells(a), N = counts([n, f.length, 1])[0], pa = ms.meshVertices(a).map(p => si(p, ctx)), pb = ms.meshVertices(b).map(p => si(p, ctx)), at = (k: number) => pa.map((p, i) => add(mul(p, 1 - k / N), mul(pb[i], k / N)));
    return [Array.from({ length: N }, (_, k) => { const x = at(k), y = at(k + 1); return f.map(q => between(q, x, y, m, name)); }).flat()];
  }, { example: 'Mesh and the same mesh moved up -> Loft Solid' });
/** Solid parts on one node numbering, for finding faces before the model is assembled. */
function faceOf(els: fm.ElementPart[], p: V3, angle: number, tol: number) {
  const parts = els.filter((e): e is fm.SolidPart => e?.kind === 'solid');
  if (!parts.length) throw new Error('Connect solid elements');
  const merger = new fm.NodeMerger(tol), n = parts.map(e => { const o = orientSolid(e.pts.map(arr), e.id).order; return { n: (o ? o.map(i => e.pts[i]) : e.pts).map(q => merger.find(q, true)) }; });
  return { coords: merger.coords, faces: growFace(merger.coords, outerFaces(n), arr(p), angle) };
}
C('fe.solid.face', 'Solid Face', 'SFace', 'Structure', 'The nodes on a face of a solid body. It is the outer face nearest to a point, with everything that continues it until the surface turns by more than the angle. Connect the points to Support to hold the face.',
  [P('Elements', 'element', 'All solid elements of the body', { list: true, nick: 'E' }), pt('Point', 'A point on or near the face', null, { nick: 'P' }), num('Angle', 'Largest change of direction between neighboring element faces that still counts as the same face, in degrees', 30, { nick: 'α' })],
  [P('Points', 'point', 'Nodes on the face', { list: true, nick: 'P' }), P('Mesh', 'mesh', 'The face as a mesh', { nick: 'M' }), num('Area', 'Area of the face', undefined, { nick: 'A' })],
  ([els, p, a], ctx) => {
    const f = U(ctx).len.f, r = faceOf(els, si(p, ctx), a, 1e-4), used = [...new Set(r.faces.flatMap(q => q.n))], at = new Map(used.map((n, i) => [n, i])), X = (n: number) => v(r.coords[3 * n] / f, r.coords[3 * n + 1] / f, r.coords[3 * n + 2] / f), pts = used.map(X);
    let area = 0; for (const q of r.faces) for (const x of faceVectors(q.n.map(n => arr(X(n)))).area) area += x;
    return [pts, ms.meshFromPointsFaces(pts, r.faces.map(q => faceCorners(q.n).map(n => at.get(n)!))), area];
  }, { example: 'Solid Box -> Solid Face at (0, 0.5, 0.5) -> Support "ux uy uz"' });
C('fe.solid.load', 'Solid Face Load', 'SLoad', 'Structure', 'Pressure on a face of a solid body. It is the outer face nearest to the point, with everything that continues it until the surface turns by more than the angle. Positive pushes into the solid. With a direction the load acts along that vector instead, per unit surface area or (Projected) per unit area seen along the direction; use it for a shear or a hanging load.',
  [pt('Point', 'A point on or near the loaded face', null, { nick: 'P' }), num('Pressure', 'Load per unit area', 5, { u: 'pressure', nick: 'p' }), P('Direction', 'vector', 'Optional load direction (empty = into the surface)', { opt: true, nick: 'D' }), bool('Projected', 'Measure the area perpendicular to the direction', false, { nick: 'Pr' }), num('Angle', 'Largest change of direction between neighboring element faces that still counts as the same face, in degrees', 30, { nick: 'α' }), txt('Case', 'Name of the load case', 'LC1', { nick: 'LC' })], [P('Load', 'load', 'The load', { nick: 'L' })],
  ([p, q, d, pr, a, c], ctx) => { if (d && !(len(d) > 0)) throw new Error('The direction has no length'); return [facePressure(si(p, ctx), q * U(ctx).pressure.f, { dir: d ? unit(d) : null, projected: pr, angle: a, lc: c })]; }, { example: 'Solid Face Load of 50 at the middle of the top face' });
C('fe.res.solid', 'Solid Results', 'SRes', 'Structure', 'Stresses of solid elements in global axes: one value per element (its mean stress) and one per node (extrapolated from the inside of the elements and averaged over the elements of one material that meet there). Quantity: vonMises, s1, s2, s3 (principal, largest first), sxx, syy, szz, sxy, syz, szx, disp, ux, uy or uz. Tension is positive. Stresses at a sharp inner corner or at a point load grow without limit as the mesh is refined.',
  [P('Result', 'result', 'Analysis result', { nick: 'R' }), txt('Case', 'Load case or combination name (empty = first)', '', { opt: true, nick: 'LC' }), txt('Quantity', 'What to read', 'vonMises', { nick: 'Q' })],
  [P('Values', 'number', 'Value in each solid element', { list: true, nick: 'V' }), P('Centers', 'point', 'Element centers', { list: true, nick: 'C' }), P('Nodal', 'number', 'Value at each node of the solids', { list: true, nick: 'N' }), P('Nodes', 'point', 'Node positions, in the same order', { list: true, nick: 'P' }), num('Max', 'Largest nodal value'), num('Min', 'Smallest nodal value')],
  ([r, c, q], ctx) => {
    const u = U(ctx), res = r as FEResult, m = res.model, ci = post.caseIndex(res, c), cr = res.cases[ci], key = String(q).trim() as SolidQuantity;
    if (!m.solids?.length) throw new Error('The model has no solid elements');
    if (!(key in SOLID_QUANTITIES)) throw new Error(`Quantity must be one of ${Object.keys(SOLID_QUANTITIES).join(', ')}`);
    if (!cr) throw new Error('This result has no load cases');
    if (res.kind === 'spectrum' && ci === 0 && ['vonMises', 's1', 's2', 's3'].includes(key)) throw new Error('Principal and von Mises stresses cannot be made from the combined values of a response spectrum analysis. Read the stress components, or pick one mode as the case.');
    const f = ['disp', 'ux', 'uy', 'uz'].includes(key) ? u.dim.f : u.stress.f, on = res.staged?.cases[ci].solids, sl = solidSlots(m), used = new Uint8Array(sl.count);
    const el = m.solids.map((_, e) => e).filter(e => !on || on[e]); if (!el.length) throw new Error('No solid element is in place at this stage');
    for (const e of el) for (const s of sl.el[e]) used[s] = 1;
    const all = solidNodalValues(m, cr, key), keep = Array.from(used.keys()).filter(i => used[i]), nodal = keep.map(i => all[i] / f), P3 = (n: number) => mul(fm.nodeXYZ(m, n), 1 / u.len.f);
    return [el.map(e => solidElementValue(m, cr, e, key) / f), el.map(e => { const n = m.solids![e].n; return mul(n.reduce((a, i) => add(a, P3(i)), v()), 1 / n.length); }), nodal, keep.map(i => P3(sl.node[i])), nodal.reduce((a, b) => Math.max(a, b), -Infinity), nodal.reduce((a, b) => Math.min(a, b), Infinity)];
  }, { noPreview: true, example: 'Linear Static -> Solid Results "s1" -> largest tension' });

// ======================================================================= Creep and shrinkage
const matIn = P('Material', 'material', 'Concrete, with its modulus at 28 days', { d: CONCRETE, nick: 'M' }), matOut = [P('Material', 'material', 'The same material with creep and shrinkage', { nick: 'M' })];
const rh = () => num('Humidity', 'Relative humidity of the air in %', 70, { nick: 'RH' }), size = () => num('Notional Size', 'h0 = 2 A/u, twice the volume to surface ratio (0 = from the section of each member)', 0, { u: 'dim', nick: 'h0' }), dry = (d: number) => num('Curing', 'Age at which curing ends and drying starts, in days', d, { nick: 'ts' });
const withCreep = (m: fm.Material, creep: CreepLaw): fm.Material => { if (creep.t !== 'rate' && !(creep.RH >= 20 && creep.RH <= 100)) throw new Error('The humidity must be between 20 and 100 %'); if (creep.t !== 'rate' && (creep.h0 < 0 || creep.ts < 0)) throw new Error('The notional size and the curing time must not be negative'); return { ...m, name: m.name, creep }; };
C('fe.creep.aci209', 'Concrete Creep ACI 209', 'Cr209', 'Structure', 'Gives a concrete creep, shrinkage and a modulus that grows with age, by ACI 209R-92. The modulus of the material is taken at 28 days. Used by Staged Construction for line elements only; all other analyses ignore it. Average values for normal conditions: real concrete scatters by 20 to 30 % or more.',
  [matIn, rh(), size(), dry(7), num('Slump', 'Slump', 70, { u: 'dim', nick: 's' }), num('Fines', 'Fine aggregate in % of all aggregate', 50, { nick: 'ψ' }), num('Air', 'Air content in %', 6, { nick: 'α' }), num('Cement', 'Cement content', 400, { u: 'density', nick: 'c' }), bool('Type III', 'High early strength cement (off = Type I)', false, { nick: 'III' }), bool('Steam', 'Steam cured (off = moist cured)', false, { nick: 'St' })], matOut,
  ([m, h, h0, ts, s, f, a, c, t3, st], ctx) => { const u = U(ctx); return [withCreep(m, { ...ACI209_DEFAULT, RH: h, h0: h0 * u.dim.f, ts, slump: s * u.dim.f, fine: f, air: a, cement: c * u.density.f, type3: t3, steam: st })]; }, { noPreview: true, example: 'Material -> Concrete Creep ACI 209 -> Beam -> Assemble Model -> Staged Construction' });
C('fe.creep.ec2', 'Concrete Creep EN 1992', 'CrEC2', 'Structure', 'Gives a concrete creep, shrinkage and a modulus that grows with age, by EN 1992-1-1:2004 (sections 3.1.3, 3.1.4 and Annex B). The modulus of the material is the secant modulus at 28 days. Used by Staged Construction for line elements only; all other analyses ignore it. The code gives a scatter of about 20 % for creep and 30 % for shrinkage.',
  [matIn, rh(), size(), dry(7), txt('Cement', 'Cement class: S (slow), N (normal) or R (rapid)', 'N', { nick: 'cl' }), num('Mean Strength', 'Mean cylinder strength at 28 days (0 = strength of the material + 8 MPa)', 0, { u: 'stress', nick: 'fcm' })], matOut,
  ([m, h, h0, ts, c, fcm], ctx) => { const u = U(ctx), cls = String(c).trim().toUpperCase(); if (!['S', 'N', 'R'].includes(cls)) throw new Error('The cement class must be S, N or R'); if (!(fcm > 0) && !(m.fy > 0)) throw new Error('Give the mean strength, or a material with a strength'); return [withCreep(m, { t: 'ec2', RH: h, h0: h0 * u.dim.f, ts, cls: cls as 'S' | 'N' | 'R', fcm: fcm * u.stress.f })]; }, { noPreview: true, example: 'Concrete C30/37 -> Concrete Creep EN 1992 -> Beam' });
C('fe.creep.rate', 'Rate Of Creep', 'CrRate', 'Structure', 'The simplest creep law, for comparison with hand calculations: the rate of creep is the same for all stresses whatever their age (Dischinger 1937), φ(t) = φ∞ (1 − exp(−t/τ)), with a constant modulus and shrinkage that follows the same curve. It underestimates creep under late loads and is not a code model.',
  [matIn, num('Creep', 'Final creep coefficient φ∞', 2.5, { nick: 'φ' }), num('Time', 'Time constant τ in days', 200, { nick: 'τ' }), num('Shrinkage', 'Final shrinkage strain (0.0003 = 0.3 mm/m)', 0, { nick: 'εs' })], matOut,
  ([m, phi, tau, sh]) => { if (phi < 0 || !(tau > 0)) throw new Error('Creep must not be negative and the time constant must be positive'); return [withCreep(m, { t: 'rate', phi, tau, sh })]; }, { noPreview: true, example: 'Two spans made continuous: M = M₀ (1 − e^−φ)' });
C('fe.creep.curve', 'Creep Curve', 'CrCv', 'Structure', 'What a creep law predicts for a member: creep coefficient, strain per unit stress, shrinkage and modulus at the given ages, for a load put on at one age. Compare it with test data or a worked example.',
  [P('Material', 'material', 'Material with creep', { nick: 'M' }), P('Section', 'section', 'Section, for the notional size', { opt: true, nick: 'S' }), num('Loading Age', 'Age of the concrete when it is loaded, in days', 28, { nick: 't0' }), P('Ages', 'number', 'Ages in days', { list: true, d: [28, 60, 90, 180, 365, 1000, 3650, 18250], nick: 't' })],
  [P('Creep', 'number', 'Creep strain divided by the elastic strain of 28-day-old concrete', { list: true, nick: 'φ' }), P('Compliance', 'number', 'Total strain per unit stress, times the modulus at 28 days', { list: true, nick: 'EJ' }), P('Shrinkage', 'number', 'Free shrinkage strain (positive = shortening)', { list: true, nick: 'εs' }), P('Modulus', 'number', 'Modulus of elasticity', { list: true, u: 'stress', nick: 'E' }), num('Size', 'Notional size used', undefined, { u: 'dim', nick: 'h0' })],
  ([m, s, t0, ts], ctx) => {
    const law = (m as fm.Material).creep; if (!law) throw new Error('The material has no creep. Pass it through one of the Concrete Creep components.');
    if (law.t !== 'rate' && !(law.h0 > 0) && !s) throw new Error('Connect a section, or give the notional size on the creep component');
    if (!(t0 > 0) || ts.some((t: number) => !(t > 0))) throw new Error('Ages must be positive');
    const u = U(ctx), f = creepFunctions(law, m, s ?? fm.secRect(1, 1)), J = ts.map((t: number) => (t < t0 ? 0 : f.J(t, t0)));
    return [J.map((x: number) => (x ? x - f.J(t0, t0) : 0)), J, ts.map((t: number) => f.shrink(t)), ts.map((t: number) => f.E(t) * m.E / u.stress.f), (law.t !== 'rate' && law.h0 > 0 ? law.h0 : s ? notionalSize(s) : 0) / u.dim.f];
  }, { noPreview: true, example: 'Concrete Creep EN 1992 + Section -> Creep Curve -> Panel' });

// ======================================================================= Staged construction
const list = (n: string, d: string, o: any = {}) => P(n, 'text', d, { list: true, opt: true, ...o });
const clean = (l: unknown[] | undefined) => (l ?? []).flatMap(x => String(x).split(/[,;\n]/)).map(x => x.trim()).filter(Boolean);
C('fe.stage', 'Construction Stage', 'Stage', 'Structure', 'One stage of a Staged Construction analysis. At its start, elements are placed or taken away by their IDs (S1* stands for every ID that begins with S1), supports are set or removed, and load cases are put on or taken off; then the stage lasts for a number of days. New elements are free of stress when they are placed. A load case stays on until it is taken off, and self-weight acts on new elements as soon as they are in place. Supports that no stage names act as soon as something stands on them.',
  [txt('Name', 'Name of the stage', 'Stage', { nick: 'N' }), num('Days', 'Length of the stage in days (0 = the changes only)', 0, { nick: 'd' }), list('Add', 'IDs of the elements placed at the start of the stage', { nick: '+E' }), list('Remove', 'IDs of elements taken away', { nick: '−E' }), list('Loads', 'Load cases or combinations put on, with an optional factor: "DL" or "0.5 LL"', { nick: '+L' }), list('Loads Off', 'Load cases taken off', { nick: '−L' }), P('Supports On', 'point', 'Points of supports that act from this stage on (temporary props, later bearings)', { list: true, opt: true, nick: '+S' }), P('Supports Off', 'point', 'Points of supports that are removed', { list: true, opt: true, nick: '−S' }), num('Age', 'Age of the concrete placed in this stage, in days', 7, { nick: 't0' })],
  [P('Stage', 'any', 'The stage', { nick: 'S' })],
  ([n, d, a, r, l, lo, so, sx, age], ctx) => {
    if (!(d >= 0)) throw new Error('The length of the stage must not be negative');
    if (!(age > 0)) throw new Error('The age of the concrete must be positive');
    const s: StageDef = { name: String(n), days: d, add: clean(a), remove: clean(r), loads: clean(l).map(x => ({ name: x, factor: 1 })), unload: clean(lo), supAdd: (so ?? []).map((p: V3) => arr(si(p, ctx))), supRemove: (sx ?? []).map((p: V3) => arr(si(p, ctx))), age };
    const what = [s.add.length ? `+ ${s.add.join(', ')}` : '', s.remove.length ? `− ${s.remove.join(', ')}` : '', s.loads.length ? `loads ${s.loads.map(x => x.name).join(', ')}` : '', s.unload.length ? `loads off ${s.unload.join(', ')}` : ''].filter(Boolean).join('; ');
    return [{ k: 'stage', stage: s, summary: `Stage "${s.name}", ${d} days${what ? `: ${what}` : ''}` }];
  }, { noPreview: true, example: 'Stage "Spans" adds A, B with load DL for 28 days; Stage "Joint" adds J' });
C('fe.staged', 'Staged Construction', 'Staged', 'Structure', 'Builds a model stage by stage and follows its displacements, forces and reactions through time. New elements are placed free of stress on the deformed structure, and what is taken away hands its forces to the rest. Line elements of a material with creep properties creep and shrink (linear viscoelasticity over the whole load history, uncracked sections); steel, springs, shells and solids stay elastic. Prestress and relaxation of steel are not included. Step through the result in the Result View, or turn on Animate.',
  [P('Model', 'model', 'The complete model: all elements, supports and loads of all stages', { nick: 'M' }), P('Stages', 'any', 'Construction stages in order', { list: true, nick: 'S' }), pt('Monitor', 'Optional node whose displacement is recorded through time', null, { opt: true, nick: 'Mon' }), txt('Direction', 'Which displacement to record: ux, uy, uz, rx, ry or rz', 'uz', { nick: 'Dir' }), bool('Creep', 'Include creep and the growth of the modulus', true, { nick: 'Cr' }), bool('Shrinkage', 'Include shrinkage', true, { nick: 'Sh' }), bool('P-Delta', 'Equilibrium on the deformed structure for line elements (second order)', false, { nick: 'PΔ' }), bool('Tangent', 'New nodes start on the tangent of the deformed structure (off = at their drawn position). This changes the displacements, not the forces', false, { nick: 'Tan' }), int('Snapshots', 'Results stored inside each stage, besides its start and end', 2, { nick: 'n' }), int('Steps', 'Time steps per factor of ten in time', 12, { nick: 'k' })],
  [P('Result', 'result', 'Analysis result', { nick: 'R' }), P('Cases', 'text', 'Names of the stored moments, for the Case input of the result components', { list: true, nick: 'C' }), P('Days', 'number', 'Day of every time step', { list: true, nick: 't' }), P('Displacement', 'number', 'Monitored displacement at every time step (length units, or radians for a rotation)', { list: true, nick: 'u' }), txt('Info', 'Solver statistics and messages', undefined, { list: true, nick: 'i' })],
  async ([m, st, mon, dir, cr, sh, pd, tan, shots, steps], ctx) => {
    const u = U(ctx), stages = (st as any[]).map(x => { if (x?.k !== 'stage') throw new Error('Connect Construction Stage components to Stages'); return x.stage as StageDef; });
    const d = ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'].indexOf(String(dir || 'uz').trim().toLowerCase());
    if (mon && d < 0) throw new Error('Direction must be one of ux, uy, uz, rx, ry, rz');
    const r = await analyze(m, { kind: 'staged', stages, monitor: mon ? { node: post.nearestNode(m, si(mon, ctx)), dof: d } : undefined, creep: cr, shrinkage: sh, pDelta: pd, tangent: tan, snapshots: Math.max(0, shots), stepsPerDecade: Math.max(2, steps) }, ctx), s = r.staged!;
    return [r, r.cases.map(c => c.name), s.days, mon ? s.monitor.map(x => (d < 3 ? x / u.dim.f : x)) : [], [r.summary, ...s.stages.map((x, i) => `Stage ${i + 1} "${x.name}": day ${+x.start.toPrecision(5)} to ${+(x.start + x.days).toPrecision(5)}`), ...statsInfo(r).slice(1)]];
  }, { example: 'Assemble Model + Construction Stages -> Staged Construction -> Result View' });
