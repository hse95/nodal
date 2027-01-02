/**
 * Delaunay tetrahedra by inserting one point at a time (A. Bowyer, "Computing Dirichlet tessellations", and D. F. Watson,
 * "Computing the n-dimensional Delaunay tessellation with application to Voronoi polytopes", both Comput. J. 24(2), 1981),
 * with exact predicates. The tetrahedra whose sphere holds the new point are taken out, and the hole is joined to the
 * point. With an exact test, and points on a sphere counted as outside, the new tetrahedra always have a positive volume.
 *
 * Coordinates lie in [1, 2) (see predicates.ts). Vertices 0 to 3 are the corners of a large tetrahedron around everything.
 */
import { orient, inSphere } from './predicates';

/** Faces of a tetrahedron, face i opposite to corner i, seen counter-clockwise from outside. */
export const TFACE = [[1, 2, 3], [0, 3, 2], [0, 1, 3], [0, 2, 1]];

export class Delaunay3 {
  P: Float64Array; np = 4;
  /** Corners and neighbors (neighbor i across the face opposite to corner i; −1 = none), 4 per tetrahedron; a removed one has corner 0 = −1. */
  tv: Int32Array; tn: Int32Array; nt = 0;
  /** One tetrahedron at every vertex. */
  at: Int32Array;
  private free: number[] = []; private mark: Int32Array; private stamp = 0; private last = 0;
  private stack: number[] = []; private hole: number[] = []; private rim: number[] = [];

  constructor(cap = 1000) {
    this.P = new Float64Array(3 * (cap + 4)); this.at = new Int32Array(cap + 4).fill(-1);
    this.tv = new Int32Array(4 * 8 * (cap + 4)); this.tn = new Int32Array(this.tv.length); this.mark = new Int32Array(this.tv.length / 4);
    const lo = 1, hi = 1.9999999;
    // Two opposite pairs of corners of the cube: a regular tetrahedron that contains the middle third of the cube.
    this.P.set([lo, lo, lo, hi, hi, lo, hi, lo, hi, lo, hi, hi]);
    const t = orient(this.P, 0, 1, 2, 3) > 0 ? [0, 1, 2, 3] : [0, 2, 1, 3];
    this.tv.set(t); this.tn.fill(-1, 0, 4); this.nt = 1; for (let i = 0; i < 4; i++) this.at[i] = 0;
  }
  addPoint(x: number, y: number, z: number): number {
    if (3 * this.np + 3 > this.P.length) { const P = new Float64Array(2 * this.P.length); P.set(this.P); this.P = P; const a = new Int32Array(2 * this.at.length).fill(-1); a.set(this.at); this.at = a; }
    const i = this.np++; this.P[3 * i] = x; this.P[3 * i + 1] = y; this.P[3 * i + 2] = z; return i;
  }
  private slot(): number {
    const f = this.free.pop(); if (f !== undefined) return f;
    if (4 * this.nt + 4 > this.tv.length) { const g = (a: Int32Array) => { const b = new Int32Array(2 * a.length); b.set(a); return b; }; this.tv = g(this.tv); this.tn = g(this.tn); this.mark = g(this.mark); }
    return this.nt++;
  }
  /** The tetrahedron that holds point p (on a face or edge: one of those that share it). */
  locate(p: number, from = this.last): number {
    let t = this.tv[4 * from] >= 0 ? from : this.at[0], turn = 0;
    const { P } = this;
    for (let step = 0; step < 1e6; step++) {
      const v = this.tv, n = this.tn, o = 4 * t; let next = -1;
      // The first face seen from behind, starting at a different face every time so that the walk cannot go around in circles.
      for (let k = 0; k < 4; k++) { const i = (k + turn) & 3, f = TFACE[i]; if (orient(P, v[o + f[0]], v[o + f[1]], v[o + f[2]], p) > 0) { next = n[o + i]; break; } }
      if (next < 0) return t;
      t = next; turn = (turn * 5 + 3) & 3 ^ (step & 1);
    }
    throw new Error('Point location failed');
  }
  /** Insert an added point. False when it coincides with a vertex. */
  insert(p: number): boolean {
    const t0 = this.locate(p), { P } = this, s = ++this.stamp, { stack, hole, rim } = this;
    for (let i = 0; i < 4; i++) { const q = this.tv[4 * t0 + i]; if (P[3 * q] === P[3 * p] && P[3 * q + 1] === P[3 * p + 1] && P[3 * q + 2] === P[3 * p + 2]) return false; }
    stack.length = hole.length = rim.length = 0; stack.push(t0); this.mark[t0] = s;
    while (stack.length) {
      const t = stack.pop()!; hole.push(t);
      for (let i = 0; i < 4; i++) {
        const n = this.tn[4 * t + i];
        if (n >= 0 && this.mark[n] === s) continue;
        const v = this.tv;
        if (n >= 0 && inSphere(P, v[4 * n], v[4 * n + 1], v[4 * n + 2], v[4 * n + 3], p) > 0) { this.mark[n] = s; stack.push(n); } else rim.push(t, i);
      }
    }
    // Join every face of the hole to p; neighbors across the new faces are found by their edge on the rim.
    const edges = new Map<number, number>(), N = this.np, made: number[] = [];
    for (let k = 0; k < rim.length; k += 2) {
      const t = rim[k], i = rim[k + 1], f = TFACE[i], a = this.tv[4 * t + f[0]], b = this.tv[4 * t + f[1]], c = this.tv[4 * t + f[2]], out = this.tn[4 * t + i], q = this.slot(), o = 4 * q;
      // a, b, c counter-clockwise from outside and p inside: (a, c, b, p) is positive.
      this.tv[o] = a; this.tv[o + 1] = c; this.tv[o + 2] = b; this.tv[o + 3] = p; this.tn[o + 3] = out; this.tn[o] = this.tn[o + 1] = this.tn[o + 2] = -1; this.mark[q] = s;
      if (out >= 0) { const w = 4 * out; for (let j = 0; j < 4; j++) if (this.tn[w + j] === t) { const g = TFACE[j], x = this.tv[w + g[0]], y = this.tv[w + g[1]], z = this.tv[w + g[2]]; if ((x === a || x === b || x === c) && (y === a || y === b || y === c) && (z === a || z === b || z === c)) { this.tn[w + j] = q; break; } } }
      // Face opposite to corner 0 holds c, b; to 1: a, b; to 2: a, c.
      for (let j = 0; j < 3; j++) { const x = this.tv[o + (j + 1) % 3], y = this.tv[o + (j + 2) % 3], key = x < y ? x * N + y : y * N + x, e = edges.get(key); if (e === undefined) edges.set(key, o + j); else { this.tn[o + j] = e >> 2; this.tn[e] = q; edges.delete(key); } }
      this.at[a] = this.at[b] = this.at[c] = q; made.push(q);
    }
    this.at[p] = made[0]; this.last = made[0];
    for (const t of hole) { this.tv[4 * t] = -1; this.free.push(t); }
    return true;
  }
  /** Insert many points in an order in which each is near the one before (Hilbert curve, in rounds of growing size: N. Amenta, S. Choi and G. Rote, "Incremental constructions con BRIO", 2003). */
  insertMany(ids: number[]): void { for (const p of brio(this.P, ids)) this.insert(p); }
  /** Tetrahedra around a vertex. */
  star(v: number): number[] {
    const s = ++this.stamp, out = [this.at[v]]; this.mark[out[0]] = s;
    for (let h = 0; h < out.length; h++) { const o = 4 * out[h]; for (let i = 0; i < 4; i++) if (this.tv[o + i] !== v) { const n = this.tn[o + i]; if (n >= 0 && this.mark[n] !== s) { this.mark[n] = s; out.push(n); } } }
    return out;
  }
}

