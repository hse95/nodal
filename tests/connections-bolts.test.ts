/** Bolts and bolt groups against the AISC design examples and published solutions of the instantaneous center method. */
import { describe, it, expect } from 'vitest';
import { boltCenter, boltShear, elasticForces, holeSize, P2, prying, readBolt, slipFactors, slipStrength, tensionWithShear } from '../src/design/conn-bolts';

const grid = (n: number, m: number, s: number, g: number): P2[] => Array.from({ length: n * m }, (_, i) => ({ x: (i % m) * g, y: Math.floor(i / m) * s }));
const near = (x: number, y: number, tol = 0.005) => expect(Math.abs(x / y - 1), `${x} and ${y}`).toBeLessThan(tol);

describe('bolts', () => {
  it('reads sizes, grades and threads, and refuses what it does not know', () => {
    const a = readBolt('3/4 in A325-N'); expect([a.d, a.Fnt, a.Fnv, a.Tb]).toEqual([0.75, 90, 54, 28]); expect(readBolt('1-1/8 A490-X').Fnv).toBe(84); expect(readBolt('7/8" F1852-X').Fnv).toBe(68);
    const m = readBolt('M20 A325-N'); near(m.d * 25.4, 20, 1e-9); near(m.Fnv * 6.894757, 372, 1e-6); near(m.Tb * 4.448222, 142, 1e-6); near(readBolt('M24 10.9-X').Fnv * 6.894757, 579, 1e-6);
    near(holeSize(m, 'LSL').l * 25.4, 50, 1e-9); expect(holeSize(a, 'STD').w).toBe(13 / 16); expect(holeSize(readBolt('1 in A325-N'), 'STD').w).toBe(1.125); expect(holeSize(readBolt('7/8 A325-N'), 'SSL').l).toBe(1.125);
    for (const t of ['', '3/4', '0.7 in A325-N', 'M18 A325-N', '3/4 in A999']) expect(() => readBolt(t)).toThrow();
  });
  it('AISC examples J.3, J.4 and J.5 (v16.0): tension with shear, and slip', () => {
    const b = readBolt('3/4 in A325-N'); near(tensionWithShear(b, 8 / b.Ab, 'LRFD'), 76.8, 0.002); near(0.75 * tensionWithShear(b, 8 / b.Ab, 'LRFD') * b.Ab, 25.5); near(tensionWithShear(b, 5.33 / b.Ab, 'ASD') * b.Ab / 2, 17.0);
    near(slipStrength(b, 0.3, 2), 19.0); near(slipStrength(b, 0.3, 2) / slipFactors('STD', false).omega, 12.7); near(slipFactors('LSL', true).phi * slipStrength(b, 0.3, 2), 13.3); near(0.75 * boltShear(b), 17.9);
  });
  it('instantaneous center: published coefficients', () => {
    const C = (p: P2[], e: number, a = 0) => { const L = { Px: Math.sin(a), Py: -Math.cos(a), M: 0 }; return boltCenter(p, { ...L, M: -e * Math.cos(a) }).C; };
    near(C(grid(3, 1, 3, 0), 4), 1.40, 0.006);                 // Brandt 1982, Example 1
    near(C(grid(4, 1, 3, 0), 1.5), 3.54, 0.006);               // AISC II.A-18 (v16.0)
    near(C(grid(4, 1, 3, 0), 2.5), 3.07, 0.003);               // AISC II.A-20
    near(C(grid(6, 2, 3, 5.5), 16), 3.55, 0.003);              // AISC II.A-24
    near(C(grid(2, 2, 3, 3), 4), 1.668, 0.005);                // four bolts, SkyCiv documentation
    // Maple Flow example: load at 75° from the horizontal with a horizontal eccentricity of 2 in.
    const t = 75 * Math.PI / 180; near(boltCenter(grid(3, 2, 3, 3), { Px: Math.cos(t), Py: Math.sin(t), M: 2 * Math.sin(t) }).C, 4.467, 0.001);
  });
  it('the forces balance the load for any direction, and the strength does not depend on the axes', () => {
    const p = [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 0, y: 3 }, { x: 0, y: 6 }, { x: 4, y: 7 }], cx = 7 / 5, cy = 16 / 5;
    for (const [Px, Py, M] of [[1, 2, 15], [-3, 1, -4], [0, -5, 2], [0, 0, 7], [0, 0, -7], [4, 0, 0.01]]) for (const f of [elasticForces(p, { Px, Py, M }), boltCenter(p, { Px, Py, M }).f.map(q => { const k = Math.hypot(Px, Py) || Math.abs(M); return { x: q.x * k, y: q.y * k }; })]) { expect(f.reduce((s, q) => s + q.x, 0)).toBeCloseTo(Px, 6); expect(f.reduce((s, q) => s + q.y, 0)).toBeCloseTo(Py, 6); expect(f.reduce((s, q, i) => s + (p[i].x - cx) * q.y - (p[i].y - cy) * q.x, 0)).toBeCloseTo(M, 6); }
    const a = boltCenter(p, { Px: 1, Py: 2, M: 15 }).C, t = 0.7, r = p.map(q => ({ x: q.x * Math.cos(t) - q.y * Math.sin(t) + 5, y: q.x * Math.sin(t) + q.y * Math.cos(t) - 9 })); near(boltCenter(r, { Px: Math.cos(t) - 2 * Math.sin(t), Py: Math.sin(t) + 2 * Math.cos(t), M: 15 }).C, a, 1e-7);
    expect(boltCenter(p, { Px: 0, Py: 1, M: 0 }).C).toBe(5); expect(() => boltCenter([{ x: 0, y: 0 }], { Px: 0, Py: 1, M: 1 })).toThrow(/One bolt/);
  });
  it('prying: the strength reached at the demand is consistent with the thickness that it needs', () => {
    const b = readBolt('3/4 in A325-N'), B = 29.8, o = { b: 1.75, a: 1.5, p: 3, Fu: 65, B }; for (const t of [0.3, 0.5, 0.7, 0.9, 1.2]) { const q = prying(b, 13 / 16, { ...o, t, T: 1 }, 'LRFD'), r = prying(b, 13 / 16, { ...o, t, T: q.Tavail }, 'LRFD'); if (q.Tavail < 0.999 * B) near(r.treq, t, 0.001); expect(q.Tavail).toBeLessThanOrEqual(B + 1e-9); expect(r.q + q.Tavail).toBeLessThanOrEqual(B * 1.0001); }
  });
});
