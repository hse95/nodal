/**
 * Solid elements with three translations per node: 8-node hexahedron, 6-node wedge, 4-node and 10-node tetrahedron.
 *
 * Hexahedron: trilinear shape functions with the three incompatible modes 1 − ξ², 1 − η², 1 − ζ² for each displacement
 * component (Wilson, Taylor, Doherty and Ghaboussi 1973) in the form that passes the patch test for any shape (Taylor,
 * Beresford and Wilson 1976): the gradients of the modes use the Jacobian of the element center and are scaled by
 * det J0 / det J, so that their integral over the element is zero. The nine internal parameters are eliminated in the
 * element. For a parallelepiped this is the enhanced assumed strain element with nine parameters (Simo and Rifai 1990).
 * Wedge: linear triangle times linear thickness, with the mode 1 − ζ² only, so that it bends correctly through its
 * thickness and does not depend on the numbering of the triangle. Tetrahedra: the constant strain and the quadratic
 * displacement elements in their standard form.
 *
 * With gradients g_a of the shape functions (and of the modes, treated as extra nodes) and Lamé constants λ, μ:
 *   K_ab = ∫ [ λ g_a g_bᵀ + μ g_b g_aᵀ + μ (g_a · g_b) I ] dV.
 * Stresses are ordered xx, yy, zz, xy, yz, zx in global axes. They are computed at the integration points and
 * extrapolated to the nodes with the linear functions through those points.
 */
import type { Mat } from './beam';
import { zeros, invert } from './beam';
import type { FEModel, FESolid, Material } from './model';

export const SOLID_NAMES: Record<number, string> = { 4: '4-node tetrahedron', 6: '6-node wedge', 8: '8-node hexahedron', 10: '10-node tetrahedron' };
export class SolidShapeError extends Error {}

type Pt = [number, number, number];
const H8: Pt[] = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
const EDGES10 = [[0, 1], [1, 2], [2, 0], [0, 3], [1, 3], [2, 3]];

