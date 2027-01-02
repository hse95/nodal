/**
 * Findings of an independent test of the foundation components, each with a calculation by hand or a source: signs of the shear, the load inside of a critical section, sections that
 * do not exist, sizes that pass all of their checks, and the bearing capacity after Brinch Hansen (1970). Kip, inches, ksi unless named otherwise.
 */
import { describe, it, expect } from 'vitest';
import { run } from './component-kit';
import { punching, punchingIf, PunchInput } from '../src/design/punching';
import { bearingCapacity, BearingInput } from '../src/design/soil';
import { plainShear } from '../src/design/footing';

const near = (x: number, y: number, tol = 1e-3, what = '') => expect(Math.abs(x / y - 1), `${what} ${x} and ${y}`).toBeLessThan(tol), I = Infinity, root = Math.sqrt(4000) / 1000;
const SLAB = { 'Column X': 16, 'Column Y': 16, Slab: 7, Depth: 5.75, fc: 4, V: [0] }, FOOT = { fc: 4, fy: 60, Cover: 3, Bearing: 4000, Bar: '#6', 'Column X': 24, 'Column Y': 24, 'Soil Depth': 1 };
const P0: PunchInput = { cx: 16, cy: 24, round: false, d: 32.5, h: 36, fc: 3, lambda: 1, left: 0, right: I, bottom: I, top: I, V: 480, Mx: 0, My: 0, load: 0, openings: [], size: false, reinf: null };

describe('punching shear: signs and the load inside', () => {
  it('an upward force counts as much as a downward one, and the face is named', async () => { const a = await run('found.punching', { ...SLAB, V: [60] }), b = await run('found.punching', { ...SLAB, V: [-60] }), by = 60 / (87 * 5.75) / (0.75 * 4 * root); near(by, 0.632); near(a.out('Ratio'), by); near(b.out('Ratio'), by); expect(b.msg).toMatch(/other face of the slab/); expect(a.msg).toBe(''); });
  it('edge column: the largest size of the stress governs, at the inner side or at the free edge', async () => {
    // Section by hand: b1 = 18.875, b2 = 21.75, d = 5.75; centroid, J and γv of 8.4.4.2.
    const d = 5.75, b1 = 18.875, b2 = 21.75, bo = 2 * b1 + b2, c1 = b1 * b1 / bo, J = 2 * (d * b1 ** 3 / 12 + b1 * d ** 3 / 12 + b1 * d * (b1 / 2 - c1) ** 2) + b2 * d * c1 ** 2, g = 1 - 1 / (1 + 2 / 3 * Math.sqrt(b1 / b2)), M = 37.8 * 12, xc = b1 - c1 - 8, fvc = 0.75 * 4 * root;
    const r = await run('found.punching', { ...SLAB, V: [5], My: [37.8 + 5 * xc / 12], 'Edge Left': 0 }), free = 5 / (bo * d) - g * M * (b1 - c1) / J; expect(free).toBeLessThan(0); near(r.out('Ratio'), -free / fvc, 2e-3); near(r.out('Ratio'), 0.76, 5e-3); near(r.out('vu'), -free, 2e-3);
    const p = await run('found.punching', { ...SLAB, My: [80], 'Edge Left': 0 }), m = await run('found.punching', { ...SLAB, My: [-80], 'Edge Left': 0 }); near(p.out('Ratio'), m.out('Ratio'), 1e-9); near(p.out('Ratio'), g * 960 * (b1 - c1) / J / fvc, 2e-3); near(p.out('Ratio'), 1.77, 3e-3);
  });
  it('a load on the slab inside of the section acts at its own center: 579.2 kip ft and 191.7 psi', () => {
    const q = 1200 / (25 * 12 + 4) / 96, b1 = 16 + 16.25, b2 = 24 + 32.5, bo = 2 * b1 + b2, c1 = b1 * b1 / bo, M = Math.abs(480 * (b1 - c1 - 8) - q * b1 * b2 * (b1 / 2 - c1)), r = punching({ ...P0, load: q }); near(M / 12, 579.17, 1e-3); near(Math.abs(r.My), M, 1e-9); near(r.V, 480 - q * b1 * b2, 1e-9); near(r.vu, 0.19172, 2e-3);
    // The same with the pressure given as in Spread Footing.
    const s = punching({ ...P0, under: (x0, x1, y0, y1) => { const F = q * (x1 - x0) * (y1 - y0); return { F, My: F * (x0 + x1) / 2, Mx: F * (y0 + y1) / 2 }; } }); near(r.vu, s.vu, 1e-12);
  });
  it('the center of the area inside the outer section of studs, with its cut corners, by summing small squares', () => {
    const r = punching({ ...P0, cx: 16, cy: 16, d: 5.75, h: 7, V: 40, load: 0.001, reinf: { kind: 'studs', Av: 1, fyt: 50, s0: 2, s: 2.5, n: 5 } }), o = r.outer!.per; expect(o.open).toEqual(['left']); const a = r.outer!.a, n = 800, w = 16 + a, h = 16 + 2 * a; let A = 0, X = 0; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const x = -8 + w * (i + 0.5) / n, y = -h / 2 + h * (j + 0.5) / n; if (Math.max(0, x - 8) + Math.max(0, Math.abs(y) - 8) > a) continue; A++; X += x; } near(o.area, A * w * h / n / n, 2e-3); near(o.ax, X / A, 3e-3); expect(Math.abs(o.ay)).toBeLessThan(1e-9);
  });
  it('no section at d/2 between two near edges: refused for a slab, in words', async () => { expect(punchingIf({ ...P0, left: 5, right: 5 })).toBeNull(); const r = await run('found.punching', { ...SLAB, V: [20], 'Edge Left': 1, 'Edge Right': 1 }); expect(r.refused).toBe(true); expect(r.msg).toMatch(/two opposite sides.*one-way shear/); });
});

