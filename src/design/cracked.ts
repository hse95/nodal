/**
 * Service loads on a reinforced or pretensioned section of any shape: linear concrete in compression without tension, linear steel,
 * plane strains. Pounds and inches, axes and signs as in column.ts: compression positive, My with compression above, Mz with
 * compression on the right.
 *
 *   ε = e0 + a z + b y           strain of the concrete, compression positive
 *   Σ over the compressed part of the concrete, the bars and the strands = the given P, My, Mz
 *   bar: Es ε (less Ec ε of the concrete it displaces, in the compressed part);  strand: −Ep (e0p − ε), with its strain e0p from section.ts
 *
 * The compressed part is a polygon cut by the neutral axis, so its area and moments are exact. Newton's method with the stiffness of
 * that part solves the problem in a few steps: the stress is zero at the neutral axis, so a move of the axis does not change the forces
 * to first order. Steps that do not lower the potential energy (which is convex) are halved.
 *
 * Unbonded tendons: a force A fse at the tendon that acts on the section from outside, of constant stress and without stiffness. Their
 * stress grows a little with the load, which is left out; the bars then carry slightly too much, on the safe side.
 */
import { moments } from '../fe/outline';

import { clipRing, reach } from './column';
import { chords, crackingMoment, EP, ES, polygonOf, RCSection, ruptureOf } from './section';