/** Shape functions and their derivatives [d/dr, d/ds, d/dt per node] at a point of the parent element. */
export function solidShape(nn: number, p: Pt): { N: number[]; d: Pt[] } {
  const [r, s, t] = p;
  if (nn === 8) return {
    N: H8.map(([a, b, c]) => (1 + a * r) * (1 + b * s) * (1 + c * t) / 8),
    d: H8.map(([a, b, c]) => [a * (1 + b * s) * (1 + c * t) / 8, b * (1 + a * r) * (1 + c * t) / 8, c * (1 + a * r) * (1 + b * s) / 8]),
  };
  if (nn === 6) {
    const L = [1 - r - s, r, s], dL = [[-1, -1], [1, 0], [0, 1]], N: number[] = [], d: Pt[] = [];
    for (const c of [-1, 1]) for (let i = 0; i < 3; i++) { N.push(L[i] * (1 + c * t) / 2); d.push([dL[i][0] * (1 + c * t) / 2, dL[i][1] * (1 + c * t) / 2, c * L[i] / 2]); }
    return { N, d };
  }
  const L = [1 - r - s - t, r, s, t], dL: Pt[] = [[-1, -1, -1], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
  if (nn === 4) return { N: L, d: dL };
  return {
    N: [...L.map(x => x * (2 * x - 1)), ...EDGES10.map(([i, j]) => 4 * L[i] * L[j])],
    d: [...L.map((x, i) => dL[i].map(q => (4 * x - 1) * q) as Pt), ...EDGES10.map(([i, j]) => [0, 1, 2].map(k => 4 * (dL[i][k] * L[j] + L[i] * dL[j][k])) as Pt)],
  };
}

const G2 = 1 / Math.sqrt(3), G3 = Math.sqrt(0.6), TA = (5 + 3 * Math.sqrt(5)) / 20, TB = (5 - Math.sqrt(5)) / 20;
const LINE3: [number, number][] = [[-G3, 5 / 9], [0, 8 / 9], [G3, 5 / 9]];
const LINE4: [number, number][] = (() => { const a = Math.sqrt(3 / 7 - 2 / 7 * Math.sqrt(1.2)), b = Math.sqrt(3 / 7 + 2 / 7 * Math.sqrt(1.2)), wa = (18 + Math.sqrt(30)) / 36, wb = (18 - Math.sqrt(30)) / 36; return [[-b, wb], [-a, wa], [a, wa], [b, wb]]; })();
type Rule = { p: Pt; w: number }[];
/** Integration points of the stiffness, which are also the points where stresses are computed. */
const RULES: Record<number, Rule> = {
  8: H8.map(q => ({ p: q.map(x => x * G2) as Pt, w: 1 })),
  6: [-G2, G2].flatMap(t => [[1 / 6, 1 / 6], [2 / 3, 1 / 6], [1 / 6, 2 / 3]].map(([r, s]) => ({ p: [r, s, t] as Pt, w: 1 / 6 }))),
  4: [{ p: [0.25, 0.25, 0.25], w: 1 / 6 }],
  10: [[TB, TB, TB], [TA, TB, TB], [TB, TA, TB], [TB, TB, TA]].map(p => ({ p: p as Pt, w: 1 / 24 })),
};
/** Rules for the mass matrix, exact also for distorted elements with straight edges. */
const MASS_RULES: Record<number, Rule> = (() => {
  const cube: Rule = [], wedge: Rule = [], tet: Rule = [];
  for (const [a, wa] of LINE3) for (const [b, wb] of LINE3) for (const [c, wc] of LINE3) cube.push({ p: [a, b, c], w: wa * wb * wc });
  // Triangle and tetrahedron by collapsing the square and the cube (conical product rule).
  for (const [a, wa] of LINE4) for (const [b, wb] of LINE4) {
    const x = (1 + a) / 2, y = (1 + b) / 2;
    for (const [c, wc] of LINE3) wedge.push({ p: [x * (1 - y), y, c], w: wa * wb * wc * (1 - y) / 4 });
    for (const [c, wc] of LINE4) { const z = (1 + c) / 2; tet.push({ p: [x * (1 - y) * (1 - z), y * (1 - z), z], w: wa * wb * wc * (1 - y) * (1 - z) ** 2 / 8 }); }
  }
  return { 8: cube, 6: wedge, 4: tet, 10: tet };
})();
/** Extrapolation of values at the integration points to the nodes: rows = nodes, columns = points. */
const EXTRA: Record<number, Mat> = (() => {
  const s3 = Math.sqrt(3), h = H8.map(q => H8.map(g => g.reduce((x, gi, i) => x * (1 + s3 * gi * q[i]) / 2, 1)));
  const tri = [[5 / 3, -1 / 3, -1 / 3], [-1 / 3, 5 / 3, -1 / 3], [-1 / 3, -1 / 3, 5 / 3]];
  const w = [-1, 1].flatMap(z => [0, 1, 2].map(i => [-1, 1].flatMap(g => tri[i].map(x => x * (1 + s3 * g * z) / 2))));
  // Linear function through the four points: barycentric coordinates of a corner with respect to them.
  const a = (1 - TB) / (TA - TB), b = -TB / (TA - TB), c4 = [0, 1, 2, 3].map(i => [0, 1, 2, 3].map(j => (i === j ? a : b)));
  return { 8: h, 6: w, 4: [0, 1, 2, 3].map(() => [1]), 10: [...c4, ...EDGES10.map(([i, j]) => c4[i].map((x, k) => (x + c4[j][k]) / 2))] };
})();

function jacobian(X: number[][], d: Pt[]): { inv: number[]; det: number } {
  // J[i][j] = dx_j / dr_i
  let a = 0, b = 0, c = 0, e = 0, f = 0, g = 0, h = 0, i = 0, j = 0;
  for (let n = 0; n < X.length; n++) { const [x, y, z] = X[n], [r, s, t] = d[n]; a += r * x; b += r * y; c += r * z; e += s * x; f += s * y; g += s * z; h += t * x; i += t * y; j += t * z; }
  const A = f * j - g * i, B = g * h - e * j, C = e * i - f * h, det = a * A + b * B + c * C, q = 1 / det;
  // Inverse: dr_i / dx_j, stored as inv[3 * j + i] (row j = global direction).
  return { det, inv: [A * q, (c * i - b * j) * q, (b * g - c * f) * q, B * q, (a * j - c * h) * q, (c * e - a * g) * q, C * q, (b * h - a * i) * q, (a * f - b * e) * q] };
}
const toGlobal = (inv: number[], d: Pt): Pt => [inv[0] * d[0] + inv[1] * d[1] + inv[2] * d[2], inv[3] * d[0] + inv[4] * d[1] + inv[5] * d[2], inv[6] * d[0] + inv[7] * d[1] + inv[8] * d[2]];
const CENTER: Record<number, Pt> = { 8: [0, 0, 0], 6: [1 / 3, 1 / 3, 0], 4: [0.25, 0.25, 0.25], 10: [0.25, 0.25, 0.25] };
/** Parent derivatives of the incompatible modes. */
const modes = (nn: number, p: Pt): Pt[] => (nn === 8 ? [[-2 * p[0], 0, 0], [0, -2 * p[1], 0], [0, 0, -2 * p[2]]] : nn === 6 ? [[0, 0, -2 * p[2]]] : []);

/** Node order that makes the volume positive (null = already right). Throws when the shape itself is not valid. */
export function orientSolid(X: number[][], id = ''): { order: number[] | null; corner: boolean } {
  const nn = X.length, name = `Solid element${id ? ` "${id}"` : ''} at (${X[0].map(x => +x.toFixed(3)).join(', ')})`;
  if (!RULES[nn]) throw new SolidShapeError(`${name} has ${nn} corners. A solid needs 8 (hexahedron), 6 (wedge), 4 or 10 (tetrahedron).`);
  let size = 0; for (const p of X) size = Math.max(size, Math.hypot(p[0] - X[0][0], p[1] - X[0][1], p[2] - X[0][2]));
  const det = RULES[nn].map(q => jacobian(X, solidShape(nn, q.p).d).det), lo = Math.min(...det), hi = Math.max(...det), tiny = 1e-12 * size ** 3;
  if (Math.max(Math.abs(lo), Math.abs(hi)) <= tiny) throw new SolidShapeError(`${name} is flat: it has no volume. Check its corner points.`);
  if (lo <= tiny && hi >= -tiny) throw new SolidShapeError(`${name} is twisted or folded (its Jacobian changes sign). ${nn === 8 ? 'Give the four corners of the bottom face in order around the face, then the four corners above them in the same order.' : nn === 6 ? 'Give the three corners of the bottom triangle, then the three above them in the same order.' : 'Use a mesh with less distorted elements.'}`);
  // Corners with a reversed Jacobian: the element still works, but its stresses there are poor.
  let corner = false;
  if (nn === 8) for (const c of H8) if (jacobian(X, solidShape(8, c).d).det * Math.sign(hi + lo) <= tiny) corner = true;
  const order = hi > 0 && lo > 0 ? null : nn === 8 ? [4, 5, 6, 7, 0, 1, 2, 3] : nn === 6 ? [3, 4, 5, 0, 1, 2] : nn === 4 ? [1, 0, 2, 3] : [1, 0, 2, 3, 4, 6, 5, 8, 7, 9];
  return { order, corner };
}

export interface SolidOp {
  nn: number;
  /** Condensed stiffness, 3 DOFs per node. */
  K: Mat;
  /** Stress at the integration points from nodal displacements: [point][component] x DOF, flat. */
  S: Float64Array; np: number;
  /** ∫ N_a dV and ∫ N_a N_b dV (without density). */
  body: number[]; mass: Mat; volume: number;
  /** Nodal forces of a unit free volumetric-type strain (ε0 = 1 in all three directions). */
  thermal: Float64Array;
  lambda: number; mu: number;
  /** Stresses at the integration points without the matrix S (elements of large meshes, tet10.ts). */
  gauss?(u: ArrayLike<number>, free: number): Float64Array;
}
export function lame(m: Material): { lambda: number; mu: number } {
  if (!(m.nu > -1 && m.nu < 0.5)) throw new SolidShapeError(`Material "${m.name}": Poisson's ratio must be between -1 and 0.5 (not included) for solid elements; it is ${m.nu}.`);
  return { lambda: m.E * m.nu / ((1 + m.nu) * (1 - 2 * m.nu)), mu: m.E / (2 * (1 + m.nu)) };
}

/** Gradients of the shape functions and of the modes, and the integration weight, at each integration point. */
export function pointGradients(X: number[][]): { g: Pt[]; w: number }[] {
  const nn = X.length, J0 = jacobian(X, solidShape(nn, CENTER[nn]).d);
  return RULES[nn].map(q => {
    const J = jacobian(X, solidShape(nn, q.p).d);
    if (!(J.det > 0)) throw new SolidShapeError(`A solid element at (${X[0].map(x => +x.toFixed(3)).join(', ')}) has a zero or negative Jacobian. Check the order and position of its corners.`);
    const g = solidShape(nn, q.p).d.map(d => toGlobal(J.inv, d)), f = J0.det / J.det;
    for (const m of modes(nn, q.p)) g.push(toGlobal(J0.inv, m).map(x => x * f) as Pt);
    return { g, w: q.w * J.det };
  });
}

/** All element matrices for corner coordinates X (oriented) and a material. */
export function solidOperator(X: number[][], mat: Material): SolidOp {
  const nn = X.length, { lambda, mu } = lame(mat), pts = pointGradients(X), nt = pts[0].g.length, n = 3 * nn, N = 3 * nt, np = pts.length;
  const F = new Float64Array(N * N), thermal = new Float64Array(n), k3 = 3 * lambda + 2 * mu;
  let volume = 0;
  for (const { g, w } of pts) {
    volume += w;
    for (let a = 0; a < nt; a++) {
      const ga = g[a], la = lambda * w, m = mu * w;
      if (a < nn) for (let i = 0; i < 3; i++) thermal[3 * a + i] += k3 * w * ga[i];
      for (let b = a; b < nt; b++) {
        const gb = g[b], dot = m * (ga[0] * gb[0] + ga[1] * gb[1] + ga[2] * gb[2]);
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) F[(3 * a + i) * N + 3 * b + j] += la * ga[i] * gb[j] + m * gb[i] * ga[j] + (i === j ? dot : 0);
      }
    }
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < i; j++) F[i * N + j] = F[j * N + i];
  // Eliminate the internal parameters: a = −Kaa⁻¹ Kau u.
  const q = N - n, K = zeros(n);
  let R: Mat = [];                                           // Kaa⁻¹ Kau
  if (q) {
    const inv = invert(Array.from({ length: q }, (_, i) => Array.from({ length: q }, (_, j) => F[(n + i) * N + n + j])));
    R = inv.map(row => Array.from({ length: n }, (_, j) => { let s = 0; for (let k = 0; k < q; k++) s += row[k] * F[(n + k) * N + j]; return s; }));
  }
  for (let i = 0; i < n; i++) for (let j = i; j < n; j++) { let s = F[i * N + j]; for (let k = 0; k < q; k++) s -= F[i * N + n + k] * R[k][j]; K[i][j] = s; K[j][i] = s; }
  const S = new Float64Array(np * 6 * n);
  pts.forEach(({ g }, p) => {
    const col = (a: number, i: number): number[] => {        // stress from a unit displacement i of node (or mode) a
      const ga = g[a], s = [lambda * ga[i], lambda * ga[i], lambda * ga[i], 0, 0, 0];
      s[i] += 2 * mu * ga[i];
      if (i === 0) { s[3] = mu * ga[1]; s[5] = mu * ga[2]; } else if (i === 1) { s[3] = mu * ga[0]; s[4] = mu * ga[2]; } else { s[4] = mu * ga[1]; s[5] = mu * ga[0]; }
      return s;
    };
    for (let a = 0; a < nn; a++) for (let i = 0; i < 3; i++) { const s = col(a, i); for (let c = 0; c < 6; c++) S[(6 * p + c) * n + 3 * a + i] = s[c]; }
    for (let k = 0; k < q; k++) { const s = col(nn + Math.floor(k / 3), k % 3); for (let c = 0; c < 6; c++) if (s[c] !== 0) for (let j = 0; j < n; j++) S[(6 * p + c) * n + j] -= s[c] * R[k][j]; }
  });
  const mass = zeros(nn), body = new Array<number>(nn).fill(0);
  for (const m of MASS_RULES[nn]) {
    const { N: Na, d } = solidShape(nn, m.p), w = m.w * jacobian(X, d).det;
    for (let a = 0; a < nn; a++) { body[a] += w * Na[a]; for (let b = 0; b < nn; b++) mass[a][b] += w * Na[a] * Na[b]; }
  }
  return { nn, K, S, np, body, mass, volume, thermal, lambda, mu };
}

