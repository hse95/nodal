import { describe, it, expect } from 'vitest';
import { v } from '../src/geom/vec';
import { material, secI, secRect, buildModel, FiberSection, LinkLaw } from '../src/fe/model';
import { beam, beamChain, support, pointLoad, pointMass, link, spring } from '../src/fe/parts';
import { runAnalysis } from '../src/fe/analysis';
import { outlineFibers, rcRect, rectBars, steelLaw } from '../src/fe/fiber';
import { nearestNode } from '../src/fe/post';
import { artificialMotion } from '../src/components/nonlinear';
import type { FEModel } from '../src/fe/model';
import type { NLOptions } from '../src/fe/nonlinear';

/** Checks added by the independent review. The first three groups failed before the corrections of the review. */
const steel = material('Steel', 200e9, 0.3, 7850, 345e6, 0), col = secI(0.3, 0.3, 0.012, 0.02);
const stat = (m: FEModel, nl: NLOptions) => runAnalysis(m, { kind: 'nl-static', nl }), hist = (m: FEModel, nl: NLOptions) => runAnalysis(m, { kind: 'nl-history', nl });
const lin = (k: number): LinkLaw => ({ t: 'linear', k, c: 0 });

describe('a jump of the record on a step whose time i Δt is rounded up', () => {
  it('a rectangular pulse gives the exact response of the time integration for every length', () => {
    const M = 1000, k = 4e5, P = 1e4, dt = 0.01, wn = 2 / dt * Math.atan(Math.sqrt(k / M) * dt / 2);      // frequency of the average acceleration method
    const m = buildModel([link(v(), v(1, 0, 0), [lin(k)]), pointMass(v(1, 0, 0), M)], [support(v()), support(v(1, 0, 0), 'uy uz rx ry rz')], [pointLoad(v(1, 0, 0), v(P, 0, 0), v(), 'P')]);
    for (const te of [0.07, 0.3, 0.35, 0.57]) {                   // 35 × 0.01 and 57 × 0.01 lie one rounding error above 0.35 and 0.57
      const h = hist(m, { geometry: 'linear', input: 'P', record: [[0, 0], [0, 1], [te, 1], [te, 0], [1, 0]], dt, damping: 0, monitors: [1] }).history!;
      const e = Math.max(...h.t.map((t, i) => Math.abs(h.monitor[i] / (P / k) - (t <= te + 1e-9 ? 1 - Math.cos(wn * t) : Math.cos(wn * (t - te)) - Math.cos(wn * t)))));
      expect(e, `pulse of ${te} s`).toBeLessThan(1e-9);
    }
  });
});

describe('the warning about softening sections', () => {
  const conc = { t: 'concrete' as const, fc: 30e6, ec0: 0.002, fcu: 3e6, ecu: 0.006 }, fiber: FiberSection = { name: 'RC', ...rcRect(0.4, 0.4, 0.04, rectBars(0.4, 0.4, 0.06, 3, 3e-4, 3, 3e-4, 1, 3e-4), { cover: conc, core: conc, steel: steelLaw(200e9, 420e6, 0.001, true), nz: 10, ny: 2 }), nip: 5 };
  const m = buildModel([{ ...beam(v(), v(0, 0, 2), material('C', 3e10, 0.2, 0, 3e7, 0), secRect(0.4, 0.4)), fiber }, pointMass(v(0, 0, 2), 1.5e5)], [support(v()), support(v(0, 0, 2), 'uy rx rz')], [pointLoad(v(0, 0, 2), v(0, 0, -1.6e6), v(), 'G')]);
  it('comes also when the section is unloaded, or on its residual strength, at the end of the analysis', () => {
    for (const protocol of [[0.03], [0.03, 0]]) { const r = stat(m, { geometry: 'linear', gravity: 'G', node: 1, protocol, step: 0.0005 }); expect(r.nl!.completed).toBe(true); expect(r.messages.join(), protocol.join()).toMatch(/softens/); }
    expect(hist(m, { geometry: 'linear', gravity: 'G', ground: [artificialMotion(0.5, 8, 0.01, 2.5, 3), null, null], damping: 0.02, monitors: [1] }).messages.join()).toMatch(/softens/);
  });
  it('does not come without softening', () => { expect(stat(m, { geometry: 'linear', gravity: 'G', node: 1, protocol: [0.001], step: 0.0005 }).messages).toEqual([]); });
});

