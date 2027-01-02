/**
 * Concentrated forces on the flanges and the web of I-shapes by AISC 360-22 (or 360-16), Section J10. Kips, inches, ksi.
 *
 *   J10-1          flange local bending   6.25 Fyf tf²                                          φ 0.90  Ω 1.67   half within 10 tf of the end
 *   J10-2, J10-3   web local yielding     Fyw tw (5k + lb);  (2.5k + lb) within d of the end    φ 1.00  Ω 1.50
 *   J10-4, J10-5   web local crippling    0.80 tw² [1 + 3 (lb/d)(tw/tf)^1.5] √(E Fyw tf/tw);  within d/2 of the end 0.40 tw² [1 + 3 (lb/d)(tw/tf)^1.5] √(…)
 *                                         for lb/d <= 0.2, with (4 lb/d − 0.2) in place of 3 lb/d above                         φ 0.75  Ω 2.00
 *   J10-6, J10-7   web sidesway buckling  Cr tw³ tf/h² [1 + 0.4 ((h/tw)/(Lb/bf))³]  or  Cr tw³ tf/h² [0.4 (…)³]                  φ 0.85  Ω 1.76
 *   J10-8          web compression buckling  24 tw³ √(E Fyw)/h                                   φ 0.90  Ω 1.67   half within d/2 of the end
 *   J10-9 to -12   panel zone             0.60 Fy dc tw, with (1.4 − α Pr/Py) above 0.4 Py;  with inelastic panel zones in the analysis
 *                                         0.60 Fy dc tw (1 + 3 bcf tcf²/(db dc tw)), with (1.9 − 1.2 α Pr/Py) above 0.75 Py      φ 0.90  Ω 1.67
 *   J10.8          stiffeners: width b + tw/2 >= bf/3, thickness >= half of the flange or plate that brings the force and >= b/16
 */
import { E_STEEL, Method } from './aisc360';
import { avail, availText, Limit, limit, need } from './limits';
import type { SteelShape } from './shapes';

