/** Two-way shear against StructurePoint and Dlubal examples (ACI 318 and 421.1R) and the formulas of the commentary. */
import { describe, it, expect } from 'vitest';
import { punching, PunchInput, sizeFactor } from '../src/design/punching';
const near = (x: number, y: number, tol = 0.005) => expect(Math.abs(x / y - 1), `${x} and ${y}`).toBeLessThan(tol), I = Infinity;
const base: PunchInput = { cx: 16, cy: 16, round: false, d: 5.75, h: 7, fc: 4, lambda: 1, left: I, right: I, bottom: I, top: I, V: 75.91, Mx: 0, My: 11.52 * 12, load: 0, openings: [], size: false, reinf: null };

describe('punching shear', () => {
  it('StructurePoint, "The role of gamma f": interior and edge column', () => {
    const a = punching(base); near(a.per.bo, 87); near(a.per.Jy, 40131, 1e-4); near(a.per.gy, 0.4, 1e-9); near(a.vuv, 0.1517); near(a.vx, 0.0150); near(a.vu, 0.1667); near(a.phi * a.vc, 0.1897);
    const e = punching({ ...base, left: 0, V: 36.03, My: 69.32 * 12 }); expect(e.per.open).toEqual(['left']); near(e.per.bo, 59.5); near(e.per.Jy, 14110, 1e-3); near(e.per.gy, 0.383, 1e-3); near(e.per.b1 - e.per.xc - 16 / 2, 5.99, 0.001); near(e.vuv, 0.1053); near(e.vu, 0.2119); expect(e.alphaS).toBe(30);
  });
  it('StructurePoint, round column: equivalent square of 30.12 in.', () => { const r = punching({ ...base, cx: 34, cy: 34, round: true, d: 10.3, h: 12, fc: 5, V: 354.04, My: 0, load: 0.986 / 144 }); near(r.per.bo, 161.7); near(r.vu, 0.2059); near(r.phi * r.vc, 0.2121); near(r.ratio, 0.97); });
  it('Dlubal 9972 (ACI 421.1R, Example 2): headed studs, inner and outer section', () => {
    const o = { ...base, cx: 12, cy: 20, d: 5.625, V: 110, My: 600 }, a = punching(o); near(a.per.bo, 86.5); near(a.per.Jy, 28000, 0.005); near(a.per.gy, 0.356, 0.002); near(a.vu, 0.294, 0.005); expect(a.ratio).toBeGreaterThan(1);
    const s = punching({ ...o, reinf: { kind: 'studs', Av: 1.1, fyt: 51, s0: 2.25, s: 2.75, n: 10 } }); near(s.vc, 0.19, 0.002); near(s.vs, 1.1 * 51 / (86.5 * 2.75), 1e-9); expect(s.ratio).toBeLessThan(1); near(s.outer!.a, 29.8, 0.003); near(s.outer!.vu / 0.75, 0.125, 0.04); near(s.outer!.vc, 0.126, 0.005); expect(s.fails).toEqual([]);
  });
  it('Dlubal 9962 (edge column, metric): J of the section and the stress', () => { const mm = 1 / 25.4, r = punching({ ...base, cx: 600 * mm, cy: 400 * mm, d: 210 * mm, h: 250 * mm, left: 100 * mm, V: 1, My: 0 }); near(r.per.bo / mm, 2220); near(r.per.Jy / mm ** 4, 3.453e10, 0.001); near(r.per.gy, 0.434, 0.002); near((r.per.b1 - (600 * mm / 2 + 100 * mm) - r.per.xc) / mm, 292, 0.002); });
  it('size effect, long columns, corners and openings', () => {
    near(sizeFactor(30), Math.sqrt(0.5), 1e-12); expect(sizeFactor(9)).toBe(1); near(punching({ ...base, d: 20, h: 24, size: true }).vc, 4 * Math.sqrt(2 / 3) * Math.sqrt(4000) / 1000, 1e-9); near(punching({ ...base, cy: 64 }).vc, 3 * Math.sqrt(4000) / 1000, 1e-9);
    const c = punching({ ...base, left: 0, bottom: 0, My: 0 }); expect(c.alphaS).toBe(20); near(c.per.bo, 2 * (16 + 5.75 / 2), 1e-9); near(c.per.Jx, c.per.Jy, 1e-12); expect(c.vu).toBeGreaterThan(c.vuv);
    const w = punching({ ...base, My: 0, openings: [{ x: 20, y: 0, w: 8, h: 8 }] }), t = 2 * (16 / 2 + 5.75 / 2) * 4 / 16; near(w.per.cut, t, 0.02); near(w.per.bo, 87 - t, 0.005); expect(w.vu).toBeGreaterThan(punching({ ...base, My: 0 }).vu); expect(punching({ ...base, openings: [{ x: 60, y: 0, w: 8, h: 8 }] }).per.cut).toBe(0);
    // A column far from every edge is not changed by it, and an edge at 1 in. from the perimeter opens it.
    expect(punching({ ...base, left: 200 }).per.open).toEqual([]); expect(punching({ ...base, left: 4, My: 0 }).per.open).toEqual(['left']);
  });
});
