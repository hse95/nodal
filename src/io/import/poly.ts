/**
 * Plane polygons and bodies for the import: triangles of a polygon with holes (ear clipping; the holes are joined to the
 * outline by bridges, as described by D. Eberly, "Triangulation by Ear Clipping"), the outline where a plane cuts a
 * body, the member or the plate that a body stands for, and the check whether a surface is closed.
 */
import { V3, v, add, sub, mul, cross, dot, len, unit } from '../../geom/vec';
import { delaunay, Mesh, mv } from '../../geom/mesh';
import { newellNormal } from '../../geom/curve';
import type { MeshReport, SectionSpec } from './types';

export type P2 = number[];
export const area2 = (p: P2[]): number => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; };
/** Area and centroid of an outline less its holes, whatever their sense. */
export function centroid2(outer: P2[], holes: P2[][] = []): { A: number; x: number; y: number } {
  let A = 0, X = 0, Y = 0; const o = outer[0] ?? [0, 0];
  for (const [ring, sg] of [[outer, 1], ...holes.map(h => [h, -1])] as [P2[], number][]) {
    let a = 0, x = 0, y = 0; for (let i = 0; i < ring.length; i++) { const p = [ring[i][0] - o[0], ring[i][1] - o[1]], n = ring[(i + 1) % ring.length], q = [n[0] - o[0], n[1] - o[1]], c = p[0] * q[1] - q[0] * p[1]; a += c / 2; x += (p[0] + q[0]) * c / 6; y += (p[1] + q[1]) * c / 6; }
    const s = sg * Math.sign(a || 1); A += s * a; X += s * x; Y += s * y;
  }
  return A > 0 ? { A, x: o[0] + X / A, y: o[1] + Y / A } : { A: 0, x: o[0], y: o[1] };
}
/** Without repeated points and points on a straight line. */
export function tidyRing(p: P2[], tol: number): P2[] {
  let q = p.filter((a, i) => { const b = p[(i + 1) % p.length]; return Math.hypot(a[0] - b[0], a[1] - b[1]) > tol; });
  for (let again = true; again && q.length > 3;) {
    again = false;
    for (let i = 0; i < q.length && q.length > 3; i++) { const a = q[(i + q.length - 1) % q.length], b = q[i], c = q[(i + 1) % q.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]), d = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])); if (L <= tol || d / L <= tol) { q = q.filter((_, j) => j !== i); again = true; i--; } }
  }
  return q;
}
const inTri = (p: P2, a: P2, b: P2, c: P2): boolean => { const s = (u: P2, w: P2) => (w[0] - u[0]) * (p[1] - u[1]) - (w[1] - u[1]) * (p[0] - u[0]); return s(a, b) >= 0 && s(b, c) >= 0 && s(c, a) >= 0; };
/** Triangles (as points) of a polygon with holes. */
export function triangulate2(outer: P2[], holes: P2[][] = []): P2[][] {
  let ring = area2(outer) < 0 ? [...outer].reverse() : [...outer];
  const inner = holes.filter(h => h.length > 2).map(h => (area2(h) > 0 ? [...h].reverse() : [...h])).map(h => { let k = 0; h.forEach((p, i) => { if (p[0] > h[k][0]) k = i; }); return [...h.slice(k), ...h.slice(0, k)]; }).sort((a, b) => b[0][0] - a[0][0]);
  for (const h of inner) {
    // From the rightmost point of the hole to the right, to the first edge; then to a corner of the outline that is seen from it.
    const m = h[0]; let bx = Infinity, at = -1;
    for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; if (a[1] > m[1] === b[1] > m[1] && a[1] !== m[1]) continue; if (a[1] === b[1]) continue; const t = (m[1] - a[1]) / (b[1] - a[1]); if (t < 0 || t > 1) continue; const x = a[0] + t * (b[0] - a[0]); if (x >= m[0] - 1e-12 && x < bx) { bx = x; at = a[0] > b[0] ? i : (i + 1) % ring.length; } }
    if (at < 0) continue;
    const I = [bx, m[1]], P = ring[at]; let best = at, bestA = Infinity;
    if (Math.hypot(P[0] - I[0], P[1] - I[1]) > 1e-12) { const tri = P[1] < m[1] ? [m, P, I] : [m, I, P]; ring.forEach((q, i) => { if (i === at || (q[0] === P[0] && q[1] === P[1]) || !inTri(q, tri[0], tri[1], tri[2])) return; const d = Math.hypot(q[0] - m[0], q[1] - m[1]), an = Math.abs(Math.atan2(q[1] - m[1], q[0] - m[0])) + d * 1e-9; if (an < bestA) { bestA = an; best = i; } }); }
    ring = [...ring.slice(0, best + 1), ...h, h[0], ...ring.slice(best)];
  }
  const idx = ring.map((_, i) => i), out: P2[][] = []; let guard = 2 * idx.length + 10;
  while (idx.length > 3 && guard-- > 0) {
    let cut = -1, flat = -1;
    for (let k = 0; k < idx.length; k++) {
      const a = ring[idx[(k + idx.length - 1) % idx.length]], b = ring[idx[k]], c = ring[idx[(k + 1) % idx.length]], s = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(s) < 1e-14 * (1 + Math.abs(a[0]) + Math.abs(a[1]))) { flat = k; continue; } if (s < 0) continue;
      if (idx.some(j => { const p = ring[j]; return p !== a && p !== b && p !== c && !(p[0] === a[0] && p[1] === a[1]) && !(p[0] === b[0] && p[1] === b[1]) && !(p[0] === c[0] && p[1] === c[1]) && inTri(p, a, b, c); })) continue;
      cut = k; out.push([a, b, c]); break;
    }
    if (cut < 0) cut = flat; if (cut < 0) break; idx.splice(cut, 1);
  }
  if (idx.length === 3) { const t = idx.map(i => ring[i]); if (area2(t) > 0) out.push(t); }
  return out;
}