export interface ElasticState {
  /** Strain at the axis and its slopes along z and y. */
  e0: number; a: number; b: number;
  /** Depth of the neutral axis from the most compressed point, perpendicular to it (Infinity: the whole section is compressed, 0: none of it), and its direction. */
  c: number; theta: number;
  /** Largest compression of the concrete (negative: tension everywhere) and, for the uncracked section, the largest tension [psi]. */
  fc: number; ft: number;
  /** Stress of every bar (compression positive) and strand (tension positive), and the change of the strand stress after decompression of the concrete beside it. */
  bars: number[]; strands: number[]; dfps: number[];
  /** Transformed section in concrete, compressed part with the steel: area, centroid, second moments about axes through the centroid. */
  At: number; zt: number; yt: number; Iy: number; Iz: number; Iyz: number; iterations: number;
}
type V3 = [number, number, number];
/** Solves a symmetric 3 × 3 system [aa, as, at, ss, st, tt]; null if singular. */
function solve3(k: number[], r: V3, scale: number): V3 | null {
  const [a, b, c, d, e, f] = k, A = d * f - e * e, B = c * e - b * f, C = b * e - c * d, D = a * A + b * B + c * C; if (!(Math.abs(D) > 1e-12 * Math.abs(a * d * f)) || !(Math.abs(d) > scale) || !(Math.abs(f) > scale)) return null;
  const E = a * f - c * c, G = b * c - a * e, H = a * d - b * b; return [(A * r[0] + B * r[1] + C * r[2]) / D, (B * r[0] + E * r[1] + G * r[2]) / D, (C * r[0] + G * r[1] + H * r[2]) / D];
}
/** Elastic state under P, My, Mz; `cracked` drops the concrete in tension. */
export function elasticState(s: RCSection, P: number, My: number, Mz: number, cracked: boolean): ElasticState {
  const rings = s.col.rings!.map(r => polygonOf(r)), Ec = s.Ec, F: V3 = [P, My, Mz]; const bonded = s.unbonded ? [] : s.strands; for (const t of s.strands) { const f = t.A * (s.unbonded ? t.fse : EP * t.e0); F[0] += f; F[1] += f * t.z; F[2] += f * t.y; }
  /** Transformed area [A, ∫z, ∫y, ∫z², ∫yz, ∫y²] (in concrete) for the part where ε > 0. */
  const part = (e: V3 | null): number[] => {
    const k = [0, 0, 0, 0, 0, 0], G = e ? Math.hypot(e[1], e[2]) : 0, all = !e || !cracked, flat = !!e && G * (s.col.h + s.col.b) < 1e-12 * Math.abs(e[0]);
    if (all || !flat || e![0] > 0) rings.forEach((r, i) => { const q = all || flat ? r : clipRing(r, e![2] / G, e![1] / G, -e![0] / G); if (q.length < 3) return; const m = moments(q), g = i ? -1 : 1; k[0] += g * m[0]; k[1] += g * m[1]; k[2] += g * m[2]; k[3] += g * m[3]; k[4] += g * m[5]; k[5] += g * m[4]; });
    const add = (y: number, z: number, A: number) => { k[0] += A; k[1] += A * z; k[2] += A * y; k[3] += A * z * z; k[4] += A * y * z; k[5] += A * y * y; }, inC = (y: number, z: number) => all || e![0] + e![1] * z + e![2] * y > 0;
    for (const b of s.bars) add(b.y, b.z, b.A * (ES / Ec - (inC(b.y, b.z) ? 1 : 0))); for (const b of bonded) add(b.y, b.z, b.A * (EP / Ec - (inC(b.y, b.z) ? 1 : 0))); return k;
  };
  const sys = (k: number[]) => [k[0], k[1], k[2], k[3], k[4], k[5]].map(x => x * Ec), scale = 1e-9 * Ec * s.g.A * (s.col.h + s.col.b) ** 2, times = (k: number[], e: V3): V3 => [Ec * (k[0] * e[0] + k[1] * e[1] + k[2] * e[2]), Ec * (k[1] * e[0] + k[3] * e[1] + k[4] * e[2]), Ec * (k[2] * e[0] + k[4] * e[1] + k[5] * e[2])];
  const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], energy = (k: number[], e: V3) => dot(times(k, e), e) / 2 - dot(F, e), solve = (k: number[]): V3 | null => { const q = sys(k); return solve3([q[0], q[1], q[2], q[3], q[4], q[5]], F, scale); };
  const fail = (): never => { throw new Error('The cracked section cannot carry these loads: there is not enough steel on the side in tension, or all steel lies in one line.'); };
  let k = part(null), e = solve(k); if (!e) return fail(); let it = 0; const size: V3 = [s.g.A * s.col.fc, s.g.A * s.col.fc * s.col.h, s.g.A * s.col.fc * s.col.b];
  if (cracked) for (k = part(e); ; it++) {
    const r = times(k, e); if ([0, 1, 2].every(i => Math.abs(r[i] - F[i]) < 1e-11 * size[i])) break; if (it > 200) return fail();
    const n = solve(k); if (!n) return fail(); const E0 = energy(k, e), d: V3 = [n[0] - e[0], n[1] - e[1], n[2] - e[2]]; let w = 1, next: V3 = n, kn = part(n); while (w > 1e-6 && energy(kn, next) > E0 + 1e-13 * Math.abs(E0)) { w /= 2; next = [e[0] + w * d[0], e[1] + w * d[1], e[2] + w * d[2]]; kn = part(next); } e = next; k = kn;
  }
  const [e0, a, b] = e, G = Math.hypot(a, b), theta = G > 0 ? Math.atan2(a, b) : Math.PI / 2, top = e0 + G * reach(s.col, theta), low = e0 - G * reach(s.col, theta + Math.PI), at = (q: { y: number; z: number }) => e0 + a * q.z + b * q.y, zt = k[1] / k[0], yt = k[2] / k[0];
  return { e0, a, b, theta, c: low >= 0 ? Infinity : top <= 0 ? 0 : top / G, fc: Ec * top, ft: Math.max(0, -Ec * low), bars: s.bars.map(q => ES * at(q)), strands: s.strands.map(q => (s.unbonded ? q.fse : EP * (q.e0 - at(q)))), dfps: s.strands.map(q => (s.unbonded ? 0 : -EP * at(q))), At: k[0], zt, yt, Iy: k[3] - k[0] * zt * zt, Iz: k[5] - k[0] * yt * yt, Iyz: k[4] - k[0] * zt * yt, iterations: it };
}