describe('loads above the buckling load', () => {
  const L = 10, Pcr = Math.PI ** 2 * 200e9 * col.Iz / (4 * L * L), el: FiberSection = { name: 'elastic', fibers: outlineFibers(col, 6), mats: [{ t: 'elastic', E: 200e9 }], nip: 5 };
  const mk = (fiber: boolean, P: number) => buildModel(beamChain(v(), v(0, 0, L), 8, steel, col).map(e => (fiber ? { ...e, fiber: el } : e)), [support(v())], [pointLoad(v(0, 0, L), v(100, 100, -P), v(), 'P'), pointLoad(v(0, 0, L), v(100, 0, 0), v(), 'H')]);
  for (const fiber of [false, true]) it(`an unstable equilibrium is reported, a stable one is not (${fiber ? 'fiber' : 'elastic'} members)`, () => {
    for (const [f, bad] of [[0.95, false], [1.05, true], [1.4, true]] as const) {
      const m = mk(fiber, f * Pcr), node = nearestNode(m, v(0, 0, L)), a = stat(m, { gravity: 'P', pattern: 'H', node, protocol: [0.01], step: 0.005 }).messages, b = stat(m, { pattern: 'P', control: 'load', protocol: [1], step: 0.05, node }).messages;
      expect(/Gravity stage: .*not stable/.test(a.join()), `gravity ${f}`).toBe(bad); expect(/not stable/.test(b.join()), `load control ${f}`).toBe(bad);
      expect(/not stable/.test(hist({ ...m, masses: [{ node, m: 100, I: [0, 0, 0] }] }, { gravity: 'P', ground: [[[0, 0], [0.02, 0]], null, null], dt: 0.01, damping: 0 }).messages.join()), `history ${f}`).toBe(bad);
    }
  });
  it('the falling branch of a yielded P-Δ column under displacement control is not reported', () => {
    const f: FiberSection = { ...el, mats: [steelLaw(200e9, 345e6, 0, false)] }, m = buildModel([{ ...beam(v(), v(0, 0, 3), steel, col), fiber: f }], [support(v()), support(v(0, 0, 3), 'uy rx rz')], [pointLoad(v(0, 0, 3), v(0, 0, -1.2e6), v(), 'G'), pointLoad(v(0, 0, 3), v(1000, 0, 0), v(), 'H')]);
    const r = stat(m, { gravity: 'G', pattern: 'H', node: 1, protocol: [0.4], step: 0.005 }), V = r.nl!.shear!; expect(V[V.length - 1]).toBeLessThan(0.3 * Math.max(...V)); expect(r.messages.filter(x => !/does not divide members/.test(x))).toEqual([]);
  });
});

describe('P-Δ of links against statics', () => {
  const h = 0.4, k = 1e6;
  it('a bearing whose top can turn: exact equilibrium of the displaced bearing, to second order', () => {
    // The top plate turns by t against a rotational spring kt. Mid-plane turned by t/2, shear s along it, N across it.
    const kt = 4e5; for (const [H, P, tol] of [[1e4, 1e5, 2e-4], [2e4, 2e5, 1e-3], [1e4, -1e5, 2e-4]]) {
      const m = buildModel([link(v(), v(0, 0, h), [lin(1e12), lin(k), lin(k)]), spring(v(0, 0, h), v(1, 0, h), [0, 0, 0, 0, kt, 0])], [support(v()), support(v(1, 0, h)), support(v(0, 0, h), 'uy rx rz')], [pointLoad(v(0, 0, h), v(0, 0, -P), v(), 'P'), pointLoad(v(0, 0, h), v(H, 0, 0), v(), 'H')]);
      const node = nearestNode(m, v(0, 0, h)), r = stat(m, { gravity: 'P', pattern: 'H', control: 'load', protocol: [1], step: 0.25, node }), u = r.cases[r.cases.length - 1].u;
      const rot = (s: number, t: number) => H * h / 2 * Math.cos(t) + P * h / 2 * Math.sin(t) + (P * Math.cos(t / 2) - H * Math.sin(t / 2)) * s / 2 - kt * t, shear = (t: number) => (H * Math.cos(t / 2) + P * Math.sin(t / 2)) / k;
      let a = 0, b = 0.1; for (let i = 0; i < 80; i++) { const t = (a + b) / 2; if (rot(shear(t), t) > 0) a = t; else b = t; }
      expect(Math.abs(u[6 * node + 4] / a - 1)).toBeLessThan(tol); expect(Math.abs(u[6 * node] / (shear(a) * Math.cos(a / 2) + h / 2 * Math.sin(a)) - 1)).toBeLessThan(tol);
      expect(r.cases[r.cases.length - 1].reactions[4]).toBeCloseTo(-(H * h + P * u[6 * node] - kt * u[6 * node + 4]), 3);
    }
  });
  it('a rigid column on a bearing: amplification up to its buckling load', () => {
    // Potential ½ k s² + ½ kr t² − P (s t/2 + h t²/4 + a t²/2) − H (s + (h/2 + a) t); it is singular at k (kr − P (h/2 + a)) = P²/4.
    const a = 2, kr = 2e6, q = h / 2 + a, m = buildModel([link(v(), v(0, 0, h), [lin(1e12), lin(k), lin(k), null, lin(kr), lin(kr)]), beam(v(0, 0, h), v(0, 0, h + a), material('Rigid', 2e14, 0.3, 0, 1e9, 0), secRect(2, 2))], [support(v()), support(v(0, 0, h), 'uy rx rz'), support(v(0, 0, h + a), 'uy rx rz')], [pointLoad(v(0, 0, h + a), v(0, 0, -1000), v(), 'P'), pointLoad(v(0, 0, h + a), v(10, 0, 0), v(), 'H')]);
    for (const P of [2e5, 5e5, 8e5, 9e5]) {
      const r = stat({ ...m, combos: [{ name: 'G', factors: [P / 1000, 0] }] }, { gravity: 'G', pattern: 'H', control: 'load', protocol: [1], step: 1, node: nearestNode(m, v(0, 0, h + a)) }), det = k * (kr - P * q) - P * P / 4, s = 10 * (kr - P * q + P / 2 * q) / det, t = 10 * (k * q + P / 2) / det;
      expect(r.nl!.disp![r.nl!.disp!.length - 1] / (s + q * t)).toBeCloseTo(1, 4); expect(/not stable/.test(r.messages.join())).toBe(det < 0);
    }
  });
});
