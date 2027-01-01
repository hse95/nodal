/**
 * The closed surface given to the solid mesher: simple repairs, checks with the place of every problem, and its parts:
 * faces (flat or curved) that meet in sharp edges, and the curves and corners of those edges.
 *
 * Coordinates are moved and scaled (by a power of two) into the middle of [1, 2), where the predicates are exact.
 */
import { TriTree } from './bvh';
import { orient } from './predicates';

/** Where a surface is not valid: shown by the check component. */
export interface SurfaceProblem { text: string; points: number[][]; lines: [number[], number[]][] }
export class SurfaceError extends Error { constructor(readonly problem: SurfaceProblem) { super(problem.text); } }

export interface Patch { /** Unit normal and offset of a flat face (n · x = d), or null. */ plane: { n: number[]; d: number } | null; tris: number[]; tree: TriTree; area: number }
export interface Curve { v: number[]; s: number[]; len: number; closed: boolean; straight: boolean; /** Coordinates of the points, flat. */ X: Float64Array }
export interface Surface {
  P: Float64Array; T: Int32Array; nv: number; nt: number;
  /** x = (p − 1.5) / scale + center. */
  scale: number; center: number[]; size: number;
  patchOf: Int32Array; patches: Patch[];
  hard: Set<number>; curves: Curve[];
  /** −1 inside a face, −2 a corner, else the curve of a vertex; and its place on that curve. */
  curveOf: Int32Array; place: Float64Array;
  tree: TriTree; volume: number; area: number; repairs: string[]; cavities: number;
}
export const ekey = (a: number, b: number, n: number): number => (a < b ? a * n + b : b * n + a);
const cross3 = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot3 = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const triN = (P: ArrayLike<number>, a: number, b: number, c: number) => { a *= 3; b *= 3; c *= 3; return cross3([P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]]); };

const MAX_TRIANGLES = 400000;

