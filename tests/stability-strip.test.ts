/** Finite strip buckling of sections (src/stability/strip.ts) against plate theory, against the thin-walled beam, and for what its curve and its names say. */
import { describe, it, expect } from 'vitest';
import { stripBuckling, stripsOf, stressField, signature, modeKind, StripModel } from '../src/stability/strip';
import { solveMember, readHold } from '../src/stability/member';
import { plateProperties, platesBox, platesCold, platesI, platesL, platesT, Plates } from '../src/stability/thinwall';

const E = 203e9, nu = 0.3, pi = Math.PI, near = (a: number, b: number, tol: number, what = '') => expect(Math.abs(a / b - 1), `${what} ${a} and ${b}`).toBeLessThan(tol);
const b = 1, t = 0.01, plate: Plates = { nodes: [[0, 0], [b, 0]], plates: [{ i: 0, j: 1, t }] }, se = pi ** 2 * E / (12 * (1 - nu * nu)) * (t / b) ** 2;
/** Coefficient k of a flat plate whose long edges are held: 1 and 2 are [deflection, rotation] at y = 0 and y = b. */
const k = (m: StripModel, edges: [boolean, boolean, boolean, boolean], s: (y: number) => number, a: number) => { const held = m.nodes.map((_, i) => 4 * i); [0, 1].forEach(i => { if (edges[2 * i]) held.push(4 * i + 2); if (edges[2 * i + 1]) held.push(4 * i + 3); }); return stripBuckling(m, E, nu, s, a, 1, held)[0].factor / se; };
/** Least k over the half-wavelength, by golden section between lo and hi. */
const least = (f: (a: number) => number, lo: number, hi: number) => { const g = (Math.sqrt(5) - 1) / 2; for (let i = 0; i < 40; i++) { const x = hi - g * (hi - lo), y = lo + g * (hi - lo); if (f(x) < f(y)) hi = y; else lo = x; } return f((lo + hi) / 2); };

