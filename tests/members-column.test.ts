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
describe('debug', () => { it('perf', () => { const s: ColumnSection = { shape: 'rect', b: 20, h: 30, bars: rectBars(20, 30, 4, 5, 1, 2.5), fc: 5000, fy: 60000 }; const t = performance.now(); let w = 0; const f = strengthSurface(s); let mx = 0, mn = 9; for (let i = 0; i < 200; i++) { const a = i * 0.7, P = 1.2e6 * Math.sin(i * 1.3), M = 6e6 * (0.05 + Math.abs(Math.cos(i * 1.3))); const c = capacity(s, P, M * Math.sin(a), M * Math.cos(a)); w = Math.max(w, Math.abs(Math.atan2(c.phiMy, c.phiMz) - Math.atan2(M * Math.sin(a), M * Math.cos(a))) % (2 * Math.PI - 1e-9)); const q = f(P, M * Math.sin(a), M * Math.cos(a)) / c.ratio; mx = Math.max(mx, q); mn = Math.min(mn, q); } console.log('ms per', (performance.now() - t) / 200, w, mn, mx, cells(s, 0.7, 12).map((x, i) => x / [strengthAt(s, 0.7, 12).Pn, strengthAt(s, 0.7, 12).My, strengthAt(s, 0.7, 12).Mz][i])); void magnify; void columnShear; void blockArea; void interactionCurve; void checkSection; void phiOf; void beta1Of; void inertias; }); });
