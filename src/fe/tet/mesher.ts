/**
 * Tetrahedra that fill a closed surface.
 *
 *  1. The surface is checked and divided into faces, sharp edges and corners (surface.ts).
 *  2. A target size is set from the size asked for, the curvature and the thickness (sizing.ts).
 *  3. The surface gets new triangles of that size; sharp edges and flat faces keep their shape (remesh.ts).
 *  4. The vertices are joined by Delaunay tetrahedra (delaunay3.ts). Triangles of the surface that are not among their
 *     faces are divided until all are (conforming Delaunay triangulation: J. R. Shewchuk, "Tetrahedral mesh generation
 *     by Delaunay refinement", 14th Symp. Comput. Geometry, 1998). The surface then separates inside from outside.
 *  5. Points of a body-centered cubic lattice are added inside, in cubes that follow the target size (the lattice of
 *     F. Labelle and J. R. Shewchuk, "Isosurface stuffing", ACM Trans. Graph. 26(3), 2007, whose tetrahedra are good).
 *  6. Flat tetrahedra are improved (improve.ts).
 *  7. Midside nodes are put on the surface itself, and taken back where an element would fold over (test by the Bézier
 *     coefficients of its Jacobian: A. Johnen, J.-F. Remacle and C. Geuzaine, "Geometrical validity of curvilinear finite
 *     elements", J. Comput. Phys. 233, 2013).
 *
 * The same input always gives the same mesh.
 */
import { Delaunay3, TFACE } from './delaunay3';
import { readSurface, SurfaceError, Surface } from './surface';
import { sizeField, SizeField } from './sizing';
import { SurfaceMesh, TooManyError, key2 } from './remesh';
import { TetMesh } from './improve';
import { TriTree } from './bvh';
import { zeros, invert } from '../beam';
import { solidShape } from '../solid';

export interface MeshRequest {
  v: number[]; f: number[][];
  /** Edge length of the elements; 0 = chosen from the shape, for about `aim` elements. */
  size: number;
  /** Nodes per element: 10 or 4. */
  order: 4 | 10;
  /** Edge length on curved faces; 0 = from the curvature. */
  curved?: number;
  /** Elements around a full circle when the size comes from the curvature (default 20). */
  around?: number;
  /** Elements through the thickness of thin parts (default 2). */
  through?: number;
  /** Edges that turn by more than this angle in degrees are sharp (default 30). */
  angle?: number;
  /** Places with a size of their own: point, size, radius. */
  local?: { p: number[]; h: number; r: number }[];
  aim?: number; most?: number;
}
export interface MeshReport {
  nodes: number; elements: number; size: number; volume: number; surfaceVolume: number; /** Of the straight or curved elements, relative. */ volumeError: number;
  minAngle: number; maxAngle: number; /** Longest edge over the smallest height, 1 for a regular tetrahedron: mean and largest. */ meanAspect: number; maxAspect: number;
  /** Elements by their smallest angle between faces: under 5, 10, 20, 30, 40 degrees and above. */ angles: number[];
  /** Least number of elements through the thickness of a thin part, or null. */ through: number | null; straightened: number; faces: number; flatFaces: number; cavities: number;
  repairs: string[]; warnings: string[]; ms: number;
}
/** Nodes (flat), elements (`order` nodes each, corners first) and the report. `edge[i]` is the shortest element edge at the node, in lengths of the model. */
export interface SolidMesh { order: 4 | 10; X: Float64Array; E: Int32Array; report: MeshReport; spacing: number }
export class MeshError extends Error { constructor(text: string, readonly problem?: SurfaceError['problem']) { super(text); } }

export const MOST_ELEMENTS = 150000;
const DEFAULT_MOST = 60000;
/** Mean volume of an element for a target size h, as a share of h³ (measured on the meshes made here). */
const SHARE = 0.105;