/** A ring with its corners rounded: `r` has a radius for each corner (0 = sharp), for corners that stand out and for those between two parts alike. Null when a radius does not fit between its neighbors. */
export function rounded(ring: P2[], r: number[], perQuarter = 8): P2[] | null {
  const n = ring.length, out: P2[] = [], used = new Float64Array(n);                  // used[i]: length taken of the side from i to i + 1
  for (let i = 0; i < n; i++) {
    const b = ring[i], R = r[i] ?? 0; if (!(R > 0)) { out.push(b); continue; }
    const a = ring[(i + n - 1) % n], c = ring[(i + 1) % n], la = Math.hypot(a[0] - b[0], a[1] - b[1]), lc = Math.hypot(c[0] - b[0], c[1] - b[1]), u = [(a[0] - b[0]) / la, (a[1] - b[1]) / la], w = [(c[0] - b[0]) / lc, (c[1] - b[1]) / lc], half = Math.acos(Math.max(-1, Math.min(1, u[0] * w[0] + u[1] * w[1]))) / 2;
    if (!(half > 1e-6) || half > Math.PI / 2 - 1e-6) { out.push(b); continue; } const t = R / Math.tan(half); used[(i + n - 1) % n] += t; used[i] += t;
    const m = Math.hypot(u[0] + w[0], u[1] + w[1]), d = R / Math.sin(half), o = [b[0] + (u[0] + w[0]) / m * d, b[1] + (u[1] + w[1]) / m * d], a0 = Math.atan2(b[1] + u[1] * t - o[1], b[0] + u[0] * t - o[0]); let sweep = Math.atan2(b[1] + w[1] * t - o[1], b[0] + w[0] * t - o[0]) - a0; while (sweep > Math.PI) sweep -= 2 * Math.PI; while (sweep < -Math.PI) sweep += 2 * Math.PI;
    const k = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) * perQuarter - 1e-9)); for (let j = 0; j <= k; j++) { const q = a0 + sweep * j / k; out.push([o[0] + R * Math.cos(q), o[1] + R * Math.sin(q)]); }
  }
  for (let i = 0; i < n; i++) { const a = ring[i], b = ring[(i + 1) % n]; if (used[i] > Math.hypot(a[0] - b[0], a[1] - b[1]) * (1 + 1e-9)) return null; }
  return tidyRing(out, 1e-9 * Math.max(...ring.map(p => Math.max(Math.abs(p[0]), Math.abs(p[1])))));
}

/** A flat body: an outline with holes in the plane through o (axes x, y), moved along `dir`. Its faces point outward, whether it is moved along or against the normal of the outline. */
export function prism(outer: P2[], holes: P2[][], at: (x: number, y: number, top: boolean) => V3): Mesh {
  const m: Mesh = { k: 'mesh', v: [], f: [] }, put = (p: V3) => { m.v.push(p.x, p.y, p.z); return m.v.length / 3 - 1; }, tri = triangulate2(outer, holes), map = new Map<string, number>();
  const id = (p: P2, top: boolean) => { const k = `${p[0]},${p[1]},${top}`; let i = map.get(k); if (i === undefined) map.set(k, i = put(at(p[0], p[1], top))); return i; };
  for (const t of tri) { m.f.push([id(t[0], true), id(t[1], true), id(t[2], true)], [id(t[2], false), id(t[1], false), id(t[0], false)]); }
  const side = (r: P2[]) => { for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; m.f.push([id(a, false), id(b, false), id(b, true), id(a, true)]); } };
  side(area2(outer) < 0 ? [...outer].reverse() : outer); for (const h of holes) side(area2(h) > 0 ? [...h].reverse() : h);
  const o = at(0, 0, false); if (dot(cross(sub(at(1, 0, false), o), sub(at(0, 1, false), o)), sub(at(0, 0, true), o)) < 0) for (const f of m.f) f.reverse();
  return m;
}

