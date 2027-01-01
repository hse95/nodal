/** Written-out calculations for shear, torsion, slenderness and development: clause, formula, numbers and result in the units of the project. */
import type { CalcSheet } from '../core/types';
import type { UnitSystem } from '../fe/units';
import { n4 } from './calc';
import { lbs } from './calc-members';
import { givenOf, interactionSheet } from './section-sheets';
import type { RCSection } from './section';
import type { SectionShear, ShearInput, Stirrups } from './section-shear';

type Step = CalcSheet['steps'][number]; type F = ReturnType<typeof lbs>;
const verdict = (ok: boolean) => (ok ? 'OK' : 'not OK'), rt = (x: number) => (x < 10 ? x.toFixed(3) : '> 10'), END = 'Check against the Code before relying on it.';
const psi = (f: F, x: number) => f.s(x);
/** Steel area per length, in²/ft or mm²/m. */
export const perLength = (u: UnitSystem, x: number) => (u.len.label === 'ft' ? `${n4(x * 12)} in²/ft` : `${n4(x * 25.4 * 1000)} mm²/m`);
const stirrupText = (f: F, w: Stirrups | null) => (w ? `${w.legs} legs of ${f.A(w.Ab)} (diameter ${f.d(w.d)}) at ${f.d(w.s)}` : 'none');

