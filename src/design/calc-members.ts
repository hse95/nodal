/**
 * Written-out calculations for the design of whole structures: steel members by aisc360.ts and concrete columns by
 * column.ts. The steel steps are written by the same functions that compute the strengths.
 */
import type { CalcSheet } from '../core/types';
import type { UnitSystem } from '../fe/units';
import type { SteelShape } from './shapes';
import { check, Demand, E_STEEL, Fmt, MemberCheck, MemberData, Writer, compression, flexure, shear, tension } from './aisc360';
import { concreteCalc, n4 } from './calc';
import type { BeamRow, ColumnRow } from './concrete-frame';
import { axialLimits, beta1Of, Capacity, capacity, ColumnSection, EcOf, grossArea, inertias, ShearCheck, Slender } from './column';

const IN = 0.0254, KIP = 4448.2216152605, KSI = KIP / IN ** 2;
const verdict = (r: number) => (r <= 1 ? '≤ 1, OK' : '> 1, not OK');
/** Values in kips and inches, printed in the units of the project. */
export function formatter(u: UnitSystem): Fmt {
  const f = (x: number, k: number, l: string) => `${n4(x * k)} ${l}`;
  return { s: x => f(x, KSI / u.stress.f, u.stress.label), F: x => f(x, KIP / u.force.f, u.force.label), M: x => f(x, KIP * IN / u.moment.f, u.moment.label), L: x => f(x, IN / u.len.f, u.len.label), d: x => f(x, IN / u.dim.f, u.dim.label), A: x => f(x, IN ** 2 / u.area.f, u.area.label), Z: x => f(x, IN ** 3 / u.modulus.f, u.modulus.label), I: x => f(x, IN ** 4 / u.inertia.f, u.inertia.label), n: n4 };
}
const KINDS: Record<SteelShape['kind'], string> = { I: 'rolled I-shape', BU: 'welded I-shape', C: 'channel', T: 'tee', L: 'single angle', '2L': 'double angle', RHS: 'rectangular HSS', CHS: 'round HSS or pipe' };
/** What the checks leave out, for the note under each calculation. */
export const STEEL_LIMITS = 'Connections, holes and block shear, torsion of open sections, concentrated forces on webs, tension field action, composite action and serviceability are not covered.';

