/**
 * Design of all reinforced concrete beams and columns of a model by ACI 318-19, with the reinforcement given per element ID:
 * beams by concrete.ts (flexure at both faces, shear, minimum steel) with the steel area they need, columns by column.ts
 * (axial force with bending about both axes, slenderness, shear). Pounds, inches and psi inside; SI in the settings.
 */
import { refusePartial } from '../fe/system';
import type { FEModel } from '../fe/model';
import type { CaseResult, FEResult } from '../fe/system';
import { physicalMembers, PhysicalMember, stations, Station } from './physical';
import { designCases } from './steel-frame';
import { shapeOf } from './shapes';
import { BeamCheck, BeamInput, checkBeam } from './concrete';
import { axialLimits, Capacity, capacity, checkSection, ColumnSection, columnShear, grossArea, magnify, rectBars, ringBars, ShearCheck, Slender, strengthSurface, beta1Of } from './column';

export interface BeamRebar { kind: 'beam'; ids: string[] | null; /** Section size [m], 0 = from the section of the model. */ b: number; h: number; /** Pa; fc 0 = the strength of the material. */ fc: number; fy: number; /** Steel areas at the bottom (−z) and top (+z) [m²] and the distance of their centers from the faces [m]. */ bottom: number; top: number; cover: number; Av: number; s: number; fyt: number }
export interface ColumnRebar { kind: 'column'; ids: string[] | null; b: number; h: number; fc: number; fy: number; /** Bars along each face parallel to y and to z (corners counted in both), or the number of bars of a round column. */ ny: number; nz: number; bar: number; cover: number; spiral: boolean; /** Tie legs across the shear along y and along z [m²], spacing [m]. */ Avy: number; Avz: number; s: number; fyt: number; /** Magnify the moments of a linear analysis as for a nonsway frame (6.6.4). */ magnify: boolean; kf: number; lu: number; betaDns: number }
export type Rebar = BeamRebar | ColumnRebar;
export interface ConcreteOptions { rebar: Rebar[]; stations?: number }

const IN = 0.0254, LB = 4.4482216152605, PSI = LB / IN ** 2, LBIN = LB * IN, IN2 = IN ** 2;
export interface BeamFace { Mu: number; combo: string; x: number; input: BeamInput; check: BeamCheck; /** Required steel [in²]: tension, compression, and the minimum. */ need: { As: number; AsPrime: number; AsMin: number }; ratio: number }
export interface BeamRow { kind: 'beam'; id: string; no: number; els: number[]; length: number; ratio: number; ok: boolean; governs: string; combo: string; x: number; size: string; bottom: BeamFace; top: BeamFace; shear: { Vu: number; combo: string; x: number; input: BeamInput; check: BeamCheck; needAvS: number }; notes: string[] }
export interface ColumnRow { kind: 'column'; id: string; no: number; els: number[]; length: number; ratio: number; ok: boolean; governs: string; combo: string; x: number; size: string; section: ColumnSection; Pu: number; Muy: number; Muz: number; /** Moments of the analysis before magnification. */ My0: number; Mz0: number; slender: { y: Slender; z: Slender } | null; ratioPM: number; rho: number; shear: { y: ShearCheck; z: ShearCheck; Vy: number; Vz: number; Nu: number; Av: [number, number]; s: number; fyt: number; ratio: number; combo: string; x: number }; notes: string[] }
export type ConcreteRow = BeamRow | ColumnRow;
export interface ConcreteDesign { k: 'concrete-design'; rows: ConcreteRow[]; skipped: string[]; util: number[]; messages: string[] }