/** Stress at the integration points: 6 values each. `free` is a free strain in all three directions (α ΔT). */
export function solidGaussStress(op: SolidOp, u: ArrayLike<number>, free = 0): Float64Array {
  if (op.gauss) return op.gauss(u, free);
  const n = 3 * op.nn, out = new Float64Array(6 * op.np), p0 = (3 * op.lambda + 2 * op.mu) * free;
  for (let r = 0; r < out.length; r++) { let s = 0; const o = r * n; for (let j = 0; j < n; j++) s += op.S[o + j] * u[j]; out[r] = r % 6 < 3 ? s - p0 : s; }
  return out;
}
/** Mean stress of the element (6) and stresses at its nodes (6 each) from those at the integration points. */
export function solidNodeStress(nn: number, gp: Float64Array): { mean: number[]; nodes: Float64Array } {
  const E = EXTRA[nn], np = gp.length / 6, mean = [0, 0, 0, 0, 0, 0], nodes = new Float64Array(6 * nn);
  for (let p = 0; p < np; p++) for (let c = 0; c < 6; c++) { mean[c] += gp[6 * p + c] / np; for (let a = 0; a < nn; a++) nodes[6 * a + c] += E[a][p] * gp[6 * p + c]; }
  return { mean, nodes };
}
/** Geometric stiffness ∫ (∇N_a · σ ∇N_b) I dV of the compatible displacements for stresses at the integration points. */
export function solidGeometric(X: number[][], gp: Float64Array): Mat {
  const nn = X.length, K = zeros(3 * nn);
  pointGradients(X).forEach(({ g, w }, p) => {
    const [sx, sy, sz, sxy, syz, szx] = gp.subarray(6 * p, 6 * p + 6);
    for (let b = 0; b < nn; b++) {
      const [x, y, z] = g[b], t = [sx * x + sxy * y + szx * z, sxy * x + sy * y + syz * z, szx * x + syz * y + sz * z];
      for (let a = 0; a < nn; a++) { const k = w * (g[a][0] * t[0] + g[a][1] * t[1] + g[a][2] * t[2]); for (let i = 0; i < 3; i++) K[3 * a + i][3 * b + i] += k; }
    }
  });
  return K;
}
/** Mass matrix (3 DOFs per node): consistent, or lumped (row sums; for the 10-node tetrahedron the scaled diagonal of Hinton, Rock and Zienkiewicz 1976). */
export function solidMass(op: SolidOp, rho: number, consistent: boolean): Mat {
  const nn = op.nn, M = zeros(3 * nn);
  let tr = 0; for (let a = 0; a < nn; a++) tr += op.mass[a][a];
  for (let a = 0; a < nn; a++) {
    if (!consistent) { const m = rho * (nn === 10 ? op.mass[a][a] * op.volume / tr : op.body[a]); for (let i = 0; i < 3; i++) M[3 * a + i][3 * a + i] = m; continue; }
    for (let b = 0; b < nn; b++) for (let i = 0; i < 3; i++) M[3 * a + i][3 * b + i] = rho * op.mass[a][b];
  }
  return M;
}