const key = (x: number, y: number, z: number, q: number) => `${Math.round(x / q)},${Math.round(y / q)},${Math.round(z / q)}`;
/** Points on one place become one point (grid of size tol; a point at the border of a cell may stay apart by chance, so a neighbor is looked for). */
export function weldFast(m: Mesh, tol: number): Mesh {
  const n = m.v.length / 3, map = new Map<string, number>(), to = new Int32Array(n), vs: number[] = [], q = 2 * tol;
  for (let i = 0; i < n; i++) {
    const x = m.v[3 * i], y = m.v[3 * i + 1], z = m.v[3 * i + 2]; let j = map.get(key(x, y, z, q));
    if (j === undefined) for (const [dx, dy, dz] of [[tol, 0, 0], [-tol, 0, 0], [0, tol, 0], [0, -tol, 0], [0, 0, tol], [0, 0, -tol]]) { const k = map.get(key(x + dx, y + dy, z + dz, q)); if (k !== undefined && Math.hypot(vs[3 * k] - x, vs[3 * k + 1] - y, vs[3 * k + 2] - z) <= tol) { j = k; break; } }
    if (j === undefined) { j = vs.length / 3; vs.push(x, y, z); map.set(key(x, y, z, q), j); }
    to[i] = j;
  }
  const f: number[][] = []; for (const t of m.f) { const r = t.map(i => to[i]).filter((a, i, l) => a !== l[(i + l.length - 1) % l.length]); if (new Set(r).size >= 3) f.push(r); }
  return { k: 'mesh', v: vs, f };
}
export function boxOf(vs: ArrayLike<number>, min = v(Infinity, Infinity, Infinity), max = v(-Infinity, -Infinity, -Infinity)): { min: V3; max: V3 } {
  for (let i = 0; i < vs.length; i += 3) { min.x = Math.min(min.x, vs[i]); min.y = Math.min(min.y, vs[i + 1]); min.z = Math.min(min.z, vs[i + 2]); max.x = Math.max(max.x, vs[i]); max.y = Math.max(max.y, vs[i + 1]); max.z = Math.max(max.z, vs[i + 2]); }
  return { min, max };
}
/** How often a closed surface goes around a point: 1 inside, 0 outside, −1 inside one that is turned inside out. Sum of the solid angles of its triangles (A. Van Oosterom and J. Strackee, 1983). */
function windings(m: Mesh, p: V3): number {
  let s = 0; const V = m.v;
  for (const f of m.f) for (let i = 1; i + 1 < f.length; i++) {
    const a = 3 * f[0], b = 3 * f[i], c = 3 * f[i + 1], ax = V[a] - p.x, ay = V[a + 1] - p.y, az = V[a + 2] - p.z, bx = V[b] - p.x, by = V[b + 1] - p.y, bz = V[b + 2] - p.z, cx = V[c] - p.x, cy = V[c + 1] - p.y, cz = V[c + 2] - p.z, A = Math.hypot(ax, ay, az), B = Math.hypot(bx, by, bz), C = Math.hypot(cx, cy, cz);
    s += 2 * Math.atan2(ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx), A * B * C + (ax * bx + ay * by + az * bz) * C + (bx * cx + by * cy + bz * cz) * A + (cx * ax + cy * ay + cz * az) * B);
  }
  return s / (4 * Math.PI);
}
/** Pairs of bodies whose faces cross, as “i_j” (“i_i”: a body that crosses itself): every edge against the triangles near it. Touching does not count: where an edge meets the border of a triangle, a point beside it has to lie in both bodies. Null when there are too many to look at. */
function crossings(list: Mesh[], tol: number): Set<string> | null {
  const E: number[][] = [], T: [Mesh, number, number, number, number][] = [], found = new Set<string>(), maybe = new Map<string, V3[]>(); let L = 0;
  list.forEach((m, k) => { const seen = new Set<number>(), N = m.v.length / 3; for (const f of m.f) { for (let i = 1; i + 1 < f.length; i++) T.push([m, f[0], f[i], f[i + 1], k]); for (let i = 0; i < f.length; i++) { const a = f[i], b = f[(i + 1) % f.length], h = a < b ? a * N + b : b * N + a; if (seen.has(h)) continue; seen.add(h); E.push([k, a, b]); L += Math.hypot(m.v[3 * a] - m.v[3 * b], m.v[3 * a + 1] - m.v[3 * b + 1], m.v[3 * a + 2] - m.v[3 * b + 2]); } } });
  if (!E.length) return found; const B = list.map(m => boxOf(m.v)), all = { min: v(Infinity, Infinity, Infinity), max: v(-Infinity, -Infinity, -Infinity) }; for (const b of B) boxOf([b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z], all.min, all.max);
  // Cells of about the length of an edge, larger when a few long triangles would fill too many of them.
  let size = Math.max(1.5 * L / E.length, len(sub(all.max, all.min)) / 1e5); { const span = T.map(t => { const q = [t[1], t[2], t[3]], w = (k: number) => { const x = q.map(i => t[0].v[3 * i + k]); return Math.max(...x) - Math.min(...x); }; return [w(0), w(1), w(2)]; }); while (span.reduce((n, b) => n + (b[0] / size + 1) * (b[1] / size + 1) * (b[2] / size + 1), 0) > 8 * T.length + 1e6) size *= 1.5; }
  const grid = new Map<number, number[]>(), cell = (x: number, o: number) => Math.floor((x - o) / size), K = 131072; let work = 0;
  const range = (m: Mesh, ids: number[], each: (key: number) => void) => { const b = boxOf(ids.flatMap(i => [m.v[3 * i], m.v[3 * i + 1], m.v[3 * i + 2]])), x1 = cell(b.max.x + tol, all.min.x), y1 = cell(b.max.y + tol, all.min.y), z1 = cell(b.max.z + tol, all.min.z); for (let x = cell(b.min.x - tol, all.min.x); x <= x1; x++) for (let y = cell(b.min.y - tol, all.min.y); y <= y1; y++) for (let z = cell(b.min.z - tol, all.min.z); z <= z1; z++) { work++; each(((x + 2) * K + y + 2) * K + z + 2); } };
  T.forEach((t, i) => { if (work < 2e7) range(t[0], [t[1], t[2], t[3]], k => { const l = grid.get(k); if (l) l.push(i); else grid.set(k, [i]); }); });
  const last = new Int32Array(T.length).fill(-1);
  for (let e = 0; e < E.length; e++) {
    const [k, ia, ib] = E[e], m = list[k], a = mv(m, ia), b = mv(m, ib); if (work > 6e7) return null;
    range(m, [ia, ib], key => { for (const i of grid.get(key) ?? []) {
      work++; if (last[i] === e) continue; last[i] = e; const t = T[i], j = t[4], name = k < j ? `${k}_${j}` : `${j}_${k}`; if (found.has(name) || (j === k && (t[1] === ia || t[2] === ia || t[3] === ia || t[1] === ib || t[2] === ib || t[3] === ib))) continue;
      const p = mv(t[0], t[1]), q = mv(t[0], t[2]), r = mv(t[0], t[3]), n0 = cross(sub(q, p), sub(r, p)), A = len(n0); if (!(A > 0)) continue; const n = mul(n0, 1 / A), da = dot(sub(a, p), n), db = dot(sub(b, p), n); if (da > 0 === db > 0 || Math.min(Math.abs(da), Math.abs(db)) < tol) continue;
      const x = add(a, mul(sub(b, a), da / (da - db))), w = [cross(sub(q, p), sub(x, p)), cross(sub(r, q), sub(x, q)), cross(sub(p, r), sub(x, r))].map(c => dot(c, n) / A); if (w.every(c => c > 1e-6)) found.add(name); else if (j !== k && w.every(c => c > -1e-6)) { const l = maybe.get(name); if (!l) maybe.set(name, [x]); else if (l.length < 6) l.push(x); }
    } });
  }
  for (const [name, at] of maybe) {
    if (found.has(name)) continue; const [i, j] = name.split('_').map(Number), h = 100 * tol;
    search: for (const x of at) for (const a of [-h, h]) for (const b of [-0.7 * h, 0.9 * h]) for (const c of [-0.8 * h, 0.6 * h]) { work += list[i].f.length + list[j].f.length; const q = add(x, v(a, b, c)); if (Math.abs(windings(list[i], q)) > 0.5 && Math.abs(windings(list[j], q)) > 0.5) { found.add(name); break search; } }
    if (work > 6e7) return null;
  }
  return found;
}
/**
 * Closed or not, number of bodies, volume, size. Every edge of a closed surface belongs to two faces that run along it in
 * opposite senses. The sign of the volume says whether the faces of a body point outward; a closed surface inside another one
 * that points the other way is a hollow space of it, and its volume is taken away. Bodies that share space are counted in full and reported.
 */
