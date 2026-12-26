/**
 * The code checks written out step by step: clause, equation, the numbers put into it, and the result, in the
 * project's units. Nothing is computed anew here except quotients that show how a result comes about; the values
 * come from the checks themselves (steel.ts in kip and inches, concrete.ts in pounds and inches).
 */
import type { CalcSheet } from '../core/types';
import type { UnitSystem } from '../fe/units';
import type { WShape, SteelCheck, SteelInput } from './steel';
import type { BeamInput, BeamCheck } from './concrete';

const IN = 0.0254, KIP = 4448.2216152605, KSI = KIP / IN ** 2;
/** Four significant digits, without exponents for ordinary sizes. */
export const n4 = (x: number): string => { if (!Number.isFinite(x)) return '∞'; if (x === 0 || Math.abs(x) < 1e-12) return '0'; const a = Math.abs(x); return a >= 1000 && a < 1e7 ? String(Math.round(x)) : a >= 1e7 || a < 1e-4 ? x.toExponential(3) : String(parseFloat(x.toPrecision(4))); };

function show(u: UnitSystem) {
  const lab = (s: string) => ` ${s}`;
  return {
    stress: (ksi: number) => n4(ksi * KSI / u.stress.f) + lab(u.stress.label), force: (kip: number) => n4(kip * KIP / u.force.f) + lab(u.force.label), moment: (kipin: number) => n4(kipin * KIP * IN / u.moment.f) + lab(u.moment.label),
    len: (inch: number) => n4(inch * IN / u.len.f) + lab(u.len.label), dim: (inch: number) => n4(inch * IN / u.dim.f) + lab(u.dim.label), area: (in2: number) => n4(in2 * IN ** 2 / u.area.f) + lab(u.area.label), mod: (in3: number) => n4(in3 * IN ** 3 / u.modulus.f) + lab(u.modulus.label),
  };
}
const verdict = (r: number) => (r <= 1 ? '≤ 1, OK' : '> 1, not OK');

