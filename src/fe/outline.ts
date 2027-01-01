/**
 * Properties of a cross-section from its outline: any polygon in the (y, z) plane of the section, with any number of holes.
 *
 *   A, centroid, Iy, Iz, Iyz   exact, by Green's theorem over the edges
 *   Zy, Zz                     exact, with the plastic neutral axis from bisection (plasticModulus)
 *   J                          Saint-Venant torsion: Prandtl's stress function φ with ∇²φ = −2, φ = 0 on the outside and an
 *                              unknown constant on every hole. Solved on a grid with lines through the corners; where a
 *                              sloped face cuts a grid line its true distance is used (the symmetric scheme of Gibou,
 *                              Fedkiw, Cheng and Kang 2002, second order). J = 2 ∫φ dA + 2 Σ φ_hole A_hole.
 *   Asy, Asz                   I² / ∫ Q²/b, the shear area with the same strain energy as Jourawski's shear stresses V Q/(I b)
 *
 * The section is moved so that its centroid lies on the member axis. Forces and moments refer to the y and z axes of the
 * section; the product of inertia Iyz couples the two bending directions when neither axis is one of symmetry (model.ts, principalSection).
 */
import { plasticModulus, productOfInertia, Section, SectionShape } from './model';

type Ring = number[][];
export interface OutlineProperties { A: number; y: number; z: number; Iy: number; Iz: number; Iyz: number; J: number; Asy: number; Asz: number; Zy: number; Zz: number; outer: Ring; holes: Ring[] }

/** Area, first and second moments of a polygon about the origin [A, ∫z, ∫y, ∫z², ∫y², ∫yz], positive for either direction of travel. */
export function moments(p: Ring): number[] {
  let A = 0, Sy = 0, Sz = 0, Iyy = 0, Izz = 0, Iyz = 0;
  for (let i = 0; i < p.length; i++) {
    const [a, b] = p[i], [c, d] = p[(i + 1) % p.length], k = a * d - c * b;
    A += k / 2; Sy += (b + d) * k / 6; Sz += (a + c) * k / 6;
    Iyy += (b * b + b * d + d * d) * k / 12; Izz += (a * a + a * c + c * c) * k / 12; Iyz += (a * d + 2 * a * b + 2 * c * d + c * b) * k / 24;
  }
  const s = A < 0 ? -1 : 1;
  return [A, Sy, Sz, Iyy, Izz, Iyz].map(x => s * x);
}
export const inside = (p: Ring, y: number, z: number): boolean => {
  let on = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > z) !== (p[j][1] > z) && y < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) on = !on;
  return on;
};
/** True if an edge of `p` crosses an edge of `q` (or, for one ring, two edges that are not neighbors). */
function crosses(p: Ring, q: Ring): boolean {
  const side = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < p.length; i++) for (let j = p === q ? i + 2 : 0; j < q.length; j++) {
    if (p === q && i === 0 && j === q.length - 1) continue;
    const a = p[i], b = p[(i + 1) % p.length], c = q[j], d = q[(j + 1) % q.length];
    if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
  }
  return false;
}
/** A ring without its closing point and repeated points. */
export function cleanRing(p: Ring): Ring {
  const size = Math.max(...p.map(q => Math.max(Math.abs(q[0]), Math.abs(q[1]))), 1e-300), far = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-9 * size;
  const out = p.filter((q, i) => i === 0 || far(q, p[i - 1]));
  while (out.length > 1 && !far(out[0], out[out.length - 1])) out.pop();
  return out;
}

