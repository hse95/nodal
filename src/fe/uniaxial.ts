/**
 * Uniaxial stress–strain laws with trial and committed states, used by the fibers of fiber sections.
 *
 * Every fiber owns NS numbers in a flat array: [strain, stress, tangent, history ...]. A trial state is always computed
 * from the last committed state, never from another trial, so the iterations of a step leave no trace in the history.
 *
 * Elastic               σ = E ε.
 * Bilinear              kinematic hardening: σ = clamp(σc + E (ε − εc), b E ε − (1 − b) fy, b E ε + (1 − b) fy).
 * Giuffré–Menegotto–Pinto   (Menegotto and Pinto 1973; Filippou, Popov and Bertero 1983), without isotropic hardening:
 *   σ* = b ε* + (1 − b) ε* / (1 + |ε*|^R)^(1/R),  ε* = (ε − εr)/(ε0 − εr),  σ* = (σ − σr)/(σ0 − σr)
 *   R = R0 [1 − cR1 ξ/(cR2 + ξ)],  ξ = |(εm − ε0)/εy|.
 *   (εr, σr) is the last reversal, (ε0, σ0) the intersection of the elastic line through it with the hardening line of
 *   the new direction, and εm the largest strain reached so far in the new direction (at least εy).
 *   Partial reloading: every reversal, however small, starts a new curve towards the hardening line. The curve that was
 *   left is not resumed. After a small unloading the stress on reloading is therefore a little above the curve that was
 *   left. This is the usual computer implementation; the four-curve memory suggested in 1983 is not included.
 * Reinforcing steel     Dodd and Restrepo-Posada (1995): yield plateau, curved hardening, Bauschinger effect; see rebar.ts. Its
 *   longer history lies behind the NS numbers of all fibers of the section.
 * Bar slip              envelope through given points, alike in tension and compression. Unloading has the constant slope k
 *   (a steeper one for slips below the slip at yield, in the ratio of the secants of the envelope).
 *   Reloading goes straight from the point of zero stress to the largest slip reached so far on that side, or, if there is none
 *   yet, to the largest slip of the other side, but not beyond the slip at yield, y (peak-oriented, no pinching).
 * Concrete              Kent–Scott–Park envelope (Kent and Park 1971; Scott, Park and Priestley 1982), no tension. With
 *   compression positive here, η = ε/εc0:  σ = fc (2η − η²) up to εc0, a straight line to (εcu, fcu), then fcu.
 *   Unloading and reloading follow one straight line between the envelope point (εm, σm) of the largest compression and
 *   the plastic strain εp of Karsan and Jirsa (1969): εp/εc0 = 0.145 η² + 0.13 η for η = εm/εc0 < 2, continued by the
 *   straight line 0.707 (η − 2) + 0.834. The slope of that line is not larger than the initial modulus 2 fc/εc0.
 *   With a tensile strength ft: σ = E0 ε up to ft (E0 = 2 fc/εc0), then a straight line to zero at εt. Unloading goes straight
 *   to the point of zero stress, where the cracks close; a cracked fiber reloads on the same line.
 * Every law may have a strain `pre` that is there before the section deforms (prestress, construction stages).
 */
import type { UniaxialMaterial } from './model';
import { REBAR_STATE, rebarOf } from './rebar';

/** Numbers stored per fiber. */
export const NS = 11;
const EPS = 0, SIG = 1, TAN = 2, ER = 3, SR = 4, E0 = 5, S0 = 6, EMIN = 7, EMAX = 8, RR = 9, DIR = 10;

export type Trial<M> = (m: M, e: number, c: Float64Array, t: Float64Array, o: number) => void;
type Mat<T extends UniaxialMaterial['t']> = Extract<UniaxialMaterial, { t: T }>;

const elastic: Trial<Mat<'elastic'>> = (m, e, _c, t, o) => { t[o + EPS] = e; t[o + SIG] = m.E * e; t[o + TAN] = m.E; };