/** Place of a point on a Hilbert curve through a cube (J. Skilling, "Programming the Hilbert curve", AIP Conf. Proc. 707, 2004). */
function hilbert(x: number, y: number, z: number, bits = 10): number {
  const X = [x, y, z]; let Q = 1 << (bits - 1);
  for (; Q > 1; Q >>= 1) { const P = Q - 1; for (let i = 0; i < 3; i++) if (X[i] & Q) X[0] ^= P; else { const t = (X[0] ^ X[i]) & P; X[0] ^= t; X[i] ^= t; } }
  for (let i = 1; i < 3; i++) X[i] ^= X[i - 1];
  let t = 0; for (Q = 1 << (bits - 1); Q > 1; Q >>= 1) if (X[2] & Q) t ^= Q - 1;
  for (let i = 0; i < 3; i++) X[i] ^= t;
  let h = 0; for (let b = bits - 1; b >= 0; b--) for (let i = 0; i < 3; i++) h = h * 2 + ((X[i] >> b) & 1);
  return h;
}
export function brio(P: ArrayLike<number>, ids: number[]): number[] {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of ids) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], P[3 * p + d]); hi[d] = Math.max(hi[d], P[3 * p + d]); }
  const w = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 1e-300), key = new Map<number, number>();
  for (const p of ids) key.set(p, hilbert(...[0, 1, 2].map(d => Math.min(1023, Math.floor((P[3 * p + d] - lo[d]) / w * 1023.99))) as [number, number, number]));
  let seed = 7; const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const rounds: number[][] = []; let left = [...ids];
  while (left.length > 200) { const keep: number[] = [], now: number[] = []; for (const p of left) (rnd() < 0.5 ? now : keep).push(p); rounds.push(now); left = keep; }
  rounds.push(left);
  return rounds.reverse().flatMap(r => r.sort((a, b) => key.get(a)! - key.get(b)! || a - b));
}