/** Shear area for shear along z from the widths of the section: bands between the levels of its corners, Gauss points in each. */
function shearArea(rings: Ring[], I: number): number {
  const levels = [...new Set(rings.flatMap(r => r.map(q => q[1])))].sort((a, b) => a - b), span = levels[levels.length - 1] - levels[0];
  const width = (z: number) => { let w = 0; for (const r of rings) { const x: number[] = []; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > z) !== (r[j][1] > z)) x.push(r[i][0] + (z - r[i][1]) / (r[j][1] - r[i][1]) * (r[j][0] - r[i][0])); x.sort((a, b) => a - b); let l = 0; for (let i = 0; i + 1 < x.length; i += 2) l += x[i + 1] - x[i]; w += r === rings[0] ? l : -l; } return w; };
  const gp = [-0.9061798459386640, -0.5384693101056831, 0, 0.5384693101056831, 0.9061798459386640], gw = [0.2369268850561891, 0.4786286704993665, 0.5688888888888889, 0.4786286704993665, 0.2369268850561891];
  let Q = 0, sum = 0;
  for (let k = 0; k + 1 < levels.length; k++) {
    const lo = levels[k], h = levels[k + 1] - lo; if (h < 1e-12 * span) continue;
    // Between two levels the width is linear: b = b0 + b1 t, so the first moment of the part below is a polynomial.
    const w1 = width(lo + 0.25 * h), w2 = width(lo + 0.75 * h), b1 = (w2 - w1) * 2, b0 = w1 - 0.25 * b1, q = (t: number) => h * (lo * (b0 * t + b1 * t * t / 2) + h * (b0 * t * t / 2 + b1 * t ** 3 / 3));
    for (let i = 0; i < 5; i++) { const t = (1 + gp[i]) / 2, b = b0 + b1 * t; if (b > 1e-9 * span) sum += gw[i] / 2 * h * (Q + q(t)) ** 2 / b; }
    Q += q(1);
  }
  return I * I / sum;
}

