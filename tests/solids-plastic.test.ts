import { describe, it, expect } from 'vitest';
import { runSerial } from '../src/fe/parallel';
import { solveSolidPlasticSteps, PlasticOptions, PlasticCase } from '../src/fe/solid-plastic';
import { runAnalysis } from '../src/fe/analysis';
import { solidBox, combo, support, tempLoad, pointLoad } from '../src/fe/parts';
import type { FEModel, ElementPart } from '../src/fe/model';
import * as ms from '../src/geom/mesh';
import { v } from '../src/geom/vec';
import { splitHexes } from '../src/verify/builders-solids';
import { box, cut, keep, quarterRing, mesh, steel, solids, build, hold, symmetric, pressure, force, plane, patch, near } from './solids-kit';

const sy = 240e6, E = 210e9, M = steel(), go = (m: FEModel, o: PlasticOptions = {}) => runSerial(solveSolidPlasticSteps(m, o)), C = Math.SQRT1_2;
const bar = (type: number): ElementPart[] => splitHexes(solidBox([0, 1].flatMap(k => [[0, 0], [1, 0], [1, 0.1], [0, 0.1]].map(([x, y]) => v(x, y, k * 0.1))), [4, 1, 1], M), type);

describe('elastic-plastic solids', () => {
  for (const type of [8, 6, 10]) it(`${type}-node elements: a bar pulled to 1.25 times yield with hardening follows the stress–strain curve exactly`, () => {
    const els = bar(type), m = build(els, hold(els, p => symmetric(p)), [pressure(plane([1, 0, 0], [1, 0, 0]), -1.25 * sy)]), r = go(m, { hardening: 0.05, monitor: { node: m.nodes.findIndex((x, i) => i % 3 === 0 && near(x, 1)) / 3, dof: 0 } }), p = r.plastic;
    expect(p.reached).toBe(1); expect(p.first).toBeCloseTo(0.8, 6); expect(p.steps[p.steps.length - 1].u / (sy / E + 0.25 * sy / (0.05 * E))).toBeCloseTo(1, 7); expect(r.errors).toBeUndefined(); expect(r.cases[0].equilibrium.relError).toBeLessThan(1e-6);
    for (let i = 0; i < r.cases[0].solidN!.length; i += 6) { expect(r.cases[0].solidN![i] / (1.25 * sy)).toBeCloseTo(1, 6); expect(Math.abs(r.cases[0].solidN![i + 1])).toBeLessThan(1e-5 * sy); }
    // Plastic strain in a tension test: all strain less the elastic part.
    expect(p.steps[p.steps.length - 1].peq / (0.25 * sy / (0.05 * E) - 0.25 * sy / E)).toBeCloseTo(1, 6); for (const x of (r.cases[0] as PlasticCase).peqE) expect(x / p.steps[p.steps.length - 1].peq).toBeCloseTo(1, 6);
  });
  it('thick pipe in plane strain: limit pressure (2/√3) σy ln(b/a), first yield at σy/√3 (1 − a²/b²), and the plastic front between', () => {
    const a = 0.1, b = 0.2, t = 0.02, pL = 2 / Math.sqrt(3) * sy * Math.log(b / a), els = solids(mesh(quarterRing(a, b, t), 0.02, { through: 1 }), M), sup = hold(els, p => symmetric(p, t)), inner = patch([a * C, a * C, t / 2]), r = go(build(els, sup, [pressure(inner, 1.2 * pL)])), p = r.plastic;
    expect(p.limit).toBe(true); expect(r.errors!.join()).toMatch(/limit load is/); expect(r.cases[0].name).toMatch(/×/); expect(Math.abs(p.reached * 1.2 - 1)).toBeLessThan(0.01); expect(Math.abs(p.first * 1.2 * pL / (sy / Math.sqrt(3) * (1 - a * a / b / b)) - 1)).toBeLessThan(0.04); expect(p.steps.every((s, i) => !i || s.factor > p.steps[i - 1].factor)).toBe(true);
    // Front at c: p = σy/√3 (2 ln(c/a) + 1 − c²/b²). Share of the area that has yielded at a pressure of 0.85 pL.
    const q = go(build(els, sup, [pressure(inner, 0.85 * pL)])); expect(q.plastic.reached).toBe(1); let lo = a, hi = b; for (let i = 0; i < 60; i++) { const c = (lo + hi) / 2; if (sy / Math.sqrt(3) * (2 * Math.log(c / a) + 1 - c * c / b / b) < 0.85 * pL) lo = c; else hi = c; } expect(Math.abs(q.plastic.steps[q.plastic.steps.length - 1].yielded - (lo * lo - a * a) / (b * b - a * a))).toBeLessThan(0.06);
  });
  it('hollow ball: limit pressure 2 σy ln(b/a)', async () => {
    const a = 0.05, b = 0.1, ball = (r: number) => ms.meshSphere(v(), r, 96, 48), els = solids(mesh(await keep(await cut(ball(b), ball(a)), box(0, 0, 0, 1, 1, 1)), 0.017), M), pL = 2 * sy * Math.log(2), r = go(build(els, hold(els, p => symmetric(p)), [pressure(patch([0.029, 0.029, 0.029]), 1.15 * pL)])); expect(r.plastic.limit).toBe(true); expect(Math.abs(r.plastic.reached * 1.15 - 1)).toBeLessThan(0.02);
  });
  it('a square bar in bending: plastic moment 1.5 times the moment of first yield', () => {
    // The moment comes in through a rigid end face. No side strain (ν = 0), so that the ends are in pure bending too.
    const a = 0.1, L = 0.3, els = solids(mesh(box(0, -a / 2, -a / 2, L, a, a), 0.035), steel(0)), My = sy * a ** 3 / 6, r = go(build(els, [...hold(els, p => (near(p.x, 0) ? 'ux uy uz' : '')), { k: 'support', kind: 'couple', name: 'End', type: 'rigid', rule: plane([L, 0, 0], [1, 0, 0]), p: v(L, 0, 0), ids: null, band: 0, summary: '' }], [pointLoad(v(L, 0, 0), v(), v(0, 1.7 * My, 0))]));
    expect(Math.abs(r.plastic.first * 1.7 - 1)).toBeLessThan(0.06); expect(r.plastic.limit).toBe(true); expect(Math.abs(r.plastic.reached * 1.7 / 1.5 - 1)).toBeLessThan(0.02);
  });
  it('below yield it gives the elastic solution, with temperature too, and says how far yield is', () => {
    const els = bar(8), sup = hold(els, p => symmetric(p)), m = build(els, sup, [pressure(plane([1, 0, 0], [1, 0, 0]), -0.5 * sy), tempLoad(30)]), r = go(m), e = runAnalysis(m, { kind: 'static' }); let d = 0, u = 0; r.cases[0].u.forEach((x, i) => { d = Math.max(d, Math.abs(x - e.cases[0].u[i])); u = Math.max(u, Math.abs(x)); }); expect(d / u).toBeLessThan(1e-9); expect(r.plastic.first).toBeCloseTo(2, 5); expect(r.notes.join()).toMatch(/Nothing yields/);
    // Held at both ends and heated: stress −E α ΔT, yield at ΔT = σy / (E α).
    const both = hold(els, p => [symmetric(p), near(p.x, 1) ? 'ux' : ''].filter(Boolean).join(' ')), h = go(build(els, both, [tempLoad(150)])); expect(h.plastic.first * 150 / (sy / E / 1.2e-5)).toBeCloseTo(1, 3); expect(h.cases[0].solidS![0] / -sy).toBeCloseTo(1, 4);
  });
  it('moved supports, combinations, and what is refused', () => {
    const els = bar(8), m = build(els, [...hold(els, p => symmetric(p)), ...els.flatMap(e => (e as { pts: { x: number; y: number; z: number }[] }).pts).filter(p => near(p.x, 1)).map(p => support(p, 'ux', { disp: [0.003, 0, 0, 0, 0, 0] }))], []), r = go(m); expect(r.plastic.reached).toBe(1); expect(r.cases[0].solidS![0] / sy).toBeCloseTo(1, 6);
    const two = build(els, hold(els, p => symmetric(p)), [pressure(plane([1, 0, 0], [1, 0, 0]), -0.5 * sy), combo('ULS', { LC1: 1.5 })]), q = go(two); expect(q.cases[0].name).toBe('ULS'); expect(q.plastic.first).toBeCloseTo(4 / 3, 5); expect(() => go(two, { loadSet: 'none' })).toThrow(/not in the model/);
    expect(() => go(build(bar(4), hold(els, p => symmetric(p)), [pressure(plane([1, 0, 0], [1, 0, 0]), 1)]))).toThrow(/4-node tetrahedra/); expect(() => go(two, { hardening: NaN })).toThrow(/hardening/); expect(() => go(build(els.map(e => ({ ...e, mat: { ...M, fy: NaN } })) as ElementPart[], hold(els, p => symmetric(p)), [pressure(plane([1, 0, 0], [1, 0, 0]), 1)]))).toThrow(/strength is not a finite number/);
  });
});
