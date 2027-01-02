/**
 * Reading results of solids: values at any point and along a line, an estimate of the error of the mesh, sharp inner
 * corners, and the picture of a cut through the body.
 */
import type { FEModel } from './model';
import type { CaseResult } from './system';
import { solidShape, solidSlots, solidX, outerFacesOf, faceCorners, solidOperator, solidGaussStress, pointGradients, solidNodeStress, solidStressValue, SolidQuantity } from './solid';
import { Tet10 } from './tet10';

const START: Record<number, [number, number, number]> = { 8: [0, 0, 0], 6: [1 / 3, 1 / 3, 0], 4: [0.25, 0.25, 0.25], 10: [0.25, 0.25, 0.25] };
const within = (n: number, [r, s, t]: number[], e: number) => (n === 8 ? Math.abs(r) <= 1 + e && Math.abs(s) <= 1 + e && Math.abs(t) <= 1 + e : n === 6 ? r >= -e && s >= -e && r + s <= 1 + e && Math.abs(t) <= 1 + e : r >= -e && s >= -e && t >= -e && r + s + t <= 1 + e);
/** Finds the element at a point, with the place inside it (Newton's method on the shape functions). */
export class SolidFinder {
  private readonly lo: number[]; private readonly cell: number; private readonly n: number[]; private readonly grid = new Map<number, number[]>();
  constructor(readonly m: FEModel, readonly on?: ArrayLike<number | boolean>) {
    const S = m.solids!, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const s of S) for (const k of s.n) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], m.nodes[3 * k + d]); hi[d] = Math.max(hi[d], m.nodes[3 * k + d]); }
    const w = hi.map((x, d) => x - lo[d]), V = Math.max(1e-300, w[0] * w[1] * w[2]); this.cell = Math.max(Math.cbrt(V / S.length) * 1.5, Math.max(...w) / 200); this.lo = lo; this.n = w.map(x => Math.floor(x / this.cell) + 1);
    S.forEach((s, e) => { if (on && !on[e]) return; const a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity]; for (const k of s.n) for (let d = 0; d < 3; d++) { a[d] = Math.min(a[d], m.nodes[3 * k + d]); b[d] = Math.max(b[d], m.nodes[3 * k + d]); } const p = a.map((x, d) => Math.max(0, Math.floor((x - lo[d]) / this.cell - 0.02))), q = b.map((x, d) => Math.min(this.n[d] - 1, Math.floor((x - lo[d]) / this.cell + 0.02))); for (let i = p[0]; i <= q[0]; i++) for (let j = p[1]; j <= q[1]; j++) for (let k = p[2]; k <= q[2]; k++) { const c = (i * this.n[1] + j) * this.n[2] + k, l = this.grid.get(c); if (l) l.push(e); else this.grid.set(c, [e]); } });
  }
  /** Element and shape functions at a point; null outside the body. */
  find(p: number[]): { e: number; N: number[] } | null {
    const c = p.map((x, d) => Math.min(this.n[d] - 1, Math.max(0, Math.floor((x - this.lo[d]) / this.cell)))); let best: { e: number; N: number[]; out: number } | null = null;
    for (const e of this.grid.get((c[0] * this.n[1] + c[1]) * this.n[2] + c[2]) ?? []) {
      const X = solidX(this.m, this.m.solids![e]), nn = X.length; let r = [...START[nn]], ok = false;
      for (let it = 0; it < 15; it++) { const s = solidShape(nn, r as [number, number, number]), f = [...p], J = [0, 0, 0, 0, 0, 0, 0, 0, 0]; for (let a = 0; a < nn; a++) for (let d = 0; d < 3; d++) { f[d] -= s.N[a] * X[a][d]; for (let k = 0; k < 3; k++) J[3 * d + k] += X[a][d] * s.d[a][k]; }
        const [a, b, c1, d, g, h, i, j, k] = J, A = g * k - h * j, B = h * i - d * k, C = d * j - g * i, det = a * A + b * B + c1 * C; if (!(Math.abs(det) > 0)) break; const dr = [(A * f[0] + (c1 * j - b * k) * f[1] + (b * h - c1 * g) * f[2]) / det, (B * f[0] + (a * k - c1 * i) * f[1] + (c1 * d - a * h) * f[2]) / det, (C * f[0] + (b * i - a * j) * f[1] + (a * g - b * d) * f[2]) / det];
        r = r.map((x, q) => Math.max(-3, Math.min(3, x + dr[q]))); if (Math.hypot(...dr) < 1e-10) { ok = true; break; } }
      if (!ok) continue; if (within(nn, r, 1e-7)) return { e, N: solidShape(nn, r as [number, number, number]).N };
      if (within(nn, r, 0.02)) { const out = Math.max(...r.map(x => Math.abs(x))); if (!best || out < best.out) best = { e, N: solidShape(nn, r as [number, number, number]).N, out }; }
    }
    return best;
  }
}
/** The six stress components at a point from the averaged nodal stresses, and the displacement there. */
export function valueAt(m: FEModel, c: CaseResult, hit: { e: number; N: number[] }): { s: number[]; u: number[]; peq: number } {
  const sl = solidSlots(m).el[hit.e], n = m.solids![hit.e].n, s = [0, 0, 0, 0, 0, 0], u = [0, 0, 0], q = (c as { peqN?: Float64Array }).peqN; let peq = 0;
  hit.N.forEach((w, a) => { for (let i = 0; i < 6; i++) s[i] += w * c.solidN![6 * sl[a] + i]; for (let d = 0; d < 3; d++) u[d] += w * c.u[6 * n[a] + d]; if (q) peq += w * q[sl[a]]; }); return { s, u, peq };
}
export function quantityAt(m: FEModel, c: CaseResult, hit: { e: number; N: number[] }, q: SolidQuantity): number { const x = valueAt(m, c, hit); return q === 'disp' ? Math.hypot(x.u[0], x.u[1], x.u[2]) : q === 'ux' ? x.u[0] : q === 'uy' ? x.u[1] : q === 'uz' ? x.u[2] : q === 'peq' ? x.peq : solidStressValue(x.s, q); }

