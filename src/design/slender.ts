/**
 * Slender column with any section by the moment magnification of ACI 318-19, 6.6.4, and its strength from the exact interaction
 * surface. The magnification itself is `magnify` of column.ts, the same function as in Column Check and Concrete Design. Pounds, inches.
 *
 *   6.2.5.1   slenderness counts above klu/r = 34 + 12 M1/M2 <= 40 (nonsway; M1/M2 negative for single curvature) and 22 (sway)
 *   6.6.4.6   sway frame: M = Mns + δs Ms at both ends, δs = 1/(1 − Q), or 1/(1 − ΣPu/(0.75 ΣPc))
 *   6.6.4.5   along the length: Mc = δns M2, δns = Cm/(1 − Pu/(0.75 Pc)) >= 1, M2 >= Pu (0.6 + 0.03 h) about one axis at a time
 *   6.2.5.3   second-order over first-order moments at most 1.4
 *
 * End moments are moments of the section, positive for compression above (My) or on the right (Mz) at both ends, as in a moment diagram:
 * two values of the same sign bend the column in single curvature.
 */
import { axialLimits, Capacity, capacity, grossArea, magnify, Slender } from './column';
import { bondedOnly, needStress, RCSection } from './section';

type Two = [number, number];
export interface SlenderColumnInput {
  /** Unsupported length [in], effective length factor without sidesway and, in a sway frame, with it, for bending about y and z. */ lu: Two; k: Two; kSway: Two | null; Pu: number;
  /** First-order end moments [lb·in] at both ends without sidesway, and from the loads that cause sidesway. */ My: Two; Mz: Two; MyS: Two; MzS: Two; betaDns: number; stiffness: 'a' | 'b' | 'c'; transverse: boolean;
  /** Sway frame: stability index Q, or the sums of the story, for y and z (null = not given). */ sway: boolean; Q: Two | null; sumPu: Two | null; sumPc: Two | null;
}
export interface SlenderAxis { axis: 'y' | 'z'; h: number; lu: number; k: number; kSway: number | null; /** Sway magnifier and where it comes from. */ ds: number; dsBy: 'Q' | 'ΣP' | 'none'; /** End moments with δs; the larger one, its first-order value, the smaller one. */ M: Two; M2: number; M1: number; first: number; s: Slender; /** Moment of design, and its share of the first-order one (6.2.5.3). */ Mc: number; growth: number }
export interface SlenderResult { y: SlenderAxis; z: SlenderAxis; /** Governing moments with their signs and what they are. */ Muy: number; Muz: number; what: string; cap: Capacity; rho: number; ratio: number; ok: boolean; fails: string[]; notes: string[] }
const k3 = (x: number) => `${(x / 1000).toPrecision(3)} kip (${(x * 0.0044482216).toPrecision(3)} kN)`;
export function slenderColumn(s: RCSection, o: SlenderColumnInput): SlenderResult {
  bondedOnly(s, 'the stress of Table 20.3.2.4.1 is for bending without axial force.'); needStress(s); const need = (ok: boolean, why: string) => { if (!ok) throw new Error(why); }, c = s.col, lim = axialLimits(c), notes: string[] = [], fails: string[] = [];
  need(o.lu.every(x => x >= 0), 'The unsupported length cannot be negative'); need(o.k.every(x => x > 0 && x <= 1.0001), 'k is the effective length factor without sidesway, between 0 and 1 (6.6.4.4.3). Give the one with sidesway in k Sway.'); need(o.betaDns >= 0 && o.betaDns <= 1, 'The sustained share βdns lies between 0 and 1');
  need(Math.abs(s.g.Iyz) < 0.02 * Math.min(s.g.Iy, s.g.Iz), 'The axes of this section are not its principal axes, so it buckles about an inclined axis. That is not covered: turn the section, or use a second-order analysis.');
  if (o.sway) { need(!!o.Q || (!!o.sumPu && !!o.sumPc), 'A sway frame needs the stability index Q of the story, or both Sum Pu and Sum Pc of all its columns (6.6.4.6.2)'); need(!!o.kSway && o.kSway.every(x => x >= 1), 'A sway frame needs k Sway, the effective length factor with sidesway, at least 1 (6.6.4.4.3)'); }
  else { need([...o.MyS, ...o.MzS].every(x => x === 0), 'Moments from sidesway are given, but Sway is off'); if (o.Q && o.Q.some(q => q > 0.05)) notes.push('Q is more than 0.05: this is a sway frame (6.6.4.3). Turn Sway on.'); }
  if (o.transverse) notes.push('Transverse loads: give the largest moment along the column as one of the two end moments (6.6.4.5.3(b)).');
  if (s.strands.length) notes.push('Prestressed column: the stiffness formulas of 6.6.4.4.4 were made for columns with 1 to 8 % of bars. For slender prestressed columns a second-order analysis is better.');
  const axis = (ax: 'y' | 'z', i: 0 | 1): SlenderAxis => {
    const ns = ax === 'y' ? o.My : o.Mz, sw = ax === 'y' ? o.MyS : o.MzS, h = ax === 'y' ? c.h : c.b; let ds = 1, dsBy: SlenderAxis['dsBy'] = 'none';
    if (o.sway) {
      const byQ = () => { const q = o.Q![i]; need(q >= 0 && q < 1, 'The stability index Q lies between 0 and 1; at 1 the story is unstable'); return 1 / (1 - q); }, byP = () => { const a = o.sumPu![i], b = o.sumPc![i]; need(a >= Math.max(0, o.Pu) * 0.999 && b > 0, 'Sum Pu is the load of all columns of the story, so it cannot be less than Pu, and Sum Pc must be positive'); need(a < 0.75 * b, `ΣPu = ${k3(a)} is not less than 0.75ΣPc = ${k3(0.75 * b)}: the story is unstable (6.6.4.6.2).`); return Math.max(1, 1 / (1 - a / (0.75 * b))); };
      if (o.sumPu && o.sumPc) { ds = byP(); dsBy = 'ΣP'; } if (o.Q) { const q = byQ(); if (q > 1.5 && dsBy === 'none') throw new Error(`δs = 1/(1 − Q) is ${q.toFixed(2)}, more than 1.5: then only ΣPu with ΣPc, or a second-order analysis, may be used (6.6.4.6.2).`); if (q <= 1.5 && q > ds) { ds = q; dsBy = 'Q'; } else if (dsBy === 'none') { ds = q; dsBy = 'Q'; }
        // Both are estimates of the same thing. Far apart, one of the inputs is wrong, and the smaller one must not pass.
        if (o.sumPu && o.sumPc) { const p = byP(); if (q > 1.5 && p <= 1.5 && q > 1.2 * p) fails.push(`Q = ${o.Q[i].toFixed(2)} for bending about ${ax} gives δs = ${q.toFixed(2)}, but ΣPu and ΣPc give only ${p.toFixed(2)}. They describe the same story, so one of them is wrong. Correct it, or use a second-order analysis.`); else if (Math.max(p, q) > 1.2 * Math.min(p, q)) notes.push(`δs about ${ax} is ${q.toFixed(2)} from Q and ${p.toFixed(2)} from ΣPu and ΣPc${q > 1.5 ? '; above 1.5 only the second is allowed (6.6.4.6.2)' : ''}. Check the inputs.`); } }
    }
    const M: Two = [ns[0] + ds * sw[0], ns[1] + ds * sw[1]], j = Math.abs(M[1]) >= Math.abs(M[0]) ? 1 : 0, M2 = M[j], M1 = M[1 - j], first = Math.max(Math.abs(ns[0] + sw[0]), Math.abs(ns[1] + sw[1]));
    // ACI counts M1/M2 negative for single curvature, which here is two moments of the same sign.
    const sl = magnify(c, ax, { lu: o.lu[i], k: o.k[i], Pu: o.Pu, M1: -M1, M2: M2 || 1e-9, transverse: o.transverse, betaDns: o.betaDns, stiffness: o.stiffness, Ec: s.Ec, ...(o.sway ? { kSway: o.kSway![i] } : {}) });
    if (sl.tooSlender) throw new Error(`Pu = ${k3(o.Pu)} is not less than 0.75Pc = ${k3(0.75 * sl.Pc)} for bending about ${ax}: the column buckles in the magnification of 6.6.4.5.2. Enlarge the section or shorten the column.`);
    const Mc = Math.max(sl.Mc, Math.abs(M2)), base = Math.max(first, sl.slender ? sl.M2min : 0); return { axis: ax, h, lu: o.lu[i], k: o.k[i], kSway: o.sway ? o.kSway![i] : null, ds, dsBy, M, M2, M1, first, s: sl, Mc, growth: base > 0 ? Math.max(Mc, sl.slender ? sl.delta * base : 0) / base : 1 };
  }, y = axis('y', 0), z = axis('z', 1);
  // Cases for the interaction surface: both ends as they are, and the magnified moments with the minimum about one axis at a time.
  const cases: { y: number; z: number; what: string }[] = [0, 1].map(e => ({ y: y.M[e], z: z.M[e], what: `moments at the ${e ? 'end' : 'start'} of the column` })), signs = (m: number) => (m === 0 ? [1, -1] : [Math.sign(m)]);
  if (y.s.slender || z.s.slender) { const Y = y.s.delta * y.M2, Z = z.s.delta * z.M2; cases.push({ y: Y, z: Z, what: 'magnified moments along the column' }); if (y.s.slender) for (const q of signs(y.M2)) cases.push({ y: q * y.Mc, z: Z, what: 'magnified moments, with the minimum moment about y' }); if (z.s.slender) for (const q of signs(z.M2)) cases.push({ y: Y, z: q * z.Mc, what: 'magnified moments, with the minimum moment about z' }); }
  let best: { q: typeof cases[number]; cap: Capacity } | null = null; for (const q of cases) { const cap = capacity(c, o.Pu, q.y, q.z); if (!best || cap.ratio > best.cap.ratio * (1 + 1e-9)) best = { q, cap }; }
  const { q, cap } = best!, rho = lim.Ast / grossArea(c), ratio = cap.ratio; if (ratio > 1) fails.push('The magnified moments with Pu lie outside the strength of the section.');
  for (const a of [y, z]) if (a.growth > 1.4 * (1 + 1e-6)) fails.push(`Second-order effects increase the moment about ${a.axis} by the factor ${a.growth.toFixed(2)}, more than 1.4 (6.2.5.3): the column or the frame is too slender and must be made stiffer.`);
  if (!s.strands.length && (rho < 0.01 - 1e-9 || rho > 0.08 + 1e-9)) fails.push(`The steel is ${(100 * rho).toFixed(2)} % of the section; columns need 1 % to 8 % (10.6.1.1).`);
  return { y, z, Muy: q.y, Muz: q.z, what: q.what, cap, rho, ratio, ok: !fails.length, fails, notes };
}