/** Effective moment of inertia: 24.2.3.5 (Table 24.2.3.5) without, 24.2.3.9 with prestress. */
export function effectiveInertia(Ma: number, Mcr: number, Ig: number, Icr: number, prestressed: boolean): number {
  const M = Math.abs(Ma); if (prestressed) { if (M <= Mcr) return Ig; const q = (Mcr / M) ** 3; return Math.min(Ig, q * Ig + (1 - q) * Icr); }
  const q = 2 / 3 * Mcr; return M <= q ? Ig : Math.min(Ig, Icr / (1 - (q / M) ** 2 * (1 - Icr / Ig)));
}
/**
 * Cracked moment of inertia of the transformed section in bending alone, for compression on the side `want`: no axial force and no
 * prestress, so the neutral axis is at the centroid of the transformed section.
 */
export function crackedInertia(s: RCSection, want: number): { Icr: number; c: number } {
  if (s.unbonded && !s.bars.length) return { Icr: 0, c: 0 }; // nothing bonded: the cracked section has no stiffness of its own
  const M = ruptureOf(s) * s.g.A * s.col.h, st = elasticState({ ...s, strands: s.unbonded ? [] : s.strands.map(b => ({ ...b, e0: 0 })) }, 0, M * Math.sin(want), M * Math.cos(want), true); return { Icr: Math.abs(Math.sin(want)) > 0.5 ? st.Iy : st.Iz, c: st.c };
}
export interface CrackControl { /** Stress of the steel next to the tension face, or its change after decompression, [psi]; clear cover; largest and given distance between the bars there [in]. */ fs: number; cc: number; sMax: number; s: number; kind: 'bars' | 'strands' | 'both'; count: number; /** One bar next to the face (in each web): `s` is then the width of the face (24.3.3). */ single: boolean; ok: boolean; /** Class C limit Δfps <= 36 ksi (24.3.2.2), or no limit on the spacing below 20 ksi. */ low: boolean }
/** Spacing of the steel nearest to the tension face, 24.3.2. */
export function crackControl(s: RCSection, st: ElasticState): CrackControl | null {
  if (!(st.c > 0 && st.c < Infinity)) return null;
  const n = [Math.cos(st.theta), Math.sin(st.theta)], far = reach(s.col, st.theta + Math.PI), all = [...s.bars.map((b, i) => ({ ...b, f: -st.bars[i], kind: 0 })), ...(s.unbonded ? [] : s.strands.map((b, i) => ({ ...b, f: st.dfps[i], kind: 1 })))].map(b => ({ ...b, h: far + b.y * n[0] + b.z * n[1], t: b.y * n[1] - b.z * n[0] })), low = all.length ? Math.min(...all.map(b => b.h - b.d / 2)) : 0, row = all.filter(b => b.h - b.d / 2 < low + 0.75 * b.d).sort((p, q) => p.t - q.t), fs = Math.max(0, ...row.map(b => b.f)); if (!(fs > 0)) return null;
  const kinds = new Set(row.map(b => b.kind)), kind = kinds.size > 1 ? 'both' : kinds.has(1) ? 'strands' : 'bars', k = kind === 'bars' ? 1 : kind === 'strands' ? 2 / 3 : 5 / 6, cc = low, sMax = k * Math.min(15 * 40000 / fs - 2.5 * cc, 12 * 40000 / fs);
  let gap = 0; for (let i = 1; i < row.length; i++) { const p = row[i - 1], q = row[i], inC = [0.25, 0.5, 0.75].every(w => edgeInside(s, p.y + w * (q.y - p.y), p.z + w * (q.z - p.z))); if (inC) gap = Math.max(gap, Math.hypot(q.y - p.y, q.z - p.z)); }
  let single = !(gap > 0); if (single) gap = Math.max(0, ...chords(s.col.rings!, st.theta, -far * (1 - 1e-6)).map(([a, b]) => b - a));
  // A round face or a corner: there the next bars on both sides count, as far as they are in tension.
  if (single && row.length === 1 && gap < 2 * cc) { const q = row[0], next = [-1, 1].map(w => Math.min(...all.filter(b => b.f > 0 && w * (b.t - q.t) > 0.5 * q.d).map(b => Math.hypot(b.y - q.y, b.z - q.z)))).filter(Number.isFinite); if (next.length) { single = false; gap = Math.max(...next); } }
  const quiet = kind === 'strands' && fs <= 20000; return { fs, cc, sMax, s: gap, kind, count: row.length, single, low: quiet, ok: quiet || (gap <= sMax * (1 + 1e-9) && !(kind !== 'bars' && fs > 36000)) };
}
const edgeInside = (s: RCSection, y: number, z: number): boolean => s.col.rings!.every((r, i) => { const p = polygonOf(r, 60); let on = false; for (let a = 0, b = p.length - 1; a < p.length; b = a++) if ((p[a][1] > z) !== (p[b][1] > z) && y < (p[b][0] - p[a][0]) * (z - p[a][1]) / (p[b][1] - p[a][1]) + p[a][0]) on = !on; return on === (i === 0); });