export function meshReport(list: Mesh[], limit = Infinity): { report: MeshReport; bodies: Mesh[] } {
  interface Body { m: Mesh; V: number; ok: boolean; min: V3; max: V3; kids: Body[]; up: Body | null; role: 'solid' | 'hollow' }
  const B: Body[] = [], r: MeshReport = { faces: 0, bodies: 0, closed: true, open: 0, tangled: 0, flipped: 0, size: v(), volume: 0, area: 0, cavities: 0, overlaps: 0, selfCrossing: 0, dropped: 0, checked: true }, all = { min: v(Infinity, Infinity, Infinity), max: v(-Infinity, -Infinity, -Infinity) };
  for (const m0 of list) {
    const b0 = boxOf(m0.v), m = weldFast(m0, Math.max(1e-12, 1e-6 * len(sub(b0.max, b0.min)))), n = m.v.length / 3, up = Int32Array.from({ length: n }, (_, i) => i), root = (i: number): number => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
    boxOf(m.v, all.min, all.max); r.dropped += m0.f.length - m.f.length;
    for (const f of m.f) for (let i = 1; i < f.length; i++) { const a = root(f[0]), b = root(f[i]); if (a !== b) up[b] = a; }
    const parts = new Map<number, number[][]>(); for (const f of m.f) { const k = root(f[0]), l = parts.get(k); if (l) l.push(f); else parts.set(k, [f]); }
    for (const fs of parts.values()) {
      const to = new Map<number, number>(), vs: number[] = [], f = fs.map(t => t.map(i => { let j = to.get(i); if (j === undefined) { j = vs.length / 3; to.set(i, j); vs.push(m.v[3 * i], m.v[3 * i + 1], m.v[3 * i + 2]); } return j; }));
      const edges = new Map<number, [number, number]>(), N = vs.length / 3;
      for (const t of f) for (let i = 0; i < t.length; i++) { const a = t[i], b = t[(i + 1) % t.length], k = a < b ? a * N + b : b * N + a, e = edges.get(k) ?? [0, 0]; e[a < b ? 0 : 1]++; edges.set(k, e); }
      let open = 0, tangled = 0, flipped = 0; for (const [a, b] of edges.values()) { if (a + b === 1) open++; else if (a + b > 2) tangled++; else if (a !== b) flipped++; }
      const o = v(vs[0], vs[1], vs[2]), P = (i: number) => v(vs[3 * i] - o.x, vs[3 * i + 1] - o.y, vs[3 * i + 2] - o.z); let V = 0;
      for (const t of f) for (let i = 1; i + 1 < t.length; i++) { const c = cross(P(t[i]), P(t[i + 1])); V += dot(P(t[0]), c) / 6; r.area += len(cross(sub(P(t[i]), P(t[0])), sub(P(t[i + 1]), P(t[0])))) / 2; }
      const ok = open + tangled + flipped === 0; r.open += open; r.tangled += tangled; r.flipped += flipped; r.faces += f.length; if (!ok) r.closed = false;
      B.push({ m: { k: 'mesh', v: vs, f }, V, ok, ...boxOf(vs), kids: [], up: null, role: 'solid' });
    }
  }
  // ---- bodies in the same place: crossing, one in the other, or a hollow space
  const closed = B.filter(b => b.ok), size = len(sub(all.max, all.min)), tol = 1e-5 * size, over = new Set<string>(); let work = 0;
  if (closed.length && r.faces <= limit) {
    const X = crossings(closed.map(b => b.m), 1e-7 * size); if (!X) r.checked = false; for (const k of X ?? []) { const [i, j] = k.split('_'); if (i === j) r.selfCrossing++; else over.add(k); }
    // Points just under some faces of a body: inside it, and off every face that it shares with a neighbor.
    const probe = (b: Body): V3[] => { const sg = Math.sign(b.V), step = Math.max(1, Math.floor(b.m.f.length / 7)), o: V3[] = []; for (let i = 0; i < b.m.f.length; i += step) { const p = b.m.f[i].map(q => mv(b.m, q)), n = newellNormal(p), c = mul(p.reduce(add), 1 / p.length); o.push(add(c, mul(n, -sg * 2 * tol))); } return o; };
    const within = (a: Body, b: Body) => a.min.x >= b.min.x - tol && a.min.y >= b.min.y - tol && a.min.z >= b.min.z - tol && a.max.x <= b.max.x + tol && a.max.y <= b.max.y + tol && a.max.z <= b.max.z + tol, by = [...closed.keys()].sort((i, j) => Math.abs(closed[i].V) - Math.abs(closed[j].V) || i - j);
    for (let x = 0; x < by.length; x++) for (let y = x + 1; y < by.length; y++) {
      const a = closed[by[x]], b = closed[by[y]], k = by[x] < by[y] ? `${by[x]}_${by[y]}` : `${by[y]}_${by[x]}`; if (a.up || over.has(k) || !within(a, b)) continue;
      const p = probe(a); work += p.length * b.m.f.length; if (work > 3e7) { r.checked = false; continue; } const inside = p.filter(q => Math.abs(windings(b.m, q)) > 0.5).length; if (!inside) continue;
      if (inside === p.length) { a.up = b; b.kids.push(a); } else over.add(k);
    }
  }
  // From the outside in: the other way around than what it lies in = a hollow space, or a body in a hollow space.
  const out: Mesh[] = [], turned = (b: Body, outward: boolean): number[][] => (b.V > 0 === outward ? b.m.f : b.m.f.map(t => [...t].reverse())), done = (b: Body): void => {
    for (const k of b.kids) { if (k.V > 0 !== b.V > 0) k.role = b.role === 'solid' ? 'hollow' : 'solid'; else { k.role = 'solid'; if (b.role === 'solid') over.add(`${closed.indexOf(b)}_${closed.indexOf(k)}`); } }
    if (b.role === 'solid') {
      const m: Mesh = { k: 'mesh', v: [...b.m.v], f: [...turned(b, true)], solid: true }; r.volume += Math.abs(b.V); r.bodies++;
      for (const k of b.kids) if (k.role === 'hollow') { const o = m.v.length / 3; for (const x of k.m.v) m.v.push(x); for (const t of turned(k, false)) m.f.push(t.map(i => i + o)); r.volume -= Math.abs(k.V); r.cavities++; }
      out.push(m);
    }
    b.kids.forEach(done);
  };
  for (const b of B) if (!b.ok) { out.push(b.m); r.bodies++; } else if (!b.up) done(b);
  r.overlaps = over.size; r.size = B.length ? sub(all.max, all.min) : v(); if (!B.length) r.closed = false;
  return { report: r, bodies: out };
}

