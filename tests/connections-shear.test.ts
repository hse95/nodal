/** Single plates, double angles and copes against the AISC design examples (values as listed by SDS2 and SkyCiv, see the links) and papers. */
import { describe, it, expect } from 'vitest';
import { readBolt } from '../src/design/conn-bolts';
import { copeFlexure, doubleAngle, shearTab, TabInput, blockShear, plateFlexure, copedSection } from '../src/design/conn-shear';
import { findShape } from '../src/design/shapes';
const near = (x: number, y: number, tol = 0.005) => expect(Math.abs(x / y - 1), `${x} and ${y}`).toBeLessThan(tol);
type L = { name: string; strength: number; ratio: number }[];
const get = (l: L, t: string) => { const q = l.find(x => x.name.startsWith(t)); if (!q) throw new Error(`${t} not in ${l.map(x => x.name).join(' | ')}`); return q; };
const W = (n: string) => findShape(n)!;
/** AISC II.A-18, v16.0: W18x35 to W21x62, PL 1/4 x 11-1/2, four 3/4 in. A325-N, cope of 2 in. (techsupport.sds2.com/main/Engineering/AISC16/AISC-II.A-18.htm). */
const tab: TabInput = { V: 39.8, bolt: readBolt('3/4 in A325-N'), holes: 'STD', n: 4, m: 1, s: 3, g: 3, a: 3, t: 0.25, L: 11.5, Fy: 50, Fu: 65, Lev: 1.25, Leh: 1.5, w: 0.1875, FEXX: 70, beam: { shape: W('W18x35'), Fy: 50, Fu: 65, Leh: 2, Lev: 1.5, setback: 0.5, cope: { c: 4.25, top: 2, bottom: 0 } }, support: { t: 0.4, Fu: 65 }, config: 0, method: 'LRFD', edition: '360-22' };

