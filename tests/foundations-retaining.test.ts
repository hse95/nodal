/** Cantilever retaining walls against the StructurePoint example (ACI 318-19) and a course example of Kansas State University (CE 437/537), and equilibrium. */
import { describe, it, expect } from 'vitest';
import { coulomb, rankine, retainingWall, strip, WallInput } from '../src/design/retaining';
const near = (x: number, y: number, tol = 0.005) => expect(Math.abs(x / y - 1), `${x} and ${y}`).toBeLessThan(tol), D = Math.PI / 180, PCF = 1e-3 / 1728, bar = (name: string, db: number, Ab: number, s: number) => ({ name, db, Ab, s });
/** CE 437/537: H = 18 ft in all, stem 15 in, base 16 in with a toe of 3 ft and a heel of 7.5 ft; fill 100 pcf, 32°; surcharge 400 psf. */
const ksu: WallInput = { H: 200, tTop: 15, tBot: 15, toe: 36, heel: 90, tf: 16, key: 0, g: 100 * PCF, phi: 32 * D, beta: 0, q: 0.4 / 144, coulomb: false, delta: 0, front: 0, passive: false, mu: Math.tan(32 * D), qa: 5 / 144, gc: 150 * PCF, fc: 3, fy: 60, lambda: 1, cover: 2, coverF: 3, stem: bar('#8', 1, 0.79, 6), toeBars: bar('#4', 0.5, 0.2, 8), heelBars: bar('#8', 1, 0.79, 8), size: true, FSo: 2, FSs: 1.5, lfH: 1.6 };
const get = (o: WallInput, n: string) => { const r = retainingWall(o), l = r.limits.find(x => x.name.startsWith(n)); if (!l) throw new Error(`${n}: ${r.limits.map(x => x.name).join(' | ')}`); return l; };

describe('retaining wall', () => {
  it('coefficients of earth pressure', () => { near(rankine(30 * D, 0), 1 / 3, 1e-12); near(rankine(30 * D, 20 * D), 0.4142, 0.001); near(coulomb(30 * D, 0, 0), 1 / 3, 1e-12); near(coulomb(30 * D, 0, 20 * D), 0.2973, 0.002); expect(() => rankine(30 * D, 31 * D)).toThrow(/steeper/); });
  it('Kansas State example: stability, pressure, stem', () => {
    const r = retainingWall(ksu); near(r.Mo, 50.2, 0.015);   // the example rounds Ka to 0.31 and takes a stem of 13.5 in. in its weight
    near(r.Mr, 124.2, 0.01); near(get(ksu, 'Overturning').strength, 2.47, 0.02); near(r.B, 141, 1e-9); near(get(ksu, 'Sliding').strength, 17.69 * 0.62 / 7.25, 0.035);
    const p = strip(11.75, 17.69, (124.2 - 50.2) / 17.69)!; near(p.q1, 2.80, 0.01); near(r.stemMu, 65.9, 0.012);
  });
  it('StructurePoint example: pressure on 15 ft with 400 psf, moment 45.7 at the stem', () => {
    const o = { ...ksu, H: 13.5 * 12, tTop: 8, tBot: 16, toe: 45, heel: 56, tf: 18, g: 120 * PCF, phi: 30 * D, fc: 4.5, stem: bar('#7', 0.875, 0.6, 8), front: 24 }, r = retainingWall(o); near((r.Pa + r.Ps) * 12, 6.49, 0.003); near(r.Mo, 37.46, 0.003); near(r.stemMu, 45.7, 0.002); near(get(o, 'Bending of the stem').demand, 45.7, 0.002); near(r.As[0] * 12, 0.78, 0.01); const z = 13.5 - 13.5625 / 12; near(get(o, 'Shear of the stem').demand * 12, 1.6 * (0.04 * z * z / 2 + 0.4 / 3 * z), 1e-6);   // at d above the base; the example has 8.27 kip closer to the base, and 8.70 at it
  });
  it('the pressure balances the loads; slope and wall friction add a vertical part', () => {
    for (const o of [ksu, { ...ksu, beta: 15 * D }, { ...ksu, coulomb: true, delta: 20 * D }, { ...ksu, heel: 50 }, { ...ksu, q: 0 }]) { const r = retainingWall(o), L = Math.abs(r.len), N = (r.q1 + r.q2) / 2 * L, x = L === r.B ? r.B / 2 - (r.q1 - r.q2) * r.B / (6 * (r.q1 + r.q2)) : L / 3; near(N, r.N, 1e-9); near(x, r.xr, 1e-9); }
    const a = retainingWall({ ...ksu, beta: 15 * D }); near(a.Hp, 216 + 90 * Math.tan(15 * D), 1e-9); expect(a.ang).toBeCloseTo(15 * D, 12); expect(retainingWall({ ...ksu, heel: 12 }).fails.join()).toMatch(/overturns|outside/); expect(get({ ...ksu, passive: true, front: 24 }, 'Sliding').strength).toBeGreaterThan(get({ ...ksu, front: 24 }, 'Sliding').strength);
  });
  it('toe and heel by hand under 1.2D + 1.6H', () => {
    const r = retainingWall({ ...ksu, q: 0 }), W = { s: 200 * 15, b: 141 * 16, e: 90 * 200 }, k = 150 * PCF, g = 100 * PCF, N = 1.2 * (k * (W.s + W.b) + g * W.e), M = 1.2 * (k * (W.s * 43.5 + W.b * 70.5) + g * W.e * 96) - 1.6 * r.Mo, p = strip(141, N, M / N)!, q = (s: number) => p.len === 141 ? p.q1 + (p.q2 - p.q1) * s / 141 : p.q1 * Math.max(0, 1 - s / p.len); let t = 0; for (let i = 0; i < 2000; i++) { const s = 36 * (i + 0.5) / 2000; t += (q(s) - 1.2 * k * 16) * (36 - s) * 36 / 2000; } expect(r.toeMu).toBeGreaterThanOrEqual(t * 0.999); expect(r.heelMu).toBeLessThan((1.2 * (g * 200 + k * 16)) * 90 * 90 / 2); expect(r.heelMu).toBeGreaterThan(0);
  });
});