describe('spread footing', () => {
  it('without a section for two-way shear the other checks go on', async () => { const r = await run('found.footing', { ...FOOT, L: 4, B: 4, Thickness: 30, P: [40] }); expect(r.refused).toBe(false); expect(r.row('Two-way (punching) shear: not applicable').info).toBe(true); expect(r.row('Bearing of the soil').demand).toBeGreaterThan(0); });
  it('a size that is found passes every check, also the development of its bars, and is found again when it is given', async () => {
    for (const P of [20, 30, 60]) { const c = { ...FOOT, P: [P] }, r = await run('found.footing', c); expect(r.ok, r.msg).toBe(true); expect(r.rows.every(q => q.info || q.result === 'OK')).toBe(true); const q = await run('found.footing', { ...c, L: r.out('L'), B: r.out('B'), Thickness: r.out('Thickness') }); near(q.out('Ratio'), r.out('Ratio'), 1e-9); const less = await run('found.footing', { ...c, L: r.out('L') - 0.25, B: r.out('B') - 0.25, Thickness: r.out('Thickness') }); expect(less.ok).toBe(false); }
  });
  it('uplift: shears have a size, and the strength is that of plain concrete, because there is no steel at the top', async () => {
    const r = await run('found.footing', { ...FOOT, 'Column X': 16, 'Column Y': 16, L: 10, B: 10, Thickness: 24, 'Soil Depth': 6, Soil: 110, P: [-60], Kind: [1], 'Weight Factor': [0.9], Dowels: '4 #6' }), dx = 24 - 3 - 0.375, d = 24 - 3 - 0.75, w = 60 / 120 / 120;
    near(r.row('One-way shear along x').demand, w * 120 * (60 - 8 - dx), 5e-3); near(r.row('One-way shear along x').strength, 0.6 * 4 / 3 * root * 120 * dx, 2e-3); const b = 16 + d; near(r.row('Two-way').demand, (60 - w * b * b) / (4 * b * d), 5e-3); near(r.row('Two-way').strength, 0.6 * 2 * 4 / 3 * root, 3e-3); near(r.row('Bending with tension at the top').demand, w * 120 * 52 ** 2 / 2 / 12, 2e-3); near(r.row('Bending with tension at the top').strength, 0.6 * 5 * root * 120 * 22 ** 2 / 6 / 12, 2e-3); expect(r.row('Development of the dowels in tension').strength).toBeGreaterThan(0);
    expect(plainShear(4, 1, 1)).toBeCloseTo(8 / 3 * root, 12); expect(plainShear(4, 1, 4)).toBeCloseTo(2 * root, 12);
  });
  it('40 footings with moments and shears about both axes: what is found passes', async () => { let s = 11; const rnd = (a: number, b: number) => { s = (s * 16807) % 2147483647; return a + (b - a) * s / 2147483647; }; for (let i = 0; i < 40; i++) { const r = await run('found.footing', { ...FOOT, Bearing: rnd(1500, 8000), 'Column X': Math.round(rnd(10, 36)), 'Column Y': Math.round(rnd(10, 36)), P: [rnd(5, 500)], Mx: [rnd(-120, 120)], My: [rnd(-120, 120)], Vx: [rnd(-20, 20)], Vy: [rnd(-20, 20)], Aspect: i % 3 ? 1 : 1.5 }); expect(r.ok, `${i} ${r.msg}`).toBe(true); } });
});