const bilinear: Trial<Mat<'bilinear'>> = (m, e, c, t, o) => {
  const h = m.b * m.E, y = (1 - m.b) * m.fy, s = c[o + SIG] + m.E * (e - c[o + EPS]), up = h * e + y, lo = h * e - y;
  t[o + EPS] = e;
  if (s > up) { t[o + SIG] = up; t[o + TAN] = h; } else if (s < lo) { t[o + SIG] = lo; t[o + TAN] = h; } else { t[o + SIG] = s; t[o + TAN] = m.E; }
};

const menegotto: Trial<Mat<'menegotto'>> = (m, e, c, t, o) => {
  const ey = m.fy / m.E, de = e - c[o + EPS], h = m.b * m.E;
  let dir = c[o + DIR], er = c[o + ER], sr = c[o + SR], e0 = c[o + E0], s0 = c[o + S0], emin = c[o + EMIN], emax = c[o + EMAX], R = c[o + RR];
  // Changes of strain below 1e-12 of the yield strain are rounding, not a reversal.
  if (Math.abs(de) > 1e-12 * ey && Math.sign(de) !== dir) {
    if (dir === 0) { dir = Math.sign(de); er = 0; sr = 0; e0 = dir * ey; s0 = dir * m.fy; emin = -ey; emax = ey; R = m.R0; }
    else {
      er = c[o + EPS]; sr = c[o + SIG];
      if (dir > 0) emax = Math.max(emax, er); else emin = Math.min(emin, er);
      dir = -dir;
      const y = dir * m.fy;
      e0 = (y * (1 - m.b) - sr + m.E * er) / (m.E - h); s0 = y + h * (e0 - dir * ey);
      const xi = Math.abs(((dir > 0 ? emax : emin) - e0) / ey);
      R = m.R0 * (1 - m.cR1 * xi / (m.cR2 + xi));
    }
  }
  t[o + EPS] = e; t[o + ER] = er; t[o + SR] = sr; t[o + E0] = e0; t[o + S0] = s0; t[o + EMIN] = emin; t[o + EMAX] = emax; t[o + RR] = R; t[o + DIR] = dir;
  if (dir === 0) { t[o + SIG] = m.E * e; t[o + TAN] = m.E; return; }
  const x = (e - er) / (e0 - er), l = R * Math.log(Math.abs(x)), E = (s0 - sr) / (e0 - er);
  // |ε*|^R below 1e-17 changes nothing: the elastic part of the curve.
  if (!(l > -39)) { t[o + SIG] = sr + E * (e - er); t[o + TAN] = E; return; }
  const q = 1 + Math.exp(l), d = Math.exp(Math.log(q) / R);
  t[o + SIG] = sr + E * (e - er) * (m.b + (1 - m.b) / d);
  t[o + TAN] = E * (m.b + (1 - m.b) / (d * q));
};

