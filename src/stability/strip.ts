/**
 * Elastic buckling of the cross-section of a thin-walled member by the finite strip method: local, distortional and global
 * buckling under axial force and bending, as a function of the half-wavelength (signature curve).
 *
 * The member is cut into flat strips along its length. Across a strip the in-plane displacements U (across) and V (along) are linear and the deflection W
 * is cubic; along the member U and W follow sin(πx/a) and V follows cos(πx/a), which is a member of length a with ends that are simply
 * supported and free to warp. With k = π/a and D = Et³/(12(1 − ν²)) the energies per a/2 are
 *
 *   membrane   t ∫ [ E/(1 − ν²) (U'² + k²V² − 2νk U'V) + G (kU + V')² ] ds
 *   bending    D ∫ [ W''² + k⁴W² − 2νk² W W'' + 2(1 − ν)k² W'² ] ds
 *   stress     t ∫ σ k² (U² + V² + W²) ds            (σ positive in compression, linear across the strip)
 *
 * Y. K. Cheung, Finite Strip Method in Structural Analysis (1976); M. A. Bradford and G. J. Hancock, Elastic interaction of local and lateral buckling in
 * beams, Thin-Walled Struct. 2 (1984) 1–25; B. W. Schafer and S. Ádány, Buckling analysis of cold-formed steel members using CUFSM: conventional and
 * constrained finite strip methods, 18th Int. Specialty Conf. on Cold-Formed Steel Structures (2006), for the use of the signature curve. Written from the
 * equations; no program was used. The kind of a mode is judged here by how its fold lines move, not by a constrained finite strip analysis.
 */
import { buildPattern } from '../fe/sparse';
import { zeros, Mat } from '../fe/beam';
import { positiveModes } from './eigen';
import type { Plates, ThinWalled } from './thinwall';