/** Closed outlines where the plane through o with normal n cuts a body, in the axes ex, ey. */
export function slice(m: Mesh, o: V3, n: V3, ex: V3, ey: V3, tol: number): P2[][] {
  const seg: [string, string][] = [], at = new Map<string, P2>(), d = (i: number) => { const h = dot(sub(mv(m, i), o), n); return h === 0 ? 1e-15 : h; };
  for (const f of m.f) for (let k = 1; k + 1 < f.length; k++) {
    const t = [f[0], f[k], f[k + 1]], h = t.map(d), cut: string[] = [];
    for (let i = 0; i < 3; i++) { const j = (i + 1) % 3; if (h[i] > 0 === h[j] > 0) continue; const a = mv(m, t[i]), b = mv(m, t[j]), s = h[i] / (h[i] - h[j]), p = sub(add(a, mul(sub(b, a), s)), o), q = [dot(p, ex), dot(p, ey)], c = `${Math.round(q[0] / tol)},${Math.round(q[1] / tol)}`; if (!at.has(c)) at.set(c, q); cut.push(c); }
    if (cut.length === 2 && cut[0] !== cut[1]) seg.push([cut[0], cut[1]]);
  }
  return chain(seg).map(r => tidyRing(r.map(c => at.get(c)!), tol)).filter(r => r.length > 2);
}
/** Closed rings from unordered pairs of names. */
export function chain(seg: [string, string][]): string[][] {
  const near = new Map<string, string[]>(), put = (a: string, b: string) => { const l = near.get(a); if (l) l.push(b); else near.set(a, [b]); }, out: string[][] = [];
  const seen = new Set<string>(); for (const [a, b] of seg) { const k = a < b ? a + '|' + b : b + '|' + a; if (seen.has(k)) continue; seen.add(k); put(a, b); put(b, a); }
  for (const start of near.keys()) for (;;) {
    const l = near.get(start)!; if (!l.length) break;
    const ring = [start]; let at = start, ok = false;
    for (let g = 0; g < 1e6; g++) { const nx = near.get(at)?.pop(); if (nx === undefined) break; const back = near.get(nx)!, i = back.indexOf(at); if (i >= 0) back.splice(i, 1); if (nx === start) { ok = true; break; } ring.push(nx); at = nx; }
    if (ok && ring.length > 2) out.push(ring);
  }
  return out;
}