describe('single plate', () => {
  it('AISC II.A-18, LRFD and ASD', () => {
    const r = shearTab(tab), a = shearTab({ ...tab, method: 'ASD' }); expect(r.extended).toBe(false); expect(r.e).toBe(1.5); near(r.C, 3.54); expect(r.fails).toEqual([]);
    for (const [n, u, s] of [['Shear rupture of the plate', 58.5, 39.0], ['Block shear of the plate', 65.4, 43.6], ['Shear yielding of the plate', 86.3, 57.5], ['Shear yielding of the coped web', 141.3, 94.2], ['Shear rupture of the coped web', 107.1, 71.4], ['Block shear of the coped web', 88.2, 58.7], ['Shear rupture of the support', 269.1, 179.4], ['Bolts in shear', 63.7, 42.5]] as [string, number, number][]) { near(get(r.limits, n).strength, u); near(get(a.limits, n).strength, s); }
  });
  it('beam web with 2-1/2 in. to its end (the SDS2 value), and the plate of AISC II.B-1', () => {
    near(get(shearTab({ ...tab, beam: { ...tab.beam, Leh: 2.5 } }).limits, 'Block shear of the coped web').strength, 95.4);
    const r = shearTab({ ...tab, V: 42, bolt: readBolt('7/8 in A325-N'), n: 3, t: 0.375, L: 9, Lev: 1.5, Leh: 2, w: 0.25, beam: { ...tab.beam, shape: W('W18x50'), cope: null } });
    near(get(r.limits, 'Shear yielding of the plate').strength, 101); near(get(r.limits, 'Shear rupture of the plate').strength, 65.8); near(get(r.limits, 'Block shear of the plate').strength, 82.2); near(get(r.limits, 'Shear in the beam web').strength, 191.7);
  });
  it('plates of 36 ksi: ASD example in the SkyCiv documentation', () => { const r = shearTab({ ...tab, V: 33, method: 'ASD', Fy: 36, Fu: 58, Leh: 1.5, beam: { ...tab.beam, shape: W('W16x50'), cope: null } }); near(get(r.limits, 'Shear yielding of the plate').strength, 41.4); near(get(r.limits, 'Shear rupture of the plate').strength, 34.8); });
  it('the extended configuration is chosen where the limits of the conventional one end', () => {
    const x = shearTab({ ...tab, a: 9 }); expect(x.extended).toBe(true); expect(x.e).toBe(9); expect(x.why).toMatch(/3.5 in/); expect(shearTab({ ...tab, m: 2 }).e).toBe(4.5); expect(shearTab({ ...tab, t: 0.5, beam: { ...tab.beam, shape: W('W18x106') } }).why).toMatch(/thicker/);
    // Shear with bending, by hand: M = Va, Mc = 0.9 Fy t L²/4, Vc = 0.6 Fy t L.
    const V = tab.V, Mc = 0.9 * 50 * 0.25 * 11.5 ** 2 / 4, Vc = 0.6 * 50 * 0.25 * 11.5; near(get(x.limits, 'Shear with bending').ratio, (V / Vc) ** 2 + (V * 9 / Mc) ** 2, 1e-9);
    expect(shearTab({ ...tab, Lev: 0.9, L: 10.8 }).fails.join()).toMatch(/Table J3.4/); expect(shearTab({ ...tab, w: 0.1 }).fails.join()).toMatch(/Table J2.4/);
  });
});
describe('double angle', () => {
  it('AISC II.A-1A, v16.0: eight rows, angles of 5/16 in.', () => {
    for (const [method, k] of [['LRFD', 0], ['ASD', 1]] as ['LRFD' | 'ASD', 0 | 1][]) { const r = doubleAngle({ V: k ? 151 : 226, bolt: readBolt('3/4 in A325-N'), holes: 'STD', n: 8, s: 3, t: 0.3125, L: 23.5, Fy: 50, Fu: 65, Lev: 1.25, Leh: 1.375, Leo: 1.375, beam: { shape: W('W36x231'), Fy: 50, Fu: 65, Leh: 1.75, Lev: 0, cope: null, setback: 0.5 }, support: { t: 0.71, Fu: 65, both: false }, method, edition: '360-22' }); expect(r.fails).toEqual([]);
      near(get(r.limits, 'Shear yielding').strength, [441, 294][k]); near(get(r.limits, 'Shear rupture').strength, [302, 201][k]); near(get(r.limits, 'Block shear').strength, [315, 210][k]); near(get(r.limits, 'Bearing and tearout of the angles').strength, [15.5, 10.3][k]); near(get(r.limits, 'Bearing and tearout of the beam web').strength, [66.7, 44.5][k]); near(get(r.limits, 'Bearing on the support').strength, [62.3, 41.5][k]); near(get(r.limits, 'Bolts at the support').strength, [286.3, 190.9][k]); }
  });
});
describe('coped beam', () => {
  it('W18x35 with a cope of 7-1/2 in. (Dowswell 2018, Engineering Journal): Mn about 1030 kip-in', () => {
    const s = W('W18x35'), q = copedSection(s, 2), r = copeFlexure(s, 50, 70, { c: 7.5, top: 2, bottom: 0 }, 8, 'LRFD'); near(q.S, 18.2, 0.02); near(q.Z, 32.1, 0.02); near(r.strength, 927, 0.02); near(r.demand, 560, 1e-9);
  });
  it('block shear and plate bending by hand', () => { near(blockShear(50, 65, { Agv: 7.875, Anv: 5.25, Ant: 3, Ubs: 1 }) * 0.75, 300, 0.002); const p = plateFlexure(0.5, 12, 1, 1, 36); expect(p.Mn).toBeCloseTo(36 * 0.5 * 144 / 4, 9); expect(plateFlexure(0.25, 12, 30, 1, 36).Mn).toBeLessThan(0.3 * plateFlexure(0.25, 12, 30, 1, 36).Mp); });
});