describe('retaining wall', () => {
  it('a heel that the soil pushes up has no steel there: plain concrete, by hand', async () => {
    // A heavy stem of 4 ft beside a heel of 1 ft: the pressure under the heel is more than its weight. Kip and ft for one foot of wall.
    const r = await run('found.wall', { Height: 4, 'Stem Top': 48, 'Stem Bottom': 48, Toe: 0, Heel: 1, Base: 12, Density: 80, Phi: 45, Surcharge: 0, 'Front Soil': 0, Bearing: 4000, fc: 4, fy: 60, 'Stem Bars': '#5 at 10 in', 'Heel Bars': '#5 at 10 in' }), g = 2400 * 9.80665 / 157087.463846246, W = [4 * 4 * g, 5 * g, 4 * 0.08], x = [2, 2.5, 4.5], D = W[0] + W[1] + W[2], MD = W[0] * x[0] + W[1] * x[1] + W[2] * x[2], Mo = 1.6 * Math.tan(Math.PI / 8) ** 2 * 0.08 * 25 / 2 * 5 / 3;
    const M = Math.max(...[1.2, 0.9].map(k => { const N = k * D, e = 2.5 - (k * MD - Mo) / N, q = (s: number) => N / 5 * (1 + 12 * e / 25 * (2.5 - s)), w = k * (g + 0.32); return (q(4) - w) / 2 + (q(5) - q(4)) / 3; })); expect(M).toBeGreaterThan(0); near(r.row('Bending of the heel the other way').demand, M, 0.02); near(r.row('Bending of the heel the other way').strength, 0.6 * 5 * root * 100 / 6, 2e-3);
  });
});

describe('bearing capacity after Brinch Hansen (1970)', () => {
  const k: BearingInput = { c: 20, phi: 36 * Math.PI / 180, gD: 18, gB: 18, gsat: 20, gw: 9.81, zw: I, B: 1.8, L: 1.8, D: 1.8, eB: 0.25, eL: 0.2, V: 1800, H: 0, along: 'B', method: 'Hansen', depth: true };
  it('sq has sin φ: 1.546 and 5050 kPa for a square footing with two eccentricities (kN, m; after Bowles)', () => { const r = bearingCapacity(k); near(r.s[1], 1 + 1.3 / 1.4 * Math.sin(k.phi), 1e-12); near(r.s[1], 1.5458, 1e-4); near(r.qu, 5050.2, 5e-3); near(bearingCapacity({ ...k, method: 'HansenEM' }).s[1], 1 + 1.3 / 1.4 * Math.tan(k.phi), 1e-12); near(bearingCapacity({ ...k, method: 'Vesic' }).s[1], 1 + 1.3 / 1.4 * Math.tan(k.phi), 1e-12); });
  it('φ = 0: the factors are added, 5.14 su (1 + sc + dc − ic) + q', () => {
    const o = { ...k, phi: 0, c: 19.2, gD: 17.5, B: 1.05, L: 1.05, D: 1.5, eB: 0, eL: 0, V: 100 }, dc = 0.4 * Math.atan(1.5 / 1.05), q = 17.5 * 1.5; near(bearingCapacity(o).qu, (Math.PI + 2) * 19.2 * (1 + 0.2 + dc) + q, 1e-12); near(bearingCapacity(o).qu, 182.57, 1e-3); near(bearingCapacity({ ...o, method: 'HansenEM' }).qu, (Math.PI + 2) * 19.2 * 1.2 * (1 + dc) + q, 1e-12);
    const ic = 0.5 - 0.5 * Math.sqrt(1 - 10 / (1.05 ** 2 * 19.2)); near(bearingCapacity({ ...o, H: 10 }).qu, (Math.PI + 2) * 19.2 * (1 + 0.2 * (1 - ic) + dc - ic) + q, 1e-12); near(bearingCapacity({ ...o, depth: false }).qu, (Math.PI + 2) * 19.2 * 1.2 + q, 1e-12); expect(() => bearingCapacity({ ...o, H: 25 })).toThrow(/horizontal load/);
  });
  it('the component names the method and says how the allowable pressure is defined', async () => { const c = { Phi: 0, Cohesion: 400, B: 5, L: 5, D: 3, V: 20 }, r = await run('found.capacity', { ...c, Method: 1 }), e = await run('found.capacity', { ...c, Method: 4 }); expect(r.t!.title).toMatch(/Hansen \(1970\)/); expect(e.t!.title).toMatch(/EM 1110-1-1905/); expect(r.out('Ultimate')).toBeLessThan(e.out('Ultimate')); expect(r.t!.calc!.given.find(q => q[0] === 'Allowable pressure')![1]).toMatch(/^gross/); expect(r.t!.calc!.steps[0].lines.join()).toMatch(/Net it is/); near(r.out('Allowable'), (r.out('Ultimate') - 1800 * 0.0624279606 * 3) / 3 + 1800 * 0.0624279606 * 3, 1e-6); });
});