/** A direction in which the edges of a body mostly run, weighted with their length; `but` = only those across it. */
function mainDirection(m: Mesh, but?: V3): V3 | null {
  const dirs: { d: V3; w: number }[] = [], seen = new Set<string>();
  for (const f of m.f) for (let i = 0; i < f.length; i++) {
    const a = f[i], b = f[(i + 1) % f.length], k = a < b ? `${a}_${b}` : `${b}_${a}`; if (seen.has(k)) continue; seen.add(k);
    const e = sub(mv(m, b), mv(m, a)), L = len(e); if (!(L > 0)) continue; let d = mul(e, 1 / L); if (but && Math.abs(dot(d, but)) > 0.02) continue;
    const hit = dirs.find(q => Math.abs(dot(q.d, d)) > 0.99998);
    if (hit) { if (dot(hit.d, d) < 0) d = mul(d, -1); hit.d = unit(add(mul(hit.d, hit.w), mul(d, L))); hit.w += L; } else if (dirs.length < 4000) dirs.push({ d, w: L });
  }
  return dirs.length ? dirs.reduce((a, b) => (b.w > a.w ? b : a)).d : null;
}
export interface BodyMember { a: V3; b: V3; up: V3; outer: P2[]; holes: P2[][]; constant: boolean }
/** The straight member a body stands for: its axis through the centroid of the section in the middle. Null when it is not long and straight. */
export function memberOfBody(m0: Mesh): BodyMember | null {
  const bx = boxOf(m0.v), size = len(sub(bx.max, bx.min)); if (!(size > 0)) return null;
  const m = weldFast(m0, 1e-7 * size); let x = mainDirection(m); if (!x) return null;
  if (x.z < -0.01 || (Math.abs(x.z) <= 0.01 && (x.x < -0.01 || (Math.abs(x.x) <= 0.01 && x.y < 0)))) x = mul(x, -1);
  const o = mul(add(bx.min, bx.max), 0.5), S = [Infinity, -Infinity]; for (let i = 0; i < m.v.length / 3; i++) { const s = dot(sub(mv(m, i), o), x); S[0] = Math.min(S[0], s); S[1] = Math.max(S[1], s); }
  const L = S[1] - S[0], e1 = mainDirection(m, x), e = unit(e1 ? sub(e1, mul(x, dot(e1, x))) : cross(x, Math.abs(x.z) < 0.9 ? v(0, 0, 1) : v(1, 0, 0))), e2 = cross(x, e);
  // The depth direction: of the two directions of the section, the one nearer to vertical; for a column, the y direction of the model.
  const want = Math.abs(x.z) < 0.99 ? v(0, 0, 1) : v(0, 1, 0); let up = Math.abs(dot(e, want)) >= Math.abs(dot(e2, want)) ? e : e2; if (dot(up, want) < 0) up = mul(up, -1);
  const y = cross(up, x), cut = (t: number) => { const c = add(o, mul(x, S[0] + t * L)), r = slice(m, c, x, y, up, 1e-6 * size).sort((a, b) => Math.abs(area2(b)) - Math.abs(area2(a))); return { c, r, A: r.reduce((s, q, i) => s + (i ? -1 : 1) * Math.abs(area2(q)), 0) }; };
  const mid = cut(0.5), q1 = cut(0.27), q3 = cut(0.73); if (!mid.r.length) return null;
  const [outer, ...rest] = mid.r, X = outer.map(p => p[0]), Y = outer.map(p => p[1]), inside = (p: P2) => { let c = false; for (let i = 0, j = outer.length - 1; i < outer.length; j = i++) if (outer[i][1] > p[1] !== outer[j][1] > p[1] && p[0] < (outer[j][0] - outer[i][0]) * (p[1] - outer[i][1]) / (outer[j][1] - outer[i][1]) + outer[i][0]) c = !c; return c; };
  const big = Math.max(Math.max(...X) - Math.min(...X), Math.max(...Y) - Math.min(...Y)); if (big > 1.2 * L || rest.some(h => !inside(h[0]))) return null;
  const c = centroid2(outer, rest), P = add(mid.c, add(mul(y, c.x), mul(up, c.y))), sh = (r: P2[]) => r.map(p => [p[0] - c.x, p[1] - c.y]);
  return { a: sub(P, mul(x, L / 2)), b: add(P, mul(x, L / 2)), up, outer: sh(outer), holes: rest.map(sh), constant: [q1, q3].every(q => Math.abs(q.A - mid.A) < 0.03 * mid.A) };
}
export interface BodyPlate { outer: P2[]; holes: P2[][]; at: (p: P2) => V3; thickness: number }
/** The flat plate a body stands for: its largest flat side moved to the middle of the thickness. Null when it is not one. */
export function plateOfBody(m0: Mesh): BodyPlate | null {
  const bx = boxOf(m0.v), size = len(sub(bx.max, bx.min)); if (!(size > 0)) return null;
  const m = weldFast(m0, 1e-7 * size), faces = m.f.map(f => { const p = f.map(i => mv(m, i)), n = newellNormal(p); let A = 0; for (let i = 1; i + 1 < p.length; i++) A += dot(cross(sub(p[i], p[0]), sub(p[i + 1], p[0])), n) / 2; return { n, A, f, h: dot(p[0], n) }; });
  let V = 0; const o = bx.min; for (const q of faces) V += q.A * (q.h - dot(o, q.n)) / 3;
  // Some programs write all faces inward.
  if (V < 0) { V = -V; for (const q of faces) { q.n = mul(q.n, -1); q.h = -q.h; q.f = [...q.f].reverse(); } }
  const sides: { n: V3; h: number; A: number; l: number[][] }[] = [];
  for (const q of faces) { const s = sides.find(t => dot(t.n, q.n) > 0.9999 && Math.abs(t.h - q.h) < 1e-5 * size); if (s) { s.A += q.A; s.l.push(q.f); } else sides.push({ n: q.n, h: q.h, A: q.A, l: [q.f] }); }
  const top = sides.reduce((a, b) => (b.A > a.A * 1.000001 ? b : a), sides[0]); if (!top) return null;
  let t = 0; for (let i = 0; i < m.v.length / 3; i++) t = Math.max(t, top.h - dot(mv(m, i), top.n));
  if (!(t > 0) || t > 0.5 * Math.sqrt(top.A) || Math.abs(V - top.A * t) > 0.12 * V) return null;
  const edge = new Map<string, [number, number, number]>(); for (const f of top.l) for (let i = 0; i < f.length; i++) { const a = f[i], b = f[(i + 1) % f.length], k = a < b ? `${a}_${b}` : `${b}_${a}`, e = edge.get(k); if (e) e[2]++; else edge.set(k, [a, b, 1]); }
  const long = [...edge.values()].filter(e => e[2] === 1), rings = chain(long.map(e => [String(e[0]), String(e[1])])); if (!rings.length) return null;
  const le = long.map(e => sub(mv(m, e[1]), mv(m, e[0]))).reduce((a, b) => (len(b) > len(a) * 1.000001 ? b : a)), x = unit(le), y = cross(top.n, x), c = mv(m, long[0][0]), base = sub(c, mul(top.n, t / 2));
  const flat = rings.map(r => tidyRing(r.map(i => { const p = sub(mv(m, Number(i)), c); return [dot(p, x), dot(p, y)]; }), 1e-6 * size)).filter(r => r.length > 2).sort((a, b) => Math.abs(area2(b)) - Math.abs(area2(a))); if (!flat.length) return null;
  return { outer: flat[0], holes: flat.slice(1), at: p => add(base, add(mul(x, p[0]), mul(y, p[1]))), thickness: t };
}
/** The middle surface of a plate as a mesh: one quad for a rectangle, otherwise triangles. */
export function plateMesh(outer: P2[], holes: P2[][], at: (p: P2) => V3): Mesh {
  const m: Mesh = { k: 'mesh', v: [], f: [] }, map = new Map<string, number>(), id = (p: P2) => { const k = p[0] + ',' + p[1]; let i = map.get(k); if (i === undefined) { const q = at(p); i = m.v.length / 3; m.v.push(q.x, q.y, q.z); map.set(k, i); } return i; };
  const ccw = area2(outer) < 0 ? [...outer].reverse() : outer, convex = ccw.every((a, i) => { const b = ccw[(i + 1) % ccw.length], c = ccw[(i + 2) % ccw.length]; return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) > 0; });
  if (ccw.length === 4 && !holes.length && convex) m.f.push(ccw.map(id)); else for (const t of triangulate2(outer, holes)) m.f.push(t.map(id));
  return m;
}

