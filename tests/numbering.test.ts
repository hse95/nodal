import { describe, it, expect } from 'vitest';
import '../src/components';
import { BENCHMARKS } from '../src/verify/load';
import { BUILDERS } from '../src/verify/builders';
import { runAnalysis } from '../src/fe/analysis';
import { resultTable } from '../src/components/structure';
import { unitSystem } from '../src/fe/units';

// People read node, member and shell numbers counted from 1 (decision 72): tables, inspector, 3D labels, step-by-step view.
describe('numbering in the result tables', () => {
  const def = BENCHMARKS.find(b => b.id === 'B13')!;
  const built = BUILDERS[def.builder](def.params), r = runAnalysis(built.model, built.options), u = unitSystem('SI');
  it('counts nodes from 1 in the displacement table', () => {
    const t = resultTable(r, 0, 0, u);
    expect(t.slice(1).map(row => row[0])).toEqual(Array.from({ length: t.length - 1 }, (_, i) => i + 1));
  });
  it('gives supports the same numbers as the displacement table', () => {
    const t = resultTable(r, 0, 1, u), nodes = r.model.supports.map(s => s.node + 1);
    expect(t.slice(1).map(row => row[0])).toEqual(nodes);
    expect(Math.min(...nodes)).toBeGreaterThanOrEqual(1);
  });
  it('counts members from 1 in the member force table', () => {
    const t = resultTable(r, 0, 2, u), els = [...new Set(t.slice(1).map(row => row[0]))];
    expect(els).toEqual(r.model.beams.map((_, e) => e + 1));
  });
});