// ---- faces ------------------------------------------------------------------------------
const FACES: Record<number, number[][]> = {
  8: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]],
  6: [[0, 2, 1], [3, 4, 5], [0, 1, 4, 3], [1, 2, 5, 4], [2, 0, 3, 5]],
  4: [[0, 2, 1], [0, 1, 3], [1, 2, 3], [0, 3, 2]],
  10: [[0, 2, 1, 6, 5, 4], [0, 1, 3, 4, 8, 7], [1, 2, 3, 5, 9, 8], [0, 3, 2, 7, 9, 6]],
};
/** Node lists of the faces of an element, counter-clockwise seen from outside (6-node faces: corners, then midsides). */
export const solidFaces = (n: number[]): number[][] => FACES[n.length].map(f => f.map(i => n[i]));
/** Pieces of a face for drawing: a quad, a triangle, or the four triangles of a 6-node face. */
export const facePieces = (f: number[]): number[][] => (f.length === 6 ? [[f[0], f[3], f[5]], [f[3], f[1], f[4]], [f[5], f[4], f[2]], [f[3], f[4], f[5]]] : [f]);
/** Corners of a face in order around it. */
export const faceCorners = (f: number[]): number[] => (f.length === 6 ? f.slice(0, 3) : f);

export interface OuterFace { el: number; face: number; n: number[] }
/** Faces that belong to one element only. */
export function outerFaces(solids: { n: number[] }[]): OuterFace[] {
  const seen = new Map<string, OuterFace | null>();
  solids.forEach((s, el) => solidFaces(s.n).forEach((n, face) => { const key = [...faceCorners(n)].sort((a, b) => a - b).join(','); seen.set(key, seen.has(key) ? null : { el, face, n }); }));
  return [...seen.values()].filter((f): f is OuterFace => f !== null);
}
const outerCache = new WeakMap<FESolid[], OuterFace[]>();
export function outerFacesOf(m: FEModel): OuterFace[] { const s = m.solids ?? []; let f = outerCache.get(s); if (!f) { f = outerFaces(s); outerCache.set(s, f); } return f; }