/** Plastic strain left after unloading from the compression em (positive numbers), limited so that the line is not steeper than the initial modulus. */
function plasticStrain(m: Mat<'concrete'>, em: number, sm: number): number {
  const n = em / m.ec0, ep = m.ec0 * (n < 2 ? 0.145 * n * n + 0.13 * n : 0.707 * (n - 2) + 0.834);
  return Math.max(0, Math.min(ep, em - sm * m.ec0 / (2 * m.fc)));
}
/** Envelope stress (compression positive) and its slope. */
export function kentPark(m: Mat<'concrete'>, e: number): [number, number] {
  if (e <= m.ec0) { const n = e / m.ec0; return [m.fc * n * (2 - n), 2 * m.fc / m.ec0 * (1 - n)]; }
  if (e < m.ecu) { const s = (m.fcu - m.fc) / (m.ecu - m.ec0); return [m.fc + s * (e - m.ec0), s]; }
  return [m.fcu, 0];
}
/** Tension of concrete; the largest tensile strain so far is kept in RR. Returns false where the fiber is in compression. */
function tension(m: Mat<'concrete'>, e: number, c: Float64Array, t: Float64Array, o: number): boolean {
  const big = c[o + RR], ep = c[o + EMAX] > 0 ? c[o + E0] : 0, x = e + ep; t[o + RR] = big; if (!(x > 0) || !(m.ft! > 0)) return false;
  const E = 2 * m.fc / m.ec0, ey = m.ft! / E, far = Math.max(big, ey), env = (q: number) => (q <= ey ? E * q : q < m.et! ? m.ft! * (m.et! - q) / (m.et! - ey) : 0);
  t[o + EPS] = e; for (const i of [EMAX, S0, E0]) t[o + i] = c[o + i];
  if (x >= far && x > ey) { t[o + SIG] = env(x); t[o + TAN] = x < m.et! ? -m.ft! / (m.et! - ey) : 0; t[o + RR] = x; } else { const k = env(far) / far; t[o + SIG] = k * x; t[o + TAN] = k; }
  return true;
}
const concrete: Trial<Mat<'concrete'>> = (m, e, c, t, o) => {
  if (m.ft && tension(m, e, c, t, o)) return;
  const x = -e, em = c[o + EMAX];                    // largest compression so far, its stress and plastic strain
  t[o + EPS] = e;
  if (x > em || em === 0) {
    if (x <= 0) { t[o + SIG] = 0; t[o + TAN] = x === 0 ? 2 * m.fc / m.ec0 : 0; t[o + EMAX] = 0; t[o + S0] = 0; t[o + E0] = 0; return; }
    const n = x / m.ec0;
    let s: number, k: number;
    if (n <= 1) { s = m.fc * n * (2 - n); k = 2 * m.fc / m.ec0 * (1 - n); }
    else if (x < m.ecu) { k = (m.fcu - m.fc) / (m.ecu - m.ec0); s = m.fc + k * (x - m.ec0); }
    else { s = m.fcu; k = 0; }
    t[o + SIG] = -s; t[o + TAN] = k; t[o + EMAX] = x; t[o + S0] = s; t[o + E0] = plasticStrain(m, x, s);
    return;
  }
  const sm = c[o + S0], ep = c[o + E0];
  t[o + EMAX] = em; t[o + S0] = sm; t[o + E0] = ep;
  if (x <= ep || em <= ep) { t[o + SIG] = 0; t[o + TAN] = 0; return; }
  const k = sm / (em - ep);
  t[o + SIG] = -k * (x - ep); t[o + TAN] = k;
};

/** Envelope of the bar slip law and its slope. */
function envelope(m: Mat<'slip'>, x: number): [number, number] {
  const n = m.x.length; if (x >= m.x[n - 1]) return [m.f[n - 1], 0];
  let i = 1; while (x > m.x[i]) i++;
  const k = (m.f[i] - m.f[i - 1]) / (m.x[i] - m.x[i - 1]); return [m.f[i - 1] + k * (x - m.x[i - 1]), k];
}
/** History: ER, SR the largest slip and its stress in tension; E0, S0 in compression; EMAX, EMIN the slip at zero stress where the present tension or compression began. */
const slip: Trial<Mat<'slip'>> = (m, e, c, t, o) => {
  for (let i = ER; i <= EMAX; i++) t[o + i] = c[o + i];
  // Small slips unload along a steeper line: the same multiple of the secant of the envelope as at yield.
  const big = Math.max(c[o + ER], c[o + E0], m.x[1]), kk = big >= m.y ? m.k : m.k * m.y / envelope(m, m.y)[0] * envelope(m, big)[0] / big;
  const e0 = c[o + EPS], s0 = c[o + SIG], el = s0 + kk * (e - e0); t[o + EPS] = e;
  if (e === e0) { t[o + SIG] = s0; t[o + TAN] = c[o + TAN] || (s0 === 0 ? m.f[1] / m.x[1] : kk); return; }
  // The side, +1 or −1, follows from the elastic line; where it crosses zero, loading of the other side begins.
  const s = s0 === 0 ? Math.sign(e - e0) : el === 0 ? Math.sign(s0) : Math.sign(el), far = s > 0 ? ER : E0, other = s > 0 ? E0 : ER, start = s > 0 ? EMAX : EMIN;
  if (s0 * s <= 0) t[o + start] = e0 - s0 / kk;
  const x = s * e, z = s * t[o + start]; let X = c[o + far], F = c[o + far + 1];
  if (X === 0) { X = Math.min(c[o + other], m.y); F = envelope(m, X)[0]; }
  if (z >= X && z > 0) { X = z + m.y; F = envelope(m, X)[0]; }
  let sig: number, k: number;
  if (x >= X) { [sig, k] = envelope(m, Math.max(x, 0)); if (x > c[o + far]) { t[o + far] = x; t[o + far + 1] = sig; } }
  else { k = F / (X - z); sig = Math.max(0, k * (x - z)); if (s * el < sig) { sig = Math.max(0, s * el); k = kk; } }
  t[o + SIG] = s * sig; t[o + TAN] = k;
};