/** Saint-Venant torsion constant of a polygon with holes; `cells` is about the number of grid points in the material. */
export function torsionConstant(outer: Ring, holes: Ring[] = [], cells = 9000): number {
  const rings = [outer, ...holes], area = rings.map(r => moments(r)[0]), A = area[0] - area.slice(1).reduce((s, x) => s + x, 0), h = Math.sqrt(A / cells);
  // Grid lines through the corners, with even spacing between them (corners closer than h/4 share a line).
  const lines = (k: number): Float64Array => {
    const c = [...new Set(rings.flatMap(r => r.map(q => q[k])))].sort((a, b) => a - b), keep = [c[0]]; for (const x of c) if (x - keep[keep.length - 1] > h / 4) keep.push(x);
    keep[keep.length - 1] = c[c.length - 1];
    const out: number[] = [keep[0]]; for (let i = 1; i < keep.length; i++) { const n = Math.max(1, Math.round((keep[i] - keep[i - 1]) / h)); for (let m = 1; m <= n; m++) out.push(m === n ? keep[i] : keep[i - 1] + (keep[i] - keep[i - 1]) * m / n); }
    return Float64Array.from(out);
  };
  const Y = lines(0), Z = lines(1), ny = Y.length, nz = Z.length, eps = 1e-7 * h, half = (g: Float64Array, i: number) => ((g[Math.min(i + 1, g.length - 1)] - g[Math.max(i - 1, 0)]) / 2);
  const near = (g: Float64Array, x: number) => { let lo = 0, hi = g.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (g[m] < x) lo = m; else hi = m; } return x - g[lo] < g[hi] - x ? lo : hi; };
  // Where the faces meet every grid line, and the grid points that lie on a face (owner = ring).
  const owner = new Int8Array(ny * nz).fill(-1), rowCut: [number, number][][] = Array.from({ length: nz }, () => []), colCut: [number, number][][] = Array.from({ length: ny }, () => []);
  rings.forEach((r, n) => { for (let i = 0, j = r.length - 1; i < r.length; j = i++) for (const k of [0, 1]) {
    const o = 1 - k, g = k ? Y : Z, along = k ? Z : Y, cut = k ? colCut : rowCut, a = r[j], b = r[i], lo = Math.min(a[o], b[o]) - eps, hi = Math.max(a[o], b[o]) + eps, at = (q: number, m: number) => { owner[k ? q * ny + m : m * ny + q] = n; };
    for (let m = near(g, lo); m < g.length && g[m] <= hi; m++) {
      if (g[m] < lo) continue;
      if (Math.abs(b[o] - a[o]) <= eps) { const c = Math.min(a[k], b[k]) - eps, d = Math.max(a[k], b[k]) + eps; for (let q = near(along, c); q < along.length && along[q] <= d; q++) if (along[q] >= c) at(q, m); continue; }
      const x = a[k] + Math.min(1, Math.max(0, (g[m] - a[o]) / (b[o] - a[o]))) * (b[k] - a[k]), q = near(along, x);
      cut[m].push([x, n]); if (Math.abs(along[q] - x) <= eps) at(q, m);
    }
  } });
  // Unknowns: the points in the material, then one per hole. A point on or in a hole belongs to the unknown of that hole.
  const id = new Int32Array(ny * nz).fill(-1), at: number[] = [], load: number[] = [], inHole = new Float64Array(holes.length);
  for (let j = 0; j < nz; j++) {
    const c = rings.map(r => { const x: number[] = []; for (let i = 0, k = r.length - 1; i < r.length; k = i++) if ((r[i][1] > Z[j]) !== (r[k][1] > Z[j])) x.push(r[i][0] + (Z[j] - r[i][1]) / (r[k][1] - r[i][1]) * (r[k][0] - r[i][0])); return x.sort((a, b) => a - b); }), q = rings.map(() => 0);
    for (let i = 0; i < ny; i++) {
      const p = j * ny + i, w = half(Y, i) * half(Z, j);
      rings.forEach((_, n) => { while (q[n] < c[n].length && c[n][q[n]] < Y[i]) q[n]++; });
      if (owner[p] < 0) { const hole = q.findIndex((x, n) => n > 0 && x % 2 === 1); if (hole > 0) owner[p] = hole; else if (q[0] % 2 === 1) { id[p] = at.length; at.push(p); load.push(2 * w); } }
      if (owner[p] > 0) inHole[owner[p] - 1] += w;
    }
  }
  const n = at.length, N = n + holes.length, diag = new Float64Array(N), rhs = new Float64Array(N), hole: [number, number, number][] = [];
  rhs.set(load); inHole.forEach((x, k) => { rhs[n + k] = 2 * x; });
  const E = new Int32Array(n).fill(-1), S = new Int32Array(n).fill(-1), cE = new Float64Array(n), cS = new Float64Array(n);
  const wall = (c: [number, number][], from: number, sign: number, gap: number): [number, number] => { let best: [number, number] = [gap, 0]; for (const [x, r] of c) { const d = sign * (x - from); if (d > 0 && d <= best[0] + eps) best = [d, r]; } return best; };
  for (let u = 0; u < n; u++) {
    const p = at[u], i = p % ny, j = (p - i) / ny, wy = half(Y, i), wz = half(Z, j);
    const link = (q: number, gap: number, width: number, cut: [number, number][], from: number, sign: number, to?: Int32Array, coef?: Float64Array) => {
      const v = id[q];
      if (v >= 0) { const c = width / gap; diag[u] += c; if (to) { to[u] = v; coef![u] = c; } return; }
      const [d, r] = wall(cut, from, sign, gap), c = width / Math.max(d, 1e-3 * gap);
      diag[u] += c; if (r > 0) { hole.push([u, n + r - 1, c]); diag[n + r - 1] += c; }
    };
    link(p + 1, Y[i + 1] - Y[i], wz, rowCut[j], Y[i], 1, E, cE); link(p - 1, Y[i] - Y[i - 1], wz, rowCut[j], Y[i], -1);
    link(p + ny, Z[j + 1] - Z[j], wy, colCut[i], Z[j], 1, S, cS); link(p - ny, Z[j] - Z[j - 1], wy, colCut[i], Z[j], -1);
  }
  // Conjugate gradients with a symmetric Gauss–Seidel preconditioner; the points are numbered row by row.
  const byHole: [number, number][][] = holes.map(() => []); for (const [a, b, c] of hole) byHole[b - n].push([a, c]);
  const mult = (x: Float64Array, y: Float64Array) => { for (let u = 0; u < N; u++) y[u] = diag[u] * x[u]; for (let u = 0; u < n; u++) { const a = E[u], b = S[u]; if (a >= 0) { y[u] -= cE[u] * x[a]; y[a] -= cE[u] * x[u]; } if (b >= 0) { y[u] -= cS[u] * x[b]; y[b] -= cS[u] * x[u]; } } for (const [a, b, c] of hole) { y[a] -= c * x[b]; y[b] -= c * x[a]; } };
  const pre = (r: Float64Array, z: Float64Array) => {
    z.set(r);
    for (let u = 0; u < n; u++) { const t = z[u] /= diag[u], a = E[u], b = S[u]; if (a >= 0) z[a] += cE[u] * t; if (b >= 0) z[b] += cS[u] * t; }
    for (let k = 0; k < holes.length; k++) { let t = z[n + k]; for (const [a, c] of byHole[k]) t += c * z[a]; z[n + k] = t / diag[n + k]; }
    for (let k = 0; k < holes.length; k++) for (const [a, c] of byHole[k]) z[a] += c * z[n + k] / diag[a];
    for (let u = n - 1; u >= 0; u--) { const a = E[u], b = S[u]; let t = 0; if (a >= 0) t += cE[u] * z[a]; if (b >= 0) t += cS[u] * z[b]; z[u] += t / diag[u]; }
  };
  const x = new Float64Array(N), r = rhs.slice(), z = new Float64Array(N), p = new Float64Array(N), q = new Float64Array(N), dot = (a: Float64Array, b: Float64Array) => { let s = 0; for (let i = 0; i < N; i++) s += a[i] * b[i]; return s; };
  pre(r, z); p.set(z); let rz = dot(r, z); const stop = 1e-12 * rz;
  for (let it = 0; it < 4000 && rz > stop; it++) { mult(p, q); const a = rz / dot(p, q); for (let i = 0; i < N; i++) { x[i] += a * p[i]; r[i] -= a * q[i]; } pre(r, z); const next = dot(r, z), b = next / rz; rz = next; for (let i = 0; i < N; i++) p[i] = z[i] + b * p[i]; }
  return dot(rhs, x);
}