/** Integral of N_a n dA over a face (outward vector per node of the face), and of N_a dA. */
export function faceVectors(X: number[][]): { vec: number[][]; area: number[] } {
  const nf = X.length, vec = X.map(() => [0, 0, 0]), area = X.map(() => 0);
  const rule: [number, number, number][] = nf === 4 ? [-G2, G2].flatMap(a => [-G2, G2].map(b => [a, b, 1] as [number, number, number])) : [[1 / 6, 1 / 6, 1 / 6], [2 / 3, 1 / 6, 1 / 6], [1 / 6, 2 / 3, 1 / 6]];
  for (const [r, s, w] of rule) {
    let N: number[], dr: number[], ds: number[];
    if (nf === 4) { const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]]; N = q.map(([a, b]) => (1 + a * r) * (1 + b * s) / 4); dr = q.map(([a, b]) => a * (1 + b * s) / 4); ds = q.map(([a, b]) => b * (1 + a * r) / 4); }
    else {
      const L = [1 - r - s, r, s], a = [-1, 1, 0], b = [-1, 0, 1];
      if (nf === 3) { N = L; dr = a; ds = b; }
      else { const e = [[0, 1], [1, 2], [2, 0]]; N = [...L.map(x => x * (2 * x - 1)), ...e.map(([i, j]) => 4 * L[i] * L[j])]; dr = [...L.map((x, i) => (4 * x - 1) * a[i]), ...e.map(([i, j]) => 4 * (a[i] * L[j] + L[i] * a[j]))]; ds = [...L.map((x, i) => (4 * x - 1) * b[i]), ...e.map(([i, j]) => 4 * (b[i] * L[j] + L[i] * b[j]))]; }
    }
    const t = [0, 0, 0], q = [0, 0, 0];
    X.forEach((x, k) => { for (let i = 0; i < 3; i++) { t[i] += dr[k] * x[i]; q[i] += ds[k] * x[i]; } });
    const n = [t[1] * q[2] - t[2] * q[1], t[2] * q[0] - t[0] * q[2], t[0] * q[1] - t[1] * q[0]], A = Math.hypot(n[0], n[1], n[2]);
    X.forEach((_, k) => { area[k] += w * N[k] * A; for (let i = 0; i < 3; i++) vec[k][i] += w * N[k] * n[i]; });
  }
  return { vec, area };
}