export function checkUniaxial(m: UniaxialMaterial): void {
  const bad = (what: string) => { throw new Error(`Uniaxial material "${m.t}": ${what}.`); };
  if (m.t === 'concrete') {
    if (!(m.fc > 0) || !(m.ec0 > 0)) bad('the peak stress and its strain must be positive (compression is entered as a positive number)');
    if (!(m.ecu > m.ec0)) bad('the strain at the residual stress must be larger than the strain at the peak');
    if (!(m.fcu >= 0) || m.fcu > m.fc) bad('the residual stress must lie between 0 and the peak stress');
    if (m.ft !== undefined && (!(m.ft >= 0) || (m.ft > 0 && !(m.et! > m.ft * m.ec0 / (2 * m.fc))))) bad('the strain where the tension ends must be larger than the strain at cracking');
    return;
  }
  if (m.t === 'slip') {
    if (m.x.length < 2 || m.x.length !== m.f.length || m.x[0] !== 0 || m.f[0] !== 0 || m.x.some((x, i) => i > 0 && !(x > m.x[i - 1])) || m.f.some((f, i) => i > 0 && !(f >= m.f[i - 1]))) bad('the envelope must start at zero, and slip and stress must grow from point to point');
    if (!(m.k > 0 && m.y > 0)) bad('the unloading slope and the slip at yield must be positive');
    return;
  }
  if (!(m.E > 0)) bad('the modulus must be positive');
  if (m.t === 'elastic') return;
  if (!(m.fy > 0)) bad('the yield stress must be positive');
  if (m.t === 'rebar') {
    if (!(m.fu > m.fy)) bad('the ultimate strength must be larger than the yield stress');
    if (!(m.esh > m.fy / m.E)) bad('strain hardening must start after the yield strain');
    if (!(m.esu > m.esh)) bad('the ultimate strain must be larger than the strain at the start of hardening');
    if (!(m.Esh > (m.fu - m.fy) / (m.esu - m.esh))) bad(`the hardening modulus must be larger than ${((m.fu - m.fy) / (m.esu - m.esh) / 1e6).toPrecision(4)} MPa, the straight line from the start of hardening to the ultimate strength`);
    return;
  }
  if (!(m.b >= 0 && m.b < 1)) bad('the hardening ratio must be at least 0 and below 1');
  if (m.t === 'menegotto' && !(m.R0 > 0 && m.cR1 >= 0 && m.cR1 < 1 && m.cR2 > 0)) bad('R0 and cR2 must be positive and cR1 between 0 and 1');
}
/** Initial modulus. */
export const initialModulus = (m: UniaxialMaterial): number => (m.t === 'concrete' ? 2 * m.fc / m.ec0 : m.t === 'slip' ? m.f[1] / m.x[1] : m.E);
/** Reference strain: yield strain of steel, strain at peak stress of concrete (0 for elastic). */
export const referenceStrain = (m: UniaxialMaterial): number => (m.t === 'concrete' ? m.ec0 : m.t === 'elastic' ? 0 : m.t === 'slip' ? m.x[1] : m.fy / m.E);
/** Reference stress for scaling the convergence tests. */
export const referenceStress = (m: UniaxialMaterial): number => (m.t === 'concrete' ? m.fc : m.t === 'elastic' ? 1e-3 * m.E : m.t === 'slip' ? m.f[m.f.length - 1] : m.fy);

