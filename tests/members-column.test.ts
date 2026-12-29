import { describe, it, expect } from 'vitest';
import { ColumnSection, strengthAt, neutralAxis, capacity, rectBars, ringBars, axialLimits, magnify, columnShear, blockArea, strengthSurface, interactionCurve, checkSection, phiOf, beta1Of, inertias } from '../src/design/column';

const near = (got: number, ref: number, tol = 1e-3) => expect(Math.abs(got - ref) / Math.abs(ref), `computed ${got}, reference ${ref}`).toBeLessThanOrEqual(tol);
const K = 1000, KFT = 12000;
/** Independent check: the section cut into many small cells, each with the stress of the Whitney block or none, and the bars from the plane of strain. */
function cells(s: ColumnSection, theta: number, c: number, n = 1500): [number, number, number] {
  const ny = Math.cos(theta), nz = Math.sin(theta), a = c * (s.fc <= 4000 ? 0.85 : s.fc >= 8000 ? 0.65 : 0.85 - (s.fc - 4000) * 0.00005), B = s.shape === 'circle' ? s.h : s.b, H = s.h, top = s.shape === 'circle' ? H / 2 : B / 2 * Math.abs(ny) + H / 2 * Math.abs(nz), dA = (B / n) * (H / n); let P = 0, My = 0, Mz = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const y = -B / 2 + (i + 0.5) * B / n, z = -H / 2 + (j + 0.5) * H / n; if (s.shape === 'circle' && y * y + z * z > H * H / 4) continue; if (top - y * ny - z * nz <= a) { P += dA; My += dA * z; Mz += dA * y; } }
  P *= 0.85 * s.fc; My *= 0.85 * s.fc; Mz *= 0.85 * s.fc;
  for (const b of s.bars) { const x = c - top + b.y * ny + b.z * nz, e = 0.003 * x / c; let f = 29e6 * e; if (f > s.fy) f = s.fy; if (f < -s.fy) f = -s.fy; if (c - x <= a) f -= 0.85 * s.fc; P += f * b.A; My += f * b.A * b.z; Mz += f * b.A * b.y; }
  return [P, My, Mz];
}