export function steelSheet(s: SteelShape, m: MemberData, dem: Demand, u: UnitSystem, where: [string, string][] = [], extra: string[] = []): { calc: CalcSheet; check: MemberCheck } {
  const f = formatter(u), steps: { ref: () => string; title: string; lines: string[] }[] = [];
  const r = check(s, m, dem, { w: { step: (ref, title): Writer => { const q = { ref, title, lines: [] as string[] }; steps.push(q); return line => q.lines.push(line(f)); } } });
  const angle = s.kind === 'L', demand: string[] = [];
  if (dem.P) demand.push(`$P_r$ = ${f.F(Math.abs(dem.P))} (${dem.P < 0 ? 'compression' : 'tension'})`);
  for (const [v, t, k] of [[dem.Mx, 'M_{rx}', 'M'], [dem.My, 'M_{ry}', 'M'], [dem.Vy, 'V_{ry}', 'F'], [dem.Vx, 'V_{rx}', 'F'], [dem.T, 'T_r', 'M']] as [number, string, 'M' | 'F'][]) if (Math.abs(v) > 1e-5 * m.Fy * (k === 'M' ? s.Zx : s.A)) demand.push(`$${t}$ = ${f[k](Math.abs(v))}`);
  const lengths = [`$L_{cx}$ = ${f.L(m.Lcx)}`, `$L_{cy}$ = ${f.L(m.Lcy)}`, `$L_{cz}$ = ${f.L(m.Lcz ?? m.Lcy)}`, `$L_b$ = ${f.L(m.Lb)}`, `$C_b$ = ${n4(m.Cb ?? 1)}`].join(', ');
  const props = angle ? `$A_g$ = ${f.A(s.A)}, $r_x$ = ${f.d(s.rx)}, $r_y$ = ${f.d(s.ry)}, $r_z$ = ${f.d(s.rz!)}, $J$ = ${f.I(s.J)}` : `$A_g$ = ${f.A(s.A)}, $Z_x$ = ${f.Z(s.Zx)}, $S_x$ = ${f.Z(s.Sx)}, $Z_y$ = ${f.Z(s.Zy)}, $S_y$ = ${f.Z(s.Sy)}, $r_x$ = ${f.d(s.rx)}, $r_y$ = ${f.d(s.ry)}`;
  return {
    check: r,
    calc: {
      code: `AISC ${m.edition ?? '360-22'}, ${m.method ?? 'LRFD'}`, ok: r.ok, ratio: r.ratio, steps: steps.map(q => ({ ref: q.ref(), title: q.title, lines: q.lines })),
      given: [...where, ['Shape', `${s.name} (${KINDS[s.kind]})`], ['Steel', `$F_y$ = ${f.s(m.Fy)}, $E$ = ${f.s(E_STEEL)}`], ['Lengths', lengths], ['Section', props], ['Required strength', demand.join(', ') || 'none given']],
      note: [...new Set([STEEL_LIMITS, ...r.notes, ...extra])].join(' '),
    },
  };
}
/** Available strengths of a member on their own, for a table: compression, tension, flexure about both axes, shear along both. */
export function strengths(s: SteelShape, m: MemberData): { name: string; value: number; unit: 'force' | 'moment'; ref: string }[] {
  const c = compression(s, m), t = tension(s, m), out: ReturnType<typeof strengths> = [{ name: 'Compression', value: c.avail, unit: 'force', ref: c.governs.ref }, { name: 'Tension', value: t.avail, unit: 'force', ref: t.governs.ref }];
  if (s.kind !== 'L') for (const [a, l] of [['x', 'Flexure about x'], ['y', 'Flexure about y']] as ['x' | 'y', string][]) { const p = flexure(s, m, a, true); if (a === 'x' && (s.kind === 'T' || s.kind === '2L')) { const n = flexure(s, m, 'x', false); out.push({ name: `${l}, stem in tension`, value: p.avail, unit: 'moment', ref: p.governs.ref }, { name: `${l}, stem in compression`, value: n.avail, unit: 'moment', ref: n.governs.ref }); } else out.push({ name: l, value: p.avail, unit: 'moment', ref: p.governs.ref }); }
  const vy = shear(s, m, 'y'), vx = shear(s, m, 'x'); out.push({ name: 'Shear along the depth', value: vy.avail, unit: 'force', ref: vy.governs.ref }, { name: 'Shear along the width', value: vx.avail, unit: 'force', ref: vx.governs.ref });
  return out;
}