// ---- shear ----------------------------------------------------------------------------------------------------------------------
function depthLines(s: RCSection, r: SectionShear, f: F): string[] {
  const lines = [r.round ? (r.round.t === null ? `Round section: $d = 0.8D$ = ${f.d(r.d)}, $b_w = D$ = ${f.d(r.bw)}  (22.5.2.2)` : `Round hollow section: $d = 0.8D$ = ${f.d(r.d)}, $b_w$ = twice the wall thickness = ${f.d(r.bw)}  (22.5.2.2)`) : `To the centroid of the steel in the half in tension: ${f.d(r.dSteel)}${r.prestressed && r.d > r.dSteel ? `; with prestress at least $0.8h$: $d$ = ${f.d(r.d)}  (22.5.2.1)` : ''}; smallest web width $b_w$ = ${f.d(r.bw)}`];
  lines.push(`$\\sqrt{f_c'}$ = ${psi(f, r.root)} (${n4(r.root)} psi)${r.rootLimited ? ', limited to 100 psi without minimum stirrups (22.5.3.1)' : ''}`); return lines;
}
function concreteLines(r: SectionShear, o: ShearInput, s: RCSection, f: F): string[] {
  const A = `$b_wd$ = ${f.d(r.bw)} × ${f.d(r.d)}`, out: string[] = [];
  if (r.method === 'table') {
    if (o.Nu) out.push(`$N_u/(6A_g)$ = ${f.s(r.axial)}${r.axialLimited ? ', limited to $0.05f_c\'$ (22.5.5.1.2)' : ''}`);
    out.push(`$\\rho_w$ = ${f.A(r.AsW)} / (${f.d(r.bw)} × ${f.d(r.d)}) = ${n4(r.rhoW)}, from the bars deeper than two thirds of the depth`);
    if (r.hasMin) out.push(`Minimum stirrups are there: the larger of $2\\lambda\\sqrt{f_c'} + N_u/(6A_g)$ = ${f.s(r.abc[0])}  (a) and $8\\lambda\\rho_w^{1/3}\\sqrt{f_c'} + N_u/(6A_g)$ = ${f.s(r.abc[1])}  (b)`);
    else out.push(`No minimum stirrups: $\\lambda_s = \\sqrt{2/(1 + d/10)} \\le 1$ (in.) = ${r.lambdaS.toFixed(3)}  (22.5.5.1.3); $8\\lambda_s\\lambda\\rho_w^{1/3}\\sqrt{f_c'} + N_u/(6A_g)$ = ${f.s(r.abc[2])}  (c)`);
    out.push(`$V_c$ = ${f.F(r.Vc)}, with ${A}; at most $5\\lambda\\sqrt{f_c'}b_wd$ = ${f.F(r.VcMax)}, not below 0  (22.5.5.1.1)`); return out;
  }
  out.push(`Prestress $A_{ps}f_{se}$ = ${f.A(r.Aps)} × ${f.s(r.fse)}${r.share < 1 ? ` (${(100 * r.share).toFixed(0)} % transferred, $l_{tr} = 50d_b$ = ${f.d(r.lt)}, 22.5.7)` : ''} = ${r.level.toFixed(2)}($A_{ps}f_{pu} + A_sf_y$)`);
  if (r.approx) { const q = r.approx; out.push(`$V_ud_p/M_u$ = ${q.q.toFixed(3)} (at most 1) with $d_p$ = ${f.d(r.dp)}`, `$V_c = (0.6\\lambda\\sqrt{f_c'} + 700V_ud_p/M_u)b_wd$ = ${f.F(q.v)}, between $2\\lambda\\sqrt{f_c'}b_wd$ = ${f.F(2 * s.lambda * r.root * r.bw * r.d)} and $5\\lambda\\sqrt{f_c'}b_wd$ = ${f.F(r.VcMax)}${Number.isFinite(q.cap) ? `, and at most $V_{cw}$ with the reduced prestress = ${f.F(q.cap)}` : ''}: $V_c$ = ${f.F(r.Vc)}  (Table 22.5.6.2)`); }
  const e = r.detail; if (e) out.push(`$M_{cre} = (I/y_t)(6\\lambda\\sqrt{f_c'} + f_{pe} - f_d)$ = ${f.Z(e.S)} × (${f.s(6 * s.lambda * r.root)} + ${f.s(e.fpe)} − ${f.s(e.fd)}) = ${f.M(e.Mcre)}  (22.5.6.3.1)`, Number.isFinite(e.Vci) ? `$V_{ci} = 0.6\\lambda\\sqrt{f_c'}b_wd_p + V_d + V_iM_{cre}/M_{max}$ with $d_p$ = ${f.d(e.dv)}, $V_d$ = ${f.F(Math.abs(o.Vd))}, $V_i$ = ${f.F(e.Vi)}, $M_{max}$ = ${f.M(e.Mmax)}; at least ${e.kMin}$\\lambda\\sqrt{f_c'}b_wd$ = ${f.F(e.VciMin)}: $V_{ci}$ = ${f.F(e.Vci)}` : 'No moment from the loads at this section: no flexure-shear crack, $V_{cw}$ governs', `$V_{cw} = (3.5\\lambda\\sqrt{f_c'} + 0.3f_{pc})b_wd_p + V_p$ with $f_{pc}$ = ${f.s(e.fpc)}${e.web ? ' where the web meets the flange' : ' at the centroid'}: $V_{cw}$ = ${f.F(e.Vcw)}  (22.5.6.3.2)`, `The smaller: $V_c$ = ${f.F(r.Vc)}`); return out;
}
export function shearSheet(s: RCSection, o: ShearInput, r: SectionShear, u: UnitSystem, side: string): CalcSheet {
  const f = lbs(u), w = o.stirrups, fyt = Math.min(o.fyt, 60000), steps: Step[] = [{ ref: '22.5.2, 22.5.3', title: 'Depth, width, √f′c', lines: depthLines(s, r, f) }, { ref: r.method === 'table' ? '22.5.5.1' : r.method === 'approximate' ? '22.5.6.2' : '22.5.6.3', title: 'Concrete', lines: concreteLines(r, o, s, f) }], Vu = Math.abs(o.Vu);
  steps.push({ ref: '22.5.8.5', title: 'Stirrups', lines: w ? [`$V_s = A_vf_{yt}d/s$ = ${f.A(r.Av)} × ${f.s(fyt)} × ${f.d(r.d)} / ${f.d(w.s)} = ${f.F(r.VsFull)}${r.Vs < r.VsFull ? (r.Vs === 0 ? '; too far apart, so they count as nothing' : `; counts up to $8\\sqrt{f_c'}b_wd$ = ${f.F(r.VsMax)}  (22.5.1.2)`) : ''}${o.fyt > 61000 ? '; $f_{yt}$ counts with 60 ksi (420 MPa), Table 20.2.2.4(a)' : ''}`] : ['No stirrups: $V_s$ = 0'] });
  steps.push({ ref: '22.5.1, 21.2.1', title: 'Design strength', lines: [`$\\phi V_n = 0.75(V_c + V_s)$ = 0.75 × (${f.F(r.Vc)} + ${f.F(r.Vs)}) = ${f.F(r.phiVn)}`, ...(Vu ? [`$V_u/\\phi V_n$ = ${f.F(Vu)} / ${f.F(r.phiVn)} = ${rt(r.ratio)}: ${verdict(r.ratio <= 1)}`, `Limit of the section: $\\phi(V_c + 8\\sqrt{f_c'}b_wd)$ = ${f.F(r.phiVmax)}  (22.5.1.2)`] : [])] });
  const min = [`${r.rule.replace('φλ√f′c bw d', '$\\phi\\lambda\\sqrt{f_c\'}b_wd$').replace('0.5φVc', '$0.5\\phi V_c$').replace('φVc', '$\\phi V_c$').replace('Vu', '$V_u$')} = ${f.F(r.threshold)}: minimum stirrups are ${r.needsMin ? '' : 'not '}required`, `$A_{v,min}/s$ = ${perLength(u, r.AvMin)}${w ? `; given ${perLength(u, r.Av / w.s)}: ${r.Av / w.s >= r.AvMin * 0.999 ? 'enough' : 'less'}` : ''}`];
  if (r.needs) min.push(`Required: $V_s = V_u/\\phi - V_c$ = ${f.F(r.VsReq)}, so $A_v/s$ = ${perLength(u, r.AvSReq)}`, `Largest spacing: ${f.d(r.sMax)}  (Table 9.7.6.2.2)${r.sReq !== null ? `; these stirrups may be ${f.d(r.sReq)} apart` : ''}`); steps.push({ ref: '9.6.3, 9.7.6.2', title: 'Required stirrups and spacing', lines: min });
  return { code: 'ACI 318-19', given: [...givenOf(s, u), ['Stirrups', `${stirrupText(f, w)}, $f_{yt}$ = ${f.s(o.fyt)}`], ['Direction', side], ['Required strength', `$V_u$ = ${f.F(Vu)}${o.Mu !== null ? `, $M_u$ = ${f.M(Math.abs(o.Mu))}` : ''}, $N_u$ = ${f.F(o.Nu)} (compression positive)`]], steps, ok: r.ok, ratio: r.ratio, note: [...r.fails, ...r.notes, `Bending, torsion, two-way shear, deep beams, shear friction, anchorage of the stirrups and the seismic provisions are not covered. ${END}`].join(' ') };
}
