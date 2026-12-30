/**
 * Member strengths by AISC 360-22 (and 360-16) for rolled and welded doubly symmetric I-shapes, channels, tees, single
 * and double angles, rectangular and round HSS and pipe, LRFD or ASD: tension (D2), compression (E3, E4, E5, E6, E7),
 * flexure (F2 to F10), shear (G2.1, G3 to G6), torsion of HSS (H3.1) and combined forces (H1.1, H1.2, H2, H3.2).
 * Kips and inches throughout. Every strength is computed by one function that can also write its steps out (`Writer`),
 * so the calculation report shows the numbers that were used.
 *
 * What differs between the two editions for these limit states: the coefficient of Equation F6-4 (0.69 in 2016, 0.70 in
 * 2022), the sum over both axes in Equation H3-6 (written out in 2022), and symbols (Fn for Fcr in Chapter E).
 *
 * Signs: P positive in tension. Mx positive when the +z side of the section is in compression (sagging for a beam with
 * z up), My positive when the +y side is in compression.
 */
import { SteelShape, angleGeometry, AngleGeometry } from './shapes';

export type Edition = '360-22' | '360-16';
export type Method = 'LRFD' | 'ASD';
export const E_STEEL = 29000, G_STEEL = 11200;
export interface MemberData {
  Fy: number; Fu?: number; method?: Method; edition?: Edition;
  /** Effective lengths for flexural buckling about x and y and for torsional buckling, and the unbraced length for lateral-torsional buckling [in]. */
  Lcx: number; Lcy: number; Lcz?: number; Lb: number; Cb?: number;
  /** Effective net area for tension rupture [in²]; rupture is checked only when it and Fu are given. */
  Ae?: number;
  /** Single angles loaded through one leg (E5): a = E5(a), b = E5(b); connected through the long or the short leg. */
  angle?: 'none' | 'a-long' | 'a-short' | 'b-long' | 'b-short';
  /** Double angles: number of intermediate connectors (welded or with pretensioned bolts, E6.1(b)). */
  connectors?: number;
  /** Distance from maximum to zero shear for round HSS, and the member length for torsion [in]. */
  Lv?: number;
  /** The stem of a tee (web legs of a double angle) or the long leg of an angle is in compression somewhere in the unbraced length. */
  reversed?: boolean;
}
export interface Demand { P: number; Mx: number; My: number; Vx: number; Vy: number; T: number }
/** One limit state with its nominal strength. */
export interface State { name: string; ref: string; value: number }
export interface Strength { Rn: number; avail: number; phi: number; omega: number; governs: State; states: State[]; /** False when the Specification section used does not cover this shape (reason in `notes`). */ covered: boolean; notes: string[] }
export interface Compression extends Strength { Fe: number; Fcr: number; Ae: number; slenderness: number; slender: boolean }
/** Receives the written-out steps; the formatter turns kip and inch quantities into the units of the project. */
export interface Fmt { s: (ksi: number) => string; F: (kip: number) => string; M: (kipin: number) => string; L: (inch: number) => string; d: (inch: number) => string; A: (in2: number) => string; Z: (in3: number) => string; I: (in4: number) => string; n: (x: number) => string }
export type Writer = (line: (f: Fmt) => string) => void;

const root = (m: MemberData) => Math.sqrt(E_STEEL / m.Fy), pi2 = Math.PI ** 2;
const avail = (m: MemberData, Rn: number, phi: number, omega: number) => (m.method === 'ASD' ? Rn / omega : phi * Rn);
export const kcOf = (hw: number) => Math.min(0.76, Math.max(0.35, 4 / Math.sqrt(hw)));
/** Clear height of the web: less the fillets (k) for rolled shapes, between the flanges for welded ones, less 3t for HSS (B4.1b(d)). */
export const webHeight = (s: SteelShape) => (s.kind === 'RHS' ? s.d - 3 * s.tf : s.d - 2 * (s.k ?? s.tf));
const flat = (s: SteelShape) => s.bf - 3 * s.tf;
function finish(m: MemberData, states: State[], phi = 0.9, omega = 1.67, covered = true, notes: string[] = []): Strength {
  let g = states[0]; for (const s of states) if (s.value < g.value) g = s;
  return { Rn: g.value, avail: avail(m, g.value, phi, omega), phi, omega, governs: g, states, covered, notes };
}
/** The step from nominal to available strength, written out. */
const writeAvail = (w: Writer | undefined, m: MemberData, sym: string, r: Strength, u: 'F' | 'M') => w?.(f => (m.method === 'ASD' ? `$${sym}/\\Omega$ = ${f[u](r.Rn)} / ${r.omega.toFixed(2)} = ${f[u](r.avail)}` : `$\\phi ${sym}$ = ${r.phi.toFixed(2)} × ${f[u](r.Rn)} = ${f[u](r.avail)}`));

// ================================================================================================ D: tension
export function tension(s: SteelShape, m: MemberData, w?: Writer): Strength {
  const y: State = { name: 'tension yielding', ref: 'D2-1', value: m.Fy * s.A };
  w?.(f => `Yielding: $P_n = F_y A_g$ = ${f.s(m.Fy)} × ${f.A(s.A)} = ${f.F(y.value)}  (D2-1)`);
  const r = finish(m, [y]);
  if (m.Ae && m.Ae > 0 && m.Fu && m.Fu > 0) {
    const u: State = { name: 'tension rupture', ref: 'D2-2', value: m.Fu * m.Ae }, ru = finish(m, [u], 0.75, 2.0);
    w?.(f => `Rupture: $P_n = F_u A_e$ = ${f.s(m.Fu!)} × ${f.A(m.Ae!)} = ${f.F(u.value)}, with $\\phi$ = 0.75, $\\Omega$ = 2.00  (D2-2)`);
    if (ru.avail < r.avail) { writeAvail(w, m, 'P_n', ru, 'F'); return { ...ru, states: [y, u] }; }
    r.states.push(u);
  }
  writeAvail(w, m, 'P_n', r, 'F');
  return r;
}