/**
 * The outer face nearest to a point, and all outer faces reached from it across edges where the surface turns by less
 * than `angle` degrees: a flat side, or a whole curved surface up to its sharp edges.
 */
export function growFace(nodes: ArrayLike<number>, faces: OuterFace[], p: number[], angle: number): OuterFace[] {
  if (!faces.length) return [];
  const x = (n: number) => [nodes[3 * n], nodes[3 * n + 1], nodes[3 * n + 2]], unitN = faces.map(f => { const v = faceVectors(faceCorners(f.n).map(x)).vec.reduce((a, b) => a.map((q, i) => q + b[i]), [0, 0, 0]), l = Math.hypot(v[0], v[1], v[2]) || 1; return v.map(q => q / l); });
  let start = 0, best = Infinity;
  faces.forEach((f, i) => {
    // Distance to the triangles of the face; ties at a shared edge go to the face whose center is nearer.
    const c = faceCorners(f.n).map(x), cen = [0, 1, 2].map(k => c.reduce((a, q) => a + q[k], 0) / c.length);
    let d = Infinity; for (let k = 1; k + 1 < c.length; k++) d = Math.min(d, pointTriangle(p, c[0], c[k], c[k + 1]));
    d += 1e-6 * Math.hypot(p[0] - cen[0], p[1] - cen[1], p[2] - cen[2]);
    if (d < best) { best = d; start = i; }
  });
  const edges = new Map<string, number[]>(), key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  faces.forEach((f, i) => { const c = faceCorners(f.n); c.forEach((a, k) => { const q = key(a, c[(k + 1) % c.length]), l = edges.get(q); if (l) l.push(i); else edges.set(q, [i]); }); });
  const lim = Math.cos(angle * Math.PI / 180) - 1e-9, seen = new Set([start]), queue = [start];
  while (queue.length) {
    const i = queue.pop()!, c = faceCorners(faces[i].n);
    c.forEach((a, k) => { for (const j of edges.get(key(a, c[(k + 1) % c.length]))!) if (!seen.has(j) && unitN[i][0] * unitN[j][0] + unitN[i][1] * unitN[j][1] + unitN[i][2] * unitN[j][2] >= lim) { seen.add(j); queue.push(j); } });
  }
  return [...seen].sort((a, b) => a - b).map(i => faces[i]);
}
/** Distance from a point to a triangle (Ericson 2005, closest point by regions). */
function pointTriangle(p: number[], a: number[], b: number[], c: number[]): number {
  const s = (u: number[], v: number[]) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]], d = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const at = (q: number[], u: number[], t: number, v: number[] = [0, 0, 0], w = 0) => Math.hypot(...[0, 1, 2].map(i => p[i] - q[i] - t * u[i] - w * v[i]));
  const ab = s(b, a), ac = s(c, a), ap = s(p, a), d1 = d(ab, ap), d2 = d(ac, ap); if (d1 <= 0 && d2 <= 0) return at(a, ab, 0);
  const bp = s(p, b), d3 = d(ab, bp), d4 = d(ac, bp); if (d3 >= 0 && d4 <= d3) return at(b, ab, 0);
  const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(a, ab, d1 / (d1 - d3 || 1));
  const cp = s(p, c), d5 = d(ab, cp), d6 = d(ac, cp); if (d6 >= 0 && d5 <= d6) return at(c, ab, 0);
  const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(a, ac, d2 / (d2 - d6 || 1));
  const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return at(b, s(c, b), (d4 - d3) / (d4 - d3 + d5 - d6 || 1));
  const q = 1 / (va + vb + vc); return at(a, ab, vb * q, ac, vc * q);
}

