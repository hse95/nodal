/**
 * One-way shear of a reinforced or prestressed section of any shape by ACI 318-19. Pounds and inches; axes and signs as in column.ts.
 *
 *   Table 22.5.5.1   Av >= Av,min:  Vc = max[2 λ √f′c, 8 λ ρw^(1/3) √f′c] bw d + Nu/(6 Ag) bw d        (a), (b)
 *                    Av <  Av,min:  Vc = [8 λs λ ρw^(1/3) √f′c + Nu/(6 Ag)] bw d,  λs = √(2/(1 + d/10)) <= 1   (c)
 *                    Nu/(6 Ag) <= 0.05 f′c,  0 <= Vc <= 5 λ √f′c bw d
 *   Table 22.5.6.2   Aps fse >= 0.4 (Aps fpu + As fy):  Vc = (0.6 λ √f′c + 700 Vu dp/Mu) bw d,  Vu dp/Mu <= 1,  between 2 and 5 λ √f′c bw d
 *   22.5.6.3         Vci = 0.6 λ √f′c bw dp + Vd + Vi Mcre/Mmax,  at least 1.7 λ √f′c bw d (2.0 with the prestress of Table 22.5.6.2)
 *                    Vcw = (3.5 λ √f′c + 0.3 fpc) bw dp + Vp,  Mcre = (I/yt)(6 λ √f′c + fpe − fd)
 *   22.5.8.5.3       Vs = Av fyt d/s,  Vu <= φ (Vc + 8 √f′c bw d)  (22.5.1.2),  φ = 0.75
 *
 * Depth: to the centroid of the steel in the half of the depth in tension; not less than 0.8 h with prestress; 0.8 D for round sections
 * (22.5.2). ρw counts the bars more than two thirds of the depth from the compressed face (R22.5.5.1).
 */
import { axialLimits, Bar, reach } from './column';
import { barSize, chords, crackingMoment, length, NUM, polygonOf, RCSection, widthAt } from './section';