/**
 * Error of the stresses by O. C. Zienkiewicz and J. Z. Zhu ("A simple error estimator and adaptive procedure for practical
 * engineering analysis", Int. J. Numer. Meth. Engng 24, 1987): the stresses of each element are compared with the smooth
 * ones averaged at the nodes, in the energy norm. `share`: error of each element over the energy of the whole body per
 * element; `total`: relative error of the whole.
 */
export function solidError(m: FEModel, c: CaseResult): { element: Float64Array; total: number; energy: number } {
  const S = m.solids!, sl = solidSlots(m), out = new Float64Array(S.length); let E2 = 0, U2 = 0;
  S.forEach((s, e) => {
    const X = solidX(m, s), mat = m.materials[s.mat], u = s.n.flatMap(k => [c.u[6 * k], c.u[6 * k + 1], c.u[6 * k + 2]]), lean = s.n.length === 10, op = lean ? new Tet10(X, mat) : solidOperator(X, mat), g = solidGaussStress(op, u), pts = pointGradients(X), N = gaussShape(s.n.length); let a = 0, b = 0;
    // Stresses with the temperature taken off show in the nodal values too: compare differences from the element mean.
    const mean = [0, 0, 0, 0, 0, 0], own = [0, 0, 0, 0, 0, 0]; for (let p = 0; p < pts.length; p++) for (let i = 0; i < 6; i++) { mean[i] += g[6 * p + i] / pts.length; } for (let i = 0; i < 6; i++) own[i] = c.solidS![6 * e + i] - mean[i];
    for (let p = 0; p < pts.length; p++) { const d = [0, 0, 0, 0, 0, 0], h = [0, 0, 0, 0, 0, 0]; for (let i = 0; i < 6; i++) { h[i] = g[6 * p + i] + own[i]; let v = 0; N[p].forEach((w, k) => { v += w * c.solidN![6 * sl.el[e][k] + i]; }); d[i] = v - h[i]; } a += pts[p].w * density(d, mat.E, mat.nu); b += pts[p].w * density(h, mat.E, mat.nu); }
    out[e] = a; E2 += a; U2 += b;
  });
  const total = U2 + E2 > 0 ? Math.sqrt(E2 / (U2 + E2)) : 0, per = Math.sqrt((U2 + E2) / S.length) || 1; for (let e = 0; e < out.length; e++) out[e] = Math.sqrt(out[e]) / per;
  return { element: out, total, energy: U2 / 2 };
}
const density = (s: number[], E: number, nu: number) => ((1 + nu) * (s[0] ** 2 + s[1] ** 2 + s[2] ** 2 + 2 * (s[3] ** 2 + s[4] ** 2 + s[5] ** 2)) - nu * (s[0] + s[1] + s[2]) ** 2) / E;
const G2 = 1 / Math.sqrt(3), TA = (5 + 3 * Math.sqrt(5)) / 20, TB = (5 - Math.sqrt(5)) / 20;
const gaussShape = (n: number): number[][] => { const P: [number, number, number][] = n === 8 ? [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]].map(q => q.map(x => x * G2) as [number, number, number]) : n === 6 ? [-G2, G2].flatMap(t => [[1 / 6, 1 / 6], [2 / 3, 1 / 6], [1 / 6, 2 / 3]].map(([r, s]) => [r, s, t] as [number, number, number])) : n === 4 ? [[0.25, 0.25, 0.25]] : [[TB, TB, TB], [TA, TB, TB], [TB, TA, TB], [TB, TB, TA]]; return P.map(p => solidShape(n, p).N); };

