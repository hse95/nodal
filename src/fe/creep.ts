/**
 * Creep and shrinkage of concrete: aging linear viscoelasticity.
 *
 * The strain at age t under a stress history σ is  ε(t) = ∫ J(t, t') dσ(t') + ε_sh(t)  with the compliance function
 * J(t, t'): the strain at age t from a unit stress that acts since age t'. Functions here return E·J, where E is the
 * modulus of the material at 28 days, so that 1 means the elastic strain of 28-day-old concrete. Ages are in days.
 *
 *   ACI 209R-92 (equations as printed in ACI 209.2R-08, Appendix A.1):  J = (1 + φ)/Ec(t'),
 *     φ = 2.35 γc (t − t')^0.6 / (10 + (t − t')^0.6),  Ec(t) = E28 [t/(a + b t)]^0.5.
 *   EN 1992-1-1:2004, sections 3.1.3, 3.1.4 and Annex B:  J = 1/Ecm(t') + φ(t, t')/(1.05 Ecm).
 *   Rate of creep (Dischinger 1937):  J = [1 + φ(t) − φ(t')]/E with φ(t) = φ∞ (1 − exp(−t/τ)) and constant E. It is not a
 *     code model; it has closed-form solutions and is meant for comparison with hand calculations.
 */
import { holesOf, type Section, type Material } from './model';

export type CreepLaw =
  /** RH in %, h0 = 2A/u in m (0 = from the section), ts = age at the end of curing, slump in m, fine aggregate and air in %, cement in kg/m3. */
  | { t: 'aci209'; RH: number; h0: number; ts: number; steam: boolean; type3: boolean; slump: number; fine: number; air: number; cement: number }
  /** Cement class S, N or R; fcm = mean strength in Pa (0 = strength of the material + 8 MPa). */
  | { t: 'ec2'; RH: number; h0: number; ts: number; cls: 'S' | 'N' | 'R'; fcm: number }
  /** Final creep coefficient, time constant in days, and final shrinkage strain (affine to the creep curve). */
  | { t: 'rate'; phi: number; tau: number; sh: number };

export const ACI209_DEFAULT = { t: 'aci209' as const, RH: 70, h0: 0, ts: 7, steam: false, type3: false, slump: 0.07, fine: 50, air: 6, cement: 400 };

/** Notional size 2A/u of a section, with the outline (and the inside of a hollow section) as the drying perimeter. */
export function notionalSize(s: Section): number {
  const per = (p: number[][]) => p.reduce((a, q, i) => { const r = p[(i + 1) % p.length]; return a + Math.hypot(q[0] - r[0], q[1] - r[1]); }, 0);
  const u = s.shape ? [s.shape.outer, ...holesOf(s.shape)].reduce((t, p) => t + per(p), 0) : 0;
  return u > 0 ? 2 * s.A / u : Math.sqrt(s.A) / 2;
}

export interface CreepFunctions {
  /** E28·J(t, t') for ages t >= t' > 0. */
  J(t: number, t1: number): number;
  /** Free shrinkage strain at age t (positive = shortening). */
  shrink(t: number): number;
  /** Ec(t)/E28. */
  E(t: number): number;
  /** Stress as a fraction of the strength up to which creep is proportional to stress. */
  limit: number;
  name: string;
}

