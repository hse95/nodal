/** Tree of boxes over triangles: closest point, rays and overlapping pairs. Points and triangles are flat arrays. */
export class TriTree {
  private readonly ord: Int32Array; private readonly box: Float64Array; private readonly kid: Int32Array; private count = 0;
  constructor(readonly P: ArrayLike<number>, readonly T: ArrayLike<number>, readonly tris: number[]) {
    const n = tris.length, c = new Float64Array(3 * n);
    this.ord = Int32Array.from({ length: n }, (_, i) => i);
    for (let i = 0; i < n; i++) for (let d = 0; d < 3; d++) { const t = 3 * tris[i]; c[3 * i + d] = P[3 * T[t] + d] + P[3 * T[t + 1] + d] + P[3 * T[t + 2] + d]; }
    this.box = new Float64Array(6 * Math.max(1, 2 * n)); this.kid = new Int32Array(3 * Math.max(1, 2 * n));          // kid: left child (right = left + 1) or −1, then the range of triangles
    if (n) this.build(c, 0, n);
  }
  private build(c: Float64Array, lo0: number, hi0: number): void {
    const todo: [number, number, number][] = [[this.count++, lo0, hi0]];
    while (todo.length) {
      const [q, lo, hi] = todo.pop()!, b = 6 * q, { box, ord, P, T } = this, mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let d = 0; d < 3; d++) { box[b + d] = Infinity; box[b + 3 + d] = -Infinity; }
      for (let i = lo; i < hi; i++) { const t = 3 * this.tris[ord[i]]; for (let d = 0; d < 3; d++) { for (let k = 0; k < 3; k++) { const x = P[3 * T[t + k] + d]; if (x < box[b + d]) box[b + d] = x; if (x > box[b + 3 + d]) box[b + 3 + d] = x; } const x = c[3 * ord[i] + d]; if (x < mn[d]) mn[d] = x; if (x > mx[d]) mx[d] = x; } }
      this.kid[3 * q] = -1; this.kid[3 * q + 1] = lo; this.kid[3 * q + 2] = hi;
      if (hi - lo <= 4) continue;
      const w = [0, 1, 2].map(d => mx[d] - mn[d]), a = w[0] >= w[1] && w[0] >= w[2] ? 0 : w[1] >= w[2] ? 1 : 2, half = (mn[a] + mx[a]) / 2;
      let m = lo; for (let i = lo; i < hi; i++) if (c[3 * ord[i] + a] < half) { const t = ord[i]; ord[i] = ord[m]; ord[m++] = t; }
      if (m === lo || m === hi) { m = (lo + hi) >> 1; const part = ord.slice(lo, hi).sort((i, j) => c[3 * i + a] - c[3 * j + a] || i - j); ord.set(part, lo); }
      const k = this.count; this.count += 2; this.kid[3 * q] = k; todo.push([k + 1, m, hi], [k, lo, m]);
    }
  }
  private boxDist(q: number, x: number, y: number, z: number): number { const b = 6 * q, B = this.box, dx = Math.max(0, B[b] - x, x - B[b + 3]), dy = Math.max(0, B[b + 1] - y, y - B[b + 4]), dz = Math.max(0, B[b + 2] - z, z - B[b + 5]); return dx * dx + dy * dy + dz * dz; }
  /** Closest point of the triangles to (x, y, z): the point, the squared distance and the triangle. `within`: squared distance beyond which nothing is wanted. */
  closest(x: number, y: number, z: number, within = Infinity): { x: number; y: number; z: number; d2: number; tri: number } {
    const best = { x, y, z, d2: within, tri: -1 }, st = [0];
    if (!this.tris.length) return best;
    while (st.length) {
      const q = st.pop()!; if (this.boxDist(q, x, y, z) >= best.d2) continue;
      const k = this.kid[3 * q];
      if (k >= 0) { if (this.boxDist(k, x, y, z) < this.boxDist(k + 1, x, y, z)) st.push(k + 1, k); else st.push(k, k + 1); continue; }
      for (let i = this.kid[3 * q + 1]; i < this.kid[3 * q + 2]; i++) { const t = this.tris[this.ord[i]]; closestOn(this.P, this.T[3 * t], this.T[3 * t + 1], this.T[3 * t + 2], x, y, z); const d2 = (CP[0] - x) ** 2 + (CP[1] - y) ** 2 + (CP[2] - z) ** 2; if (d2 < best.d2) { best.x = CP[0]; best.y = CP[1]; best.z = CP[2]; best.d2 = d2; best.tri = t; } }
    }
    return best;
  }
  /** First hit of a ray (unit direction) farther than `from`: distance and triangle, or null. */
  ray(o: number[], d: number[], from: number, to = Infinity): { t: number; tri: number } | null {
    let best = to, tri = -1; const inv = d.map(x => 1 / (x || 1e-300)), st = [0], { P, T, box } = this;
    if (!this.tris.length) return null;
    while (st.length) {
      const q = st.pop()!, b = 6 * q; let t0 = from, t1 = best;
      for (let k = 0; k < 3; k++) { let a = (box[b + k] - o[k]) * inv[k], c = (box[b + 3 + k] - o[k]) * inv[k]; if (a > c) { const s = a; a = c; c = s; } const pad = 1e-12 * (Math.abs(a) + Math.abs(c)); if (a - pad > t0) t0 = a - pad; if (c + pad < t1) t1 = c + pad; }
      if (t0 > t1) continue;
      const k = this.kid[3 * q]; if (k >= 0) { st.push(k, k + 1); continue; }
      for (let i = this.kid[3 * q + 1]; i < this.kid[3 * q + 2]; i++) {
        const n = this.tris[this.ord[i]], A = 3 * T[3 * n], B = 3 * T[3 * n + 1], C = 3 * T[3 * n + 2];
        const e1 = [P[B] - P[A], P[B + 1] - P[A + 1], P[B + 2] - P[A + 2]], e2 = [P[C] - P[A], P[C + 1] - P[A + 1], P[C + 2] - P[A + 2]], h = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]], det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
        if (Math.abs(det) < 1e-300) continue;
        const s = [o[0] - P[A], o[1] - P[A + 1], o[2] - P[A + 2]], u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / det; if (u < -1e-12 || u > 1 + 1e-12) continue;
        const g = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]], v = (d[0] * g[0] + d[1] * g[1] + d[2] * g[2]) / det; if (v < -1e-12 || u + v > 1 + 1e-12) continue;
        const t = (e2[0] * g[0] + e2[1] * g[1] + e2[2] * g[2]) / det; if (t > from && t < best) { best = t; tri = n; }
      }
    }
    return tri < 0 ? null : { t: best, tri };
  }
  /** All triangles whose box meets the given box. */
  overlap(lo: number[], hi: number[], visit: (tri: number) => void): void {
    const st = [0], B = this.box; if (!this.tris.length) return;
    while (st.length) {
      const q = st.pop()!, b = 6 * q; if (B[b] > hi[0] || B[b + 1] > hi[1] || B[b + 2] > hi[2] || B[b + 3] < lo[0] || B[b + 4] < lo[1] || B[b + 5] < lo[2]) continue;
      const k = this.kid[3 * q]; if (k >= 0) { st.push(k, k + 1); continue; }
      for (let i = this.kid[3 * q + 1]; i < this.kid[3 * q + 2]; i++) visit(this.tris[this.ord[i]]);
    }
  }
}
const CP = [0, 0, 0];
/** Closest point of a triangle to a point, by regions (C. Ericson, Real-Time Collision Detection, 2005, 5.1.5); the answer is left in CP. */
function closestOn(P: ArrayLike<number>, a: number, b: number, c: number, x: number, y: number, z: number): void {
  a *= 3; b *= 3; c *= 3;
  const ax = P[a], ay = P[a + 1], az = P[a + 2], ux = P[b] - ax, uy = P[b + 1] - ay, uz = P[b + 2] - az, vx = P[c] - ax, vy = P[c + 1] - ay, vz = P[c + 2] - az, px = x - ax, py = y - ay, pz = z - az;
  const at = (s: number, t: number) => { CP[0] = ax + s * ux + t * vx; CP[1] = ay + s * uy + t * vy; CP[2] = az + s * uz + t * vz; };
  const d1 = ux * px + uy * py + uz * pz, d2 = vx * px + vy * py + vz * pz; if (d1 <= 0 && d2 <= 0) return at(0, 0);
  const uu = ux * ux + uy * uy + uz * uz, vv = vx * vx + vy * vy + vz * vz, uv = ux * vx + uy * vy + uz * vz;
  const d3 = d1 - uu, d4 = d2 - uv; if (d3 >= 0 && d4 <= d3) return at(1, 0);
  const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(d1 / (d1 - d3 || 1), 0);
  const d5 = d1 - uv, d6 = d2 - vv; if (d6 >= 0 && d5 <= d6) return at(0, 1);
  const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(0, d2 / (d2 - d6 || 1));
  const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + d5 - d6 || 1); return at(1 - w, w); }
  const s = 1 / (va + vb + vc); at(vb * s, vc * s);
}
