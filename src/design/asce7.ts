/**
 * Seismic and wind loads on buildings by ASCE/SEI 7: the equivalent lateral force procedure (Section 12.8), site
 * coefficients (Section 11.4, 7-16), allowable story drift (Table 12.12-1), scaling of a modal response spectrum
 * analysis (Section 12.9.1.4), and wind on the main wind force resisting system of rectangular buildings by the
 * directional procedure (Chapters 26 and 27). Written from the published equations. Equation numbers are those of ASCE 7-16;
 * for ASCE 7-22, sections are cited, because some equations of Section 12.8 were renumbered.
 *
 * Units: SI (N, m, kg, s), accelerations in g. Heights in empirical formulas are converted to feet where the
 * coefficients are given for feet.
 */
import type { Edition } from './combos';
export type { Edition };

const FT = 0.3048, MPH = 0.44704, PSF = 47.880258980336;
const lerpTable = (xs: number[], ys: number[], x: number): number => {
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) if (x <= xs[i]) return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
  return ys[ys.length - 1];
};

// ---- site coefficients, ASCE 7-16 with Supplements 1 and 3 --------------------------------------------------
const FA: Record<string, number[]> = { A: [0.8, 0.8, 0.8, 0.8, 0.8, 0.8], B: [0.9, 0.9, 0.9, 0.9, 0.9, 0.9], C: [1.3, 1.3, 1.2, 1.2, 1.2, 1.2], D: [1.6, 1.4, 1.2, 1.1, 1.0, 1.0], E: [2.4, 1.7, 1.3, 1.2, 1.2, 1.2] };
const FV: Record<string, number[]> = { A: [0.8, 0.8, 0.8, 0.8, 0.8, 0.8], B: [0.8, 0.8, 0.8, 0.8, 0.8, 0.8], C: [1.5, 1.5, 1.5, 1.5, 1.5, 1.4], D: [2.4, 2.2, 2.0, 1.9, 1.8, 1.7], E: [4.2, 3.3, 2.8, 2.4, 2.2, 2.0] };
const SS_COL = [0.25, 0.5, 0.75, 1.0, 1.25, 1.5], S1_COL = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6];
export interface SiteResult { Fa: number; Fv: number; SMS: number; SM1: number; SDS: number; SD1: number; T0: number; Ts: number; notes: string[] }
/**
 * SDS and SD1 from the mapped SS and S1 (Sections 11.4.4 and 11.4.5, Tables 11.4-1 and 11.4-2 as replaced by Supplements 1 and 3).
 * Site classes and shaking levels for which Section 11.4.8 asks for a ground motion hazard analysis are errors, unless
 * `exception` is set: then SM1 is increased by 50 percent, as the first exception of Supplement 3 allows.
 */
export function siteCoefficients(SS: number, S1: number, site: string, exception = false): SiteResult {
  const c = site.trim().toUpperCase(), notes: string[] = [];
  if (!(SS > 0) || !(S1 > 0)) throw new Error('SS and S1 must be positive (in g).');
  const key = c === 'D (DEFAULT)' || c === 'DEFAULT' ? 'D' : c;
  if (key === 'F') throw new Error('Site Class F needs a site response analysis (ASCE 7-16 Section 21.1): no site coefficients exist. Give SDS and SD1 from that analysis directly.');
  if (!FA[key]) throw new Error(`Site class must be A, B, C, D or E, not "${site}".`);
  let Fa = lerpTable(SS_COL, FA[key], SS), Fv = lerpTable(S1_COL, FV[key], S1), up = 1;
  if (c.includes('DEFAULT')) { Fa = Math.max(Fa, 1.2); notes.push('Site Class D taken as the default: Fa is at least 1.2 (Section 11.4.4).'); }
  const long = (key === 'D' || key === 'E') && S1 >= 0.2, short = key === 'E' && SS >= 1;
  if (long || short) {
    const why = long ? `Site Class ${key} with S1 = ${S1} g ≥ 0.2 g` : `Site Class E with SS = ${SS} g ≥ 1.0 g`;
    if (short) throw new Error(`${why}: ASCE 7-16 Section 11.4.8 requires a ground motion hazard analysis (Section 21.2). Give SDS and SD1 from that study directly.`);
    if (!exception) throw new Error(`${why}: ASCE 7-16 Section 11.4.8 requires a ground motion hazard analysis (Section 21.2). Give SDS and SD1 from that study directly, or set Exception to true to increase SM1 by 50 percent instead (Supplement 3, exception for all applications of SM1).`);
    up = 1.5; notes.push(`${why}: SM1 is increased by 50 percent instead of a ground motion hazard analysis (Section 11.4.8 exception, Supplement 3). Seismically isolated and damped structures have further requirements.`);
  }
  const SMS = Fa * SS, SM1 = up * Fv * S1, SDS = 2 / 3 * SMS, SD1 = 2 / 3 * SM1;
  return { Fa, Fv, SMS, SM1, SDS, SD1, T0: 0.2 * SD1 / SDS, Ts: SD1 / SDS, notes };
}