export interface Service { P: number; My: number; Mz: number; uncracked: ElasticState; cracked: ElasticState; fr: number; /** The tension of the uncracked section exceeds the modulus of rupture. */ cracks: boolean; /** For bending about one axis only: cracking moment, gross, cracked and effective moment of inertia. */ one: null | { axis: 'y' | 'z'; want: number; Mcr: ReturnType<typeof crackingMoment>; Ig: number; Icr: number; Ie: number; Ma: number }; spacing: CrackControl | null; notes: string[] }
export function serviceCheck(s: RCSection, P: number, My: number, Mz: number): Service {
  if (My === 0 && Mz === 0 && P === 0 && !s.strands.length) throw new Error('Give the service moment or axial force');
  const uncracked = elasticState(s, P, My, Mz, false), cracked = elasticState(s, P, My, Mz, true), fr = ruptureOf(s), cracks = uncracked.ft > fr, notes: string[] = [];
  const axis = Mz === 0 && My !== 0 ? 'y' : My === 0 && Mz !== 0 ? 'z' : null; let one: Service['one'] = null;
  if (axis) { const Ma = axis === 'y' ? My : Mz, want = axis === 'y' ? (My > 0 ? Math.PI / 2 : -Math.PI / 2) : Mz > 0 ? 0 : Math.PI, Mcr = crackingMoment(s, want, P), Ig = axis === 'y' ? s.g.Iy : s.g.Iz, Icr = crackedInertia(s, want).Icr; one = { axis, want, Mcr, Ig, Icr, Ie: effectiveInertia(Ma, Mcr.Mcr, Ig, Icr, s.strands.length > 0), Ma }; }
  const fsMax = Math.max(0, ...cracked.bars.map(Math.abs)), fpMax = Math.max(0, ...cracked.strands), knee = 0.0076 * EP * (s.fpu > 255000 ? 0.0086 / 0.0076 : 1);
  if (s.unbonded && cracks && !s.bars.length) notes.push('The section cracks and has no bonded bars: nothing controls the cracks, and 0.004 Act of bonded bars is required (9.6.2.3).');
  if (fsMax > s.col.fy) notes.push('A bar is stressed beyond its yield strength: these are not service loads, and the elastic stresses are not valid.'); if (fpMax > knee) notes.push('A strand is stressed beyond its elastic limit, so the elastic stresses are not valid.');
  if (cracked.fc > 0.7 * s.col.fc) notes.push('The concrete stress is above 0.7 f′c, where concrete is no longer linear. Use Section Moment–Curvature.');
  if (one && P !== 0 && !s.strands.length) notes.push('ACI 318-19 gives the effective moment of inertia for members without axial force. Here Mcr includes the axial force.');
  return { P, My, Mz, uncracked, cracked, fr, cracks, one, spacing: crackControl(s, cracked), notes };
}