export const rebarOf = (list: Rebar[], id: string): Rebar | undefined => [...list].reverse().find(s => s.ids?.includes(id)) ?? [...list].reverse().find(s => !s.ids?.length);
/** Width, depth and shape of a concrete section [in]; sections given only by their properties need the size in the settings. */
function sizeOf(m: FEModel, p: PhysicalMember, r: Rebar): { shape: 'rect' | 'circle'; b: number; h: number } {
  const s = m.sections[p.sec], o = s.shape?.outer;
  if (r.b > 0 && r.h > 0) return { shape: 'rect', b: r.b / IN, h: r.h / IN };
  if (o && !s.shape!.inner && o.length === 4 && Math.abs(4 * s.cy * s.cz / s.A - 1) < 1e-6) return { shape: 'rect', b: 2 * s.cy / IN, h: 2 * s.cz / IN };
  if (o && !s.shape!.inner && o.length > 12 && Math.abs(Math.PI * s.cz ** 2 / s.A - 1) < 1e-6) return { shape: 'circle', b: 2 * s.cz / IN, h: 2 * s.cz / IN };
  throw new Error(`The size of the concrete section "${s.name}" of "${p.id}" is not known. Use Rectangular Section or Circular Section, or give Width and Depth in the reinforcement component.`);
}
/** Steel area for a moment [lb·in] with φ = 0.9: singly reinforced, or with compression steel when the section would not be tension-controlled (21.2.2, 9.3.3.1). */
export function requiredSteel(b: number, d: number, dPrime: number, fc: number, fy: number, Mu: number): { As: number; AsPrime: number; AsMin: number } {
  const AsMin = Math.max(3 * Math.sqrt(fc) / fy, 200 / fy) * b * d, f = 0.85 * fc, Mn = Math.abs(Mu) / 0.9, ey = fy / 29e6, cMax = 0.003 / (0.006 + ey) * d, aMax = beta1Of(fc) * cMax, MnMax = f * aMax * b * (d - aMax / 2);
  if (Mn <= MnMax) { const a = d - Math.sqrt(d * d - 2 * Mn / (f * b)); return { As: f * a * b / fy, AsPrime: 0, AsMin }; }
  const fs = Math.max(0, Math.min(fy, 29e6 * 0.003 * (cMax - dPrime) / cMax)), net = fs - (aMax > dPrime ? f : 0);
  if (!(net > 0)) return { As: Infinity, AsPrime: Infinity, AsMin };
  const AsPrime = (Mn - MnMax) / (net * (d - dPrime)); return { As: (f * aMax * b + AsPrime * net) / fy, AsPrime, AsMin };
}
function beamRow(m: FEModel, p: PhysicalMember, r: BeamRebar, cases: CaseResult[], sts: Station[][]): BeamRow {
  const { shape, b, h } = sizeOf(m, p, r); if (shape === 'circle') throw new Error(`"${p.id}" is round; the beam check covers rectangular sections. Use Column Reinforcement for it.`);
  const mat = m.materials[p.mat], fc = (r.fc || mat.fy) / PSI, fy = r.fy / PSI, fyt = (r.fyt || r.fy) / PSI, cover = r.cover / IN, d = h - cover, notes: string[] = [];
  if (fc < 2500) throw new Error(`f′c of "${p.id}" is ${(fc * PSI / 1e6).toFixed(1)} MPa, less than the 17 MPa (2500 psi) that ACI 318-19 requires. Check the material or set fc in the reinforcement component.`);
  if (fy > 100500) throw new Error(`fy of "${p.id}" is ${(fy * PSI / 1e6).toFixed(0)} MPa, more than the 690 MPa (100 ksi) that ACI 318-19 permits for longitudinal bars (Table 20.2.2.4(a)).`);
  if (!(r.bottom > 0 && r.top > 0)) throw new Error(`Give a steel area for the bottom and the top of "${p.id}" (hanger bars count).`);
  let pos = { M: 0, c: cases[0].name, x: 0 }, neg = { ...pos }, V = { V: 0, c: cases[0].name, x: 0 }, N = 0, Nt = 0, T = 0, Mz = 0;
  sts.forEach((list, i) => { for (const { x, f } of list) { const My = f[4] / LBIN; if (My > pos.M) pos = { M: My, c: cases[i].name, x }; if (-My > neg.M) neg = { M: -My, c: cases[i].name, x }; if (Math.abs(f[2]) / LB > V.V) V = { V: Math.abs(f[2]) / LB, c: cases[i].name, x }; N = Math.max(N, -f[0] / LB); Nt = Math.max(Nt, f[0] / LB); T = Math.max(T, Math.abs(f[3]) / LBIN); Mz = Math.max(Mz, Math.abs(f[5]) / LBIN); } });
  const face = (q: typeof pos, As: number): BeamFace => { const input: BeamInput = { b, h, d, As: As / IN2, fc, fy, fyt, Av: r.Av / IN2, s: r.s / IN, Mu: q.M, Vu: 0 }, check = checkBeam(input); return { Mu: q.M, combo: q.c, x: q.x, input, check, need: requiredSteel(b, d, cover, fc, fy, q.M), ratio: check.ratios.flexure }; };
  const bottom = face(pos, r.bottom), top = face(neg, r.top), vin: BeamInput = { ...(Math.min(r.bottom, r.top) === r.bottom ? bottom : top).input, Mu: 0, Vu: V.V }, vc = checkBeam(vin), bd = b * d, rootFc = Math.min(100, Math.sqrt(fc)), hasMin = vc.AvMin > 0 && vin.Av! >= 0.999 * vc.AvMin;
  let ok = true; const fail = (t: string) => { ok = false; notes.push(t); };
  for (const [q, w] of [[bottom, 'bottom'], [top, 'top']] as [BeamFace, string][]) {
    if (q.Mu > 1e-6 * bd * fc * d && q.input.As < q.need.AsMin && q.input.As < 4 / 3 * q.need.As) fail(`Steel at the ${w} is below the minimum of Section 9.6.1.`);
    if (q.Mu > 1e-6 * bd * fc * d && q.check.epsT < q.check.epsTy + 0.003) fail(`The section is not tension-controlled for the ${w} steel (Section 9.3.3.1).`);
  }
  if (V.V > 0.75 * rootFc * bd && !hasMin) fail('Minimum stirrups are required (Section 9.6.3.1).');
  const Vsreq = Math.max(0, V.V / 0.75 - 2 * rootFc * bd), sMax = Vsreq > 4 * rootFc * bd ? Math.min(d / 4, 12) : Math.min(d / 2, 24);
  if (vin.Av! > 0 && V.V > 0.75 * rootFc * bd && vin.s! > sMax * 1.001) fail(`The stirrup spacing is more than ${(sMax * IN * 1000).toFixed(0)} mm (${sMax.toFixed(1)} in.), the limit of Section 9.7.6.2.2.`);
  if (Vsreq > vc.VsMax) fail('The section is too small for the shear (Section 22.5.1.2).');
  if (N > 0.1 * fc * b * h) fail('The axial compression is more than 0.1 f′c Ag: check this member as a column (Section 9.5.2.2).');
  if (Nt > 0.01 * fc * b * h) fail('The member carries axial tension, which the beam check does not cover.');
  if (T > 0.75 * rootFc * (b * h) ** 2 / (2 * (b + h))) fail('The torsion is above the threshold of Section 22.7.4, and torsion is not covered.');
  if (Mz > 0.05 * Math.max(pos.M, neg.M)) fail('The member bends about its vertical axis too, which the beam check does not cover: check it as a column.');
  const list: [number, string, string, number][] = [[bottom.ratio, 'flexure, bottom steel', pos.c, pos.x], [top.ratio, 'flexure, top steel', neg.c, neg.x], [vc.ratios.shear, 'shear', V.c, V.x]]; let g = list[0]; for (const q of list) if (q[0] > g[0]) g = q;
  if (g[0] > 1) ok = false;
  return { kind: 'beam', id: p.id, no: p.no, els: p.els.map(q => q.e), length: p.L, ratio: g[0], ok, governs: g[1], combo: g[2], x: g[3], size: `${(b * 25.4).toFixed(0)} × ${(h * 25.4).toFixed(0)} mm`, bottom, top, shear: { Vu: V.V, combo: V.c, x: V.x, input: vin, check: vc, needAvS: V.V > 0.75 * rootFc * bd ? Math.max(Vsreq / (Math.min(fyt, 60000) * d), Math.max(0.75 * rootFc, 50) * b / Math.min(fyt, 60000)) : 0 }, notes };
}
/** The section of a column from its settings. */
export function columnSectionOf(size: { shape: 'rect' | 'circle'; b: number; h: number }, r: ColumnRebar, fcMat: number): ColumnSection {
  const cover = r.cover / IN, A = r.bar / IN2, s: ColumnSection = { ...size, bars: size.shape === 'circle' ? ringBars(size.h, Math.round(r.ny), A, cover) : rectBars(size.b, size.h, Math.round(r.ny), Math.round(r.nz), A, cover), fc: (r.fc || fcMat) / PSI, fy: r.fy / PSI, spiral: r.spiral };
  checkSection(s); return s;
}
/** Shear about both axes together (22.5.1.10, 22.5.1.11): the sum of the ratios counts when both are above 0.5. */
export const biaxialShear = (a: number, b: number): number => Math.max(a, b, a > 0.5 && b > 0.5 ? (a + b) / 1.5 : 0);
function columnRow(m: FEModel, p: PhysicalMember, r: ColumnRebar, cases: CaseResult[], sts: Station[][], kind: FEResult['kind'], quick: Map<string, ReturnType<typeof strengthSurface>>): ColumnRow {
  const size = sizeOf(m, p, r), s = columnSectionOf(size, r, m.materials[p.mat].fy), key = JSON.stringify(s), notes: string[] = []; let est = quick.get(key); if (!est) quick.set(key, est = strengthSurface(s));
  const fyt = (r.fyt || r.fy) / PSI, spacing = r.s / IN, lu = (r.lu > 0 ? r.lu : p.run) / IN, linear = kind === 'static';
  interface Try { c: number; x: number; P: number; My: number; Mz: number; My0: number; Mz0: number; sl: ColumnRow['slender']; e: number }
  const tries: Try[] = []; let ignored = 0, unstable: Try | null = null; let shear: ColumnRow['shear'] | null = null;
  cases.forEach((c, i) => {
    const list = sts[i], a = list[0].f, z = list[list.length - 1].f, Pu = Math.max(...list.map(t => -t.f[0])) / LB;
    // End moments, single curvature negative (6.6.4.5.3): end moments of the same sign in the member axes bend it in single curvature.
    // A round column has no axes of its own: its moments are taken in the direction of the largest one, and magnified as a vector.
    const round = s.shape === 'circle', far = list.reduce((q, t) => (Math.hypot(t.f[4], t.f[5]) > Math.hypot(q.f[4], q.f[5]) ? t : q), list[0]).f, len = Math.hypot(far[4], far[5]) || 1, value = (f: number[], k: 4 | 5) => (round ? (f[4] * far[4] + f[5] * far[5]) / len : f[k]) / LBIN;
    const slender = (k: 4 | 5): Slender => { const A = value(a, k), B = value(z, k), big = Math.abs(A) >= Math.abs(B) ? A : B, small = big === A ? B : A, peak = Math.max(...list.map(t => Math.abs(value(t.f, k)))), inner = peak > Math.abs(big) * 1.001 + 1e-9; return magnify(s, k === 4 ? 'y' : 'z', { lu, k: r.kf, Pu, M1: -small, M2: inner ? peak : big, transverse: inner, betaDns: r.betaDns }); };
    const sl = linear ? { y: slender(4), z: slender(5) } : null; if (sl && !r.magnify && (sl.y.slender || sl.z.slender)) ignored = Math.max(ignored, sl.y.slender ? sl.y.klr : 0, sl.z.slender ? sl.z.klr : 0);
    const use = !!sl && r.magnify, dy = use ? sl.y.delta : 1, dz = use ? sl.z.delta : 1;
    for (const t of list) {
      const P = -t.f[0] / LB, My0 = t.f[4] / LBIN, Mz0 = t.f[5] / LBIN, put = (My: number, Mz: number) => { const ok = Number.isFinite(My) && Number.isFinite(Mz), q: Try = { c: i, x: t.x, P, My, Mz, My0, Mz0, sl: use ? sl : null, e: ok ? est!(P, My, Mz) : Infinity }; if (ok) tries.push(q); else unstable ??= q; };
      put(dy * My0, dz * Mz0);
      // The smallest moment of 6.6.4.5.4 is applied about each axis separately.
      if (use && round) { if (sl.y.slender) { const M = Math.hypot(My0, Mz0), up = sl.y.delta * Math.max(M, sl.y.M2min); put(M > 0 ? up * My0 / M : up, M > 0 ? up * Mz0 / M : 0); } } else {
        if (use && sl.y.slender) put((My0 < 0 ? -1 : 1) * dy * Math.max(Math.abs(My0), sl.y.M2min), dz * Mz0);
        if (use && sl.z.slender) put(dy * My0, (Mz0 < 0 ? -1 : 1) * dz * Math.max(Math.abs(Mz0), sl.z.M2min));
      }
      const Vy = Math.abs(t.f[1]) / LB, Vz = Math.abs(t.f[2]) / LB;
      if (shear && Vy === 0 && Vz === 0) continue;
      const y = columnShear(s, 'y', { Vu: Vy, Nu: P, Av: r.Avy / IN2, s: spacing, fyt }), zz = columnShear(s, 'z', { Vu: Vz, Nu: P, Av: r.Avz / IN2, s: spacing, fyt });
      // Round columns resist the resultant.
      const q = s.shape === 'circle' ? columnShear(s, 'z', { Vu: Math.hypot(Vy, Vz), Nu: P, Av: r.Avz / IN2, s: spacing, fyt }) : null, ratio = q ? q.ratio : biaxialShear(y.ratio, zz.ratio);
      if (!shear || ratio > shear.ratio) shear = { y, z: q ?? zz, Vy: q ? 0 : Vy, Vz: q ? Math.hypot(Vy, Vz) : Vz, Nu: P, Av: [r.Avy / IN2, r.Avz / IN2], s: spacing, fyt, ratio, combo: c.name, x: t.x };
    }
  });
  // Exact strength for the stations that can govern by the quick estimate.
  if (!tries.length) { const q: Try = unstable!; tries.push({ ...q, My: q.My0, Mz: q.Mz0, e: 1 }); }
  const top = Math.max(...tries.map(t => t.e)), near = tries.filter(t => t.e >= 0.95 * top).sort((a, b) => b.e - a.e).slice(0, 12); let best = near[0], cap: Capacity = capacity(s, best.P, best.My, best.Mz);
  for (const t of near.slice(1)) { const q = capacity(s, t.P, t.My, t.Mz); if (q.ratio > cap.ratio) { cap = q; best = t; } }
  let ratioPM = cap.ratio, ok = true; const fail = (t: string) => { ok = false; notes.push(t); }, S = shear!;
  if (unstable) { best = unstable; ratioPM = 99; fail('Pu is more than 0.75 Pc: the column buckles in the nonsway magnification (Section 6.6.4.5.2). Enlarge it or shorten its unsupported length.'); best = { ...best, My: best.My0, Mz: best.Mz0 }; }
  const { Ast } = axialLimits(s), rho = Ast / grossArea(s);
  if (rho < 0.01 - 1e-9 || rho > 0.08 + 1e-9) fail(`The longitudinal steel is ${(100 * rho).toFixed(2)} % of the section; Section 10.6.1.1 requires 1 % to 8 %.`);
  if (S.y.needsMin || S.z.needsMin) fail('Minimum shear reinforcement is required (Section 10.6.2).');
  for (const [q, V] of [[S.y, S.Vy], [S.z, S.Vz]] as [ShearCheck, number][]) if (V > 0.75 * (q.Vc + q.VsMax)) fail('The section is too small for the shear (Section 22.5.1.2).');
  if (ignored) notes.push(`The column is slender (klu/r = ${ignored.toFixed(0)}) and the forces are from a linear analysis, but Magnify is off, so slenderness is not included. Turn it on for nonsway frames, or use a second-order analysis.`), ok = false;
  if (linear && r.magnify) notes.push('Moments magnified as for a nonsway frame (Section 6.6.4). For a sway frame use a second-order analysis with reduced stiffness.');
  const ratio = Math.max(ratioPM, S.ratio), pm = ratioPM >= S.ratio; if (ratio > 1) ok = false;
  return { kind: 'column', id: p.id, no: p.no, els: p.els.map(q => q.e), length: p.L, ratio, ok, governs: pm ? (cap.capped ? 'axial compression (φPn,max)' : 'axial force and bending') : 'shear', combo: pm ? cases[best.c].name : S.combo, x: pm ? best.x : S.x, size: s.shape === 'circle' ? `Ø ${(s.h * 25.4).toFixed(0)} mm` : `${(s.b * 25.4).toFixed(0)} × ${(s.h * 25.4).toFixed(0)} mm`, section: s, Pu: best.P, Muy: best.My, Muz: best.Mz, My0: best.My0, Mz0: best.Mz0, slender: best.sl, ratioPM, rho, shear: S, notes };
}
export function concreteDesign(result: FEResult, opt: ConcreteOptions, cancelled: () => boolean = () => false): ConcreteDesign {
  refusePartial(result);
  const m = result.model, cases = designCases(result), rows: ConcreteRow[] = [], skipped = new Set<string>(), util = new Array<number>(m.beams.length).fill(0), messages: string[] = [], quick = new Map<string, ReturnType<typeof strengthSurface>>();
  if (!opt.rebar.length) throw new Error('Connect the reinforcement: Beam Reinforcement for beams and Column Reinforcement for columns.');
  for (const p of physicalMembers(m)) {
    if (cancelled()) throw new Error('Cancelled');
    const r = rebarOf(opt.rebar, p.id); if (!r || p.type !== 'beam' || shapeOf(m.sections[p.sec])) { skipped.add(p.id); continue; }
    const sts = cases.map(c => stations(m, c, p, opt.stations ?? 20)), q = r.kind === 'beam' ? beamRow(m, p, r, cases, sts) : columnRow(m, p, r, cases, sts, result.kind, quick);
    rows.push(q); for (const e of p.els) util[e.e] = q.ratio;
  }
  if (!rows.length) throw new Error('No concrete member has reinforcement. Give the element IDs of the beams and columns in the reinforcement components, or leave the IDs empty for all.');
  if (skipped.size) messages.push(`Not checked (no reinforcement given, or not concrete frame members): ${[...skipped].join(', ')}.`);
  if (result.kind === 'second-order') messages.push('Second-order analysis for concrete needs reduced stiffnesses (0.70 Ig for columns and 0.35 Ig for beams, Table 6.6.3.1.1(a)). Set them with Stiffness Modifiers on the model.');
  return { k: 'concrete-design', rows, skipped: [...skipped], util, messages };
}