export function meshSolid(r: MeshRequest, cancelled: () => boolean = () => false): SolidMesh {
  // Where faces nearly touch, another size can succeed: two more are tried before the body is refused.
  for (let k = 0; ; k++) try { const m = fill(r, [1, 0.8, 0.62][k], cancelled); if (k) m.report.warnings.push(`Faces that meet at a very small angle made the first mesh fail; this one has elements ${[1, 0.8, 0.62][k]} times as large.`); return m; } catch (e) { if (!(e instanceof SharpError) || k === 2) throw e; }
}
/** The mesh could not be fitted to faces that meet at a very small angle. */
class SharpError extends MeshError {}
function fill(r: MeshRequest, part: number, cancelled: () => boolean): SolidMesh {
  const t0 = performance.now(), warnings: string[] = [], most = Math.min(MOST_ELEMENTS, r.most ?? DEFAULT_MOST), around = Math.max(6, Math.min(72, r.around ?? 20)), check = () => { if (cancelled()) throw new Error('Cancelled'); };
  for (const [n, x] of Object.entries({ 'element size': r.size, 'size on curved faces': r.curved ?? 0, 'number of elements through the thickness': r.through ?? 2, 'angle of sharp edges': r.angle ?? 30 })) if (!Number.isFinite(x) || x < 0) throw new MeshError(`The ${n} must be a number that is not negative.`);
  for (const l of r.local ?? []) if (![...l.p, l.h, l.r].every(Number.isFinite) || !(l.h > 0)) throw new MeshError('A local size needs a point and a positive size.');
  let S: Surface; try { S = readSurface(r, r.angle ?? 30); } catch (e) { if (e instanceof SurfaceError) throw new MeshError(e.message, e.problem); throw e; }
  check();
  const k = S.scale; let through = Math.max(1, Math.round(r.through ?? 2));
  const local = (r.local ?? []).map(l => ({ p: l.p.map((x, d) => (x - S.center[d]) * k + 1.5), h: l.h * k, r: l.r * k }));
  /** Grows when small details alone would need too many elements. */
  let coarse = 1;
  const make = (h: number) => sizeField(S, { size: h, around, through, smallest: r.size > 0 ? Math.min(h / 25, S.size / 400) * coarse : S.size / 400 * coarse, slope: 0.35, curved: r.curved ? r.curved * k : undefined, local });
  const inside = samples(S), estimate = (f: SizeField) => { let s = 0; for (const p of inside.pts) s += 1 / f.at(p[0], p[1], p[2]) ** 3; return inside.pts.length ? s / inside.pts.length * S.volume / SHARE * (through < 1 ? 1.45 : 1) : 0; };
  const asked = through, name = (x: number) => x.toLocaleString('en', { maximumSignificantDigits: 2 });
  let h = r.size * k * part, F = make(h > 0 ? h : 0.1 * S.size), n = estimate(F.field), first = n;
  // Walls that are thin for their length: fewer elements through them when there would be too many, at last elements twice as long as the wall is thick.
  const thinner = (limit: number, redo: () => void) => { first = n; while (n > limit && through > 0.5) { through = through > 1 ? 1 : 0.5; redo(); } };
  if (!(h > 0)) {
    // Automatic: the largest size that gives about the wanted number of elements.
    const aim = (r.aim ?? 9000) / part ** 3, search = () => { let lo = 0.004 * S.size, hi = 0.2 * S.size; for (let i = 0; i < 8; i++) { h = Math.sqrt(lo * hi); F = make(h); n = estimate(F.field); if (n > aim) lo = h; else hi = h; } };
    search(); thinner(1.6 * aim, search); while (n > 2.5 * aim && coarse < 16) { coarse *= 2; search(); }
  } else { if (h > S.size) h = S.size; const redo = () => { F = make(h); n = estimate(F.field); }; thinner(most, redo); while (n > most && coarse < 16 && F.clipped) { coarse *= 2; redo(); } }
  if (n > most) { const need = h / k; throw new MeshError(`An element size of ${+need.toPrecision(3)} gives about ${name(n)} elements; the limit is ${most.toLocaleString('en')}. ${F.clipped || r.curved ? 'Use a larger size, also on curved faces, or take out small details that do not matter for the result.' : `A size of about ${+(need * (n / most) ** (1 / 3) * 1.05).toPrecision(2)} fits.`}`); }
  if (through < asked) warnings.push(`Thin parts have one element through the thickness${through < 1 ? ', about twice as long as the part is thick,' : ''} instead of ${asked}, which would give about ${name(first)} elements. That is enough for bending of a wall, not for the stress across it. Give a smaller element size for a part of the body, or use shell elements for a thin-walled member.`);
  check();
  // ---- surface, and its tetrahedra
  const M = new SurfaceMesh(S);
  try { M.remesh(F.field, Math.max(20000, most)); } catch (e) { if (e instanceof TooManyError) throw new MeshError('The surface needs too many elements for this size. Use a larger size, or remove small details.'); throw e; }
  check();
  const D = new Delaunay3(2 * M.star.length + 4000), dt: number[] = []; for (let v = 0; v < M.star.length; v++) dt.push(D.addPoint(M.P[3 * v], M.P[3 * v + 1], M.P[3 * v + 2])); D.insertMany([...dt]);
  const real = (p: number[]) => p.map((x, d) => (x - 1.5) / k + S.center[d]);
  conform(M, D, dt, S, real, check);
  const added = fillPoints(M, D, F.field, divide(M, D, dt), S);
  for (const p of added) D.addPoint(p[0], p[1], p[2]); const base = D.np - added.length; D.insertMany(added.map((_, i) => base + i)); check();
  conform(M, D, dt, S, real, check);
  const inner = divide(M, D, dt), to = new Map<number, number>(); dt.forEach((p, v) => to.set(p, v));
  const P: number[] = [...M.P], tets: number[] = [];
  for (let t = 0; t < D.nt; t++) if (inner[t] === 1) for (let i = 0; i < 4; i++) { const p = D.tv[4 * t + i]; let v = to.get(p); if (v === undefined) { v = P.length / 3; P.push(D.P[3 * p], D.P[3 * p + 1], D.P[3 * p + 2]); to.set(p, v); } tets.push(v); }
  // ---- better shapes
  const mesh = new TetMesh(Float64Array.from(P), tets, M); mesh.improve(Math.sin(30 * Math.PI / 180), 14, cancelled); check();
  return finish(mesh, S, r, F.field, F.thin, through, warnings, h / k, t0, F.clipped);
}

