import { describe, it, expect } from 'vitest';
import { runAnalysis } from '../src/fe/analysis';
import { CASES } from '../scripts/crosscheck/nonlinear_cases';
import stored from './fixtures/nonlinear-opensees.json';

/**
 * Nodal against stored results of OpenSees 3.8 (and of SciPy for the biaxial orbit), made by
 * scripts/crosscheck/nonlinear_opensees.py from the same models. Limits are a little above the differences found.
 */
const S = stored as Record<string, { every: number; peak: number; values: number[] }>;
const LIMIT: Record<string, number> = {
  'rc-column-linear: load': 8e-3, 'rc-column-pdelta: load': 8e-3,          // another rule for unloading beyond εcu (see the theory notes)
  'steel-portal: load': 1e-6, 'frame-history: displacement X': 1e-6, 'frame-history-pdelta: displacement X': 1e-6, 'frame-dampers: displacement X': 1e-6, 'frame-dampers: damper force': 1e-6,
  'isolator-line: displacement X': 3e-3, 'isolator-line: displacement Y': 3e-3,
  'isolator-orbit: displacement X (SciPy)': 3e-4, 'isolator-orbit: displacement Y (SciPy)': 3e-4,
  'isolator-orbit: displacement X': 8e-3, 'isolator-orbit: displacement Y': 8e-3,   // OpenSees uses the axis-dependent form of 1986
};
describe('nonlinear engine against stored OpenSees results', () => {
  for (const c of CASES) it(c.name, () => {
    const r = runAnalysis(c.model, { kind: c.kind, nl: c.nl }).nl!; expect(r.completed, r.stop).toBe(true);
    const rel = (q: number[]) => q.map(x => x - q[0]);
    const mine: Record<string, number[]> = c.kind === 'nl-static' ? { load: r.shear! } : { 'displacement X': rel(r.nodes[0].u[0]), 'displacement Y': rel(r.nodes[0].u[1]), 'displacement X (SciPy)': r.nodes[0].u[0], 'displacement Y (SciPy)': r.nodes[0].u[1], ...(r.links.length ? { 'damper force': r.links[0].f[0] } : {}) };
    let n = 0;
    for (const [key, lim] of Object.entries(LIMIT)) {
      if (!key.startsWith(c.name + ': ')) continue;
      const s = S[key], q = mine[key.slice(c.name.length + 2)]; n++; expect(s, key).toBeDefined();
      const d = Math.max(...s.values.map((x, i) => Math.abs(q[i * s.every] - x))) / s.peak; expect(d, key).toBeLessThan(lim);
    }
    expect(n).toBeGreaterThan(0);
  });
});