// ---- equivalent lateral force procedure ----------------------------------------------------------------------
/** Approximate period parameters of Table 12.8-2, for heights in feet. */
export const PERIOD_SYSTEMS: { name: string; Ct: number; x: number }[] = [
  { name: 'steel moment-resisting frames', Ct: 0.028, x: 0.8 },
  { name: 'concrete moment-resisting frames', Ct: 0.016, x: 0.9 },
  { name: 'steel eccentrically braced frames', Ct: 0.03, x: 0.75 },
  { name: 'steel buckling-restrained braced frames', Ct: 0.03, x: 0.75 },
  { name: 'all other structural systems', Ct: 0.02, x: 0.75 },
];
/** Ta = Ct hn^x (Eq. 12.8-7) with hn in meters. */
export const approximatePeriod = (system: number, hn: number): number => { const s = PERIOD_SYSTEMS[system]; if (!s) throw new Error(`System must be 0 to ${PERIOD_SYSTEMS.length - 1}.`); return s.Ct * (hn / FT) ** s.x; };
/** Coefficient for the upper limit on the calculated period (Table 12.8-1). */
export const periodCap = (SD1: number): number => lerpTable([0.1, 0.15, 0.2, 0.3, 0.4], [1.7, 1.6, 1.5, 1.4, 1.4], SD1);
/** Exponent k of the vertical distribution (Section 12.8.3). */
export const exponentK = (T: number): number => (T <= 0.5 ? 1 : T >= 2.5 ? 2 : 1 + (T - 0.5) / 2);

export interface CsInput { SDS: number; SD1: number; S1: number; TL: number; R: number; Ie: number; T: number }
export interface CsResult { Cs: number; basic: number; cap: number; capLong: boolean; min1: number; min2: number; governs: 'basic' | 'cap' | 'min1' | 'min2' }
/** Seismic response coefficient by the two-period form (Section 12.8.1.1; Eqs. 12.8-2 to 12.8-6). */
export function responseCoefficient(q: CsInput): CsResult {
  for (const [k, x] of Object.entries(q)) if (!(x > 0) && !(k === 'S1' && x === 0)) throw new Error(`${k} must be positive.`);
  const r = q.R / q.Ie, basic = q.SDS / r, capLong = q.T > q.TL, cap = capLong ? q.SD1 * q.TL / (q.T * q.T * r) : q.SD1 / (q.T * r);
  const min1 = Math.max(0.044 * q.SDS * q.Ie, 0.01), min2 = q.S1 >= 0.6 ? 0.5 * q.S1 / r : 0;
  const up = Math.min(basic, cap), Cs = Math.max(up, min1, min2);
  return { Cs, basic, cap, capLong, min1, min2, governs: Cs === min2 && min2 > up && min2 >= min1 ? 'min2' : Cs === min1 && min1 > up ? 'min1' : basic <= cap ? 'basic' : 'cap' };
}
export interface ElfInput extends Omit<CsInput, 'T'> {
  /** Period limits: approximate period system, height hn [m], and the computed period if there is one [s]. */
  system: number; hn: number; Tcalc?: number;
  /** A period given by the user replaces the approximate one (not limited). */
  Tgiven?: number;
}
export interface ElfLevel { name: string; /** Height above the base [m] and seismic weight [N]. */ h: number; w: number }
export interface ElfRow extends ElfLevel { whk: number; Cv: number; F: number; V: number; M: number }
export interface ElfResult { Ta: number; Cu: number; T: number; Tsource: 'approximate' | 'computed' | 'capped' | 'given'; k: number; cs: CsResult; W: number; V: number; sum: number; rows: ElfRow[] }
/** Equivalent lateral force procedure: base shear and its distribution over the height. Levels from the bottom up. */
export function equivalentLateralForce(q: ElfInput, levels: ElfLevel[]): ElfResult {
  const Ta = approximatePeriod(q.system, q.hn), Cu = periodCap(q.SD1);
  let T = Ta, Tsource: ElfResult['Tsource'] = 'approximate';
  if (q.Tgiven && q.Tgiven > 0) { T = q.Tgiven; Tsource = 'given'; }
  else if (q.Tcalc && q.Tcalc > 0) { T = Math.min(q.Tcalc, Cu * Ta); Tsource = q.Tcalc > Cu * Ta ? 'capped' : 'computed'; }
  const cs = responseCoefficient({ SDS: q.SDS, SD1: q.SD1, S1: q.S1, TL: q.TL, R: q.R, Ie: q.Ie, T }), k = exponentK(T), W = levels.reduce((a, l) => a + l.w, 0), V = cs.Cs * W;
  if (!(W > 0)) throw new Error('The levels have no seismic weight. Give the model mass: element density, Point Masses or a Mass Source.');
  // Heights enter as a ratio to hn, which leaves Cvx unchanged and keeps the numbers of ordinary size.
  const whk = levels.map(l => l.w * (l.h / FT) ** k), sum = whk.reduce((a, x) => a + x, 0), F = whk.map(x => V * x / sum);
  const rows = levels.map((l, i): ElfRow => ({ ...l, whk: whk[i], Cv: whk[i] / sum, F: F[i], V: F.slice(i).reduce((a, x) => a + x, 0), M: F.reduce((a, x, j) => (j >= i ? a + x * (levels[j].h - (i ? levels[i - 1].h : 0)) : a), 0) }));
  return { Ta, Cu, T, Tsource, k, cs, W, V, sum, rows };
}
/** Amplification of accidental torsion Ax = (δmax / 1.2 δavg)², between 1 and 3 (Eq. 12.8-14). */
export const torsionAmplification = (ratio: number): number => Math.min(3, Math.max(1, (ratio / 1.2) ** 2));