/** Points inside the body, spread evenly, to estimate the number of elements. */
function samples(S: Surface): { pts: number[][] } {
  const lo = [0, 1, 2].map(d => { let m = Infinity; for (let i = d; i < S.P.length; i += 3) m = Math.min(m, S.P[i]); return m; }), hi = [0, 1, 2].map(d => { let m = -Infinity; for (let i = d; i < S.P.length; i += 3) m = Math.max(m, S.P[i]); return m; });
  const halton = (i: number, b: number) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; }, pts: number[][] = [], dir = [0.5377, 0.2871, 0.7928];
  for (let i = 1; i < 60000 && pts.length < 1500; i++) { const p = [2, 3, 5].map((b, d) => lo[d] + (hi[d] - lo[d]) * halton(i, b)); let n = 0, from = 0; for (let g = 0; g < 1000; g++) { const q = S.tree.ray(p, dir, from); if (!q) break; n++; from = q.t + 1e-13; } if (n % 2) pts.push(p); }
  return { pts };
}
const B17 = 2 ** 17;
const faceKey = (a: number, b: number, c: number): number => { if (a > b) { const t = a; a = b; b = t; } if (b > c) { const t = b; b = c; c = t; } if (a > b) { const t = a; a = b; b = t; } return (a * B17 + b) * B17 + c; };

