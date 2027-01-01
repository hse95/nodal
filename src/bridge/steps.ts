/** The calculation of one checked section, written out as formulas with their numbers, each with its source. */
import type { GirderPoint } from './girder';
import type { SlabPoint } from './slab';

export interface Step { title: string; /** TeX: the formula, and below it the same with numbers */ tex: string; numbers?: string; refs: string[] }
/** One checked section of any bridge, as the page and the report show it. Dead and live loads are unfactored. */
export interface CheckLine { where: string; check: 'bending' | 'shear' | 'service'; unit: string; dead: number; live: number; C: number; inventory: number; operating: number; vehicle: string; steps: Step[] }

/** What a check looks at, in words. */
export const CHECKS: Record<CheckLine['check'], string> = { bending: 'bending', shear: 'shear', service: 'stress under daily traffic' };
const f = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '\\infty'), U = (u: string) => `\\;\\text{${u}}`, n0 = (x: number) => (Math.abs(x) >= 100 ? f(x, 0) : f(x, 1));
const factors = (lrfr: boolean) => (lrfr ? { dc: '1.25', dw: '1.50', inv: '1.75', op: '1.35' } : { dc: '1.3', dw: '1.3', inv: '2.17', op: '1.3' });
/** RF = (C − dead) / (γ L) for the two levels. */
function ratingSteps(p: { C: number; dead: string; D: number; LL: number; inventory: number; operating: number }, lrfr: boolean, d = 1): Step[] {
  const g = factors(lrfr), one = (title: string, k: string, r: number): Step => ({ title, tex: `RF=\\dfrac{C-\\sum\\gamma_D D}{\\gamma_L\\,(L+I)}`, numbers: `=\\dfrac{${f(p.C, d)}-${f(p.D, d)}}{${k}\\times ${f(p.LL, d)}}=\\mathbf{${f(r)}}`, refs: ['mbe'] });
  return [{ title: 'Factored dead load', tex: `\\sum\\gamma_D D=${p.dead}`, numbers: `=${f(p.D, d)}`, refs: ['mbe'] }, one('Inventory rating factor', g.inv, p.inventory), one('Operating rating factor', g.op, p.operating)];
}
export function slabLine(p: SlabPoint, lrfr: boolean, fc: number, fy: number, condition: number): CheckLine {
  const s = p.sign, g = factors(lrfr), D = s * (Number(g.dc) * p.MDC + Number(g.dw) * p.MDW), pc = Math.max(0.85, condition), u = 'kip·ft/ft';
  return { where: p.where, check: 'bending', unit: u, dead: p.MDC + p.MDW, live: p.MLL, C: p.C, inventory: p.inventory, operating: p.operating, vehicle: p.vehicle, steps: [
    { title: 'Compression block', tex: 'a=\\dfrac{A_s f_y}{0.85\\,f\'_c\\,b}', numbers: `=\\dfrac{${f(p.As)}\\times ${fy}}{0.85\\times ${fc}\\times 12}=${f(p.a)}${U('in')}`, refs: [lrfr ? 'lrfd' : 'std'] },
    { title: 'Nominal strength', tex: 'M_n=A_s f_y\\left(d-\\dfrac{a}{2}\\right)', numbers: `=\\dfrac{${f(p.As)}\\times ${fy}}{12}\\left(${f(p.d)}-\\dfrac{${f(p.a)}}{2}\\right)=${f(p.Mn, 1)}${U(u)}`, refs: [lrfr ? 'lrfd' : 'std'] },
    { title: 'Capacity', tex: lrfr ? 'C=\\varphi_c\\,\\varphi\\,M_n' : 'C=\\varphi\\,M_n', numbers: `=${lrfr ? f(pc) + '\\times ' : ''}${f(p.phi)}\\times ${f(p.Mn, 1)}=${f(p.C, 1)}${U(u)}`, refs: ['mbe'] },
    lrfr ? { title: `Width that carries one lane, ${p.lanes}`, tex: p.lanes.startsWith('two') ? 'E=84+1.44\\sqrt{L_1 W_1}\\le \\dfrac{12\\,W}{N_L}' : 'E=10+5\\sqrt{L_1 W_1}', numbers: `\\Rightarrow E=${f(p.E, 1)}${U('in')}`, refs: ['lrfd'] } : { title: 'Width that carries one line of wheels', tex: 'E=4+0.06\\,S\\le 7\\;\\text{ft}', numbers: `\\Rightarrow E=${f(p.E / 12, 2)}${U('ft')}`, refs: ['std'] },
    { title: 'Impact', tex: lrfr ? 'IM=33\\,\\%\\;\\text{on the axles}' : 'I=\\dfrac{50}{S+125}\\le 0.30', numbers: lrfr ? undefined : `=${f(p.impact, 3)}`, refs: [lrfr ? 'lrfd' : 'std'] },
    { title: `Live load moment: ${p.vehicle}`, tex: `L+I=\\dfrac{M_{\\text{lane}}}{${lrfr ? 'E' : '2E'}}`, numbers: `=${f(s * p.MLL)}${U(u)}`, refs: ['nodal'] },
    ...ratingSteps({ C: p.C, dead: `${g.dc}\\,D_C+${g.dw}\\,D_W=${g.dc}\\times ${f(s * p.MDC)}+${g.dw}\\times ${f(s * p.MDW)}`, D, LL: s * p.MLL, inventory: p.inventory, operating: p.operating }, lrfr)] };
}
export function girderLine(p: GirderPoint, lrfr: boolean, g0: { moment: number; shear: number }, spacing: number, tee: boolean, condition: number): CheckLine {
  const d = p.detail, s = p.sign, g = factors(lrfr), spec = lrfr ? 'lrfd' : 'std', D = s * (Number(g.dc) * (p.D1 + p.D2) + Number(g.dw) * p.DW), pc = Math.max(0.85, condition), steps: Step[] = [], add = (title: string, tex: string, numbers?: string, ...refs: string[]) => steps.push({ title, tex, numbers, refs: refs.length ? refs : [spec] });
  const line: CheckLine = { where: p.where, check: p.check, unit: p.unit, dead: p.D1 + p.D2 + p.DW, live: p.LL, C: p.C, inventory: p.inventory, operating: p.operating, vehicle: p.vehicle, steps };
  const shearD = p.check === 'shear', share = shearD ? g0.shear : g0.moment;
  const lanes = () => add('Share of one lane on this girder', lrfr ? (shearD ? 'g=0.2+\\dfrac{S}{12}-\\left(\\dfrac{S}{35}\\right)^{2}' : 'g=0.075+\\left(\\dfrac{S}{9.5}\\right)^{0.6}\\left(\\dfrac{S}{L}\\right)^{0.2}\\left(\\dfrac{K_g}{12\\,L\\,t_s^3}\\right)^{0.1}') : `g=\\dfrac{S}{${tee ? '12' : '11'}}\\;\\text{lanes}`, lrfr ? `=${f(share, 3)}` : `=\\dfrac{${f(spacing)}}{${tee ? '12' : '11'}}=${f(share, 3)}`, spec);
  if (p.rule === 'ps') {
    add('Stress in the strands at ultimate', lrfr ? 'f_{ps}=f_{pu}\\left(1-0.28\\,\\dfrac{c}{d_p}\\right)' : 'f_{su}=f_{pu}\\left(1-\\dfrac{0.28}{\\beta_1}\\,\\dfrac{\\rho^{*} f_{pu}}{f\'_c}\\right)', `=${f(d.fps, 1)}${U('ksi')}${lrfr ? `\\quad(c=${f(d.c)}${U('in')},\\;d_p=${f(d.dp, 1)}${U('in')})` : ''}`);
    add('Nominal strength', 'M_n=A_{ps}f_{ps}\\left(d_p-\\dfrac{a}{2}\\right)', `=\\dfrac{${f(d.Aps)}\\times ${f(d.fps, 1)}}{12}\\left(${f(d.dp, 1)}-\\dfrac{${f(d.a)}}{2}\\right)=${n0(d.Mn)}${U('kip·ft')}`);
  } else if (p.rule === 'rc') {
    add('Compression block', 'a=\\dfrac{A_s f_y}{0.85\\,f\'_c\\,b}', `\\Rightarrow a=${f(d.a)}${U('in')}\\quad(A_s=${f(d.As)}${U('in²')},\\;b=${f(d.b, 1)}${U('in')})`); add('Nominal strength', 'M_n=A_s f_y\\left(d-\\dfrac{a}{2}\\right)', `=\\dfrac{${f(d.As)}\\times ${d.fy}}{12}\\left(${f(d.d)}-\\dfrac{${f(d.a)}}{2}\\right)\\Rightarrow ${n0(d.Mn)}${U('kip·ft')}`);
  } else if (p.rule === 'steel+') {
    add('Plastic moment', 'M_p=\\sum F_i\\,|y_i-D_p|', `=${n0(d.Mp)}${U('kip·ft')}\\quad(D_p=${f(d.Dp, 1)}${U('in')},\\;D_t=${f(d.Dt, 1)}${U('in')})`); add('Yield moment, with the stresses of the construction stages', 'M_y=M_{D1}+M_{D2}+S_n\\left(F_y-\\dfrac{M_{D1}}{S_{nc}}-\\dfrac{M_{D2}}{S_{3n}}\\right)', `=${n0(d.My)}${U('kip·ft')}`); add('Nominal strength', lrfr ? 'M_n=M_p\\left(1.07-0.7\\,\\dfrac{D_p}{D_t}\\right)\\le 1.3\\,M_y\\;\\text{(continuous)}' : 'M_n\\le M_p', `\\Rightarrow M_n=${n0(d.Mn)}${U('kip·ft')}`);
  } else if (p.rule === 'steel-') {
    add('Stress at which the lower flange buckles between the cross-frames', 'F_{nc}=C_b\\left[1-0.3\\,\\dfrac{L_b-L_p}{L_r-L_p}\\right]F_y\\le F_y', `\\Rightarrow F_{nc}=${f(d.Fnc, 1)}${U('ksi')}\\quad(L_b=${f(d.Lb, 0)},\\;L_p=${f(d.Lp, 0)},\\;L_r=${f(d.Lr, 0)}${U('in')},\\;C_b=${f(d.Cb)})`, 'lrfd'); add('Nominal strength', 'M_n=F_{nc}\\,S_{xc}', `=\\dfrac{${f(d.Fnc, 1)}\\times ${f(d.s, 0)}}{12}=${n0(d.Mn)}${U('kip·ft')}`, 'lrfd');
  } else if (p.rule === 'ps3') {
    add('Compression from the strands at the bottom', 'f_{pb}=\\dfrac{P_e}{A}+\\dfrac{P_e\\,e}{S_b}', `=\\dfrac{${n0(d.pe)}}{${f(d.A, 0)}}+\\dfrac{${n0(d.pe)}\\times ${f(d.e, 1)}}{${f(d.Sb, 0)}}=${f(d.fp, 3)}${U('ksi')}`); add('Tension from the dead loads', 'f_D=\\dfrac{M_{D1}}{S_b}+\\dfrac{M_{D2}+M_{DW}}{S_{bc}}', `=${f(d.fd, 3)}${U('ksi')}`); lanes(); add('Tension from the live load', 'f_L=\\dfrac{M_{L+I}}{S_{bc}}', `=${f(d.fl, 3)}${U('ksi')}`, 'nodal');
    add('Allowed tension', lrfr ? 'f_t=0.19\\sqrt{f\'_c}\\le 0.6\\;\\text{ksi}' : 'f_t=6\\sqrt{f\'_c}\\;\\text{(psi)}', `=${f(d.allow, 3)}${U('ksi')}`); add(lrfr ? 'Service III rating factor' : 'Rating factor for tension in the concrete', 'RF=\\dfrac{f_{pb}+f_t-f_D}{\\gamma\\,f_L}', `=\\dfrac{${f(d.fp, 3)}+${f(d.allow, 3)}-${f(d.fd, 3)}}{${d.k}\\times ${f(d.fl, 3)}}=\\mathbf{${f(p.inventory)}}`, 'mbe'); return line;
  } else if (p.rule === 'steel2') {
    add('Dead load stress in the lower flange', 'f_D=\\dfrac{M_{D1}}{S_{nc}}+\\dfrac{M_{D2}+M_{DW}}{S_{3n}}', `=${f(d.fd, 2)}${U('ksi')}`); lanes(); add('Live load stress', 'f_L=\\dfrac{M_{L+I}}{S_n}', `=${f(d.fl, 2)}${U('ksi')}`, 'nodal'); add('Limit, so that heavy trucks leave no lasting sag', 'f_R', `=${f(d.R, 1)}${U('ksi')}`);
    for (const [t, k, r] of [[lrfr ? 'Service II, inventory' : 'Overload, inventory', d.ki, p.inventory], [lrfr ? 'Service II, operating' : 'Overload, operating', d.ko, p.operating]] as const) add(t, 'RF=\\dfrac{f_R-f_D}{\\gamma\\,f_L}', `=\\dfrac{${f(d.R, 1)}-${f(d.fd, 2)}}{${f(k)}\\times ${f(d.fl, 2)}}=\\mathbf{${f(r)}}`, 'mbe'); return line;
  } else if (p.rule === 'steelV') { add('Shear strength of the web', d.k > 5 ? 'V_n=0.58F_y D t_w\\left[C+\\dfrac{0.87(1-C)}{\\sqrt{1+(d_0/D)^2}}\\right]' : 'V_n=C\\times 0.58\\,F_y D\\,t_w', `=${n0(d.Vn)}${U('kip')}\\quad(C=${f(d.C)})`); }
  else if (p.rule === 'psV') { add('Shear carried by the concrete', 'V_c=\\min(V_{ci},\\,V_{cw})', `=\\min(${n0(d.Vci)},\\,${n0(d.Vcw)})${U('kip')}`); add('Shear carried by the stirrups', 'V_s=\\dfrac{A_v f_y d_v\\cot\\theta}{s}', `=${n0(d.Vs)}${U('kip')}`); add('Nominal strength', 'V_n=V_c+V_s', `=${n0(d.Vn)}${U('kip')}`); }
  else if (p.rule === 'rcV') { add('Nominal shear strength', 'V_n=2\\sqrt{f\'_c}\\,b_w d+\\dfrac{A_v f_y d}{s}', `=${n0(d.Vc)}+${n0(d.Vs)}=${n0(d.Vn)}${U('kip')}`); }
  const phi = d.phi ?? 1, cap = shearD ? 'V_n' : 'M_n', N = shearD ? d.Vn : d.Mn; add('Capacity', lrfr ? `C=\\varphi_c\\,\\varphi\\,${cap}` : `C=\\varphi\\,${cap}`, `=${lrfr ? f(pc) + '\\times ' : ''}${f(phi)}\\times ${n0(N)}=${n0(p.C)}${U(p.unit)}`, 'mbe'); lanes();
  add(`Live load: ${p.vehicle}`, 'L+I=g\\,(1+I)\\,M_{\\text{lane}}'.replace('M_', shearD ? 'V_' : 'M_'), `=${n0(s * p.LL)}${U(p.unit)}`, 'nodal');
  steps.push(...ratingSteps({ C: p.C, dead: `${g.dc}\\,(D_1+D_2)+${g.dw}\\,D_W=${g.dc}\\,(${n0(s * p.D1)}+${n0(s * p.D2)})+${g.dw}\\times ${n0(s * p.DW)}`, D, LL: s * p.LL, inventory: p.inventory, operating: p.operating }, lrfr)); return line;
}
/** A formula as plain text, for tables that show no typeset formulas. */
export function texToText(t: string): string { let s = t; for (let i = 0; i < 4; i++) s = s.replace(/\\d?frac\{((?:[^{}]|\{[^{}]*\})*)\}\{((?:[^{}]|\{[^{}]*\})*)\}/g, '($1)/($2)').replace(/\\sqrt\{((?:[^{}]|\{[^{}]*\})*)\}/g, '√($1)').replace(/\\(?:text|mathbf)\{([^{}]*)\}/g, '$1'); return s.replace(/\\(?:left|right|[,;:! ])/g, m => (/left|right/.test(m) ? '' : ' ')).replace(/\\quad/g, '  ').replace(/\\times|\\cdot/g, '×').replace(/\\varphi|\\phi/g, 'φ').replace(/\\gamma/g, 'γ').replace(/\\beta/g, 'β').replace(/\\rho/g, 'ρ').replace(/\\theta/g, 'θ').replace(/\\sum/g, 'Σ').replace(/\\cot/g, 'cot ').replace(/\\min/g, 'min').replace(/\\le/g, '≤').replace(/\\Rightarrow/g, '→').replace(/\\infty/g, '∞').replace(/\\%/g, '%').replace(/[{}]/g, '').replace(/_|\^\*?/g, m => (m[0] === '^' ? '^' : '')).replace(/\\/g, '').replace(/ +/g, ' ').trim(); }