// ---- stresses for display ------------------------------------------------------------------
/** Principal values s1 >= s2 >= s3 of a stress [xx, yy, zz, xy, yz, zx] (closed form for a symmetric 3 x 3 matrix). */
export function principal3D(s: ArrayLike<number>): [number, number, number] {
  const [a, b, c, d, e, f] = [s[0], s[1], s[2], s[3], s[4], s[5]], m = (a + b + c) / 3, off = d * d + e * e + f * f;
  const p2 = (a - m) ** 2 + (b - m) ** 2 + (c - m) ** 2 + 2 * off, p = Math.sqrt(p2 / 6);
  if (!(p > 0)) return [m, m, m];
  const A = (a - m) / p, B = (b - m) / p, Cc = (c - m) / p, D = d / p, E = e / p, F = f / p;
  const r = Math.max(-1, Math.min(1, (A * (B * Cc - E * E) - D * (D * Cc - E * F) + F * (D * E - B * F)) / 2)), phi = Math.acos(r) / 3;
  const s1 = m + 2 * p * Math.cos(phi), s3 = m + 2 * p * Math.cos(phi + 2 * Math.PI / 3);
  return [s1, 3 * m - s1 - s3, s3];
}
export const vonMises3D = (s: ArrayLike<number>): number => Math.sqrt(Math.max(0, ((s[0] - s[1]) ** 2 + (s[1] - s[2]) ** 2 + (s[2] - s[0]) ** 2) / 2 + 3 * (s[3] ** 2 + s[4] ** 2 + s[5] ** 2)));

export interface SolidSlots { count: number; node: Int32Array; el: Int32Array[] }
const slotCache = new WeakMap<FESolid[], SolidSlots>();
/**
 * Places where averaged stresses are kept: one per node and material, so that values are not averaged across the
 * border between two materials. `el[e]` gives the places of the nodes of element e.
 */
export function solidSlots(m: FEModel): SolidSlots {
  const solids = m.solids ?? [], hit = slotCache.get(solids);
  if (hit) return hit;
  const at = new Map<number, number>(), node: number[] = [], k = m.materials.length + 1;
  const el = solids.map(s => Int32Array.from(s.n, n => { const key = n * k + s.mat; let i = at.get(key); if (i === undefined) { i = node.length; at.set(key, i); node.push(n); } return i; }));
  const out = { count: node.length, node: Int32Array.from(node), el };
  slotCache.set(solids, out);
  return out;
}
/**
 * Averaged stresses at the midside nodes of free meshes. The stress that an element gives is linear along its edges, so the mean
 * of the two averaged corner values is taken. A midside node on a sharp edge often belongs to one element only, and its own
 * value, drawn out from the inside of that element, is then up to 8 % off. Other solids keep the average at every node.
 */