/** Divide the triangles of the surface until every one is a face of the tetrahedra. */
function conform(M: SurfaceMesh, D: Delaunay3, dt: number[], S: Surface, real: (p: number[]) => number[], check: () => void): void {
  const turned = new Set<number>(), small = 3e-5 * S.size;
  const add = (v: number) => { while (dt.length <= v) dt.push(-1); const p = D.addPoint(M.P[3 * v], M.P[3 * v + 1], M.P[3 * v + 2]); dt[v] = p; if (!D.insert(p)) throw new SharpError(`Two points of the surface fall together near (${real(M.X(v)).map(x => +x.toPrecision(4)).join(', ')}). Use a smaller element size.`); };
  for (let round = 0; round < 60; round++) {
    check(); if (D.np > B17 - 10) throw new MeshError('The mesh needs more than 131,000 corner nodes. Use a larger element size.');
    const faces = new Set<number>(), edges = new Set<number>(), { tv } = D;
    for (let t = 0; t < D.nt; t++) { const o = 4 * t; if (tv[o] < 0) continue; for (const f of TFACE) faces.add(faceKey(tv[o + f[0]], tv[o + f[1]], tv[o + f[2]])); for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) edges.add(key2(tv[o + i], tv[o + j])); }
    const has = (a: number, b: number, c: number) => faces.has(faceKey(dt[a], dt[b], dt[c])); let missing = 0; const last = M.nt, seen = new Set<number>();
    for (let t = 0; t < last; t++) {
      if (!M.alive(t)) continue; const a = M.T[3 * t], b = M.T[3 * t + 1], c = M.T[3 * t + 2]; if (has(a, b, c)) continue;
      missing++; if (seen.has(a) && seen.has(b) && seen.has(c)) continue;
      const E = [[a, b], [b, c], [c, a]].map(([x, y]) => ({ x, y, l: M.dist(x, y), gone: !edges.has(key2(dt[x], dt[y])) })).sort((p, q) => Number(q.gone) - Number(p.gone) || q.l - p.l);
      // First another diagonal, if the two triangles on it are there.
      let fixed = false;
      for (const e of E) { const key = key2(e.x, e.y); if (M.hard.has(key) || turned.has(key)) continue; const [p, q] = M.around(e.x, e.y), u = M.third(p, e.x, e.y), w = M.third(q, e.x, e.y); if (u === w || !has(e.x, w, u) || !has(w, e.y, u) || (has(e.x, e.y, u) && has(e.x, e.y, w))) continue; if (M.flip(e.x, e.y, false)) { turned.add(key); fixed = true; break; } }
      if (fixed) continue;
      // Where two faces meet at a small angle, points of one spoil the triangles of the other, and dividing both would never end.
      // The point that is in the way is repeated on this face, at the same distance from the edge: then the two sides match.
      if (!(E[0].gone && M.hard.has(key2(E[0].x, E[0].y)))) { const v = mirror(M, D, dt, t, a, b, c); if (v >= 0) { add(v); seen.add(a).add(b).add(c); continue; } }
      const e = E[0]; if (e.l < small) throw new SharpError(`The mesh could not follow the surface near (${real(M.X(a)).map(x => +x.toPrecision(4)).join(', ')}), where faces meet at a very small angle or nearly touch. Remove that detail, or make the gap or angle larger.`);
      if (e.gone || Math.max(...E.map(q => q.l)) > 1.8 * Math.min(...E.map(q => q.l))) { const f = e.gone ? e : E.reduce((p, q) => (q.l > p.l ? q : p)); add(M.split(f.x, f.y, M.hard.has(key2(f.x, f.y)) ? besideOther(M, D, dt, f.x, f.y) : undefined)); }
      else add(M.splitFace(t, M.onto(M.patch[t], [0, 1, 2].map(d => (M.P[3 * a + d] + M.P[3 * b + d] + M.P[3 * c + d]) / 3))));
      seen.add(a).add(b).add(c);
    }
    if ((globalThis as any).DBG) console.log("round", round, "missing", missing, "nt", M.nt);
    if (!missing) { const keep = dt.slice(); const order: number[] = []; M.star.forEach((s, v) => { if (s.length) order.push(v); }); M.compact(); dt.length = 0; for (const v of order) dt.push(keep[v]); backs.delete(dt); return; }
  }
  throw new SharpError('The mesh could not be fitted to the surface. Faces may meet at very small angles: use a smaller element size there, or remove the detail.');
}
/** See conform. Returns the new vertex, or −1 when nothing of the kind is in the way. */
function mirror(M: SurfaceMesh, D: Delaunay3, dt: number[], t: number, a: number, b: number, c: number): number {
  const P = D.P, own = M.patch[t], X = [a, b, c].map(v => M.X(v)), A = M.cross(a, b, c), A2 = A[0] ** 2 + A[1] ** 2 + A[2] ** 2, l = [M.dist(b, c) ** 2, M.dist(c, a) ** 2, M.dist(a, b) ** 2], w = [l[0] * (l[1] + l[2] - l[0]), l[1] * (l[2] + l[0] - l[1]), l[2] * (l[0] + l[1] - l[2])], W = w[0] + w[1] + w[2]; if (!(A2 > 0) || !(W > 0)) return -1;
  const o = [0, 1, 2].map(d => (w[0] * X[0][d] + w[1] * X[1][d] + w[2] * X[2][d]) / W), R = Math.hypot(...X[0].map((x, d) => x - o[d])), back = backOf(dt); let best = Infinity, p = -1;
  const near = new Set<number>(); for (const v of [a, b, c]) for (const q of D.star(dt[v])) for (let i = 0; i < 4; i++) near.add(D.tv[4 * q + i]);
  for (const q of near) { const v = back.get(q); if (v === undefined || v === a || v === b || v === c || M.star[v].some(x => M.patch[x] === own)) continue; const d = Math.hypot(P[3 * q] - o[0], P[3 * q + 1] - o[1], P[3 * q + 2] - o[2]); if (d < R * 0.999 && d < best) { best = d; p = v; } }
  if (p < 0) return -1;
  // Nearest sharp edge between the two faces.
  const x = M.X(p), other = new Set(M.star[p].map(q => M.patch[q])); let q: number[] | null = null, dq = Infinity;
  for (const v of new Set([a, b, c, ...[a, b, c].flatMap(k => [...M.neighbors(k)])])) for (const u of M.neighbors(v)) { if (!M.hard.has(key2(u, v))) continue; const [f, g] = M.around(u, v); if (!((M.patch[f] === own && other.has(M.patch[g])) || (M.patch[g] === own && other.has(M.patch[f])))) continue; const s = M.X(u), e = M.X(v).map((z, d) => z - s[d]), L = e[0] ** 2 + e[1] ** 2 + e[2] ** 2, r = Math.max(0, Math.min(1, ((x[0] - s[0]) * e[0] + (x[1] - s[1]) * e[1] + (x[2] - s[2]) * e[2]) / L)), z = [0, 1, 2].map(d => s[d] + r * e[d]), d = Math.hypot(...z.map((k, i) => k - x[i])); if (d < dq) { dq = d; q = z; } }
  const foot = M.onto(own, x), gap = Math.hypot(...foot.map((z, d) => z - x[d])); let y = foot;
  if (q && dq > 0 && dq < 3 * R) { const dir = foot.map((z, d) => z - q![d]), L = Math.hypot(...dir); if (!(L > 0.35 * dq)) return -1; y = M.onto(own, q.map((z, d) => z + dir[d] * dq / L)); if (Math.hypot(...y.map((z, d) => z - x[d])) > 1.1 * dq) return -1; }
  // Two faces that nearly touch: the nearest place on this one.
  else { if (gap > 0.7 * R) return -1; dq = R; }
  // The triangle of this face that holds the place.
  const st = [t], seen = new Set(st);
  for (let h = 0; h < st.length && h < 80; h++) {
    const k = st[h], T = [M.T[3 * k], M.T[3 * k + 1], M.T[3 * k + 2]], n = M.cross(T[0], T[1], T[2]), nn = n[0] ** 2 + n[1] ** 2 + n[2] ** 2, V = T.map(v => M.X(v)), bc = [0, 1, 2].map(i => { const u = V[(i + 1) % 3], z = V[(i + 2) % 3], e = z.map((m, d) => m - u[d]), r = y.map((m, d) => m - u[d]); return ((e[1] * r[2] - e[2] * r[1]) * n[0] + (e[2] * r[0] - e[0] * r[2]) * n[1] + (e[0] * r[1] - e[1] * r[0]) * n[2]) / nn; });
    if (bc.every(m => m > -1e-6)) {
      const near2 = T.findIndex(v => Math.hypot(...M.X(v).map((z, d) => z - y[d])) < 0.25 * Math.min(dq, Math.sqrt(Math.sqrt(nn)))); if (near2 >= 0) return -1;
      const i = bc.indexOf(Math.min(...bc)); if (bc[i] < 0.08) { const u = T[(i + 1) % 3], z = T[(i + 2) % 3]; if (M.hard.has(key2(u, z))) return -1; return M.split(u, z, { p: y, curve: -1, s: 0 }); }
      return M.splitFace(k, y);
    }
    for (let i = 0; i < 3; i++) { const u = T[i], z = T[(i + 1) % 3]; if (M.hard.has(key2(u, z))) continue; for (const m of M.around(u, z)) if (m >= 0 && !seen.has(m) && M.patch[m] === own) { seen.add(m); st.push(m); } }
  }
  return -1;
}
/** Where to divide a sharp edge: beside the nearest point that is in its way, so that two edges close to each other get matching points; else in the middle. */
function besideOther(M: SurfaceMesh, D: Delaunay3, dt: number[], u: number, v: number): { p: number[]; curve: number; s: number } | undefined {
  const a = M.X(u), b = M.X(v), L = M.dist(u, v), id = M.hard.get(key2(u, v))!, P = D.P; let best = 0.45 * L, f = -1;
  for (const k of [u, v]) for (const t of D.star(dt[k])) for (let i = 0; i < 4; i++) { const q = D.tv[4 * t + i]; if (q < 4 || q === dt[u] || q === dt[v]) continue; const r = [0, 1, 2].map(d => P[3 * q + d] - a[d]), w = (r[0] * (b[0] - a[0]) + r[1] * (b[1] - a[1]) + r[2] * (b[2] - a[2])) / (L * L); if (w < 0.12 || w > 0.88) continue; const d = Math.hypot(...[0, 1, 2].map(k2 => r[k2] - w * (b[k2] - a[k2]))); if (d < best) { best = d; f = w; } }
  if (f < 0) return undefined; const m = M.between(u, v, id, f); return { p: m.p, curve: id, s: m.s };
}
const backs = new WeakMap<number[], { n: number; m: Map<number, number> }>();
/** Vertex of the surface of a point of the triangulation. */
function backOf(dt: number[]): Map<number, number> { let b = backs.get(dt); if (!b) { b = { n: 0, m: new Map() }; backs.set(dt, b); } for (; b.n < dt.length; b.n++) b.m.set(dt[b.n], b.n); return b.m; }

