/** Bar slip that grows with the bar stress: the slip of a bar, the law on cyclic paths, the joint of a fiber element, and the component. */
import { describe, expect, it } from 'vitest';
import '../src/components';
import { v } from '../src/geom/vec';
import { beam, pointLoad, support } from '../src/fe/parts';
import { buildModel, material, secRect } from '../src/fe/model';
import type { UniaxialMaterial } from '../src/fe/model';
import { nearestNode } from '../src/fe/post';
import { JOINT_DEPTH, barSlip, rectFibers } from '../src/fe/fiber';
import { UniaxialPoint, checkUniaxial } from '../src/fe/uniaxial';
import { runAnalysis } from '../src/fe/analysis';
import { EXPERIMENTS, setupOf } from '../src/experiments/runner';

type Slip = Extract<UniaxialMaterial, { t: 'slip' }>;
const E = 200e9, fy = 446e6, fc = 46.5e6, db = 0.016, steel: UniaxialMaterial = { t: 'rebar', E, fy, fu: 702e6, esh: 0.0097, Esh: 8391e6, esu: 0.153 };
const at = (m: Slip, x: number) => { const p = new UniaxialPoint(m); p.trial(x); return p.stress; };

describe('slip of a bar', () => {
  it('by uniform bond is εs fs db/(8 √fc) up to yield, and grows with twice that length after it', () => {
    const m = barSlip('bond', steel, db, fc) as Slip, ub = Math.sqrt(46.5), sy = (446 / 200000) * 446 * 16 / (8 * ub); checkUniaxial(m);
    expect(m.y * JOINT_DEPTH * 1000).toBeCloseTo(sy, 10); for (const r of [0.3, 0.5, 1]) expect(at(m, sy * r * r / 1000 / JOINT_DEPTH) / 1e6).toBeCloseTo(446 * r, 6);
    const p = new UniaxialPoint(steel), i = 20, s = m.x[i] * JOINT_DEPTH * 1000, e = 0.0097 + (0.153 - 0.0097) * ((i - 10) / 24) ** 2; p.trial(e);
    expect(m.f[i]).toBeCloseTo(p.stress, 3); expect(s).toBeCloseTo(sy + (e + 446 / 200000) * (p.stress / 1e6 - 446) * 16 / (4 * ub), 8);
    expect(at(m, 100) / 1e6).toBeCloseTo(702, 1);
  });
  it('by the fit to pull-out tests has the published slips at yield and at the strength', () => {
    const m = barSlip('fit', steel, db, fc) as Slip, sy = 2.54 * (16 / 8437 * 446 / Math.sqrt(46.5) * 1.8) ** 2.5 + 0.34; checkUniaxial(m);
    expect(m.y * JOINT_DEPTH * 1000).toBeCloseTo(sy, 10); expect(m.x[m.x.length - 1] / m.y).toBeCloseTo(35, 9); expect(m.f[m.f.length - 1]).toBeCloseTo(702e6, 0); expect(at(m, m.y / 2)).toBeCloseTo(fy / 2, 0);
  });
  it('needs a steel law with a yield stress', () => expect(() => barSlip('bond', { t: 'elastic', E }, db, fc)).toThrow(/yield stress/));
});

describe('the law on cyclic paths', () => {
  const m = barSlip('bond', steel, db, fc) as Slip, walk = (path: number[], n = 400) => { const p = new UniaxialPoint(m), out: [number, number, number][] = []; let x = 0; for (const t of path) { const a = x * m.y; for (let i = 1; i <= n; i++) { const e = a + (t * m.y - a) * i / n; p.trial(e); p.commit(); out.push([e / m.y, p.stress / fy, p.tangent]); } x = t; } return out; };
  it('unloads with 2 fy/sy, then goes straight to the largest slip so far, and does so again in each cycle', () => {
    const r = walk([6, 0, -6, 6]), n = 400, peak = r[n - 1][1], zero = 6 - peak / 2; // slope 2 in units of fy and sy
    const near = (k: number, x: number) => r.slice(k * n, (k + 1) * n).reduce((a, b) => (Math.abs(b[0] - x) < Math.abs(a[0] - x) ? b : a));
    expect(near(1, zero + 0.2)[1]).toBeCloseTo(2 * (near(1, zero + 0.2)[0] - zero), 9);
    // Compression has not been loaded: the line aims at yield there.
    const q = near(1, 1); expect(q[1]).toBeCloseTo(-(zero - q[0]) / (zero + 1), 9); expect(near(2, -6)[1]).toBeCloseTo(-peak, 9);
    const back = -zero, z = near(3, 2); expect(z[1]).toBeCloseTo(peak * (z[0] - back) / (6 - back), 9); expect(near(3, 6)[1]).toBeCloseTo(peak, 9);
  });
  it('has no jumps, a tangent equal to its slope, and never gives energy back over a closed loop', () => {
    let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let c = 0; c < 20; c++) {
      const path = Array.from({ length: 12 }, () => (rnd() - 0.5) * (c % 2 ? 1.5 : 30)), r = walk(path, 2000); let odd = 0;
      for (let i = 1; i < r.length; i++) { const dx = r[i][0] - r[i - 1][0], slope = (r[i][1] - r[i - 1][1]) / dx, steep = m.x[1] ? m.f[1] / m.x[1] * m.y / fy * 2.01 : 0; expect(Math.abs(r[i][1] - r[i - 1][1])).toBeLessThan(steep * Math.abs(dx) + 1e-12); if (Math.abs(slope - r[i][2] * m.y / fy) > 1e-5 * Math.max(1, Math.abs(slope))) odd++; }
      expect(odd).toBeLessThan(12 * 40);
    }
    for (const a of [0.05, 0.5, 1, 3, 20]) { const r = walk([a, -a, a, -a, a], 800), k = r.slice(-1600); let w = 0; for (let i = 1; i < k.length; i++) w += (k[i][0] - k[i - 1][0]) * (k[i][1] + k[i - 1][1]) / 2; expect(w).toBeGreaterThan(-1e-9); }
  });
  it('refuses a law without a slope', () => expect(() => checkUniaxial({ ...m, k: 0 })).toThrow(/unloading slope/));
});

