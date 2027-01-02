/** Closed bodies from profiles: triangles for outlines of any shape with holes, revolved bodies, cones, and prisms. */
import { V3, v, add, sub, mul, dot, cross, unit, len, Plane, planePoint } from './vec';
import type { Mesh } from './mesh';

type P2 = [number, number];
const area2 = (p: P2[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;
const turn = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
/**
 * Triangles of a polygon with holes, by cutting off ears (G. H. Meisters, "Polygons have ears", Amer. Math. Monthly 82,
 * 1975); every hole is first joined to the outline by a double edge. Returns index triples into the points of the outline
 * followed by those of the holes, counter-clockwise.
 */
export function fillPolygon(outer: P2[], holes: P2[][] = []): number[][] {
  const pts: P2[] = [...outer, ...holes.flat()]; let ring = outer.map((_, i) => i); if (area2(outer) < 0) ring.reverse();
  let base = outer.length; const inner = holes.map(h => { const r = h.map((_, i) => base + i); base += h.length; if (area2(h) > 0) r.reverse(); return r; });
  const cuts = (a: P2, b: P2, c: P2, d: P2) => { const s = turn(a, b, c), t = turn(a, b, d), u = turn(c, d, a), w = turn(c, d, b); return s > 0 !== t > 0 && u > 0 !== w > 0 && s !== 0 && t !== 0 && u !== 0 && w !== 0; };
  for (const h of inner.sort((a, b) => Math.max(...b.map(i => pts[i][0])) - Math.max(...a.map(i => pts[i][0])))) {
    // The shortest bridge that crosses no edge.
    const all = [ring, h, ...inner.filter(q => q !== h)], pairs: [number, number, number][] = []; ring.forEach((a, i) => h.forEach((b, j) => pairs.push([Math.hypot(pts[a][0] - pts[b][0], pts[a][1] - pts[b][1]), i, j]))); pairs.sort((x, y) => x[0] - y[0]);
    const ok = pairs.find(([, i, j]) => { const a = pts[ring[i]], b = pts[h[j]], p = pts[ring[(i + ring.length - 1) % ring.length]], n = pts[ring[(i + 1) % ring.length]], convex = turn(p, a, n) >= 0, insideA = convex ? turn(a, n, b) > 0 && turn(p, a, b) > 0 : !(turn(a, n, b) <= 0 && turn(p, a, b) <= 0); return insideA && all.every(r => r.every((q, k) => { const c = pts[q], d = pts[r[(k + 1) % r.length]]; return !cuts(a, b, c, d); })); });
    if (!ok) throw new Error('A hole of the outline touches or crosses its edge'); const [, i, j] = ok; ring = [...ring.slice(0, i + 1), ...h.slice(j), ...h.slice(0, j + 1), ...ring.slice(i)];
  }
  const out: number[][] = []; let guard = 0;
  while (ring.length > 3 && guard++ < 1e5) {
    let best = -1, bestQ = -Infinity; const n = ring.length;
    for (let i = 0; i < n; i++) {
      const a = pts[ring[(i + n - 1) % n]], b = pts[ring[i]], c = pts[ring[(i + 1) % n]], t = turn(a, b, c); if (!(t > 0)) continue;
      const q = t / Math.max((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2, (c[0] - b[0]) ** 2 + (c[1] - b[1]) ** 2, (a[0] - c[0]) ** 2 + (a[1] - c[1]) ** 2); if (q <= bestQ) continue;
      let free = true; for (let k = 0; k < n && free; k++) { const r = ring[k], p = pts[r]; if (p === a || p === b || p === c || (p[0] === a[0] && p[1] === a[1]) || (p[0] === b[0] && p[1] === b[1]) || (p[0] === c[0] && p[1] === c[1])) continue; if (turn(a, b, p) >= 0 && turn(b, c, p) >= 0 && turn(c, a, p) >= 0) free = false; }
      if (free) { best = i; bestQ = q; }
    }
    if (best < 0) { const k = ring.findIndex((_, i) => turn(pts[ring[(i + n - 1) % n]], pts[ring[i]], pts[ring[(i + 1) % n]]) === 0); if (k < 0) throw new Error('The outline crosses itself'); ring.splice(k, 1); continue; }
    out.push([ring[(best + n - 1) % n], ring[best], ring[(best + 1) % n]]); ring.splice(best, 1);
  }
  if (ring.length === 3 && turn(pts[ring[0]], pts[ring[1]], pts[ring[2]]) > 0) out.push(ring); return out;
}
/** A prism over an outline with holes, from the plane at `a` to the one at `b`; u and w are the axes of the outline, with u × w along b − a. */
export function prism(outer: number[][], holes: number[][][], a: V3, b: V3, u: V3, w: V3): Mesh {
  const ccw = (p: number[][], on: boolean) => (area2(p as P2[]) > 0 === on ? p : [...p].reverse()), O = ccw(outer, true), H = holes.map(h => ccw(h, false)), flat = [...O, ...H.flat()], n = flat.length, at = (o: V3, p: number[]) => add(o, add(mul(u, p[0]), mul(w, p[1]))), pts = [...flat.map(p => at(a, p)), ...flat.map(p => at(b, p))], f: number[][] = [];
  for (const t of fillPolygon(O as P2[], H as P2[][])) { f.push([t[0], t[2], t[1]], t.map(i => i + n)); }
  let s = 0; for (const r of [O, ...H]) { for (let i = 0; i < r.length; i++) { const j = s + (i + 1) % r.length, k = s + i; f.push([k, j, n + j, n + k]); } s += r.length; }
  return { k: 'mesh', v: pts.flatMap(p => [p.x, p.y, p.z]), f, solid: true };
}
/** A cone or a frustum standing on a plane. */
export function cone(plane: Plane, r0: number, r1: number, h: number, n: number): Mesh {
  if (!(r0 >= 0 && r1 >= 0 && r0 + r1 > 0) || !(h > 0)) throw new Error('The radii must not be negative, one must be larger than zero, and the height must be positive');
  const pts: V3[] = [], f: number[][] = [], ring = (r: number, z: number) => { const s = pts.length; if (r === 0) { pts.push(planePoint(plane, 0, 0, z)); return s; } for (let i = 0; i < n; i++) { const a = 2 * Math.PI * i / n; pts.push(planePoint(plane, r * Math.cos(a), r * Math.sin(a), z)); } return s; }, a = ring(r0, 0), b = ring(r1, h);
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; if (r0 > 0 && r1 > 0) f.push([a + i, a + j, b + j, b + i]); else if (r0 > 0) f.push([a + i, a + j, b]); else f.push([a, b + j, b + i]); }
  if (r0 > 0) for (let i = 1; i + 1 < n; i++) f.push([a, a + i + 1, a + i]); if (r1 > 0) for (let i = 1; i + 1 < n; i++) f.push([b, b + i, b + i + 1]);
  return { k: 'mesh', v: pts.flatMap(p => [p.x, p.y, p.z]), f, solid: true };
}
/** A body made by turning a closed plane profile about an axis in its plane. */
export function revolveSolid(profile: V3[], o: V3, axis: V3, angle: number, n: number): Mesh {
  const z = unit(axis), rel = profile.map(p => sub(p, o)), h = rel.map(p => dot(p, z)), rad = rel.map((p, i) => sub(p, mul(z, h[i]))), size = Math.max(...rel.map(len)), far = rad.reduce((a, b) => (len(b) > len(a) ? b : a)); if (!(len(far) > 1e-9 * size)) throw new Error('The profile lies on the axis');
  const x = unit(far), y = cross(z, x), r = rad.map(p => dot(p, x)); if (rad.some(p => Math.abs(dot(p, y)) > 1e-6 * size)) throw new Error('The profile must lie in a plane that holds the axis'); if (r.some(q => q < -1e-9 * size)) throw new Error('The profile must lie on one side of the axis');
  const full = Math.abs(angle) >= 2 * Math.PI - 1e-9, a = full ? 2 * Math.PI : Math.abs(angle); if (!(a > 1e-6)) throw new Error('The angle must not be zero');
  let P = h.map((q, i): P2 => [r[i] < 1e-9 * size ? 0 : r[i], q]); if (area2(P) < 0) P = P.reverse(); const m = P.length, k = Math.max(3, Math.ceil(n * a / (2 * Math.PI) - 1e-9)), s = angle < 0 && !full ? -1 : 1, pts: V3[] = [], f: number[][] = [], id: number[][] = [], rows = full ? k : k + 1, axisAt = new Map<number, number>();
  for (let j = 0; j < rows; j++) { const t = s * a * j / k, c = Math.cos(t), q = Math.sin(t); id.push(P.map(([R, H], i) => { if (R === 0) { const was = axisAt.get(i); if (was !== undefined) return was; axisAt.set(i, pts.length); } pts.push(add(o, add(mul(z, H), add(mul(x, R * c), mul(y, R * q))))); return pts.length - 1; })); }
  // (r, h) counter-clockwise, turned from x towards y: outward is (r, h, turned) in this order.
  const put = (l: number[]) => { const u = l.filter((q, i) => q !== l[(i + l.length - 1) % l.length]); if (new Set(u).size > 2) f.push(s > 0 ? u : u.reverse()); };
  for (let j = 0; j < k; j++) { const A = id[j], B = id[(j + 1) % rows]; for (let i = 0; i < m; i++) { const q = (i + 1) % m; put([A[i], B[i], B[q], A[q]]); } }
  if (!full) { const t = fillPolygon(P); for (const q of t) { put(q.map(i => id[0][i])); put([q[0], q[2], q[1]].map(i => id[k][i])); } }
  return { k: 'mesh', v: pts.flatMap(p => [p.x, p.y, p.z]), f, solid: true };
}
/** Triangles of a plane loop of points of a mesh, for caps whose outline is not convex; null when a fan from the middle is right. */
export function fillLoop(pts: V3[], n: V3): number[][] | null {
  const z = unit(n), c = mul(pts.reduce((a, b) => add(a, b), v()), 1 / pts.length); if (pts.every((p, i) => dot(cross(sub(p, c), sub(pts[(i + 1) % pts.length], c)), z) > 0)) return null;
  const x = unit(sub(pts[1], pts[0])), y = cross(z, x); try { return fillPolygon(pts.map(p => [dot(sub(p, c), x), dot(sub(p, c), y)])); } catch { return null; }
}
export { v };
