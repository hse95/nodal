/** Section J10 against AISC II.B-1 (v16.0, values listed by SDS2: techsupport.sds2.com/main/Engineering/AISC16/AISC-II.B-1.htm), laboratory shapes and the equations by hand. */
import { describe, it, expect } from 'vitest';
import { concentrated, ForceInput } from '../src/design/conn-forces';
import { findShape } from '../src/design/shapes';
const near = (x: number, y: number, tol = 0.005) => expect(Math.abs(x / y - 1), `${x} and ${y}`).toBeLessThan(tol);
const base: ForceInput = { shape: findShape('W14x99')!, Fy: 50, T: 161, C: 161, lb: 0.75, bp: 7, x: 100, opposite: false, sway: 0, Lb: 0, yields: false, V: 0, db: 18, Pr: 0, inelastic: false, method: 'LRFD' };
const get = (o: ForceInput, n: string) => concentrated(o).limits.find(l => l.name.startsWith(n))!.strength;

describe('concentrated forces', () => {
  it('AISC II.B-1: column W14x99 under the flange plates of a W18x50', () => {
    for (const [method, k] of [['LRFD', 0], ['ASD', 1]] as ['LRFD' | 'ASD', 0 | 1][]) { const o = { ...base, method, V: 100 }; near(get(o, 'Flange local bending'), [171, 114][k]); near(get(o, 'Web local yielding'), [186, 124][k]); near(get(o, 'Web local crippling'), [233, 155][k]); near(get(o, 'Shear of the panel zone'), [185.9, 123.7][k]); }
    expect(concentrated(base).stiffener).toBeNull();
  });
  it('theoretical strengths in a test report (ej.aisc.org/index.php/engj/article/download/1176/1175) of W12x26 and W16x31 for Fy = 55 ksi', () => {
    // Nominal values of the paper, lb = 1/2 in.: crippling 74.7 kip and buckling 34 kip (W12x26); buckling 44.3 kip (W16x31).
    const o = { ...base, Fy: 55, lb: 0.5, opposite: true, T: 0, C: 10 }, s = findShape('W12x26')!; expect(get({ ...o, shape: s }, 'Web compression') / 0.9).toBeGreaterThan(30); near(get({ ...o, shape: s }, 'Web local crippling') / 0.75, 74.7, 0.06); near(get({ ...o, shape: findShape('W16x31')! }, 'Web compression') / 0.9, 44.3, 0.06);
  });
  it('near the end, sidesway, panel zone with axial force, and what the stiffeners need', () => {
    const s = base.shape, k = s.k!, h = s.d - 2 * k; near(get({ ...base, x: 5 }, 'Flange local bending'), 0.5 * 0.9 * 6.25 * 50 * s.tf ** 2, 1e-9); near(get({ ...base, x: 5 }, 'Web local yielding'), 50 * s.tw * (2.5 * k + 0.75), 1e-9);
    near(get({ ...base, x: 5, lb: 4 }, 'Web local crippling'), 0.75 * 0.4 * s.tw ** 2 * (1 + (4 * 4 / s.d - 0.2) * (s.tw / s.tf) ** 1.5) * Math.sqrt(29000 * 50 * s.tf / s.tw), 1e-9);
    const w = findShape('W24x55')!, hw = w.d - 2 * w.k!, r = hw / w.tw / (480 / w.bf); near(get({ ...base, shape: w, sway: 1, Lb: 480 }, 'Web sidesway'), 0.85 * 960000 * w.tw ** 3 * w.tf / hw ** 2 * (1 + 0.4 * r ** 3), 1e-9); expect(concentrated({ ...base, shape: w, sway: 2, Lb: 60 }).notes.join()).toMatch(/does not apply/); expect(h).toBeGreaterThan(0);
    near(get({ ...base, V: 10, Pr: 0.6 * 50 * s.A }, 'Shear of the panel'), 0.9 * 0.6 * 50 * s.d * s.tw * 0.8, 1e-9); near(get({ ...base, V: 10, inelastic: true }, 'Shear of the panel'), 0.9 * 0.6 * 50 * s.d * s.tw * (1 + 3 * s.bf * s.tf ** 2 / (18 * s.d * s.tw)), 1e-9);
    const q = concentrated({ ...base, T: 200, V: 220 }); near(q.needT, 200 - 0.9 * 6.25 * 50 * s.tf ** 2, 1e-9); near(q.stiffener!.A, q.needT / 45, 1e-9); expect(q.stiffener!.t).toBeGreaterThanOrEqual(0.375); near(concentrated({ ...base, V: 220, shape: { ...s, tw: s.tw + q.doubler } }).limits.find(l => l.name.startsWith('Shear of'))!.ratio, 1, 1e-6);
  });
});