describe('the joint at the end of an element', () => {
  it('turns the end of an elastic member by M h/EI of the joint, at the chosen end only', () => {
    const L = 2, P = 1000, h = JOINT_DEPTH, Ej = 5e9, mat = material('S', E, 0.3, 0, 0, 0), sec = secRect(0.05, 0.1), fibers = rectFibers(-0.025, 0.025, -0.05, 0.05, 1, 20, 0), I = fibers.reduce((s, f) => s + f[1] ** 2 * f[2], 0);
    const tip = (ends: [boolean, boolean] | null, start: boolean, nip: number, geometry: 'linear' | 'corot' = 'linear') => {
      const fiber = { name: '', fibers, mats: [{ t: 'elastic' as const, E }], nip, ...(ends ? { joint: { depth: h, fibers, mats: [{ t: 'elastic' as const, E: Ej }], ends } } : {}) }, m = buildModel([{ ...beam(v(), v(L, 0, 0), mat, sec), fiber }], [support(start ? v() : v(L, 0, 0))], [pointLoad(start ? v(L, 0, 0) : v(), v(0, 0, -P), v(), 'P')]), node = nearestNode(m, start ? v(L, 0, 0) : v());
      const r = runAnalysis(m, { kind: 'nl-static', nl: { geometry, pattern: 'P', direction: 'z', node, protocol: [-0.001], step: 0.0005 } }).nl!; return -r.disp![r.disp!.length - 1] / r.t[r.t.length - 1];
    };
    const exact = P * L ** 3 / (3 * E * I), more = P * L / (Ej * I) * h * L;
    for (const n of [3, 4, 5]) { expect(tip(null, true, n) / exact).toBeCloseTo(1, 8); expect(tip([true, false], true, n) / (exact + more)).toBeCloseTo(1, 8); expect(tip([false, true], false, n) / (exact + more)).toBeCloseTo(1, 8); expect(tip([true, true], true, n) / (exact + more)).toBeCloseTo(1, 8); expect(tip([false, true], true, n) / exact).toBeCloseTo(1, 8); }
    expect(tip([true, false], true, 4, 'corot') / (exact + more)).toBeCloseTo(1, 4);
  });
});

describe('a section that cannot hold the axial load', () => {
  it('snaps through to another state, and the path goes on in equilibrium', { timeout: 120_000 }, () => {
    const e = EXPERIMENTS.find(x => x.id === 'X06')!, run = (step: number, slip: number) => { const x = setupOf(e, e.specimens[0], { slip }), r = runAnalysis(x.model, { kind: 'nl-static', nl: { ...x.nl, step } }); return { r, nl: r.nl!, said: r.messages.find(w => /snapped through/.test(w)) }; };
    const a = run(0.0005, 0), b = run(0.0003, 0), end = (x: typeof a) => x.nl.t[x.nl.t.length - 1];
    for (const x of [a, b]) { expect(x.nl.completed).toBe(true); expect(x.said).toMatch(/at -30\.\d+ mm the base shear went from -52\.78/); }
    expect(end(a) / end(b)).toBeCloseTo(1, 3);
    // The base carries the axial load of 267 kN after the drop as before it.
    const c = a.r.cases[a.r.cases.length - 1]; expect(c.reactions.filter((_, i) => i % 6 === 2).reduce((s, q) => s + q, 0) / 1000).toBeCloseTo(267, 3);
  });
});
