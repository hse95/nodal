import { describe, expect, it } from 'vitest';
import { EXPERIMENTS, compareSpecimen, halfCycles, measuredCurve, openSeesCurve, quantity, simulate, work } from '../src/experiments/runner';
import { hingeLength } from '../src/experiments/builders';

/**
 * Differences from the laboratory tests, computed / measured − 1, as they are today. They are recorded, not required to be
 * small: a change of the solver or of a law that moves one of them has to be noticed and explained.
 */
const TODAY: Record<string, number[]> = {
  'X01 No. 1': [-0.0653, -0.0466, 0.0083, 0.3064, 0.1868],
  'X02 Frame 1': [-0.0522], 'X02 Frame 2': [-0.0472], 'X02 Frame 3': [-0.0298],
  'X03 A3': [-0.0073, -0.2745], 'X03 B3': [-0.0212, -0.4044], 'X03 C3': [-0.051, -0.2551],
  'X04 Soesianawati No. 1': [-0.0377, 0.0381, 0.0611, 0.0752], 'X04 Zahn No. 7': [-0.1387, -0.0504, -0.0081, 0.1327], 'X04 Watson No. 5': [-0.1238, -0.0849, -0.0424, -0.1251],
  'X05 Ang No. 4': [-0.0381, 0.0208, -0.0073, 0.1399], 'X05 Soesianawati No. 2': [-0.1234, 0.0108, -0.0092, 0.1575], 'X05 Watson No. 7': [-0.1919, 0.042, -0.3938, -0.1065], 'X05 Tanaka No. 5': [-0.0524, -0.0322, 0.2127, 0.0062],
  'X06 Atalay No. 1S1': [-0.1406, -0.0703, 0.0164, -0.1281], 'X06 Kanda 85STC-1': [-0.1296, -0.2054, 0.1002, 0.1618],
};
describe('laboratory tests', () => {
  it('has complete data', () => {
    for (const e of EXPERIMENTS) { expect(e.source.length).toBeGreaterThan(20); expect(e.assumptions.length).toBeGreaterThan(0); expect(e.notModeled.length).toBeGreaterThan(0); for (const s of e.specimens) expect(Object.keys(TODAY)).toContain(`${e.id} ${s.name}`); }
    const s = EXPERIMENTS[0].specimens[0], c = measuredCurve(s)!, d = c.map(q => q[0]), f = c.map(q => q[1]);
    expect(c.length).toBe(593); expect([Math.max(...f), Math.min(...f), Math.max(...d)]).toEqual([166.83, -167.1, 129.5]);
    const h = halfCycles(d, f, s.protocol!); expect(h.length).toBe(19); h.forEach((x, i) => expect(x.d[x.d.length - 1]).toBeCloseTo(s.protocol![i], 6));
  });
  it('stores the peaks of the test at the ends of the half cycles', () => {
    for (const e of EXPERIMENTS) for (const s of e.specimens) if (s.peaks) { expect(s.peaks.map(q => q[0])).toEqual(s.protocol); for (const c of s.compare) { const k = /^half(\d+)$/.exec(c.quantity), f = s.peaks.map(q => q[1]); expect(c.measured).toBe(k ? f[Number(k[1]) - 1] : c.quantity === 'max' ? Math.max(...f) : Math.min(...f)); } }
  });
  it('says in its texts what the fixed slip length would give', { timeout: 240_000 }, () => {
    const mean = (id: string, change: Record<string, number>) => { const e = EXPERIMENTS.find(x => x.id === id)!, d = e.specimens.flatMap(s => compareSpecimen(e, s, simulate(e, s, change)).filter(r => r.quantity === 'max' || r.quantity === 'min').map(r => Math.abs(r.difference))); return Math.round(100 * d.reduce((a, b) => a + b, 0) / d.length); };
    const text = (id: string) => EXPERIMENTS.find(x => x.id === id)!.finding;
    expect([mean('X05', {}), mean('X05', { slip: 1 })]).toEqual([6, 10]); expect(text('X05')).toMatch(/6 % off on average.*10 %/);
    expect([mean('X06', {}), mean('X06', { slip: 1 })]).toEqual([14, 15]); expect(text('X06')).toMatch(/14 % on average.*15 %/);
    expect(EXPERIMENTS.filter(e => e.blind).map(e => e.id)).toEqual(['X06']);
  });
  it('measures a loop correctly', () => {
    expect(work([0, 10, 10, 0, 0], [0, 0, 5, 5, 0])).toBeCloseTo(-0.05, 12); expect(quantity('dAtMax', { d: [0, 1, 2], f: [0, 5, 3] })).toBe(1); expect(hingeLength(1.6, 474, 0.02)).toBeCloseTo(0.3366, 4);
  });
  it('sets the portal frames up as their authors did: same first-order plastic load', { timeout: 120_000 }, () => {
    const e = EXPERIMENTS.find(x => x.id === 'X02')!;
    for (const s of e.specimens) expect(Math.abs(quantity('max', simulate(e, s, s.setup!.params)) / s.setup!.value - 1), s.name).toBeLessThan(0.015);
  });
  for (const e of EXPERIMENTS) for (const s of e.specimens) it(`${e.id} ${s.name} gives the recorded differences`, { timeout: 120_000 }, () => {
    const mine = simulate(e, s), rows = compareSpecimen(e, s, mine), was = TODAY[`${e.id} ${s.name}`], os = openSeesCurve(e, s), other = compareSpecimen(e, s, { ...os, notes: [], complete: true });
    expect(mine.complete).toBe(true); expect(os.d[os.d.length - 1]).toBeCloseTo(mine.d[mine.d.length - 1], 2);
    // The same model in OpenSees. The stored curve is thinned to 0.1 % of the largest force. Its slip law has a coarser curve below
    // yield. Under the axial load of Watson No. 5 the core is crushed far beyond its ultimate strain, where the concrete of OpenSees unloads differently.
    rows.forEach((r, i) => expect(Math.abs(other[i].computed / r.computed - 1), `${r.label}, OpenSees`).toBeLessThan(`${s.name} ${r.quantity}` === 'Watson No. 5 half21' ? 0.14 : r.quantity === 'dAtMax' ? 0.02 : r.quantity === 'max' || r.quantity === 'min' ? 0.005 : 0.012));
    if (process.env.SHOW) console.log(`${e.id} ${s.name}`, JSON.stringify(rows.map(r => +r.difference.toFixed(4))), rows.map(r => `${r.label}: ${r.computed.toFixed(1)} / ${r.measured.toFixed(1)}`).join('; '));
    expect(rows.length).toBe(was.length); rows.forEach((r, i) => expect(Math.abs(r.difference - was[i]), r.label).toBeLessThan(0.005));
  });
});