/** `angle`: edges where the surface turns by more than this many degrees are sharp. */
export function readSurface(mesh: { v: number[]; f: number[][] }, angle = 30): Surface {
  const repairs: string[] = [], src = mesh.v;
  const fail = (text: string, points: number[][] = [], lines: [number[], number[]][] = []): never => { throw new SurfaceError({ text, points: points.slice(0, 200), lines: lines.slice(0, 2000) }); };
  if (!mesh.f.length) fail('The surface has no faces.');
  for (let i = 0; i < src.length; i++) if (!Number.isFinite(src[i])) fail(`Vertex ${Math.floor(i / 3) + 1} of the surface has a coordinate that is not a number.`);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const f of mesh.f) for (const i of f) { if (!(i >= 0 && 3 * i + 2 < src.length)) fail('A face of the surface refers to a vertex that does not exist.'); for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], src[3 * i + d]); hi[d] = Math.max(hi[d], src[3 * i + d]); } }
  const size0 = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]); if (!(size0 > 0)) fail('All points of the surface are in one place.');
  const center = lo.map((x, d) => (x + hi[d]) / 2), scale = 2 ** Math.floor(Math.log2(1 / 32 / size0)), size = size0 * scale, real = (p: number[]) => p.map((x, d) => (x - 1.5) / scale + center[d]), step = 10 ** Math.floor(Math.log10(size0) - 4), fmt = (p: number[]) => `(${p.map(x => +(Math.round(x / step) * step).toPrecision(6) || 0).join(', ')})`;
  // ---- vertices joined, triangles made
  const tol = 1e-7 * size, h = 4 * tol, cells = new Map<number, number[]>(), pos: number[] = [], map = new Int32Array(src.length / 3).fill(-1), M = 2 ** 17;
  const cellOf = (x: number) => Math.floor((x - 1.4) / h), keyOf = (i: number, j: number, k: number) => ((i % M) * M + (j % M)) * 2 ** 18 + k;
  let joined = 0;
  const vertex = (i: number): number => {
    if (map[i] >= 0) return map[i];
    const p = [0, 1, 2].map(d => (src[3 * i + d] - center[d]) * scale + 1.5), lo3 = p.map(x => cellOf(x - tol)), hi3 = p.map(x => cellOf(x + tol)); let hit = -1;
    for (let a = lo3[0]; a <= hi3[0] && hit < 0; a++) for (let b = lo3[1]; b <= hi3[1] && hit < 0; b++) for (let c = lo3[2]; c <= hi3[2] && hit < 0; c++) for (const q of cells.get(keyOf(a, b, c)) ?? []) if (Math.hypot(pos[3 * q] - p[0], pos[3 * q + 1] - p[1], pos[3 * q + 2] - p[2]) <= tol) { hit = q; break; }
    if (hit < 0) { hit = pos.length / 3; pos.push(...p); const k = keyOf(...p.map(cellOf) as [number, number, number]), l = cells.get(k); if (l) l.push(hit); else cells.set(k, [hit]); } else joined++;
    return (map[i] = hit);
  };
  let tris: number[][] = [], dropped = 0;
  for (const f0 of mesh.f) {
    const f = f0.map(vertex), add = (a: number, b: number, c: number) => { if (a === b || b === c || a === c) dropped++; else tris.push([a, b, c]); };
    if (f.length === 4) { const d = (a: number, b: number) => Math.hypot(pos[3 * a] - pos[3 * b], pos[3 * a + 1] - pos[3 * b + 1], pos[3 * a + 2] - pos[3 * b + 2]); if (d(f[0], f[2]) <= d(f[1], f[3])) { add(f[0], f[1], f[2]); add(f[0], f[2], f[3]); } else { add(f[0], f[1], f[3]); add(f[1], f[2], f[3]); } }
    else for (let i = 1; i + 1 < f.length; i++) add(f[0], f[i], f[i + 1]);
  }
  if (!tris.length) fail('The surface has only triangles without an area.');
  if (tris.length > MAX_TRIANGLES) fail(`The surface has ${tris.length.toLocaleString('en')} triangles. The limit is ${MAX_TRIANGLES.toLocaleString('en')}: reduce it in the program it comes from.`);
  if (joined) repairs.push(`${joined} vertices that lie on another vertex were joined.`);
  let P = Float64Array.from(pos); const nv = pos.length / 3, X = (i: number) => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
  // ---- edges: which triangles meet
  const edgeMap = () => { const m = new Map<number, number[]>(); tris.forEach((t, i) => { for (let k = 0; k < 3; k++) { const key = ekey(t[k], t[(k + 1) % 3], nv), l = m.get(key); if (l) l.push(i); else m.set(key, [i]); } }); return m; };
  const ends = (key: number): [number, number] => [Math.floor(key / nv), key % nv], seg = (key: number): [number[], number[]] => { const [a, b] = ends(key); return [real(X(a)), real(X(b))]; };
  // Triangles without an area that are not the same point twice: their long edge is given to the neighbor.
  const thin = (t: number[]) => { const n = triN(P, t[0], t[1], t[2]), A = Math.hypot(n[0], n[1], n[2]); let L = 0; for (let k = 0; k < 3; k++) { const a = X(t[k]), b = X(t[(k + 1) % 3]); L = Math.max(L, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])); } return A / L; };
  for (let pass = 0; pass < 20; pass++) {
    const flat = tris.map((t, i) => i).filter(i => thin(tris[i]) < 1e-9 * size); if (!flat.length) break;
    const em = edgeMap(), busy = new Set<number>(), gone = new Set<number>(); let did = 0;
    for (const i of flat) {
      if (busy.has(i)) continue;
      const t = tris[i]; let k = 0, L = -1; for (let j = 0; j < 3; j++) { const a = X(t[j]), b = X(t[(j + 1) % 3]), l = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); if (l > L) { L = l; k = j; } }
      const a = t[k], b = t[(k + 1) % 3], c = t[(k + 2) % 3], other = (em.get(ekey(a, b, nv)) ?? []).filter(j => j !== i);
      if (other.length !== 1 || busy.has(other[0])) continue;
      const o = tris[other[0]], d = o.find(x => x !== a && x !== b)!; busy.add(i).add(other[0]);
      if (d === c) { gone.add(i).add(other[0]); did++; continue; }
      // The neighbor runs along the edge as b → a.
      tris[i] = [a, d, c]; tris[other[0]] = [d, b, c]; did++;
    }
    tris = tris.filter((_, i) => !gone.has(i)); dropped += did; if (!did) break;
  }
  if (dropped) repairs.push(`${dropped} triangles without an area were taken out.`);
  let em = edgeMap();
  const open = [...em].filter(([, l]) => l.length === 1).map(([k]) => k), many = [...em].filter(([, l]) => l.length > 2).map(([k]) => k);
  if (open.length) fail(`The surface is not closed: ${open.length} edge${open.length === 1 ? ' belongs' : 's belong'} to one face only, for example from ${fmt(seg(open[0])[0])} to ${fmt(seg(open[0])[1])}. Close it first: Cap Holes closes flat openings, and a surface must be given a thickness.`, [], open.map(seg));
  if (many.length) fail(`More than two faces meet in ${many.length} edge${many.length === 1 ? '' : 's'} of the surface, for example from ${fmt(seg(many[0])[0])} to ${fmt(seg(many[0])[1])}. Bodies that touch or overlap must be joined with Solid Union first; walls inside the body must be removed.`, [], many.map(seg));
  // ---- one direction all around, body by body
  const body = new Int32Array(tris.length).fill(-1), flips: boolean[] = new Array(tris.length).fill(false); let bodies = 0;
  for (let s = 0; s < tris.length; s++) {
    if (body[s] >= 0) continue;
    const q = [s]; body[s] = bodies;
    while (q.length) {
      const i = q.pop()!, t = tris[i];
      for (let k = 0; k < 3; k++) {
        const a = t[k], b = t[(k + 1) % 3], l = em.get(ekey(a, b, nv))!, j = l[0] === i ? l[1] : l[0], o = tris[j], m = o.indexOf(a), same = o[(m + 1) % 3] === b, want = flips[i] !== same;
        if (body[j] < 0) { body[j] = bodies; flips[j] = want; q.push(j); } else if (flips[j] !== want) fail(`The surface has only one side (like a Möbius strip) near ${fmt(real(X(a)))}, so it does not enclose a volume.`, [real(X(a))]);
      }
    }
    bodies++;
  }
  const vol = new Float64Array(bodies); tris.forEach((t, i) => { if (flips[i]) tris[i] = [t[0], t[2], t[1]]; const [a, b, c] = tris[i].map(k => X(k).map(x => x - 1.5)); vol[body[i]] += dot3(a, cross3(b, c)) / 6; });
  // A vertex where two fans of triangles touch in a point only.
  { const fan = new Map<number, number[]>(); tris.forEach((t, i) => t.forEach(v => { const l = fan.get(v); if (l) l.push(i); else fan.set(v, [i]); }));
    const bad: number[] = [];
    for (const [v, l] of fan) { const seen = new Set([l[0]]), q = [l[0]]; while (q.length) { const t = tris[q.pop()!]; for (let k = 0; k < 3; k++) { if (t[k] !== v && t[(k + 1) % 3] !== v) continue; for (const j of em.get(ekey(t[k], t[(k + 1) % 3], nv))!) if (!seen.has(j)) { seen.add(j); q.push(j); } } } if (seen.size < l.length) bad.push(v); }
    if (bad.length) fail(`The surface touches itself in a single point at ${fmt(real(X(bad[0])))}${bad.length > 1 ? ` and ${bad.length - 1} more` : ''}. Move the parts apart or let them overlap a little.`, bad.map(v => real(X(v)))); }
  // ---- bodies inside bodies
  const T0 = Int32Array.from(tris.flat()), all = tris.map((_, i) => i); let cavities = 0;
  const inside = (b: number, t: TriTree) => { const i = body.indexOf(b), [a, c, d] = tris[i].map(X), o = a.map((x, k) => 0.31 * x + 0.33 * c[k] + 0.36 * d[k]), dir = [0.5377, 0.2871, 0.7928]; let n = 0, from = 0; for (let g = 0; g < 10000; g++) { const r = t.ray(o, dir, from); if (!r) break; n++; from = r.t + 1e-13; } return n % 2 === 1; };
  { let flipped = 0; const depth = new Int32Array(bodies);
    if (bodies > 1) { const trees = Array.from({ length: bodies }, (_, b) => new TriTree(P, T0, all.filter(i => body[i] === b))); for (let b = 0; b < bodies; b++) for (let c = 0; c < bodies; c++) if (b !== c && inside(b, trees[c])) depth[b]++; }
    const outer = [...depth.keys()].filter(b => depth[b] % 2 === 0), first = (b: number) => real(X(tris[body.indexOf(b)][0]));
    if (outer.length > 1) fail(`The surface has ${outer.length} separate bodies, for example at ${fmt(first(outer[0]))} and ${fmt(first(outer[1]))}. Mesh each body on its own, or join them with Solid Union (they must overlap).`, outer.map(first));
    cavities = bodies - outer.length;
    const turn = new Uint8Array(bodies); for (let b = 0; b < bodies; b++) if ((vol[b] < 0) !== (depth[b] % 2 === 1)) { turn[b] = 1; vol[b] = -vol[b]; flipped++; }
    tris.forEach((t, i) => { if (turn[body[i]]) tris[i] = [t[0], t[2], t[1]]; });
    const mixed = flips.some((x, i) => x && !turn[body[i]]) && flips.some(x => !x);
    if (flipped || mixed) repairs.push('Faces that pointed the wrong way were turned around.');
  }
  const volume = vol.reduce((a, b) => a + b, 0); if (!(volume > 1e-9 * size ** 3)) fail('The surface encloses no volume.');
  // ---- does it cut through itself?
  let T = Int32Array.from(tris.flat());
  crossings(P, T, all, size, pts => fail(`The surface cuts through itself at ${pts.length} place${pts.length === 1 ? '' : 's'}, for example at ${fmt(real(pts[0]))}. Overlapping bodies must be joined with Solid Union; a drawing with faults must be repaired where it was made.`, pts.map(real)));
  // ---- normals (a needle takes that of the neighbor across its longest edge)
  em = edgeMap(); const N = tris.map(t => { const n = triN(P, t[0], t[1], t[2]), A = Math.hypot(n[0], n[1], n[2]); return [n[0] / A, n[1] / A, n[2] / A, A / 2]; });
  const needles = all.filter(i => thin(tris[i]) < 2e-5 * size).sort((i, j) => thin(tris[j]) - thin(tris[i])), loose = new Set(needles);
  for (let pass = 0; pass < 10 && loose.size; pass++) for (const i of [...loose]) { const t = tris[i]; let k = 0, L = -1; for (let j = 0; j < 3; j++) { const a = X(t[j]), b = X(t[(j + 1) % 3]), l = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); if (l > L) { L = l; k = j; } } const j = em.get(ekey(t[k], t[(k + 1) % 3], nv))!.find(x => x !== i)!; if (!loose.has(j)) { for (let d = 0; d < 3; d++) N[i][d] = N[j][d]; loose.delete(i); } }
  // ---- sharp edges, and faces between them
  const cosA = Math.cos(angle * Math.PI / 180) - 1e-9, hard = new Set<number>(), turnOf = (l: number[]) => dot3(N[l[0]], N[l[1]]);
  for (const [k, l] of em) if (turnOf(l) < cosA) hard.add(k);
  // Flat parts that run smoothly into a curved face keep their outline too, when they are much wider than the facets beside them.
  const grow = (stop: (key: number, l: number[]) => boolean): { of: Int32Array; n: number } => { const of = new Int32Array(tris.length).fill(-1); let n = 0; for (let s = 0; s < tris.length; s++) { if (of[s] >= 0) continue; const q = [s]; of[s] = n; while (q.length) { const t = tris[q.pop()!]; for (let k = 0; k < 3; k++) { const key = ekey(t[k], t[(k + 1) % 3], nv), l = em.get(key)!; if (stop(key, l)) continue; for (const j of l) if (of[j] < 0) { of[j] = n; q.push(j); } } } n++; } return { of, n }; };
  { const flat = grow((k, l) => hard.has(k) || turnOf(l) < 1 - 1e-9), area = new Float64Array(flat.n), rim = new Float64Array(flat.n), width = new Float64Array(flat.n);
    tris.forEach((_, i) => { area[flat.of[i]] += N[i][3]; });
    const between: [number, number, number, number][] = [];
    for (const [k, l] of em) { const a = flat.of[l[0]], b = flat.of[l[1]]; if (a === b) continue; const [p, q] = ends(k).map(X), len = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); rim[a] += len; rim[b] += len; if (!hard.has(k)) between.push([k, a, b, len]); }
    for (let i = 0; i < flat.n; i++) width[i] = 2 * area[i] / (rim[i] || 1);
    const wide = new Uint8Array(flat.n), near = new Map<number, number[]>(); for (const [, a, b] of between) { (near.get(a) ?? near.set(a, []).get(a)!).push(width[b]); (near.get(b) ?? near.set(b, []).get(b)!).push(width[a]); }
    for (const [i, l] of near) { l.sort((a, b) => a - b); if (width[i] > 5 * l[l.length >> 1] && width[i] > 0.01 * size) wide[i] = 1; }
    for (const [k, a, b] of between) if (wide[a] || wide[b]) hard.add(k);
  }
  const pg = grow(k => hard.has(k)), lists: number[][] = Array.from({ length: pg.n }, () => []); pg.of.forEach((p, i) => lists[p].push(i));
  const planes = lists.map(l => { const n = [0, 0, 0]; for (const i of l) for (let d = 0; d < 3; d++) n[d] += N[i][d] * N[i][3]; const L = Math.hypot(n[0], n[1], n[2]); for (let d = 0; d < 3; d++) n[d] /= L;
    for (let d = 0; d < 3; d++) if (Math.abs(n[d]) > 1 - 1e-10) { n[0] = n[1] = n[2] = 0; n[d] = 1; }
    let a = Infinity, b = -Infinity; for (const i of l) for (const v of tris[i]) { const x = dot3(n, X(v)); a = Math.min(a, x); b = Math.max(b, x); } return b - a < 2e-6 * size && l.every(i => Math.abs(dot3(n, N[i])) > 0.999) ? { n, d: (a + b) / 2 } : null; });
  // Flat faces exactly flat: every vertex goes to the meeting point of its flat faces.
  { const of: Set<number>[] = Array.from({ length: nv }, () => new Set()); tris.forEach((t, i) => { if (planes[pg.of[i]]) for (const v of t) of[v].add(pg.of[i]); });
    const Q = P.slice(); for (let v = 0; v < nv; v++) { const x = X(v), ps = [...of[v]].map(p => planes[p]!); if (!ps.length) continue; for (let it = 0; it < (ps.length > 1 ? 200 : 1); it++) { let m = 0; for (const p of ps) { const e = p.d - dot3(p.n, x); m = Math.max(m, Math.abs(e)); for (let d = 0; d < 3; d++) x[d] = p.n[d] === 1 ? p.d : x[d] + e * p.n[d]; } if (m < 1e-16) break; } if (Math.hypot(x[0] - P[3 * v], x[1] - P[3 * v + 1], x[2] - P[3 * v + 2]) < 1e-5 * size) Q.set(x, 3 * v); } P = Q; }
  // ---- curves and corners of the sharp edges
  const next = new Map<number, number[]>(); for (const k of hard) { const [a, b] = ends(k); (next.get(a) ?? next.set(a, []).get(a)!).push(b); (next.get(b) ?? next.set(b, []).get(b)!).push(a); }
  const curveOf = new Int32Array(nv).fill(-1), place = new Float64Array(nv), curves: Curve[] = [];
  for (const [v, l] of next) { if (l.length !== 2) { curveOf[v] = -2; continue; } const [a, b, c] = [l[0], v, l[1]].map(X), u = b.map((x, d) => x - a[d]), w = c.map((x, d) => x - b[d]); if (dot3(u, w) < Math.cos(Math.PI / 4.5) * Math.hypot(...u) * Math.hypot(...w)) curveOf[v] = -2; }
  { // The tip of a cone: no sharp edge, but normals in all directions.
    const fan = new Map<number, number[]>(); tris.forEach((t, i) => t.forEach(v => { if (curveOf[v] === -1 && !next.has(v)) { const l = fan.get(v); if (l) l.push(i); else fan.set(v, [i]); } }));
    for (const [v, l] of fan) { let m = 1; for (const i of l) for (const j of l) m = Math.min(m, dot3(N[i], N[j])); if (m < Math.cos(75 * Math.PI / 180)) curveOf[v] = -2; } }
  const doneE = new Set<number>(), trace = (a: number, b: number, closed: boolean) => {
    const v = [a]; let p = a, q = b; for (;;) { doneE.add(ekey(p, q, nv)); v.push(q); if (q === a || curveOf[q] === -2) break; const l = next.get(q)!, r = l[0] === p ? l[1] : l[0]; p = q; q = r; }
    const s = [0]; for (let i = 1; i < v.length; i++) { const x = X(v[i - 1]), y = X(v[i]); s.push(s[i - 1] + Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2])); }
    const A = X(v[0]), B = X(v[v.length - 1]), L = Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]), id = curves.length;
    for (let i = closed ? 0 : 1; i < v.length - 1; i++) { curveOf[v[i]] = id; place[v[i]] = s[i]; }
    curves.push({ v, s, len: s[s.length - 1], closed, straight: !closed && s[s.length - 1] - L < 1e-9 * L, X: Float64Array.from(v.flatMap(X)) });
  };
  for (const [v, l] of next) if (curveOf[v] === -2) for (const w of l) if (!doneE.has(ekey(v, w, nv))) trace(v, w, false);
  for (const [v, l] of next) if (curveOf[v] !== -2 && !doneE.has(ekey(v, l[0], nv))) trace(v, l[0], true);
  T = Int32Array.from(tris.flat());
  const patches = lists.map((l, i): Patch => ({ plane: planes[i] && { ...planes[i]! }, tris: l, tree: new TriTree(P, T, l), area: l.reduce((a, j) => a + N[j][3], 0) }));
  // Outward normals of the flat faces.
  patches.forEach(p => { if (p.plane && dot3(p.plane.n, N[p.tris[0]]) < 0) p.plane = { n: p.plane.n.map(x => -x), d: -p.plane.d }; });
  return { P, T, nv, nt: tris.length, scale, center, size, patchOf: pg.of, patches, hard, curves, curveOf, place, tree: new TriTree(P, T, all), volume, area: N.reduce((a, n) => a + n[3], 0), repairs, cavities };
}