export function creepFunctions(law: CreepLaw, mat: Material, sec: Section): CreepFunctions {
  if (law.t === 'rate') {
    const f = (t: number) => 1 - Math.exp(-t / law.tau);
    return { J: (t, t1) => 1 + law.phi * (f(t) - f(t1)), shrink: t => law.sh * f(t), E: () => 1, limit: 0.45, name: 'rate of creep' };
  }
  const h0 = law.h0 > 0 ? law.h0 : notionalSize(sec), h = law.RH / 100;
  if (law.t === 'aci209') {
    const vs = h0 / 2 * 1000, sl = law.slump * 1000;                                  // V/S and slump in mm
    const [a, b] = law.steam ? (law.type3 ? [0.7, 0.98] : [1, 0.95]) : law.type3 ? [2.3, 0.92] : [4, 0.85];
    const E = (t: number) => Math.sqrt(t / (a + b * t));
    const c = (h >= 0.4 ? 1.27 - 0.67 * h : 1) * 2 / 3 * (1 + 1.13 * Math.exp(-0.0213 * vs)) * (0.82 + 0.00264 * sl) * (0.88 + 0.0024 * law.fine) * Math.max(1, 0.46 + 0.09 * law.air);
    const age = (t1: number) => (law.steam ? 1.13 * t1 ** -0.094 : 1.25 * t1 ** -0.118);
    const s = (law.steam ? 1 : 1.202 - 0.2337 * Math.log10(Math.max(1, law.ts))) * (h < 0.4 ? 1 : h <= 0.8 ? 1.4 - 1.02 * h : 3 - 3 * h) * 1.2 * Math.exp(-0.00472 * vs)
      * (0.89 + 0.00161 * sl) * (law.fine <= 50 ? 0.3 + 0.014 * law.fine : 0.9 + 0.002 * law.fine) * (0.75 + 0.00061 * law.cement) * Math.max(1, 0.95 + 0.008 * law.air);
    const f = law.steam ? 55 : 35;
    const phi = (t: number, t1: number) => { const d = Math.max(0, t - t1) ** 0.6; return 2.35 * c * age(t1) * d / (10 + d); };
    return { J: (t, t1) => (1 + phi(t, t1)) / E(t1), shrink: t => { const d = Math.max(0, t - law.ts); return 780e-6 * s * d / (f + d); }, E, limit: 0.4, name: 'ACI 209R-92' };
  }
  const fcm = (law.fcm > 0 ? law.fcm : mat.fy + 8e6) / 1e6, fck = fcm - 8, h0mm = h0 * 1000;
  const s = law.cls === 'R' ? 0.2 : law.cls === 'N' ? 0.25 : 0.38, al = law.cls === 'R' ? 1 : law.cls === 'N' ? 0 : -1;
  const [d1, d2] = law.cls === 'R' ? [6, 0.11] : law.cls === 'N' ? [4, 0.12] : [3, 0.13];
  const E = (t: number) => Math.exp(s * (1 - Math.sqrt(28 / t))) ** 0.3;                                    // (3.2), (3.5)
  const big = fcm > 35, a1 = big ? (35 / fcm) ** 0.7 : 1, a2 = big ? (35 / fcm) ** 0.2 : 1, a3 = big ? (35 / fcm) ** 0.5 : 1;   // (B.8c)
  const phiRH = (1 + (1 - h) / (0.1 * Math.cbrt(h0mm)) * a1) * a2, bfcm = 16.8 / Math.sqrt(fcm);              // (B.3), (B.4)
  const bH = Math.min(1.5 * (1 + (1.2 * h) ** 18) * h0mm + 250 * a3, 1500 * a3);                             // (B.8)
  const phi = (t: number, t1: number) => {
    const t0 = Math.max(0.5, t1 * (9 / (2 + t1 ** 1.2) + 1) ** al), d = Math.max(0, t - t1);                  // (B.9)
    return phiRH * bfcm / (0.1 + t0 ** 0.2) * (d / (bH + d)) ** 0.3;                                         // (B.2), (B.5), (B.7)
  };
  const cd0 = 0.85 * (220 + 110 * d1) * Math.exp(-d2 * fcm / 10) * 1e-6 * 1.55 * (1 - h ** 3);                // (B.11), (B.12)
  const KH = [[100, 1], [200, 0.85], [300, 0.75], [500, 0.7]], kh = h0mm <= 100 ? 1 : h0mm >= 500 ? 0.7 : (() => { const i = KH.findIndex(q => h0mm <= q[0]), [x0, y0] = KH[i - 1], [x1, y1] = KH[i]; return y0 + (y1 - y0) * (h0mm - x0) / (x1 - x0); })();
  const ca = Math.max(0, 2.5 * (fck - 10)) * 1e-6;                                                           // (3.12)
  return {
    J: (t, t1) => 1 / E(t1) + phi(t, t1) / 1.05, E, limit: 0.45, name: 'EN 1992-1-1',
    shrink: t => { const d = Math.max(0, t - law.ts); return cd0 * kh * d / (d + 0.04 * Math.sqrt(h0mm ** 3)) + ca * (1 - Math.exp(-0.2 * Math.sqrt(Math.max(0, t)))); },
  };
}

/** Times (days from the start) of a time span in geometric progression: `perDecade` steps per factor of ten, from 0.01 day. */
export function timeSteps(days: number, perDecade: number, first = 0.01): number[] {
  if (!(days > 0)) return [];
  if (days <= first) return [days];
  const n = Math.max(1, Math.ceil(perDecade * Math.log10(days / first))), q = (days / first) ** (1 / n);
  return Array.from({ length: n + 1 }, (_, i) => (i === n ? days : first * q ** i));
}
