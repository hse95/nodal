/** Published worked examples that are not in the other files. Each value was read in the source named; the inputs are theirs. */
import { describe, expect, it } from 'vitest';
import { lrfdLanes, rateGirder, type GirderBridge } from '../src/bridge/girder';
import { standardLoad } from '../src/bridge/slab';

const g = (o: Partial<GirderBridge> & Pick<GirderBridge, 'kind' | 'spans' | 'spacing' | 'deck' | 'dc1'>): GirderBridge => ({ count: 5, width: 40, roadway: 37, skew: 0, dc2: 0, dw: 0, condition: 1, ...o });
const near = (a: number, b: number, tol: number) => expect(Math.abs(a / b - 1), `${a} and ${b}`).toBeLessThan(tol);
const pick = (b: GirderBridge, m: 'LFR' | 'LRFR', check: string, where = '', parts = 40) => rateGirder(b, m, undefined, 'HS20', parts).points.filter(p => p.check === check && p.where.startsWith(where)).reduce((a, p) => (p.inventory < a.inventory ? p : a));

// Georgia DOT, load rating research report, appendix C: T-beam of 39 ft
const gdot = g({ kind: 'tbeam', spans: [39], spacing: 7.17, width: 32.3, roadway: 25.7, deck: { t: 6, fc: 2.5, haunch: 0 }, dc1: 1.29, tbeam: { bw: 18, h: 30.5, fc: 2.5, fy: 40, As: 12.48, d: 26.59, stirrups: { Av: 0.4, s: 12, fy: 40 } } });
// NSBA Steel Bridge Design Handbook, example 2B: W40×249, 90 + 90 ft
const nsba = g({ kind: 'steel', spans: [90, 90], spacing: 10, count: 4, deck: { t: 8, fc: 4, haunch: 0.58 }, dc1: 1.376, dc2: 0.26, dw: 0.213, steel: { Fy: 50, positive: { bt: 15.8, tt: 1.42, D: 36.56, tw: 0.75, bb: 15.8, tb: 1.42, A: 73.5, I: 19600 }, composite: true, brace: 180, bars: { As: 10.71, y: 4.31 } } });
// FHWA-HIF-22-025, example 5.2: prestressed girder of 47.25 ft
const hif = g({ kind: 'prestressed', spans: [47.25], spacing: 9, skew: 13.81, deck: { t: 8, fc: 4, haunch: 0 }, dc1: 1.514, prestressed: { A: 369, I: 50980, yb: 15.83, h: 36, bf: 12, bw: 6, fc: 5, Aps: 3.06, e: 10.63, eEnd: 2.15, fpu: 270, fpe: 141, stirrups: { Av: 0.4, s: 13, fy: 60 } } });

describe('girders against more published examples', () => {
  it('Georgia DOT T-beam: bending and shear by load factors', () => {
    const m = pick(gdot, 'LFR', 'bending'), v = pick(gdot, 'LFR', 'shear'); near(m.LL, 335.6, 0.005); near(m.detail.Mn, 1049, 0.002); near(m.inventory, 0.87, 0.01); near(m.operating, 1.44, 0.01); near(v.detail.Vn, 83.3, 0.002);
    near(pick(gdot, 'LRFR', 'bending').inventory, 0.76, 0.015); near(pick(gdot, 'LRFR', 'shear').LL, 59.9, 0.01);
  });
  it('NSBA example 2B: the deck cast on the bare girder counts with its own modulus at the pier', () => {
    const p = pick(nsba, 'LRFR', 'bending', 'Pier'), s = (M: number, S: number) => 12 * M / S; near(p.D1 / p.detail.s, p.detail.M1 / p.detail.ss, 1e-9);
    const stress = s(-p.detail.M1, p.detail.ss) * 1.25 + s(-p.D2, p.detail.s) * 1.25 + s(-p.DW, p.detail.s) * 1.5; near((p.detail.Fnc - stress) / (1.75 * s(-p.LL, p.detail.s)), p.inventory, 1e-6); near(p.inventory, 0.778, 0.01);
  });
  it('FHWA-HIF-22-025: shear strength of a prestressed girder at a simple support', () => { near(pick(hif, 'LRFR', 'shear', 'End').detail.Vn, 184.5, 0.015); });
  it('shear does not depend on the mesh', () => { for (const b of [gdot, hif, nsba]) for (const m of ['LFR', 'LRFR'] as const) near(pick(b, m, 'shear', '', 20).inventory, pick(b, m, 'shear', '', 120).inventory, 0.004); });
  it('the far end of the last span is rated too', () => { const b = { ...nsba, spans: [60, 100] }, v = rateGirder(b, 'LRFR').points.filter(p => p.check === 'shear'); expect(v.map(p => p.where)).toContain('End of span 2'); });
  it('the lane load has 26 kip for shear and 18 kip for moment', () => { expect(standardLoad('HS20', 0, true).map(v => v.name).join()).toContain('26 kip'); expect(standardLoad('HS20', 0).map(v => v.name).join()).toContain('18 kip'); });
  it('three girders: the lever rule with two lanes limits the factor for two lanes', () => { const q = lrfdLanes(7, 30, 8, 1e5, 3, 0); expect(q.moment).toBeLessThanOrEqual((7 + 3 + 1) / 14 + 1e-9); });
});
