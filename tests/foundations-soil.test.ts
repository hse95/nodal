/** Soil pressure, bearing capacity and settlement against published solutions and direct integration. */
import { describe, it, expect } from 'vitest';
import { bearingCapacity, BearingInput, pressureOn, settlement, soilPressure, steinbrenner } from '../src/design/soil';
const near = (x: number, y: number, tol = 0.005) => expect(Math.abs(x / y - 1), `${x} and ${y}`).toBeLessThan(tol), DEG = Math.PI / 180;

describe('soil pressure without tension', () => {
  it('closed forms: kern, one side lifted, and one corner lifted (Irles and Irles)', () => {
    const q = (ex: number, ey: number) => soilPressure(1, 1, 1, ex, ey)!; near(q(0.1, 0.05).qmax, 1 + 0.6 + 0.3, 1e-12); expect(q(1 / 12, 1 / 12).contact).toBeCloseTo(1, 9); near(q(0.3, 0).qmax, 2 / (3 * 0.2), 1e-9); near(q(0.3, 0).contact, 0.6, 1e-9);
    const a = q(0.2, 0.1); near(a.corners[2], 2.9933, 1e-4); near(Math.max(a.corners[1], a.corners[3]), 1.5731, 1e-3); near(Math.min(a.corners[1], a.corners[3]), 0.3061, 1e-3); expect(a.corners[0]).toBe(0); const b = q(0.2, 0.2); near(b.qmax, 4.1373, 1e-4); near(b.corners[1], 0.7199, 1e-3);
    // Only one corner pressed: a tetrahedron with its resultant at a quarter of each leg, so q = 6N/(ab) with a = 4(L/2 − ex).
    const c = soilPressure(3, 2, 50, 1.2, 0.8)!; near(c.qmax, 6 * 50 / (4 * 0.3 * 4 * 0.2), 1e-9);
  });
  it('balances every resultant inside the footing, also far out, and refuses those outside', () => {
    for (let i = 0; i < 400; i++) { const r = (k: number) => Math.abs(Math.sin(1000.3 * (i + 1) * k)) % 1, L = 1 + 9 * r(1), B = 1 + 9 * r(2), ex = (r(3) - 0.5) * L * 0.998, ey = (r(4) - 0.5) * B * 0.998, N = 1 + 1000 * r(5), p = soilPressure(L, B, N, ex, ey)!; expect(p, `${ex / L} ${ey / B}`).toBeTruthy(); const s = pressureOn(p, -L / 2, L / 2, -B / 2, B / 2); near(s.F, N, 1e-6); expect(Math.abs(s.My - N * ex)).toBeLessThan(1e-6 * N * L); expect(Math.abs(s.Mx - N * ey)).toBeLessThan(1e-6 * N * B); }
    expect(soilPressure(2, 2, 10, 1, 0)).toBeNull(); expect(soilPressure(2, 2, -1, 0, 0)).toBeNull(); const p = soilPressure(4, 3, 100, 0.9, -0.6)!, w = pressureOn(p, 0.5, 2, -1.5, 1.5, 2, { x: 0.5, y: 0 }); let F = 0, M = 0; for (let i = 0; i < 300; i++) for (let j = 0; j < 300; j++) { const x = 0.5 + 1.5 * (i + 0.5) / 300, y = -1.5 + 3 * (j + 0.5) / 300, q = (Math.max(0, p.a + p.b * x + p.c * y) - 2) * 1.5 * 3 / 90000; F += q; M += q * (x - 0.5); } near(w.F, F, 1e-4); near(w.My, M, 1e-4);
  });
});
describe('bearing capacity', () => {
  // EM 1110-1-1905, example of a 3 ft x 6 ft footing: φ = 30°, D = 2 ft, water 3 ft down, 10 kip with 2 kip sideways; kip and ft.
  const o: BearingInput = { c: 0, phi: 30 * DEG, gD: 0.12, gB: 0.13, gsat: 0.13, gw: 0.0625, zw: 3, B: 3, L: 6, D: 2, eB: 0, eL: 0, V: 10, H: 2, along: 'B', method: 'Vesic', depth: true };
  it('Corps of Engineers example: factors of Vesić, Hansen and Meyerhof', () => {
    const v = bearingCapacity(o); near(v.Nq, 18.4); near(v.Ng, 22.4); near(v.s[1] * v.d[1] * v.i[1], 1.058, 0.002); near(v.s[2] * v.i[2], 0.441, 0.002); near(v.i[1], 0.689, 0.002); near(v.i[2], 0.551, 0.002); near(v.sD, 0.24, 1e-9);
    const h = bearingCapacity({ ...o, method: 'HansenEM' }); near(h.Ng, 15.07); near(h.s[1] * h.d[1] * h.i[1], 0.907, 0.002); near(h.s[2] * h.i[2], 0.376, 0.003); const m = bearingCapacity({ ...o, method: 'Meyerhof' }); near(m.Ng, 15.67); near(m.s[2] * m.i[2] * m.d[2], 0.49, 0.02); near(m.s[1] * m.i[1] * m.d[1], 0.98, 0.01);
    // The example takes an effective unit weight of 0.08 kip/ft³ (0.0267 per ft of width): with it the printed strengths follow.
    for (const [q, qu] of [[v, 5.86], [h, 4.69], [m, 5.25]] as [typeof v, number][]) near(q.terms[1] + q.terms[2] / q.g * 0.085, qu, 0.06);
  });
  it('NJIT examples: eccentric footing and a large square footing (Vesić)', () => { const r = bearingCapacity({ ...o, V: 1, H: 0, zw: Infinity, B: 1.5, L: 1.5, D: 0.7, gD: 18, gB: 18, eB: 0.15, eL: 0.3 }); near(r.Bp, 0.9); near(r.Lp, 1.2); near(r.s[1], 1.433, 0.001); near(r.s[2], 0.7, 1e-9); near(r.d[1], 1.135, 0.001); near(r.qu, 504.1, 0.01); const s = bearingCapacity({ ...o, V: 1, H: 0, zw: Infinity, B: 1.5, L: 1000, D: 1, gD: 17.5, gB: 17.5, phi: 32 * DEG, depth: false }); near(s.qu, 17.5 * 23.18 + 0.5 * 17.5 * 1.5 * 30.22, 0.001); });
  it('clay: 5.14 and 5.71 cu, and the water table lowers the strength', () => { const c = { ...o, phi: 0, c: 1, H: 0, D: 0, L: 1000 }; near(bearingCapacity(c).qu, Math.PI + 2, 1e-9); near(bearingCapacity({ ...c, method: 'Terzaghi' }).qu, 5.712, 1e-3); near(bearingCapacity({ ...o, H: 0, method: 'Terzaghi' }).Nq, 22.46, 0.001); expect(bearingCapacity({ ...o, zw: 0 }).qu).toBeLessThan(bearingCapacity({ ...o, zw: 99 }).qu * 0.6); expect(() => bearingCapacity({ ...o, method: 'Terzaghi' })).toThrow(/inclined/); });
});
describe('settlement', () => {
  it('half-space: 1.122 at the center of a square and 0.561 at a corner; a layer settles less and tends to the half-space', () => { near(4 * steinbrenner(0.5, 0.5, Infinity, 0.3) / 2, 1.122, 0.001); near(steinbrenner(1, 1, Infinity, 0.3), 0.561, 0.001); near(steinbrenner(1, 2, 1e5, 0.3), steinbrenner(1, 2, Infinity, 0.3), 1e-4); expect(steinbrenner(1, 1, 2, 0.3)).toBeLessThan(0.45); const s = settlement(100, 2, 2, Infinity, 10000, 0.3); near(s.center, 100 * 2 * 0.91 / 10000 * 1.122, 0.001); near(s.corner / s.center, 0.5, 1e-9); });
  it('the layer formula is the integral of the strains of Boussinesq under the corner', () => {
    // w(0) − w(H) of a point load on a half-space, times πE/(1 − ν²): 1/r − H²/(2(1 − ν)R³) − 1/R, integrated over the rectangle.
    const nu = 0.3, H = 1.7, B = 1, L = 2, n = 400; let I = 0; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const x = B * ((i + 0.5) / n) ** 2, y = L * ((j + 0.5) / n) ** 2, dA = 2 * B * (i + 0.5) / n / n * 2 * L * (j + 0.5) / n / n, r = Math.hypot(x, y), R = Math.hypot(r, H); I += dA / (2 * Math.PI) * (2 / r - H * H / R ** 3 / (1 - nu) - 2 / R); } near(I, steinbrenner(B, L, H, nu), 0.01); });
});
