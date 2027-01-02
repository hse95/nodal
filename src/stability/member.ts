/**
 * Buckling of one straight member with the thin-walled beam element of element.ts: bending about both axes, twist and warping in one eigenvalue
 * problem, with supports and braces that hold each movement separately, loads at any height and elastic braces. SI units.
 *
 * Six freedoms per node: v, v', w, w', φ, φ' of the shear center. The forces of the state before buckling come from the statics of the beam (typed
 * member) or from an analysis result.
 */
import { SymCSC, buildPattern } from '../fe/sparse';
import { zeros, Mat, matVec } from '../fe/beam';
import { cubic, elasticK, geometricK, Resultants } from './element';
import { positiveModes, Modes, NotHeld } from './eigen';
import { kindOf } from './frame';
import type { ThinWalled } from './thinwall';
import { cbFactor } from '../design/physical';

/** What a support or brace holds at a place x. Stiffness in N/m and N·m/rad; Infinity is rigid. */
export interface Hold {
  x: number; kind: 'support' | 'brace';
  vertical?: boolean;
  /** The slope of strong-axis bending, of weak-axis bending, and warping. */
  major?: boolean; minor?: boolean; warping?: boolean;
  lateral?: number; /** Height of the lateral hold from the centroid. */ z?: number;
  twist?: number;
}
export interface LineQ { x0: number; x1: number; q0: number; q1: number; /** Height from the centroid. */ z: number }
export interface PointQ { x: number; F: number; z: number; /** Part of the load that acts at this height, where F itself is not needed (from a result). */ }
export interface MemberProblem {
  E: number; G: number; s: ThinWalled; L: number; holds: Hold[];
  /** N tension positive, My and Mz as in the member diagrams; `after` takes the value just behind x. */
  state: (x: number, after?: boolean) => Resultants;
  /** Distributed load along z (upward positive) and single forces along z, for the effect of their height. */
  lines: LineQ[]; points: PointQ[];
  /** Places where the forces or loads are not smooth. */
  breaks: number[];
  modes?: number; pieces?: number;
}
/** v, v', w, w', φ, φ' of the shear center at every node, scaled so that the largest movement of the section is 1 m. */
export interface MemberMode { factor: number; d: Float64Array; kind: string; twist: number; /** Half-waves of the largest movement. */ waves: number }
export interface MemberBuckling { x: number[]; modes: MemberMode[]; complete: boolean; /** Largest moments and axial forces before buckling. */ My: number; Mz: number; N: number; xMy: number }

