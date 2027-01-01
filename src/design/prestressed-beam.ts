/**
 * A simply supported pretensioned beam with a uniform load: losses, stresses at transfer and in service, camber and deflection.
 * Pounds and inches; stresses in the concrete are positive in compression.
 *
 *   losses      P. Zia, H. K. Preston, N. L. Scott and E. B. Workman, "Estimating prestress losses", Concrete International 1(6), 1979,
 *               the method of the PCI Design Handbook, for pretensioned members (Kes = 1, Kcir = 0.9, Ksh = 1) at midspan:
 *                 fcir = 0.9 (Pi/A + Pi e²/I) − Mg e/I,  ES = (Ep/Eci) fcir,  fcds = Msd e/I,  CR = Kcr (Ep/Ec)(fcir − fcds)
 *                 SH = 8.2·10⁻⁶ Ep (1 − 0.06 V/S)(100 − RH),  RE = [Kre − J (SH + CR + ES)] C
 *               with Kre, J and C for low-relaxation strand.
 *   stresses    gross section, P/A ± P e y/I ∓ M y/I, limits of ACI 318-19, 24.5.3 and 24.5.4, classes U, T, C of 24.5.2
 *   camber      elastic, with the multipliers of L. D. Martin (PCI Journal 22(1), 1977) for members without composite topping
 */
import { EcOf } from './column';
import { bondedOnly, EP, RCSection, ruptureOf, withStress } from './section';
import { crackedInertia, effectiveInertia } from './cracked';

