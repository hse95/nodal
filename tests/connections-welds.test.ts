/** Fillet welds and weld groups against AISC examples, a published spreadsheet and closed forms. */
import { describe, it, expect } from 'vitest';
import { elasticWeld, filletStrength, lengthFactor, maxFillet, minFillet, pattern, readLines, weldCenter, weldProps } from '../src/design/conn-welds';
const near = (x: number, y: number, tol = 0.005) => expect(Math.abs(x / y - 1), `${x} and ${y}`).toBeLessThan(tol);

describe('fillet welds', () => {
  it('AISC examples J.1 and J.2 (v16.0): length factor and directional strength', () => {
    near(filletStrength(3 / 16, 70), 5.57); near(lengthFactor(27, 3 / 16), 0.912, 1e-9); near(0.75 * lengthFactor(27, 3 / 16) * filletStrength(3 / 16, 70) * 54, 206); near(filletStrength(5 / 16, 70, Math.PI / 3), 13.0); near(filletStrength(5 / 16, 70, Math.PI / 2) / filletStrength(5 / 16, 70), 1.5, 1e-9);
    expect([0.25, 0.375, 0.6, 1].map(minFillet)).toEqual([0.125, 0.1875, 0.25, 0.3125]); expect(maxFillet(0.1875)).toBe(0.1875); expect(maxFillet(0.5)).toBe(0.4375);
  });
  it('a C-shaped group with an inclined load: a published spreadsheet (docs.google.com/spreadsheets/d/1mERCS0Ox1mBiwGvuVq9D5JJpXBzIYUw0; w = 1/4 in., ASD)', () => {
    const s = pattern(2, 10, 5).map(q => ({ a: { x: q.a.x, y: q.a.y - 5 }, b: { x: q.b.x, y: q.b.y - 5 } })), g = weldProps(s); near(g.Ix, 333.333, 1e-5); near(g.Iy, 52.083, 1e-4); expect(g.cx).toBeCloseTo(1.25, 9);
    const a = -150 * Math.PI / 180, L = { Px: Math.cos(a), Py: Math.sin(a), M: 5 * Math.sin(a) }, r = filletStrength(0.25, 70) / 2; near(r, 3.712, 1e-3);
    near(weldCenter(s, L).C * r, 70.58, 0.01); near(r / elasticWeld(s, L).f, 41.07, 0.001);
  });
  it('concentric loads: 1.0 along, 1.5 across, and nearly 0.85 and 1.5 together (J2-10b)', () => {
    near(weldCenter(pattern(1, 10, 4), { Px: 0, Py: 1, M: 0 }).C, 20, 0.002); near(weldCenter(pattern(1, 10, 4), { Px: 1, Py: 0, M: 0 }).C, 30, 0.002);
    const both = weldCenter(pattern(2, 10, 5), { Px: 0, Py: 1, M: 0 }); expect(both.C).toBeGreaterThan(0.8 * 10 + 1.45 * 10); expect(both.C).toBeLessThan(0.95 * 10 + 1.5 * 10);
  });
  it('the forces of the pieces balance the load, and finer pieces do not change the result', () => {
    for (const k of [0, 1, 2, 3, 4, 5, 6]) { const s = pattern(k, 12, 6, 0.4, 0.6), L = { Px: 0.3, Py: -1, M: 7 }, r = weldCenter(s, L), P = Math.hypot(0.3, 1); expect(r.f.reduce((t, q) => t + q.x, 0) * P).toBeCloseTo(0.3, 6); expect(r.f.reduce((t, q) => t + q.y, 0) * P).toBeCloseTo(-1, 6); expect(r.f.reduce((t, q, i) => t + r.pts[i].x * q.y - r.pts[i].y * q.x, 0) * P).toBeCloseTo(7, 6); near(weldCenter(s, L, 160).C, r.C, 0.003); }
  });
  it('out of the plane: a vertical line with a moment has M·6/L² at its end', () => { const q = elasticWeld(pattern(0, 10, 0), { Px: 0, Py: 0, M: 0 }, { T: 5, Mx: 50, My: 0 }); near(q.f, 5 / 10 + 50 * 6 / 100, 1e-9); expect(() => elasticWeld(pattern(0, 10, 0), { Px: 0, Py: 0, M: 0 }, { T: 0, Mx: 0, My: 1 })).toThrow(); near(weldProps(readLines(['0, 0 to 0, 200'], 1 / 25.4)).L, 200 / 25.4, 1e-9); });
});