describe('published interaction points', () => {
  // StructurePoint, "Interaction Diagram - Tied Reinforced Concrete Column Design Strength (ACI 318-19)": 16 x 16 in., 8 No. 9 in two layers, f'c = 5000 psi, fy = 60 ksi.
  const tied: ColumnSection = { shape: 'rect', b: 16, h: 16, bars: rectBars(16, 16, 4, 2, 1, 2.5), fc: 5000, fy: 60000 }, up = Math.PI / 2;
  it('tied column', () => {
    const l = axialLimits(tied); near(l.Po, 1534.0 * K); near(l.phiPmax, 797.7 * K); near(l.phiPt, 432 * K);
    for (const [c, Pn, Mn, phi] of [[13.5, 957.4, 261.33, 0.65], [10.04, 649.1, 338.54, 0.65], [7.99, 416.8, 385.81, 0.65], [5.02, 190.7, 318.61, 0.9]]) { const p = strengthAt(tied, up, c); near(p.Pn, Pn * K, 2e-3); near(p.My, Mn * KFT, 2e-3); near(p.phi, phi, 5e-3); expect(Math.abs(p.Mz)).toBeLessThan(1); }
    const b = neutralAxis(tied, up, 0); near(b.c, 3.25, 2e-3); near(b.phi * b.My, 213.91 * KFT, 1e-3);
  });
  it('circular column with spirals (20 in., 8 No. 10)', () => {
    // StructurePoint, "Interaction Diagram - Circular Spiral Reinforced Concrete Column (ACI 318-19)": bar centers 2.635 in. from the edge.
    const s: ColumnSection = { shape: 'circle', b: 0, h: 20, bars: ringBars(20, 8, 1.27, 2.635), fc: 5000, fy: 60000, spiral: true }, l = axialLimits(s); near(0.75 * l.Po, 1426.2 * K); near(l.phiPmax, 1212.3 * K);
    for (const [c, fP, fM] of [[17.365, 984.48, 208.16], [12.911, 642.2, 281.43], [10.276, 389.2, 305.8], [6.458, 26.55, 295.31]]) { const p = strengthAt(s, up, c); expect(Math.abs(p.phi * p.Pn / K - fP)).toBeLessThan(1.5); near(p.phi * p.My, fM * KFT, 2e-3); }
  });
  it('biaxial: square column with the neutral axis at 30 degrees, round column at 50 degrees', () => {
    // StructurePoint, "Biaxial Bending Interaction Diagrams for Square Reinforced Concrete Column Design (ACI 318-19)": 16 x 16 in., 8 No. 8 at 5.6 in., f'c = 4000 psi, c = 12.66 in.
    const s: ColumnSection = { shape: 'rect', b: 16, h: 16, bars: rectBars(16, 16, 3, 3, 0.79, 2.4), fc: 4000, fy: 60000 }, p = strengthAt(s, Math.PI / 3, 12.66); near(p.Pn, 485.54 * K, 1e-3); near(p.My, 197.11 * KFT, 1e-3); near(p.Mz, 95.56 * KFT, 1e-3); near(p.phi, 0.65, 1e-9);
    const q = capacity(s, p.phi * p.Pn, p.phi * p.My, p.phi * p.Mz); near(q.ratio, 1, 1e-8); near(q.point.c, 12.66, 1e-6);
    // "... for Spiral Reinforced Circular Concrete Column Design": 16 in., 6 No. 6 at 5.25 in., c = 10.05 in., compression side 50 degrees from the axis
    // through bar 1. (Its table lists the bar arms under the other axis than the concrete arms; the printed totals pair them as here.)
    const r: ColumnSection = { shape: 'circle', b: 0, h: 16, bars: [0, 60, 120, 180, 240, 300].map(a => ({ y: 5.25 * Math.cos(a * Math.PI / 180), z: 5.25 * Math.sin(a * Math.PI / 180), A: 0.44 })), fc: 5000, fy: 60000, spiral: true }, th = 50 * Math.PI / 180, g = strengthAt(r, th, 10.05);
    near(g.Pn, 470.19 * K); near(4250 * blockArea(r, th, 8 - 0.8 * 10.05)[0], 430.04 * K); near(g.My, 110.87 * KFT); near(g.Mz, 93.51 * KFT); near(g.phi, 0.75, 1e-9);
  });
});

/** Reproducible random numbers. */
const random = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const sample = (r: () => number): ColumnSection => { const circle = r() < 0.4, h = 12 + 24 * r(), b = 12 + 24 * r(), fc = 3000 + 6000 * r(), n = 3 + Math.floor(4 * r()); return { shape: circle ? 'circle' : 'rect', b, h, bars: circle ? ringBars(h, 2 * n, 0.6 + r(), 2.5) : rectBars(b, h, 2 + Math.floor(3 * r()), 2 + Math.floor(3 * r()), 0.6 + r(), 2.5), fc, fy: 60000, spiral: circle }; };

