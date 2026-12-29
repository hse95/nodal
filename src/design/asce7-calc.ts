/** The ASCE 7 load calculations written out step by step for the calculation report, in the project's units (see calc.ts). */
import type { CalcSheet } from '../core/types';
import type { UnitSystem } from '../fe/units';
import { n4 } from './calc';
import { ElfInput, ElfResult, PERIOD_SYSTEMS, WindInput, WindResult, WIND_CASES, Edition, EXPOSURE } from './asce7';

const FT = 0.3048, MPH = 0.44704;
/** Equation numbers of ASCE 7-16; ASCE 7-22 renumbered several of them, so there only the section is cited. */
const eq = (ed: Edition, n: string) => (ed === '7-16' ? `  (${n})` : '');

export function elfCalc(ed: Edition, q: ElfInput, r: ElfResult, o: { dir: string; ecc: number; Ax: number; caseName: string; gravity: string }, u: UnitSystem): CalcSheet {
  const F = (x: number) => `${n4(x / u.force.f)} ${u.force.label}`, Le = (x: number) => `${n4(x / u.len.f)} ${u.len.label}`, sys = PERIOD_SYSTEMS[q.system], c = r.cs, RI = n4(q.R / q.Ie);
  const period = [`$T_a = C_t h_n^x$ = ${sys.Ct} × ${n4(q.hn / FT)}^${sys.x} = ${n4(r.Ta)} s, with $h_n$ = ${n4(q.hn / FT)} ft (${sys.name})${eq(ed, '12.8-7')}`];
  if (r.Tsource === 'given') period.push(`The period was given: $T$ = ${n4(r.T)} s. It is not limited to $C_u T_a$ = ${n4(r.Cu)} × ${n4(r.Ta)} = ${n4(r.Cu * r.Ta)} s here`);
  else if (r.Tsource === 'approximate') period.push(`$T = T_a$ = ${n4(r.T)} s`);
  else period.push(`Computed period of the model ${n4(q.Tcalc!)} s; limit $C_u T_a$ = ${n4(r.Cu)} × ${n4(r.Ta)} = ${n4(r.Cu * r.Ta)} s (Table 12.8-1), so $T$ = ${n4(r.T)} s`);
  const cs = [
    `$C_s = S_{DS}/(R/I_e)$ = ${n4(q.SDS)} / ${RI} = ${n4(c.basic)}${eq(ed, '12.8-2')}`,
    c.capLong ? `$T$ > $T_L$ = ${n4(q.TL)} s: not more than $S_{D1} T_L/(T^2 (R/I_e))$ = ${n4(c.cap)}${eq(ed, '12.8-4')}` : `not more than $S_{D1}/(T (R/I_e))$ = ${n4(q.SD1)} / (${n4(r.T)} × ${RI}) = ${n4(c.cap)}${eq(ed, '12.8-3')}`,
    `not less than $0.044 S_{DS} I_e$ ≥ 0.01 = ${n4(c.min1)}${eq(ed, '12.8-5')}`,
    ...(q.S1 >= 0.6 ? [`$S_1$ ≥ 0.6 g: not less than $0.5 S_1/(R/I_e)$ = ${n4(c.min2)}${eq(ed, '12.8-6')}`] : []),
    `$C_s$ = ${n4(c.Cs)}, governed by ${{ basic: 'the short-period value', cap: 'the limit that depends on the period', min1: 'the minimum 0.044 SDS Ie', min2: 'the minimum for S1 ≥ 0.6 g' }[c.governs]}`,
    `$V = C_s W$ = ${n4(c.Cs)} × ${F(r.W)} = ${F(r.V)}${eq(ed, '12.8-1')}`,
  ];
  const worst = [...r.rows].reverse().slice(0, 12).map(x => `${x.name}: $C_{vx}$ = ${n4(x.Cv)}, $F_x$ = ${n4(x.Cv)} × ${F(r.V)} = ${F(x.F)}`);
  return {
    code: `ASCE ${ed}, Section 12.8`, ok: true, ratio: 0, result: `V = ${F(r.V)} in direction ${o.dir}`,
    given: [['Ground motion', `$S_{DS}$ = ${n4(q.SDS)} g, $S_{D1}$ = ${n4(q.SD1)} g, $S_1$ = ${n4(q.S1)} g, $T_L$ = ${n4(q.TL)} s`], ['Structure', `$R$ = ${n4(q.R)}, $I_e$ = ${n4(q.Ie)}, height $h_n$ = ${Le(q.hn)}`], ['Seismic weight', `$W$ = ${F(r.W)}, from the masses of the model (${o.gravity})`], ['Load case', `${o.caseName}, direction ${o.dir}`]],
    steps: [
      { ref: '12.8.2', title: 'Period', lines: period }, { ref: '12.8.1', title: 'Seismic response coefficient and base shear', lines: cs },
      { ref: '12.8.3', title: 'Vertical distribution', lines: [`$T$ = ${n4(r.T)} s: $k$ = ${n4(r.k)}; $C_{vx} = w_x h_x^k / \\Sigma w_i h_i^k$${eq(ed, '12.8-12')}, $F_x = C_{vx} V$${eq(ed, '12.8-11')}`, ...worst, ...(r.rows.length > 12 ? ['The lower levels are in the table.'] : [])] },
      { ref: '12.8.4', title: 'Horizontal distribution', lines: [o.ecc === 0 ? 'The forces act at the centers of mass. Accidental torsion is not included in this load case.' : `The forces act at the centers of mass with the accidental torsion $M_{ta} = F_x A_x e$, with $e$ = ${n4(o.ecc)} × the plan size across the force and $A_x$ = ${n4(o.Ax)}`] },
    ],
    note: 'Redundancy factor, vertical seismic load effect, overstrength, orthogonal combination and the limits on using this procedure (Table 12.6-1) are not covered here.',
  };
}