/** All properties of an outline. Throws with a reason when it is not a section. */
export function outlineProperties(outer0: Ring, holes0: Ring[] = []): OutlineProperties {
  let outer = cleanRing(outer0), holes = holes0.map(cleanRing);
  if (outer.length < 3 || holes.some(r => r.length < 3)) throw new Error('An outline needs at least three different points');
  if (crosses(outer, outer) || holes.some(r => crosses(r, r))) throw new Error('The outline crosses itself. Give the corners in order around the section.');
  for (const [k, r] of holes.entries()) { if (crosses(outer, r) || !inside(outer, r[0][0], r[0][1])) throw new Error('A hole lies outside the outline or cuts through it'); if (holes.some((q, i) => i > k && (crosses(q, r) || inside(q, r[0][0], r[0][1]) || inside(r, q[0][0], q[0][1])))) throw new Error('Two holes overlap'); }
  const sum = (rings: Ring[]) => rings.map(moments).reduce((s, m, i) => (i ? s.map((x, k) => x - m[k]) : m), [] as number[]), [A, Sy, Sz] = sum([outer, ...holes]);
  const size = Math.max(...outer.map(q => Math.abs(q[0] - outer[0][0]) + Math.abs(q[1] - outer[0][1])));
  if (!(A > 1e-9 * size * size)) throw new Error('The outline has no area');
  const y = Sz / A, z = Sy / A, shift = (r: Ring) => r.map(q => [q[0] - y, q[1] - z]);
  outer = shift(outer); holes = holes.map(shift);
  const [, , , Iy, Iz, Iyz] = sum([outer, ...holes]), rings = [outer, ...holes], turned = rings.map(r => r.map(q => [q[1], q[0]]));
  return { A, y, z, Iy, Iz, Iyz, J: torsionConstant(outer, holes), Asy: shearArea(turned, Iz), Asz: shearArea(rings, Iy), Zy: plasticModulus(outer, 'y', holes), Zz: plasticModulus(outer, 'z', holes), outer, holes };
}