/** Sharp inner edges of the body: where two faces meet with the material around more than 180° + `angle`. */
export function innerEdges(m: FEModel, angle = 25): [number, number][] {
  const F = outerFacesOf(m), seen = new Map<string, number>(), out: [number, number][] = [], x = (n: number) => [m.nodes[3 * n], m.nodes[3 * n + 1], m.nodes[3 * n + 2]];
  const N = F.map(f => { const [a, b, c] = faceCorners(f.n).map(x), u = b.map((q, d) => q - a[d]), w = c.map((q, d) => q - a[d]), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(n[0], n[1], n[2]) || 1; return n.map(q => q / l); }), mid = (i: number) => { const c = faceCorners(F[i].n).map(x); return [0, 1, 2].map(d => c.reduce((s, q) => s + q[d], 0) / c.length); };
  F.forEach((f, i) => { const c = faceCorners(f.n); c.forEach((a, k) => { const b = c[(k + 1) % c.length], key = a < b ? `${a},${b}` : `${b},${a}`, j = seen.get(key); if (j === undefined) { seen.set(key, i); return; } const cs = N[i][0] * N[j][0] + N[i][1] * N[j][1] + N[i][2] * N[j][2]; if (cs > Math.cos(angle * Math.PI / 180)) return; const p = mid(j), q = x(a); if ((p[0] - q[0]) * N[i][0] + (p[1] - q[1]) * N[i][1] + (p[2] - q[2]) * N[i][2] > 0) out.push([a, b]); }); });
  return out;
}
export interface Peak { value: number; place: number[]; node: number; /** Largest difference between the elements that meet there, over the value. */ spread: number; /** Why the value may grow without limit, or ''. */ doubt: string; /** The body turns inward by 25° to 50° from one element to the next there: a corner, or a small hole with too few elements. */ coarse: boolean; size: number }
/** The largest value of a stress quantity on the body, and how far it can be trusted. */
export function solidPeak(m: FEModel, c: CaseResult, q: SolidQuantity, on?: ArrayLike<number | boolean>): Peak {
  const sl = solidSlots(m), used = new Uint8Array(sl.count); m.solids!.forEach((_, e) => { if (!on || on[e]) for (const k of sl.el[e]) used[k] = 1; });
  let best = -Infinity, at = -1; for (let k = 0; k < sl.count; k++) if (used[k]) { const v = q === 'peq' ? (c as { peqN?: Float64Array }).peqN?.[k] ?? 0 : solidStressValue(c.solidN!.subarray(6 * k, 6 * k + 6), q); if (v > best) { best = v; at = k; } }
  const node = sl.node[at], p = [m.nodes[3 * node], m.nodes[3 * node + 1], m.nodes[3 * node + 2]]; let lo = Infinity, hi = -Infinity, size = 0, count = 0;
  if (q !== 'peq') m.solids!.forEach((s, e) => { const a = s.n.indexOf(node); if (a < 0 || sl.el[e][a] !== at) return; const X = solidX(m, s), mat = m.materials[s.mat], g = solidGaussStress(s.n.length === 10 ? new Tet10(X, mat) : solidOperator(X, mat), s.n.flatMap(k => [c.u[6 * k], c.u[6 * k + 1], c.u[6 * k + 2]])), v = cornerValue(s.n.length, g, a), x = solidStressValue(v, q); lo = Math.min(lo, x); hi = Math.max(hi, x); for (let i = 1; i < 4; i++) { size += Math.hypot(X[i][0] - X[0][0], X[i][1] - X[0][1], X[i][2] - X[0][2]); count++; } });
  size /= count || 1; let doubt = ''; const d = (k: number) => Math.hypot(m.nodes[3 * k] - p[0], m.nodes[3 * k + 1] - p[1], m.nodes[3 * k + 2] - p[2]);
  for (const [a, b] of innerEdges(m, 50)) if (Math.min(d(a), d(b)) < 1.05 * size) { doubt = 'at a sharp inner corner'; break; }
  let coarse = false; if (!doubt) for (const [a, b] of innerEdges(m)) if (Math.min(d(a), d(b)) < 1.05 * size) { coarse = true; break; }
  if (!doubt) { const held = new Set(m.supports.filter(s => !likeMirror(m, s.node)).map(s => s.node)); if (held.size && [...held].some(k => d(k) < 0.8 * size)) doubt = 'at a support'; }
  if (!doubt) for (const l of m.loads) if (l.t === 'node' && Math.hypot(l.f[0], l.f[1], l.f[2]) > 0 && m.loads.length < 50 && d(l.node) < size) { doubt = 'at a point load'; break; }
  return { value: best, place: p, node, spread: best !== 0 && hi >= lo ? (hi - lo) / Math.abs(best) : 0, doubt, coarse, size };
}
/**
 * True for a node on a flat face that is only kept from moving along its normal, as on a plane of symmetry: the body
 * goes on behind it like a mirror image, so the stresses stay finite there. Where the held area ends within the face, or
 * another face meets it at a slant, this does not hold.
 */