/** 1 for the tetrahedra inside the surface, 0 outside, −1 for those that no longer exist. */
function divide(M: SurfaceMesh, D: Delaunay3, dt: number[]): Int8Array {
  const wall = new Set<number>(); for (let t = 0; t < M.nt; t++) if (M.alive(t)) wall.add(faceKey(dt[M.T[3 * t]], dt[M.T[3 * t + 1]], dt[M.T[3 * t + 2]]));
  const side = new Int8Array(D.nt).fill(-1), st: number[] = [D.at[0]]; side[st[0]] = 0;
  while (st.length) { const t = st.pop()!, o = 4 * t; for (let i = 0; i < 4; i++) { const n = D.tn[o + i]; if (n < 0) continue; const f = TFACE[i], x = wall.has(faceKey(D.tv[o + f[0]], D.tv[o + f[1]], D.tv[o + f[2]])) ? 1 - side[t] : side[t]; if (side[n] < 0) { side[n] = x; st.push(n); } else if (side[n] !== x) throw new MeshError('The mesh could not tell inside from outside. Check the surface.'); } }
  return side;
}
/** Points inside: corners and centers of cubes that follow the target size, not too close to the surface or to each other. */
function fillPoints(M: SurfaceMesh, D: Delaunay3, field: SizeField, side: Int8Array, S: Surface): number[][] {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (let i = 0; i < M.P.length; i++) { lo[i % 3] = Math.min(lo[i % 3], M.P[i]); hi[i % 3] = Math.max(hi[i % 3], M.P[i]); }
  const w = Math.max(...hi.map((x, d) => x - lo[d])), cell = 1.1 * field.top, levels = Math.max(0, Math.ceil(Math.log2(w / cell))), root = cell * 2 ** levels, mid = lo.map((x, d) => (x + hi[d]) / 2), o = mid.map(x => x - root / 2);
  const tree = new TriTree(M.P, M.T, Array.from({ length: M.nt }, (_, i) => i)), cand: { p: number[]; h: number }[] = [], seen = new Set<string>();
  const put = (x: number, y: number, z: number) => { const id = `${Math.round((x - 1) * 2 ** 40)},${Math.round((y - 1) * 2 ** 40)},${Math.round((z - 1) * 2 ** 40)}`; if (seen.has(id)) return; seen.add(id); if (x > lo[0] && x < hi[0] && y > lo[1] && y < hi[1] && z > lo[2] && z < hi[2]) cand.push({ p: [x, y, z], h: field.at(x, y, z) }); };
  const st: number[][] = [[o[0], o[1], o[2], root]];
  while (st.length) {
    const [x, y, z, a] = st.pop()!; if (x > hi[0] || y > hi[1] || z > hi[2] || x + a < lo[0] || y + a < lo[1] || z + a < lo[2]) continue;
    const c = [x + a / 2, y + a / 2, z + a / 2], h = field.at(c[0], c[1], c[2]) - (a > cell ? 0.35 * 0.87 * a : 0);
    if (a > cell * 1.001 || a > 1.5 * h) { const b = a / 2; for (let i = 0; i < 8; i++) st.push([x + (i & 1 ? b : 0), y + (i & 2 ? b : 0), z + (i & 4 ? b : 0), b]); if (st.length > 4e6) throw new MeshError('The body needs too many elements for this size.'); continue; }
    for (let i = 0; i < 8; i++) put(x + (i & 1 ? a : 0), y + (i & 2 ? a : 0), z + (i & 4 ? a : 0)); put(c[0], c[1], c[2]);
  }
  cand.sort((a, b) => a.h - b.h || a.p[0] - b.p[0] || a.p[1] - b.p[1] || a.p[2] - b.p[2]);
  // Closest allowed: a little over half the size to the surface, three quarters to another point.
  const grid = new Map<number, number[]>(), g = field.top * 0.5, key = (i: number, j: number, k: number) => (i * 2097152 + j) * 4194304 + k, out: number[][] = []; let seed = 11; const jig = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed / 0x7fffffff - 0.5) * 2e-3; };
  for (const { p, h } of cand) {
    if (tree.closest(p[0], p[1], p[2], (0.55 * h) ** 2).tri >= 0) continue;
    const c = p.map(x => Math.floor((x - 1) / g)), m = Math.ceil(0.76 * h / g); let near = false;
    for (let a = -m; a <= m && !near; a++) for (let b = -m; b <= m && !near; b++) for (let e = -m; e <= m && !near; e++) for (const i of grid.get(key(c[0] + a, c[1] + b, c[2] + e)) ?? []) if (Math.hypot(out[i][0] - p[0], out[i][1] - p[1], out[i][2] - p[2]) < 0.74 * h) { near = true; break; }
    if (near) continue;
    // A point of the lattice is moved a hair, so that not too many lie on one sphere.
    const q = p.map(x => x + jig() * h), id = D.addPoint(q[0], q[1], q[2]), t = D.locate(id); D.np--; if (side[t] !== 1) continue;
    const kq = key(c[0], c[1], c[2]), l = grid.get(kq); if (l) l.push(out.length); else grid.set(kq, [out.length]); out.push(q);
  }
  void S; return out;
}