export function smoothMids(m: FEModel, sl: SolidSlots, val: Float64Array, comps = 6): void {
  m.solids?.forEach((s, e) => { if (!s.free || s.n.length !== 10) return; const q = sl.el[e]; EDGES10.forEach(([i, j], k) => { for (let c = 0; c < comps; c++) val[comps * q[4 + k] + c] = (val[comps * q[i] + c] + val[comps * q[j] + c]) / 2; }); });
}
export const solidX = (m: FEModel, s: FESolid): number[][] => s.n.map(i => [m.nodes[3 * i], m.nodes[3 * i + 1], m.nodes[3 * i + 2]]);
/** Volume of a solid (absolute value). */
export const solidVolume = (X: number[][]): number => Math.abs(RULES[X.length].reduce((v, q) => v + q.w * jacobian(X, solidShape(X.length, q.p).d).det, 0));

export type SolidQuantity = 'peq' | 'err' | 'disp' | 'ux' | 'uy' | 'uz' | 'vonMises' | 's1' | 's2' | 's3' | 'sxx' | 'syy' | 'szz' | 'sxy' | 'syz' | 'szx';
export const SOLID_QUANTITIES: Record<Exclude<SolidQuantity, 'peq' | 'err'>, string> = { disp: 'Displacement', ux: 'Displacement X', uy: 'Displacement Y', uz: 'Displacement Z', vonMises: 'von Mises stress', s1: 'Principal stress 1', s2: 'Principal stress 2', s3: 'Principal stress 3 (smallest)', sxx: 'Stress σxx', syy: 'Stress σyy', szz: 'Stress σzz', sxy: 'Shear stress τxy', syz: 'Shear stress τyz', szx: 'Shear stress τzx' };
/** Quantities that only some results have: the plastic strain of Elastic-Plastic Solids, and the estimated error of the mesh. */
export const EXTRA_QUANTITIES: Record<'peq' | 'err', string> = { peq: 'Equivalent plastic strain', err: 'Estimated error of the element' };
export const quantityName = (q: SolidQuantity): string => ({ ...SOLID_QUANTITIES, ...EXTRA_QUANTITIES })[q];
const COMP = ['sxx', 'syy', 'szz', 'sxy', 'syz', 'szx'];
export function solidStressValue(s: ArrayLike<number>, q: SolidQuantity): number {
  const c = COMP.indexOf(q);
  return c >= 0 ? s[c] : q === 'vonMises' ? vonMises3D(s) : principal3D(s)[q === 's1' ? 0 : q === 's2' ? 1 : 2];
}
interface SolidCase { u: Float64Array; solidS?: Float64Array; solidN?: Float64Array; peqN?: Float64Array; peqE?: Float64Array }
const dispValue = (u: Float64Array, n: number, q: SolidQuantity) => (q === 'disp' ? Math.hypot(u[6 * n], u[6 * n + 1], u[6 * n + 2]) : u[6 * n + (q === 'ux' ? 0 : q === 'uy' ? 1 : 2)]);
const isDisp = (q: SolidQuantity) => q === 'disp' || q === 'ux' || q === 'uy' || q === 'uz';
/** Value of a quantity in solid e: from the mean stress of the element, or the mean displacement of its nodes. */
export function solidElementValue(m: FEModel, c: SolidCase, e: number, q: SolidQuantity): number {
  if (q === 'peq') return c.peqE?.[e] ?? 0;
  if (isDisp(q)) { const n = m.solids![e].n; return n.reduce((a, i) => a + dispValue(c.u, i, q), 0) / n.length; }
  return solidStressValue(c.solidS!.subarray(6 * e, 6 * e + 6), q);
}
/** Values at the nodes of the solids, one per place of solidSlots(m): derived quantities come from the averaged stress components. */
export function solidNodalValues(m: FEModel, c: SolidCase, q: SolidQuantity): Float64Array {
  const sl = solidSlots(m), out = new Float64Array(sl.count);
  if (q === 'peq') return c.peqN ? Float64Array.from(c.peqN) : out;
  for (let i = 0; i < sl.count; i++) out[i] = isDisp(q) ? dispValue(c.u, sl.node[i], q) : solidStressValue(c.solidN!.subarray(6 * i, 6 * i + 6), q);
  return out;
}
