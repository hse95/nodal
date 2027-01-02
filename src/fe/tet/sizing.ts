/**
 * Target edge length at every place of a body: the size asked for, reduced where a face is curved, where two sharp edges
 * run close to each other, and where the body is thin; and growing away from such places by a given slope.
 */
import type { Surface } from './surface';

/** h(x) = min over the samples of h_i + slope · |x − x_i|, found with a tree of boxes. */
export class SizeField {
  private readonly ord: Int32Array; private readonly box: number[] = []; private readonly low: number[] = []; private readonly kid: number[] = []; private readonly range: [number, number][] = [];
  constructor(private readonly X: Float64Array, private readonly H: Float64Array, readonly top: number, readonly slope: number) {
    const n = H.length; this.ord = Int32Array.from({ length: n }, (_, i) => i); if (n) this.build(0, n);
  }
  private build(lo0: number, hi0: number): void {
    const todo = [[this.make(lo0, hi0), lo0, hi0]];
    while (todo.length) {
      const [q, lo, hi] = todo.pop()!; if (hi - lo <= 8) continue;
      const b = 6 * q, w = [0, 1, 2].map(d => this.box[b + 3 + d] - this.box[b + d]), a = w[0] >= w[1] && w[0] >= w[2] ? 0 : w[1] >= w[2] ? 1 : 2, half = (this.box[b + a] + this.box[b + 3 + a]) / 2; if (!(w[a] > 0)) continue;
      let m = lo; for (let i = lo; i < hi; i++) if (this.X[3 * this.ord[i] + a] < half) { const t = this.ord[i]; this.ord[i] = this.ord[m]; this.ord[m++] = t; }
      if (m === lo || m === hi) continue;
      const l = this.make(lo, m), r = this.make(m, hi); this.kid[q] = l; todo.push([l, lo, m], [r, m, hi]);
    }
  }
  private make(lo: number, hi: number): number {
    const q = this.kid.length, b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; let h = Infinity;
    for (let i = lo; i < hi; i++) { const k = this.ord[i]; h = Math.min(h, this.H[k]); for (let d = 0; d < 3; d++) { b[d] = Math.min(b[d], this.X[3 * k + d]); b[3 + d] = Math.max(b[3 + d], this.X[3 * k + d]); } }
    this.kid.push(-1); this.box.push(...b); this.low.push(h); this.range.push([lo, hi]); return q;
  }
  at(x: number, y: number, z: number): number {
    let best = this.top; if (!this.ord.length) return best;
    const B = this.box, g = this.slope, bound = (q: number) => { const b = 6 * q, dx = Math.max(0, B[b] - x, x - B[b + 3]), dy = Math.max(0, B[b + 1] - y, y - B[b + 4]), dz = Math.max(0, B[b + 2] - z, z - B[b + 5]); return this.low[q] + g * Math.sqrt(dx * dx + dy * dy + dz * dz); };
    const st = [0];
    while (st.length) {
      const q = st.pop()!; if (bound(q) >= best) continue;
      const k = this.kid[q]; if (k >= 0) { const r = k + 1; if (bound(k) < bound(r)) st.push(r, k); else st.push(k, r); continue; }
      const [lo, hi] = this.range[q]; for (let i = lo; i < hi; i++) { const j = this.ord[i], X = this.X, v = this.H[j] + g * Math.sqrt((X[3 * j] - x) ** 2 + (X[3 * j + 1] - y) ** 2 + (X[3 * j + 2] - z) ** 2); if (v < best) best = v; }
    }
    return best;
  }
}

export interface SizeOptions { /** All lengths in the coordinates of the surface. */ size: number; /** Elements around a full circle. */ around: number; /** Elements through the thickness of thin parts. */ through: number; smallest: number; slope: number; /** Size on curved faces, when given. */ curved?: number; /** Points with a size of their own. */ local?: { p: number[]; h: number; r: number }[] }
/** Thickness of the body seen from places on its surface, where the far side is nearly parallel. */
export interface Thickness { p: number[]; t: number }