describe('flat plates', () => {
  const m = stripsOf(plate, 4);
  it('coefficients of plate theory (Timoshenko and Gere 1961, chapter 9; Allen and Bulson 1980)', () => {
    const one = () => 1, bend = (y: number) => 1 - 2 * y / b;
    for (const a of [0.5, 0.8, 1, 1.7]) near(k(m, [true, false, true, false], one, a), (a + 1 / a) ** 2, 5e-5, `simply supported, a/b = ${a}`);
    near(least(a => k(m, [true, true, true, true], one, a), 0.4, 1), 6.97, 1e-3, 'clamped'); near(least(a => k(m, [true, true, true, false], one, a), 0.5, 1.2), 5.41, 2e-3, 'clamped and simply supported'); near(least(a => k(m, [true, true, false, false], one, a), 1, 3), 1.28, 3e-3, 'clamped and free');
    near(k(m, [true, false, false, false], one, 30), 0.425, 5e-3, 'simply supported and free, long'); near(least(a => k(m, [true, false, true, false], bend, a), 0.4, 1), 23.88, 5e-4, 'bending'); near(least(a => k(m, [true, true, true, true], bend, a), 0.3, 0.8), 39.6, 3e-3, 'bending, clamped');
  });
  it('converges from above with the number of strips', () => { const q = [1, 2, 4, 8].map(n => k(stripsOf(plate, n), [true, false, true, false], y => 1 - 2 * y / b, 2 / 3)); for (let i = 1; i < 4; i++) expect(q[i]).toBeLessThan(q[i - 1]); near(q[1], q[3], 5e-3); near(q[2], q[3], 3e-4); });
});
describe('sections', () => {
  it('a square tube buckles like four simply supported plates, k = 4; an equal angle and a cruciform flange like a plate with one free edge', () => {
    const p = plateProperties(platesBox(0.101, 0.101, 0.001)), g = signature(p.plates!, E, nu, () => 1); near(g.minima[0].factor / (pi ** 2 * E / (12 * 0.91) * 1e-4), 4, 1e-3); near(g.minima[0].a, 0.1, 5e-3); expect(g.minima[0].kind).toBe('local');
    const l = plateProperties(platesL(0.1005, 0.1005, 0.001)), a = 0.5; near(stripBuckling(stripsOf(l.plates!), E, nu, () => 1, a)[0].factor / (pi ** 2 * E / (12 * 0.91) * 1e-4), 0.425 + (0.1 / a) ** 2, 0.01);
  });
  it('long half-waves agree with the thin-walled beam: compression and bending of six sections', () => {
    for (const [name, p] of [['lipped channel', platesCold('C', 0.2, 0.075, 0.02, 0.0025)], ['channel', platesCold('C', 0.15, 0.06, 0, 0.004)], ['Z', platesCold('Z', 0.2, 0.07, 0.02, 0.0025)], ['hat', platesCold('hat', 0.1, 0.1, 0.03, 0.003)], ['unequal I', platesI(0.3, 0.15, 0.01, 0.1, 0.01, 0.008)], ['tee', platesT(0.15, 0.15, 0.006, 0.008)]] as [string, Plates][]) {
      const s = plateProperties(p), L = 6, m = stripsOf(s.plates!), G = E / (2 * (1 + nu)); for (const [N, My] of [[1, 0], [0, 1], [0, -1]]) { const beam = solveMember({ E, G, s, L, holds: [0, L].map(x => ({ x, kind: 'support' as const, ...readHold('fork', '') })), lines: [], points: [], breaks: [], state: () => ({ N: -N, My, Mz: 0, T: 0 }) }).modes[0].factor, q = stripBuckling(m, E, nu, stressField(s, N, My, 0), L)[0]; near(q.factor, beam, 0.03, `${name}, N ${N}, My ${My}`); expect(modeKind(m, q.d), name).toBe('global'); }
    }
  });
  it('names local and distortional buckling of a lipped channel, and a wider lip raises the distortional factor', () => {
    const run = (lip: number) => { const s = plateProperties(platesCold('C', 0.2, 0.075, lip, 0.002)); return signature(s.plates!, E, nu, stressField(s, 0, 1, 0)); }, g = run(0.02), kinds = g.minima.map(m => m.kind); expect(kinds).toEqual(['local', 'distortional']); expect(g.minima[0].a).toBeLessThan(0.15); expect(g.minima[1].a).toBeGreaterThan(0.4); const w = run(0.03); expect(w.minima.find(m => m.kind === 'distortional')!.factor).toBeGreaterThan(1.2 * g.minima[1].factor);
    for (const m of g.minima) for (const a of [0.97, 1.03]) expect(stripBuckling(g.model, E, nu, stressField(plateProperties(platesCold('C', 0.2, 0.075, 0.02, 0.002)), 0, 1, 0), m.a * a)[0].factor).toBeGreaterThanOrEqual(m.factor);
  });
  it('the stress field carries the given forces, also in unsymmetric sections', () => { const s = plateProperties(platesCold('Z', 0.2, 0.07, 0.02, 0.002)), f = stressField(s, 3, 2, -1); let N = 0, My = 0, Mz = 0; s.plates!.plates.forEach(q => { const A = s.plates!.nodes[q.i], B = s.plates!.nodes[q.j], L = Math.hypot(A[0] - B[0], A[1] - B[1]); for (let i = 0; i < 4000; i++) { const r = (i + 0.5) / 4000, y = A[0] + r * (B[0] - A[0]), z = A[1] + r * (B[1] - A[1]), d = f(y, z) * q.t * L / 4000; N += d; My += d * z; Mz += d * y; } }); near(N, 3, 1e-5); near(My, 2, 1e-4); near(Mz, -1, 1e-3); });
  it('refuses several cells and plates that do not meet', () => { expect(() => plateProperties({ nodes: [[0, 0], [1, 0], [1, 1], [0, 1], [2, 0], [2, 1]], plates: [[0, 1], [1, 2], [2, 3], [3, 0], [1, 4], [4, 5], [5, 2]].map(([i, j]) => ({ i, j, t: 0.01 })) })).toThrow(/more than one cell/); expect(() => plateProperties({ nodes: [[0, 0], [1, 0], [3, 0], [4, 0]], plates: [{ i: 0, j: 1, t: 0.01 }, { i: 2, j: 3, t: 0.01 }] })).toThrow(/not all connected/); });
});