// ---- drift -----------------------------------------------------------------------------------------------------
export const DRIFT_BUILDINGS = ['all other structures', 'four stories or less, finishes that accommodate drift', 'masonry cantilever shear wall structures', 'other masonry shear wall structures'];
/** Allowable story drift over story height (Table 12.12-1) for a risk category 1 to 4. */
export function allowableDrift(risk: number, building: number): number {
  const t = [[0.02, 0.015, 0.01], [0.025, 0.02, 0.015], [0.01, 0.01, 0.01], [0.007, 0.007, 0.007]][building];
  if (!t) throw new Error('Building must be 0 to 3 (0 all other structures, 1 four stories or less, 2 masonry cantilever shear walls, 3 other masonry shear walls).');
  if (![1, 2, 3, 4].includes(risk)) throw new Error('Risk category must be 1, 2, 3 or 4.');
  return t[risk <= 2 ? 0 : risk - 2];
}
/**
 * Scaling of a modal response spectrum analysis (Section 12.9.1.4). `Vt` is the combined base shear of an analysis made with
 * the spectrum times Ie/R. Forces are scaled up to 100 percent of the equivalent lateral force V when Vt < V; drifts only when
 * V is governed by the near-fault minimum 0.5 S1/(R/Ie).
 */
export function spectrumScale(Vt: number, V: number, nearFault: boolean): { force: number; drift: number } {
  if (!(Vt > 0) || !(V > 0)) throw new Error('Both base shears must be positive.');
  return { force: Math.max(1, V / Vt), drift: nearFault ? Math.max(1, V / Vt) : 1 };
}

// ---- wind ------------------------------------------------------------------------------------------------------
/** Terrain exposure constants (Table 26.11-1): exponent alpha and gradient height zg [ft]; Kz = c (z/zg)^(2/alpha). */
export const EXPOSURE: Record<Edition, { c: number; B: [number, number]; C: [number, number]; D: [number, number] }> = {
  '7-16': { c: 2.01, B: [7, 1200], C: [9.5, 900], D: [11.5, 700] },
  '7-22': { c: 2.41, B: [7.5, 3280], C: [9.8, 2460], D: [11.5, 1935] },
};
export type ExposureClass = 'B' | 'C' | 'D';
/** Velocity pressure exposure coefficient at height z [m] (Table 26.10-1, note 1); constant below 15 ft. */
export function exposureKz(ed: Edition, exp: ExposureClass, z: number): number {
  const e = EXPOSURE[ed], [a, zg] = e[exp];
  return e.c * (Math.min(Math.max(z / FT, 15), zg) / zg) ** (2 / a);
}
/** Mean of Kz between two heights [m], in closed form. */
export function meanKz(ed: Edition, exp: ExposureClass, z0: number, z1: number): number {
  const e = EXPOSURE[ed], [a, zg] = e[exp], p = 2 / a, G = zg * FT, zl = 15 * FT;
  /** Integral of Kz from the ground to z. */
  const I = (z: number): number => { const low = exposureKz(ed, exp, 0); if (z <= zl) return low * z; const up = Math.min(z, G); return low * zl + e.c * G * ((up / G) ** (p + 1) - (zl / G) ** (p + 1)) / (p + 1) + e.c * (z - up); };
  return z1 - z0 > 1e-12 ? (I(z1) - I(z0)) / (z1 - z0) : exposureKz(ed, exp, z0);
}
/** Ground elevation factor Ke = e^(−0.0000362 zg) for the ground elevation in feet above sea level (Table 26.9-1, note 2). */
export const elevationFactor = (z: number): number => Math.exp(-0.0000362 * z / FT);
/** Leeward wall pressure coefficient for L/B (Figure 27.3-1). */
export const leewardCp = (LB: number): number => lerpTable([1, 2, 4], [-0.5, -0.3, -0.2], LB);
export const GCPI: Record<string, number> = { enclosed: 0.18, 'partially enclosed': 0.55, 'partially open': 0.18, open: 0 };

