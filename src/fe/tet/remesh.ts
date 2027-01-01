/**
 * New triangles of the wanted size on a given surface, by splitting long edges, joining short ones, turning edges and
 * moving vertices along the surface (M. Botsch and L. Kobbelt, "A remeshing approach to multiresolution modeling", Symp.
 * Geometry Processing 2004; Botsch et al., Polygon Mesh Processing, 2010, 6.5.3). Edges are turned by the Delaunay rule.
 * Corners stay, vertices of a sharp edge only move along it, and every other vertex stays on the face it belongs to.
 */
import type { Surface } from './surface';
import type { SizeField } from './sizing';

const K = 2 ** 21;
export const key2 = (a: number, b: number): number => (a < b ? a * K + b : b * K + a);

export class SurfaceMesh {
  P: number[]; T: number[] = []; patch: number[] = []; star: number[][];
  /** As in Surface: curve of a vertex (−1 inside a face, −2 corner) and its place on it. */
  curveOf: number[]; place: number[];
  /** Curve of every sharp edge. */
  hard = new Map<number, number>();
  private readonly onCurve: number[];

  constructor(readonly S: Surface) {
    this.P = Array.from(S.P); this.curveOf = Array.from(S.curveOf); this.place = Array.from(S.place); this.star = Array.from({ length: S.nv }, () => []);
    for (let t = 0; t < S.nt; t++) { this.T.push(S.T[3 * t], S.T[3 * t + 1], S.T[3 * t + 2]); this.patch.push(S.patchOf[t]); for (let k = 0; k < 3; k++) this.star[S.T[3 * t + k]].push(t); }
    this.onCurve = S.curves.map(c => c.v.length - 1);
    S.curves.forEach((c, id) => { for (let i = 1; i < c.v.length; i++) this.hard.set(key2(c.v[i - 1], c.v[i]), id); });
  }
  get nt(): number { return this.T.length / 3; }
  alive(t: number): boolean { return this.T[3 * t] >= 0; }
  X(i: number): number[] { return [this.P[3 * i], this.P[3 * i + 1], this.P[3 * i + 2]]; }
  dist(a: number, b: number): number { const P = this.P, x = P[3 * a] - P[3 * b], y = P[3 * a + 1] - P[3 * b + 1], z = P[3 * a + 2] - P[3 * b + 2]; return Math.sqrt(x * x + y * y + z * z); }
  /** Twice the area vector of three points. */
  cross(a: number, b: number, c: number): [number, number, number] { const P = this.P; a *= 3; b *= 3; c *= 3; const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]; return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]; }
  /** Triangles at an edge: first the one that runs a → b. */
  around(a: number, b: number): [number, number] { let p = -1, q = -1; for (const t of this.star[a]) for (let k = 0; k < 3; k++) if (this.T[3 * t + k] === a) { if (this.T[3 * t + (k + 1) % 3] === b) p = t; else if (this.T[3 * t + (k + 2) % 3] === b) q = t; } return [p, q]; }
  third(t: number, a: number, b: number): number { for (let k = 0; k < 3; k++) { const v = this.T[3 * t + k]; if (v !== a && v !== b) return v; } return -1; }
  neighbors(a: number): Set<number> { const s = new Set<number>(); for (const t of this.star[a]) for (let k = 0; k < 3; k++) { const v = this.T[3 * t + k]; if (v !== a) s.add(v); } return s; }
  private addTri(a: number, b: number, c: number, p: number): number { const t = this.nt; this.T.push(a, b, c); this.patch.push(p); this.star[a].push(t); this.star[b].push(t); this.star[c].push(t); return t; }
  private drop(t: number): void { for (let k = 0; k < 3; k++) { const s = this.star[this.T[3 * t + k]], i = s.indexOf(t); s[i] = s[s.length - 1]; s.pop(); } this.T[3 * t] = this.T[3 * t + 1] = this.T[3 * t + 2] = -1; }

  curvePoint(id: number, s: number): number[] {
    const c = this.S.curves[id]; if (c.closed) { s %= c.len; if (s < 0) s += c.len; } s = Math.max(0, Math.min(c.len, s));
    let lo = 0, hi = c.s.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c.s[m] <= s) lo = m; else hi = m; }
    const f = (s - c.s[lo]) / (c.s[hi] - c.s[lo] || 1); return [0, 1, 2].map(d => c.X[3 * lo + d] + f * (c.X[3 * hi + d] - c.X[3 * lo + d]));
  }
  /** Places of a vertex on a curve: two for the start of a closed one. */
  private places(v: number, id: number): number[] { const c = this.S.curves[id]; if (this.curveOf[v] === id) return c.closed ? [this.place[v], this.place[v] + c.len] : [this.place[v]]; const out: number[] = []; if (c.v[0] === v) out.push(0); if (c.v[c.v.length - 1] === v) out.push(c.len); return out; }
  /** Part f of the way from a to b along their curve. */
  between(a: number, b: number, id: number, f: number): { s: number; p: number[] } {
    const P = this.P, m = [0, 1, 2].map(d => P[3 * a + d] + f * (P[3 * b + d] - P[3 * a + d])), c = this.S.curves[id]; let best = Infinity, s = 0, p = m;
    for (const x of this.places(a, id)) for (const y of this.places(b, id)) { const u = x + f * (y - x), q = this.curvePoint(id, u), e = Math.hypot(q[0] - m[0], q[1] - m[1], q[2] - m[2]) + 1e-9 * Math.abs(y - x); if (e < best) { best = e; s = c.closed ? u % c.len : u; p = q; } }
    return { s, p };
  }
  /** Nearest point of a face. */
  onto(patch: number, p: number[]): number[] {
    const q = this.S.patches[patch]; if (q.plane) { const { n, d } = q.plane; for (let k = 0; k < 3; k++) if (Math.abs(n[k]) === 1) { const r = [...p]; r[k] = d * n[k]; return r; } const e = d - n[0] * p[0] - n[1] * p[1] - n[2] * p[2]; return [p[0] + e * n[0], p[1] + e * n[1], p[2] + e * n[2]]; }
    const c = q.tree.closest(p[0], p[1], p[2]); return [c.x, c.y, c.z];
  }
  /** Middle of an edge on the surface itself. */
  middle(a: number, b: number): { p: number[]; curve: number; s: number } {
    const id = this.hard.get(key2(a, b)); if (id !== undefined) { const m = this.between(a, b, id, 0.5); return { p: m.p, curve: id, s: m.s }; }
    const P = this.P, [t] = this.around(a, b); return { p: this.onto(this.patch[t], [0, 1, 2].map(d => (P[3 * a + d] + P[3 * b + d]) / 2)), curve: -1, s: 0 };
  }
  addVertex(p: number[], curve: number, s: number): number { const i = this.P.length / 3; this.P.push(p[0], p[1], p[2]); this.curveOf.push(curve); this.place.push(s); this.star.push([]); if (curve >= 0) this.onCurve[curve]++; return i; }
  /** Put a vertex on an edge; both its triangles are divided. Returns the vertex. */
  split(a: number, b: number, at = this.middle(a, b)): number {
    const [p, q] = this.around(a, b), c = this.third(p, a, b), d = this.third(q, a, b), pp = this.patch[p], pq = this.patch[q], m = this.addVertex(at.p, at.curve, at.s), id = this.hard.get(key2(a, b));
    this.drop(p); this.drop(q);
    this.addTri(a, m, c, pp); this.addTri(m, b, c, pp); this.addTri(b, m, d, pq); this.addTri(m, a, d, pq);
    if (id !== undefined) { this.hard.delete(key2(a, b)); this.hard.set(key2(a, m), id); this.hard.set(key2(m, b), id); }
    return m;
  }
  /** Put a vertex inside a triangle. */
  splitFace(t: number, p: number[]): number { const a = this.T[3 * t], b = this.T[3 * t + 1], c = this.T[3 * t + 2], q = this.patch[t], m = this.addVertex(p, -1, 0); this.drop(t); this.addTri(a, b, m, q); this.addTri(b, c, m, q); this.addTri(c, a, m, q); return m; }
  /** Direction a triangle of a face should have: the normal of a flat face, or its own normal now. */
  private right(t: number): [number, number, number] { const pl = this.S.patches[this.patch[t]].plane; return pl ? pl.n as [number, number, number] : this.cross(this.T[3 * t], this.T[3 * t + 1], this.T[3 * t + 2]); }
  /** Smallest over largest: 2·√3·2A / Σ l², 1 for an equal-sided triangle, negative when it is turned over. */
  shape(a: number, b: number, c: number, n: number[]): number { const x = this.cross(a, b, c), A = Math.sqrt(x[0] * x[0] + x[1] * x[1] + x[2] * x[2]), d1 = this.dist(a, b), d2 = this.dist(b, c), d3 = this.dist(c, a), l = d1 * d1 + d2 * d2 + d3 * d3, s = x[0] * n[0] + x[1] * n[1] + x[2] * n[2]; return (s > 0.3 * A * Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) ? 1 : -1) * 2 * Math.sqrt(3) * A / (l || 1); }
  /** Move vertex a onto b and take it out. */
  collapse(a: number, b: number, longest: number): boolean {
    const ca = this.curveOf[a]; if (ca === -2) return false;
    const id = this.hard.get(key2(a, b)); if (ca >= 0) { if (id !== ca) return false; const c = this.S.curves[ca]; if (this.onCurve[ca] - 1 < (c.closed ? 4 : c.straight ? 1 : 2)) return false; }
    const na = this.neighbors(a), nb = this.neighbors(b); let both = 0; for (const x of na) if (nb.has(x)) both++; if (both !== 2) return false;
    const [p, q] = this.around(a, b); let was = Infinity, now = Infinity;
    for (const t of this.star[a]) { const [x, y, z] = [this.T[3 * t], this.T[3 * t + 1], this.T[3 * t + 2]], n = this.right(t); was = Math.min(was, this.shape(x, y, z, n)); if (t !== p && t !== q) now = Math.min(now, this.shape(x === a ? b : x, y === a ? b : y, z === a ? b : z, n)); }
    if (now < Math.min(0.15, was) || now <= 0) return false;
    for (const x of na) if (x !== b && this.dist(x, b) > longest) return false;
    let other = -1; if (ca >= 0) for (const x of na) if (x !== b && this.hard.get(key2(a, x)) === ca) other = x;
    for (const x of na) this.hard.delete(key2(a, x));
    const tri = [...this.star[a]]; for (const t of tri) { const [x, y, z] = [this.T[3 * t], this.T[3 * t + 1], this.T[3 * t + 2]], pt = this.patch[t]; this.drop(t); if (t !== p && t !== q) this.addTri(x === a ? b : x, y === a ? b : y, z === a ? b : z, pt); }
    if (ca >= 0) { this.hard.set(key2(other, b), ca); this.onCurve[ca]--; this.curveOf[a] = -3; }
    return true;
  }
  /** Turn edge ab to join the two opposite corners. `test` off: also when the Delaunay rule does not ask for it. */
  flip(a: number, b: number, test = true): boolean {
    if (this.hard.has(key2(a, b))) return false;
    const [p, q] = this.around(a, b); if (p < 0 || q < 0) return false; const c = this.third(p, a, b), d = this.third(q, a, b); if (c === d) return false;
    const P = this.P, cot = (v: number) => { const ux = P[3 * a] - P[3 * v], uy = P[3 * a + 1] - P[3 * v + 1], uz = P[3 * a + 2] - P[3 * v + 2], wx = P[3 * b] - P[3 * v], wy = P[3 * b + 1] - P[3 * v + 1], wz = P[3 * b + 2] - P[3 * v + 2]; const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx; return (ux * wx + uy * wy + uz * wz) / (Math.sqrt(x * x + y * y + z * z) || 1e-300); };
    // The two opposite angles add up to more than 180° when their cotangents add up to less than nothing.
    if (test && cot(c) + cot(d) > -1e-7) return false;
    if (this.around(c, d)[0] >= 0 || this.around(d, c)[0] >= 0) return false;
    const pl = this.S.patches[this.patch[p]].plane, n1 = this.cross(a, b, c), n2 = this.cross(b, a, d), n = pl ? pl.n : [n1[0] + n2[0], n1[1] + n2[1], n1[2] + n2[2]], s1 = this.shape(a, d, c, n), s2 = this.shape(d, b, c, n);
    if (!(s1 > 1e-6 && s2 > 1e-6)) return false;
    if (!pl) { const cosOf = (x: number[], y: number[]) => (x[0] * y[0] + x[1] * y[1] + x[2] * y[2]) / (Math.hypot(x[0], x[1], x[2]) * Math.hypot(y[0], y[1], y[2]) || 1); if (cosOf(this.cross(a, d, c), this.cross(d, b, c)) < Math.min(cosOf(n1, n2) - 0.02, 0.9)) return false; }
    const k = this.patch[p]; this.drop(p); this.drop(q); this.addTri(a, d, c, k); this.addTri(d, b, c, k); return true;
  }
  edges(): [number, number][] { const out: [number, number][] = []; for (let t = 0; t < this.nt; t++) if (this.alive(t)) for (let k = 0; k < 3; k++) { const a = this.T[3 * t + k], b = this.T[3 * t + (k + 1) % 3]; if (a < b) out.push([a, b]); } return out; }
  flips(rounds = 12): void { for (let r = 0; r < rounds; r++) { let n = 0; const m = this.nt; for (let t = 0; t < m; t++) for (let k = 0; k < 3; k++) { const a = this.T[3 * t + k], b = this.T[3 * t + (k + 1) % 3]; if (a >= 0 && a < b && this.flip(a, b)) { n++; break; } } if (!n) break; } }

  /** Move the vertices that are free to move to better places. */
  relax(field: SizeField): void {
    const { P } = this;
    for (let v = 0; v < this.star.length; v++) {
      const st = this.star[v], cv = this.curveOf[v]; if (!st.length || cv === -2) continue;
      const old = this.X(v); let p: number[], s = 0;
      if (cv >= 0) {
        const nb = [...this.neighbors(v)].filter(x => this.hard.get(key2(v, x)) === cv); if (nb.length !== 2) continue;
        // Between its two neighbors on the curve, in the ratio of the wanted sizes.
        const [a, b] = nb, la = this.dist(a, v), lb = this.dist(b, v), ha = field.at((P[3 * a] + old[0]) / 2, (P[3 * a + 1] + old[1]) / 2, (P[3 * a + 2] + old[2]) / 2), hb = field.at((P[3 * b] + old[0]) / 2, (P[3 * b + 1] + old[1]) / 2, (P[3 * b + 2] + old[2]) / 2), ra = la / ha, rb = lb / hb, move = (rb - ra) / 2 * Math.min(ha, hb) * 0.8;
        const c = this.S.curves[cv], f = move > 0 ? move / (lb || 1) : -move / (la || 1); const q = this.between(v, move > 0 ? b : a, cv, Math.min(0.5, f)); p = q.p; s = c.closed ? ((q.s % c.len) + c.len) % c.len : q.s;
      } else {
        let w = 0; const c = [0, 0, 0];
        for (const t of st) { const i = this.T[3 * t], j = this.T[3 * t + 1], k = this.T[3 * t + 2], x = this.cross(i, j, k), g = [0, 1, 2].map(d => (P[3 * i + d] + P[3 * j + d] + P[3 * k + d]) / 3), h = field.at(g[0], g[1], g[2]), m = Math.hypot(x[0], x[1], x[2]) / (h * h * h); w += m; for (let d = 0; d < 3; d++) c[d] += m * g[d]; }
        if (!(w > 0)) continue;
        p = this.onto(this.patch[st[0]], c.map(x => x / w));
      }
      const dirs = st.map(t => this.right(t)); let was = Infinity; for (let i = 0; i < st.length; i++) was = Math.min(was, this.shape(this.T[3 * st[i]], this.T[3 * st[i] + 1], this.T[3 * st[i] + 2], dirs[i]));
      for (let tries = 0; tries < 3; tries++) {
        P[3 * v] = p[0]; P[3 * v + 1] = p[1]; P[3 * v + 2] = p[2]; let now = Infinity; for (let i = 0; i < st.length; i++) now = Math.min(now, this.shape(this.T[3 * st[i]], this.T[3 * st[i] + 1], this.T[3 * st[i] + 2], dirs[i]));
        if (now > 0 && now >= Math.min(0.5, was)) { if (cv >= 0) this.place[v] = s; break; }
        P[3 * v] = old[0]; P[3 * v + 1] = old[1]; P[3 * v + 2] = old[2]; if (cv >= 0) break;
        p = this.onto(this.patch[st[0]], p.map((x, d) => (x + old[d]) / 2));
      }
    }
  }
  /** Bring all edges near the wanted length. `cap`: most vertices allowed. */
  remesh(field: SizeField, cap: number, rounds = 8): void {
    // The wanted size is kept at the vertices; an edge takes the mean of its ends.
    const H: number[] = [], at = (v: number) => (H[v] ??= field.at(this.P[3 * v], this.P[3 * v + 1], this.P[3 * v + 2])), want = (a: number, b: number) => (at(a) + at(b)) / 2;
    let count = this.star.reduce((n, s) => n + (s.length ? 1 : 0), 0);
    const list = (pick: (l: number) => boolean, sign: number) => {
      const A: number[] = [], B: number[] = [], L: number[] = [], T = this.T;
      for (let t = 0; t < T.length; t += 3) if (T[t] >= 0) for (let k = 0; k < 3; k++) { const a = T[t + k], b = T[t + (k + 1) % 3]; if (a > b) continue; const l = this.dist(a, b) / want(a, b); if (pick(l)) { A.push(a); B.push(b); L.push(l); } }
      return { A, B, L, order: L.map((_, i) => i).sort((i, j) => sign * (L[i] - L[j]) || i - j) };
    };
    for (let r = 0; r < rounds; r++) {
      let changed = 0;
      for (let g = 0; g < 30; g++) {
        const q = list(l => l > 4 / 3, -1); let n = 0; const first = this.nt;
        // An edge beside a triangle made in this sweep waits for the next.
        for (const i of q.order) { const [x, y] = this.around(q.A[i], q.B[i]); if (x < 0 || y < 0 || x >= first || y >= first) continue; this.split(q.A[i], q.B[i]); n++; if (++count > cap) throw new TooManyError(); }
        changed += n; if (!n) break; if (g > 2) this.flips(2);
      }
      for (let g = 0; g < 6; g++) {
        const q = list(l => l < 0.8, 1); let n = 0;
        for (const i of q.order) { const a = q.A[i], b = q.B[i]; if (!this.star[a].length || !this.star[b].length || this.around(a, b)[0] < 0) continue; const w = want(a, b); if (this.dist(a, b) >= 0.8 * w) continue; const long = q.L[i] < 0.2 ? 1.8 * w : 4 / 3 * w; if (this.collapse(a, b, long) || this.collapse(b, a, long)) { n++; count--; } }
        changed += n; if (!n) break; this.flips(3);
      }
      this.flips(); for (let k = 0; k < 2; k++) { this.relax(field); H.length = 0; this.flips(4); }
      if (r > 1 && changed < 0.004 * count) break;
      if (this.T.length > 24 * count) this.squeeze();
    }
    this.compact();
  }
  /** Take the removed triangles out of the list; vertices keep their numbers. */
  private squeeze(): void { const T: number[] = [], patch: number[] = []; for (const s of this.star) s.length = 0; for (let t = 0; t < this.nt; t++) if (this.alive(t)) { const q = patch.length; for (let k = 0; k < 3; k++) { T.push(this.T[3 * t + k]); this.star[this.T[3 * t + k]].push(q); } patch.push(this.patch[t]); } this.T = T; this.patch = patch; }
  /** Take the removed vertices and triangles out of the lists. */
  compact(): void {
    const to = new Int32Array(this.star.length).fill(-1), P: number[] = [], cv: number[] = [], pl: number[] = []; let n = 0;
    for (let v = 0; v < to.length; v++) if (this.star[v].length) { to[v] = n++; P.push(this.P[3 * v], this.P[3 * v + 1], this.P[3 * v + 2]); cv.push(this.curveOf[v]); pl.push(this.place[v]); }
    const T: number[] = [], patch: number[] = [], star: number[][] = Array.from({ length: n }, () => []);
    for (let t = 0; t < this.nt; t++) if (this.alive(t)) { const q = patch.length; for (let k = 0; k < 3; k++) { const v = to[this.T[3 * t + k]]; T.push(v); star[v].push(q); } patch.push(this.patch[t]); }
    const hard = new Map<number, number>(); for (const [k, id] of this.hard) hard.set(key2(to[Math.floor(k / K)], to[k % K]), id);
    this.ends.length = 0; this.S.curves.forEach(c => this.ends.push([to[c.v[0]], to[c.v[c.v.length - 1]]]));
    this.P = P; this.T = T; this.patch = patch; this.star = star; this.curveOf = cv; this.place = pl; this.hard = hard;
    this.S.curves.forEach((c, i) => { if (!c.closed) { c.v[0] = this.ends[i][0]; c.v[c.v.length - 1] = this.ends[i][1]; } });
  }
  private readonly ends: [number, number][] = [];
}
export class TooManyError extends Error {}
