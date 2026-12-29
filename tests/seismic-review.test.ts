import { describe, it, expect } from 'vitest';
import { v } from '../src/geom/vec';
import { buildModel, material, secRect, FEModel } from '../src/fe/model';
import { beam, support, pointLoad, diaphragm, massSource, shell } from '../src/fe/parts';
import { runAnalysis, AnalysisOptions } from '../src/fe/analysis';
import { storyResults } from '../src/fe/story';
import type { CaseResult } from '../src/fe/system';

// Cases from the independent review of rigid floors and story results. Expected values are statics or closed forms.
const steel = material('steel', 200e9, 0.3, 0, 345e6, 0), col = secRect(0.3, 0.3), sq = [[0, 0], [6, 0], [6, 4], [0, 4]], g = 9.80665;
const node = (m: FEModel, x: number, y: number, z: number) => { for (let i = 0; i < m.nodes.length / 3; i++) if (Math.hypot(m.nodes[3 * i] - x, m.nodes[3 * i + 1] - y, m.nodes[3 * i + 2] - z) < 1e-9) return i; throw new Error('no node'); };
const close = (a: number, b: number, rel = 1e-9) => expect(Math.abs(a - b), `${a} against ${b}`).toBeLessThanOrEqual(rel * Math.max(Math.abs(a), Math.abs(b)));
const sumR = (c: CaseResult, d: number) => { let s = 0; for (let i = d; i < c.reactions.length; i += 6) s += c.reactions[i]; return s; };

describe('rigid floors: mechanisms and loads that nothing carries', () => {
  it('reports a floor that is free to spin, although its floor beams are stiff', () => {
    for (const y of [0, 1]) {
      const m = buildModel([beam(v(0, 0, 0), v(0, 0, 3), steel, col, { relEnd: 'rx' }), beam(v(0, 0, 3), v(3, y, 3), steel, col), beam(v(0, 0, 3), v(-3, 0, 3), steel, col)], [support(v(0, 0, 0)), diaphragm(3)], [pointLoad(v(3, y, 3), v(1e3, 0, 0), v(0, 0, 1e3))]);
      expect(() => runAnalysis(m, { kind: 'static' })).toThrow(/not stable.*rotation about Z/s);
    }
  });
  it('reports a floor with beams on pin-ended columns without bracing', () => {
    const m = buildModel([...sq.map(([x, y]) => beam(v(x, y, 0), v(x, y, 3), steel, col, { type: 'truss' })), ...sq.map(([x, y], i) => beam(v(x, y, 3), v(sq[(i + 1) % 4][0], sq[(i + 1) % 4][1], 3), steel, col))], [...sq.map(([x, y]) => support(v(x, y, 0), 'pinned')), diaphragm(3)], [pointLoad(v(0, 0, 3), v(1e3, 0, 0))]);
    expect(() => runAnalysis(m, { kind: 'static' })).toThrow(/not stable/);
  });
  it('refuses a load on any floor node in a direction in which nothing holds the floor', () => {
    for (const x of [0, 4, 8]) for (const f of [[1e3, 5e3, 0], [1e3, 0, 5e3]]) {
      const t = { type: 'truss' } as const, m = buildModel([0, 4, 8].map(q => beam(v(q, 0, 0), v(q, 0, 3), steel, col, t)).concat(beam(v(0, 0, 0), v(4, 0, 3), steel, col, t)), [...[0, 4, 8].map(q => support(v(q, 0, 0), 'pinned')), diaphragm(3)], [pointLoad(v(x, 0, 3), v(f[0], f[1], 0), v(0, 0, f[2]))]);
      expect(() => runAnalysis(m, { kind: 'static' })).toThrow(/no element provides stiffness/);
    }
  });
  it('supports on one line stay on one line when their coordinates carry rounding noise', () => {
    const drift = (e: number) => { const p = [[0, 0], [6, e], [6, 4], [0, 4]], m = buildModel(p.map(([x, y]) => beam(v(x, y, 0), v(x, y, 3), steel, col)), [...p.map(([x, y]) => support(v(x, y, 0))), support(v(0, 0, 3), 'ux'), support(v(6, e, 3), 'ux'), diaphragm(3)], [pointLoad(v(6, 4, 3), v(1e4, 0, 0))]), c = runAnalysis(m, { kind: 'static' }).cases[0]; close(sumR(c, 0), -1e4, 1e-9); return c.u[6 * node(m, 6, 4, 3)]; };
    expect(drift(0)).toBeGreaterThan(1e-6); close(drift(1e-7), drift(0), 1e-5);
  });
});