export function steelCalc(s: WShape, r: SteelCheck, o: SteelInput, u: UnitSystem): CalcSheet {
  const q = show(u), E = o.E ?? 29000, Fy = o.Fy, L = r.method === 'LRFD', Cb = o.Cb ?? 1, Pr = o.Pr ?? 0, Mrx = Math.abs(o.Mrx ?? 0), Mry = Math.abs(o.Mry ?? 0), Vr = Math.abs(o.Vr ?? 0);
  /** The step from nominal to available strength. */
  const avail = (name: string, nominal: string, value: string, phi = 0.9, omega = 1.67) => (L ? `$\\phi ${name}$ = ${phi.toFixed(2)} × ${nominal} = ${value}` : `$${name}/\\Omega$ = ${nominal} / ${omega.toFixed(2)} = ${value}`);
  const rootEF = Math.sqrt(E / Fy), kx = o.Lcx / s.rx, ky = o.Lcy / s.ry, lim = 4.71 * rootEF, steps: CalcSheet['steps'] = [];
  if (Pr < 0) {
    const lines = [`$L_{cx}/r_x$ = ${q.len(o.Lcx)} / ${q.dim(s.rx)} = ${n4(kx)}; $L_{cy}/r_y$ = ${q.len(o.Lcy)} / ${q.dim(s.ry)} = ${n4(ky)}; the larger governs: $L_c/r$ = ${n4(r.slenderness)}`];
    if (r.slenderness > 0) {
      lines.push(`$F_e = \\pi^2 E/(L_c/r)^2$ = π² × ${q.stress(E)} / ${n4(r.slenderness)}² = ${q.stress(r.Fe)}  (E3-4)`);
      lines.push(r.slenderness <= lim ? `$L_c/r \\le 4.71\\sqrt{E/F_y}$ = ${n4(lim)}, so $F_{cr} = 0.658^{F_y/F_e} F_y$ = ${q.stress(r.Fcr)}  (E3-2)` : `$L_c/r$ > $4.71\\sqrt{E/F_y}$ = ${n4(lim)}, so $F_{cr} = 0.877 F_e$ = ${q.stress(r.Fcr)}  (E3-3)`);
    } else lines.push(`The effective lengths are zero, so $F_{cr} = F_y$ = ${q.stress(Fy)}`);
    lines.push(r.Ae < s.A - 1e-9 ? `Slender elements: $A_e$ = ${q.area(r.Ae)} (Section E7) instead of $A_g$ = ${q.area(s.A)}` : `$A_e = A_g$ = ${q.area(s.A)}`);
    lines.push(`$P_n = F_{cr} A_e$ = ${q.stress(r.Fcr)} × ${q.area(r.Ae)} = ${q.force(r.Pn)}`, avail('P_n', q.force(r.Pn), q.force(r.Pc)), `$P_r/P_c$ = ${q.force(-Pr)} / ${q.force(r.Pc)} = ${r.ratios.axial.toFixed(3)}  ${verdict(r.ratios.axial)}`);
    steps.push({ ref: r.slenderInCompression ? 'E3, E7' : 'E3', title: 'Flexural buckling in compression', lines });
  } else if (Pr > 0) steps.push({ ref: 'D2', title: 'Tension yielding of the gross section', lines: [`$P_n = F_y A_g$ = ${q.stress(Fy)} × ${q.area(s.A)} = ${q.force(Fy * s.A)}`, avail('P_n', q.force(Fy * s.A), q.force(r.Pt)), `$P_r/P_c$ = ${q.force(Pr)} / ${q.force(r.Pt)} = ${r.ratios.axial.toFixed(3)}  ${verdict(r.ratios.axial)}`] });
  if (Mrx > 0) {
    const lines = [`Flange $b_f/2t_f$ = ${n4(r.lamF)} (${r.flange}), web $h/t_w$ = ${n4(r.lamW)} (${r.web})`, `$M_p = F_y Z_x$ = ${q.stress(Fy)} × ${q.mod(s.Zx)} = ${q.moment(r.Mp)}  (F2-1)`, `$L_p = 1.76 r_y \\sqrt{E/F_y}$ = 1.76 × ${q.dim(s.ry)} × ${n4(rootEF)} = ${q.len(r.Lp)}  (F2-5); $L_r$ = ${q.len(r.Lr)}  (F2-6)`];
    if (o.Lb <= r.Lp) lines.push(`$L_b$ = ${q.len(o.Lb)} ≤ $L_p$: no lateral-torsional buckling`);
    else if (o.Lb <= r.Lr) lines.push(`$L_p$ < $L_b$ = ${q.len(o.Lb)} ≤ $L_r$: $M_n = C_b [M_p - (M_p - 0.7 F_y S_x)(L_b - L_p)/(L_r - L_p)] \\le M_p$ = ${q.moment(r.Mltb)} with $C_b$ = ${n4(Cb)}  (F2-2)`);
    else lines.push(`$L_b$ = ${q.len(o.Lb)} > $L_r$: $M_n = F_{cr} S_x \\le M_p$ = ${q.moment(r.Mltb)} with $C_b$ = ${n4(Cb)}  (F2-3, F2-4)`);
    if (r.flange !== 'compact') lines.push(`Flange local buckling: $M_n$ = ${q.moment(r.Mflb)}  (${r.flange === 'noncompact' ? 'F3-1' : 'F3-2'})`);
    lines.push(`$M_{nx}$ = ${q.moment(r.Mnx)}, governed by ${r.governs}`, avail('M_{nx}', q.moment(r.Mnx), q.moment(r.Mcx)), `$M_{rx}/M_{cx}$ = ${q.moment(Mrx)} / ${q.moment(r.Mcx)} = ${r.ratios.flexureX.toFixed(3)}  ${verdict(r.ratios.flexureX)}`);
    steps.push({ ref: r.flange === 'compact' ? 'F2' : 'F2, F3', title: 'Flexure about the strong axis', lines });
  }
  if (Mry > 0) {
    const lines = [`$M_p = F_y Z_y \\le 1.6 F_y S_y$ = min(${q.moment(Fy * s.Zy)}, ${q.moment(1.6 * Fy * s.Sy)}) = ${q.moment(r.Mpy)}  (F6-1)`];
    if (r.flange !== 'compact') lines.push(`Flange local buckling: $M_{ny}$ = ${q.moment(r.Mny)}  (${r.flange === 'noncompact' ? 'F6-2' : 'F6-3'})`);
    lines.push(avail('M_{ny}', q.moment(r.Mny), q.moment(r.Mcy)), `$M_{ry}/M_{cy}$ = ${q.moment(Mry)} / ${q.moment(r.Mcy)} = ${r.ratios.flexureY.toFixed(3)}  ${verdict(r.ratios.flexureY)}`);
    steps.push({ ref: 'F6', title: 'Flexure about the weak axis', lines });
  }
  if (Vr > 0) steps.push({ ref: 'G2.1', title: 'Shear in the web', lines: [`$A_w = d t_w$ = ${q.dim(s.d)} × ${q.dim(s.tw)} = ${q.area(r.Aw)}; $C_{v1}$ = ${n4(r.Cv1)}`, `$V_n = 0.6 F_y A_w C_{v1}$ = 0.6 × ${q.stress(Fy)} × ${q.area(r.Aw)} × ${n4(r.Cv1)} = ${q.force(r.Vn)}  (G2-1)`, avail('V_n', q.force(r.Vn), q.force(r.Vc), r.phiV, r.omegaV), `$V_r/V_c$ = ${q.force(Vr)} / ${q.force(r.Vc)} = ${r.ratios.shear.toFixed(3)}  ${verdict(r.ratios.shear)}`] });
  if (Pr !== 0 && Mrx + Mry > 0) {
    const bx = r.ratios.flexureX.toFixed(3), by = r.ratios.flexureY.toFixed(3), p = r.ratios.axial.toFixed(3);
    steps.push({ ref: 'H1.1', title: 'Axial force with bending', lines: [r.equation === 'H1-1a' ? `$P_r/P_c$ ≥ 0.2: $P_r/P_c + (8/9)(M_{rx}/M_{cx} + M_{ry}/M_{cy})$ = ${p} + 8/9 (${bx} + ${by}) = ${r.ratios.combined.toFixed(3)}  ${verdict(r.ratios.combined)}  (H1-1a)` : `$P_r/P_c$ < 0.2: $P_r/(2P_c) + (M_{rx}/M_{cx} + M_{ry}/M_{cy})$ = ${p}/2 + (${bx} + ${by}) = ${r.ratios.combined.toFixed(3)}  ${verdict(r.ratios.combined)}  (H1-1b)`] });
  }
  const demand: string[] = []; if (Pr) demand.push(`$P_r$ = ${q.force(Math.abs(Pr))} (${Pr < 0 ? 'compression' : 'tension'})`); if (Mrx) demand.push(`$M_{rx}$ = ${q.moment(Mrx)}`); if (Mry) demand.push(`$M_{ry}$ = ${q.moment(Mry)}`); if (Vr) demand.push(`$V_r$ = ${q.force(Vr)}`);
  return {
    code: `AISC 360-16, ${r.method}`, ok: r.ok, ratio: Math.max(r.ratios.combined, r.ratios.shear), steps,
    given: [['Shape', s.name], ['Steel', `$F_y$ = ${q.stress(Fy)}, $E$ = ${q.stress(E)}`], ['Lengths', `$L_b$ = ${q.len(o.Lb)}, $L_{cx}$ = ${q.len(o.Lcx)}, $L_{cy}$ = ${q.len(o.Lcy)}, $C_b$ = ${n4(Cb)}`], ['Section', `$A_g$ = ${q.area(s.A)}, $Z_x$ = ${q.mod(s.Zx)}, $S_x$ = ${q.mod(s.Sx)}, $r_x$ = ${q.dim(s.rx)}, $r_y$ = ${q.dim(s.ry)}, $r_{ts}$ = ${q.dim(s.rts)}`], ['Required strength', demand.join(', ') || 'none given']],
    note: ['Connections, tension rupture, torsion and second-order effects are not covered.', ...r.notes].join(' '),
  };
}