function likeMirror(m: FEModel, node: number): boolean {
  let c = mirrors.get(m); if (!c) { const at = new Map<number, number[]>(), F = outerFacesOf(m); F.forEach((f, i) => f.n.forEach(k => { const l = at.get(k); if (l) l.push(i); else at.set(k, [i]); })); c = { at, F, sup: new Map(m.supports.map(s => [s.node, s])) }; mirrors.set(m, c); }
  const { at, F, sup } = c, s = sup.get(node)!, axes = (q: typeof s) => q.axes ?? [1, 0, 0, 0, 1, 0, 0, 0, 1], near = at.get(node); if (!near || s.disp?.some(x => x) || s.spring?.some(x => x)) return false;
  const along = (q: typeof s | undefined, d: number[]) => !!q && [0, 1, 2].some(i => { const a = axes(q); return q.fix[i] && Math.abs(a[3 * i] * d[0] + a[3 * i + 1] * d[1] + a[3 * i + 2] * d[2]) > 0.999; });
  return [0, 1, 2].every(i => {
    if (!s.fix[i]) return true; const d = axes(s).slice(3 * i, 3 * i + 3); let own = 0;
    for (const j of near) { const [a, b, q] = faceCorners(F[j].n).map(k => [m.nodes[3 * k], m.nodes[3 * k + 1], m.nodes[3 * k + 2]]), u = b.map((x, e) => x - a[e]), w = q.map((x, e) => x - a[e]), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], t = Math.abs(n[0] * d[0] + n[1] * d[1] + n[2] * d[2]) / (Math.hypot(n[0], n[1], n[2]) || 1); if (t > 0.999) { if (!F[j].n.every(k => along(sup.get(k), d))) return false; own++; } else if (t > 0.2) return false; }
    return own > 0;
  });
}
const mirrors = new WeakMap<FEModel, { at: Map<number, number[]>; F: ReturnType<typeof outerFacesOf>; sup: Map<number, FEModel['supports'][number]> }>();
const cornerValue = (n: number, g: Float64Array, a: number): number[] => { const r = solidNodeStress(n, g).nodes; return Array.from(r.subarray(6 * a, 6 * a + 6)); };