const uniq = (a: number[], tol: number) => { const s = [...a].sort((p, q) => p - q), o: number[] = []; for (const x of s) if (!o.length || x - o[o.length - 1] > tol) o.push(x); return o; };
export function solveMember(p: MemberProblem, cancelled?: () => boolean): MemberBuckling {
  const { s, L, E, G } = p, tol = 1e-7 * L, stops = uniq([0, L, ...p.breaks, ...p.holds.map(h => h.x), ...p.points.map(q => q.x), ...p.lines.flatMap(q => [q.x0, q.x1])].map(x => Math.min(L, Math.max(0, x))), tol), h0 = L / Math.max(8, p.pieces ?? 48), x: number[] = [stops[0]];
  for (let i = 1; i < stops.length; i++) { const a = stops[i - 1], b = stops[i], n = Math.max(2, Math.ceil((b - a) / h0)); for (let k = 1; k <= n; k++) x.push(k === n ? b : a + (b - a) * k / n); }
  // Warping that is held dies out over √(ECw/GJ): finer steps beside such a place, and no hold at all where warping has no stiffness.
  const decay = Math.sqrt(E * s.Cw / (G * s.J)), noWarp = decay < 1e-4 * L; if (!noWarp && decay < 2 * h0) for (const h of p.holds) if (h.warping) for (const c of [0.5, 1, 1.75, 2.75, 4]) for (const q of [h.x - c * decay, h.x + c * decay]) if (q > 0 && q < L && c * decay < 2 * h0) x.push(q);
  x.sort((a, b) => a - b); for (let i = x.length - 2; i > 0; i--) if (x[i + 1] - x[i] < 0.1 * Math.min(h0, decay || h0) && !stops.some(q => Math.abs(q - x[i]) < tol)) x.splice(i, 1);
  const n = x.length, node = (at: number) => { let b = 0; for (let i = 1; i < n; i++) if (Math.abs(x[i] - at) < Math.abs(x[b] - at)) b = i; return b; };
  const fixed = new Uint8Array(6 * n), arm = new Float64Array(n), held = new Map<number, number>(), spring: { n: number; k: number; a: number; t: number }[] = [];
  for (const h of p.holds) {
    const i = node(h.x), a = (h.z ?? s.zs) - s.zs;
    if (h.vertical) fixed[6 * i + 2] = 1; if (h.major) fixed[6 * i + 3] = 1; if (h.minor) fixed[6 * i + 1] = 1; if (h.warping && !noWarp) fixed[6 * i + 5] = 1;
    if (h.twist === Infinity) fixed[6 * i + 4] = 1; else if (h.twist) spring.push({ n: i, k: 0, a: 0, t: h.twist });
    if (h.lateral === Infinity) { if (held.has(i) && Math.abs(held.get(i)! - a) > tol) fixed[6 * i + 4] = 1; else { held.set(i, a); arm[i] = a; fixed[6 * i] = 1; } } else if (h.lateral) spring.push({ n: i, k: h.lateral, a, t: 0 });
  }
  const eq = new Int32Array(6 * n).fill(-1); let neq = 0; for (let i = 0; i < 6 * n; i++) if (!fixed[i]) eq[i] = neq++;
  const dofs = (e: number) => Array.from({ length: 12 }, (_, i) => 6 * e + i), pattern = buildPattern(neq, Array.from({ length: n - 1 }, (_, e) => Int32Array.from(dofs(e), d => eq[d]))), K = pattern.like(), Kg = pattern.like();
  /** At a node held sideways at the height a above the shear center, the first freedom is the movement of that point: v = v* + a φ. */
  const turn = (M: Mat, a: number, o: number) => { if (!a) return; for (const r of M) r[o + 4] += a * r[o]; for (let j = 0; j < M[0].length; j++) M[o + 4][j] += a * M[o][j]; };
  const put = (A: SymCSC, e: number, M: Mat) => { turn(M, arm[e], 0); turn(M, arm[e + 1], 6); const d = dofs(e); for (let i = 0; i < 12; i++) for (let j = i; j < 12; j++) if (M[i][j] !== 0) A.add(eq[d[i]], eq[d[j]], M[i][j]); };
  const el = Array.from({ length: n - 1 }, (_, e) => {
    const a = x[e], l = x[e + 1] - a, mid = a + l / 2, load = p.lines.filter(q => q.x0 < mid && q.x1 > mid), lift = load.length ? (t: number) => load.reduce((r, q) => r + (q.q0 + (q.q1 - q.q0) * (a + t - q.x0) / (q.x1 - q.x0)) * (q.z - s.zs), 0) : undefined, at = (t: number) => p.state(a + t, t < l / 2);
    return { l, at, lift };
  });
  el.forEach((q, e) => { put(K, e, elasticK(E, G, s, q.l)); put(Kg, e, geometricK(s, q.l, q.at, q.lift)); });
  const local = (A: SymCSC, i: number, a: number, c: number, f: number) => { // c (v − a φ)² + f φ², in the freedoms of the node
    const b = arm[i] - a, o = 6 * i; A.add(eq[o], eq[o], c); if (c * b !== 0) A.add(eq[o], eq[o + 4], c * b); if (c * b * b + f !== 0) A.add(eq[o + 4], eq[o + 4], c * b * b + f);
  };
  spring.forEach(q => local(K, q.n, q.a, q.k, q.t)); p.points.forEach(q => local(Kg, node(q.x), 0, 0, q.F * (q.z - s.zs)));
  let m: Modes; try { m = positiveModes(K, Kg, Math.min(p.modes ?? 3, neq), cancelled); } catch (e) {
    if (!(e instanceof NotHeld)) throw e; const d = eq.indexOf(e.equation);
    throw new Error(`The member is not held: it can ${['move sideways', 'turn in plan', 'move up and down', 'turn in its vertical plane', 'turn about its own axis', 'warp'][Math.max(0, d) % 6]} freely. Two places must hold it sideways and one must hold its twist ("fork" holds vertical, lateral and twist), or one end must be fixed.`);
  }
  let My = 0, Mz = 0, N = 0, xMy = 0; el.forEach((q, e) => { for (const t of [1e-9 * q.l, 0.25 * q.l, 0.5 * q.l, 0.75 * q.l, q.l * (1 - 1e-9)]) { const r = q.at(t); if (Math.abs(r.My) > Math.abs(My)) { My = r.My; xMy = x[e] + t; } if (Math.abs(r.Mz) > Math.abs(Mz)) Mz = r.Mz; if (Math.abs(r.N) > Math.abs(N)) N = r.N; } });
  const part = (k: 'Iz' | 'Iy' | 't') => ({ ...s, Iy: k === 'Iy' ? s.Iy : 0, Iz: k === 'Iz' ? s.Iz : 0, Iyz: 0, J: k === 't' ? s.J : 0, Cw: k === 't' ? s.Cw : 0 }), half = { y: Math.max(s.right, -s.left), z: Math.max(s.top - s.zs, s.zs - s.bottom) };
  const modes = m.values.map((factor, k): MemberMode => {
    const d = new Float64Array(6 * n); for (let i = 0; i < 6 * n; i++) if (eq[i] >= 0) d[i] = m.vectors[k][eq[i]]; for (let i = 0; i < n; i++) d[6 * i] += arm[i] * d[6 * i + 4];
    const w = [0, 0, 0, 0, 0], en = (M: Mat, u: number[]) => { const y = matVec(M, u); let r = 0; for (let i = 0; i < 12; i++) r += y[i] * u[i]; return r / 2; };
    el.forEach((q, e) => { const u = Array.from(d.subarray(6 * e, 6 * e + 12)); w[0] += en(elasticK(E, G, part('Iz'), q.l), u); w[1] += en(elasticK(E, G, part('Iy'), q.l), u); w[2] += en(elasticK(E, G, part('t'), q.l), u); w[3] += Math.abs(en(geometricK(s, q.l, t => ({ ...q.at(t), My: 0, Mz: 0, T: 0 })), u)); w[4] += Math.abs(en(geometricK(s, q.l, t => ({ ...q.at(t), N: 0 }), q.lift), u)); });
    let big = 0, sign = 1, mx = 0; for (let i = 0; i < n; i++) { const a = Math.hypot(Math.abs(d[6 * i]) + half.z * Math.abs(d[6 * i + 4]), Math.abs(d[6 * i + 2]) + half.y * Math.abs(d[6 * i + 4])); big = Math.max(big, a); for (const f of [0, 2, 4]) { const c = Math.abs(d[6 * i + f]) * (f === 4 ? half.z : 1); if (c > mx * (1 + 1e-6)) { mx = c; sign = Math.sign(d[6 * i + f]); } } }
    for (let i = 0; i < d.length; i++) d[i] *= sign / (big || 1);
    // Half-waves of the component that moves most.
    const amp = [0, 2, 4].map(f => { let a = 0; for (let i = 0; i < n; i++) a = Math.max(a, Math.abs(d[6 * i + f]) * (f === 4 ? half.z : 1)); return a; }), f = [0, 2, 4][amp.indexOf(Math.max(...amp))], lim = 0.02 * Math.max(...amp) / (f === 4 ? half.z : 1); let waves = 0, last = 0; for (let i = 0; i < n; i++) { const c = d[6 * i + f]; if (Math.abs(c) > lim && Math.sign(c) !== last) { waves++; last = Math.sign(c); } }
    return { factor, d, kind: kindOf(w[0], w[1], w[2], w[3], w[4]), twist: w[2] / (w[0] + w[1] + w[2] || 1), waves };
  });
  return { x, modes, complete: m.complete, My, Mz, N, xMy };
}
/** v, w, φ (and their slopes) of a mode at any x. */
export function modeAt(r: MemberBuckling, m: MemberMode, at: number): { v: number; w: number; phi: number; dv: number; dw: number } {
  let e = 0; while (e < r.x.length - 2 && at > r.x[e + 1]) e++; const l = r.x[e + 1] - r.x[e], [n, d] = cubic(Math.min(1, Math.max(0, (at - r.x[e]) / l)), l), q = (f: number, c: number[]) => c[0] * m.d[6 * e + f] + c[1] * m.d[6 * e + f + 1] + c[2] * m.d[6 * e + 6 + f] + c[3] * m.d[6 * e + 7 + f];
  return { v: q(0, n), w: q(2, n), phi: q(4, n), dv: q(0, d), dw: q(2, d) };
}

