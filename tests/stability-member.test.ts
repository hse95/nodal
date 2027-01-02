/**
 * Member buckling (src/stability/member.ts, element.ts, thinwall.ts) against closed forms, against the differential equations of Vlasov's theory integrated
 * here with a Runge–Kutta method and a determinant search (another method than the finite elements under test), and against published values.
 */
import { describe, it, expect } from 'vitest';
import { solveMember, beamStatics, Hold, LineQ, PointQ, readHold, uniformMcr, segments } from '../src/stability/member';
import { addEnds, elasticK, geometricK, toCentroid } from '../src/stability/element';
import { plateProperties, platesC, platesCold, platesI, platesL, platesOfShape, platesT, platesX, platesBox, thinWalled, ThinWalled, wagner, platesOutline, sectionFromPlates } from '../src/stability/thinwall';
import { findShape, sectionOf, shapeNames } from '../src/design/shapes';
import { moments } from '../src/fe/outline';
import * as fm from '../src/fe/model';

const E = 200e9, G = 77e9, pi = Math.PI, IN = 0.0254;
const near = (a: number, b: number, tol: number, what = '') => expect(Math.abs(a / b - 1), `${what} ${a} and ${b}`).toBeLessThan(tol);
const at = (x: number, t: string, o: Partial<Hold> = {}): Hold => ({ x, kind: 'support', ...readHold(t, 'test'), ...o });
interface Load { lines?: LineQ[]; points?: PointQ[]; ends?: [number, number]; N?: number; Mz?: number }
function solve(s: ThinWalled, L: number, holds: Hold[], l: Load = {}, more: { pieces?: number; modes?: number } = {}) {
  const st = beamStatics(E * s.Iy, L, holds, l.lines ?? [], l.points ?? [], l.ends ?? [0, 0]);
  return solveMember({ E, G, s, L, holds, lines: l.lines ?? [], points: l.points ?? [], breaks: [], state: (x, a) => ({ N: l.N ?? 0, My: st.M(x, a), Mz: l.Mz ?? 0, T: 0 }), ...more });
}
const W = thinWalled(sectionOf(findShape('W21x50')!))!, forks = (L: number) => [at(0, 'fork'), at(L, 'fork')];

