/**
 * Nodal against stored answers of OpenSees (scripts/crosscheck/fixture.ts). OpenSees itself is not needed here; the
 * comparison on 2500 random models and its results are in scripts/crosscheck/.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FEModel } from '../src/fe/model';
import { solveStatic, solveModal, solveSecondOrder, solveBuckling } from '../src/fe/analysis';
import { solveSpectrum, solveHistory } from '../src/fe/dynamics';
import { compareCase, likeLinearFloors, OpsCase } from '../scripts/crosscheck/compare';

const fx = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'opensees-models.json'), 'utf8')) as {
  static: { seed: number; kind: string; features: string[]; consistent: boolean; model: FEModel; opensees: { cases: Record<string, OpsCase>; frequency?: number[] } }[];
  unstable: { seed: number; model: FEModel }[];
  analyses: { what: string; seed: number; model: FEModel; options: any; opensees: any }[];
};
const worst = (a: ArrayLike<number>, b: ArrayLike<number>, rot?: boolean) => { let d = 0, s = 0; for (let i = 0; i < a.length; i++) { if (rot !== undefined && (i % 6 > 2) !== rot) continue; d = Math.max(d, Math.abs(a[i] - b[i])); s = Math.max(s, Math.abs(b[i])); } return s > 1e-12 ? d / s : 0; };
const cased = (m: FEModel, c: Parameters<typeof compareCase>[1], o: OpsCase, tol: number) => { const e = compareCase(m, c, o); for (const k of ['disp', 'reactions', 'members', 'springs'] as const) expect(e[k], `${c.name}: ${k}`).toBeLessThan(tol); };

describe('stored OpenSees answers', () => {
  it('the stored models cover the features that the exporter knows', () => {
    const f = new Set(fx.static.flatMap(s => s.features));
    for (const k of ['rigid diaphragm', 'rotated support', 'support movement', 'spring support', 'released rotation', 'released translation', 'rigid offset', 'link', 'two-node spring', 'temperature', 'varying line load', 'projected line load', 'self-weight', 'shear deformation', 'rotated section', 'reference vector', 'cable bars', 'tension bars', 'compression bars', 'mass source', 'combination', 'support on a floor']) expect(f, k).toContain(k);
    expect(fx.static.length).toBeGreaterThanOrEqual(30);
  });
  for (const s of fx.static) it(`static and modal, ${s.kind}, seed ${s.seed}`, () => {
    const r = solveStatic(s.model);
    expect(Object.keys(s.opensees.cases)).toEqual(r.cases.map(c => c.name));
    for (const c of r.cases) cased(s.model, c, s.opensees.cases[c.name], 1e-7);
    if (s.opensees.frequency) { const f = solveModal(s.model, { kind: 'modal', modes: 6, consistentMass: s.consistent }).modes.map(m => m.value); expect(f.length).toBe(s.opensees.frequency.length); f.forEach((x, i) => expect(Math.abs(x / s.opensees.frequency![i] - 1)).toBeLessThan(1e-7)); }
  });
  for (const s of fx.unstable) it(`a mechanism is reported, seed ${s.seed}`, () => { expect(() => solveStatic(s.model)).toThrow(/not stable|unstable|no element provides/); });
  for (const s of fx.analyses) it(`${s.what}, seed ${s.seed}`, () => {
    const o = s.opensees;
    if (s.what === 'second-order') for (const [name, c] of Object.entries(o as Record<string, OpsCase>)) cased(s.model, likeLinearFloors(() => solveSecondOrder(s.model, { kind: 'second-order', asDrawn: true, loadSet: name, tol: 1e-12, maxIter: 200 })).cases[0], c, 1e-7);
    if (s.what === 'buckling') for (const [name, f] of Object.entries(o as Record<string, number[]>)) if (f.length) likeLinearFloors(() => solveBuckling(s.model, { kind: 'buckling', asDrawn: true, loadSet: name, ...s.options })).modes.forEach((m, i) => expect(Math.abs(m.value / f[i] - 1), `${name}, mode ${i + 1}`).toBeLessThan(1e-5));
    if (s.what === 'spectrum') {
      const r = solveSpectrum(s.model, { kind: 'spectrum', ...s.options }), z = r.spectrum!;
      z.modes.forEach((m, i) => { expect(Math.abs(m.T / o.period[i] - 1)).toBeLessThan(1e-7); expect(Math.abs(m.mEff - o.mass[i]) / z.totalMass).toBeLessThan(1e-6); });
      expect(worst(r.cases[0].u, o.disp, false)).toBeLessThan(5e-5); for (const rot of [false, true]) expect(worst(r.cases[0].beamQ, o.members, rot)).toBeLessThan(5e-5);
    }
    if (s.what === 'history') { const h = solveHistory(s.model, { kind: 'history', ...s.options }).history!; expect(worst(h.monitor.filter((_, i) => i % o.every === 0), o.u)).toBeLessThan(1e-7); }
  });
});