/** C for low-relaxation strand by fpi/fpu from 0.60 to 0.80 (Zia et al., Table 2). */
const C_LR = [0.33, 0.37, 0.41, 0.45, 0.49, 0.53, 0.57, 0.61, 0.66, 0.70, 0.75, 0.80, 0.85, 0.90, 0.95, 1.00, 1.05, 1.11, 1.16, 1.22, 1.28];
/** Interpolated in the table; below 0.60 by the formulas of the PCI Design Handbook. */
export function relaxationC(r: number): number { if (r >= 0.6) { const x = Math.min(20, (r - 0.6) * 100), i = Math.min(19, Math.floor(x + 1e-9)); return C_LR[i] + (x - i) * (C_LR[i + 1] - C_LR[i]); } return r > 0.54 ? r / 0.21 * (r / 0.9 - 0.55) : r / 4.25; }
export interface BeamLoads { /** Span [in]; own weight, superimposed dead and live load [lb/in]. */ L: number; w0: number; wd: number; wl: number }
export interface PrestressInput extends BeamLoads {
  /** Jacking stress, concrete strength at transfer and its modulus (0 = 57000 √f′ci) [psi]. */ fpj: number; fci: number; Eci: number;
  /** Relative humidity [%], volume over surface [in] (0 = area over perimeter), creep coefficient Kcr. */ RH: number; VS: number; Kcr: number;
  /** Height of the centroid of the strands above the bottom at the ends [in] (null = as at midspan) and where they are held down, as a share of the span from each end. */ zEnd: number | null; harp: number;
  /** Lump sum for all losses [psi] in place of the calculation (0 = calculate); multipliers: erection weight, erection camber, final weight, final camber, final superimposed dead load. */ lump: number; mult: number[];
}
export interface Loss { Pi: number; e: number; Mg: number; Msd: number; fcir: number; fcds: number; ES: number; CR: number; SH: number; RE: number; Kre: number; J: number; C: number; VS: number; total: number; fse: number; lump: boolean }
export interface StressCheck { stage: 'transfer' | 'sustained' | 'service'; where: string; /** Distance from the end [in]. */ x: number; P: number; e: number; M: number; top: number; bottom: number; /** Limits: compression, and tension as a positive number (Infinity: no limit, the class tells). */ comp: number; tens: number; ok: boolean; rule: string }
export interface PrestressResult {
  loss: Loss; section: RCSection; Aps: number; Eci: number; checks: StressCheck[]; klass: 'U' | 'T' | 'C'; /** Largest tension under the full service load [psi]. */ ft: number; fr: number;
  /** Deflections [in], camber positive. */ camber: { p: number; w: number; release: number; erection: number; d: number; final: number; live: number; Ie: number; Icr: number; ratio: number }; ok: boolean; notes: string[];
}
const perimeter = (s: RCSection): number => { const o = s.col.rings![0]; return Array.isArray(o) ? o.reduce((t, a, i) => { const b = o[(i + 1) % o.length]; return t + Math.hypot(b[0] - a[0], b[1] - a[1]); }, 0) : 2 * Math.PI * o.r; };
export function prestressedBeam(s: RCSection, o: PrestressInput): PrestressResult {
  bondedOnly(s, 'the losses, the transfer length and the camber are those of pretensioned strands.'); if (!s.strands.length) throw new Error('The section has no strands. Give them in Reinforced Section.'); const need = (ok: boolean, why: string) => { if (!ok) throw new Error(why); };
  const fpu = s.fpu, { A, Iy: I, Iyz, top: yt, bottom: yb } = s.g, Aps = s.strands.reduce((t, b) => t + b.A, 0), yc = s.strands.reduce((t, b) => t + b.A * b.y, 0) / Aps, zc = s.strands.reduce((t, b) => t + b.A * b.z, 0) / Aps, e = -zc, L = o.L, db = Math.max(...s.strands.map(b => b.d));
  need(Math.abs(yc) < 1e-4 * s.col.b && Math.abs(Iyz) < 1e-6 * (I + s.g.Iz), 'The outline and the strands must be symmetric about the vertical axis; otherwise the beam also bends sideways.');
  need(L > 0, 'The span must be positive'); need(o.w0 >= 0 && o.wd >= 0 && o.wl >= 0, 'The loads are downward and cannot be negative'); need(o.fpj > 0, 'Give the jacking stress'); need(o.fpj <= 0.8 * fpu * 1.0001, `The jacking stress is ${(o.fpj / fpu).toFixed(2)} fpu. ACI 318-19 allows at most 0.80 fpu and 0.94 fpy (Table 20.3.2.5.1).`); need(o.fpj >= 0.3 * fpu, `The jacking stress is only ${(o.fpj / fpu).toFixed(2)} fpu. Check the units.`);
  need(o.fci >= 2000 && o.fci <= s.col.fc * 1.0001, 'The concrete strength at transfer f′ci must lie between 2000 psi (14 MPa) and f′c'); need(o.RH >= 0 && o.RH <= 100, 'The relative humidity is between 0 and 100 %'); need(o.Kcr >= 0 && o.Kcr <= 4, 'The creep factor Kcr is 2.0 for normalweight and 1.6 for sand-lightweight concrete'); need(o.harp > 0 && o.harp <= 0.5, 'The hold-down point is a share of the span between 0 and 0.5'); need(o.mult.length === 5 && o.mult.every(m => m >= 0 && m < 10), 'Give five multipliers'); need(o.lump >= 0 && o.lump < 0.5 * o.fpj, 'The lump sum of losses must be less than half of the jacking stress');
  const e1 = o.zEnd === null ? e : yb - o.zEnd; need(o.zEnd === null || (o.zEnd > 0 && o.zEnd < s.col.h), 'The height of the strands at the ends must lie inside the section');
  const Eci = o.Eci > 0 ? o.Eci : EcOf(o.fci) * (s.Ec / EcOf(s.col.fc)), notes: string[] = [], lt = 50 * db; need(L > 4 * lt, 'The span is shorter than four transfer lengths (50 strand diameters each): too short for this calculation');
  // Losses at midspan.
  const Pi = Aps * o.fpj, Mg = o.w0 * L * L / 8, Msd = o.wd * L * L / 8, fcir = 0.9 * (Pi / A + Pi * e * e / I) - Mg * e / I, fcds = Msd * e / I, VS = o.VS > 0 ? o.VS : A / perimeter(s), [Kre, J] = fpu > 260000 ? [5000, 0.040] : [4630, 0.037], C = relaxationC(o.fpj / fpu);
  const ES = EP / Eci * fcir, CR = Math.max(0, o.Kcr * EP / s.Ec * (fcir - fcds)), SH = Math.max(0, 8.2e-6 * EP * (1 - 0.06 * VS) * (100 - o.RH)), RE = Math.max(0, (Kre - J * (SH + CR + ES)) * C), total = o.lump > 0 ? o.lump : ES + CR + SH + RE, fse = o.fpj - total;
  need(fcir > 0, 'The concrete at the strands is not compressed at transfer: the prestress is too small for the own weight'); need(fse > 0, 'The losses are larger than the jacking stress');
  if (fcir > 0.6 * o.fci) notes.push('The concrete stress at the strands at transfer is above 0.60 f′ci, outside the range of the loss formulas.');
  const loss: Loss = { Pi, e, Mg, Msd, fcir, fcds, ES, CR, SH, RE, Kre, J, C, VS, total, fse, lump: o.lump > 0 }, section = withStress(s, fse), St = I / yt, Sb = I / yb, a = o.harp * L, ecc = (x: number) => e1 + (e - e1) * Math.min(1, Math.min(x, L - x) / a), mom = (w: number, x: number) => w * x * (L - x) / 2;
  const stress = (P: number, x: number, M: number) => ({ P, x, M, e: ecc(x), top: P / A - P * ecc(x) / St + M / St, bottom: P / A + P * ecc(x) / Sb - M / Sb }), root = (f: number) => s.lambda * Math.sqrt(f), checks: StressCheck[] = [];
  const put = (stage: StressCheck['stage'], where: string, q: ReturnType<typeof stress>, comp: number, tens: number, rule: string) => { checks.push({ stage, where, ...q, comp, tens, rule, ok: Math.max(q.top, q.bottom) <= comp * (1 + 1e-9) && Math.min(q.top, q.bottom) >= -tens * (1 + 1e-9) }); };
  // Transfer: after elastic shortening, with the own weight on the span.
  const Pt = Aps * (o.fpj - (o.lump > 0 ? Math.min(ES, o.lump) : ES)); put('transfer', 'End, after the transfer length', stress(Pt, lt, mom(o.w0, lt)), 0.7 * o.fci, 6 * root(o.fci), '24.5.3.1, 24.5.3.2');
  if (o.zEnd !== null && a > lt * 1.001 && o.harp < 0.5) put('transfer', 'Hold-down point', stress(Pt, a, mom(o.w0, a)), 0.6 * o.fci, 3 * root(o.fci), '24.5.3.1, 24.5.3.2'); put('transfer', 'Midspan', stress(Pt, L / 2, Mg), 0.6 * o.fci, 3 * root(o.fci), '24.5.3.1, 24.5.3.2');
  // Service: where the bottom has its largest tension, and midspan. The force after all losses.
  const Pe = Aps * fse, W = o.w0 + o.wd, full = W + o.wl, at = (w: number) => { let best = stress(Pe, L / 2, mom(w, L / 2)); for (let i = 0; i <= 200; i++) { const x = lt + (L / 2 - lt) * i / 200, q = stress(Pe, x, mom(w, x)); if (q.bottom < best.bottom - 1e-6 * s.col.fc) best = q; } return best; };
  // Sustained loads compress the top at midspan and, where the moment is small, the bottom near the ends: the largest compression anywhere counts.
  let most = stress(Pe, lt, mom(W, lt)); for (let i = 1; i <= 200; i++) { const q = stress(Pe, lt + (L / 2 - lt) * i / 200, mom(W, lt + (L / 2 - lt) * i / 200)); if (Math.max(q.top, q.bottom) > Math.max(most.top, most.bottom) + 1e-9 * s.col.fc) most = q; }
  put('sustained', 'Midspan', stress(Pe, L / 2, mom(W, L / 2)), 0.45 * s.col.fc, Infinity, '24.5.4.1'); if (most.x < L / 2 * 0.9999) put('sustained', most.x < lt * 1.0001 ? 'End, after the transfer length' : `${(most.x / L).toFixed(2)} of the span`, most, 0.45 * s.col.fc, Infinity, '24.5.4.1'); const mid = stress(Pe, L / 2, mom(full, L / 2)), worst = at(full); put('service', 'Midspan', mid, 0.6 * s.col.fc, Infinity, '24.5.4.1'); if (worst.x < L / 2 * 0.9999) put('service', `${(worst.x / L).toFixed(2)} of the span`, worst, 0.6 * s.col.fc, Infinity, '24.5.4.1');
  const ft = Math.max(0, -worst.bottom, -mid.top), r = Math.sqrt(s.col.fc), klass = ft <= 7.5 * r ? 'U' : ft <= 12 * r ? 'T' : 'C', fr = ruptureOf(s);
  // Camber and deflection at midspan.
  const p = Pt / (Eci * I) * (e1 * L * L / 8 + (e - e1) * (L * L / 8 - a * a / 6)), w = 5 * o.w0 * L ** 4 / (384 * Eci * I), d = 5 * o.wd * L ** 4 / (384 * s.Ec * I), [m1, m2, m3, m4, m5] = o.mult, fl = mom(o.wl, L / 2) / Sb, fb = -mid.bottom, Icr = crackedInertia(section, Math.PI / 2).Icr;
  // The part of the live load up to cracking: Mcr/Ma = 1 − (ft − fr)/fL (PCI Design Handbook), then 24.2.3.9.
  const q = fl > 0 && fb > fr ? Math.max(0, 1 - (fb - fr) / fl) : 1, Ie = q < 1 ? effectiveInertia(1, q, I, Icr, true) : I, live = 5 * o.wl * L ** 4 / (384 * s.Ec * Ie), release = p - w, erection = m2 * p - m1 * w, final = m4 * p - m3 * w - m5 * d;
  if (fb > fr && fb - fr > fl && o.wl > 0) notes.push('The section cracks under the dead load alone. The multipliers for the long-term deflection are for uncracked members.'); if (klass === 'C') notes.push('Class C: the stresses in service need the cracked section (24.5.2.3). Connect Cracked Section.');
  const ok = checks.every(c => c.ok); if (!ok) notes.push(checks.filter(c => !c.ok).map(c => `The stress limits are exceeded at ${c.stage === 'transfer' ? 'transfer' : 'service'}: ${c.where.toLowerCase()}.`).join(' ') + (checks.some(c => !c.ok && c.stage === 'transfer' && Math.min(c.top, c.bottom) < -c.tens) ? ' Tension above the limit at transfer needs bonded bars for the whole tension force (24.5.3.2.1).' : ''));
  return { loss, section, Aps, Eci, checks, klass, ft, fr, camber: { p, w, release, erection, d, final, live, Ie, Icr, ratio: live > 0 ? L / live : Infinity }, ok, notes };
}
