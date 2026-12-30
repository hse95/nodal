import { describe, expect, it } from 'vitest';
import { EXPERIMENTS, compareSpecimen, halfCycles, measuredCurve, quantity, simulate, work } from '../src/experiments/runner';
import { hingeLength } from '../src/experiments/builders';

/**
 * Differences from the laboratory tests, computed / measured − 1, as they are today. They are recorded, not required to be
 * small: a change of the solver or of a law that moves one of them has to be noticed and explained.
 */
const TODAY: Record<string, number[]> = {
  'X01 No. 1': [-0.1179, -0.1244, 0.1185, -0.0077, -0.0678],
  'X02 Frame 1': [-0.0522], 'X02 Frame 2': [-0.0472], 'X02 Frame 3': [-0.0298],
  'X03 A3': [-0.0209, -0.2353], 'X03 B3': [-0.0311, -0.3792], 'X03 C3': [-0.0567, -0.2212],
};
describe('laboratory tests', () => {
  it('has complete data', () => {
    for (const e of EXPERIMENTS) { expect(e.source.length).toBeGreaterThan(20); expect(e.assumptions.length).toBeGreaterThan(0); expect(e.notModeled.length).toBeGreaterThan(0); for (const s of e.specimens) expect(Object.keys(TODAY)).toContain(`${e.id} ${s.name}`); }
    const s = EXPERIMENTS[0].specimens[0], c = measuredCurve(s)!, d = c.map(q => q[0]), f = c.map(q => q[1]);
    expect(c.length).toBe(593); expect([Math.max(...f), Math.min(...f), Math.max(...d)]).toEqual([166.83, -167.1, 129.5]);
    const h = halfCycles(d, f, s.protocol!); expect(h.length).toBe(19); h.forEach((x, i) => expect(x.d[x.d.length - 1]).toBeCloseTo(s.protocol![i], 6));
  });
  it('measures a loop correctly', () => {
    expect(work([0, 10, 10, 0, 0], [0, 0, 5, 5, 0])).toBeCloseTo(-0.05, 12); expect(quantity('dAtMax', { d: [0, 1, 2], f: [0, 5, 3] })).toBe(1); expect(hingeLength(1.6, 474, 0.02)).toBeCloseTo(0.3366, 4);
  });
  it('sets the portal frames up as their authors did: same first-order plastic load', { timeout: 120_000 }, () => {
    const e = EXPERIMENTS.find(x => x.id === 'X02')!;
    for (const s of e.specimens) expect(Math.abs(quantity('max', simulate(e, s, s.setup!.params)) / s.setup!.value - 1), s.name).toBeLessThan(0.015);
  });
  for (const e of EXPERIMENTS) for (const s of e.specimens) it(`${e.id} ${s.name} gives the recorded differences`, { timeout: 120_000 }, () => {
    const rows = compareSpecimen(e, s), was = TODAY[`${e.id} ${s.name}`];
    if (process.env.SHOW) console.log(`${e.id} ${s.name}`, JSON.stringify(rows.map(r => +r.difference.toFixed(4))), rows.map(r => `${r.label}: ${r.computed.toFixed(1)} / ${r.measured.toFixed(1)}`).join('; '));
    expect(rows.length).toBe(was.length); rows.forEach((r, i) => expect(Math.abs(r.difference - was[i]), r.label).toBeLessThan(0.005));
  });
});