// ---- cut -----------------------------------------------------------------------------------------
const H2T = [[0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6], [0, 7, 4, 6], [0, 4, 5, 6], [0, 5, 1, 6]], W2T = [[0, 1, 2, 5], [0, 1, 5, 4], [0, 4, 5, 3]], Q2T = [[0, 4, 6, 7], [4, 1, 5, 8], [6, 5, 2, 9], [7, 8, 9, 3], [4, 6, 7, 8], [4, 5, 6, 8], [6, 7, 8, 9], [5, 6, 8, 9]];
const PARTS: Record<number, number[][]> = { 4: [[0, 1, 2, 3]], 10: Q2T, 6: W2T, 8: H2T };
/**
 * Triangles of the cut of the plane n · x = d through the solids, with a value at every point (from one value per place
 * of solidSlots). `pos`: coordinates of every node as drawn. Elements are divided into small tetrahedra (8 for the 10-node
 * one), in which values are linear.
 */
export function cutSolids(m: FEModel, pos: ArrayLike<number>, n: number[], d: number, vals?: ArrayLike<number>, on?: ArrayLike<number | boolean>): { xyz: Float32Array; val: Float32Array; owner: Int32Array } {
  const X: number[] = [], V: number[] = [], own: number[] = [], sl = solidSlots(m), nn = pos.length / 3, h = new Float32Array(nn); for (let i = 0; i < nn; i++) h[i] = n[0] * pos[3 * i] + n[1] * pos[3 * i + 1] + n[2] * pos[3 * i + 2] - d;
  const cut = (a: number, b: number, sa: number, sb: number, out: number[][]) => { const t = h[a] / (h[a] - h[b]); out.push([pos[3 * a] + t * (pos[3 * b] - pos[3 * a]), pos[3 * a + 1] + t * (pos[3 * b + 1] - pos[3 * a + 1]), pos[3 * a + 2] + t * (pos[3 * b + 2] - pos[3 * a + 2]), vals ? vals[sa] + t * (vals[sb] - vals[sa]) : 0]); };
  m.solids!.forEach((s, e) => {
    if (on && !on[e]) return; let lo = Infinity, hi = -Infinity; for (const k of s.n) { if (h[k] < lo) lo = h[k]; if (h[k] > hi) hi = h[k]; } if (lo >= 0 || hi < 0) return;
    for (const q of PARTS[s.n.length]) {
      const up: number[] = [], dn: number[] = []; for (const i of q) (h[s.n[i]] >= 0 ? up : dn).push(i); if (!up.length || !dn.length) continue;
      const P: number[][] = [], c = (i: number, j: number) => cut(s.n[i], s.n[j], sl.el[e][i], sl.el[e][j], P); if (up.length === 2) { c(up[0], dn[0]); c(up[0], dn[1]); c(up[1], dn[1]); c(up[1], dn[0]); } else { const [o, r] = up.length === 1 ? [up, dn] : [dn, up]; for (const j of r) c(o[0], j); }
      // All triangles turn the same way around n, so that they are lit alike.
      { const [a, b, c] = P, u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; if ((u[1] * w[2] - u[2] * w[1]) * n[0] + (u[2] * w[0] - u[0] * w[2]) * n[1] + (u[0] * w[1] - u[1] * w[0]) * n[2] < 0) P.reverse(); }
      for (let k = 1; k + 1 < P.length; k++) { for (const p of [P[0], P[k], P[k + 1]]) { X.push(p[0], p[1], p[2]); V.push(p[3]); } own.push(e); }
    }
  });
  return { xyz: Float32Array.from(X), val: Float32Array.from(V), owner: Int32Array.from(own) };
}