// ================================================================================================ E: compression
interface Plate { what: string; b: number; t: number; lr: number; c1: number; c2: number; n: number }
/** Elements of the cross-section in uniform compression (Table B4.1a) with the imperfection factors of Table E7.1. */
function plates(s: SteelShape, m: MemberData): Plate[] {
  const r = root(m), un = { c1: 0.22, c2: 1.49 }, st = { c1: 0.18, c2: 1.31 }, hss = { c1: 0.20, c2: 1.38 }, h = webHeight(s);
  switch (s.kind) {
    case 'I': return [{ what: 'web', b: h, t: s.tw, lr: 1.49 * r, ...st, n: 1 }, { what: 'flange', b: s.bf / 2, t: s.tf, lr: 0.56 * r, ...un, n: 4 }];
    case 'BU': return [{ what: 'web', b: h, t: s.tw, lr: 1.49 * r, ...st, n: 1 }, { what: 'flange', b: s.bf / 2, t: s.tf, lr: 0.64 * r * Math.sqrt(kcOf(h / s.tw)), ...un, n: 4 }];
    case 'C': return [{ what: 'web', b: h, t: s.tw, lr: 1.49 * r, ...st, n: 1 }, { what: 'flange', b: s.bf, t: s.tf, lr: 0.56 * r, ...un, n: 2 }];
    case 'T': return [{ what: 'stem', b: s.d, t: s.tw, lr: 0.75 * r, ...un, n: 1 }, { what: 'flange', b: s.bf / 2, t: s.tf, lr: 0.56 * r, ...un, n: 2 }];
    case 'L': return [{ what: 'long leg', b: s.d, t: s.tf, lr: 0.45 * r, ...un, n: 1 }, { what: 'short leg', b: s.bf, t: s.tf, lr: 0.45 * r, ...un, n: 1 }];
    // Angles in contact: outstanding legs by case 1, all other legs by case 3 of Table B4.1a; with a gap, case 3 for all.
    case '2L': return [{ what: 'back-to-back leg', b: s.d, t: s.tf, lr: 0.45 * r, ...un, n: 2 }, { what: 'outstanding leg', b: s.bf, t: s.tf, lr: (s.gap ? 0.45 : 0.56) * r, ...un, n: 2 }];
    case 'RHS': return [{ what: 'long wall', b: h, t: s.tf, lr: 1.40 * r, ...hss, n: 2 }, { what: 'short wall', b: flat(s), t: s.tf, lr: 1.40 * r, ...hss, n: 2 }];
    default: return [];
  }
}
/** Effective area for local buckling at the stress Fcr (Section E7). */
export function effectiveArea(s: SteelShape, m: MemberData, Fcr: number, w?: Writer): { Ae: number; slender: boolean; covered: boolean } {
  if (s.kind === 'CHS') {
    const D = s.d / s.tf, q = E_STEEL / m.Fy;
    if (D <= 0.11 * q) return { Ae: s.A, slender: false, covered: true };
    const Ae = Math.min(1, 0.038 * q / D + 2 / 3) * s.A;      // just above the limit E7-7 gives up to 1.012 Ag
    w?.(f => `$D/t$ = ${f.n(D)} > $0.11 E/F_y$ = ${f.n(0.11 * q)}: $A_e = [0.038E/(F_y D/t) + 2/3] A_g$ = ${f.A(Ae)}  (E7-7)`);
    return { Ae, slender: true, covered: D < 0.45 * q };
  }
  let Ae = s.A, slender = false;
  for (const p of plates(s, m)) {
    const lam = p.b / p.t; if (lam <= p.lr) continue;
    slender = true; const lim = p.lr * Math.sqrt(m.Fy / Fcr);
    if (lam <= lim) { w?.(f => `The ${p.what} is slender (${f.n(lam)} > $\\lambda_r$ = ${f.n(p.lr)}) but fully effective at this stress: ${f.n(lam)} ≤ $\\lambda_r \\sqrt{F_y/F_n}$ = ${f.n(lim)}  (E7-2)`); continue; }
    const Fel = (p.c2 * p.lr / lam) ** 2 * m.Fy, q = Math.sqrt(Fel / Fcr), be = Math.min(p.b, p.b * (1 - p.c1 * q) * q);
    Ae -= p.n * (p.b - be) * p.t;
    w?.(f => `Slender ${p.what}: $\\lambda$ = ${f.n(lam)} > ${f.n(lim)}; $F_{el} = (c_2 \\lambda_r/\\lambda)^2 F_y$ = ${f.s(Fel)}; effective width ${f.d(be)} of ${f.d(p.b)}  (E7-3, E7-5)`);
  }
  return { Ae, slender, covered: true };
}
/** Critical stress from the elastic buckling stress (E3-2, E3-3). */
const critical = (Fy: number, Fe: number) => (Fe === Infinity ? Fy : Fy / Fe <= 2.25 ? Math.pow(0.658, Fy / Fe) * Fy : 0.877 * Fe);
export function compression(s: SteelShape, m: MemberData, w?: Writer): Compression {
  const Fn = m.edition === '360-16' ? 'F_{cr}' : 'F_n', Lcz = m.Lcz ?? m.Lcy, notes: string[] = [], list: { name: string; ref: string; Fe: number; sl: number }[] = [];
  const euler = (sl: number) => (sl > 0 ? pi2 * E_STEEL / sl ** 2 : Infinity), flex = (axis: string, L: number, r: number) => { const sl = L / r; list.push({ name: `flexural buckling about ${axis}`, ref: 'E3', Fe: euler(sl), sl }); w?.(f => `$L_c/r$ about ${axis} = ${f.L(L)} / ${f.d(r)} = ${f.n(sl)}: $F_e = \\pi^2E/(L_c/r)^2$ = ${sl > 0 ? f.s(euler(sl)) : '∞'}  (E3-4)`); };
  /** Flexural-torsional buckling of a shape with one axis of symmetry (E4-3). */
  const ft = (axis: string, Fa: number, Cw: number) => {
    const Fez = ((Cw > 0 ? pi2 * E_STEEL * Cw / Lcz ** 2 : 0) + G_STEEL * s.J) / (s.A * s.ro! ** 2), H = s.H!;
    const Fe = Fa === Infinity ? Fez : Fez === Infinity ? Fa : 2 * Fa * Fez / (Fa + Fez) / (1 + Math.sqrt(1 - 4 * Fa * Fez * H / (Fa + Fez) ** 2));       // E4-3 written so that it does not lose digits when one stress is much larger
    list.push({ name: 'flexural-torsional buckling', ref: 'E4', Fe, sl: Math.sqrt(pi2 * E_STEEL / Fe) });
    w?.(f => `Flexural-torsional: $F_{ez}$ = ${f.s(Fez)} (E4-7), $H$ = ${f.n(H)}, with $F_{e${axis}}$ = ${Fa === Infinity ? '∞' : f.s(Fa)}: $F_e$ = ${f.s(Fe)}  (E4-3)`);
  };
  let e5 = false;
  switch (s.kind) {
    case 'I': case 'BU':
      flex('x', m.Lcx, s.rx); flex('y', m.Lcy, s.ry);
      if (Lcz > m.Lcy * (1 + 1e-9) || s.kind === 'BU') { const Fe = (Lcz > 0 ? pi2 * E_STEEL * s.Cw / Lcz ** 2 + G_STEEL * s.J : Infinity) / (s.Ix + s.Iy); list.push({ name: 'torsional buckling', ref: 'E4', Fe, sl: Math.sqrt(pi2 * E_STEEL / Fe) }); w?.(f => `Torsional, $L_{cz}$ = ${f.L(Lcz)}: $F_e = (\\pi^2EC_w/L_{cz}^2 + GJ)/(I_x + I_y)$ = ${Fe === Infinity ? '∞' : f.s(Fe)}  (E4-2)`); }
      break;
    case 'C': flex('x', m.Lcx, s.rx); flex('y', m.Lcy, s.ry); ft('x', euler(m.Lcx / s.rx), s.Cw); break;
    case 'T': flex('x', m.Lcx, s.rx); flex('y', m.Lcy, s.ry); ft('y', euler(m.Lcy / s.ry), 0); break;
    case '2L': {
      flex('x', m.Lcx, s.rx);
      const n = Math.max(0, m.connectors ?? 2), a = m.Lcy / (n + 1), ar = a / s.rz!, sl0 = m.Lcy / s.ry, sl = ar <= 40 ? sl0 : Math.sqrt(sl0 ** 2 + (0.5 * ar) ** 2);
      list.push({ name: 'flexural buckling about y', ref: 'E3, E6', Fe: euler(sl), sl });
      w?.(f => `About y with ${n} intermediate connectors: $a/r_i$ = ${f.n(ar)}, $(L_c/r)_o$ = ${f.n(sl0)}, modified $(L_c/r)_m$ = ${f.n(sl)}: $F_{ey}$ = ${sl > 0 ? f.s(euler(sl)) : '∞'}  (E6-2)`);
      ft('y', euler(sl), 0);
      if (ar > 0.75 * Math.max(sl, m.Lcx / s.rx) * (1 + 1e-9)) notes.push(`The connectors of ${s.name} are too far apart: a/ri = ${ar.toFixed(0)} is more than three quarters of the governing slenderness (E6.2). Use more connectors.`);
      break;
    }
    case 'L': {
      const L = Math.max(m.Lcx, m.Lcy), kind = m.angle ?? 'none';
      if (kind !== 'none') {
        // E5: ra is about the axis parallel to the connected leg.
        const long = kind.endsWith('long'), ra = long ? s.ry : s.rx, q = L / ra, leg = s.d / s.bf, a = kind[0] === 'a';
        let sl = a ? (q <= 80 ? 72 + 0.75 * q : 32 + 1.25 * q) : (q <= 75 ? 60 + 0.8 * q : 45 + q);
        if (!long && leg > 1 + 1e-9) sl = Math.max(sl + (a ? 4 : 6) * (leg ** 2 - 1), (a ? 0.95 : 0.82) * L / s.rz!);
        list.push({ name: 'flexural buckling, loaded through one leg', ref: 'E5', Fe: euler(sl), sl }); e5 = true;
        w?.(f => `Loaded through the ${long ? 'long' : 'short'} leg: $L/r_a$ = ${f.L(L)} / ${f.d(ra)} = ${f.n(q)}, so $L_c/r$ = ${f.n(sl)} and $F_e$ = ${f.s(euler(sl))}  (E5(${a ? 'a' : 'b'}))`);
        if (leg >= 1.7) notes.push(`The leg ratio of ${s.name} is ${leg.toFixed(2)}; Section E5 applies to ratios less than 1.7, so its slenderness formulas do not cover this angle.`);
        if (sl > 200) notes.push(`The slenderness ${sl.toFixed(0)} is more than 200, the limit of Section E5.`);
        if (leg >= 1.7 || sl > 200) return { ...finish(m, [{ name: 'not covered by E5', ref: 'E5', value: critical(m.Fy, euler(sl)) * s.A }], 0.9, 1.67, false, notes), Fe: euler(sl), Fcr: critical(m.Fy, euler(sl)), Ae: s.A, slenderness: sl, slender: false };
      } else flex('z', L, s.rz!);
      // Torsional and flexural-torsional buckling only with b/t > 0.71 √(E/Fy) (E4, E5).
      if (s.d / s.tf > 0.71 * root(m)) {
        const g = angleGeometry(s), rw = Math.sqrt(g.Iw / s.A), ro2 = g.so[0] ** 2 + g.so[1] ** 2 + (s.Ix + s.Iy) / s.A, Few = euler(L / rw), Fez = euler(L / s.rz!), Ft = (pi2 * E_STEEL * s.Cw / (Lcz > 0 ? Lcz ** 2 : 1e-30) + G_STEEL * s.J) / (s.A * ro2);
        // Lowest root of the cubic E4-4: buckling about w is coupled through the shear center offset along the w direction, and conversely.
        const F = [Few, Fez, Ft].map(x => Math.min(x, 1e9)), cubic = (q: number) => (q - F[0]) * (q - F[1]) * (q - F[2]) - q * q * (q - F[1]) * g.so[0] ** 2 / ro2 - q * q * (q - F[0]) * g.so[1] ** 2 / ro2;
        let lo = 0, hi = Math.min(...F); for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (cubic(mid) < 0) lo = mid; else hi = mid; }
        const Fe = (lo + hi) / 2; list.push({ name: 'flexural-torsional buckling', ref: 'E4', Fe, sl: Math.sqrt(pi2 * E_STEEL / Fe) });
        w?.(f => `$b/t$ = ${f.n(s.d / s.tf)} > $0.71\\sqrt{E/F_y}$ = ${f.n(0.71 * root(m))}: flexural-torsional buckling, $F_e$ = ${f.s(Fe)}  (E4-4)`);
      }
      break;
    }
    default: flex('x', m.Lcx, s.rx); if (s.kind === 'RHS' || m.Lcy !== m.Lcx) flex('y', m.Lcy, s.ry);
  }
  let g = list[0]; for (const q of list) if (q.Fe < g.Fe) g = q;
  const Fcr = critical(m.Fy, g.Fe), ratio = m.Fy / g.Fe;
  if (g.Fe === Infinity) w?.(f => `The effective lengths are zero, so $${Fn} = F_y$ = ${f.s(m.Fy)}`);
  else w?.(f => (ratio <= 2.25 ? `The lowest governs (${g.name}): $F_y/F_e$ = ${f.n(ratio)} ≤ 2.25, $${Fn} = 0.658^{F_y/F_e} F_y$ = ${f.s(Fcr)}  (E3-2)` : `The lowest governs (${g.name}): $F_y/F_e$ = ${f.n(ratio)} > 2.25, $${Fn} = 0.877 F_e$ = ${f.s(Fcr)}  (E3-3)`));
  const e = effectiveArea(s, m, Fcr, w), Pn = Fcr * e.Ae, name = e.slender && e.Ae < s.A - 1e-9 ? `${g.name} with local buckling` : g.name;
  if (!e.covered) notes.push(`D/t of ${s.name} is more than 0.45 E/Fy, which Section E7 does not cover.`);
  const r = finish(m, [{ name, ref: e.slender ? `${g.ref}, E7` : g.ref, value: Pn }], 0.9, 1.67, e.covered, notes);
  w?.(f => `$P_n = ${Fn} ${e.slender ? 'A_e' : 'A_g'}$ = ${f.s(Fcr)} × ${f.A(e.Ae)} = ${f.F(Pn)}`); writeAvail(w, m, 'P_n', r, 'F');
  const sl = e5 ? 0 : Math.max(...list.filter(q => q.ref.startsWith('E3')).map(q => q.sl));
  if (sl > 200) notes.push(`The slenderness ${sl.toFixed(0)} is above 200, the limit AISC recommends for compression members.`);
  return { ...r, Fe: g.Fe, Fcr, Ae: e.Ae, slenderness: g.sl, slender: e.slender };
}

