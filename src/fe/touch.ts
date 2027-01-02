/**
 * Bodies of solid elements that lie against each other without sharing their nodes. Elements are joined by common nodes
 * only, so such bodies hang together at the few nodes that happen to meet, or not at all.
 */
import { faceCorners } from './solid';
import type { OuterFace } from './solid';

export interface Touch { /** Faces that lie on a face of another element, and their area [m²]. */ faces: number; area: number; /** One of the places. */ at: number[] }
/** Outer faces that lie within `gap` (or 2 % of their size) of another outer face that looks the other way. */
export function touchingFaces(X: ArrayLike<number>, outer: OuterFace[], gap: number): Touch | null {
  const T: { p: number[][]; n: number[]; c: number[]; h: number; A: number }[] = [], sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (u: number[], w: number[]) => [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  let mean = 0; const lo = [Infinity, Infinity, Infinity];
  for (const f of outer) {
    const p = faceCorners(f.n).map(k => [X[3 * k], X[3 * k + 1], X[3 * k + 2]]), m = p.length === 4 ? cross(sub(p[2], p[0]), sub(p[3], p[1])) : cross(sub(p[1], p[0]), sub(p[2], p[0])), l = Math.hypot(...m) || 1; let h = 0;
    p.forEach((a, i) => { h = Math.max(h, Math.hypot(...sub(p[(i + 1) % p.length], a))); for (let d = 0; d < 3; d++) lo[d] = Math.min(lo[d], a[d]); }); mean += h;
    T.push({ p, n: m.map(x => x / l), c: [0, 1, 2].map(d => p.reduce((s, a) => s + a[d], 0) / p.length), h, A: l / 2 });
  }
  if (!T.length) return null; mean /= T.length;
  const cell = Math.max(mean, 4 * gap), key = (q: number[]) => q.join(','), at = (p: number[]) => p.map((x, d) => Math.floor((x - lo[d]) / cell)), grid = new Map<string, number[]>();
  T.forEach((t, i) => { const a = at([0, 1, 2].map(d => Math.min(...t.p.map(p => p[d])) - gap - 0.02 * t.h)), b = at([0, 1, 2].map(d => Math.max(...t.p.map(p => p[d])) + gap + 0.02 * t.h)); for (let x = a[0]; x <= b[0]; x++) for (let y = a[1]; y <= b[1]; y++) for (let z = a[2]; z <= b[2]; z++) { const k = key([x, y, z]), l = grid.get(k); if (l) l.push(i); else grid.set(k, [i]); } });
  let faces = 0, area = 0, place: number[] | null = null;
  T.forEach((t, i) => {
    for (const j of grid.get(key(at(t.c))) ?? []) {
      const o = T[j]; if (j === i || outer[i].el === outer[j].el || dot(t.n, o.n) > -0.9) continue;
      const q = sub(t.c, o.p[0]); if (Math.abs(dot(q, o.n)) > Math.max(gap, 0.02 * Math.min(t.h, o.h))) continue;
      if (!o.p.every((a, k) => { const b = o.p[(k + 1) % o.p.length]; return dot(cross(sub(b, a), sub(t.c, a)), o.n) > -1e-9 * o.h * o.h; })) continue;
      faces++; area += t.A; place ??= t.c; break;
    }
  });
  return place ? { faces, area: area / 2, at: place } : null;
}