/**
 * Trial states of fibers n0 to n1 − 1 for the section deformation (ε0, κy, κz): ε = ε0 + z κy − y κz. Adds the section
 * forces [N, My, Mz] and the upper triangle of the section tangent [nn, ny, nz, yy, yz, zz] to acc.
 * `geo` holds y, z and area of each fiber; `base` is the position of fiber 0 in the state arrays, and `more` that of the
 * longer histories of these fibers, counted from it.
 */
export function sweep(m: UniaxialMaterial, geo: Float64Array, n0: number, n1: number, e0: number, ky: number, kz: number, c: Float64Array, t: Float64Array, base: number, acc: Float64Array, more = 0): void {
  e0 += m.pre ?? 0;
  let N = 0, My = 0, Mz = 0, a = 0, b = 0, d = 0, f = 0, g = 0, h = 0;
  const bar = m.t === 'rebar' ? rebarOf(m) : null, run = m.t === 'elastic' ? elastic : m.t === 'bilinear' ? bilinear : m.t === 'menegotto' ? menegotto : m.t === 'slip' ? slip : concrete;
  for (let i = n0; i < n1; i++) {
    const y = geo[3 * i], z = geo[3 * i + 1], A = geo[3 * i + 2], o = base + NS * i;
    if (bar) bar.trial(e0 + z * ky - y * kz, c, t, o, base + more + REBAR_STATE * (i - n0)); else (run as Trial<UniaxialMaterial>)(m, e0 + z * ky - y * kz, c, t, o);
    const s = t[o + SIG] * A, k = t[o + TAN] * A;
    N += s; My += s * z; Mz -= s * y; a += k; b += k * z; d -= k * y; f += k * z * z; g -= k * y * z; h += k * y * y;
  }
  acc[0] += N; acc[1] += My; acc[2] += Mz; acc[3] += a; acc[4] += b; acc[5] += d; acc[6] += f; acc[7] += g; acc[8] += h;
}
/** Energy per volume that one fiber gives back when it is unloaded to zero stress. */
export function recoverable(m: UniaxialMaterial, t: Float64Array, o: number): number {
  const s = t[o + SIG];
  if (s === 0) return 0;
  if (m.t === 'slip') return s * s / (2 * m.k);
  if (m.t !== 'concrete') return s * s / (2 * m.E);
  if (s > 0) return s * (t[o + EPS] + (t[o + EMAX] > 0 ? t[o + E0] : 0)) / 2;
  const em = t[o + EMAX], ep = t[o + E0], k = t[o + S0] / (em - ep);
  return em > ep ? s * s / (2 * k) : 0;
}

/** One material point driven by strain: for material tests, tables and charts. */
export class UniaxialPoint {
  readonly c: Float64Array; readonly t: Float64Array;
  constructor(readonly m: UniaxialMaterial) { checkUniaxial(m); const n = NS + (m.t === 'rebar' ? REBAR_STATE : 0); this.c = new Float64Array(n); this.t = new Float64Array(n); }
  trial(e: number): number { const acc = new Float64Array(9); sweep(this.m, ONE, 0, 1, e, 0, 0, this.c, this.t, 0, acc, NS); return acc[0]; }
  get stress(): number { return this.t[SIG]; }
  get tangent(): number { return this.t[TAN]; }
  commit(): void { this.c.set(this.t); }
  /** Stresses along a strain history, committed at every point. */
  history(strains: number[]): number[] { return strains.map(e => { const s = this.trial(e); this.commit(); return s; }); }
}
const ONE = new Float64Array([0, 0, 1]);