export function sizeField(S: Surface, o: SizeOptions): { field: SizeField; thin: Thickness[]; clipped: number } {
  const X: number[] = [], H: number[] = [], thin: Thickness[] = [], { P, T } = S; let clipped = 0;
  const put = (x: number, y: number, z: number, h: number) => { if (!(h < 0.98 * o.size)) return; if (h < o.smallest) { h = o.smallest; clipped++; } X.push(x, y, z); H.push(h); };
  const pt = (i: number) => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
  const nrm = new Float64Array(3 * S.nt), mid = new Float64Array(3 * S.nt), area = new Float64Array(S.nt);
  for (let t = 0; t < S.nt; t++) { const [a, b, c] = [T[3 * t], T[3 * t + 1], T[3 * t + 2]].map(pt), u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], A = Math.hypot(n[0], n[1], n[2]); area[t] = A / 2; for (let d = 0; d < 3; d++) { nrm[3 * t + d] = n[d] / (A || 1); mid[3 * t + d] = (a[d] + b[d] + c[d]) / 3; } }
  // ---- curvature of the faces: turn of the surface over the distance between the middles of neighboring facets
  const edge = new Map<number, number>();
  const step = 2 * Math.PI / o.around;
  for (let t = 0; t < S.nt; t++) for (let k = 0; k < 3; k++) {
    const a = T[3 * t + k], b = T[3 * t + (k + 1) % 3], key = a < b ? a * S.nv + b : b * S.nv + a, q = edge.get(key); if (q === undefined) { edge.set(key, t); continue; }
    if (S.patchOf[q] !== S.patchOf[t] || S.patches[S.patchOf[t]].plane || S.hard.has(key)) continue;
    const c = Math.min(1, nrm[3 * q] * nrm[3 * t] + nrm[3 * q + 1] * nrm[3 * t + 1] + nrm[3 * q + 2] * nrm[3 * t + 2]), turn = Math.acos(c); if (turn < 1e-4) continue;
    // Widths of the two facets across the edge.
    const A = pt(a), B = pt(b), L = Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]), wide = (area[q] + area[t]) / (L || 1);
    const h = o.curved ? Math.min(o.curved, wide / turn) : Math.min(wide / turn * step, wide / turn * 1.05), n = Math.min(40, Math.max(1, Math.ceil(L / h)));
    for (let i = 0; i <= n; i++) put(A[0] + (B[0] - A[0]) * i / n, A[1] + (B[1] - A[1]) * i / n, A[2] + (B[2] - A[2]) * i / n, h);
  }
  // ---- curvature of the sharp edges, from three points along them
  for (const c of S.curves) { const m = c.v.length; if (c.straight || m < 3) continue;
    for (let i = c.closed ? 0 : 1; i < m - 1; i++) { const a = pt(c.v[i === 0 ? m - 2 : i - 1]), b = pt(c.v[i]), d = pt(c.v[i + 1]), u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [d[0] - b[0], d[1] - b[1], d[2] - b[2]], lu = Math.hypot(u[0], u[1], u[2]), lw = Math.hypot(w[0], w[1], w[2]), turn = Math.acos(Math.max(-1, Math.min(1, (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (lu * lw)))); if (turn < 1e-4) continue; const r = (lu + lw) / 2 / turn; put(b[0], b[1], b[2], o.curved ? Math.min(o.curved, r) : r * Math.min(step, 1.05)); } }
  // ---- sharp edges that run close to each other, and short ones
  const seg: { a: number[]; b: number[]; c: number; e0: number; e1: number }[] = []; S.curves.forEach((c, id) => { for (let i = 1; i < c.v.length; i++) seg.push({ a: pt(c.v[i - 1]), b: pt(c.v[i]), c: id, e0: c.closed ? -1 : c.v[0], e1: c.closed ? -1 : c.v[c.v.length - 1] }); });
  const cell = o.size, grid = new Map<number, number[]>(), key3 = (i: number, j: number, k: number) => (i * 2097152 + j) * 4194304 + k, samples: { p: number[]; c: number }[] = [];
  S.curves.forEach((c, id) => { if (!c.closed) put(...pt(c.v[0]) as [number, number, number], c.len), put(...pt(c.v[c.v.length - 1]) as [number, number, number], c.len); else put(...pt(c.v[0]) as [number, number, number], c.len / 3); });
  for (const s of seg) { const L = Math.hypot(s.a[0] - s.b[0], s.a[1] - s.b[1], s.a[2] - s.b[2]), n = Math.min(400, Math.max(1, Math.ceil(L / (0.5 * o.size)))); for (let i = 0; i <= n; i++) { const p = [0, 1, 2].map(d => s.a[d] + (s.b[d] - s.a[d]) * i / n); samples.push({ p, c: s.c }); } }
  seg.forEach((s, i) => { const lo = [0, 1, 2].map(d => Math.floor((Math.min(s.a[d], s.b[d]) - 1) / cell)), hi = [0, 1, 2].map(d => Math.floor((Math.max(s.a[d], s.b[d]) - 1) / cell)); if ((hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1) > 20000) return; for (let a = lo[0]; a <= hi[0]; a++) for (let b = lo[1]; b <= hi[1]; b++) for (let c = lo[2]; c <= hi[2]; c++) { const k = key3(a, b, c), l = grid.get(k); if (l) l.push(i); else grid.set(k, [i]); } });
  for (const q of samples) {
    const c = S.curves[q.c], g = [0, 1, 2].map(d => Math.floor((q.p[d] - 1) / cell)); let m = o.size;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let e = -1; e <= 1; e++) for (const i of grid.get(key3(g[0] + a, g[1] + b, g[2] + e)) ?? []) {
      const s = seg[i]; if (s.c === q.c) continue; const o2 = S.curves[s.c];
      // Edges that meet in a corner come close there by themselves.
      if (!c.closed && !o2.closed && [c.v[0], c.v[c.v.length - 1]].some(v => v === s.e0 || v === s.e1)) continue;
      m = Math.min(m, segDist(q.p, s.a, s.b));
    }
    if (m < o.size) put(q.p[0], q.p[1], q.p[2], m);
  }
  // ---- thickness: the far side of the body, seen from points on its surface
  const wanted = 30000, want = S.area / Math.max(1, Math.min(wanted, S.area / (0.3 * o.size * o.size))), off = 1e-7 * S.size;
  for (let t = 0; t < S.nt; t++) {
    const n = Math.min(40, Math.max(1, Math.ceil(Math.sqrt(area[t] / want)))), v = [T[3 * t], T[3 * t + 1], T[3 * t + 2]].map(pt), d = [-nrm[3 * t], -nrm[3 * t + 1], -nrm[3 * t + 2]];
    if (area[t] < 0.02 * want && (t * 7919) % 97 > 100 * area[t] / (0.02 * want)) continue;
    for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) for (const up of j < n - i - 1 ? [1 / 3, 2 / 3] : [1 / 3]) {
      const a = (i + up) / n, b = (j + up) / n, p = [0, 1, 2].map(k => v[0][k] + a * (v[1][k] - v[0][k]) + b * (v[2][k] - v[0][k]));
      const r = S.tree.ray(p, d, off, 3 * o.through * o.size); if (!r) continue;
      if (-(d[0] * nrm[3 * r.tri] + d[1] * nrm[3 * r.tri + 1] + d[2] * nrm[3 * r.tri + 2]) > -0.85) continue;
      thin.push({ p, t: r.t }); put(p[0], p[1], p[2], r.t / o.through);
    }
  }
  for (const l of o.local ?? []) { put(l.p[0], l.p[1], l.p[2], l.h); if (l.r > 0) for (let i = 0; i < 40; i++) { const z = 1 - 2 * (i + 0.5) / 40, f = i * 2.399963, q = Math.sqrt(1 - z * z); for (const k of [0.5, 1]) put(l.p[0] + k * l.r * q * Math.cos(f), l.p[1] + k * l.r * q * Math.sin(f), l.p[2] + k * l.r * z, l.h); } }
  return { field: new SizeField(Float64Array.from(X), Float64Array.from(H), o.size, o.slope), thin, clipped };
}
function segDist(p: number[], a: number[], b: number[]): number { let t = 0, l = 0; for (let d = 0; d < 3; d++) { t += (p[d] - a[d]) * (b[d] - a[d]); l += (b[d] - a[d]) ** 2; } t = l > 0 ? Math.max(0, Math.min(1, t / l)) : 0; return Math.hypot(...[0, 1, 2].map(d => p[d] - a[d] - t * (b[d] - a[d]))); }