// ---- concrete columns ------------------------------------------------------------------------------------------------
/** The same formatter for pounds, inches and psi. */
export const lbs = (u: UnitSystem): Fmt => { const f = formatter(u); return { ...f, s: x => f.s(x / 1000), F: x => f.F(x / 1000), M: x => f.M(x / 1000) }; };
export interface ColumnDemand { Pu: number; Muy: number; Muz: number; My0?: number; Mz0?: number; slender?: { y: Slender; z: Slender } | null }
export interface ColumnShearDemand { y: ShearCheck; z: ShearCheck; Vy: number; Vz: number; Nu: number; Av: [number, number]; s: number; fyt: number; ratio: number }
export function columnSheet(s: ColumnSection, d: ColumnDemand, sh: ColumnShearDemand | null, u: UnitSystem, where: [string, string][] = [], notes: string[] = [], okExtra = true): { calc: CalcSheet; cap: Capacity } {
  const f = lbs(u), lim = axialLimits(s), cap = capacity(s, d.Pu, d.Muy, d.Muz), p = cap.point, Ag = grossArea(s), steps: CalcSheet['steps'] = [], phiC = s.spiral ? 0.75 : 0.65, k = s.spiral ? 0.85 : 0.80, circ = s.shape === 'circle';
  steps.push({ ref: '10.6.1, 22.4.2', title: 'Longitudinal steel and largest axial strength', lines: [
    `$\\rho_g = A_{st}/A_g$ = ${f.A(lim.Ast)} / ${f.A(Ag)} = ${(100 * lim.Ast / Ag).toFixed(2)} % (1 % to 8 % required)`,
    `$P_o = 0.85f_c'(A_g - A_{st}) + f_yA_{st}$ = ${f.F(lim.Po)}  (22.4.2.2); $\\phi P_{n,max}$ = ${phiC.toFixed(2)} × ${k.toFixed(2)} × ${f.F(lim.Po)} = ${f.F(lim.phiPmax)}  (Table 22.4.2.1)`] });
  if (d.slender) for (const [ax, q, M0, Mc, h] of (circ ? [['y', d.slender.y, Math.hypot(d.My0 ?? d.Muy, d.Mz0 ?? d.Muz), Math.hypot(d.Muy, d.Muz), s.h]] : [['y', d.slender.y, d.My0 ?? d.Muy, d.Muy, s.h], ['z', d.slender.z, d.Mz0 ?? d.Muz, d.Muz, s.b]]) as ['y' | 'z', Slender, number, number, number][]) {
    const about = circ ? 'any axis (resultant moment)' : ax;
    const lines = [`$kl_u/r$ = ${n4(q.klr)} with $r$ = ${f.d(q.r)}; limit $34 + 12(M_1/M_2) \\le 40$ = ${n4(q.limit)}  (6.2.5.1): ${q.slender ? 'slenderness counts' : 'slenderness may be neglected'}`];
    if (q.slender) { const { Ig, Ise } = inertias(s, ax); lines.push(`$(EI)_{eff} = (0.2E_cI_g + E_sI_{se})/(1 + \\beta_{dns})$ with $E_c$ = ${f.s(EcOf(s.fc))}, $I_g$ = ${f.I(Ig)}, $I_{se}$ = ${f.I(Ise)}  (6.6.4.4.4b); $P_c = \\pi^2(EI)_{eff}/(kl_u)^2$ = ${f.F(q.Pc)}  (6.6.4.4.2)`, `$C_m$ = ${n4(q.Cm)}; $\\delta = C_m/(1 - P_u/0.75P_c) \\ge 1$ = ${Number.isFinite(q.delta) ? n4(q.delta) : 'unstable'}  (6.6.4.5.2); $M_{2,min} = P_u(0.6 + 0.03h)$ (in.) = ${f.M(q.M2min)} with $h$ = ${f.d(h)}  (6.6.4.5.4)`, `Moment about ${about}: ${f.M(Math.abs(M0))} from the analysis, ${f.M(Math.abs(Mc))} for design`); }
    steps.push({ ref: '6.6.4', title: `Slenderness, bending about ${about} (nonsway)`, lines });
  }
  const Mu = Math.hypot(d.Muy, d.Muz), strain: string[] = [];
  if (Mu > 0) {
    const a = beta1Of(s.fc) * p.c, dir = Math.atan2(p.My, p.Mz) * 180 / Math.PI;
    strain.push(`Plane of strain with 0.003 at the most compressed point; neutral axis at $c$ = ${f.d(p.c)} from it, with the compression side turned ${n4(((p.theta * 180 / Math.PI) % 360 + 360) % 360)}° from the $y$ axis; $a = \\beta_1c$ = ${n4(beta1Of(s.fc))} × ${f.d(p.c)} = ${f.d(a)}  (22.2.2.4)`,
      `The block and the ${s.bars.length} bars give $P_n$ = ${f.F(p.Pn)}, $M_{ny}$ = ${f.M(Math.abs(p.My))}, $M_{nz}$ = ${f.M(Math.abs(p.Mz))}; the moment has the direction of the demand (${n4(Math.abs(dir))}°)`,
      `$\\varepsilon_t$ = ${p.epsT.toFixed(5)} in the extreme bar, $\\varepsilon_{ty}$ = ${(s.fy / 29e6).toFixed(5)}: $\\phi$ = ${p.phi.toFixed(3)}  (Table 21.2.2)`,
      `$\\phi P_n$ = ${f.F(cap.phiPn)}, $\\phi M_{ny}$ = ${f.M(Math.abs(cap.phiMy))}, $\\phi M_{nz}$ = ${f.M(Math.abs(cap.phiMz))}`);
    if (cap.capped) strain.push(`$\\phi P_{n,max}$ governs: $P_u/\\phi P_{n,max}$ = ${f.F(d.Pu)} / ${f.F(lim.phiPmax)} = ${cap.ratio.toFixed(3)}  ${verdict(cap.ratio)}`);
    else strain.push(`Demand over capacity on the line of constant eccentricity: ${Math.abs(d.Pu) * s.h > Mu ? `$P_u/\\phi P_n$ = ${f.F(Math.abs(d.Pu))} / ${f.F(Math.abs(cap.phiPn))}` : `$M_u/\\phi M_n$ = ${f.M(Mu)} / ${f.M(Math.hypot(cap.phiMy, cap.phiMz))}`} = ${cap.ratio.toFixed(3)}  ${verdict(cap.ratio)}`);
  } else if (d.Pu !== 0) strain.push(`Axial force alone: $P_u/\\phi P_n$ = ${f.F(Math.abs(d.Pu))} / ${f.F(Math.abs(cap.phiPn))} = ${cap.ratio.toFixed(3)}  ${verdict(cap.ratio)}`);
  if (strain.length) steps.push({ ref: '22.2, 22.4, 21.2', title: 'Axial force with bending', lines: strain });
  if (sh && (sh.Vy > 0 || sh.Vz > 0)) {
    const lines: string[] = [];
    for (const [ax, q, V, Av] of [['y', sh.y, sh.Vy, sh.Av[0]], ['z', sh.z, sh.Vz, sh.Av[1]]] as ['y' | 'z', ShearCheck, number, number][]) {
      if (!(V > 0)) continue;
      lines.push(`Along ${ax}: $d$ = ${f.d(q.d)}, $N_u$ = ${f.F(sh.Nu)} (compression positive): $V_c$ = ${f.F(q.Vc)}  (Table 22.5.5.1${q.hasMin ? 'a, b' : `c, $\\lambda_s$ = ${n4(q.lambdaS)}`}); $V_s = A_vf_{yt}d/s$ = ${f.A(Av)} × ${f.s(Math.min(sh.fyt, 60000))} × ${f.d(q.d)} / ${f.d(sh.s)}${q.Vs >= q.VsMax * 0.9999 ? ', limited by 22.5.1.2,' : ''} = ${f.F(q.Vs)}`, `$V_u/\\phi V_n$ = ${f.F(V)} / ${f.F(q.phiVn)} = ${q.ratio.toFixed(3)}  ${verdict(q.ratio)}`);
    }
    if (sh.y.ratio > 0.5 && sh.z.ratio > 0.5 && sh.Vy > 0) lines.push(`Both ratios are above 0.5: (${sh.y.ratio.toFixed(3)} + ${sh.z.ratio.toFixed(3)}) / 1.5 = ${((sh.y.ratio + sh.z.ratio) / 1.5).toFixed(3)}  (22.5.1.11)`);
    steps.push({ ref: '22.5', title: 'Shear with axial force', lines });
  }
  const ratio = Math.max(cap.ratio, sh?.ratio ?? 0), demand = [`$P_u$ = ${f.F(Math.abs(d.Pu))} (${d.Pu >= 0 ? 'compression' : 'tension'})`, `$M_{uy}$ = ${f.M(Math.abs(d.Muy))}`, `$M_{uz}$ = ${f.M(Math.abs(d.Muz))}`]; if (sh?.Vy) demand.push(`$V_{uy}$ = ${f.F(sh.Vy)}`); if (sh?.Vz) demand.push(`$V_{uz}$ = ${f.F(sh.Vz)}`);
  const A = [...new Set(s.bars.map(b => b.A))];
  return { cap, calc: { code: 'ACI 318-19', ok: ratio <= 1 && okExtra, ratio, steps, given: [...where, ['Section', circ ? `Round, $D$ = ${f.d(s.h)}` : `$b$ = ${f.d(s.b)} (along $y$), $h$ = ${f.d(s.h)} (along $z$)`], ['Materials', `$f_c'$ = ${f.s(s.fc)}, $f_y$ = ${f.s(s.fy)}, $\\beta_1$ = ${n4(beta1Of(s.fc))}`], ['Bars', `${s.bars.length} bars, ${A.length === 1 ? `${f.A(A[0])} each, ` : ''}$A_{st}$ = ${f.A(lim.Ast)}, ${s.spiral ? 'spirals' : 'ties'}`], ['Required strength', demand.join(', ')]], note: [...new Set(['Bar and tie spacing, splices, anchorage, joints, torsion and the seismic provisions of Chapter 18 are not covered.', ...notes])].join(' ') } };
}
export const columnRowSheet = (r: ColumnRow, u: UnitSystem, where: [string, string][]): CalcSheet => { const c = columnSheet(r.section, { Pu: r.Pu, Muy: r.Muy, Muz: r.Muz, My0: r.My0, Mz0: r.Mz0, slender: r.slender }, r.shear, u, where, r.notes, r.ok).calc; return { ...c, ratio: r.ratio, ok: r.ok }; };
/** The calculation of a beam: the face with the larger ratio in flexure, with the largest shear, by the sheet of the beam check, and the steel that is needed. */
export function beamRowSheet(r: BeamRow, u: UnitSystem, where: [string, string][]): CalcSheet {
  const f = lbs(u), g = r.top.ratio > r.bottom.ratio ? r.top : r.bottom, c = concreteCalc({ ...g.input, Mu: g.Mu, Vu: r.shear.Vu }, { ...g.check, Vc: r.shear.check.Vc, Vs: r.shear.check.Vs, phiVn: r.shear.check.phiVn, rho: r.shear.check.rho, sizeEffect: r.shear.check.sizeEffect, ratios: { flexure: g.ratio, shear: r.shear.check.ratios.shear }, notes: [] }, u);
  const need = ([['bottom', r.bottom], ['top', r.top]] as const).filter(([, q]) => q.Mu > 0).map(([n, q]) => `At the ${n}: $M_u$ = ${f.M(q.Mu)} needs $A_s$ = ${Number.isFinite(q.need.As) ? f.A(q.need.As) : 'more than the section can take'}${q.need.AsPrime > 0 && Number.isFinite(q.need.AsPrime) ? ` with compression steel ${f.A(q.need.AsPrime)}` : ''} ($A_{s,min}$ = ${f.A(q.need.AsMin)}); given ${f.A(q.input.As)}`);
  if (r.shear.needAvS > 0) need.push(`Shear: $A_v/s$ of at least ${n4(r.shear.needAvS * IN / u.dim.f)} ${u.dim.label}²/${u.dim.label} is needed`);
  return { ...c, given: [...where, ...c.given], steps: [...c.steps, { ref: '9.5, 9.6', title: 'Steel needed', lines: need }], ratio: r.ratio, ok: r.ok, note: ['T-sections, torsion, bar spacing, development, cutoff, deflection and crack control are not covered.', ...r.notes].join(' ') };
}