// ================================================================================================ F: flexure
/** Moment for lateral-torsional buckling between its two limits: M1 at Lp, M2 at Lr, elastic beyond. */
const interp = (l: number, a: number, b: number, M1: number, M2: number) => M1 - (M1 - M2) * (l - a) / (b - a);
/** I-shapes and channels bent about the strong axis (F2 to F5). */
function flexStrongI(s: SteelShape, m: MemberData, w?: Writer): Strength {
  const { Fy } = m, r = root(m), Cb = m.Cb ?? 1, notes: string[] = [], chan = s.kind === 'C', h = webHeight(s), lw = h / s.tw, lf = (chan ? 1 : 0.5) * s.bf / s.tf, lpw = 3.76 * r, lrw = 5.70 * r, lpf = 0.38 * r, FL = 0.7 * Fy, kc = kcOf(lw);
  const lrf = s.kind === 'BU' ? 0.95 * r * Math.sqrt(kc / 0.7) : r, Mp = Fy * s.Zx, Lb = m.Lb, states: State[] = [];
  const cls = (l: number, a: number, b: number) => (l <= a ? 'compact' : l <= b ? 'noncompact' : 'slender'), web = cls(lw, lpw, lrw), flange = cls(lf, lpf, lrf);
  w?.(f => `Flange $\\lambda$ = ${f.n(lf)}: ${flange} ($\\lambda_p$ = ${f.n(lpf)}, $\\lambda_r$ = ${f.n(lrf)}); web $\\lambda$ = ${f.n(lw)}: ${web} ($\\lambda_p$ = ${f.n(lpw)}, $\\lambda_r$ = ${f.n(lrw)})  (Table B4.1b)`);
  if (chan && (web !== 'compact' || flange !== 'compact')) notes.push(`${s.name} is not compact at this yield stress. Section F2 covers only compact channels, so its flexural strength is not covered.`);
  if (web === 'compact') {
    states.push({ name: 'yielding (plastic moment)', ref: 'F2-1', value: Mp });
    w?.(f => `$M_p = F_y Z_x$ = ${f.s(Fy)} × ${f.Z(s.Zx)} = ${f.M(Mp)}  (F2-1)`);
    const Mr = FL * s.Sx, c = chan ? s.ho! / 2 * Math.sqrt(s.Iy / s.Cw) : 1, Lp = 1.76 * s.ry * r, q = s.J * c / (s.Sx * s.ho!), Lr = 1.95 * s.rts! * E_STEEL / FL * Math.sqrt(q + Math.sqrt(q * q + 6.76 * (FL / E_STEEL) ** 2));
    w?.(f => `$L_p = 1.76 r_y \\sqrt{E/F_y}$ = ${f.L(Lp)}  (F2-5); $L_r$ = ${f.L(Lr)}  (F2-6${chan ? `, $c$ = ${f.n(c)}` : ''}); $L_b$ = ${f.L(Lb)}, $C_b$ = ${f.n(Cb)}`);
    if (Lb > Lp) {
      const x = Lb / s.rts!, Fcr = Cb * pi2 * E_STEEL / x ** 2 * Math.sqrt(1 + 0.078 * q * x * x), el = Lb > Lr, M = Math.min(Mp, el ? Fcr * s.Sx : Cb * interp(Lb, Lp, Lr, Mp, Mr));
      states.push({ name: `${el ? 'elastic' : 'inelastic'} lateral-torsional buckling`, ref: el ? 'F2-3' : 'F2-2', value: M });
      w?.(f => (el ? `$L_b > L_r$: $F_{cr}$ = ${f.s(Fcr)} (F2-4), $M_n = F_{cr} S_x \\le M_p$ = ${f.M(M)}  (F2-3)` : `$L_p < L_b \\le L_r$: $M_n = C_b [M_p - (M_p - 0.7F_yS_x)(L_b - L_p)/(L_r - L_p)] \\le M_p$ = ${f.M(M)}  (F2-2)`));
    }
    if (flange !== 'compact') { const M = flange === 'noncompact' ? interp(lf, lpf, lrf, Mp, Mr) : 0.9 * E_STEEL * kc * s.Sx / lf ** 2; states.push({ name: 'compression flange local buckling', ref: flange === 'noncompact' ? 'F3-1' : 'F3-2', value: M }); w?.(f => `Flange local buckling: $M_n$ = ${f.M(M)}  (${flange === 'noncompact' ? 'F3-1' : 'F3-2'})`); }
  } else {
    // Doubly symmetric, so Sxc = Sxt = Sx: F4 with a noncompact web, F5 with a slender web. No tension flange yielding.
    const S = s.Sx, My = Fy * S, aw = h * s.tw / (s.bf * s.tf), rt = s.bf / Math.sqrt(12 * (1 + aw / 6)), Lp = 1.1 * rt * r;
    w?.(f => `$a_w$ = ${f.n(aw)}, $r_t = b_{fc}/\\sqrt{12(1 + a_w/6)}$ = ${f.d(rt)}  (F4-11, F4-12)`);
    if (web === 'noncompact') {
      const k = Math.min(Mp, 1.6 * My) / My, Rpc = Math.min(k, k - (k - 1) * (lw - lpw) / (lrw - lpw)), M1 = Rpc * My, q = s.J / (S * s.ho!), Lr = 1.95 * rt * E_STEEL / FL * Math.sqrt(q + Math.sqrt(q * q + 6.76 * (FL / E_STEEL) ** 2));
      states.push({ name: 'compression flange yielding', ref: 'F4-1', value: M1 });
      w?.(f => `$R_{pc}$ = ${f.n(Rpc)}  (F4-9b): $M_n = R_{pc} F_y S_{xc}$ = ${f.M(M1)}  (F4-1); $L_p$ = ${f.L(Lp)}, $L_r$ = ${f.L(Lr)}, $L_b$ = ${f.L(Lb)}, $C_b$ = ${f.n(Cb)}`);
      if (Lb > Lp) { const x = Lb / rt, el = Lb > Lr, M = Math.min(M1, el ? Cb * pi2 * E_STEEL / x ** 2 * Math.sqrt(1 + 0.078 * q * x * x) * S : Cb * interp(Lb, Lp, Lr, M1, FL * S)); states.push({ name: `${el ? 'elastic' : 'inelastic'} lateral-torsional buckling`, ref: el ? 'F4-3' : 'F4-2', value: M }); w?.(f => `Lateral-torsional buckling: $M_n$ = ${f.M(M)}  (${el ? 'F4-3' : 'F4-2'})`); }
      if (flange !== 'compact') { const M = flange === 'noncompact' ? interp(lf, lpf, lrf, M1, FL * S) : 0.9 * E_STEEL * kc * S / lf ** 2; states.push({ name: 'compression flange local buckling', ref: flange === 'noncompact' ? 'F4-13' : 'F4-14', value: M }); w?.(f => `Flange local buckling: $M_n$ = ${f.M(M)}  (${flange === 'noncompact' ? 'F4-13' : 'F4-14'})`); }
    } else {
      const Rpg = Math.min(1, 1 - Math.min(aw, 10) / (1200 + 300 * Math.min(aw, 10)) * (lw - lrw)), Lr = Math.PI * rt * Math.sqrt(E_STEEL / FL);
      states.push({ name: 'compression flange yielding', ref: 'F5-1', value: Rpg * My });
      w?.(f => `$R_{pg}$ = ${f.n(Rpg)}  (F5-6): $M_n = R_{pg} F_y S_{xc}$ = ${f.M(Rpg * My)}  (F5-1); $L_p$ = ${f.L(Lp)}, $L_r$ = ${f.L(Lr)}, $L_b$ = ${f.L(Lb)}, $C_b$ = ${f.n(Cb)}`);
      if (Lb > Lp) { const el = Lb > Lr, Fcr = Math.min(Fy, el ? Cb * pi2 * E_STEEL / (Lb / rt) ** 2 : Cb * interp(Lb, Lp, Lr, Fy, 0.7 * Fy)); states.push({ name: `${el ? 'elastic' : 'inelastic'} lateral-torsional buckling`, ref: el ? 'F5-4' : 'F5-3', value: Rpg * Fcr * S }); w?.(f => `Lateral-torsional buckling: $F_{cr}$ = ${f.s(Fcr)}, $M_n = R_{pg}F_{cr}S_{xc}$ = ${f.M(Rpg * Fcr * S)}  (${el ? 'F5-4' : 'F5-3'}, F5-2)`); }
      if (flange !== 'compact') { const Fcr = flange === 'noncompact' ? interp(lf, lpf, lrf, Fy, 0.7 * Fy) : 0.9 * E_STEEL * kc / lf ** 2; states.push({ name: 'compression flange local buckling', ref: flange === 'noncompact' ? 'F5-8' : 'F5-9', value: Rpg * Fcr * S }); w?.(f => `Flange local buckling: $M_n$ = ${f.M(Rpg * Fcr * S)}  (${flange === 'noncompact' ? 'F5-8' : 'F5-9'})`); }
      const top = Math.min(260, 0.40 * E_STEEL / Fy);
      if (lw > top) notes.push(`h/tw of ${s.name} is ${lw.toFixed(0)}, more than ${top.toFixed(0)}, the limit of Section F13.2 for webs without stiffeners (260 and 0.40E/Fy, F13-4).`);
      if (aw > 10) notes.push(`The web of ${s.name} has more than 10 times the area of the compression flange, the limit of Section F13.2.`);
    }
  }
  return finish(m, states, 0.9, 1.67, !notes.length, notes);
}
/** I-shapes, channels, and (by the Commentary to Section F9) tees and double angles bent about the y axis. */
function flexMinor(s: SteelShape, m: MemberData, w?: Writer): Strength {
  const { Fy } = m, r = root(m), lam = (s.kind === 'C' || s.kind === '2L' ? 1 : 0.5) * s.bf / s.tf, Mp = Math.min(Fy * s.Zy, 1.6 * Fy * s.Sy), states: State[] = [{ name: 'yielding (plastic moment)', ref: 'F6-1', value: Mp }], notes: string[] = [], c = m.edition === '360-16' ? 0.69 : 0.70;
  w?.(f => `$M_p = F_yZ_y \\le 1.6F_yS_y$ = min(${f.M(Fy * s.Zy)}, ${f.M(1.6 * Fy * s.Sy)}) = ${f.M(Mp)}  (F6-1)`);
  if (lam > 0.38 * r) { const non = lam <= r, M = non ? interp(lam, 0.38 * r, r, Mp, 0.7 * Fy * s.Sy) : c * E_STEEL / lam ** 2 * s.Sy; states.push({ name: 'flange local buckling', ref: non ? 'F6-2' : 'F6-3', value: M }); w?.(f => `Flange $\\lambda$ = ${f.n(lam)} > ${f.n(0.38 * r)}: $M_n$ = ${f.M(M)}  (${non ? 'F6-2' : 'F6-3'})`); }
  if ((s.kind === 'T' || s.kind === '2L') && m.Lb > 0) {
    const My = Fy * s.Sy, Mcr = Math.PI / m.Lb * Math.sqrt(E_STEEL * s.Iy * G_STEEL * s.J), M = ltbF10(My, Mcr);
    states.push({ name: 'lateral-torsional buckling', ref: 'Commentary F9', value: M });
    w?.(f => `$M_{cr} = (\\pi/L_b)\\sqrt{EI_yGJ}$ = ${f.M(Mcr)}, $M_n$ = ${f.M(M)}  (Commentary C-F9-3, F10-2, F10-3)`);
  }
  return finish(m, states, 0.9, 1.67, true, notes);
}
/** Lateral-torsional buckling moment of angles from the elastic one (F10-2, F10-3). */
const ltbF10 = (My: number, Mcr: number) => (My / Mcr <= 1 ? Math.min(1.5 * My, (1.92 - 1.17 * Math.sqrt(My / Mcr)) * My) : (0.92 - 0.17 * Mcr / My) * Mcr);
/** Rectangular HSS (F7) bent about x (strong = true) or y. */
function flexRHS(s: SteelShape, m: MemberData, x: boolean, w?: Writer): Strength {
  const { Fy } = m, r = root(m), t = s.tf, [D, B, I, S, Z] = x ? [s.d, s.bf, s.Ix, s.Sx, s.Zx] : [s.bf, s.d, s.Iy, s.Sy, s.Zy], b = B - 3 * t, h = D - 3 * t, lf = b / t, lw = h / t, Mp = Fy * Z, states: State[] = [{ name: 'yielding (plastic moment)', ref: 'F7-1', value: Mp }], notes: string[] = [];
  w?.(f => `$M_p = F_yZ$ = ${f.s(Fy)} × ${f.Z(Z)} = ${f.M(Mp)}  (F7-1); flange $b/t$ = ${f.n(lf)} (limits ${f.n(1.12 * r)}, ${f.n(1.40 * r)}), web $h/t$ = ${f.n(lw)} (limits ${f.n(2.42 * r)}, ${f.n(5.70 * r)})`);
  if (lf > 1.12 * r) {
    if (lf <= 1.40 * r) { const M = Math.min(Mp, Mp - (Mp - Fy * S) * (3.57 * lf / r - 4)); states.push({ name: 'flange local buckling', ref: 'F7-2', value: M }); w?.(f => `Noncompact flange: $M_n$ = ${f.M(M)}  (F7-2)`); }
    else {
      const be = Math.min(b, 1.92 * t * r * (1 - 0.38 / lf * r)), Ie = I - 2 * ((b - be) * t * ((D - t) / 2) ** 2 + (b - be) * t ** 3 / 12), Se = Ie / (D / 2);
      states.push({ name: 'flange local buckling', ref: 'F7-3', value: Fy * Se }); w?.(f => `Slender flange: $b_e$ = ${f.d(be)}  (F7-4), $S_e$ = ${f.Z(Se)} (width removed from both flanges), $M_n = F_yS_e$ = ${f.M(Fy * Se)}  (F7-3)`);
    }
  }
  if (lw > 2.42 * r) {
    if (lw <= 5.70 * r) { const M = Math.min(Mp, Mp - (Mp - Fy * S) * (0.305 * lw / r - 0.738)); states.push({ name: 'web local buckling', ref: 'F7-6', value: M }); w?.(f => `Noncompact web: $M_n$ = ${f.M(M)}  (F7-6)`); }
    else notes.push(`The web of ${s.name} is slender in flexure (F7.3(c)), which is not covered here.`);
  }
  if (x && s.d > s.bf && m.Lb > 0) {
    const q = Math.sqrt(s.J * s.A), Lp = 0.13 * E_STEEL * s.ry * q / Mp, Lr = 2 * E_STEEL * s.ry * q / (0.7 * Fy * S), Cb = m.Cb ?? 1;
    w?.(f => `$L_p$ = ${f.L(Lp)}  (F7-12), $L_r$ = ${f.L(Lr)}  (F7-13), $L_b$ = ${f.L(m.Lb)}, $C_b$ = ${f.n(Cb)}`);
    if (m.Lb > Lp) { const el = m.Lb > Lr, M = Math.min(Mp, el ? 2 * E_STEEL * Cb * q / (m.Lb / s.ry) : Cb * interp(m.Lb, Lp, Lr, Mp, 0.7 * Fy * S)); states.push({ name: 'lateral-torsional buckling', ref: el ? 'F7-11' : 'F7-10', value: M }); w?.(f => `Lateral-torsional buckling: $M_n$ = ${f.M(M)}  (${el ? 'F7-11' : 'F7-10'})`); }
  }
  return finish(m, states, 0.9, 1.67, !notes.length, notes);
}
function flexCHS(s: SteelShape, m: MemberData, w?: Writer): Strength {
  const { Fy } = m, D = s.d / s.tf, q = E_STEEL / Fy, Mp = Fy * s.Zx, states: State[] = [{ name: 'yielding (plastic moment)', ref: 'F8-1', value: Mp }], notes: string[] = [];
  w?.(f => `$M_p = F_yZ$ = ${f.s(Fy)} × ${f.Z(s.Zx)} = ${f.M(Mp)}  (F8-1); $D/t$ = ${f.n(D)} (limits ${f.n(0.07 * q)}, ${f.n(0.31 * q)})`);
  if (D > 0.07 * q) { const non = D <= 0.31 * q, M = (non ? 0.021 * E_STEEL / D + Fy : 0.33 * E_STEEL / D) * s.Sx; states.push({ name: 'local buckling', ref: non ? 'F8-2' : 'F8-3', value: M }); w?.(f => `Local buckling: $M_n$ = ${f.M(M)}  (${non ? 'F8-2' : 'F8-3'})`); }
  if (D > 0.45 * q) notes.push(`D/t of ${s.name} is more than 0.45 E/Fy, which Section F8 does not cover.`);
  return finish(m, states, 0.9, 1.67, !notes.length, notes);
}
/** Tees and double angles in the plane of symmetry (F9); `stem` = the stem (web legs) is in tension or compression at the station. */
function flexTee(s: SteelShape, m: MemberData, stem: 'tension' | 'compression', w?: Writer): Strength {
  const { Fy } = m, r = root(m), tee = s.kind === 'T', My = Fy * s.Sx, Lb = m.Lb, states: State[] = [], ten = stem === 'tension', Sc = s.Ix / s.y!;
  const Mp = ten ? Math.min(Fy * s.Zx, 1.6 * My) : tee ? My : 1.5 * My;
  states.push({ name: 'yielding', ref: 'F9-1', value: Mp });
  w?.(f => `${tee ? 'Stem' : 'Web legs'} in ${stem}: $M_y = F_yS_x$ = ${f.M(My)}, $M_p$ = ${f.M(Mp)}  (${ten ? 'F9-2' : tee ? 'F9-4' : 'F9-5'})`);
  const mcr = (sign: number) => { const B = sign * 2.3 * s.d / Lb * Math.sqrt(s.Iy / s.J); return 1.95 * E_STEEL / Lb * Math.sqrt(s.Iy * s.J) * (B + Math.sqrt(1 + B * B)); };
  if (Lb > 0) {
    if (ten) {
      const Lp = 1.76 * s.ry * r, Lr = 1.95 * E_STEEL / Fy * Math.sqrt(s.Iy * s.J) / s.Sx * Math.sqrt(2.36 * Fy / E_STEEL * s.d * s.Sx / s.J + 1);
      w?.(f => `$L_p$ = ${f.L(Lp)}  (F9-8), $L_r$ = ${f.L(Lr)}  (F9-9), $L_b$ = ${f.L(Lb)}`);
      if (Lb > Lp) { const el = Lb > Lr, M = el ? mcr(1) : interp(Lb, Lp, Lr, Mp, My); states.push({ name: 'lateral-torsional buckling', ref: el ? 'F9-7' : 'F9-6', value: Math.min(M, Mp) }); w?.(f => `Lateral-torsional buckling: $M_n$ = ${f.M(Math.min(M, Mp))}  (${el ? 'F9-7, F9-10' : 'F9-6'})`); }
    }
    if (!ten || m.reversed) { const c = mcr(-1), M = tee ? Math.min(c, My) : ltbF10(My, c); states.push({ name: 'lateral-torsional buckling, stem in compression', ref: tee ? 'F9-13' : 'F10-2', value: M }); w?.(f => `${ten ? 'The stem is in compression elsewhere in the unbraced length: ' : ''}$M_{cr}$ = ${f.M(c)} with $B$ negative (F9-10, F9-12), $M_n$ = ${f.M(M)}  (${tee ? 'F9-13' : 'F10-2, F10-3'})`); }
  }
  if (ten && tee) {
    const lam = s.bf / (2 * s.tf); if (lam > 0.38 * r) { const non = lam <= r, M = non ? Math.min(1.6 * My, interp(lam, 0.38 * r, r, Mp, 0.7 * Fy * Sc)) : 0.7 * E_STEEL * Sc / lam ** 2; states.push({ name: 'flange local buckling', ref: non ? 'F9-14' : 'F9-15', value: M }); w?.(f => `Flange $\\lambda$ = ${f.n(lam)}: $M_n$ = ${f.M(M)}  (${non ? 'F9-14' : 'F9-15'})`); }
  } else if (ten) legBuckling(states, s.bf / s.tf, Sc, m, 'outstanding leg', w);
  else if (tee) {
    const lam = s.d / s.tw, Fcr = lam <= 0.84 * r ? Fy : lam <= 1.52 * r ? (1.43 - 0.515 * lam / r) * Fy : 1.52 * E_STEEL / lam ** 2;
    states.push({ name: 'local buckling of the stem', ref: 'F9-16', value: Fcr * s.Sx }); w?.(f => `Stem $d/t_w$ = ${f.n(lam)}: $F_{cr}$ = ${f.s(Fcr)}, $M_n = F_{cr}S_x$ = ${f.M(Fcr * s.Sx)}  (F9-16 to F9-19)`);
  } else legBuckling(states, s.d / s.tf, s.Sx, m, 'web leg', w);
  return finish(m, states);
}
/** Leg local buckling with the toe in compression (F10-6 to F10-8). */
function legBuckling(states: State[], lam: number, Sc: number, m: MemberData, what: string, w?: Writer): void {
  const r = root(m); if (lam <= 0.54 * r) return;
  const non = lam <= 0.91 * r, M = non ? m.Fy * Sc * (2.43 - 1.72 * lam / r) : 0.71 * E_STEEL / lam ** 2 * Sc;
  states.push({ name: `local buckling of the ${what}`, ref: non ? 'F10-6' : 'F10-7', value: M }); w?.(f => `Local buckling of the ${what}, $b/t$ = ${f.n(lam)}: $M_n$ = ${f.M(M)}  (${non ? 'F10-6' : 'F10-7'})`);
}
/**
 * Single angles about their principal axes (F10). `Mw` > 0 puts the toe of the long leg in compression, `Mz` > 0 the two
 * toes (the heel is then in tension).
 */