const MID = [[0, 1], [1, 2], [2, 0], [0, 3], [1, 3], [2, 3]];
/** Values of the Jacobian at the 20 points of a cubic lattice → its Bézier coefficients. */
const CUBIC = (() => {
  const idx: number[][] = []; for (let a = 0; a <= 3; a++) for (let b = 0; a + b <= 3; b++) for (let c = 0; a + b + c <= 3; c++) idx.push([a, b, c, 3 - a - b - c]);
  const fac = [1, 1, 2, 6], B = zeros(20); idx.forEach((p, i) => idx.forEach((q, j) => { let x = 6; for (let d = 0; d < 4; d++) x *= (p[d] / 3) ** q[d] / fac[q[d]]; B[i][j] = x; }));
  return { pts: idx.map(p => solidShape(10, [p[1] / 3, p[2] / 3, p[3] / 3]).d), inv: invert(B) };
})();
/** Lower bound of the Jacobian of a 10-node tetrahedron inside it, over its value for straight edges. */
export function jacobianBound(X: number[][]): number {
  const J = CUBIC.pts.map(d => { const g = [0, 0, 0, 0, 0, 0, 0, 0, 0]; for (let n = 0; n < 10; n++) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) g[3 * i + j] += d[n][i] * X[n][j]; return g[0] * (g[4] * g[8] - g[5] * g[7]) - g[1] * (g[3] * g[8] - g[5] * g[6]) + g[2] * (g[3] * g[7] - g[4] * g[6]); });
  const u = [0, 1, 2].map(i => [0, 1, 2].map(j => X[i + 1][j] - X[0][j])), V = u[0][0] * (u[1][1] * u[2][2] - u[1][2] * u[2][1]) - u[0][1] * (u[1][0] * u[2][2] - u[1][2] * u[2][0]) + u[0][2] * (u[1][0] * u[2][1] - u[1][1] * u[2][0]);
  let m = Infinity; for (const row of CUBIC.inv) { let s = 0; for (let i = 0; i < 20; i++) s += row[i] * J[i]; if (s < m) m = s; } return m / V;
}
/** Volume of a 10-node tetrahedron with curved edges: the mean of the Bézier coefficients over six. */
function curvedVolume(X: number[][]): number { let v = 0; for (const [r, s, t, w] of TET5) { const d = solidShape(10, [r, s, t]).d, g = [0, 0, 0, 0, 0, 0, 0, 0, 0]; for (let n = 0; n < 10; n++) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) g[3 * i + j] += d[n][i] * X[n][j]; v += w * (g[0] * (g[4] * g[8] - g[5] * g[7]) - g[1] * (g[3] * g[8] - g[5] * g[6]) + g[2] * (g[3] * g[7] - g[4] * g[6])); } return v; }
/** Five points, exact for cubic functions. */
const TET5 = [[0.25, 0.25, 0.25, -2 / 15], [1 / 6, 1 / 6, 1 / 6, 3 / 40], [0.5, 1 / 6, 1 / 6, 3 / 40], [1 / 6, 0.5, 1 / 6, 3 / 40], [1 / 6, 1 / 6, 0.5, 3 / 40]];