// ---- reference: the differential equations of a doubly symmetric beam with moment M(x), line load q at the height a, point loads F at the height a -------------
type End = 'fork' | 'fixed' | 'free';
/** First λ for which v and φ have a solution: EIz v'' − λMφ = m with m'' = 0, and ECw φ'''' − GJ φ'' − λM v'' + λ q a φ = 0. */
function reference(s: ThinWalled, L: number, M: (x: number) => number, q: number, F: { x: number; F: number }[], a: number, ends: [End, End], guess: number): number {
  const EI = E * s.Iz, EC = E * s.Cw, GJ = G * s.J, n = 600, stops = [0, ...F.filter(p => p.x > 0 && p.x < L).map(p => p.x), L];
  const det = (lam: number): number => {
    // State: v, v', m, m', φ, φ', φ'', φ'''.
    const f = (x: number, y: number[]): number[] => { const Mx = lam * M(x), v2 = (y[2] + Mx * y[4]) / EI; return [y[1], v2, y[3], 0, y[5], y[6], y[7], (GJ * y[6] + Mx * v2 - lam * q * a * y[4]) / EC]; };
    const first: Record<End, number[]> = { fork: [1, 3, 5, 7], fixed: [2, 3, 6, 7], free: [0, 1, 4, 5] };
    const sol = first[ends[0]].map(k => { let y = new Array<number>(8).fill(0); y[k] = [1, 1 / L, EI / L ** 2, EI / L ** 3, 1, 1 / L, 1 / L ** 2, 1 / L ** 3][k]; for (let r = 0; r + 1 < stops.length; r++) { const h = (stops[r + 1] - stops[r]) / n; for (let i = 0; i < n; i++) { const x = stops[r] + i * h, add = (c: number, k2: number[]) => y.map((z, j) => z + c * k2[j]), k1 = f(x + 1e-12 * L, y), k2 = f(x + h / 2, add(h / 2, k1)), k3 = f(x + h / 2, add(h / 2, k2)), k4 = f(x + h - 1e-12 * L, add(h, k3)); y = y.map((z, j) => z + h / 6 * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j])); } const p = F.find(o => o.x === stops[r + 1] && o.x < L); if (p) y[7] -= lam * p.F * a * y[4] / EC; } return y; });
    const tip = F.find(o => o.x === L), last: Record<End, (y: number[]) => number[]> = { fork: y => [y[0], y[2], y[4], y[6]], fixed: y => [y[0], y[1], y[4], y[5]], free: y => [y[2], y[3], y[6], EC * y[7] - GJ * y[5] - lam * (tip?.F ?? 0) * a * y[4]] }, scale = [1, EI / L ** 2, 1, 1 / L ** 2], sf = [EI / L ** 2, EI / L ** 3, 1 / L ** 2, EC / L ** 3], D = sol.map(y => last[ends[1]](y).map((z, i) => z / (ends[1] === 'free' ? sf : scale)[i]));
    let d = 1; for (let c = 0; c < 4; c++) { let p = c; for (let r = c + 1; r < 4; r++) if (Math.abs(D[r][c]) > Math.abs(D[p][c])) p = r; if (p !== c) { [D[c], D[p]] = [D[p], D[c]]; d = -d; } d *= D[c][c]; for (let r = c + 1; r < 4; r++) { const t = D[r][c] / D[c][c]; for (let j = c; j < 4; j++) D[r][j] -= t * D[c][j]; } } return d;
  };
  let lo = 0.02 * guess, f0 = det(lo); for (let x = lo + 0.02 * guess; x < 5 * guess; x += 0.02 * guess) { const f1 = det(x); if (f0 * f1 < 0) { let hi = x; lo = x - 0.02 * guess; for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2, fm0 = det(mid); if (fm0 * f0 > 0) lo = mid; else hi = mid; } return (lo + hi) / 2; } f0 = f1; } throw new Error('no root');
}