export interface WindInput {
  edition: Edition; /** Basic wind speed [m/s]. */ V: number; exposure: ExposureClass; Kzt: number; Kd: number; Ke: number; G: number; GCpi: number;
  /** Plan size across and along the wind, mean roof height [m]. */
  B: number; L: number; h: number;
  /** Use the constant 0.613 of the SI form of Eq. 26.10-1 instead of 0.00256 (they differ by 0.06 percent). */
  si?: boolean;
}
export interface WindLevel { name: string; z: number }
export interface WindRow extends WindLevel { z0: number; z1: number; Kz: number; qz: number; pw: number; pl: number; F: number; Fmin: number; governs: 'wind' | 'minimum' }
export interface WindResult {
  LB: number; CpL: number; qh: number; Kh: number;
  /** Pressures [Pa] at the roof height without internal pressure: windward, leeward, side walls; and the internal pressure. */
  windward: number; leeward: number; side: number; internal: number;
  rows: WindRow[];
  /** Force on the lowest half story, which goes straight to the ground [N]. */
  ground: number; total: number; minimum: number;
}
/**
 * Directional procedure for the walls of a rigid rectangular building (Section 27.3.1). `levels` are the floors from the bottom up,
 * heights above the ground. Each floor takes the wind between the mid-heights of the stories below and above it; the roof takes
 * everything above, up to the mean roof height. The windward pressure follows Kz continuously (its mean over each strip is exact).
 * The internal pressure acts on opposite walls alike and cancels in the floor forces. Every floor force is at least 16 psf
 * (0.77 kN/m²) on its strip of the projected wall (Section 27.1.5).
 */
export function windLoads(q: WindInput, levels: WindLevel[]): WindResult {
  if (!(q.V > 0) || !(q.B > 0) || !(q.L > 0) || !(q.h > 0)) throw new Error('Wind speed, plan dimensions and roof height must be positive.');
  if (!['B', 'C', 'D'].includes(q.exposure)) throw new Error('Exposure must be B, C or D.');
  // qz in Pa: 0.00256 V² psf with V in mph, or 0.613 V² (Eq. 26.10-1). In ASCE 7-16 it contains Kd, in 7-22 Kd is in the pressure (Eq. 27.3-1).
  const base = (q.si ? 0.613 * q.V ** 2 : 0.00256 * (q.V / MPH) ** 2 * PSF) * q.Kzt * q.Ke * (q.edition === '7-16' ? q.Kd : 1), kd = q.edition === '7-22' ? q.Kd : 1;
  const Kh = exposureKz(q.edition, q.exposure, q.h), qh = base * Kh, LB = q.L / q.B, CpL = leewardCp(LB), pl = qh * kd * q.G * CpL, min = 16 * PSF;
  const mid = (i: number) => (i <= 0 ? levels[0].z / 2 : (levels[i - 1].z + levels[i].z) / 2);
  const rows = levels.map((l, i): WindRow => {
    const z0 = mid(i), z1 = i === levels.length - 1 ? Math.max(q.h, l.z) : mid(i + 1), Kz = meanKz(q.edition, q.exposure, z0, z1), qz = base * Kz, pw = qz * kd * q.G * 0.8, F = (pw - pl) * q.B * (z1 - z0), Fmin = min * q.B * (z1 - z0);
    return { ...l, z0, z1, Kz, qz, pw, pl, F: Math.max(F, Fmin), Fmin, governs: F >= Fmin ? 'wind' : 'minimum' };
  });
  const g1 = levels[0].z / 2, pg = base * meanKz(q.edition, q.exposure, 0, g1) * kd * q.G * 0.8 - pl;
  return { LB, CpL, qh, Kh, windward: qh * kd * q.G * 0.8, leeward: pl, side: -0.7 * qh * kd * q.G, internal: qh * kd * q.GCpi, rows, ground: Math.max(pg, min) * q.B * g1, total: rows.reduce((a, r) => a + r.F, 0), minimum: rows.reduce((a, r) => a + r.Fmin, 0) };
}
/** Factors of the design wind load cases (Figure 27.3-8): share of each direction and whether torsion with e = 0.15 B acts. */
export const WIND_CASES: Record<number, { f: number; both: boolean; torsion: boolean }> = { 1: { f: 1, both: false, torsion: false }, 2: { f: 0.75, both: false, torsion: true }, 3: { f: 0.75, both: true, torsion: false }, 4: { f: 0.563, both: true, torsion: true } };