function flexAngle(s: SteelShape, m: MemberData, g: AngleGeometry, axis: 'w' | 'z', positive: boolean, w?: Writer): Strength {
  const { Fy } = m, t = s.tf, states: State[] = [];
  if (axis === 'z') {
    const S = g.Iz / Math.max(Math.abs(g.A[0]), Math.abs(g.B[0]), Math.abs(g.C[0])), Mn = 1.5 * Fy * S;
    states.push({ name: 'yielding', ref: 'F10-1', value: Mn }); w?.(f => `Minor axis z: $M_n = 1.5F_yS_z$ = 1.5 × ${f.s(Fy)} × ${f.Z(S)} = ${f.M(Mn)}  (F10-1)`);
    if (positive) legBuckling(states, s.d / t, g.Iz / Math.max(Math.abs(g.A[0]), Math.abs(g.C[0])), m, 'long leg', w);
    return finish(m, states);
  }
  const SA = g.Iw / Math.abs(g.A[1]), SC = g.Iw / Math.abs(g.C[1]), S = Math.min(SA, SC, g.Iw / Math.max(Math.abs(g.B[1]), 1e-9)), My = Fy * S;
  states.push({ name: 'yielding', ref: 'F10-1', value: 1.5 * My }); w?.(f => `Major axis w: $M_n = 1.5F_yS_w$ = 1.5 × ${f.s(Fy)} × ${f.Z(S)} = ${f.M(1.5 * My)}  (F10-1)`);
  if (m.Lb > 0) {
    const Cb = Math.min(1.5, m.Cb ?? 1), beta = (positive || m.reversed ? -1 : 1) * g.betaW, q = 4.4 * beta * s.rz! / (m.Lb * t), Mcr = 9 * E_STEEL * s.A * s.rz! * t * Cb / (8 * m.Lb) * (Math.sqrt(1 + q * q) + q), M = ltbF10(My, Mcr);
    states.push({ name: 'lateral-torsional buckling', ref: My <= Mcr ? 'F10-2' : 'F10-3', value: M });
    w?.(f => `$L_b$ = ${f.L(m.Lb)}, $C_b$ = ${f.n(Cb)}, $\\beta_w$ = ${f.d(beta)}: $M_{cr}$ = ${f.M(Mcr)}  (F10-4); $M_y$ = ${f.M(My)}, $M_n$ = ${f.M(M)}  (${My <= Mcr ? 'F10-2' : 'F10-3'})`);
  }
  if (positive) legBuckling(states, s.d / t, SA, m, 'long leg', w); else legBuckling(states, s.bf / t, SC, m, 'short leg', w);
  return finish(m, states);
}
/** Flexural strength about x or y for a moment of the given sign (angles: use `check`, which works with principal axes). */
export function flexure(s: SteelShape, m: MemberData, axis: 'x' | 'y', positive = true, w?: Writer): Strength {
  let r: Strength;
  if (s.kind === 'L') throw new Error('Single angles are checked about their principal axes');
  if (s.kind === 'CHS') r = flexCHS(s, m, w);
  else if (s.kind === 'RHS') r = flexRHS(s, m, axis === 'x', w);
  else if (axis === 'y') r = flexMinor(s, m, w);
  else if (s.kind === 'T' || s.kind === '2L') r = flexTee(s, m, positive ? 'tension' : 'compression', w);
  else r = flexStrongI(s, m, w);
  w?.(f => `$M_n$ = ${f.M(r.Rn)}, governed by ${r.governs.name}  (${r.governs.ref})`); writeAvail(w, m, 'M_n', r, 'M');
  return r;
}

