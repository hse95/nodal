/**
 * Better tetrahedra after the Delaunay step, which leaves flat ones (slivers) among good points: edges and faces are
 * exchanged and vertices moved as long as the worst tetrahedron involved gets better (L. A. Freitag and C. Ollivier-Gooch,
 * "Tetrahedral mesh improvement using swapping and smoothing", Int. J. Numer. Meth. Engng 40, 1997; B. M. Klingner and
 * J. R. Shewchuk, "Aggressive tetrahedral mesh improvement", 16th Int. Meshing Roundtable, 2007; for the removal of an edge
 * with many tetrahedra around it: J. R. Shewchuk, "Two discrete optimization algorithms for the topological improvement of
 * tetrahedral meshes", 2002). The measure is the smallest sine of the six angles between the faces.
 *
 * Vertices on the surface move along it, and edges on it are turned, by the rules of SurfaceMesh.
 */
import { SurfaceMesh, key2 } from './remesh';

const EDGE = [[0, 1, 2, 3], [0, 2, 3, 1], [0, 3, 1, 2], [1, 2, 0, 3], [1, 3, 2, 0], [2, 3, 0, 1]], FACE = [[1, 2, 3], [0, 3, 2], [0, 1, 3], [0, 2, 1]];

export class TetMesh {
  T: number[]; star: number[][]; private stamp: Int32Array; private tick = 0;
  /** `P`: coordinates, the vertices of the surface first (shared numbers with `M`). */
  constructor(public P: Float64Array, tets: number[], readonly M: SurfaceMesh) {
    this.T = tets; const n = P.length / 3; this.star = Array.from({ length: n }, () => []); for (let t = 0; t < tets.length / 4; t++) for (let k = 0; k < 4; k++) this.star[tets[4 * t + k]].push(t); this.stamp = new Int32Array(n);
  }
  get ns(): number { return this.M.star.length; }
  /** Smallest sine of the angles between faces, or the negative volume share when the tetrahedron is turned inside out. */
  q(a: number, b: number, c: number, d: number): number {
    const P = this.P; a *= 3; b *= 3; c *= 3; d *= 3;
    const bx = P[b] - P[a], by = P[b + 1] - P[a + 1], bz = P[b + 2] - P[a + 2], cx = P[c] - P[a], cy = P[c + 1] - P[a + 1], cz = P[c + 2] - P[a + 2], dx = P[d] - P[a], dy = P[d + 1] - P[a + 1], dz = P[d + 2] - P[a + 2];
    // Area vectors of the faces at a, and of the one opposite (their sum).
    const ux = cy * dz - cz * dy, uy = cz * dx - cx * dz, uz = cx * dy - cy * dx, vx = dy * bz - dz * by, vy = dz * bx - dx * bz, vz = dx * by - dy * bx, wx = by * cz - bz * cy, wy = bz * cx - bx * cz, wz = bx * cy - by * cx;
    const V = bx * ux + by * uy + bz * uz, lb = bx * bx + by * by + bz * bz, lc = cx * cx + cy * cy + cz * cz, ld = dx * dx + dy * dy + dz * dz;
    if (!(V > 0)) return -1e-9 + V / (lb + lc + ld) ** 1.5;
    const sx = ux + vx + wx, sy = uy + vy + wy, sz = uz + vz + wz, B = ux * ux + uy * uy + uz * uz, C = vx * vx + vy * vy + vz * vz, D = wx * wx + wy * wy + wz * wz, A = sx * sx + sy * sy + sz * sz;
    const bc = (cx - bx) ** 2 + (cy - by) ** 2 + (cz - bz) ** 2, bd = (dx - bx) ** 2 + (dy - by) ** 2 + (dz - bz) ** 2, cd = (dx - cx) ** 2 + (dy - cy) ** 2 + (dz - cz) ** 2;
    // sin θ = V6 · l / (|n1| |n2|), squared; the edge between two faces is the one of the two corners not opposite to them.
    return V * Math.sqrt(Math.min(lb / (C * D), lc / (B * D), ld / (B * C), bc / (A * D), bd / (A * C), cd / (A * B)));
  }
  qt(t: number): number { const T = this.T; return this.q(T[4 * t], T[4 * t + 1], T[4 * t + 2], T[4 * t + 3]); }
  get count(): number { return this.T.length / 4; }
  alive(t: number): boolean { return this.T[4 * t] >= 0; }
  private kill(t: number): void { for (let k = 0; k < 4; k++) { const s = this.star[this.T[4 * t + k]], i = s.indexOf(t); s[i] = s[s.length - 1]; s.pop(); } for (let k = 0; k < 4; k++) this.T[4 * t + k] = -1; }
  private make(a: number, b: number, c: number, d: number): void { const t = this.count; this.T.push(a, b, c, d); this.star[a].push(t); this.star[b].push(t); this.star[c].push(t); this.star[d].push(t); }
  private onSurface(a: number, b: number): boolean { return a < this.ns && b < this.ns && this.M.around(a, b)[0] >= 0; }