describe('second-order results with shell walls', () => {
  it('story shear and reactions balance the loads', () => {
    const wall = [0, 1].flatMap(k => [0, 1, 2].map(i => shell([v(i, 0, 3 * k), v(i + 1, 0, 3 * k), v(i + 1, 0, 3 * k + 3), v(i, 0, 3 * k + 3)], steel, 0.05))), tops = [3, 6];
    const slab = tops.flatMap(z => [0, 1, 2].map(i => shell([v(i, 0, z), v(i + 1, 0, z), v(i + 1, 4, z), v(i, 4, z)], steel, 0.03))), cols = [0, 3].flatMap(x => [beam(v(x, 4, 0), v(x, 4, 3), steel, col), beam(v(x, 4, 3), v(x, 4, 6), steel, col)]);
    const m = buildModel([...wall, ...slab, ...cols], [...[0, 1, 2, 3].map(x => support(v(x, 0, 0))), support(v(0, 4, 0)), support(v(3, 4, 0)), diaphragm(3), diaphragm(6)], [pointLoad(v(0, 0, 6), v(4e4, 2e4, -3e6)), pointLoad(v(3, 0, 6), v(0, 0, -3e6)), pointLoad(v(1, 0, 3), v(3e4, 1e4, 0))]);
    const r = runAnalysis(m, { kind: 'second-order' }), X = storyResults(r, { dir: 0 }).rows, Y = storyResults(r, { dir: 1 }).rows;
    close(X[1].V, 4e4, 1e-6); close(X[0].V, 7e4, 1e-6); close(Y[1].V, 2e4, 1e-6); close(Y[0].V, 3e4, 1e-6); expect(r.cases[0].equilibrium.relError).toBeLessThan(1e-8);
  });
});

describe('dynamic reactions of supports that hold a rigid floor', () => {
  const W = 2e5, make = (fix: string, disp: number[] | null = null) => buildModel([...sq.flatMap(([x, y]) => [beam(v(x, y, 0), v(x, y, 3), steel, col), beam(v(x, y, 3), v(x, y, 6), steel, col)])], [...sq.map(([x, y], i) => support(v(x, y, 0), 'fixed', { disp: i ? null : disp })), support(v(0, 0, 3), fix), diaphragm(3), diaphragm(6)], [...sq.flatMap(([x, y]) => [3, 6].map(z => pointLoad(v(x, y, z), v(0, 0, -W), v(), 'D'))), massSource({ D: 1 }, false)]);
  for (const fix of ['ux', 'ux uy', 'ux uy rz']) it(`the reactions add up to the base shear in every mode and at every time (${fix})`, () => {
    const s = runAnalysis(make(fix), { kind: 'spectrum', table: [[0, 1], [9, 1]], direction: 'x', modes: 6 });
    s.spectrum!.modes.forEach((q, i) => expect(Math.abs(-sumR(s.cases[i + 1], 0) - q.baseShear)).toBeLessThan(1e-7 * s.spectrum!.baseShear + 1e-3));
    const h = runAnalysis(make(fix), { kind: 'history', record: [[0, 0], [0.1, 0.3], [0.2, -0.2], [0.5, 0.1]], dt: 0.005, damping: 0.05, direction: 'x', frames: 101 }), V = h.history!.baseShear, top = Math.max(...V.map(Math.abs));
    h.cases.slice(1).forEach((c, i) => expect(Math.abs(sumR(c, 0) + V[i])).toBeLessThan(1e-7 * top));
  });
  it('a floor that cannot move gives its whole inertia to the support', () => {
    // One story on columns, floor held in ux, uy and rz: reaction = total mass x ground acceleration at every time.
    const m = buildModel(sq.map(([x, y]) => beam(v(x, y, 0), v(x, y, 3), steel, col)).concat(beam(v(3, 9, 0), v(3, 9, 5), steel, col)), [...sq.map(([x, y]) => support(v(x, y, 0))), support(v(3, 9, 0)), support(v(6, 4, 3), 'ux uy rz'), diaphragm(3)], [...sq.map(([x, y]) => pointLoad(v(x, y, 3), v(0, 0, -W), v(), 'D')), pointLoad(v(3, 9, 5), v(0, 0, -1), v(), 'D'), massSource({ D: 1 }, false)]);
    const h = runAnalysis(m, { kind: 'history', record: [[0, 0], [0.5, 0.25], [1, 0.25]], dt: 0.05, damping: 0, direction: 'x', frames: 21 }), i = 6 * node(m, 6, 4, 3);
    // The mass at the supported node itself goes straight into the ground, as at every other support.
    close(Math.abs(h.cases[h.cases.length - 1].reactions[i]), 3 * W / g * 0.25 * g, 1e-9);
  });
  it('settlements of supports do not enter the dynamic response', () => {
    const o = { kind: 'spectrum', table: [[0, 1], [9, 1]], direction: 'x', modes: 4 } as AnalysisOptions, a = runAnalysis(make('uz'), o).cases[0], b = runAnalysis(make('uz', [0.05, 0, 0, 0, 0, 0]), o).cases[0];
    a.beamQ.forEach((x, i) => expect(Math.abs(x - b.beamQ[i])).toBeLessThan(1e-3));
  });
  it('says when several floors at one level are taken together', () => {
    const o = (a: number, b: number) => [v(a, -1), v(b, -1), v(b, 5), v(a, 5)], P = [...sq, ...sq.map(([x, y]) => [x + 20, y])], m = buildModel(P.map(([x, y]) => beam(v(x, y, 0), v(x, y, 3), steel, col)), [...P.map(([x, y]) => support(v(x, y, 0))), diaphragm(3, { name: 'A', outline: o(-1, 7) }), diaphragm(3, { name: 'B', outline: o(19, 27) })], [pointLoad(v(0, 0, 3), v(1e3, 0, 0))]);
    expect(storyResults(runAnalysis(m, { kind: 'static' }), { dir: 0 }).notes.join()).toMatch(/several separate rigid floors/);
  });
});