/** Confinement data for the model of Mander, Priestley and Park (1988). SI units; Ac dimensions are between centerlines of the hoops. */
export type Confinement =
  | { shape: 'circle'; ds: number; s: number; sClear: number; Asp: number; fyh: number; spiral: boolean; rhoCC: number }
  | { shape: 'rect'; bc: number; dc: number; s: number; sClear: number; Asx: number; Asy: number; fyh: number; w: number[]; rhoCC: number };
export interface ManderResult { fcc: number; ecc: number; ecu: number; fl: number; flx: number; fly: number; ke: number; rhoS: number; Ec: number; residual: number }
/**
 * Confined concrete after J. B. Mander, M. J. N. Priestley and R. Park, "Theoretical stress-strain model for confined
 * concrete", J. Struct. Eng. 114(8), 1988:
 *   circular hoops ke = (1 − s'/2ds)²/(1 − ρcc), spirals (1 − s'/2ds)/(1 − ρcc), fl' = ½ ke ρs fyh with ρs = 4 Asp/(ds s);
 *   rectangular hoops ke = (1 − Σ w²/(6 bc dc)) (1 − s'/2bc) (1 − s'/2dc)/(1 − ρcc), fl' = ke ρ fyh in each direction;
 *   fcc = fc (−1.254 + 2.254 √(1 + 7.94 fl'/fc) − 2 fl'/fc),  εcc = εc0 [1 + 5 (fcc/fc − 1)].
 * The formula for fcc is for equal pressure in both directions. For a rectangular section with two different pressures
 * the smaller one is used, which is on the safe side of the paper's chart.
 * Ultimate strain: εcu = 0.004 + 1.4 ρs fyh εsu/fcc (Priestley, Seible and Calvi 1996), the usual approximation of the
 * paper's energy balance. ρs is the volumetric ratio (sum of both directions for rectangular hoops).
 * `residual` is the stress of the paper's curve (Popovics) at εcu, for the end of the straight line of the
 * Kent–Scott–Park law: fc → fcc, εc0 → εcc, εcu → εcu, fcu → residual. That law starts with 2 fcc/εcc instead of Ec.
 */
export function mander(fc: number, ec0: number, esu: number, h: Confinement, Ec = 5000e6 * Math.sqrt(fc / 1e6)): ManderResult {
  let ke: number, flx: number, fly: number, rhoS: number;
  if (h.shape === 'circle') {
    const a = 1 - h.sClear / (2 * h.ds);
    ke = Math.max(0, a) ** (h.spiral ? 1 : 2) / (1 - h.rhoCC); rhoS = 4 * h.Asp / (h.ds * h.s); flx = fly = 0.5 * ke * rhoS * h.fyh;
  } else {
    const arch = h.w.reduce((q, w) => q + w * w, 0) / (6 * h.bc * h.dc);
    ke = Math.max(0, 1 - arch) * Math.max(0, 1 - h.sClear / (2 * h.bc)) * Math.max(0, 1 - h.sClear / (2 * h.dc)) / (1 - h.rhoCC);
    const rx = h.Asx / (h.s * h.dc), ry = h.Asy / (h.s * h.bc);
    rhoS = rx + ry; flx = ke * rx * h.fyh; fly = ke * ry * h.fyh;
  }
  const fl = Math.min(flx, fly), r = fl / fc;
  const fcc = fc * (-1.254 + 2.254 * Math.sqrt(1 + 7.94 * r) - 2 * r), ecc = ec0 * (1 + 5 * (fcc / fc - 1));
  const ecu = Math.max(0.004 + 1.4 * rhoS * h.fyh * esu / fcc, 1.05 * ecc);
  const x = ecu / ecc, Esec = fcc / ecc, n = Ec > Esec ? Ec / (Ec - Esec) : 50;
  return { fcc, ecc, ecu, fl, flx, fly, ke, rhoS, Ec, residual: Math.min(fcc, fcc * x * n / (n - 1 + x ** n)) };
}