// ---- statics of a typed beam -----------------------------------------------------------------------------------------------
export interface Statics { M: (x: number, after?: boolean) => number; V: (x: number, after?: boolean) => number; reactions: { x: number; R: number }[]; /** Largest deflection along z [m]. */ w: number }
/** Bending about y of a prismatic beam over any supports: moments sagging positive, loads along z (upward positive), end moments as bending moments. */
export function beamStatics(EI: number, L: number, holds: Hold[], lines: LineQ[], points: PointQ[], ends: [number, number]): Statics {
  const sup = holds.filter(h => h.vertical || h.major), x = uniq([0, L, ...sup.map(h => h.x), ...lines.flatMap(q => [q.x0, q.x1]), ...points.map(q => q.x)], 1e-7 * L), n = x.length, A = zeros(2 * n), f = new Array<number>(2 * n).fill(0), fix = new Uint8Array(2 * n), node = (at: number) => { let b = 0; for (let i = 1; i < n; i++) if (Math.abs(x[i] - at) < Math.abs(x[b] - at)) b = i; return b; };
  sup.forEach(h => { const i = node(h.x); if (h.vertical) fix[2 * i] = 1; if (h.major) fix[2 * i + 1] = 1; });
  const load = (e: number) => lines.filter(q => q.x0 < (x[e] + x[e + 1]) / 2 && q.x1 > (x[e] + x[e + 1]) / 2).map(q => { const at = (c: number) => q.q0 + (q.q1 - q.q0) * (c - q.x0) / (q.x1 - q.x0); return [at(x[e]), at(x[e + 1])]; }).reduce((s, q) => [s[0] + q[0], s[1] + q[1]], [0, 0]);
  const ke = (l: number) => { const a = EI / l ** 3; return [[12 * a, 6 * l * a, -12 * a, 6 * l * a], [6 * l * a, 4 * l * l * a, -6 * l * a, 2 * l * l * a], [-12 * a, -6 * l * a, 12 * a, -6 * l * a], [6 * l * a, 2 * l * l * a, -6 * l * a, 4 * l * l * a]]; }, fe = (e: number) => { const l = x[e + 1] - x[e], [a, b] = load(e); return [l * (7 * a + 3 * b) / 20, l * l * (3 * a + 2 * b) / 60, l * (3 * a + 7 * b) / 20, -l * l * (2 * a + 3 * b) / 60]; };
  for (let e = 0; e < n - 1; e++) { const k = ke(x[e + 1] - x[e]), q = fe(e); for (let i = 0; i < 4; i++) { f[2 * e + i] += q[i]; for (let j = 0; j < 4; j++) A[2 * e + i][2 * e + j] += k[i][j]; } }
  const P = new Array<number>(n).fill(0); points.forEach(q => { const i = node(q.x); f[2 * i] += q.F; P[i] += q.F; });
  // A bending moment M (sagging) at the start turns the end by −M on w', at the end by +M.
  if (!fix[1]) f[1] -= ends[0]; if (!fix[2 * n - 1]) f[2 * n - 1] += ends[1];
  const free = Array.from({ length: 2 * n }, (_, i) => i).filter(i => !fix[i]), M = free.map(i => [...free.map(j => A[i][j]), f[i]]), m = free.length;
  // Scaled by the diagonal, so that a mechanism is a pivot near zero.
  for (let c = 0; c < m; c++) { let r0 = c; for (let r = c + 1; r < m; r++) if (Math.abs(M[r][c]) > Math.abs(M[r0][c])) r0 = r; [M[c], M[r0]] = [M[r0], M[c]]; if (!(Math.abs(M[c][c]) > 1e-10 * Math.abs(A[free[c]][free[c]]))) throw new Error('The beam is not held enough in the vertical plane: it needs two vertical supports, or one end that is fixed'); for (let r = c + 1; r < m; r++) { const q = M[r][c] / M[c][c]; if (q) for (let j = c; j <= m; j++) M[r][j] -= q * M[c][j]; } }
  const u = new Array<number>(2 * n).fill(0); for (let c = m - 1; c >= 0; c--) { let s = M[c][m]; for (let j = c + 1; j < m; j++) s -= M[c][j] * u[free[j]]; u[free[c]] = s / M[c][c]; }
  const q = Array.from({ length: n - 1 }, (_, e) => { const k = ke(x[e + 1] - x[e]), g = fe(e); return [0, 1, 2, 3].map(i => k[i].reduce((s, a, j) => s + a * u[2 * e + j], 0) - g[i]); });       // end forces on each element
  const cut = (at: number, after: boolean) => { let e = 0; while (e < n - 2 && (after ? at >= x[e + 1] - 1e-9 * L : at > x[e + 1] + 1e-9 * L)) e++; const t = Math.min(x[e + 1] - x[e], Math.max(0, at - x[e])), l = x[e + 1] - x[e], [a, b] = load(e), i0 = a * t + (b - a) * t * t / (2 * l), i1 = a * t * t / 2 + (b - a) * t ** 3 / (6 * l); return { V: q[e][0] + i0, M: -q[e][1] + q[e][0] * t + i1 }; };
  const reactions = Array.from({ length: n }, (_, i) => i).filter(i => fix[2 * i]).map(i => ({ x: x[i], R: (i ? q[i - 1][2] : 0) + (i < n - 1 ? q[i][0] : 0) - P[i] }));
  let w = 0; for (let e = 0; e < n - 1; e++) { const l = x[e + 1] - x[e], [a, b] = load(e); for (let k = 0; k <= 10; k++) { const t = k / 10, [N] = cubic(t, l), y = N[0] * u[2 * e] + N[1] * u[2 * e + 1] + N[2] * u[2 * e + 2] + N[3] * u[2 * e + 3] + l ** 4 * t * t * (1 - t) ** 2 / (120 * EI) * ((3 - t) * a + (2 + t) * b); if (Math.abs(y) > Math.abs(w)) w = y; } }
  return { M: (at, after = false) => cut(at, after).M, V: (at, after = false) => cut(at, after).V, reactions, w };
}