const inside2 = (p: P2, r: P2[]): boolean => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > p[1] !== r[j][1] > p[1] && p[0] < (r[j][0] - r[i][0]) * (p[1] - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
/**
 * The same with triangles of about one size, for plates that are not rectangles: points along the edges and in a staggered
 * grid inside, joined by a Delaunay triangulation. When that does not fill the outline exactly, the plain triangles are used.
 */
export function plateMeshSized(outer: P2[], holes: P2[][], at: (p: P2) => V3, size: number): Mesh {
  const plainMesh = plateMesh(outer, holes, at); if (plainMesh.f.length === 1 && plainMesh.f[0].length === 4) return plainMesh;
  const pts: P2[] = [], A = Math.abs(area2(outer)) - holes.reduce((t, h) => t + Math.abs(area2(h)), 0), rings = [outer, ...holes]; if (A / size ** 2 > 4000) return plainMesh;
  for (const r of rings) r.forEach((a, i) => { const b = r[(i + 1) % r.length], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / size - 1e-6)); for (let k = 0; k < n; k++) pts.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); });
  const edge = pts.length, x0 = Math.min(...outer.map(p => p[0])), x1 = Math.max(...outer.map(p => p[0])), y0 = Math.min(...outer.map(p => p[1])), y1 = Math.max(...outer.map(p => p[1])), dy = size * Math.sqrt(3) / 2;
  for (let j = 1; y0 + (j - 0.4) * dy < y1; j++) for (let i = 0; x0 + i * size < x1; i++) { const p = [x0 + (i + (j % 2 ? 0.27 : 0.77)) * size, y0 + (j - 0.4) * dy]; if (!inside2(p, outer) || holes.some(h => inside2(p, h))) continue; let near = false; for (let k = 0; k < edge && !near; k++) near = Math.hypot(pts[k][0] - p[0], pts[k][1] - p[1]) < 0.55 * size; if (!near) pts.push(p); }
  const tri = delaunay(pts.map(p => v(p[0], p[1]))).map(t => t.map(i => pts[i])).filter(t => { const c = [(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3]; return Math.abs(area2(t)) > 1e-9 * size * size && inside2(c, outer) && !holes.some(h => inside2(c, h)); });
  // Filled exactly: the areas agree and the free edges of the triangles are the edges of the outline.
  const sum = tri.reduce((t, q) => t + Math.abs(area2(q)), 0), n = new Map<string, number>(), id = new Map(pts.map((p, i) => [p, i])); for (const t of tri) for (let i = 0; i < 3; i++) { const a = id.get(t[i])!, b = id.get(t[(i + 1) % 3])!, k = a < b ? `${a}_${b}` : `${b}_${a}`; n.set(k, (n.get(k) ?? 0) + 1); } const rim = [...n.values()].filter(x => x === 1).length;
  if (Math.abs(sum - A) > 1e-6 * A || rim !== edge || pts.length < 3) return plainMesh;
  const m: Mesh = { k: 'mesh', v: pts.flatMap(p => { const q = at(p); return [q.x, q.y, q.z]; }), f: tri.map(t => (area2(t) > 0 ? t : [t[0], t[2], t[1]]).map(p => id.get(p)!)) }; return m;
}
/** An element size for the Shell component, which halves every face until the longest edge fits: near the wanted one, but never more than about 5,000 elements. */
export function shellSize(m: Mesh, want: number): number {
  let e = 0, n = 0, tri = false; for (const f of m.f) { n += f.length; if (f.length !== 4) tri = true; for (let i = 0; i < f.length; i++) e = Math.max(e, len(sub(mv(m, f[i]), mv(m, f[(i + 1) % f.length])))); }
  let size = Math.max(want, tri ? e / 2 * 1.3 : 0); for (let g = 0; g < 40 && (tri ? n : m.f.length) * 4 ** Math.max(0, Math.ceil(Math.log2((tri ? e / 2 * 1.2 : e) / size))) > 5000; g++) size *= 1.3; return size;
}

