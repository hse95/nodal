/** Anchors of ACI 318-19, Chapter 17, against published results: ACI 355.3R examples (as listed in a University of Wisconsin–Milwaukee comparison), SkyCiv and an ACI webinar. */
import { describe, it, expect } from 'vitest';
import { anchorGroup, AnchorInput, Concrete, readRod, unionArea } from '../src/design/anchors';
const near = (x: number, y: number, tol = 0.005) => expect(Math.abs(x / y - 1), `${x} and ${y}`).toBeLessThan(tol), I = Infinity;
const con = (o: Partial<Concrete> = {}): Concrete => ({ fc: 4, lambda: 1, cracked: true, suppl: false, ha: 60, left: I, right: I, bottom: I, top: I, psiCV: 1, ...o });
const one = (o: Partial<AnchorInput>): AnchorInput => ({ rod: readRod('1 in F1554-36'), pts: [{ x: 0, y: 0 }], hef: 8, con: con(), T: 0, Mx: 0, My: 0, Vx: 0, Vy: 0, grout: false, welded: false, seismic: false, ...o });
const get = (o: AnchorInput, n: string) => { const r = anchorGroup(o), l = r.limits.find(q => q.name.startsWith(n)); if (!l) throw new Error(`${n}: ${r.limits.map(q => q.name).join(' | ')}`); return l.strength; };

describe('anchors', () => {
  it('ACI 355.3R, Example 1: one headed bolt far from edges, high seismic risk', () => { const o = one({ T: 17, seismic: true, con: con({ fc: 6 }) }); near(get(o, 'Concrete breakout'), 22.084); near(get(o, 'Pullout'), 37.825); near(get(o, 'Steel of an anchor in tension') * 0.75, 19.771); });
  it('ACI 355.3R, Examples 5 and 6: one bolt near an edge, tension and shear', () => {
    const o = one({ rod: readRod('1/2 in F1554-36', 0.291), hef: 7, T: 1, Vx: 1, con: con({ right: 2.75 }) }); near(get(o, 'Concrete breakout in tension'), 9.667); near(get(o, 'Pullout'), 6.518); near(get(o, 'Side-face'), 10.508); near(get(o, 'Concrete breakout in shear'), 1.514); near(get(o, 'Pryout'), 19.334); near(get(o, 'Steel of an anchor in shear'), 3.212); near(get(o, 'Steel of an anchor in tension'), 6.177);
  });
  it('SkyCiv tension example: four rods in a pedestal with four close edges', () => {
    const pts = [[0, 0], [6, 0], [0, 5], [6, 5]].map(q => ({ x: q[0], y: q[1] })), o = one({ rod: { ...readRod('3/4 in F1554-105'), futa: 90 }, pts, hef: 12, T: 20, con: con({ ha: 15, left: 8, right: 8, bottom: 8.5, top: 8.5 }) }), r = anchorGroup(o); near(r.hef, 5.6667, 1e-4); near(r.ANc, 484, 1e-6); near(get(o, 'Concrete breakout'), 23.58); near(get(o, 'Steel of an anchor in tension'), 22.58);
  });
  it('ACI webinar F23: limited embedment in a round pedestal taken as a square', () => { const o = one({ rod: readRod('3/4 in F1554-55', 0.654), pts: [{ x: 0, y: 0 }, { x: 10, y: 0 }], hef: 15, T: 18.23, con: con({ fc: 4.5, ha: 40, left: 8.3, right: 8.3, bottom: 8.3, top: 8.3, suppl: true }) }), r = anchorGroup(o); near(r.hef, 8.3 / 1.5, 1e-6); near(r.ANc, 441, 0.002); near(get(o, 'Pullout'), 16.48); near(get(o, 'Steel of an anchor in tension'), 18.78); near(get(o, 'Concrete breakout in tension'), 25.2, 0.02); });
  it('by hand: a group near a corner with shear, limited by the thickness', () => {
    const pts = [[0, 0], [6, 0], [0, 6], [6, 6]].map(q => ({ x: q[0], y: q[1] })), C = con({ right: 8, top: 10, ha: 10 }), o = one({ pts, con: C, hef: 8, Vx: 5 }), root = Math.sqrt(4000) / 1000, Vb = Math.min(7 * 8 ** 0.2, 9) * root * 8 ** 1.5;
    // First row with the whole shear (s = 6 < ca1 = 8): AVc = (12 + 6 + 10) x 10.
    near(get(o, 'Concrete breakout in shear, edge at the right'), 0.7 * (28 * 10) / (4.5 * 64) * (0.7 + 0.3 * 10 / 12) * Math.sqrt(12 / 10) * Vb, 1e-9);
    near(get(o, 'Concrete breakout in shear along the edge at the top'), 0.7 * 2 * ((15 + 6 + 8) * 10) / (4.5 * 100) * Math.sqrt(15 / 10) * Math.min(7 * 8 ** 0.2, 9) * root * 10 ** 1.5, 1e-9);
    const w = anchorGroup({ ...o, welded: true }); expect(w.limits.some(l => l.lines[0]({ d: String, A: String, F: String } as any).includes('last row'))).toBe(true); expect(unionArea([[0, 2, 0, 2], [1, 3, 1, 3], [10, 11, 0, 1]])).toBe(8);
  });
  it('moment: the tension follows the lever arms, the resultant is eccentric, and the interaction adds', () => {
    const pts = [[0, 0], [6, 0], [0, 12], [6, 12]].map(q => ({ x: q[0], y: q[1] })), o = one({ pts, hef: 10, T: 8, Mx: 24, Vx: 6 }), r = anchorGroup(o); r.t.forEach((q, i) => expect(q).toBeCloseTo(i < 2 ? 1 : 3, 9)); near(r.limits.find(l => l.name === 'Tension with shear')!.ratio, r.rN > 0.2 && r.rV > 0.2 ? (r.rN + r.rV) / 1.2 : Math.max(r.rN, r.rV), 1e-9);
    const far = anchorGroup({ ...o, pts: pts.map(q => ({ x: q.x * 50, y: q.y * 50 })), T: 4, Mx: 0, Vx: 0 }); near(far.ANc, 4 * 900, 1e-9); expect(() => anchorGroup(one({ My: 5 }))).toThrow(/column/); expect(() => readRod('3/4 in A999')).toThrow();
  });
});