describe('section constants', () => {
  it('channel, unequal I, angle, cruciform and Z against formulas for thin plates', () => {
    // Middle-line formulas (Timoshenko and Gere 1961, Table of section 5.3); thin plates, so that the thickness terms vanish.
    const t = 1e-5, h = 0.2, b = 0.08, c = plateProperties({ nodes: [[b, 0], [0, 0], [0, h], [b, h]], plates: [{ i: 0, j: 1, t }, { i: 1, j: 2, t }, { i: 2, j: 3, t }] }), x = b * b / (2 * b + h);
    near(-c.ys - x, 3 * b * b / (h + 6 * b), 1e-6, 'shear center behind the web'); near(c.Cw, t * b ** 3 * h * h / 12 * (3 * b + 2 * h) / (6 * b + h), 1e-6, 'Cw channel');
    const z = plateProperties({ nodes: [[-b, 0], [0, 0], [0, h], [b, h]], plates: [{ i: 0, j: 1, t }, { i: 1, j: 2, t }, { i: 2, j: 3, t }] }); expect(Math.abs(z.ys) + Math.abs(z.zs)).toBe(0); near(z.Cw, t * b ** 3 * h * h / 12 * (b + 2 * h) / (2 * b + h), 1e-6, 'Cw Z');
    const b1 = 0.15, b2 = 0.09, i = plateProperties({ nodes: [[-b1 / 2, h], [0, h], [b1 / 2, h], [-b2 / 2, 0], [0, 0], [b2 / 2, 0]], plates: [{ i: 0, j: 1, t }, { i: 1, j: 2, t }, { i: 3, j: 4, t }, { i: 4, j: 5, t }, { i: 4, j: 1, t }] }), I1 = t * b1 ** 3 / 12, I2 = t * b2 ** 3 / 12; near(i.Cw, h * h * I1 * I2 / (I1 + I2), 1e-6, 'Cw I'); near(i.zs - i.plates!.nodes[4][1], h * I1 / (I1 + I2), 1e-6, 'shear center of the I');
    // βy of an unequal I: (1/Iy)∫z(y² + z²)dA − 2zs by hand over flanges and web.
    const zt = i.plates!.nodes[1][1], zb = i.plates!.nodes[4][1], by = (zt * (I1 + b1 * t * zt * zt) + zb * (I2 + b2 * t * zb * zb) + t * (zt ** 4 - zb ** 4) / 4) / i.Iy - 2 * i.zs; near(wagner(i).by, by, 1e-6, 'βy');
    const a = plateProperties(platesL(0.1, 0.1, 0.01)), m = 0.095; near(a.Cw, 2 * 0.01 ** 3 * m ** 3 / 36, 0.02, 'Cw angle'); const X = plateProperties(platesX(0.2, 0.2, 0.01, 0.01)); near(X.Cw, 2 * (0.2 * 0.01) ** 3 / 144, 0.01, 'Cw cruciform'); const Bx = plateProperties(platesBox(0.2, 0.1, 0.005)); near(Bx.J, 4 * (0.195 * 0.095) ** 2 * 0.005 / (2 * 0.29), 3e-3, 'Bredt');
  });
  it('the plates of every I-shape, channel and tee of the AISC tables give the tabulated Cw and r0 within the effect of the fillets', () => {
    let n = 0; for (const name of shapeNames(['I', 'C', 'T'])) { const s = findShape(name)!, p = plateProperties(platesOfShape(s)!); if (s.Cw > 0) { const e = p.Cw / (s.Cw * IN ** 6); expect(e, name).toBeGreaterThan(s.kind === 'T' ? 0.72 : 0.84); expect(e, name).toBeLessThan(/^S/.test(name) ? 1.25 : 1.2); n++; } if (s.ro) near(Math.sqrt(p.r02) / IN, s.ro, /^ST/.test(name) ? 0.08 : 0.05, name); } expect(n).toBeGreaterThan(500);
  });
  it('outlines of plate sections have the area of the plates, and parametric sections are recognized', () => {
    for (const p of [platesCold('C', 0.2, 0.07, 0.02, 0.002), platesCold('Z', 0.2, 0.07, 0.02, 0.002), platesI(0.3, 0.15, 0.01, 0.1, 0.012, 0.008), platesX(0.2, 0.15, 0.01, 0.008), platesC(0.2, 0.07, 0.006, 0.01)]) near(moments(platesOutline(p)[0])[0], plateProperties(p).A, 1e-9); const r = platesOutline(platesBox(0.2, 0.1, 0.006)); near(moments(r[0])[0] - moments(r[1])[0], 0.2 * 0.1 - 0.188 * 0.088, 1e-9);
    const i = thinWalled(fm.secI(0.3, 0.15, 0.0071, 0.0107))!; near(i.Cw, 2 * 0.0107 * 0.15 ** 3 / 12 * (0.3 - 0.0107) ** 2 / 4, 2e-3); near(-thinWalled(fm.secChannel(0.2, 0.075, 0.0085, 0.0115))!.ys, -plateProperties(platesC(0.2, 0.075, 0.0085, 0.0115)).ys, 1e-9); expect(thinWalled(fm.secAngle(0.1, 0.08, 0.01))!.Iyz).toBeLessThan(0); expect(thinWalled(fm.secGeneric('x', 1, 1, 1, 1))).toBeNull();
    const s = sectionFromPlates('T', platesT(0.2, 0.15, 0.008, 0.012)); near(s.A, 0.15 * 0.012 + 0.188 * 0.008, 1e-9); near(thinWalled(s)!.zs, plateProperties(platesT(0.2, 0.15, 0.008, 0.012)).zs, 1e-9);
  });
});
describe('element', () => {
  it('a rigid rotation of a stressed element in equilibrium does no work (geometric stiffness with the terms at the ends)', () => {
    for (const p of [platesI(0.3, 0.15, 0.01, 0.1, 0.012, 0.008), platesC(0.2, 0.07, 0.006, 0.01), platesL(0.15, 0.1, 0.01)]) {
      const s = plateProperties(p), L = 2.3, q = [1e5, -2e3, 5e3, -700, 3e3, 1e3], r = (x: number) => ({ N: -q[0], My: q[4] + x * q[2], Mz: -q[5] + x * q[1], T: -q[3] }), e = r(L); q.push(-q[0], -q[1], -q[2], -q[3], -e.My, e.Mz);
      const kg = toCentroid(geometricK(s, L, r), s), ke = toCentroid(elasticK(E, G, s, L), s); addEnds(kg, q, s);
      for (const t of [[0.3, -0.7, 0.5], [1, 0, 0], [0.2, 0.4, -0.9]]) { const d1 = [0, t[2] * L, -t[1] * L], d2 = [-(t[1] ** 2 + t[2] ** 2) * L / 2, t[0] * t[1] * L / 2, t[0] * t[2] * L / 2], d = [0, 0, 0, ...t, ...d1, ...t, 0, 0], en = (k: number[][]) => { let w = 0; for (let i = 0; i < 14; i++) for (let j = 0; j < 14; j++) w += d[i] * k[i][j] * d[j] / 2; return w; }, work = q[6] * d2[0] + q[7] * d2[1] + q[8] * d2[2]; expect(Math.abs(en(kg) + work)).toBeLessThan(1e-9 * 1e5); expect(Math.abs(en(ke))).toBeLessThan(1e-4); }
    }
  });
});
describe('closed forms', () => {
  it('uniform moment: equal and unequal flanges, both signs; modes 2 and 3', () => {
    for (const L of [3, 8, 14]) { const r = solve(W, L, forks(L), { ends: [1, 1] }), M = (n: number) => uniformMcr(E, G, W, L / n); [1, 2, 3].forEach(n => near(r.modes[n - 1].factor, M(n), 1e-5, `mode ${n}`)); expect(r.modes[0].kind).toBe('lateral-torsional buckling'); expect(r.modes[1].waves).toBe(2); near(M(1), pi / L * Math.sqrt(E * W.Iz * G * W.J + (pi * E / L) ** 2 * W.Iz * W.Cw), 1e-12); }
    const m = plateProperties(platesI(0.4, 0.2, 0.014, 0.1, 0.01, 0.008)), L = 7, P = pi ** 2 * E * m.Iz / L ** 2, b = wagner(m).by; for (const s of [1, -1]) near(solve(m, L, forks(L), { ends: [s, s] }).modes[0].factor, P * (-s * b / 2 + Math.sqrt(b * b / 4 + (G * m.J + pi ** 2 * E * m.Cw / L ** 2) / P)), 1e-5, `sign ${s}`);
  });
  it('uniform moment with an axial force: (Pz − P)(Pφ − P)r0² = M²', () => { const L = 8, Pz = pi ** 2 * E * W.Iz / L ** 2, Pf = (G * W.J + pi ** 2 * E * W.Cw / L ** 2) / W.r02; for (const c of [0.3, 0.7, -0.5]) { const P = c * Pz, M = Math.sqrt((Pz - P) * (Pf - P) * W.r02); near(solve(W, L, forks(L), { ends: [M, M], N: -P }).modes[0].factor, 1, 1e-5, `P/Pz ${c}`); } });
  it('columns: flexural-torsional buckling of a tee, a channel and an unequal angle by the cubic equation in principal axes', () => {
    for (const [p, L] of [[platesT(0.2, 0.15, 0.008, 0.012), 3], [platesC(0.2, 0.075, 0.0085, 0.0115), 2.5], [platesL(0.15, 0.1, 0.008), 2], [platesCold('Z', 0.2, 0.07, 0.02, 0.002), 3]] as const) {
      const s = plateProperties(p), a = Math.atan2(2 * s.Iyz, s.Iz - s.Iy) / 2, c = Math.cos(a), n = Math.sin(a), I1 = c * c * s.Iz + n * n * s.Iy + 2 * c * n * s.Iyz, I2 = s.Iy + s.Iz - I1, y1 = c * s.ys + n * s.zs, z1 = -n * s.ys + c * s.zs, k = pi ** 2 * E / L ** 2, P1 = k * I1, P2 = k * I2, Pt = (G * s.J + k * s.Cw) / s.r02;
      // P1: deflection along y1 (coupled with twist through z1), P2: along z1 (through y1).
      const f = (P: number) => (P - P1) * (P - P2) * (P - Pt) - P * P * (P - P2) * z1 * z1 / s.r02 - P * P * (P - P1) * y1 * y1 / s.r02; let lo = 0, hi = Math.min(P1, P2, Pt) * (1 + 1e-12); for (let i = 0; i < 100; i++) { const m = (lo + hi) / 2; if (f(m) * f(0) > 0) lo = m; else hi = m; } near(solve(s, L, forks(L), { N: -1 }).modes[0].factor, lo, 2e-5);
    }
  });
  it('torsional buckling of a cruciform column and bending buckling of a tube', () => { const x = plateProperties(platesX(0.2, 0.2, 0.008, 0.008)), L = 2, r = solve(x, L, forks(L), { N: -1 }); near(r.modes[0].factor, (G * x.J + pi ** 2 * E * x.Cw / L ** 2) / x.r02, 1e-5); expect(r.modes[0].kind).toBe('torsional buckling'); const t = thinWalled(fm.secTube(0.1, 0.005))!, q = solve(t, 4, [at(0, 'fixed'), at(4, 'free')], { N: -1 }); near(q.modes[0].factor, pi ** 2 * E * t.Iy / 64, 1e-5); expect(q.modes[0].kind).toMatch(/^bending/); });
  it('narrow rectangles without warping: 4.013, 12.85, 16.94 and 28.3 (Timoshenko and Gere 1961, sections 6.3 and 6.4)', () => {
    const s = { ...thinWalled(fm.secRect(0.01, 0.3))!, Cw: 0 }, L = 6, B = Math.sqrt(E * s.Iz * G * s.J) / L ** 2, c = [at(0, 'fixed'), at(L, 'free')], u = [{ x0: 0, x1: L, q0: -1, q1: -1, z: 0 }];
    near(solve(s, L, c, { points: [{ x: L, F: -1, z: 0 }] }).modes[0].factor / B, 4.013, 5e-4); near(solve(s, L, c, { lines: u }).modes[0].factor * L / B, 12.85, 1e-3); near(solve(s, L, forks(L), { points: [{ x: L / 2, F: -1, z: 0 }] }).modes[0].factor / B, 16.94, 5e-4); near(solve(s, L, forks(L), { lines: u }).modes[0].factor * L / B, 28.3, 1e-3);
  });
  it('braces: a rigid brace at midspan halves the length; an elastic one reaches the same at k = 16π²EI/L³', () => {
    const L = 9; for (const z of [W.top, 0]) near(solve(W, L, [...forks(L), { x: L / 2, kind: 'brace', lateral: Infinity, twist: z ? undefined : Infinity, z }], { ends: [1, 1] }).modes[0].factor, uniformMcr(E, G, W, L / 2), 1e-4, `brace at ${z}`);
    const t = thinWalled(fm.secTube(0.1, 0.005))!, k0 = 16 * pi ** 2 * E * t.Iz / L ** 3, Pe = pi ** 2 * E * t.Iz / L ** 2, hold = [at(0, 'fork'), at(L, 'fork'), at(L / 2, 'vertical')], f = (c: number) => solve(t, L, [...hold, { x: L / 2, kind: 'brace', lateral: c * k0, z: 0 }], { N: -1 }).modes[0].factor / Pe; near(f(1.02), 4, 1e-4); expect(f(0.9)).toBeLessThan(3.9); expect(f(0.9)).toBeGreaterThan(3.2); near(f(0), 1, 1e-4);
    // Twist springs along a beam in uniform moment: with one spring at midspan of a beam the energy of the first half-wave gives an upper bound close to the exact value for a soft spring.
    const ct = 0.02 * G * W.J / L, q = solve(W, L, [...forks(L), { x: L / 2, kind: 'brace', twist: ct }], { ends: [1, 1] }).modes[0].factor, P = pi ** 2 * E * W.Iz / L ** 2; near(q, Math.sqrt(P * (G * W.J + pi ** 2 * E * W.Cw / L ** 2 + 2 * ct * L / pi ** 2)), 1e-5);
  });
  it('bending about the weak axis alone does not buckle; about the strong axis of a round bar neither', () => { const L = 5, t = thinWalled(fm.secTube(0.1, 0.005))!; expect(solve(t, L, forks(L), { ends: [1, 1] }).modes[0].factor).toBeGreaterThan(pi / L * Math.sqrt(E * t.Iz * G * t.J) * 0.999); expect(() => solve(W, L, [at(0, 'vertical lateral'), at(L, 'vertical lateral')], { ends: [1, 1] })).toThrow(/turn about its own axis/); expect(() => beamStatics(1, L, [at(0, 'vertical')], [], [], [0, 0])).toThrow(/not held enough/); });
});
describe('loads at any height, against the differential equations', () => {
  const L = 8, a = W.top; for (const [name, z] of [['top', a], ['shear center', 0], ['bottom', -a]] as [string, number][]) {
    it(`uniform load and midspan load at the ${name}`, () => {
      near(solve(W, L, forks(L), { lines: [{ x0: 0, x1: L, q0: -1, q1: -1, z }] }).modes[0].factor, reference(W, L, x => x * (L - x) / 2, -1, [], z, ['fork', 'fork'], 8 * uniformMcr(E, G, W, L) / L ** 2), 2e-5);
      near(solve(W, L, forks(L), { points: [{ x: L / 2, F: -1, z }] }).modes[0].factor, reference(W, L, x => Math.min(x, L - x) / 2, 0, [{ x: L / 2, F: -1 }], z, ['fork', 'fork'], 4 * uniformMcr(E, G, W, L) / L), 2e-5);
    });
    it(`cantilever with a tip load and a uniform load at the ${name}`, () => {
      const c = [at(0, 'fixed'), at(L, 'free')], g = 4 * Math.sqrt(E * W.Iz * G * W.J) / L ** 2;
      near(solve(W, L, c, { points: [{ x: L, F: -1, z }] }).modes[0].factor, reference(W, L, x => -(L - x), 0, [{ x: L, F: -1 }], z, ['fixed', 'free'], g), 5e-5);
      near(solve(W, L, c, { lines: [{ x0: 0, x1: L, q0: -1, q1: -1, z }] }).modes[0].factor, reference(W, L, x => -((L - x) ** 2) / 2, -1, [], z, ['fixed', 'free'], 3 * g / L), 5e-5);
    });
  }
  it('a moment gradient, a point load off center, and a fixed-ended beam', () => {
    for (const b of [0.5, 0, -0.5, -1]) { const f = solve(W, L, forks(L), { ends: [1, b] }).modes[0].factor; near(f, reference(W, L, x => 1 + (b - 1) * x / L, 0, [], 0, ['fork', 'fork'], uniformMcr(E, G, W, L)), 2e-5, `gradient ${b}`); }
    near(solve(W, L, forks(L), { points: [{ x: 2.5, F: -1, z: a }] }).modes[0].factor, reference(W, L, x => (x < 2.5 ? (L - 2.5) * x / L : 2.5 * (L - x) / L), 0, [{ x: 2.5, F: -1 }], a, ['fork', 'fork'], 4 * uniformMcr(E, G, W, L) / L), 2e-5);
    near(solve(W, L, [at(0, 'fixed'), at(L, 'fixed')], { lines: [{ x0: 0, x1: L, q0: -1, q1: -1, z: a }] }).modes[0].factor, reference(W, L, x => x * (L - x) / 2 - L * L / 12, -1, [], a, ['fixed', 'fixed'], 30 * uniformMcr(E, G, W, L) / L ** 2), 5e-5);
  });
});
describe('published values', () => {
  it('cantilevers: Trahair’s M L/√(EIzGJ) = 3.95 + 3.52K and 5.83 + 8.71K at the shear center (quoted by Dowswell, Eng. J. AISC 41, 2004)', () => {
    for (const L of [4, 6, 9]) { const K = pi / L * Math.sqrt(E * W.Cw / (G * W.J)), B = Math.sqrt(E * W.Iz * G * W.J) / L, c = [at(0, 'fixed'), at(L, 'free')]; near(solve(W, L, c, { points: [{ x: L, F: -1, z: 0 }] }).modes[0].factor * L / B, 3.95 + 3.52 * K, 0.03, `tip load, K = ${K}`); near(solve(W, L, c, { lines: [{ x0: 0, x1: L, q0: -1, q1: -1, z: 0 }] }).modes[0].factor * L * L / 2 / B, 5.83 + 8.71 * K, 0.04, `uniform load, K = ${K}`); }
  });
  it('cantilevers with the tip load at the top and the bottom flange: the formula and coefficients of Andrade, Camotim and Providência e Costa (J. Constr. Steel Res. 63, 2007; fit error up to 4 %)', () => {
    const s = plateProperties(platesI(0.3, 0.15, 0.0107, 0.15, 0.0107, 0.0071)), hs = 0.3 - 0.0107; for (const L of [3, 5, 8]) { const K = pi / L * Math.sqrt(E * s.Iz * hs * hs / (4 * G * s.J)), r = Math.sqrt(1 + K * K), C1 = (2.462 + 2.383 * K) / r, M = (zg: number, C2: number) => { const P = pi ** 2 * E * s.Iz / (2 * L) ** 2; return C1 * P * (Math.sqrt(4 * s.Cw / s.Iz + G * s.J / P + (C2 * zg) ** 2) - C2 * zg); }, c = [at(0, 'fixed'), at(L, 'free')], f = (z: number) => solve(s, L, c, { points: [{ x: L, F: -1, z }] }).modes[0].factor * L; near(f(0), M(0, 0), 0.04, `K ${K}`); near(f(0.15), M(0.15, 0.380 + 2.092 * K - 0.318 * K * K), 0.05, `top, K ${K}`); near(f(-0.15), M(-0.15, 0.512 + 0.370 * K - 0.033 * K * K), 0.05, `bottom, K ${K}`); }
  });
  it('the equivalent Cb stays near AISC F1-1 for usual diagrams, and F2-4 is the formula with Cw', () => {
    const L = 8, M0 = uniformMcr(E, G, W, L), line = [{ x0: 0, x1: L, q0: -1, q1: -1, z: 0 }], st = beamStatics(E * W.Iy, L, forks(L), line, [], [0, 0]), g = segments({ E, G, s: W, L, holds: forks(L), state: x => ({ N: 0, My: st.M(x), Mz: 0, T: 0 }) }); expect(g).toHaveLength(1); near(g[0].Cb, 1.136, 1e-3); near(g[0].Mcr / g[0].Cb, M0, 1e-9); near(solve(W, L, forks(L), { lines: line }).modes[0].factor * L * L / 8 / M0, 1.13, 5e-3);
  });
});
