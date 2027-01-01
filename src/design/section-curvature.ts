/**
 * Moment–curvature of a reinforced or pretensioned section with the fiber section code of fe/fiber.ts: concrete after Kent, Scott
 * and Park with tension up to the modulus of rupture, bilinear bars, and strands along their stress–strain curve that start at
 * their initial strain e0 (section.ts). SI units inside; the curvature is positive for compression on the chosen side.
 *
 * With strands the curve starts where the moment is zero: the prestress alone bends the section the other way (camber). That
 * curvature is found first, by the secant method, and the section is brought there before it is loaded.
 */
import { momentCurvature, MKResult, outlineFibers } from '../fe/fiber';
import type { FiberSection, UniaxialMaterial } from '../fe/model';
import { bondedOnly, EP, ES, needStress, polygonOf, RCSection, ruptureOf, strandStress } from './section';

const IN = 0.0254, LB = 4.4482216152605, PSI = LB / IN ** 2;
export interface CurvatureInput {
  /** Axial force, compression positive [lb]; angle of the compression side from +y (90° = top). */ P: number; want: number;
  /** Largest curvature [1/in]; 0 = until a limit is reached. */ kmax: number;
  /** Concrete: strain at the peak, strain where the stress has fallen to `residual` (share of f′c), and the strain at which the curve ends. */ ec0: number; e20: number; residual: number; ecu: number;
  /** Tension of the concrete up to the modulus of rupture, falling to zero at the strain et (false: none). */ tension: boolean; et: number;
  /** Stiffness of the bars after yield over Es, and the largest strain of the steel. */ hard: number; esu: number; cells: number;
}
/** The strand curve as an envelope through points: straight to the elastic limit, then close points. */
function strandLaw(s: RCSection, pre: number): UniaxialMaterial {
  const f = strandStress(s.fpu, s.curve), ey = s.curve === 1 ? 0.006 : s.fpu > 255000 ? 0.0086 : 0.0076, x = [0, ey], y = [0, f(ey) * PSI]; for (let i = 1; i <= 80; i++) { const e = ey + (0.1 - ey) * (i / 80) ** 2; x.push(e); y.push(Math.max(y[y.length - 1], f(e) * PSI)); }
  return { t: 'slip', x, f: y, k: EP * PSI, y: ey, pre };
}
/** The section in fibers: concrete without the area of the bars, bars, and one material for each initial strain of the strands. */
export function fibersOf(s: RCSection, o: Pick<CurvatureInput, 'ec0' | 'e20' | 'residual' | 'tension' | 'et' | 'hard' | 'cells'>): FiberSection {
  const fc = s.col.fc * PSI, ft = o.tension ? ruptureOf(s) * PSI : 0, E0 = 2 * fc / o.ec0, rings = s.col.rings!; if (!Array.isArray(rings[0]) && rings.slice(1).some(r => Array.isArray(r) || Math.hypot(r.y - (rings[0] as any).y, r.z - (rings[0] as any).z) > 1e-6 * r.r) ) throw new Error('A round section with a hole that is not a concentric circle is not covered here');
  if (ft > 0 && !(o.et > 1.01 * ft / E0)) throw new Error(`The tension strain must be larger than the strain at cracking (${(ft / E0).toExponential(2)})`);
  const conc: UniaxialMaterial = { t: 'concrete', fc, ec0: o.ec0, fcu: o.residual * fc, ecu: o.e20, ...(ft > 0 ? { ft, et: o.et } : {}) }, mats: UniaxialMaterial[] = [conc, { t: 'bilinear', E: ES * PSI, fy: s.col.fy * PSI, b: o.hard }], fibers = outlineFibers(s.section, o.cells), pres: number[] = [];
  const put = (b: { y: number; z: number; A: number }, m: number) => { const y = b.y * IN, z = b.z * IN, A = b.A * IN * IN; fibers.push([y, z, -A, 0], [y, z, A, m]); }; s.bars.forEach(b => put(b, 1));
  for (const b of s.strands) { let k = pres.findIndex(p => Math.abs(p - b.e0) < 1e-12); if (k < 0) { k = pres.push(b.e0) - 1; mats.push(strandLaw(s, b.e0)); } put(b, 2 + k); }
  return { name: s.name, fibers, mats, nip: 5 };
}
export interface Curvature extends MKResult { /** Curvature without load (camber of the prestress), 0 without strands. */ k0: number }
/** Largest total strain of a strand: the least elongation that ASTM A416 asks for. */
export const STRAND_END = 0.035;
export function sectionCurvature(s: RCSection, o: CurvatureInput): Curvature {
  bondedOnly(s, 'the strain of an unbonded tendon follows the deformation of the whole member, not the curvature of one section. Use Section Strength and Cracked Section, or a model of the member.'); needStress(s); const bad = (ok: boolean, why: string) => { if (!ok) throw new Error(why); };
  bad(o.ec0 > 0.0005 && o.ec0 < 0.01, 'The strain of the concrete at its peak is about 0.002'); bad(o.e20 > o.ec0, 'The crushing strain must be larger than the strain at the peak'); bad(o.residual >= 0 && o.residual <= 1, 'The residual stress is a share of f′c between 0 and 1'); bad(o.ecu > 0, 'The ultimate concrete strain must be positive'); bad(o.kmax >= 0, 'Give the curvature as a positive number, or 0 to go on until a limit is reached'); bad(o.cells >= 4 && o.cells <= 200, 'Cells must lie between 4 and 200');
  // The angle of fe/fiber.ts is that of the moment vector from +y to +z; positive curvature there puts tension at the top.
  const def = fibersOf(s, o), N = -o.P * LB, angle = o.want + Math.PI / 2, D = s.col.h * Math.abs(Math.sin(o.want)) + s.col.b * Math.abs(Math.cos(o.want)), run = (path: number[], dk = 0) => momentCurvature(def, { N, angle, path, dk, ecu: o.ecu, esu: o.esu });
  let k0 = 0; if (s.strands.length) { const M = (k: number) => (k === 0 ? run([1e-9]).M[0] : run([k], Math.abs(k) / 8).ultimate.M); let a = 0, fa = M(0); const EI = run([1e-9]).EI; let b = -fa / EI, fb = M(b); for (let i = 0; i < 25 && Math.abs(fb) > 1e-9 * s.g.A * s.col.h * s.col.fc * LB * IN; i++) { const c = b - fb * (b - a) / (fb - fa); a = b; fa = fb; b = c; fb = M(b); } if (!Number.isFinite(b) || Math.abs(fb) > 1e-5 * s.g.A * s.col.h * s.col.fc * LB * IN) throw new Error('The state without load was not found: the prestress may be too large for this section'); k0 = b; }
  // Without a given curvature: until the concrete or the steel reaches its ultimate strain, which cannot be later than this.
  const end = o.kmax > 0 ? o.kmax / IN : (o.ecu + o.esu) / (0.5 * D * IN); if (end <= k0) throw new Error('The curvature must be larger than the one the prestress causes');
  // Steps that grow with the square of their number: short ones where the section cracks and yields.
  const steps = (to: number) => [...(k0 ? Array.from({ length: 4 }, (_, i) => k0 * (i + 1) / 4) : []), ...Array.from({ length: 240 }, (_, i) => k0 + (to - k0) * ((i + 1) / 240) ** 2)], go = (to: number) => run(steps(to), 2 * Math.abs(to)); let r = go(end); if (!(o.kmax > 0)) r = go(Math.min(end, r.ultimate.k));
  // The largest strains themselves: of the concrete at its edge, not at the middle of the outermost fiber, and of the strands with their initial strain.
  const ca = Math.cos(angle), sa = Math.sin(angle), edge = polygonOf(s.col.rings![0]), strain = (r: MKResult, i: number, y: number, z: number) => r.e0[i] + (r.k[i] * ca - r.kq[i] * sa) * z * IN - (r.k[i] * sa + r.kq[i] * ca) * y * IN;
  const reached = (r: MKResult, i: number) => ({ ec: Math.max(0, ...edge.map(q => -strain(r, i, q[0], q[1]))), es: Math.max(0, ...s.bars.map(b => Math.abs(strain(r, i, b.y, b.z)))), ep: Math.max(0, ...s.strands.map(b => b.e0 + strain(r, i, b.y, b.z))) }), esp = Math.min(o.esu, STRAND_END);
  const share = (i: number) => { const q = reached(r, i); return Math.max(q.ec / o.ecu, q.es / o.esu, q.ep / esp); };
  { const i = r.k.findIndex((k, j) => k > Math.max(0, k0) && share(j) >= 1); if (i > 0) {
    const a = share(i - 1), b = share(i), q = reached(r, i), kEnd = a < 1 ? r.k[i - 1] + (r.k[i] - r.k[i - 1]) * (1 - a) / (b - a) : r.k[i], first = r.first && r.first.k <= kEnd ? r.first : null; r = momentCurvature(def, { N, angle, path: [...r.k.slice(1, i), kEnd], dk: 2 * Math.abs(kEnd) }); if (!r.first) r.first = first;
    if (r.converged) r.ultimate.why = q.ec / o.ecu >= b * 0.999999 ? 'the concrete reached its ultimate strain' : q.ep / esp >= b * 0.999999 ? `a strand reached a strain of ${(100 * esp).toPrecision(2)} %${esp < o.esu ? ', the least elongation in ASTM A416' : ''}` : 'the steel reached its ultimate strain'; } }
  r.k.forEach((_, i) => { const q = reached(r, i); r.ec[i] = q.ec; r.es[i] = Math.max(q.es, q.ep); });
  // The first yield again with short steps: the curve has a corner there.
  if (r.first) { const i = r.k.findIndex(k => k > r.first!.k), a = r.k[i - 1], b = r.k[i]; if (i > 1) { const f = run([...r.k.slice(1, i), ...Array.from({ length: 24 }, (_, j) => a + (b - a) * (j + 1) / 24)], 2 * Math.abs(b)).first; if (f) r.first = f; } }
  const from = k0 ? r.k.findIndex(k => Math.abs(k - k0) < 1e-9 * Math.abs(k0)) : 0, cut = <T,>(l: T[]) => l.slice(Math.max(0, from)), out: Curvature = { ...r, k: cut(r.k), M: cut(r.M), e0: cut(r.e0), ec: cut(r.ec), es: cut(r.es), kq: cut(r.kq), k0 }; out.peak = out.M.reduce((p, m, i) => (m > p.M ? { k: out.k[i], M: m } : p), { k: out.k[0], M: out.M[0] }); return out;
}