/** Pairs of triangles that cut through each other or lie on each other by more than a hair's breadth. */
function crossings(P: Float64Array, T: Int32Array, all: number[], size: number, report: (pts: number[][]) => void): void {
  const tree = new TriTree(P, T, all), tol = 3e-6 * size, hits: number[][] = [], X = (i: number) => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
  const pierce = (p: number, q: number, t: number[]): number[] | null => {
    const a = orient(P, t[0], t[1], t[2], p), b = orient(P, t[0], t[1], t[2], q); if (a === 0 || b === 0 || a > 0 === b > 0) return null;
    const s = [0, 1, 2].map(k => orient(P, p, q, t[k], t[(k + 1) % 3])); if (!(s.every(x => x > 0) || s.every(x => x < 0))) return null;
    // Depth of the cut: from the ends to the plane, and from the point to the edges of the triangle.
    const n = triN(P, t[0], t[1], t[2]), A = Math.hypot(n[0], n[1], n[2]), x = X(p), y = X(q), z = X(t[0]), da = dot3(n, x.map((c, d) => c - z[d])) / A, db = dot3(n, y.map((c, d) => c - z[d])) / A, r = da / (da - db), c = x.map((v, d) => v + r * (y[d] - v));
    let m = Math.min(Math.abs(da), Math.abs(db)); for (let k = 0; k < 3; k++) { const e0 = X(t[k]), e1 = X(t[(k + 1) % 3]), e = e1.map((v, d) => v - e0[d]), w = cross3(e, c.map((v, d) => v - e0[d])); m = Math.min(m, Math.hypot(w[0], w[1], w[2]) / Math.hypot(e[0], e[1], e[2])); }
    return m > tol ? c : null;
  };
  for (const i of all) {
    const t = [T[3 * i], T[3 * i + 1], T[3 * i + 2]], lo = [0, 1, 2].map(d => Math.min(...t.map(v => P[3 * v + d]))), hi = [0, 1, 2].map(d => Math.max(...t.map(v => P[3 * v + d])));
    tree.overlap(lo, hi, j => {
      if (j <= i || hits.length > 200) return;
      const o = [T[3 * j], T[3 * j + 1], T[3 * j + 2]], shared = t.filter(v => o.includes(v)).length;
      if (shared < 2) {
        for (let k = 0; k < 3; k++) { const a = o[k], b = o[(k + 1) % 3]; if (!t.includes(a) && !t.includes(b)) { const c = pierce(a, b, t); if (c) { hits.push(c); return; } } const c = t[k], d = t[(k + 1) % 3]; if (!o.includes(c) && !o.includes(d)) { const x = pierce(c, d, o); if (x) { hits.push(x); return; } } }
      }
      if (shared < 3) { const x = lieOn(t.map(X), o.map(X), tol); if (x) hits.push(x); }
    });
  }
  if (hits.length) report(hits);
}
/** Middle of the common area of two triangles in one plane, or null. */
function lieOn(a: number[][], b: number[][], tol: number): number[] | null {
  const n = cross3(a[1].map((x, d) => x - a[0][d]), a[2].map((x, d) => x - a[0][d])), A = Math.hypot(n[0], n[1], n[2]); if (!(A > 0)) return null;
  if (b.some(p => Math.abs(dot3(n, p.map((x, d) => x - a[0][d]))) / A > tol / 3)) return null;
  let poly = b;
  for (let k = 0; k < 3 && poly.length; k++) {
    const p = a[k], e = a[(k + 1) % 3].map((x, d) => x - p[d]), m = cross3(n, e), L = Math.hypot(m[0], m[1], m[2]), side = (q: number[]) => dot3(m, q.map((x, d) => x - p[d])) / L - tol, out: number[][] = [];
    poly.forEach((q, i) => { const r = poly[(i + 1) % poly.length], s = side(q), t = side(r); if (s > 0) out.push(q); if (s > 0 !== t > 0) { const f = s / (s - t); out.push(q.map((x, d) => x + f * (r[d] - x))); } });
    poly = out;
  }
  if (poly.length < 3) return null;
  let area = 0; for (let i = 1; i + 1 < poly.length; i++) { const c = cross3(poly[i].map((x, d) => x - poly[0][d]), poly[i + 1].map((x, d) => x - poly[0][d])); area += Math.hypot(c[0], c[1], c[2]) / 2; }
  return area > tol * Math.sqrt(A) * 0.5 ? [0, 1, 2].map(d => poly.reduce((s, p) => s + p[d], 0) / poly.length) : null;
}
