/** Base plates against AISC Design Guide 1, 2nd edition, Examples 4.1, 4.6 and 4.7 (read from a text copy of the guide), and equilibrium. */
import { describe, it, expect } from 'vitest';
import { basePlate, BaseInput } from '../src/design/conn-base';
import { readRod } from '../src/design/anchors';
import { findShape } from '../src/design/shapes';
const near = (x: number, y: number, tol = 0.005) => expect(Math.abs(x / y - 1), `${x} and ${y}`).toBeLessThan(tol);
const base: BaseInput = { shape: findShape('W12x96')!, N: 22, B: 20, t: 1.75, Fy: 36, fc: 3, N2: 22, B2: 20, P: 700, M: 0, Vn: 0, Vb: 0, weak: false, rod: readRod('1-1/8 in F1554-36'), nB: 3, nN: 2, eN: 1.5, eB: 1.5, mu: 0, w: 0.3125, FEXX: 70, hef: 0, con: { lambda: 1, cracked: false, suppl: false, ha: 40, psiCV: 1 }, grout: false, welded: false, seismic: false, method: 'LRFD' };
const get = (o: BaseInput, n: string) => basePlate(o).limits.find(q => q.name.startsWith(n))!;

describe('base plate', () => {
  it('Guide 1, Example 4.1: concentric load without confinement', () => { const r = basePlate(base); near(get(base, 'Bearing').strength, 729, 0.002); near(r.m, 4.97, 0.002); near(r.n, 5.12, 0.002); near(r.tReq, 1.60, 0.005); expect(r.kind).toBe('concentric'); });
  it('Guide 1, Example 4.6: small moment', () => { const o = { ...base, N: 19, B: 19, N2: 19, B2: 19, fc: 4, P: 376, M: 940 }, r = basePlate(o); expect(r.kind).toBe('small'); near(r.e, 2.5); near(r.ecrit, 5.02, 0.003); near(r.Y, 14); near(r.fp, 1.41, 0.005); near(r.tReq, 1.39, 0.02); expect(r.T).toBe(0); });
  it('Guide 1, Example 4.7: large moment; a plate of 19 in. is too small', () => {
    const o = { ...base, N: 20, B: 20, N2: 20, B2: 20, fc: 4, P: 376, M: 3600, t: 2 }, r = basePlate(o); expect(r.kind).toBe('large'); near(r.Y, 12.606, 0.001);   // the text copy of the guide reads 12.0 in. and 156 kip, which do not balance the moment of 3600 kip-in (3448); 12.6 in. and 181 kip do, see below
    near(r.T, 181.3, 0.001); near(r.tReq, 1.90, 0.01); near(r.t1, r.T / 3, 1e-9);
    // Equilibrium: vertical force and moment about the center of the plate.
    near(r.fp * 20 * r.Y - r.T, 376, 1e-9); near(r.fp * 20 * r.Y * (10 - r.Y / 2) + r.T * r.f, 3600, 1e-9);
    const s = get({ ...o, N: 19, B: 19, N2: 19, B2: 19 }, 'Size of the plate'); expect(s.ok).toBe(false); near(s.demand, 315, 0.01); near(s.strength, 306, 0.01);
  });
  it('uplift, with and without moment, balances; the confinement is limited to 2; ASD uses 1/2.31', () => {
    const u = basePlate({ ...base, P: -40 }); near(u.t1, 40 / 6, 1e-9); const v = basePlate({ ...base, P: -40, M: 200 }); expect(v.Y).toBe(0); near(v.t1 * 3, 20 + 200 / (2 * v.f), 1e-9); const w = basePlate({ ...base, P: -40, M: 2000 }); near(w.T - w.fp * 20 * w.Y, 40, 1e-9); near(w.fp * 20 * w.Y * (11 - w.Y / 2) + w.T * w.f, 2000, 1e-9);
    near(basePlate({ ...base, N2: 100, B2: 100 }).fpmax, 2 * 0.65 * 0.85 * 3, 1e-9); near(basePlate({ ...base, N2: 33, B2: 100 }).fpmax, 1.5 * 0.65 * 0.85 * 3, 1e-9); near(basePlate({ ...base, method: 'ASD', P: 400 }).fpmax, 0.85 * 3 / 2.31, 1e-9);
  });
  it('shear: friction or anchors, never both; anchors of the footing are checked when hef is given', () => {
    expect(get({ ...base, Vn: 60, mu: 0.4 }, 'Shear by friction').ok).toBe(true); const r = basePlate({ ...base, P: 50, Vn: 60, mu: 0.4 }); expect(r.limits.some(l => l.name.startsWith('Shear by friction'))).toBe(false); expect(r.notes.join()).toMatch(/not added/); near(get({ ...base, P: 50, Vn: 60 }, 'Steel of a rod in shear').demand, 10, 1e-9);
    const a = basePlate({ ...base, N2: 60, B2: 60, hef: 18, P: 100, M: 2400, Vn: 20 }); expect(a.anchors!.t.filter(q => q > 0).length).toBe(3); near(a.anchors!.t.reduce((x, y) => x + y, 0), a.T, 1e-9); expect(a.limits.some(l => l.name === 'Tension with shear')).toBe(true);
    expect(() => basePlate({ ...base, rod: null, P: 50, M: 2000 })).toThrow(/anchor rods/); expect(() => basePlate({ ...base, N: 10 })).toThrow(/smaller than the column/); for (const n of ['HSS8x8x3/8', 'Pipe8STD']) expect(basePlate({ ...base, shape: findShape(n)!, N: 16, B: 16, N2: 30, B2: 30, P: 100, M: 300 }).tReq).toBeGreaterThan(0); expect(basePlate({ ...base, weak: true, P: 100, M: 900 }).tReq).toBeGreaterThan(0);
  });
});