export function concreteCalc(o: BeamInput, r: BeamCheck, u: UnitSystem): CalcSheet {
  const q = show(u), psi = (x: number) => q.stress(x / 1000), lb = (x: number) => q.force(x / 1000), lbin = (x: number) => q.moment(x / 1000), Asp = o.AsPrime ?? 0, dp = o.dPrime ?? 0, Av = o.Av ?? 0, s = o.s ?? 0, Mu = Math.abs(o.Mu ?? 0), Vu = Math.abs(o.Vu ?? 0), steps: CalcSheet['steps'] = [];
  const flex = [
    Asp > 0 ? `Equilibrium with compression steel at $f_s'$ = ${psi(r.fsPrime)}: $a$ = ${q.dim(r.a)}` : `$a = A_s f_y/(0.85 f_c' b)$ = ${q.area(o.As)} × ${psi(o.fy)} / (0.85 × ${psi(o.fc)} × ${q.dim(o.b)}) = ${q.dim(r.a)}`,
    `$c = a/\\beta_1$ = ${q.dim(r.a)} / ${n4(r.beta1)} = ${q.dim(r.c)}`,
    `$\\varepsilon_t = 0.003 (d - c)/c$ = 0.003 × (${q.dim(o.d)} − ${q.dim(r.c)}) / ${q.dim(r.c)} = ${r.epsT.toFixed(5)}: ${r.region}, $\\phi$ = ${r.phi.toFixed(3)}  (21.2.2)`,
    Asp > 0 ? `$M_n = 0.85 f_c' a b (d - a/2) + C_s (d - d')$ = ${lbin(r.Mn)}` : `$M_n = A_s f_y (d - a/2)$ = ${q.area(o.As)} × ${psi(o.fy)} × (${q.dim(o.d)} − ${q.dim(r.a / 2)}) = ${lbin(r.Mn)}`,
    `$\\phi M_n$ = ${r.phi.toFixed(3)} × ${lbin(r.Mn)} = ${lbin(r.phiMn)}`,
  ];
  if (Mu > 0) flex.push(`$M_u/\\phi M_n$ = ${lbin(Mu)} / ${lbin(r.phiMn)} = ${r.ratios.flexure.toFixed(3)}  ${verdict(r.ratios.flexure)}`);
  flex.push(`$A_{s,min}$ = ${q.area(r.AsMin)} (9.6.1.2): ${o.As >= r.AsMin ? 'provided steel is enough' : 'the provided steel is less'}`);
  steps.push({ ref: '22.2, 21.2', title: 'Flexure', lines: flex });
  const hasMin = Av > 0 && s > 0 && Av >= r.AvMin * 0.999, shear = [hasMin ? `$V_c = 2 \\lambda \\sqrt{f_c'} b d$ (psi units) = ${lb(r.Vc)}  (Table 22.5.5.1a)` : `$V_c = 8 \\lambda_s \\lambda \\rho^{1/3} \\sqrt{f_c'} b d$ (psi units) = ${lb(r.Vc)} with $\\lambda_s$ = ${n4(r.sizeEffect)}, $\\rho$ = ${n4(r.rho)}  (Table 22.5.5.1c)`];
  shear.push(Av > 0 && s > 0 ? `$V_s = A_v f_{yt} d/s$ = ${q.area(Av)} × ${psi(Math.min(o.fyt ?? o.fy, 60000))} × ${q.dim(o.d)} / ${q.dim(s)} = ${lb(r.Vs)}  (22.5.8.5.3)` : 'No stirrups: $V_s$ = 0');
  shear.push(`$\\phi V_n = 0.75 (V_c + V_s)$ = 0.75 × (${lb(r.Vc)} + ${lb(r.Vs)}) = ${lb(r.phiVn)}`);
  if (Vu > 0) shear.push(`$V_u/\\phi V_n$ = ${lb(Vu)} / ${lb(r.phiVn)} = ${r.ratios.shear.toFixed(3)}  ${verdict(r.ratios.shear)}`);
  steps.push({ ref: '22.5', title: 'One-way shear', lines: shear });
  const demand: string[] = []; if (Mu) demand.push(`$M_u$ = ${lbin(Mu)}`); if (Vu) demand.push(`$V_u$ = ${lb(Vu)}`);
  return {
    code: 'ACI 318-19', ok: r.ok, ratio: Math.max(r.ratios.flexure, r.ratios.shear), steps,
    given: [['Section', `$b$ = ${q.dim(o.b)}, $h$ = ${q.dim(o.h)}, $d$ = ${q.dim(o.d)}`], ['Materials', `$f_c'$ = ${psi(o.fc)}, $f_y$ = ${psi(o.fy)}, $\\beta_1$ = ${n4(r.beta1)}`], ['Reinforcement', [`$A_s$ = ${q.area(o.As)}`, ...(Asp > 0 ? [`$A_s'$ = ${q.area(Asp)} at ${q.dim(dp)}`] : []), ...(Av > 0 && s > 0 ? [`$A_v$ = ${q.area(Av)} at ${q.dim(s)}`] : [])].join(', ')], ['Required strength', demand.join(', ') || 'none given']],
    note: ['T-sections, axial load, torsion, detailing and deflection are not covered.', ...r.notes].join(' '),
  };
}