  /** Take out edge ab: the ring of corners around it is filled with the best triangles, each joined to a and to b. */
  removeEdge(a: number, b: number): boolean {
    const next = new Map<number, number>(), T = this.T, ring: number[] = [], old: number[] = []; let was = Infinity;
    for (const t of this.star[a]) {
      let i = -1, j = -1; for (let k = 0; k < 4; k++) { if (T[4 * t + k] === a) i = k; else if (T[4 * t + k] === b) j = k; } if (j < 0) continue;
      // (a, b, c, d) positive: c before d around the axis a → b.
      for (const e of EDGE) { if (e[0] === i && e[1] === j) next.set(T[4 * t + e[2]], T[4 * t + e[3]]); else if (e[0] === j && e[1] === i) next.set(T[4 * t + e[3]], T[4 * t + e[2]]); }
      old.push(t); was = Math.min(was, this.qt(t));
    }
    const m = old.length; if (m > 9 || m < 1) return false;
    const rim = this.onSurface(a, b); let start = next.keys().next().value as number;
    if (rim) { if (this.M.hard.has(key2(a, b))) return false; const ends = new Set(next.values()); for (const c of next.keys()) if (!ends.has(c)) start = c; } else if (m < 3) return false;
    for (let c: number | undefined = start; c !== undefined && ring.length < m + (rim ? 1 : 0); c = next.get(c)) ring.push(c);
    const n = ring.length; if (n !== m + (rim ? 1 : 0)) return false;
    const fill: [number, number, number][] = []; let best = Infinity;
    if (n > 2) {
      const Q = Array.from({ length: n }, () => new Float64Array(n).fill(Infinity)), mid = Array.from({ length: n }, () => new Int32Array(n));
      for (let w = 2; w < n; w++) for (let i = 0; i + w < n; i++) { const j = i + w; let q0 = -Infinity; for (let k = i + 1; k < j; k++) { const lim = Math.min(Q[i][k], Q[k][j]); if (lim <= q0) continue; const q = Math.min(lim, this.q(ring[i], ring[k], ring[j], b), this.q(ring[k], ring[i], ring[j], a)); if (q > q0) { q0 = q; mid[i][j] = k; } } Q[i][j] = q0; }
      best = Q[0][n - 1]; if (!(best > was * 1.0001 + 1e-9)) return false;
      const st = [[0, n - 1]]; while (st.length) { const [i, j] = st.pop()!; if (j - i < 2) continue; const k = mid[i][j]; fill.push([ring[i], ring[k], ring[j]]); st.push([i, k], [k, j]); }
    }
    if (rim) { const c = ring[0], d = ring[n - 1]; if (this.star[c].some(t => { for (let k = 0; k < 4; k++) if (T[4 * t + k] === d) return !old.includes(t); return false; })) return false; if (!this.M.flip(a, b, false)) return false; }
    for (const t of old) this.kill(t);
    for (const [x, y, z] of fill) { this.make(x, y, z, b); this.make(y, x, z, a); }
    return true;
  }
  /** Replace the face between two tetrahedra by an edge: two become three. */
  removeFace(t: number, k: number): boolean {
    const T = this.T, f = FACE[k].map(i => T[4 * t + i]), d = T[4 * t + k]; let u = -1;
    for (const s of this.star[f[0]]) if (s !== t) { let n = 0; for (let i = 0; i < 4; i++) { const v = T[4 * s + i]; if (v === f[1] || v === f[2]) n++; } if (n === 2) { u = s; break; } }
    if (u < 0) return false;
    let e = -1; for (let i = 0; i < 4; i++) { const v = T[4 * u + i]; if (!f.includes(v)) e = v; }
    const was = Math.min(this.qt(t), this.qt(u)), q = Math.min(...[0, 1, 2].map(i => this.q(f[i], f[(i + 1) % 3], d, e))), r = Math.min(...[0, 1, 2].map(i => this.q(f[(i + 1) % 3], f[i], d, e))), best = Math.max(q, r);
    if (!(best > was * 1.0001 + 1e-9)) return false;
    this.kill(t); this.kill(u); for (let i = 0; i < 3; i++) { const x = f[i], y = f[(i + 1) % 3]; if (q >= r) this.make(x, y, d, e); else this.make(y, x, d, e); }
    return true;
  }
  worstAt(v: number): number { let m = Infinity; for (const t of this.star[v]) { const q = this.qt(t); if (q < m) m = q; } return m; }
  /** Join an inner vertex to one of its neighbors. */
  contract(v: number, u: number): boolean {
    if (v < this.ns) return false; const T = this.T, was = this.worstAt(v); let now = Infinity; const keep: number[][] = [];
    for (const t of this.star[v]) { const c = [T[4 * t], T[4 * t + 1], T[4 * t + 2], T[4 * t + 3]]; if (c.includes(u)) continue; const n = c.map(x => (x === v ? u : x)); now = Math.min(now, this.q(n[0], n[1], n[2], n[3])); if (!(now > was * 1.0001 + 1e-9)) return false; keep.push(n); }
    for (const t of [...this.star[v]]) this.kill(t); for (const n of keep) this.make(n[0], n[1], n[2], n[3]); return true;
  }
  /** Put a new vertex in the middle of a tetrahedron's worst edge inside the body. */
  /** Move a vertex to where the worst tetrahedron around it is best, by trying steps that get smaller. */
  move(v: number, target: number): boolean {
    const P = this.P, M = this.M, st = this.star[v]; if (!st.length) return false; const cv = v < this.ns ? M.curveOf[v] : -9; if (cv === -2) return false;
    let best = this.worstAt(v); const first = best, T = this.T; if (best >= target) return false;
    let len = 0; for (const t of st) for (let k = 0; k < 4; k++) { const u = T[4 * t + k]; if (u !== v) len += Math.hypot(P[3 * u] - P[3 * v], P[3 * u + 1] - P[3 * v + 1], P[3 * u + 2] - P[3 * v + 2]); } len /= 3 * st.length;
    const at = [P[3 * v], P[3 * v + 1], P[3 * v + 2]]; let place = v < this.ns ? M.place[v] : 0;
    const tris = v < this.ns ? M.star[v] : [], patch = tris.length ? M.patch[tris[0]] : -1, plane = patch >= 0 ? M.S.patches[patch].plane : null;
    const set = (p: number[]) => { P[3 * v] = p[0]; P[3 * v + 1] = p[1]; P[3 * v + 2] = p[2]; if (v < this.ns) { M.P[3 * v] = p[0]; M.P[3 * v + 1] = p[1]; M.P[3 * v + 2] = p[2]; } };
    const dirs = tris.map(t => { const pl = M.S.patches[M.patch[t]].plane; return pl ? pl.n : M.cross(M.T[3 * t], M.T[3 * t + 1], M.T[3 * t + 2]); }), turn = (t: number, i: number) => { const x = M.cross(M.T[3 * t], M.T[3 * t + 1], M.T[3 * t + 2]), n = dirs[i]; return x[0] * n[0] + x[1] * n[1] + x[2] * n[2] > 0.8 * Math.hypot(x[0], x[1], x[2]) * Math.hypot(n[0], n[1], n[2]); };
    const tryAt = (p: number[], s = 0): boolean => { set(p); if (!tris.every(turn)) { set(at); return false; } const q = this.worstAt(v); if (q > best * 1.0001 + 1e-9) { best = q; at[0] = p[0]; at[1] = p[1]; at[2] = p[2]; place = s; return true; } set(at); return false; };
    if (cv >= 0) {
      const c = M.S.curves[cv]; for (let h = 0.25 * len; h > 0.01 * len; h /= 2) for (const sg of [1, -1]) { const s = place + sg * h; if (!c.closed && (s <= 0 || s >= c.len)) continue; while (tryAt(M.curvePoint(cv, place + sg * h), place + sg * h)) if (best >= target) break; }
      if (c.closed) place = ((place % c.len) + c.len) % c.len; M.place[v] = place;
    } else {
      let a: number[][] = DIRS; if (plane) { const n = plane.n, u = Math.abs(n[0]) < 0.9 ? [0, n[2], -n[1]] : [-n[2], 0, n[0]], l = Math.hypot(u[0], u[1], u[2]), e = u.map(x => x / l), w = [n[1] * e[2] - n[2] * e[1], n[2] * e[0] - n[0] * e[2], n[0] * e[1] - n[1] * e[0]]; a = Array.from({ length: 8 }, (_, i) => { const c = Math.cos(i * Math.PI / 4), s = Math.sin(i * Math.PI / 4); return [0, 1, 2].map(d => c * e[d] + s * w[d]); }); }
      for (let h = 0.25 * len, k = 0; h > 0.02 * len && k < 12; k++) { let any = false; for (const d of a) { let p = [at[0] + h * d[0], at[1] + h * d[1], at[2] + h * d[2]]; if (patch >= 0) p = M.onto(patch, p); if (tryAt(p)) { any = true; if (best >= target) break; } } if (best >= target) break; if (!any) h /= 2; }
    }
    set(at); return best > first;
  }
  /** Repeat until nothing below the target gets better. `target`: sine of the angle aimed for. */
  improve(target: number, passes = 10, stop: () => boolean = () => false): void {
    let before = -1, idle = 0;
    for (let p = 0; p < passes && idle < 2; p++) {
      if (stop()) throw new Error('Cancelled');
      const bad: { t: number; q: number }[] = []; for (let t = 0; t < this.count; t++) if (this.alive(t)) { const q = this.qt(t); if (q < target) bad.push({ t, q }); }
      if (!bad.length) break; bad.sort((a, b) => a.q - b.q || a.t - b.t);
      const score = bad.reduce((s, b) => s + (target - Math.max(b.q, -0.1)) ** 2, 0); if (before >= 0 && score > 0.97 * before) idle++; else idle = 0; before = score;
      for (const { t } of bad) {
        if (!this.alive(t)) continue;
        const v = this.T.slice(4 * t, 4 * t + 4); let done = false;
        for (const e of EDGE) if (this.removeEdge(v[e[0]], v[e[1]])) { done = true; break; }
        for (let k = 0; k < 4 && !done; k++) done = this.removeFace(t, k);
        if (!done) { this.tick++; for (const x of v) if (this.stamp[x] !== this.tick) { this.stamp[x] = this.tick; if (this.move(x, target)) done = true; } }
        if (!done) for (const e of EDGE) if (this.contract(v[e[0]], v[e[1]]) || this.contract(v[e[1]], v[e[0]])) break;
      }
      if (this.count > 3 * bad.length + 200000 || p % 3 === 2) this.pack();
    }
    this.pack();
  }
  private pack(): void { const T: number[] = []; for (const s of this.star) s.length = 0; for (let t = 0; t < this.count; t++) if (this.alive(t)) { const q = T.length / 4; for (let k = 0; k < 4; k++) { const v = this.T[4 * t + k]; T.push(v); this.star[v].push(q); } } this.T = T; }
}
const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], ...[1, -1].flatMap(a => [1, -1].flatMap(b => [1, -1].map(c => [a, b, c].map(x => x / Math.sqrt(3)))))];