// ================================================================================================ G: shear
const cv2 = (lam: number, kv: number, Fy: number) => { const q = Math.sqrt(kv * E_STEEL / Fy); return lam <= 1.10 * q ? 1 : lam <= 1.37 * q ? 1.10 * q / lam : 1.51 * kv * E_STEEL / (lam * lam * Fy); };
/** Shear strength along y (the direction of the web, depth or long leg) or along x. */
export function shear(s: SteelShape, m: MemberData, dir: 'x' | 'y', w?: Writer): Strength {
  const { Fy } = m, r = root(m), y = dir === 'y', out = (ref: string, Vn: number, phi = 0.9, omega = 1.67) => { const q = finish(m, [{ name: 'shear', ref, value: Vn }], phi, omega); writeAvail(w, m, 'V_n', q, 'F'); return q; };
  const plate = (ref: string, Aw: number, lam: number, kv: number, text: string) => { const C = cv2(lam, kv, Fy), Vn = 0.6 * Fy * Aw * C; w?.(f => `${text} = ${f.A(Aw)}, $\\lambda$ = ${f.n(lam)}, $k_v$ = ${kv}, $C_{v2}$ = ${f.n(C)}: $V_n = 0.6F_yA_wC_{v2}$ = ${f.F(Vn)}  (${ref})`); return out(ref, Vn); };
  switch (s.kind) {
    case 'I': case 'BU': case 'C': {
      if (!y) return plate('G6-1', 2 * s.bf * s.tf, (s.kind === 'C' ? 1 : 0.5) * s.bf / s.tf, 1.2, 'Both flanges, $2b_ft_f$');
      const lam = webHeight(s) / s.tw, Aw = s.d * s.tw, rolled = s.kind === 'I' && lam <= 2.24 * r, lim = 1.10 * Math.sqrt(5.34) * r, C = rolled || lam <= lim ? 1 : lim / lam, Vn = 0.6 * Fy * Aw * C;
      w?.(f => `$A_w = dt_w$ = ${f.A(Aw)}, $h/t_w$ = ${f.n(lam)}, $C_{v1}$ = ${f.n(C)}: $V_n = 0.6F_yA_wC_{v1}$ = ${f.F(Vn)}  (G2-1)`);
      return rolled ? out('G2-1', Vn, 1.0, 1.5) : out('G2-1', Vn);
    }
    case 'T': return y ? plate('G3-1', s.d * s.tw, s.d / s.tw, 1.2, 'Stem, $dt_w$') : plate('G6-1', s.bf * s.tf, s.bf / (2 * s.tf), 1.2, 'Flange, $b_ft_f$');
    case 'L': return y ? plate('G3-1', s.d * s.tf, s.d / s.tf, 1.2, 'Long leg, $bt$') : plate('G3-1', s.bf * s.tf, s.bf / s.tf, 1.2, 'Short leg, $bt$');
    case '2L': return y ? plate('G3-1', 2 * s.d * s.tf, s.d / s.tf, 1.2, 'Two legs, $2bt$') : plate('G3-1', 2 * s.bf * s.tf, s.bf / s.tf, 1.2, 'Two legs, $2bt$');
    case 'RHS': { const h = (y ? s.d : s.bf) - 3 * s.tf; return plate('G4-1', 2 * h * s.tf, h / s.tf, 5, 'Two walls, $2ht$'); }
    default: {
      const D = s.d / s.tf, Lv = m.Lv ?? 0, F1 = Lv > 0 ? 1.60 * E_STEEL / (Math.sqrt(Lv / s.d) * D ** 1.25) : Infinity, F2 = 0.78 * E_STEEL / D ** 1.5, Fcr = Math.min(0.6 * Fy, Math.max(F1, F2)), Vn = Fcr * s.A / 2;
      w?.(f => `$F_{cr}$ = ${f.s(Fcr)}  (G5-2a, G5-2b, at most $0.6F_y$): $V_n = F_{cr}A_g/2$ = ${f.F(Vn)}  (G5-1)`);
      return out('G5-1', Vn);
    }
  }
}
// ================================================================================================ H3: torsion of HSS
/** The torsional constant C is 2J/D for round HSS (the tabulated value, a little less than π(D − t)²t/2) and the formula of the User Note for rectangular HSS. */
export function torsion(s: SteelShape, m: MemberData, w?: Writer): Strength {
  const { Fy } = m, t = s.tf; let Fcr: number, C: number, covered = true;
  if (s.kind === 'CHS') { const D = s.d / t, L = m.Lv ?? 0; C = 2 * s.J / s.d; Fcr = Math.min(0.6 * Fy, Math.max(L > 0 ? 1.23 * E_STEEL / (Math.sqrt(L / s.d) * D ** 1.25) : Infinity, 0.60 * E_STEEL / D ** 1.5)); }
  else if (s.kind === 'RHS') {
    const r = root(m), lam = (Math.max(s.d, s.bf) - 3 * t) / t; C = 2 * (s.bf - t) * (s.d - t) * t - 4.5 * (4 - Math.PI) * t ** 3; covered = lam <= 260;
    Fcr = lam <= 2.45 * r ? 0.6 * Fy : lam <= 3.07 * r ? 0.6 * Fy * 2.45 * r / lam : 0.458 * pi2 * E_STEEL / lam ** 2;
  } else throw new Error('Torsional strength is covered for HSS only');
  const q = finish(m, [{ name: 'torsion', ref: 'H3-1', value: Fcr * C }], 0.9, 1.67, covered, covered ? [] : [`h/t of ${s.name} is more than 260, the limit of Section H3.1.`]);
  w?.(f => `$F_{cr}$ = ${f.s(Fcr)}, $C$ = ${f.Z(C)}: $T_n = F_{cr}C$ = ${f.M(q.Rn)}  (H3-1)`); writeAvail(w, m, 'T_n', q, 'M');
  return q;
}