/** Names the usual shapes, so that the canvas gets a section with its sizes and not a list of corners. Coordinates in meters about the centroid. */
export function recognize(outer: P2[], holes: P2[][]): SectionSpec {
  const X = outer.map(p => p[0]), Y = outer.map(p => p[1]), b = Math.max(...X) - Math.min(...X), h = Math.max(...Y) - Math.min(...Y), tol = 1e-3 * Math.max(b, h), x0 = Math.min(...X), y0 = Math.min(...Y), eq = (p: number, q: number) => Math.abs(p - q) <= tol, r5 = (x: number) => Math.round(x * 1e5) / 1e5;
  const square = (r: P2[]) => r.length === 4 && r.every((p, i) => { const q = r[(i + 1) % 4]; return eq(p[0], q[0]) || eq(p[1], q[1]); });
  const round = (r: P2[]): number => { if (r.length < 12) return 0; const c = centroid2(r), d = r.map(p => Math.hypot(p[0] - c.x, p[1] - c.y)), R = Math.max(...d); return R - Math.min(...d) < 2e-3 * R + 1e-6 ? 2 * R : 0; };
  if (square(outer)) {
    if (!holes.length) return { kind: 'rect', b: r5(b), h: r5(h) };
    if (holes.length === 1 && square(holes[0])) { const q = holes[0], l = Math.min(...q.map(p => p[0])) - x0, rr = x0 + b - Math.max(...q.map(p => p[0])), d = Math.min(...q.map(p => p[1])) - y0, u = y0 + h - Math.max(...q.map(p => p[1])); if ([rr, d, u].every(t => eq(t, l))) return { kind: 'rhs', b: r5(b), h: r5(h), t: r5(l) }; }
  }
  const D = round(outer); if (D && !holes.length) return { kind: 'circle', d: r5(D) };
  if (D && holes.length === 1) { const d = round(holes[0]); if (d) return { kind: 'tube', d: r5(D), t: r5((D - d) / 2) }; }
  if (outer.length === 12 && !holes.length) {
    const ys = [...new Set(Y.map(y => Math.round((y - y0) / tol)))].sort((p, q) => p - q).map(k => k * tol), xs = [...new Set(X.map(x => Math.round((x - x0) / tol)))].sort((p, q) => p - q).map(k => k * tol);
    if (ys.length === 4 && xs.length === 4 && eq(ys[1], ys[3] - ys[2]) && eq(xs[1], xs[3] - xs[2])) { const u = [...new Set(Y)].sort((p, q) => p - q), w = X.map(x => Math.abs(x)).sort((p, q) => p - q), tf = (u.find(y => y - y0 > tol * 2) ?? y0) - y0, tw = 2 * w[0]; const area = Math.abs(area2(outer)); if (Math.abs(area - (2 * b * tf + (h - 2 * tf) * tw)) < 2e-3 * area) return { kind: 'i', h: r5(h), b: r5(b), tw: r5(tw), tf: r5(tf) }; }
  }
  return { kind: 'outline', outer: outer.map(p => p.map(r5)), holes: holes.map(q => q.map(p => p.map(r5))) };
}
