import { describe, expect, it } from 'vitest';
import { UniaxialPoint } from '../src/fe/uniaxial';
import type { UniaxialMaterial } from '../src/fe/model';
import { pushTruck } from '../src/bridge/push';
import { rateGirder, type GirderBridge } from '../src/bridge/girder';
import type { SlabBridge } from '../src/bridge/slab';
import { slabResponse } from '../src/bridge/response';

const C: UniaxialMaterial = { t: 'concrete', fc: 30e6, ec0: 0.002, fcu: 6e6, ecu: 0.006, ft: 3e6, et: 0.001 };
describe('concrete that cracks, and strains that are there from the start', () => {
  it('goes straight up to ft, softens to zero, unloads to the origin and closes its cracks', () => {
    const p = new UniaxialPoint(C), E = 30e9, [a, b, c, d, e] = p.history([0.00005, 0.0001, 0.00055, 0.00011, 0.002]); expect(a).toBeCloseTo(E * 0.00005, 3); expect(b).toBeCloseTo(3e6, 3); expect(c).toBeCloseTo(1.5e6, 2); expect(d).toBeCloseTo(1.5e6 * 0.11 / 0.55, 2); expect(e).toBe(0);
    const q = p.history([0, -0.001]); expect(q[0]).toBe(0); expect(q[1]).toBeCloseTo(-30e6 * 0.75, 2);
  });
  it('after crushing in compression the tension starts from the plastic strain', () => { const p = new UniaxialPoint(C), s = p.history([-0.003, -0.0005, 0])[2]; expect(s).toBeGreaterThanOrEqual(0); });
  it('without ft it is the old law', () => { const o = { ...C, ft: undefined, et: undefined } as UniaxialMaterial, z = { ...C, ft: 0, et: 1 } as UniaxialMaterial, h = [0.001, -0.001, 0.0005, -0.004, -0.002, 0.001, -0.007]; expect(new UniaxialPoint(o).history(h)).toEqual(new UniaxialPoint(z).history(h)); });
});
const SIMPLE: SlabBridge = { spans: [30], depth: 18, width: 30, roadway: 27, skew: 0, fc: 3, fy: 40, wc: 150, bottom: [{ As: 1.5, d: 16 }], top: [], dc: 20, dw: 0, condition: 1 };
const PS: GirderBridge = { kind: 'prestressed', spans: [146], spacing: 7.5, count: 6, width: 42.5, roadway: 40, skew: 0, deck: { t: 7.5, fc: 4, haunch: 2 }, dc1: 1.809, dc2: 0.129, dw: 0, condition: 1, prestressed: { A: 915, I: 656426, yb: 34.87, h: 72, bf: 48, bw: 6.5, fc: 8, Aps: 9.98, e: 30.52, eEnd: 20.5, fpu: 270, fpe: 160.21 } };
const STEEL: GirderBridge = { kind: 'steel', spans: [60], spacing: 7, count: 5, width: 33, roadway: 30, skew: 0, deck: { t: 8, fc: 4, haunch: 1 }, dc1: 0.85, dc2: 0.15, dw: 0, condition: 1, steel: { Fy: 36, positive: { bt: 12, tt: 0.94, D: 34, tw: 0.6, bb: 12, tb: 0.94 }, composite: true, brace: 240 } };
describe('the truck made heavier until the bridge can take no more', () => {
  it('one span: the limit is the strength of its worst section', () => {
    const a = pushTruck(SIMPLE); expect(a.limit / a.section).toBeGreaterThan(0.97); expect(a.limit / a.section).toBeLessThan(1.12); const w = a.events.map(e => e.what); expect(w.indexOf('crack')).toBeLessThan(w.indexOf('yield'));
    const p = pushTruck(PS); expect(p.limit / p.section).toBeGreaterThan(0.93); expect(p.limit / p.section).toBeLessThan(1.08); expect(p.events.find(e => e.what === 'crack')!.k).toBeGreaterThan(1);
    const s = pushTruck(STEEL); expect(s.limit / s.section).toBeGreaterThan(0.97); expect(s.limit / s.section).toBeLessThan(1.12); expect(s.events[0].what).toBe('yield'); expect(s.events[0].k).toBeLessThan(0.8 * s.limit);
  }, 120_000);
  it('a continuous slab finds other ways when one section yields', () => {
    const b: SlabBridge = { ...SIMPLE, spans: [30, 40, 30], depth: 16, haunch: { depth: 26, length: 6 }, bottom: [30, 40, 30].map(() => ({ As: 1.1, d: 14 })), top: [1, 1].map(() => ({ As: 2.4, d: 23 })) }, a = pushTruck(b); expect(a.limit).toBeGreaterThan(0.95 * a.section); expect(pushTruck(b)).toEqual(a);
    const r = slabResponse(b); expect(r.at([{ s: 50, P: 32 }]).w.every(Number.isFinite)).toBe(true);
  }, 120_000);
});
describe('the limit against OpenSees', () => {
  // OpenSeesPy 3, the same fibers, laws and loads: forceBeamColumn with three Lobatto points, Concrete01/02, Steel01/02 and InitStrainMaterial, displacement control.
  it('slab, prestressed, steel and T-beam: the largest load within 0.1 %', async () => {
    const { SAMPLES } = await import('../src/bridge/samples'), { inferBridge } = await import('../src/bridge/rating'), ref = [1.909, 3.938, 4.925, 2.714], given = [{ reserve: 1 }, { reserve: 1 }, { reserve: 1, composite: 1 }, { AsBottom: 11.54 }];
    SAMPLES.forEach((r, i) => { const p = pushTruck(inferBridge(r, given[i]).bridge); expect(Math.abs(p.limit / ref[i] - 1), r.crosses).toBeLessThan(1e-3); });
  }, 120_000);
});
describe('girder rating against the Wisconsin DOT Bridge Manual, chapter 45', () => {
  const near = (a: number, b: number, tol: number) => expect(Math.abs(a / b - 1), `${a} vs ${b}`).toBeLessThan(tol), pick = (r: ReturnType<typeof rateGirder>, c: string, w = 'Span 1') => r.points.find(p => p.check === c && p.where.includes(w))!;
  const V = { ...PS, prestressed: { ...PS.prestressed!, stirrups: { Av: 0.4, s: 20, fy: 60 } } };
  it('E45-2: prestressed 72W, LRFR', () => {
    const r = rateGirder(V, 'LRFR', [0.5]), m = pick(r, 'bending'), s = pick(r, 'service'), q = pick(r, 'shear', 'End'); near(r.factors.moment, 0.636, 0.008); near(r.factors.momentOne, 0.435, 0.012); near(r.factors.shear, 0.779, 0.001); near(r.factors.shearOne, 0.66, 0.001);
    near(m.D1, 4820, 0.001); near(m.D2, 344, 0.002); near(m.detail.fps, 259.3, 0.001); near(m.detail.c, 10.94, 0.002); near(m.detail.Mn, 15717, 0.001); near(m.LL, 3073, 0.01); near(m.inventory, 1.723, 0.01); near(m.operating, 2.233, 0.01);
    near(s.detail.fp, 4.341, 0.001); near(s.detail.fd, 3.24, 0.002); near(s.detail.allow, 0.537, 0.002); near(s.detail.fl, 1.496, 0.02); near(s.inventory, 1.369, 0.025); near(q.LL, 100.5, 0.02);
    // The manual takes the older Vci and Vcw; LRFD 5.7.3.4.2, used here since bridge 1.3, gives 7 % more.
    expect(q.C / 355.7).toBeGreaterThan(0.95); expect(q.C / 355.7).toBeLessThan(1.1);
  });
  it('E45-6: the same girder, LFR', () => {
    const r = rateGirder({ ...V, prestressed: { ...V.prestressed!, fpe: 1470 / 9.98, stirrups: { Av: 0.4, s: 18, fy: 60 } } }, 'LFR', [0.5]), m = pick(r, 'bending'), s = pick(r, 'service'), q = pick(r, 'shear', 'End'); near(m.LL, 1908, 0.001); near(m.detail.Mn, 15823, 0.001); near(20 * m.inventory, 44, 0.01); near(20 * m.operating, 73, 0.01);
    near(s.detail.fp, 3.99, 0.001); near(s.inventory, 1.386, 0.015); near(q.detail.Vn, 391.9, 0.02); /* the manual spreads every wheel by S/11; the wheels at the support are spread as on a simple beam here (Standard Specifications 3.23.1) */ expect(q.inventory / 1.429).toBeGreaterThan(0.88); expect(q.inventory / 1.429).toBeLessThan(1); expect(m.vehicle).toMatch(/lane/);
  });
  const W: GirderBridge = { kind: 'steel', spans: [120, 120], spacing: 9.75, count: 5, width: 43, roadway: 40, skew: 0, deck: { t: 8.5, fc: 4, haunch: 3 }, dc1: 1.4, dc2: 0.155, dw: 0, condition: 1, steel: { Fy: 50, positive: { bt: 14, tt: 0.75, D: 54, tw: 0.5, bb: 14, tb: 0.875 }, negative: { bt: 14, tt: 2.5, D: 54, tw: 0.5, bb: 14, tb: 2.75 }, heavy: 0.2, composite: true, brace: 240, stiffeners: 120 } };
  it('E45-4: steel plate girder in two spans, LRFR', () => {
    const r = rateGirder(W, 'LRFR', [0.4]), m = pick(r, 'bending'), v = r.points.find(p => p.check === 'shear' && p.where === 'Pier 1, left')!, n = pick(r, 'bending', 'Pier'); near(r.factors.moment, 0.688, 0.02); near(r.factors.shear, 0.935, 0.001); near(m.detail.Mp, 7643, 0.01); near(m.detail.Mn, 6267, 0.01); { const q = pick(r, 'service'); near(q.detail.s0, 1332, 0.01); near(q.detail.s3, 1219.6, 0.01); near(q.operating, 1.8, 0.04); } near(m.LL, 1917, 0.035); near(v.detail.Vn, 515.9, 0.001); near(v.LL, 131.95, 0.01); near(n.LL, -2414, 0.03);
    // Rated with the published effects: the dead load of the example comes from a detailed girder that the manual does not list.
    near((m.C - 1.25 * (1102.1 + 136.9)) / (1.75 * 1917), 1.41, 0.01);
  });
  it('E45-8: the same girder, LFR', () => { const r = rateGirder(W, 'LFR', [0.4]), m = pick(r, 'bending'), n = pick(r, 'bending', 'Pier'); near(m.LL, 1564, 0.01); near(m.detail.My, 4768, 0.01); near(m.detail.Mp, 7544, 0.01); near(n.LL, -1968, 0.04); near(r.factors.moment, 9.75 / 11, 1e-9); });
});