const PHI = 0.75;
export interface Stirrups { /** Diameter and area of one leg [in, in²], legs across the shear, spacing [in]. */ d: number; Ab: number; legs: number; s: number }
/** "#4 2 legs at 8 in", "Ø10 mm 4 legs at 150 mm" or "area 0.2 2 legs at 8"; empty or "none": no stirrups. `f`, `fa`: inches and in² per unit of the project. */
export function readStirrups(t: string | null | undefined, f: number, fa: number): Stirrups | null {
  const line = String(t ?? '').trim(); if (!line || /^(none|no|0|-)$/i.test(line)) return null;
  const m = new RegExp(`^(.+?)[\\s,x×]+(\\d+)\\s*-?\\s*legs?[\\s,]*(?:at|@)\\s*${NUM}$`, 'i').exec(line); if (!m) throw new Error(`"${line}" is not understood. Write the stirrups as size, legs and spacing, for example "#4 2 legs at 8 in" or "Ø10 mm 4 legs at 150 mm", or leave it empty for none.`);
  const [d, Ab] = barSize(m[1].trim(), f, fa), legs = Number(m[2]), s = length(m[3], m[4], f); if (legs < 1 || legs > 40) throw new Error(`"${line}": the number of legs across the shear must lie between 1 and 40`); if (!(s >= 1)) throw new Error(`"${line}": the spacing is ${(s * 25.4).toPrecision(3)} mm. Check the units.`); if (d > 1.01) throw new Error(`"${line}": stirrups are bars up to #8. Check the units.`); return { d, Ab, legs, s };
}
export interface ShearInput {
  /** Side in compression under Mu (angle as in section.ts). */ want: number; /** Factored shear, the moment that occurs with it (null = not given), and the axial force, compression positive. */ Vu: number; Mu: number | null; Nu: number;
  stirrups: Stirrups | null; fyt: number; /** Web width (0 = smallest). */ bw: number; /** 0 beam, 1 one-way slab, footing or wall, 2 column: where minimum stirrups are required. */ member: 0 | 1 | 2;
  /** Prestressed: Vci and Vcw in place of Table 22.5.6.2; shear and moment of the unfactored dead load, vertical part of the prestress; distance from the end of the strands (null = beyond the transfer length). */ detailed: boolean; Vd: number; Md: number; Vp: number; x: number | null;
}
export interface SectionShear {
  round: null | { D: number; t: number | null }; H: number; bw: number; d: number; /** Depth of the steel before the minimum of 0.8 h. */ dSteel: number; As: number; rhoW: number; AsW: number; low: number;
  prestressed: boolean; method: 'table' | 'approximate' | 'detailed'; Aps: number; dp: number; fse: number; /** Share of the prestress that is transferred, transfer length. */ share: number; lt: number; /** Aps fse over Aps fpu + As fy. */ level: number;
  root: number; rootLimited: boolean; lambdaS: number; axial: number; axialLimited: boolean; hasMin: boolean; AvMin: number; /** Table 22.5.5.1 as stresses [psi]: (a), (b), (c). */ abc: [number, number, number];
  approx: null | { q: number; v: number; cap: number }; detail: null | { Mcre: number; fpe: number; fd: number; S: number; Vi: number; Mmax: number; Vci: number; VciMin: number; kMin: number; fpc: number; web: boolean; Vcw: number; dv: number };
  Vc: number; VcMax: number; Av: number; Vs: number; VsFull: number; VsMax: number; VsReq: number; phiVn: number; phiVmax: number; ratio: number;
  /** Rule for the minimum stirrups: threshold and whether Vu is above it. */ rule: string; threshold: number; needsMin: boolean; needs: boolean; /** Largest spacing by 9.7.6.2.2, required Av/s [in²/in], and the largest spacing for the given legs (null: no stirrups needed, or none fit). */ sMax: number; AvSReq: number; sReq: number | null;
  ok: boolean; fails: string[]; notes: string[];
}
/** Round sections by 22.5.2.2: solid, or a ring of constant thickness. */
export function roundOf(s: RCSection): SectionShear['round'] {
  const r = s.col.rings!, o = r[0]; if (Array.isArray(o)) return null; if (r.length === 1) return { D: 2 * o.r, t: null }; const i = r[1]; return r.length === 2 && !Array.isArray(i) && Math.hypot(i.y - o.y, i.z - o.z) < 1e-6 * o.r ? { D: 2 * o.r, t: o.r - i.r } : null;
}
/** Smallest width of the concrete between 10 % of the depth and the steel in tension. Several webs count together. */
export function webWidth(s: RCSection, want: number, to: number): { bw: number; parts: number } {
  const top = reach(s.col, want), H = top + reach(s.col, want + Math.PI), a = 0.1 * H, rings = s.col.rings!; let bw = Infinity; for (let i = 0; i <= 400; i++) bw = Math.min(bw, widthAt(rings, want, top - a - (Math.max(to, 0.6 * H) - a) * (0.0005 + 0.999 * i / 400))); return { bw, parts: Math.max(1, chords(rings, want, top - 0.55 * H).length) };
}
export function sectionShear(s: RCSection, o: ShearInput): SectionShear {
  const c = s.col, { want } = o, top = reach(c, want), H = top + reach(c, want + Math.PI), deep = (b: Bar) => top - b.y * Math.cos(want) - b.z * Math.sin(want), notes: string[] = [], fails: string[] = [], need = (ok: boolean, why: string) => { if (!ok) throw new Error(why); };
  need(o.fyt >= 30000 && o.fyt <= 100500, 'The yield strength of the stirrups is outside 30 to 100 ksi (207 to 690 MPa). Check the units.'); need(o.bw >= 0, 'The web width cannot be negative'); need([0, 1, 2].includes(o.member), 'Member must be 0 (beam), 1 (one-way slab) or 2 (column)'); need(o.x === null || o.x >= 0, 'The distance from the end cannot be negative');
  const Vu = Math.abs(o.Vu), Mu = o.Mu === null ? null : Math.abs(o.Mu), round = roundOf(s), bars = s.bars.filter(b => deep(b) > H / 2), strands = s.strands.filter(b => deep(b) > H / 2), sum = (l: Bar[]) => l.reduce((t, b) => t + b.A, 0), As = sum(bars), Aps = sum(strands), prestressed = Aps > 0;
  if (s.strands.length && !prestressed) notes.push('The strands lie in the compressed half of the depth: the section counts as not prestressed for this direction.');
  need(As + Aps > 0, 'There is no steel in the half of the depth in tension, so the section has no shear strength by 22.5. Check Direction, or add bars there.');
  // 22.5.2: effective depth and width.
  const dSteel = [...bars, ...strands].reduce((t, b) => t + b.A * deep(b), 0) / (As + Aps), d = round ? 0.8 * H : prestressed ? Math.max(dSteel, 0.8 * H) : dSteel, dp = prestressed ? strands.reduce((t, b) => t + b.A * deep(b), 0) / Aps : 0, web = webWidth(s, want, dSteel), own = round ? (round.t === null ? round.D : 2 * round.t) : web.bw, bw = o.bw > 0 ? o.bw : own; need(bw > 0, 'No web was found between the compressed concrete and the steel in tension. Give Web Width.');
  if (o.bw > own * 1.001) notes.push(`The given web width is more than the smallest width of the section, ${own.toPrecision(3)} in (${(own * 25.4).toPrecision(3)} mm): the result is on the unsafe side unless the section is wider there.`);
  const wl = o.stirrups, Av = wl ? wl.legs * wl.Ab : 0, fyt = Math.min(o.fyt, 60000), lam = s.lambda, root0 = Math.sqrt(c.fc), Ag = s.g.A, low = 2 / 3 * H, AsW = sum(s.bars.filter(b => deep(b) > low - 1e-9 * H)), rhoW = AsW / (bw * d);
  if (round && wl && wl.legs > 2) notes.push('Round hoops and spirals count with two legs (22.5.8.5.6). More legs are only right for additional ties across the section.');
  // Prestress at this section: it grows over the transfer length of 50 strand diameters (22.5.7.1).
  const lt = prestressed && !s.unbonded ? 50 * Math.max(...strands.map(b => b.d)) : 0, share = lt > 0 && o.x !== null ? Math.min(1, o.x / lt) : 1, fse = s.fse * share, level = prestressed ? Aps * fse / (Aps * s.fpu + As * c.fy) : 0;
  if (prestressed) { need(s.fse > 0, 'The effective stress of the strands is not known. Give it in Reinforced Section, or take the section from Prestressed Beam.'); need(o.Nu >= 0, 'Axial tension on a prestressed section is not covered here.'); need(Mu !== null, 'A prestressed section needs Mu, the factored moment that occurs together with Vu: the shear strength depends on it.'); if (o.Nu > 0) notes.push('The axial compression is left out for a prestressed section, which is on the safe side.'); if (lt > 0 && o.x === null) notes.push(`End Distance is not given: the full prestress is used, which is right only farther than ${lt.toPrecision(3)} in (${(lt * 25.4).toPrecision(3)} mm) from the end of the strands (22.5.7).`); }
  // Minimum stirrups, 9.6.3.4: Av,min/s.
  const plain = Math.max(0.75 * root0, 50) * bw / fyt, AvMinS = prestressed && level >= 0.4 ? Math.min(plain, Aps * s.fpu / (80 * fyt * d) * Math.sqrt(d / bw)) : plain, lim = prestressed ? 0.75 * H : d / 2, sLoose = Math.min(lim, 24), areaOk = !!wl && Av >= 0.999 * AvMinS * wl.s, hasMin = areaOk && wl!.s <= sLoose * 1.001;
  const column = o.member === 2 || (o.member === 0 && o.Nu >= 0.1 * c.fc * Ag), lambdaS = Math.min(1, Math.sqrt(2 / (1 + d / 10))), axial0 = prestressed ? 0 : o.Nu / (6 * Ag), axial = Math.min(axial0, 0.05 * c.fc);
  /** Vc with or without the minimum stirrups. */
  const concrete = (min: boolean) => {
    const rootLimited = root0 > 100 && !(min && o.member === 0), root = rootLimited ? 100 : root0, abc: [number, number, number] = [2 * lam * root + axial, 8 * lam * Math.cbrt(rhoW) * root + axial, 8 * lambdaS * lam * Math.cbrt(rhoW) * root + axial], VcMax = 5 * lam * root * bw * d; let Vc = 0, approx: SectionShear['approx'] = null, detail: SectionShear['detail'] = null, method: SectionShear['method'] = 'table';
    const details = () => {
      const q = crackingMoment(s, want), dv = Math.max(dp, 0.8 * H), fpe = q.fpe * share, Vd = Math.abs(o.Vd), Md = Math.abs(o.Md); need(Vd <= Vu * (1 + 1e-9) && Md <= Mu! * (1 + 1e-9), 'The dead load shear and moment (Vd, Md) cannot be more than the factored ones (Vu, Mu), which contain them');
      need(Math.abs(s.g.Iyz) < 1e-3 * (s.g.Iy + s.g.Iz), 'Vci and Vcw need a section that is symmetric about the plane of bending'); const S = q.S, fd = Md / S, Mcre = Math.max(0, S * (6 * lam * root + fpe - fd)), Vi = Vu - Vd, Mmax = Mu! - Md, kMin = level >= 0.4 ? 2 : 1.7, VciMin = kMin * lam * root * bw * d, Vci = Mmax > 1e-9 * Mu! && Mmax > 0 ? Math.max(0.6 * lam * root * bw * dv + Vd + Vi * Mcre / Mmax, VciMin) : Infinity;
      // fpc at the centroid, or where the web meets the flange if the centroid lies in the flange.
      const P = Aps * fse, rings = c.rings!; let fpc = P / Ag, inFlange = false; if (!round && widthAt(rings, want, 0) > 1.25 * own) { const all = s.strands.reduce((t, b) => t + b.A * b.fse * share, 0), e = s.strands.reduce((t, b) => t + b.A * b.fse * share * (b.y * Math.cos(want) + b.z * Math.sin(want)), 0), I = S * reach(c, want + Math.PI); for (const g of [-1, 1]) for (let i = 1; i <= 400; i++) { const t = g * i * H / 400; if (t > top || t < top - H) break; if (widthAt(rings, want, t) <= 1.1 * own) { const f = all / Ag + e * t / I; if (f < fpc) { fpc = Math.max(0, f); inFlange = true; } break; } } }
      const Vcw = (3.5 * lam * root + 0.3 * fpc) * bw * dv + Math.max(0, o.Vp) * share; return { Mcre, fpe, fd, S, Vi, Mmax, Vci, VciMin, kMin, fpc, web: inFlange, Vcw, dv };
    };
    if (!prestressed) Vc = Math.max(0, Math.min((min ? Math.max(abc[0], abc[1]) : abc[2]) * bw * d, VcMax));
    else if (o.detailed || level < 0.4) { method = 'detailed'; detail = details(); Vc = Math.min(detail.Vci, detail.Vcw); }
    else { method = 'approximate'; const q = Math.min(1, Mu! > 0 ? Vu * dp / Mu! : 1), v = (0.6 * lam * root + 700 * q) * bw * d; Vc = Math.max(2 * lam * root * bw * d, Math.min(v, VcMax)); approx = { q, v, cap: Infinity }; if (share < 1) { approx.cap = details().Vcw; Vc = Math.min(Vc, approx.cap); } }
    return { root, rootLimited, abc, VcMax, Vc, approx, detail, method };
  };
  if (prestressed && !o.detailed && level < 0.4) notes.push(`Aps fse is ${level.toFixed(2)} of Aps fpu + As fy, less than the 0.40 that Table 22.5.6.2 needs: Vci and Vcw of 22.5.6.3 are used.`);
  if (prestressed && (o.detailed || level < 0.4) && Mu! > 0 && o.Md === 0 && o.Vd === 0) notes.push('Vd and Md are zero: Vci uses Vu Mcr/Mu with all loads in Vu and Mu, which is for sections that are not composite (R22.5.6.3.1).');
  const q = concrete(hasMin), bare = concrete(false), stir = concrete(true), VsMax = 8 * q.root * bw * d;
  const VsFull = wl ? Av * fyt * d / wl.s : 0, far = !!wl && wl.s > Math.max(d, prestressed ? 0.75 * H : 0), Vs = far ? 0 : Math.min(VsFull, VsMax), phiVn = PHI * (q.Vc + Vs), phiVmax = PHI * (q.Vc + VsMax);
  // Where minimum stirrups are required: 9.6.3.1, 9.6.3.2, 7.6.3.1, 10.6.2.1.
  const [rule, threshold] = column ? ['10.6.2.1: Vu above 0.5φVc', 0.5 * PHI * bare.Vc] : o.member === 1 ? ['7.6.3.1: Vu above φVc', PHI * bare.Vc] : prestressed ? ['9.6.3.2: Vu above 0.5φVc', 0.5 * PHI * bare.Vc] : H <= 10 * 1.0001 ? ['Table 9.6.3.1, depth of at most 10 in. (250 mm): Vu above φVc', PHI * bare.Vc] : ['9.6.3.1: Vu above φλ√f′c bw d', PHI * lam * bare.root * bw * d];
  const needsMin = Vu > threshold * (1 + 1e-9), needs = needsMin || Vu > PHI * bare.Vc * (1 + 1e-9);
  // Required stirrups and their largest spacing, 22.5.8.5.3, 9.6.3.4 and Table 9.7.6.2.2.
  const given = stir, spacing = (Vr: number, root: number) => { const tight = Vr > 4 * root * bw * d * (1 + 1e-9); return Math.min(tight ? lim / 2 : lim, tight ? 12 : 24); }, VsReq = Math.max(0, Vu / PHI - given.Vc), sMax = spacing(VsReq, given.root), small = VsReq > 8 * given.root * bw * d * (1 + 1e-9), AvSReq = needs ? Math.max(VsReq / (fyt * d), AvMinS) : 0, sReq = needs && wl && !small ? Math.min(Av / AvSReq, sMax) : null, ratio = Vu > 0 ? (phiVn > 0 ? Vu / phiVn : Infinity) : 0;
  if (small) fails.push('The section is too small for this shear: even with the most stirrups that 22.5.1.2 allows, Vu is more than φ(Vc + 8√f′c bw d).'); else if (ratio > 1 + 1e-9) fails.push(wl ? 'The stirrups are not enough for this shear.' : 'The concrete alone cannot carry this shear: stirrups are required.');
  if (needsMin && ratio <= 1 + 1e-9 && !areaOk) fails.push(wl ? `The stirrups are less than the minimum of ${column ? '10.6.2.2' : o.member === 1 ? '7.6.3.3' : '9.6.3.4'}.` : `Minimum stirrups are required (${rule.split(':')[0]}).`);
  if (wl && needs && wl.s > sMax * 1.001) fails.push(`The spacing of the stirrups is more than the ${sMax.toPrecision(3)} in (${(sMax * 25.4).toPrecision(3)} mm) of Table 9.7.6.2.2${far ? ', so large that a crack can pass between them: they count as nothing' : ''}.`);
  if (wl && !needs && !hasMin && !round) notes.push('The stirrups are less than the minimum or too far apart, so the concrete counts as without stirrups.');
  if (wl && needs && !round && wl.legs > 0) { const n = Math.max(1, wl.legs / web.parts), gap = n > 1 ? (bw / web.parts - 3 - wl.d) / (n - 1) : 0, across = Math.min(prestressed ? 1.5 * H : d, 24) * (VsReq > 4 * given.root * bw * d ? 0.5 : 1); if (gap > across * 1.001) (column ? notes : fails).push(`With 1.5 in (40 mm) of cover the legs are ${gap.toPrecision(3)} in (${(gap * 25.4).toPrecision(3)} mm) apart across the width; Table 9.7.6.2.2${column ? ', for beams,' : ''} allows ${across.toPrecision(3)} in (${(across * 25.4).toPrecision(3)} mm). Use more legs.`); }
  { const lim = axialLimits(c); if (o.Nu > lim.phiPmax * 1.001 || -o.Nu > lim.phiPt * 1.001) fails.push('The axial force alone is more than the section can carry (22.4), so the shear strength means nothing.'); }
  if (wl && Vs < VsFull && !far) notes.push('The stirrups are more than counts: Vs is limited to 8√f′c bw d (22.5.1.2).');
  return { round, H, bw, d, dSteel, As, rhoW, AsW, low, prestressed, method: q.method, Aps, dp, fse, share, lt, level, root: q.root, rootLimited: q.rootLimited, lambdaS, axial, axialLimited: axial0 > axial, hasMin, AvMin: AvMinS, abc: q.abc, approx: q.approx, detail: q.detail, Vc: q.Vc, VcMax: q.VcMax, Av, Vs, VsFull, VsMax, VsReq, phiVn, phiVmax, ratio, rule, threshold, needsMin, needs, sMax, AvSReq, sReq, ok: !fails.length, fails, notes };
}
/** Perimeter of the outline, for torsion and for the volume over surface. */
export const perimeterOf = (s: RCSection): number => { const o = s.col.rings![0]; if (!Array.isArray(o)) return 2 * Math.PI * o.r; return polygonOf(o).reduce((t, a, i, p) => { const b = p[(i + 1) % p.length]; return t + Math.hypot(b[0] - a[0], b[1] - a[1]); }, 0); };