// ---- reading the results ------------------------------------------------------------------------------------------------------
/** Elastic critical uniform moment of a span L with fork ends for bending about y: the exact formula with βy, for sagging (sign 1) or hogging (−1). */
export function uniformMcr(E: number, G: number, s: ThinWalled, L: number, sign = 1): number {
  const Pz = Math.PI ** 2 * E * s.Iz / L ** 2, b = s.Pz / s.Iy * sign; return -Pz * b / 2 + Math.sqrt((Pz * b / 2) ** 2 + Pz * (G * s.J + Math.PI ** 2 * E * s.Cw / L ** 2));
}
export interface Segment { a: number; b: number; /** Moment gradient factor of AISC F1-1 (1 for a free tip). */ Cb: number; Mmax: number; /** F2-4 in the form with Cw: critical moment of the segment alone. */ Mcr: number; /** Critical factor Mcr/Mmax. */ factor: number; tip: boolean }
/** The parts of the member between points braced in the sense of AISC F1: twist held, or the compressed flange held sideways. */
export function segments(p: Pick<MemberProblem, 'E' | 'G' | 's' | 'L' | 'holds' | 'state'>): Segment[] {
  const { s, L } = p, tol = 1e-6 * L, My = (x: number) => p.state(x).My, big = Math.max(...Array.from({ length: 41 }, (_, i) => Math.abs(My(L * i / 40))), 1e-300);
  const ok = (h: Hold) => { if (h.twist) return true; if (!h.lateral) return false; const m = My(h.x), a = (h.z ?? s.zs) - s.zs; return Math.abs(m) < 1e-6 * big || a * Math.sign(m) > 0.25 * (m > 0 ? s.top - s.zs : s.zs - s.bottom); };
  const at = uniq(p.holds.filter(ok).map(h => h.x), tol), cuts = uniq([0, ...at, L], tol), isHeld = (x: number) => at.some(q => Math.abs(q - x) < tol);
  return cuts.slice(1).map((b, i) => {
    const a = cuts[i], l = b - a, m = (t: number) => { const c = a + t * l; return Math.abs(p.state(c, t < 1e-9).My); }; let Mmax = 0; for (let k = 0; k <= 200; k++) Mmax = Math.max(Mmax, m(k / 200));
    const tip = !isHeld(a) || !isHeld(b), Cb = tip || Mmax < 1e-9 * big ? 1 : cbFactor(Mmax, m(0.25), m(0.5), m(0.75)), Mcr = Cb * Math.PI / l * Math.sqrt(p.E * s.Iz * (p.G * s.J + Math.PI ** 2 * p.E * s.Cw / l ** 2));
    return { a, b, Cb, Mmax, Mcr, factor: Mmax > 1e-9 * big ? Mcr / Mmax : Infinity, tip };
  });
}
/** Words for what a place holds: "fork", "fixed", "free", or any of vertical, lateral, twist, minor, major and warping. */
export function readHold(text: string, what: string): Omit<Hold, 'x' | 'kind'> {
  const words = String(text ?? '').toLowerCase().replace(/rotation|restraint|bending|flange/g, ' ').split(/[\s,;+&]+/).filter(w => w && w !== 'and'), h: Omit<Hold, 'x' | 'kind'> = {};
  if (!words.length) throw new Error(`${what}: say what is held, for example "fork", "fixed", "free", or words from: vertical, lateral, twist, minor, major, warping`);
  for (const w of words) switch (w) {
    case 'free': case 'none': break;
    case 'fork': case 'pinned': case 'pin': h.vertical = true; h.lateral = Infinity; h.twist = Infinity; break;
    case 'fixed': Object.assign(h, { vertical: true, major: true, minor: true, warping: true, lateral: Infinity, twist: Infinity }); break;
    case 'vertical': h.vertical = true; break; case 'lateral': case 'sideways': h.lateral = Infinity; break; case 'twist': h.twist = Infinity; break;
    case 'minor': h.minor = true; break; case 'major': h.major = true; break; case 'warping': case 'warp': h.warping = true; break;
    default: throw new Error(`${what}: "${w}" is not known. Use "fork", "fixed", "free", or words from: vertical, lateral, twist, minor, major, warping`);
  }
  return h;
}