export function windCalc(q: WindInput, r: WindResult, o: { dir: string; wcase: number; caseName: string }, u: UnitSystem): CalcSheet {
  const F = (x: number) => `${n4(x / u.force.f)} ${u.force.label}`, P = (x: number) => `${n4(x / u.pressure.f)} ${u.pressure.label}`, Le = (x: number) => `${n4(x / u.len.f)} ${u.len.label}`, e = EXPOSURE[q.edition], [a, zg] = e[q.exposure], us = u.name === 'US', V = us ? `${n4(q.V / MPH)} mph` : `${n4(q.V)} m/s`, new22 = q.edition === '7-22', c = WIND_CASES[o.wcase];
  const kd = new22 ? ` × ${n4(q.Kd)}` : '';
  return {
    code: `ASCE ${q.edition}, Chapters 26 and 27`, ok: true, ratio: 0, result: `${F(r.total)} on the levels in direction ${o.dir} (load case 1)`,
    given: [['Wind', `$V$ = ${V}, Exposure ${q.exposure}, $K_{zt}$ = ${n4(q.Kzt)}, $K_d$ = ${n4(q.Kd)}, $K_e$ = ${n4(q.Ke)}, $G$ = ${n4(q.G)}, $GC_{pi}$ = ±${n4(q.GCpi)}`], ['Building', `$B$ = ${Le(q.B)}, $L$ = ${Le(q.L)}, mean roof height $h$ = ${Le(q.h)}`], ['Load case', `${o.caseName}, direction ${o.dir}, design wind load case ${o.wcase}`]],
    steps: [
      { ref: '26.10', title: 'Velocity pressure', lines: [
        `$K_z = ${e.c} (z/z_g)^{2/\\alpha}$ with $\\alpha$ = ${a}, $z_g$ = ${zg} ft; constant below 15 ft; at the roof $K_h$ = ${n4(r.Kh)}  (Table 26.10-1)`,
        us ? `$q_h$ = 0.00256 $K_h K_{zt}${new22 ? '' : ' K_d'} K_e V^2$ = ${P(r.qh)}  (26.10-1)` : `$q_h$ = 0.613 $K_h K_{zt}${new22 ? '' : ' K_d'} K_e V^2$ = ${P(r.qh)}  (26.10-1)`] },
      { ref: '27.3.1', title: 'Wall pressures', lines: [
        `${new22 ? '$p = q K_d G C_p - q_i K_d (GC_{pi})$' : '$p = q G C_p - q_i (GC_{pi})$'}  (27.3-1); $L/B$ = ${n4(r.LB)}`,
        `Windward at the roof: ${P(r.qh)}${kd} × ${n4(q.G)} × 0.8 = ${P(r.windward)}`, `Leeward: ${P(r.qh)}${kd} × ${n4(q.G)} × (${n4(r.CpL)}) = ${P(r.leeward)}`, `Side walls: $C_p$ = −0.7: ${P(r.side)}`, `Internal pressure ±${P(r.internal)}: add it with the sign that is worse for a wall. It acts on opposite walls alike and cancels in the forces on the levels`] },
      { ref: '27.3.5', title: 'Forces on the levels', lines: [
        `$F = (p_w - p_l) B$ × strip height, with the mean of $K_z$ over each strip; not less than 16 psf (${P(16 * 47.880258980336)}) on the wall area (27.1.5)`, ...[...r.rows].reverse().slice(0, 12).map(x => `${x.name}: ${Le(x.z0)} to ${Le(x.z1)}, $K_z$ = ${n4(x.Kz)}, $p_w - p_l$ = ${P(x.pw - x.pl)}, $F$ = ${F(x.F)}${x.governs === 'minimum' ? ' (minimum)' : ''}`),
        `Total ${F(r.total)}; ${F(r.ground)} on the lowest half story goes to the ground`,
        `Load case ${o.wcase} (Figure 27.3-8): ${n4(c.f)} of the pressure${c.both ? ' in both directions together' : ''}${c.torsion ? ', with torsional moments for eccentricities of 0.15 times the width of each face' : ', no torsion'}`] },
    ],
    note: 'Rigid, rectangular building with a flat roof. Roof pressures, parapets, flexible buildings (gust effect factor), open buildings and components and cladding are not covered.',
  };
}