/** An outline moved so that its centroid is at the origin. */
export function centeredOutline(p: Ring): Ring {
  const r = cleanRing(p); if (r.length < 3 || crosses(r, r)) throw new Error('The outline needs at least three corners, in order around the section');
  const [A, Sy, Sz] = moments(r); if (!(A > 0)) throw new Error('The outline has no area'); return r.map(q => [q[0] - Sz / A, q[1] - Sy / A]);
}
const made = new Map<string, Section>();
/** A section from its outline (m), with the centroid moved to the member axis. The same outline gives the same object. */
export function secOutline(name: string, outer: Ring, holes: Ring[] = []): Section {
  const key = JSON.stringify([name, outer, holes]), old = made.get(key); if (old) return old;
  const p = outlineProperties(outer, holes), far = (k: number) => Math.max(...p.outer.map(q => Math.abs(q[k]))), shape: SectionShape = { outer: p.outer, ...(p.holes.length ? { inner: p.holes[0] } : {}), ...(p.holes.length > 1 ? { more: p.holes.slice(1) } : {}) };
  const s: Section = { k: 'section', name, A: p.A, Iy: p.Iy, Iz: p.Iz, ...productOfInertia(p.Iyz, p.Iy, p.Iz), J: p.J, Asy: p.Asy, Asz: p.Asz, cy: far(0), cz: far(1), shape, Zy: p.Zy, Zz: p.Zz };
  if (made.size > 200) made.clear();
  made.set(key, s); return s;
}

/** T-section; the web may taper (`twb` at its free end). `down` puts the flange at the bottom (inverted tee). */
export function teeOutline(h: number, b: number, tf: number, tw: number, twb = tw, down = false): Ring {
  if (tf >= h || tw >= b || twb >= b) throw new Error('The flange must be thinner than the depth, and the web narrower than the flange');
  const o = [[-twb / 2, 0], [twb / 2, 0], [tw / 2, h - tf], [b / 2, h - tf], [b / 2, h], [-b / 2, h], [-b / 2, h - tf], [-tw / 2, h - tf]];
  return down ? o.map(q => [q[0], h - q[1]]).reverse() : o;
}
/** Double tee: a deck of width b and thickness tf on two stems `s` apart (center to center) that taper from tw at the deck to twb. */
export function doubleTeeOutline(h: number, b: number, tf: number, s: number, tw: number, twb = tw): Ring {
  if (tf >= h) throw new Error('The deck must be thinner than the depth');
  if (s + Math.max(tw, twb) > b * (1 + 1e-9)) throw new Error('The stems reach past the edge of the deck: reduce the stem spacing or widen the deck');
  if (Math.max(tw, twb) >= s) throw new Error('The stems touch each other: increase the stem spacing');
  const d = h - tf, stem = (c: number) => [[c - tw / 2, d], [c - twb / 2, 0], [c + twb / 2, 0], [c + tw / 2, d]], edge = s + tw > b * (1 - 1e-9);
  return [...(edge ? [] : [[-b / 2, d]]), ...stem(-s / 2), ...stem(s / 2), ...(edge ? [] : [[b / 2, d]]), [b / 2, h], [-b / 2, h]];
}