// ================================================================================================ H: the check of a member at one station
export interface Ratios { axial: number; mx: number; my: number; vx: number; vy: number; torsion: number; combined: number }
export interface MemberCheck {
  ratio: number; ok: boolean; /** The limit state or interaction equation that gives the largest ratio. */ governs: string;
  equation: string; ratios: Ratios; covered: boolean; notes: string[];
  axial: Compression | Strength | null; mx: Strength | null; my: Strength | null; vx: Strength | null; vy: Strength | null; torsion: Strength | null;
}
export interface CheckWriter { step: (ref: () => string, title: string) => Writer }
/** Small forces from round-off are treated as zero. */
const tiny = (x: number, ref: number) => Math.abs(x) <= 1e-9 * ref;
/** Cache for strengths that depend only on the member data and the signs of the moments. */
export type Cache = Map<string, Strength>;
export function check(s: SteelShape, m: MemberData, dem: Demand, o: { w?: CheckWriter; cache?: Cache } = {}): MemberCheck {
  if (!(m.Fy > 0)) throw new Error('The yield stress Fy must be positive');
  if ([m.Lcx, m.Lcy, m.Lcz ?? 0, m.Lb].some(x => !(x >= 0))) throw new Error('Unbraced and effective lengths cannot be negative');
  const get = <T extends Strength>(key: string, f: () => T): T => { if (o.w || !o.cache) return f(); let r = o.cache.get(key) as T | undefined; if (!r) o.cache.set(key, r = f()); return r; };
  const step = (title: string, ref: () => string) => o.w?.step(ref, title), notes: string[] = [], Py = m.Fy * s.A, Mpx = m.Fy * s.Zx, round = s.kind === 'CHS';
  let P = tiny(dem.P, Py) ? 0 : dem.P, Mx = tiny(dem.Mx, Mpx) ? 0 : dem.Mx, My = tiny(dem.My, m.Fy * s.Zy) ? 0 : dem.My, Vx = tiny(dem.Vx, Py) ? 0 : Math.abs(dem.Vx), Vy = tiny(dem.Vy, Py) ? 0 : Math.abs(dem.Vy); const T = tiny(dem.T, Mpx) ? 0 : Math.abs(dem.T);
  // Round shapes have no preferred axis: resultants.
  if (round) { Mx = Math.hypot(Mx, My); My = 0; Vy = Math.hypot(Vx, Vy); Vx = 0; }
  const out: MemberCheck = { ratio: 0, ok: true, governs: 'no force', equation: '', ratios: { axial: 0, mx: 0, my: 0, vx: 0, vy: 0, torsion: 0, combined: 0 }, covered: true, notes, axial: null, mx: null, my: null, vx: null, vy: null, torsion: null };
  const use = (r: Strength) => { if (!r.covered) out.covered = false; for (const n of r.notes) if (!notes.includes(n)) notes.push(n); return r; }, R = out.ratios, q3 = (x: number) => x.toFixed(3), verdict = (x: number) => (x <= 1 ? '≤ 1, OK' : '> 1, not OK');
  if (P !== 0) {
    let ref = ''; const w = step(P < 0 ? 'Compression' : 'Tension', () => ref);
    out.axial = use(P < 0 ? get('C', () => compression(s, m, w)) : get('T', () => tension(s, m, w))); ref = P < 0 ? out.axial.governs.ref : 'D2'; R.axial = Math.abs(P) / out.axial.avail;
    w?.(f => `$P_r/P_c$ = ${f.F(Math.abs(P))} / ${f.F(out.axial!.avail)} = ${q3(R.axial)}  ${verdict(R.axial)}`);
  }
  let combinedText = ''; const signs: Record<string, number> = {};
  if (s.kind === 'L') {
    // Moments about the principal axes; compression is positive at the toes for the signs used in flexAngle.
    const g = angleGeometry(s), Mw = Mx * g.wy - My * g.wz, Mz = Mx * g.wz + My * g.wy;    // stress = Mw·v/Iw + Mz·u/Iz (compression positive)
    if (Mw !== 0) { let ref = ''; const w = step('Flexure about the major principal axis w', () => ref); const r = out.mx = use(get(`w${Mw > 0}`, () => flexAngle(s, m, g, 'w', Mw > 0, w))); ref = 'F10'; writeAvail(w, m, 'M_{nw}', r, 'M'); R.mx = Math.abs(Mw) / r.avail; w?.(f => `$M_{rw}/M_{cw}$ = ${f.M(Math.abs(Mw))} / ${f.M(r.avail)} = ${q3(R.mx)}  ${verdict(R.mx)}`); }
    if (Mz !== 0) { let ref = ''; const w = step('Flexure about the minor principal axis z', () => ref); const r = out.my = use(get(`z${Mz > 0}`, () => flexAngle(s, m, g, 'z', Mz > 0, w))); ref = 'F10'; writeAvail(w, m, 'M_{nz}', r, 'M'); R.my = Math.abs(Mz) / r.avail; w?.(f => `$M_{rz}/M_{cz}$ = ${f.M(Math.abs(Mz))} / ${f.M(r.avail)} = ${q3(R.my)}  ${verdict(R.my)}`); }
    // H2-1 at the toes and the heel, with the sign of each stress there (compression positive). The section modulus is that of
    // the point in both the required and the available stress, so each term is a ratio of moments; a point on an axis has no stress from it.
    const sg = (x: number, M: number) => (Math.abs(x) <= 1e-6 * s.d * M ? 0 : Math.sign(x));
    let best = 0, at = ''; for (const [n, p] of [['toe of the long leg', g.A], ['heel', g.B], ['toe of the short leg', g.C]] as [string, [number, number]][]) { const c = -Math.sign(P) * R.axial + sg(Mw * p[1], Math.abs(Mw)) * R.mx + sg(Mz * p[0], Math.abs(Mz)) * R.my; if (Math.abs(c) > best) { best = Math.abs(c); at = n; } }
    R.combined = best; out.equation = 'H2-1'; if (o.w) combinedText = `Largest at the ${at}: $|f_{ra}/F_{ca} + f_{rbw}/F_{cbw} + f_{rbz}/F_{cbz}|$ = ${q3(best)}  ${verdict(best)}  (H2-1)`;
  } else {
    for (const [k, M, name] of [['mx', Mx, 'x'], ['my', My, 'y']] as ['mx' | 'my', number, 'x' | 'y'][]) {
      if (M === 0) continue;
      let ref = ''; const w = step(round ? 'Flexure (resultant moment)' : `Flexure about the ${name} axis`, () => ref), r = out[k] = use(get(`${k}${M > 0}`, () => flexure(s, m, name, M > 0, w)));
      if (w) ref = r.governs.ref.replace(/-\d+$/, ''); R[k] = Math.abs(M) / r.avail; signs[k] = Math.sign(M);
      w?.(f => `$M_{r${name}}/M_{c${name}}$ = ${f.M(Math.abs(M))} / ${f.M(r.avail)} = ${q3(R[k])}  ${verdict(R[k])}`);
    }
    const b = R.mx + R.my, a = R.axial;
    R.combined = a >= 0.2 ? a + 8 / 9 * b : a / 2 + b; out.equation = a >= 0.2 ? 'H1-1a' : 'H1-1b';
    if (o.w) combinedText = a >= 0.2 ? `$P_r/P_c + (8/9)(M_{rx}/M_{cx} + M_{ry}/M_{cy})$ = ${q3(a)} + 8/9 (${q3(R.mx)} + ${q3(R.my)}) = ${q3(R.combined)}  ${verdict(R.combined)}  (H1-1a)` : `$P_r/(2P_c) + (M_{rx}/M_{cx} + M_{ry}/M_{cy})$ = ${q3(a)}/2 + (${q3(R.mx)} + ${q3(R.my)}) = ${q3(R.combined)}  ${verdict(R.combined)}  (H1-1b)`;
  }
  for (const [k, V, d] of [['vy', Vy, 'y'], ['vx', Vx, 'x']] as ['vx' | 'vy', number, 'x' | 'y'][]) {
    if (V === 0) continue;
    let ref = ''; const w = step(round ? 'Shear (resultant)' : d === 'y' ? 'Shear along the depth' : 'Shear along the width', () => ref), r = out[k] = use(get(k, () => shear(s, m, d, w)));
    if (w) ref = r.governs.ref.replace(/-\d+$/, ''); R[k] = V / r.avail; w?.(f => `$V_r/V_c$ = ${f.F(V)} / ${f.F(r.avail)} = ${q3(R[k])}  ${verdict(R[k])}`);
  }
  const hss = s.kind === 'RHS' || round; let h36 = false;
  if (T !== 0 && hss) {
    let ref = ''; const w = step('Torsion', () => ref), r = out.torsion = use(get('tor', () => torsion(s, m, w))); ref = 'H3.1'; R.torsion = T / r.avail;
    w?.(f => `$T_r/T_c$ = ${f.M(T)} / ${f.M(r.avail)} = ${q3(R.torsion)}  ${verdict(R.torsion)}${R.torsion <= 0.2 ? '; not more than 0.2, so torsion may be neglected in the interaction (H3.2)' : ''}`);
    if (R.torsion > 0.2) { h36 = true; const a = R.axial + R.mx + R.my, v = Math.max(R.vx, R.vy) + R.torsion; R.combined = a + v * v; out.equation = 'H3-6'; if (o.w) combinedText = `$T_r > 0.2T_c$: $(P_r/P_c + M_{rx}/M_{cx} + M_{ry}/M_{cy}) + (V_r/V_c + T_r/T_c)^2$ = ${q3(a)} + ${q3(v)}² = ${q3(R.combined)}  ${verdict(R.combined)}  (H3-6)`; }
  } else if (T !== 0) {
    const tau = T * Math.max(s.tf, s.tw) / s.J, c = avail(m, 0.6 * m.Fy, 0.9, 1.67);
    if (tau > 0.05 * c) notes.push(`${s.name} carries torsion (St. Venant shear stress about ${(100 * tau / c).toFixed(0)} % of the available shear stress). Torsion of open sections is not checked.`);
  }
  const terms = [P !== 0, R.mx > 0, R.my > 0].filter(Boolean).length;
  if (terms > 1 || h36) step('Combined forces', () => (h36 ? 'H3.2' : s.kind === 'L' ? 'H2' : P < 0 ? 'H1.1' : 'H1.2'))?.(() => combinedText);
  const list: [number, string][] = [[R.combined, terms > 1 || h36 ? `combined forces (${out.equation})` : ''], [R.axial, out.axial?.governs.name ?? ''], [R.mx, out.mx ? `flexure ${s.kind === 'L' ? 'about w' : round ? '' : 'about x'}: ${out.mx.governs.name}`.replace(' :', ':') : ''], [R.my, out.my ? `flexure ${s.kind === 'L' ? 'about z' : 'about y'}: ${out.my.governs.name}` : ''], [R.vy, 'shear'], [R.vx, 'shear along the width'], [R.torsion, 'torsion']];
  for (const [r, n] of list) if (n && r > out.ratio) { out.ratio = r; out.governs = n; }
  // With a small axial force alone, H1-1b halves it; the axial ratio itself governs then.
  out.ok = out.ratio <= 1 + 1e-12 && out.covered;
  return out;
}
