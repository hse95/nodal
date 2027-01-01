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

/** A flat body: an outline with holes in the plane through o (axes x, y), moved along `dir`. */
export function prism(outer: P2[], holes: P2[][], at: (x: number, y: number, top: boolean) => V3): Mesh {
  const m: Mesh = { k: 'mesh', v: [], f: [] }, put = (p: V3) => { m.v.push(p.x, p.y, p.z); return m.v.length / 3 - 1; }, tri = triangulate2(outer, holes), map = new Map<string, number>();
  const id = (p: P2, top: boolean) => { const k = `${p[0]},${p[1]},${top}`; let i = map.get(k); if (i === undefined) map.set(k, i = put(at(p[0], p[1], top))); return i; };
  for (const t of tri) { m.f.push([id(t[0], true), id(t[1], true), id(t[2], true)], [id(t[2], false), id(t[1], false), id(t[0], false)]); }
  const side = (r: P2[]) => { for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; m.f.push([id(a, false), id(b, false), id(b, true), id(a, true)]); } };
  side(area2(outer) < 0 ? [...outer].reverse() : outer); for (const h of holes) side(area2(h) > 0 ? [...h].reverse() : h);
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
/** Closed or not, number of bodies, volume, size. Every edge of a closed surface belongs to two faces that run along it in opposite senses. */
export function meshReport(list: Mesh[]): { report: MeshReport; bodies: Mesh[] } {
  const bodies: Mesh[] = [], r: MeshReport = { faces: 0, bodies: 0, closed: true, open: 0, tangled: 0, flipped: 0, size: v(), volume: 0, area: 0 }, all = { min: v(Infinity, Infinity, Infinity), max: v(-Infinity, -Infinity, -Infinity) };
  for (const m0 of list) {
    const b0 = boxOf(m0.v), m = weldFast(m0, Math.max(1e-12, 1e-6 * len(sub(b0.max, b0.min)))), n = m.v.length / 3, up = Int32Array.from({ length: n }, (_, i) => i), root = (i: number): number => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
    boxOf(m.v, all.min, all.max);
    for (const f of m.f) for (let i = 1; i < f.length; i++) { const a = root(f[0]), b = root(f[i]); if (a !== b) up[b] = a; }
    const parts = new Map<number, number[][]>(); for (const f of m.f) { const k = root(f[0]), l = parts.get(k); if (l) l.push(f); else parts.set(k, [f]); }
    for (const fs of parts.values()) {
      const to = new Map<number, number>(), vs: number[] = [], f = fs.map(t => t.map(i => { let j = to.get(i); if (j === undefined) { j = vs.length / 3; to.set(i, j); vs.push(m.v[3 * i], m.v[3 * i + 1], m.v[3 * i + 2]); } return j; }));
      const edges = new Map<number, [number, number]>(), N = vs.length / 3;
      for (const t of f) for (let i = 0; i < t.length; i++) { const a = t[i], b = t[(i + 1) % t.length], k = a < b ? a * N + b : b * N + a, e = edges.get(k) ?? [0, 0]; e[a < b ? 0 : 1]++; edges.set(k, e); }
      let open = 0, tangled = 0, flipped = 0; for (const [a, b] of edges.values()) { if (a + b === 1) open++; else if (a + b > 2) tangled++; else if (a !== b) flipped++; }
      const o = v(vs[0], vs[1], vs[2]), P = (i: number) => v(vs[3 * i] - o.x, vs[3 * i + 1] - o.y, vs[3 * i + 2] - o.z); let V = 0;
      for (const t of f) for (let i = 1; i + 1 < t.length; i++) { const c = cross(P(t[i]), P(t[i + 1])); V += dot(P(t[0]), c) / 6; r.area += len(cross(sub(P(t[i]), P(t[0])), sub(P(t[i + 1]), P(t[0])))) / 2; }
      r.open += open; r.tangled += tangled; r.flipped += flipped; r.faces += f.length; if (open + tangled + flipped === 0) r.volume += Math.abs(V); else r.closed = false;
      // Normals outward, so that the next component finds the inside.
      bodies.push({ k: 'mesh', v: vs, f: V < 0 && open + tangled + flipped === 0 ? f.map(t => [...t].reverse()) : f, ...(open + tangled + flipped === 0 ? { solid: true } : {}) });
    }
  }
  r.bodies = bodies.length; r.size = bodies.length ? sub(all.max, all.min) : v(); if (!bodies.length) r.closed = false;
  return { report: r, bodies };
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
  let V = 0; const o = bx.min; for (const q of faces) V += q.A * (q.h - dot(o, q.n)) / 3; V = Math.abs(V);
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
