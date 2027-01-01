/**
 * Component library: shear, torsion, slenderness and development of bars for any concrete section by ACI 318-19. The calculations are in
 * src/design (section-shear.ts, section-torsion.ts, slender.ts, development.ts), the written-out steps in section-check-sheets.ts.
 */
import { P } from '../core/graph';
import type { TableValue } from '../core/types';
import { C, num, int } from './basic';
import { bool, g4, given, rc, rcPort, report, scale, seen, txt, U } from './sections';
import { barSize } from '../design/section';
import { readStirrups, sectionShear } from '../design/section-shear';
import { shearSheet } from '../design/section-check-sheets';
import { sheetTable, SIDES } from '../design/section-sheets';

const DIR = '0 = compression at the top (sagging), 1 = at the bottom (hogging), 2 = on the right, 3 = on the left';
const dirOf = (d: number): [number, string] => { if (![0, 1, 2, 3].includes(d)) throw new Error('Direction must be 0, 1, 2 or 3'); return SIDES[d]; };
const stirrupPort = () => txt('Stirrups', 'Size, legs across the shear and spacing, for example: #4 2 legs at 8 in, or Ø10 mm 4 legs at 150 mm. Empty = none', undefined, { opt: true, nick: 'St' });

C('fe.rc.shear', 'Section Shear', 'φVn', 'Structure', 'One-way shear strength φVn of a reinforced or prestressed section of any shape by ACI 318-19: the concrete by Table 22.5.5.1 with the size effect and the axial force, with prestress by Table 22.5.6.2 or, with Detailed, by Vci and Vcw (22.5.6.3); stirrups, the limit on the size of the section, minimum stirrups and their spacing. Stirrups are written like bars: "#4 2 legs at 8 in". The web width is the smallest one. Give the shear at the distance d from the support if the support compresses the end of the beam (9.4.3.2). With strands give Mu of the same place. Two-way shear, deep beams and torsion are not covered here.',
  [rcPort(), stirrupPort(), num('fyt', 'Yield strength of the stirrups; at most 420 MPa (60 ksi) counts', 420, { u: 'stress' }), num('Vu', 'Factored shear', 0, { u: 'force' }), num('Mu', 'Factored moment that occurs together with Vu: needed with strands', undefined, { u: 'moment', opt: true }), num('Nu', 'Factored axial force, compression positive', 0, { u: 'force' }), int('Direction', DIR, 0, { nick: 'Dir' }), int('Member', 'Where minimum stirrups are required: 0 = beam, 1 = one-way slab, footing or wall, 2 = column', 0, { nick: 'Mb' }), num('Web Width', 'bw (0 = smallest width of the web, several webs together)', 0, { u: 'dim', nick: 'bw' }), bool('Detailed', 'With strands: the smaller of Vci and Vcw (22.5.6.3) instead of Table 22.5.6.2', false, { nick: 'De' }), num('Vd', 'Detailed: shear of the unfactored dead load', 0, { u: 'force' }), num('Md', 'Detailed: moment of the unfactored dead load', 0, { u: 'moment' }), num('Vp', 'Detailed: vertical part of the effective prestress that acts against the shear', 0, { u: 'force' }), num('End Distance', 'Distance from the end of pretensioned strands: closer than 50 diameters only a part of the prestress counts (empty = farther away)', undefined, { u: 'len', nick: 'x', opt: true })],
  [num('phiVn', 'Design strength φ(Vc + Vs)', undefined, { nick: 'φVn', u: 'force' }), num('Ratio', 'Vu over φVn', undefined, { nick: 'DCR' }), P('OK', 'boolean', 'True if the ratio is 1 or less and the rules for stirrups are fulfilled'), num('Vc', 'Nominal strength of the concrete', undefined, { u: 'force' }), num('Vs', 'Nominal strength of the stirrups', undefined, { u: 'force' }), num('Spacing', 'Largest spacing of these stirrups for Vu (empty = none needed, none given, or the section is too small)', undefined, { u: 'dim', nick: 's' }), report()],
  ([x, st, fyt, Vu, Mu, Nu, dir, mem, bw, det, Vd, Md, Vp, dist], ctx) => {
    const s = seen(rc(x), ctx), u = U(ctx), k = scale(u), [want, side] = dirOf(dir), o = { want, Vu: Vu * k.F, Mu: given(Mu) ? Mu * k.M : null, Nu: Nu * k.F, stirrups: readStirrups(st, k.D, k.A), fyt: fyt * k.S, bw: bw * k.D, member: mem as 0 | 1 | 2, detailed: !!det, Vd: Vd * k.F, Md: Md * k.M, Vp: Vp * k.F, x: given(dist) ? dist * k.L : null }, r = sectionShear(s, o);
    [...r.fails, ...r.notes].forEach(n => ctx.warn(n)); const text = `φVn = ${g4(r.phiVn / k.F)} ${u.force.label}${Vu ? `, ratio ${g4(r.ratio)}` : ''} (${r.ok ? 'OK' : 'not OK'})`;
    return [r.phiVn / k.F, r.ratio, r.ok, r.Vc / k.F, r.Vs / k.F, r.sReq === null ? null : r.sReq / k.D, sheetTable(`${s.name}: shear`, shearSheet(s, o, r, u, side), text)];
  }, { noPreview: true, example: 'Reinforced Section -> Section Shear with Stirrups = "#3 2 legs at 8 in" and Vu = 30 -> Report to a Panel' });