export interface ForceInput {
  shape: SteelShape; Fy: number; /** Pull on the flange, push on the flange. */ T: number; C: number; /** Length of bearing along the member, and the width across it (flange or plate that brings the force). */ lb: number; bp: number; /** Distance from the force to the end of the member. */ x: number;
  /** A push on the opposite flange at the same place (moment connections on both sides, or a seated column). */ opposite: boolean;
  /** Web sidesway: 0 = flanges held against moving sideways (not checked), 1 = loaded flange held against rotation, 2 = not held. Lb: largest unbraced length of either flange at the load; yields = Mr reaches My there. */ sway: 0 | 1 | 2; Lb: number; yields: boolean;
  /** Panel zone: shear in it, depth of the beam, axial force of the column, and whether the analysis includes its deformation. */ V: number; db: number; Pr: number; inelastic: boolean;
  method: Method;
}
export interface ForceResult { limits: Limit[]; notes: string[]; fails: string[]; /** Force that the stiffeners have to take (0 = none needed), for the pull and for the push. */ needT: number; needC: number; stiffener: null | { A: number; b: number; t: number; full: boolean; why: string }; /** Thickness of web that is missing in the panel zone. */ doubler: number; Rt: number; Rc: number }
export function concentrated(o: ForceInput): ForceResult {
  const { shape: s, Fy, method: m } = o, k = s.k ?? s.tf, h = s.d - 2 * k, limits: Limit[] = [], notes: string[] = [], fails: string[] = []; need(s.kind === 'I' || s.kind === 'BU', 'Section J10 is written here for I-shapes only.'); need(o.lb >= 0 && o.x >= 0 && o.T >= 0 && o.C >= 0, 'Forces, the length of bearing and the distance to the end cannot be negative.'); need(Fy >= 30 && Fy <= 100, 'Fy is outside 30 to 100 ksi (207 to 690 MPa). Check the units.');
  const mk = (name: string, ref: string, dem: number, Rn: number, phi: number, om: number, lines: Limit['lines']) => { const R = avail(m, Rn, phi, om), l = limit(name, ref, 'F', dem, R, [...lines, f => availText(m, 'R_n', f.F(Rn), phi, om, f.F(R))]); limits.push(l); return R; };
  let Rt = Infinity, Rc = Infinity; const Cmax = Math.max(o.T, o.C);
  if (o.T > 0) { const near = o.x < 10 * s.tf, Rn = (near ? 0.5 : 1) * 6.25 * Fy * s.tf ** 2; if (o.bp > 0 && o.bp < 0.15 * s.bf) notes.push('Note: Flange local bending does not apply: the force acts on less than 15 % of the flange width (J10.1).'); else Rt = Math.min(Rt, mk('Flange local bending', 'J10.1', o.T, Rn, 0.9, 1.67, [f => `$R_n = 6.25F_{yf}t_f^2$ = 6.25 × ${f.s(Fy)} × ${f.d(s.tf)}² = ${f.F(6.25 * Fy * s.tf ** 2)}  (J10-1)${near ? `; half of it within $10t_f$ of the end: ${f.F(Rn)}` : ''}`])); }
  if (Cmax > 0) { const end = o.x <= s.d, lb = o.lb, Rn = Fy * s.tw * ((end ? 2.5 : 5) * k + lb), R = mk('Web local yielding', 'J10.2', Cmax, Rn, 1, 1.5, [f => `$R_n = F_{yw}t_w(${end ? '2.5' : '5'}k + l_b)$ = ${f.s(Fy)} × ${f.d(s.tw)} × (${end ? '2.5' : '5'} × ${f.d(k)} + ${f.d(lb)}) = ${f.F(Rn)}  (${end ? 'J10-3, at most $d$ from the end' : 'J10-2'})`]); Rt = Math.min(Rt, R); Rc = Math.min(Rc, R); }
  if (o.C > 0) {
    const end = o.x < s.d / 2, r = o.lb / s.d, big = end && r > 0.2, a = (big ? 4 * r - 0.2 : 3 * r) * (s.tw / s.tf) ** 1.5, q = Math.sqrt(E_STEEL * Fy * s.tf / s.tw), Rn = (end ? 0.4 : 0.8) * s.tw ** 2 * (1 + a) * q; Rc = Math.min(Rc, mk('Web local crippling', 'J10.3', o.C, Rn, 0.75, 2, [f => `$R_n = ${end ? '0.40' : '0.80'}t_w^2[1 + ${big ? '(4l_b/d - 0.2)' : '3(l_b/d)'}(t_w/t_f)^{1.5}]\\sqrt{EF_{yw}t_f/t_w}$ with $l_b/d$ = ${f.n(r)}: ${f.F(Rn)}  (${end ? (big ? 'J10-5b' : 'J10-5a') : 'J10-4'})`]));
    if (o.opposite) { const near = o.x < s.d / 2, Rn = (near ? 0.5 : 1) * 24 * s.tw ** 3 * Math.sqrt(E_STEEL * Fy) / h; Rc = Math.min(Rc, mk('Web compression buckling', 'J10.5', o.C, Rn, 0.9, 1.67, [f => `$R_n = 24t_w^3\\sqrt{EF_{yw}}/h$ with $h$ = ${f.d(h)}: ${f.F(Rn)}  (J10-8)${near ? ', half within $d/2$ of the end' : ''}`])); }
    if (o.sway) { need(o.Lb > 0, 'Web sidesway buckling needs Lb, the largest unbraced length of a flange at the load.'); const r = (h / s.tw) / (o.Lb / s.bf), lim = o.sway === 1 ? 2.3 : 1.7, Cr = o.yields ? 480000 : 960000; if (r > lim) notes.push(`Note: Web sidesway buckling does not apply: (h/tw)/(Lb/bf) = ${r.toFixed(2)} is more than ${lim} (J10.4).`); else { const Rn = Cr * s.tw ** 3 * s.tf / h ** 2 * ((o.sway === 1 ? 1 : 0) + 0.4 * r ** 3); mk('Web sidesway buckling', 'J10.4', o.C, Rn, 0.85, 1.76, [f => `$(h/t_w)/(L_b/b_f)$ = ${r.toFixed(3)} (at most ${lim}), $C_r$ = ${f.s(Cr)}: $R_n = (C_rt_w^3t_f/h^2)[${o.sway === 1 ? '1 + ' : ''}0.4(\\ldots)^3]$ = ${f.F(Rn)}  (${o.sway === 1 ? 'J10-6' : 'J10-7'})`]); } }
  }
  let doubler = 0; if (o.V > 0) {
    const Py = Fy * s.A, al = m === 'ASD' ? 1.6 : 1, r = al * Math.abs(o.Pr) / Py; if (o.inelastic) need(o.db > 0, 'The panel zone with inelastic deformation needs the depth of the beam.'); const add = o.inelastic ? 3 * s.bf * s.tf ** 2 / (o.db * s.d * s.tw) : 0, lim = o.inelastic ? 0.75 : 0.4, red = r <= lim ? 1 : o.inelastic ? 1.9 - 1.2 * r : 1.4 - r, Rn = Math.max(0, 0.6 * Fy * s.d * s.tw * (1 + add) * red), R = mk('Shear of the panel zone', 'J10.6', o.V, Rn, 0.9, 1.67, [f => `$\\alpha P_r/P_y$ = ${f.n(r)}${r <= lim ? ` (at most ${lim})` : ''}; $R_n = 0.60F_yd_ct_w${o.inelastic ? '[1 + 3b_{cf}t_{cf}^2/(d_bd_ct_w)]' : ''}${r > lim ? (o.inelastic ? '(1.9 - 1.2\\alpha P_r/P_y)' : '(1.4 - \\alpha P_r/P_y)') : ''}$ = ${f.F(Rn)}  (${o.inelastic ? (r <= lim ? 'J10-11' : 'J10-12') : r <= lim ? 'J10-9' : 'J10-10'})`]);
    if (o.V > R) { doubler = red > 0 ? (o.V - R) / avail(m, 0.6 * Fy * s.d * red, 0.9, 1.67) : Infinity; notes.push(!Number.isFinite(doubler) ? 'The axial force alone uses up the web in the panel zone, so no doubler can help: choose a larger column.' : `The panel zone needs a doubler of at least ${Number(doubler.toPrecision(3))} in (${(doubler * 25.4).toFixed(1)} mm) of the same steel, or diagonal stiffeners.`); }
  }
  const needT = Math.max(0, o.T - Rt), needC = Math.max(0, o.C - Rc), N = Math.max(needT, needC), bp = o.bp > 0 ? o.bp : s.bf, tp = o.lb; let stiffener: ForceResult['stiffener'] = null;
  if (N > 0) { const b = Math.max(0, bp / 3 - s.tw / 2), A = N / avail(m, Fy, 0.9, 1.67), t = Math.max(tp / 2, b / 16, b > 0 ? A / (2 * b) : 0), full = o.C > 0 && o.opposite && limits.some(l => l.name.startsWith('Web compression') && !l.ok); stiffener = { A, b, t, full, why: needT >= needC ? 'pull' : 'push' }; notes.push(`A pair of stiffeners is needed for ${Number(N.toPrecision(3))} kip (${(N * 4.44822).toFixed(0)} kN): each at least ${Number(b.toPrecision(3))} in (${(b * 25.4).toFixed(0)} mm) wide and ${Number(t.toPrecision(3))} in (${(t * 25.4).toFixed(1)} mm) thick, of the same steel, ${full ? 'over the full depth of the web' : 'over at least half of the depth'} (J10.8). Their welds are not checked here.`); }
  if (o.T > 0 && o.C > 0) notes.push('Note: The pull and the push are checked at their own flanges, each for the same length of bearing.'); if (o.x < s.d && o.C + o.T > 0) notes.push('The force acts near the end of the member. An unframed end that is free to twist needs full-depth stiffeners (J10.7).');
  return { limits, notes, fails, needT, needC, stiffener, doubler, Rt, Rc };
}
