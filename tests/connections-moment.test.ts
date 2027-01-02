/** Flange-plated moment connection against AISC II.B-1 (v16.0; values listed by SDS2, techsupport.sds2.com/main/Engineering/AISC16/AISC-II.B-1.htm), and gussets by hand. */
import { describe, it, expect } from 'vitest';
import { flangePlates, FlangePlateInput, gusset, GussetInput } from '../src/design/conn-moment';
import { readBolt } from '../src/design/conn-bolts';
import { findShape } from '../src/design/shapes';
const near = (x: number, y: number, tol = 0.006) => expect(Math.abs(x / y - 1), `${x} and ${y}`).toBeLessThan(tol);
const a: FlangePlateInput = { beam: findShape('W18x50')!, column: findShape('W14x99')!, Fyb: 50, Fub: 65, Fyc: 50, Fuc: 65, M: 252 * 12, V: 42, Pr: 0, Vs: 0, M2: 0, bolt: readBolt('7/8 in A325-N'), holes: 'STD', n: 4, s: 3, g: 4, Le: 1.5, Lb: 1.25, a: 2, bp: 7, tp: 0.75, Fyp: 50, Fup: 65, w: 0.375, FEXX: 70, nw: 3, sw: 3, Lev: 1.5, Leh: 2, tw: 0.375, ww: 0.25, x: 100, method: 'LRFD', edition: '360-22' };
const get = (l: { name: string; strength: number; demand: number }[], n: string) => { const q = l.find(x => x.name.startsWith(n)); if (!q) throw new Error(`${n}: ${l.map(x => x.name).join(' | ')}`); return q; };

describe('flange-plated moment connection', () => {
  it('AISC II.B-1, LRFD and ASD', () => {
    for (const [method, k] of [['LRFD', 0], ['ASD', 1]] as ['LRFD' | 'ASD', 0 | 1][]) { const r = flangePlates({ ...a, method, M: (k ? 168 : 252) * 12, V: k ? 28 : 42 }); expect(r.fails).toEqual([]); for (const [n, v] of [['Beam at the holes', [318 * 12, 211 * 12]], ['Bolts of a flange', [194.8, 130]], ['Flange plate in tension, yield', [236.3, 157]], ['Flange plate in tension, rupture', [183, 122]], ['Block shear of the flange plate', [300, 200]], ['Block shear of the beam flange', [294, 197]], ['Flange plate in compression', [237, 157]], ['Bolts of the web', [73.1, 48.7]], ['Shear yielding of the web plate', [101, 67.3]], ['Shear rupture of the web plate', [65.9, 43.9]], ['Block shear of the web plate', [82.2, 54.9]], ['Column: flange local bending', [171, 114]], ['Column: web local yielding', [186, 124]], ['Column: web local crippling', [233, 155]], ['Column: shear of the panel', [185.9, 123.7]]] as [string, number[]][]) near(get(r.limits, n).strength, v[k]); near(get(r.limits, 'Bearing and tearout of the web plate').strength, [22.6, 15.1][k]); }
    near(get(flangePlates(a).limits, 'Fillets of the flange plate').strength, 175.4);
  });
  it('the weakest pattern of block shear is found, and the rules are named', () => { expect(flangePlates({ ...a, g: 2.5 }).limits.find(l => l.name.startsWith('Block shear of the flange plate'))!.lines[0]({} as any)).toMatch(/between|one line|outer/); expect(flangePlates({ ...a, w: 0.1 }).fails.join()).toMatch(/Table J2.4/); expect(flangePlates({ ...a, M: 500 * 12 }).column.stiffener).not.toBeNull(); });
});
describe('gusset', () => {
  const g: GussetInput = { T: 100, C: 80, t: 0.5, Fy: 50, Fu: 65, bolt: readBolt('3/4 in A325-N'), n: 4, m: 2, s: 3, g: 4, Le: 1.5, L: 0, planes: 1, w: 0, FEXX: 70, lines: 0, wmax: 0, l1: 10, l2: 12, l3: 8, c: 6, type: 2, method: 'LRFD', edition: '360-22' };
  it('Whitmore width, rupture, block shear and buckling by hand', () => {
    const r = gusset(g), W = 4 + 18 * Math.tan(Math.PI / 6); near(r.Lw, W, 1e-12); near(get(r.limits, 'Yielding on').strength, 0.9 * 50 * W * 0.5, 1e-9); near(get(r.limits, 'Rupture on').strength, 0.75 * 65 * (W - 1.75) * 0.5, 1e-9); near(get(r.limits, 'Block shear').strength, 0.75 * (Math.min(0.6 * 65 * 2 * (10.5 - 3.5 * 0.875), 0.6 * 50 * 21) + 65 * 3.125) * 0.5, 1e-9);
    const s = 0.6 * 10 / (0.5 / Math.sqrt(12)), Fe = Math.PI ** 2 * 29000 / s ** 2; near(get(r.limits, 'Buckling').strength, 0.9 * 0.658 ** (50 / Fe) * 50 * W * 0.5, 1e-9);
    // Dowswell 2006, Table 2: 36 ksi, 1/4 in., width 7.62 in.: 68.6 kip.  Compact limit for c = 6, l1 = 10 in., 36 ksi: 0.49 in.
    near(get(gusset({ ...g, Fy: 36, t: 0.25, wmax: 7.62, C: 0 }).limits, 'Yielding on').strength / 0.9, 68.6, 0.001); near(gusset({ ...g, Fy: 36, type: 0 }).tb, 0.493, 0.005); expect(gusset({ ...g, Fy: 36, type: 0 }).limits.some(l => l.name.includes('compact'))).toBe(true); const thin = gusset({ ...g, Fy: 36, type: 0, t: 0.25 }); expect(thin.K).toBe(1); near(thin.Lc, 10, 1e-12);
    const w = gusset({ ...g, n: 0, bolt: null, L: 8, g: 6, w: 0.25, lines: 4 }); near(get(w.limits, 'Welds').strength, 0.75 * 4 * 8 * 42 * 0.70710678 * 0.25, 1e-6); near(w.Lw, 6 + 16 * Math.tan(Math.PI / 6), 1e-9); expect(() => gusset({ ...g, l1: 0 })).toThrow(/l1/);
  });
});