function finish(m: TetMesh, S: Surface, r: MeshRequest, field: SizeField, thin: { p: number[]; t: number }[], through: number, warnings: string[], size: number, t0: number, clipped: number): SolidMesh {
  const { M, P, T } = m, ne = T.length / 4, used = new Int32Array(P.length / 3).fill(-1), Q: number[] = []; let nn = 0;
  for (const v of T) if (used[v] < 0) used[v] = 0; for (let v = 0; v < used.length; v++) if (used[v] === 0) { used[v] = nn++; Q.push(P[3 * v], P[3 * v + 1], P[3 * v + 2]); }
  const quad = r.order === 10, E = new Int32Array(r.order * ne), mids = new Map<number, number>(), skin: number[] = []; let straightened = 0;
  const outer = new Set<number>(); for (const [a, b] of M.edges()) outer.add(key2(a, b));
  const straight = new Map<number, number[]>();
  for (let t = 0; t < ne; t++) {
    for (let i = 0; i < 4; i++) E[r.order * t + i] = used[T[4 * t + i]];
    if (quad) MID.forEach(([i, j], e) => { const a = T[4 * t + i], b = T[4 * t + j], key = key2(a, b); let q = mids.get(key); if (q === undefined) { q = nn++; mids.set(key, q); const c = [0, 1, 2].map(d => (P[3 * a + d] + P[3 * b + d]) / 2); let p = c; if (outer.has(key)) { p = M.middle(a, b).p; if (Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) > 1e-9 * S.size) { straight.set(q, c); skin.push(q); } else p = M.hard.has(key) || M.S.patches[M.patch[M.around(a, b)[0]]].plane ? p : c; } Q.push(p[0], p[1], p[2]); } E[10 * t + 4 + e] = q; });
  }
  // Midside nodes that fold an element go back towards the straight edge.
  if (straight.size) {
    const at: number[][] = []; for (let t = 0; t < ne; t++) for (let e = 4; e < 10; e++) if (straight.has(E[10 * t + e])) { at.push([t]); break; }
    const moved = new Set<number>(), get = (t: number) => Array.from({ length: 10 }, (_, i) => { const n = E[10 * t + i]; return [Q[3 * n], Q[3 * n + 1], Q[3 * n + 2]]; });
    for (let pass = 0; pass < 8; pass++) { let bad = 0; for (const [t] of at) { if (jacobianBound(get(t)) > 0.15) continue; bad++; for (let e = 4; e < 10; e++) { const n = E[10 * t + e], c = straight.get(n); if (!c) continue; moved.add(n); for (let d = 0; d < 3; d++) Q[3 * n + d] = pass === 7 ? c[d] : (Q[3 * n + d] + c[d]) / 2; } } if (!bad) break; }
    straightened = moved.size;
  }
  // ---- report
  let volume = 0, lo = 180, hi = 0, aspect = 0, worst = 0, spacing = Infinity; const angles = [0, 0, 0, 0, 0, 0], pt = (n: number) => [Q[3 * n], Q[3 * n + 1], Q[3 * n + 2]], flatSkin = new Set(skin);
  for (let t = 0; t < ne; t++) {
    const X = [0, 1, 2, 3].map(i => pt(E[r.order * t + i])), a = dihedral(X), L = a.edges; let x = Infinity; for (const g of a.angles) { lo = Math.min(lo, g); hi = Math.max(hi, g); x = Math.min(x, g); }
    angles[x < 5 ? 0 : x < 10 ? 1 : x < 20 ? 2 : x < 30 ? 3 : x < 40 ? 4 : 5]++; const as = Math.max(...L) / a.height * Math.sqrt(2 / 3); aspect += as; worst = Math.max(worst, as); spacing = Math.min(spacing, ...L);
    if (!(a.volume > 0)) throw new MeshError('The mesher made an element without a volume. Use a slightly different element size.');
    let curved = false; if (quad) for (let e = 4; e < 10; e++) if (flatSkin.has(E[10 * t + e])) curved = true; volume += curved ? curvedVolume(Array.from({ length: 10 }, (_, i) => pt(E[10 * t + i]))) : a.volume;
  }
  const k = S.scale, X = new Float64Array(3 * nn); for (let i = 0; i < nn; i++) for (let d = 0; d < 3; d++) X[3 * i + d] = (Q[3 * i + d] - 1.5) / k + S.center[d];
  let layers: number | null = null; for (const s of thin) { const n = s.t / field.at(s.p[0], s.p[1], s.p[2]); if (n < 2.5) layers = Math.min(layers ?? Infinity, n); }
  const err = (volume - S.volume) / S.volume;
  if (layers !== null) { layers = Math.max(1, Math.round(layers * 1.05)); if (layers < Math.round(r.through ?? 2) && through >= Math.round(r.through ?? 2)) warnings.push(`A thin part has only about ${layers} element${layers === 1 ? '' : 's'} through its thickness. Use a smaller element size if it bends.`); }
  if (clipped) warnings.push('Some details are much smaller than the element size; elements there are not made smaller than 1/25 of it, or a small part of the size of the body. Give a smaller size, or Refine At, if they matter.');
  if (Math.abs(err) > 0.01) warnings.push(`The volume of the mesh differs from that of the surface by ${(100 * err).toFixed(1)} %. Use a smaller size on curved faces.`);
  if (lo < 5) warnings.push(`The flattest element has an angle of ${lo.toFixed(1)}° between its faces; stresses there are poor. Another element size usually helps.`);
  if (straightened) warnings.push(`${straightened} midside nodes stay nearer to the straight edge, because a curved one would fold the element.`);
  return { order: r.order, X, E, spacing: spacing / k * (quad ? 0.5 : 1), report: { nodes: nn, elements: ne, size, volume: volume / k ** 3, surfaceVolume: S.volume / k ** 3, volumeError: err, minAngle: lo, maxAngle: hi, meanAspect: aspect / ne, maxAspect: worst, angles, through: layers, straightened, faces: S.patches.length, flatFaces: S.patches.filter(p => p.plane).length, cavities: S.cavities, repairs: S.repairs, warnings, ms: performance.now() - t0 } };
}
/** The six angles between the faces in degrees, edge lengths, volume and smallest height. */
export function dihedral(X: number[][]): { angles: number[]; edges: number[]; volume: number; height: number } {
  const cr = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], sb = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], N = TFACE.map(([i, j, k]) => cr(sb(X[j], X[i]), sb(X[k], X[i]))), L = N.map(n => Math.hypot(n[0], n[1], n[2]));
  const angles: number[] = [], edges: number[] = []; for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) { const c = (N[i][0] * N[j][0] + N[i][1] * N[j][1] + N[i][2] * N[j][2]) / (L[i] * L[j]); angles.push(Math.acos(Math.max(-1, Math.min(1, -c))) * 180 / Math.PI); const e = sb(X[i], X[j]); edges.push(Math.hypot(e[0], e[1], e[2])); }
  const u = sb(X[1], X[0]), n = cr(sb(X[2], X[0]), sb(X[3], X[0])), V = (u[0] * n[0] + u[1] * n[1] + u[2] * n[2]) / 6; return { angles, edges, volume: V, height: 6 * V / Math.max(...L) };
}