export interface StripModel { nodes: [number, number][]; /** Strips between nodes, with their thickness and the plate they belong to. */ strips: { i: number; j: number; t: number; plate: number }[]; /** True for the nodes of the section itself, where plates meet or end. */ corner: boolean[]; /** Plates that meet at an angle or branch there. */ fold: boolean[] }
/** Divides every plate into strips: at least `n`, and more in wide plates. */
export function stripsOf(p: Plates, n = 4): StripModel {
  const nodes = p.nodes.map(q => [...q] as [number, number]), strips: StripModel['strips'] = [], L = p.plates.map(q => Math.hypot(p.nodes[q.j][0] - p.nodes[q.i][0], p.nodes[q.j][1] - p.nodes[q.i][1])), big = Math.max(...L);
  const dir: number[][][] = p.nodes.map(() => []);
  p.plates.forEach((q, e) => {
    const a = p.nodes[q.i], b = p.nodes[q.j], m = p.plates.length > 12 ? Math.max(1, Math.round(2 * n * L[e] / big)) : Math.max(n, Math.round(2 * n * L[e] / big)), d = [(b[0] - a[0]) / L[e], (b[1] - a[1]) / L[e]]; dir[q.i].push(d); dir[q.j].push([-d[0], -d[1]]); let last = q.i;
    for (let k = 1; k <= m; k++) { const at = k === m ? q.j : nodes.push([a[0] + (b[0] - a[0]) * k / m, a[1] + (b[1] - a[1]) * k / m]) - 1; strips.push({ i: last, j: at, t: q.t, plate: e }); last = at; }
  });
  return { nodes, strips, corner: nodes.map((_, i) => i < p.nodes.length), fold: nodes.map((_, i) => i < p.nodes.length && (dir[i].length > 2 || (dir[i].length === 2 && dir[i][0][0] * dir[i][1][0] + dir[i][0][1] * dir[i][1][1] > -0.985))) };
}
/** Stress from N (compression positive), My and Mz (signs of the member diagrams), compression positive, at any point of the section. */
export function stressField(s: ThinWalled, P: number, My: number, Mz: number): (y: number, z: number) => number {
  const D = s.Iy * s.Iz - s.Iyz * s.Iyz, a = (Mz * s.Iy - My * s.Iyz) / D, b = (My * s.Iz - Mz * s.Iyz) / D; return (y, z) => P / s.A + a * y + b * z;
}
const G4 = [-0.8611363115940526, -0.3399810435848563, 0.3399810435848563, 0.8611363115940526], W4 = [0.3478548451374538, 0.6521451548625461, 0.6521451548625461, 0.3478548451374538];
/** Stiffness and stress matrix of a strip for [U, V, W, θ] at both edges, per a/2. */
function stripK(b: number, t: number, k: number, E: number, nu: number, s1: number, s2: number): { K: Mat; S: Mat } {
  const K = zeros(8), S = zeros(8), Q = E / (1 - nu * nu), G = E / (2 * (1 + nu)), D = Q * t ** 3 / 12, iw = [2, 3, 6, 7];
  for (let g = 0; g < 4; g++) {
    const r = (1 + G4[g]) / 2, c = W4[g] * b / 2, n = [1 - r, r], d = [-1 / b, 1 / b], f = c * t * (s1 + (s2 - s1) * r) * k * k;
    const w = [1 - 3 * r * r + 2 * r ** 3, b * (r - 2 * r * r + r ** 3), 3 * r * r - 2 * r ** 3, b * (r ** 3 - r * r)], w1 = [(6 * r * r - 6 * r) / b, 1 - 4 * r + 3 * r * r, (6 * r - 6 * r * r) / b, 3 * r * r - 2 * r], w2 = [(12 * r - 6) / (b * b), (6 * r - 4) / b, (6 - 12 * r) / (b * b), (6 * r - 2) / b];
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
      const u = 4 * i, v = u + 1, p = 4 * j, q = p + 1, x = c * t;
      K[u][p] += x * (Q * d[i] * d[j] + G * k * k * n[i] * n[j]); K[v][q] += x * (Q * k * k * n[i] * n[j] + G * d[i] * d[j]);
      K[u][q] += x * (-nu * Q * k * d[i] * n[j] + G * k * n[i] * d[j]); K[v][p] += x * (-nu * Q * k * n[i] * d[j] + G * k * d[i] * n[j]);
      S[u][p] += f * n[i] * n[j]; S[v][q] += f * n[i] * n[j];
    }
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { K[iw[i]][iw[j]] += c * D * (w2[i] * w2[j] + k ** 4 * w[i] * w[j] - nu * k * k * (w[i] * w2[j] + w2[i] * w[j]) + 2 * (1 - nu) * k * k * w1[i] * w1[j]); S[iw[i]][iw[j]] += f * w[i] * w[j]; }
  }
  return { K, S };
}
export interface StripMode { factor: number; /** Per node: movement along y and z, along the member, and the rotation; the largest movement is 1. */ d: Float64Array }
/** `held`: freedoms that are fixed, 4 per node in the order y, along, z, rotation (for plates with supported edges). */
export function stripBuckling(m: StripModel, E: number, nu: number, stress: (y: number, z: number) => number, a: number, want = 1, held: number[] = []): StripMode[] {
  const k = Math.PI / a, n = m.nodes.length, eq = new Int32Array(4 * n).fill(0); held.forEach(i => { eq[i] = -1; });
  // Number the nodes along the strips, so that the band stays narrow.
  const order: number[] = [], seen = new Uint8Array(n), adj: number[][] = Array.from({ length: n }, () => []); m.strips.forEach(q => { adj[q.i].push(q.j); adj[q.j].push(q.i); }); let start = adj.findIndex(l => l.length === 1); if (start < 0) start = 0; order.push(start); seen[start] = 1; for (let i = 0; i < order.length; i++) for (const q of adj[order[i]]) if (!seen[q]) { seen[q] = 1; order.push(q); }
  let neq = 0; for (const i of order) for (let d = 0; d < 4; d++) if (eq[4 * i + d] === 0) eq[4 * i + d] = neq++; else eq[4 * i + d] = -1;
  const dofs = m.strips.map(q => [0, 1, 2, 3].map(d => 4 * q.i + d).concat([0, 1, 2, 3].map(d => 4 * q.j + d))), K = buildPattern(neq, dofs.map(l => Int32Array.from(l, i => eq[i]))), S = K.like();
  m.strips.forEach((q, e) => {
    const A = m.nodes[q.i], B = m.nodes[q.j], b = Math.hypot(B[0] - A[0], B[1] - A[1]), c = (B[0] - A[0]) / b, s = (B[1] - A[1]) / b, el = stripK(b, q.t, k, E, nu, stress(...A), stress(...B));
    // U = c y + s z and W = −s y + c z; the freedoms of a node are y, V, z, θ.
    const turn = (M: Mat): Mat => { const T = zeros(8); for (const o of [0, 4]) { T[o][o] = c; T[o][o + 2] = s; T[o + 1][o + 1] = 1; T[o + 2][o] = -s; T[o + 2][o + 2] = c; T[o + 3][o + 3] = 1; } const R = zeros(8); for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) if (M[i][j]) for (let p = 0; p < 8; p++) if (T[i][p]) for (let r = 0; r < 8; r++) if (T[j][r]) R[p][r] += T[i][p] * M[i][j] * T[j][r]; return R; };
    const kk = turn(el.K), ss = turn(el.S), d = dofs[e]; for (let i = 0; i < 8; i++) for (let j = i; j < 8; j++) { const p = eq[d[i]], r = eq[d[j]]; if (p < 0 || r < 0) continue; if (kk[i][j]) K.add(p, r, kk[i][j]); if (ss[i][j]) S.add(p, r, -ss[i][j]); }
  });
  const r = positiveModes(K, S, want);
  return r.values.map((factor, i) => { const d = new Float64Array(4 * n); for (let q = 0; q < 4 * n; q++) if (eq[q] >= 0) d[q] = r.vectors[i][eq[q]]; let big = 0, sign = 1; for (let q = 0; q < n; q++) { const h = Math.hypot(d[4 * q], d[4 * q + 2]); if (h > big * (1 + 1e-6)) { big = h; sign = Math.sign(Math.abs(d[4 * q + 2]) > Math.abs(d[4 * q]) ? d[4 * q + 2] : d[4 * q]) || 1; } } for (let q = 0; q < d.length; q++) d[q] *= sign / (big || 1); return { factor, d }; });
}
export type SectionKind = 'local' | 'distortional' | 'global';
/** Local: the fold lines stay where they are. Global: the section moves as a rigid body. Distortional: fold lines move and the section changes its shape. */
export function modeKind(m: StripModel, d: Float64Array): SectionKind {
  const w = new Float64Array(m.nodes.length); m.strips.forEach(q => { const a = Math.hypot(m.nodes[q.j][0] - m.nodes[q.i][0], m.nodes[q.j][1] - m.nodes[q.i][1]) * q.t / 2; w[q.i] += a; w[q.j] += a; });
  let W = 0, cy = 0, cz = 0, uy = 0, uz = 0; m.nodes.forEach((q, i) => { W += w[i]; cy += w[i] * q[0]; cz += w[i] * q[1]; uy += w[i] * d[4 * i]; uz += w[i] * d[4 * i + 2]; }); cy /= W; cz /= W; uy /= W; uz /= W;
  let t = 0, I = 0; m.nodes.forEach((q, i) => { const y = q[0] - cy, z = q[1] - cz; I += w[i] * (y * y + z * z); t += w[i] * (y * (d[4 * i + 2] - uz) - z * (d[4 * i] - uy)); }); t /= I;
  let off = 0, all = 0, fold = 0, big = 0; m.nodes.forEach((q, i) => { const y = q[0] - cy, z = q[1] - cz, a = d[4 * i], b = d[4 * i + 2]; off += w[i] * ((a - uy + t * z) ** 2 + (b - uz - t * y) ** 2); all += w[i] * (a * a + b * b); big = Math.max(big, Math.hypot(a, b)); if (m.fold[i]) fold = Math.max(fold, Math.hypot(a, b)); });
  return off < 0.03 * all ? 'global' : fold < 0.15 * big ? 'local' : 'distortional';
}
export interface CurvePoint { a: number; factor: number; kind: SectionKind }
export interface Signature { points: CurvePoint[]; minima: (CurvePoint & { mode: StripMode })[]; model: StripModel }
/** The signature curve between two half-wavelengths, with its minima found to a part in ten thousand of the length. */
export function signature(p: Plates, E: number, nu: number, stress: (y: number, z: number) => number, o: { from?: number; to?: number; count?: number; strips?: number } = {}, cancelled?: () => boolean): Signature {
  const model = stripsOf(p, o.strips ?? 4), L = p.plates.map(q => Math.hypot(p.nodes[q.j][0] - p.nodes[q.i][0], p.nodes[q.j][1] - p.nodes[q.i][1])), ys = p.nodes.map(q => q[0]), zs = p.nodes.map(q => q[1]), size = Math.max(Math.max(...ys) - Math.min(...ys), Math.max(...zs) - Math.min(...zs)), from = o.from && o.from > 0 ? o.from : Math.max(0.15 * Math.max(...L), 0.05 * size), to = o.to && o.to > 0 ? o.to : 60 * size, n = Math.max(8, Math.min(200, Math.round(o.count ?? 50)));
  if (!(from < to)) throw new Error('The shortest half-wavelength must be less than the longest');
  const at = (a: number): (CurvePoint & { mode: StripMode }) | null => { if (cancelled?.()) throw new Error('Analysis cancelled'); const r = stripBuckling(model, E, nu, stress, a)[0]; return r ? { a, factor: r.factor, kind: modeKind(model, r.d), mode: r } : null; };
  const list = Array.from({ length: n }, (_, i) => at(from * (to / from) ** (i / (n - 1)))).filter(q => q !== null), minima: Signature['minima'] = [];
  for (let i = 1; i < list.length - 1; i++) if (list[i].factor < list[i - 1].factor && list[i].factor <= list[i + 1].factor) {
    let lo = Math.log(list[i - 1].a), hi = Math.log(list[i + 1].a), best = list[i]; const g = (Math.sqrt(5) - 1) / 2; let x1 = hi - g * (hi - lo), x2 = lo + g * (hi - lo), f1 = at(Math.exp(x1))!, f2 = at(Math.exp(x2))!;
    for (let k = 0; k < 20 && hi - lo > 1e-4; k++) { if (f1.factor < f2.factor) { hi = x2; x2 = x1; f2 = f1; x1 = hi - g * (hi - lo); f1 = at(Math.exp(x1))!; } else { lo = x1; x1 = x2; f1 = f2; x2 = lo + g * (hi - lo); f2 = at(Math.exp(x2))!; } }
    for (const q of [f1, f2]) if (q.factor < best.factor) best = q; minima.push(best);
  }
  return { points: list.map(({ a, factor, kind }) => ({ a, factor, kind })).concat(minima.map(({ a, factor, kind }) => ({ a, factor, kind }))).sort((p2, q) => p2.a - q.a), minima, model };
}