describe('strain compatibility against independent integration and closed forms', () => {
  it('inclined neutral axes: force and moments equal those of a section cut into a million cells', () => {
    const r = random(11); for (let i = 0; i < 12; i++) { const s = sample(r), th = 2 * Math.PI * r(), c = s.h * (0.15 + 1.2 * r()), p = strengthAt(s, th, c), [P, My, Mz] = cells(s, th, c, 1000), scale = 0.85 * s.fc * s.h ** 2; expect(Math.abs(p.Pn - P) / scale).toBeLessThan(2e-3); expect(Math.abs(p.My - My) / (scale * s.h)).toBeLessThan(1e-3); expect(Math.abs(p.Mz - Mz) / (scale * s.h)).toBeLessThan(1e-3); }
  });
  it('circular segment: area and centroid by the closed formulas, for the smaller and the larger part', () => {
    const s: ColumnSection = { shape: 'circle', b: 0, h: 20, bars: [], fc: 5000, fy: 60000 }; for (const a of [0.5, 5, 10, 13.9, 19.9]) { const t = 10 - a, al = Math.acos(t / 10), A = 100 * (al - Math.sin(2 * al) / 2), y = 2 * 10 * Math.sin(al) ** 3 / (3 * (al - Math.sin(al) * Math.cos(al))), [B, Q] = blockArea(s, Math.PI / 2, t); near(B, A, 1e-12); near(Q / B, y, 1e-12); }
    expect(blockArea(s, 0.3, 11)).toEqual([0, 0, 0]); near(blockArea(s, 0.3, -11)[0], Math.PI * 100, 1e-12);
  });
  it('rectangular section with two layers: balanced point, pure compression and pure bending by hand', () => {
    // b = 14, h = 20 in., 3 No. 9 (3.00 in²) at 2.5 in. from each face, f'c = 4000 psi, fy = 60 ksi: d = 17.5 in.
    const s: ColumnSection = { shape: 'rect', b: 14, h: 20, bars: rectBars(14, 20, 3, 2, 1, 2.5), fc: 4000, fy: 60000 }, ey = 60 / 29000, cb = 0.003 / (0.003 + ey) * 17.5, ab = 0.85 * cb, fs = Math.min(60, 29000 * 0.003 * (cb - 2.5) / cb), Cc = 3.4 * ab * 14, Cs = 3 * (fs - 3.4), Pb = Cc + Cs - 180, Mb = Cc * (10 - ab / 2) + (Cs + 180) * 7.5, p = strengthAt(s, Math.PI / 2, cb);
    near(p.Pn / K, Pb, 1e-9); near(p.My / K, Mb, 1e-9); near(p.epsT, ey, 1e-9); expect(p.phi).toBeCloseTo(0.65, 9); near(axialLimits(s).Po / K, 3.4 * (280 - 6) + 60 * 6, 1e-12);
    // Pure bending: 0.85 f'c β1 c b + As' (0.003 Es (c − d')/c − 0.85 f'c) = As fy, a quadratic in c (the block covers the top bars).
    const A = 3.4 * 0.85 * 14, B = 3 * 87 - 10.2 - 180, C = -3 * 87 * 2.5, c = (-B + Math.sqrt(B * B - 4 * A * C)) / (2 * A), q = neutralAxis(s, Math.PI / 2, 0); expect(0.85 * c).toBeGreaterThan(2.5); near(q.c, c, 1e-9); near(q.My / K, A * c * (10 - 0.425 * c) + (3 * 87 * (c - 2.5) / c - 10.2) * 7.5 + 180 * 7.5, 1e-9);
  });
  it('strength reduction factor and β1 at their limits', () => { const ey = 60000 / 29e6; expect(phiOf(ey, ey, false)).toBe(0.65); expect(phiOf(ey, ey, true)).toBe(0.75); expect(phiOf(ey + 0.003, ey, false)).toBe(0.9); near(phiOf(ey + 0.0015, ey, false), 0.775, 1e-9); expect(beta1Of(4000)).toBe(0.85); near(beta1Of(5000), 0.8, 1e-12); expect(beta1Of(8000)).toBeCloseTo(0.65, 12); expect(beta1Of(12000)).toBe(0.65); });
});
describe('demand over capacity', () => {
  it('a point of the design surface has ratio 1, half of it 0.5, for random sections, directions and depths', () => {
    // Where the edge of the stress block passes a bar, the concrete that the bar displaces comes or goes at once and the strength jumps a little, so
    // two neutral axes can fit the same direction there. One of the two is found: up to 0.6 % apart, for a few percent of the points.
    const r = random(5); let n = 0, jump = 0; for (let i = 0; i < 100; i++) { const s = sample(r), p = strengthAt(s, 2 * Math.PI * r(), s.h * (0.12 + 1.1 * r())), f = p.phi, cap = axialLimits(s).phiPmax; if (f * p.Pn > cap || Math.hypot(p.My, p.Mz) < 1) continue; const q = capacity(s, f * p.Pn, f * p.My, f * p.Mz).ratio; n++; if (Math.abs(q - 1) > 1e-6) jump++; near(q, 1, 6e-3); near(capacity(s, 0.5 * f * p.Pn, 0.5 * f * p.My, 0.5 * f * p.Mz).ratio, 0.5 * q, 1e-6); } expect(n).toBeGreaterThan(80); expect(jump / n).toBeLessThan(0.05);
  });
  it('agrees with a brute-force search over all neutral axes', () => {
    const r = random(23); for (let i = 0; i < 6; i++) {
      const s = sample(r), Pu = (0.9 * r() - 0.15) * axialLimits(s).Po * 0.6, a = 2 * Math.PI * r(), Mu = 0.12 * 0.85 * s.fc * s.h ** 3 * (0.3 + r()), q = capacity(s, Pu, Mu * Math.sin(a), Mu * Math.cos(a)); expect(q.capped).toBe(false);
      // The strength point nearest in direction to the demand, on a grid of neutral axes that is refined twice around the best one.
      const u = [Pu * s.h, Mu * Math.sin(a), Mu * Math.cos(a)], L = Math.hypot(...u); let t = [Math.PI, Math.PI / 4], w = [Math.PI, Math.PI / 4], ratio = 0; for (let pass = 0; pass < 4; pass++) { let best = Infinity, at = t; for (let j = -60; j <= 60; j++) for (let k = -60; k <= 60; k++) { const th = t[0] + w[0] * j / 60, z = t[1] + w[1] * k / 60; if (z <= 0 || z >= Math.PI / 2) continue; const p = strengthAt(s, th, s.h * Math.tan(z)), x = [p.Pn * s.h * p.phi, p.My * p.phi, p.Mz * p.phi], W = Math.hypot(...x), c = 1 - (x[0] * u[0] + x[1] * u[1] + x[2] * u[2]) / (W * L); if (c < best) { best = c; ratio = L / W; at = [th, z]; } } t = at; w = [w[0] / 15, w[1] / 15]; }
      near(q.ratio, ratio, 2e-3);
    }
  });
  it('symmetric sections: signs of the moments do not matter, and a round column with many bars is the same in every direction', () => {
    const s: ColumnSection = { shape: 'rect', b: 14, h: 22, bars: rectBars(14, 22, 3, 4, 0.79, 2.5), fc: 5000, fy: 60000 }, b = capacity(s, 2e5, 1.5e6, 6e5).ratio; for (const [x, y] of [[-1, 1], [1, -1], [-1, -1]]) near(capacity(s, 2e5, 1.5e6 * x, 6e5 * y).ratio, b, 1e-9);
    const c: ColumnSection = { shape: 'circle', b: 0, h: 24, bars: ringBars(24, 24, 0.44, 2.5), fc: 5000, fy: 60000, spiral: true }, o = capacity(c, 3e5, 2e6, 0).ratio; for (const a of [0.2, 0.7, 1.9, 3.3]) near(capacity(c, 3e5, 2e6 * Math.cos(a), 2e6 * Math.sin(a)).ratio, o, 2e-3);
  });
  it('biaxial moments: never less than either moment alone, and above the straight line between the axes', () => { const s: ColumnSection = { shape: 'rect', b: 16, h: 24, bars: rectBars(16, 24, 3, 4, 1, 2.5), fc: 4000, fy: 60000 }; for (const P of [0, 2e5, 5e5]) { const My = 2e6, Mz = 1e6, a = capacity(s, P, My, 0).ratio, b = capacity(s, P, 0, Mz).ratio, c = capacity(s, P, My, Mz).ratio; expect(c).toBeGreaterThanOrEqual(Math.max(a, b)); expect(c).toBeLessThan(a + b); } });
  it('axial force alone, tension, zero demand and the cap of φPn,max', () => { const s: ColumnSection = { shape: 'rect', b: 16, h: 16, bars: rectBars(16, 16, 4, 2, 1, 2.5), fc: 5000, fy: 60000 }; expect(capacity(s, 0, 0, 0).ratio).toBe(0); near(capacity(s, 797.7e3, 0, 0).ratio, 1, 1e-3); near(capacity(s, -216e3, 0, 0).ratio, 0.5, 1e-9); const q = capacity(s, 780e3, 1e5, 0); expect(q.capped).toBe(true); near(q.ratio, 780 / 797.7, 1e-3); expect(capacity(s, -432e3, 1e5, 0).ratio).toBeGreaterThan(1); });
  it('bars that are not symmetric: the sign of the moment matters, and equilibrium with an eccentric layout still holds', () => { const s: ColumnSection = { shape: 'rect', b: 14, h: 20, bars: [...rectBars(14, 20, 3, 2, 0.31, 2.5), { y: -3, z: -7.5, A: 1.5 }, { y: 3, z: -7.5, A: 1.5 }], fc: 4000, fy: 60000 }, up = capacity(s, 5e4, 1.5e6, 0), dn = capacity(s, 5e4, -1.5e6, 0); expect(dn.ratio).toBeGreaterThan(1.8 * up.ratio); expect(Math.abs(up.phiMz / up.phiMy)).toBeLessThan(1e-6); const l = capacity(s, 5e4, 1e6, 7e5); near(l.phiMz / l.phiMy, 0.7, 1e-6); });
  it('the quick estimate used to find the governing station is never more than 1 % below the exact ratio', () => { const r = random(3); for (let i = 0; i < 6; i++) { const s = sample(r), f = strengthSurface(s), P = axialLimits(s).Po; for (let j = 0; j < 25; j++) { const Pu = (r() - 0.2) * 0.6 * P, M = 0.3 * r() * s.fc * s.h ** 3 * 0.3, a = 7 * r(), q = f(Pu, M * Math.sin(a), M * Math.cos(a)) / capacity(s, Pu, M * Math.sin(a), M * Math.cos(a)).ratio; expect(q).toBeGreaterThan(0.99); expect(q).toBeLessThan(1.05); } } });
  it('the interaction curve runs from pure compression to pure tension', () => { const s: ColumnSection = { shape: 'rect', b: 16, h: 16, bars: rectBars(16, 16, 3, 3, 0.79, 2.5), fc: 4000, fy: 60000 }, c = interactionCurve(s, Math.PI / 2, 40), l = axialLimits(s); near(c[0].Pn, l.Po, 1e-3); near(c[40].Pn, -60000 * l.Ast, 1e-3); for (let i = 1; i < c.length; i++) expect(c[i].Pn).toBeLessThanOrEqual(c[i - 1].Pn + 1); });
});
describe('slenderness and shear', () => {
  const s: ColumnSection = { shape: 'rect', b: 14, h: 18, bars: rectBars(14, 18, 3, 3, 0.79, 2.5), fc: 4000, fy: 60000 };
  it('limits: 34 + 12 M1/M2 up to 40, no effect for short columns, minimum moment, instability', () => {
    const f = (o: any) => magnify(s, 'y', { lu: 200, k: 1, Pu: 3e5, M1: -1e6, M2: 1e6, ...o }); expect(f({}).limit).toBe(22); expect(f({ M1: 1e6 }).limit).toBe(40); expect(f({ M1: 0 }).limit).toBe(34); expect(f({ transverse: true, M1: 1e6 }).limit).toBe(22); expect(f({ lu: 60 }).delta).toBe(1); expect(f({ lu: 60 }).Mc).toBe(1e6); near(f({}).r, Math.sqrt(18 ** 2 / 12), 1e-12);
    const z = f({ M1: 0, M2: 0 }); near(z.M2min, 3e5 * (0.6 + 0.54), 1e-12); near(z.Mc, z.delta * z.M2min, 1e-12); expect(z.Cm).toBe(1); expect(f({ lu: 900 }).tooSlender).toBe(true); expect(f({ lu: 900 }).delta).toBe(Infinity); expect(f({ Pu: -1e5, lu: 900 }).slender).toBe(false);
  });
  it('the magnifier is on the safe side of the exact elastic beam-column with the same stiffness, and close to it for equal end moments', () => { const { Ise } = inertias(s, 'y'); near(Ise, 6 * 0.79 * 6.5 ** 2, 1e-12); for (const P of [5e4, 1e5, 2e5]) { const m = magnify(s, 'y', { lu: 240, k: 1, Pu: P, M1: -2e6, M2: 2e6 }), kL = 240 * Math.sqrt(P / m.EI), exact = 1 / Math.cos(kL / 2); expect(m.delta).toBeGreaterThan(exact * 0.99); expect(m.delta).toBeLessThan(exact * 1.35); } });
  it('shear by Table 22.5.5.1 written out: with and without minimum ties, compression helps and tension hurts', () => {
    // d to the centroid of the bars in the tension half: 3 bars at −6.5 in. and none between, so 15.5 in.; ρw from the same 3 bars.
    const d = 15.5, rho = 3 * 0.79 / (14 * d), Ag = 14 * 18, rf = Math.sqrt(4000), v = (N: number, Av: number, sp = 8) => columnShear(s, 'z', { Vu: 2e4, Nu: N, Av, s: sp, fyt: 60000 });
    const a = v(1e5, 0.33); near(a.d, d, 1e-12); near(a.Vc, Math.max(2 * rf, 8 * Math.cbrt(rho) * rf) * 14 * d + 1e5 / (6 * Ag) * 14 * d, 1e-12); near(a.Vs, 0.33 * 60000 * d / 8, 1e-12); near(a.ratio, 2e4 / (0.75 * (a.Vc + a.Vs)), 1e-12);
    const b = v(1e5, 0); near(b.Vc, (8 * Math.sqrt(2 / (1 + d / 10)) * Math.cbrt(rho) * rf + 1e5 / (6 * Ag)) * 14 * d, 1e-12); expect(b.Vs).toBe(0); expect(v(-1e5, 0.33).Vc).toBeLessThan(v(0, 0.33).Vc); expect(v(-9e5, 0).Vc).toBe(0); near(v(5e6, 0.33).Vc, 5 * rf * 14 * d, 1e-12); expect(v(0, 5).Vs).toBeCloseTo(8 * rf * 14 * d, 6);
    const c = columnShear({ shape: 'circle', b: 0, h: 20, bars: ringBars(20, 8, 1, 2.5), fc: 4000, fy: 60000 }, 'z', { Vu: 1, Nu: 0, Av: 0.22, s: 4, fyt: 60000 }); expect(c.d).toBe(16); expect(c.bw).toBe(20);
  });
  it('refuses impossible sections', () => { expect(() => rectBars(16, 16, 1, 2, 1, 2.5)).toThrow(/corner/); expect(() => rectBars(16, 16, 3, 3, 1, 9)).toThrow(/cover/); expect(() => ringBars(20, 3, 1, 2)).toThrow(/at least 4/); expect(() => checkSection({ ...s, fc: 25 })).toThrow(/2500 psi/); expect(() => checkSection({ ...s, bars: [] })).toThrow(/bars/); expect(() => checkSection({ ...s, bars: [{ y: 0, z: 9.5, A: 1 }] })).toThrow(/outside/); });
});
