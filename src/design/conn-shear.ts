/**
 * Shear connections of beams by AISC 360-22 (or 360-16), Section J4, and Parts 9 and 10 of the AISC Manual: single plates (shear tabs),
 * conventional and extended, double angles, and the coped end of the beam. Kips, inches, ksi.
 *
 *   J4-1 to J4-5   yielding 0.9 Fy Ag, rupture 0.75 Fu Ae, shear 1.0 x 0.6 Fy Agv and 0.75 x 0.6 Fu Anv, block shear
 *                  Rn = min(0.6 Fu Anv, 0.6 Fy Agv) + Ubs Fu Ant
 *   Extended plate: Mmax = (Fnv/0.90) Ab C′, tmax = 6 Mmax/(Fy L²);  (Vr/Vc)² + (Mr/Mc)² <= 1;  lateral-torsional buckling by F11 with Cb = 1.84
 *   Coped top flange (Dowswell, Engineering Journal 55(1), 2018; Part 9 of the 15th edition):
 *                  λ = ho/tw, λp = 0.475 √(k1 E/Fy), k1 = f k >= 1.61,  f = 2 c/d or 1 + c/d <= 3,  k = 2.2 (ho/c)^1.65 or 2.2 ho/c
 *                  Mn = Mp;  Mp − (Mp − My)(λ/λp − 1);  0.903 E k1/λ² S
 */
import { apart, Bolt, boltCenter, boltShear, bearing, clearDistance, holeDamage, HoleShape, holeShape, Holes, longPattern, longText, minEdge, P2, Ply, editionRef } from './conn-bolts';
import { filletStrength, maxFillet, minFillet } from './conn-welds';
import { avail, availText, Limit, limit, Line, need, open } from './limits';
import { Edition, E_STEEL, Method, shear as webShear } from './aisc360';
import type { SteelShape } from './shapes';

export interface Area { Agv: number; Anv: number; Ant: number; Ubs: number }
export const blockShear = (Fy: number, Fu: number, a: Area): number => Math.min(0.6 * Fu * a.Anv, 0.6 * Fy * a.Agv) + a.Ubs * Fu * a.Ant;
export function blockLimit(name: string, V: number, Fy: number, Fu: number, a: Area, m: Method, kind: 'F' = 'F'): Limit {
  const Rn = blockShear(Fy, Fu, a), R = avail(m, Rn, 0.75, 2); return limit(name, 'J4.3', kind, V, R, [f => `$A_{gv}$ = ${f.A(a.Agv)}, $A_{nv}$ = ${f.A(a.Anv)}, $A_{nt}$ = ${f.A(a.Ant)}, $U_{bs}$ = ${a.Ubs}`, f => `$R_n = 0.60F_uA_{nv} + U_{bs}F_uA_{nt} \\le 0.60F_yA_{gv} + U_{bs}F_uA_{nt}$ = min(${f.F(0.6 * Fu * a.Anv)}, ${f.F(0.6 * Fy * a.Agv)}) + ${f.F(a.Ubs * Fu * a.Ant)} = ${f.F(Rn)}  (J4-5)`, f => availText(m, 'R_n', f.F(Rn), 0.75, 2, f.F(R))]);
}
export function shearYield(name: string, V: number, Fy: number, Agv: number, m: Method): Limit { const Rn = 0.6 * Fy * Agv, R = avail(m, Rn, 1, 1.5); return limit(name, 'J4.2(a)', 'F', V, R, [f => `$R_n = 0.60F_yA_{gv}$ = 0.60 × ${f.s(Fy)} × ${f.A(Agv)} = ${f.F(Rn)}  (J4-3)`, f => availText(m, 'R_n', f.F(Rn), 1, 1.5, f.F(R))]); }
export function shearRupture(name: string, V: number, Fu: number, Anv: number, m: Method): Limit { const Rn = 0.6 * Fu * Math.max(0, Anv), R = avail(m, Rn, 0.75, 2); return limit(name, 'J4.2(b)', 'F', V, R, [f => `$R_n = 0.60F_uA_{nv}$ = 0.60 × ${f.s(Fu)} × ${f.A(Anv)} = ${f.F(Rn)}  (J4-4)`, f => availText(m, 'R_n', f.F(Rn), 0.75, 2, f.F(R))]); }
export function tensionYield(name: string, T: number, Fy: number, Ag: number, m: Method): Limit { const Rn = Fy * Ag, R = avail(m, Rn, 0.9, 1.67); return limit(name, 'J4.1(a)', 'F', T, R, [f => `$R_n = F_yA_g$ = ${f.s(Fy)} × ${f.A(Ag)} = ${f.F(Rn)}  (J4-1)`, f => availText(m, 'R_n', f.F(Rn), 0.9, 1.67, f.F(R))]); }
export function tensionRupture(name: string, T: number, Fu: number, Ae: number, m: Method): Limit { const Rn = Fu * Ae, R = avail(m, Rn, 0.75, 2); return limit(name, 'J4.1(b)', 'F', T, R, [f => `$R_n = F_uA_e$ = ${f.s(Fu)} × ${f.A(Ae)} = ${f.F(Rn)}  (J4-2)`, f => availText(m, 'R_n', f.F(Rn), 0.75, 2, f.F(R))]); }
/** Compression of a plate by J4.4: Fy up to Lc/r = 25, Section E3 above. */
export function plateCompression(name: string, C: number, Fy: number, Ag: number, t: number, Lc: number, m: Method, how = ''): Limit {
  const r = t / Math.sqrt(12), s = Lc / r, Fe = Math.PI ** 2 * E_STEEL / s ** 2, Fcr = s <= 25 ? Fy : Fy / Fe <= 2.25 ? 0.658 ** (Fy / Fe) * Fy : 0.877 * Fe, Rn = Fcr * Ag, R = avail(m, Rn, 0.9, 1.67);
  return limit(name, 'J4.4', 'F', C, R, [f => `${how}$L_c/r$ = ${f.d(Lc)} / (${f.d(t)}/√12) = ${f.n(s)}: ${s <= 25 ? 'at most 25, so $F_{cr} = F_y$  (J4-6)' : `$F_e$ = ${f.s(Fe)}, $F_{cr}$ = ${f.s(Fcr)}  (E3)`}`, f => `$P_n = F_{cr}A_g$ = ${f.s(Fcr)} × ${f.A(Ag)} = ${f.F(Rn)}`, f => availText(m, 'P_n', f.F(Rn), 0.9, 1.67, f.F(R))]);
}

// ---- forces on the bolts ------------------------------------------------------------------------------------------------------
export interface BoltForces { f: P2[]; /** Effective number of bolts C. */ C: number; e: number }
/** Bearing and tearout of every bolt under its own force, for the worst bolt; `sign` turns the forces for the part on the other side. */
export function bearingLimit(name: string, b: Bolt, pts: P2[], f: P2[], sign: 1 | -1, p: Ply, h: HoleShape, m: Method, ed: Edition, deform = true): Limit {
  let worst = { r: -1, i: 0, lc: 0, to: 'edge', F: 0, R: 0, q: null as ReturnType<typeof bearing> | null };
  f.forEach((v, i) => { const F = Math.hypot(v.x, v.y); if (F < 1e-9) return; const ux = sign * v.x / F, uy = sign * v.y / F, c = clearDistance(pts, i, ux, uy, p, h), q = bearing(b, c.lc, p, h, ux, uy, deform), R = avail(m, q.Rn, 0.75, 2), r = R > 0 ? F / R : Infinity; if (r > worst.r * (1 + 1e-9)) worst = { r, i, lc: c.lc, to: c.to, F, R, q }; });
  const q = worst.q; if (!q) return limit(name, editionRef(ed, 'J3.10', 'J3.11'), 'F', 0, NaN, ['No force'].map(t => () => t), { ratio: 0 });
  return limit(name, editionRef(ed, 'J3.10', 'J3.11'), 'F', worst.F, worst.R, [
    g => `The bolt with the largest ratio carries ${g.F(worst.F)}; in the direction of its force the clear distance to the ${worst.to === 'hole' ? 'next hole' : 'edge'} is $l_c$ = ${Number.isFinite(worst.lc) ? g.d(worst.lc) : 'large'}`,
    g => `Bearing $${q.cb}dtF_u$ = ${g.F(q.bear)}${Number.isFinite(q.tear) ? `; tearout $${q.ct}l_ctF_u$ = ${g.F(q.tear)}` : ''}, with $d$ = ${g.d(b.d)}, $t$ = ${g.d(p.t)}, $F_u$ = ${g.s(p.Fu)}: $R_n$ = ${g.F(q.Rn)}  (J3-6)`, g => availText(m, 'R_n', g.F(q.Rn), 0.75, 2, g.F(worst.R))]);
}
/** Bolts in shear through the coefficient C. */
export function boltShearLimit(name: string, b: Bolt, P: number, C: number, planes: number, m: Method, ed: Edition, how: Line[]): Limit {
  const rn = boltShear(b, planes), r = avail(m, rn, 0.75, 2); return limit(name, editionRef(ed, 'J3.6', 'J3.7'), 'F', P, C * r, [...how, ...(b.long ? [longText(b)] : []), f => `One bolt: $r_n = F_{nv}A_b$ = ${f.s(b.Fnv)} × ${f.A(b.Ab)}${planes > 1 ? ` × ${planes} planes` : ''} = ${f.F(rn)}; ${availText(m, 'r_n', f.F(rn), 0.75, 2, f.F(r))}  (J3-1)`, f => `Group: $C$ × ${f.F(r)} = ${f.n(C)} × ${f.F(r)} = ${f.F(C * r)}`]);
}

/** One side of a joint: the parts that a force along (ux, uy) pulls on, `share` of the force of a bolt in each (two angles: 1/2), and the direction in which the bolts push this part. */
export interface Side { part: Ply; h: HoleShape; sign: 1 | -1; share: number }
/** A joint with the force through the center of its bolts: every bolt counts with the least of its shear and the bearing and tearout of all parts, and the joint with the sum (user note of J3.7). */
export function jointLimit(name: string, b: Bolt, pts: P2[], P: number, u: P2, planes: number, parts: Side[], m: Method, ed: Edition): Limit {
  const rn = boltShear(b, planes), each = pts.map((_, i) => parts.reduce((a, s) => { const c = clearDistance(pts, i, s.sign * u.x, s.sign * u.y, s.part, s.h), R = bearing(b, c.lc, s.part, s.h, u.x, u.y, true).Rn / s.share; return R < a.R ? { R, why: s.part.name } : a; }, { R: rn, why: 'shear' })), Rn = each.reduce((t, q) => t + q.R, 0), R = avail(m, Rn, 0.75, 2), kinds = [...new Set(each.map(q => q.why))].map(w => { const l = each.filter(q => q.why === w), lo = Math.min(...l.map(q => q.R)), hi = Math.max(...l.map(q => q.R)); return { w, n: l.length, lo, hi }; });
  return limit(name, editionRef(ed, 'J3.6, J3.10', 'J3.7, J3.11'), 'F', P, R, [() => 'Every bolt counts with the least of its strengths in shear, bearing and tearout, and the joint with their sum (user note of J3.7)', f => `${kinds.map(q => `${q.n} ${q.n === 1 ? 'bolt' : 'bolts'} by ${q.w === 'shear' ? 'shear' : `bearing or tearout of the ${q.w}`}: ${f.F(q.lo)}${q.hi > q.lo * (1 + 1e-9) ? ` to ${f.F(q.hi)}` : ''}`).join('; ')}; together $R_n$ = ${f.F(Rn)}`, f => availText(m, 'R_n', f.F(Rn), 0.75, 2, f.F(R))]);
}
/** The row of the weakest bolt, shown beside the sum. */
export const aside = (l: Limit): Limit => ({ ...l, info: true });

// ---- the coped end of a beam ---------------------------------------------------------------------------------------------------
export interface Cope { /** Length of the cope along the beam and its depth, at the top and at the bottom [in]. */ c: number; top: number; bottom: number }
/** Tee that is left when the top flange is cut away (no fillets): plastic and elastic modulus to the cut edge. */
export function copedSection(s: SteelShape, top: number): { ho: number; Z: number; S: number } {
  const ho = s.d - top, hw = ho - s.tf, Af = s.bf * s.tf, Aw = hw * s.tw, A = Af + Aw, y = (Af * s.tf / 2 + Aw * (s.tf + hw / 2)) / A, I = s.bf * s.tf ** 3 / 12 + Af * (y - s.tf / 2) ** 2 + s.tw * hw ** 3 / 12 + Aw * (s.tf + hw / 2 - y) ** 2, half = A / 2;
  const yp = half <= Af ? half / s.bf : s.tf + (half - Af) / s.tw, Z = yp <= s.tf ? s.bf * yp ** 2 / 2 + s.bf * (s.tf - yp) ** 2 / 2 + Aw * (s.tf + hw / 2 - yp) : Af * (yp - s.tf / 2) + s.tw * (yp - s.tf) ** 2 / 2 + s.tw * (ho - yp) ** 2 / 2; return { ho, Z, S: I / (ho - y) };
}
/** Bending strength of a rectangular plate of depth d and thickness t about its strong axis, unbraced over Lb (F11). */
export function plateFlexure(t: number, d: number, Lb: number, Cb: number, Fy: number): { Mn: number; Mp: number; x: number; ltb: string } {
  const S = t * d * d / 6, Mp = Fy * t * d * d / 4, My = Fy * S, x = Lb * d / t ** 2, Mn = x <= 0.08 * E_STEEL / Fy ? Mp : x <= 1.9 * E_STEEL / Fy ? Math.min(Mp, Cb * (1.52 - 0.274 * x * Fy / E_STEEL) * My) : Math.min(Mp, 1.9 * E_STEEL * Cb / x * S); return { Mn, Mp, x, ltb: x <= 0.08 * E_STEEL / Fy ? 'F11-1' : x <= 1.9 * E_STEEL / Fy ? 'F11-2 (lateral-torsional buckling)' : 'F11-3 (lateral-torsional buckling)' };
}
export function copeFlexure(s: SteelShape, Fy: number, V: number, cope: Cope, e: number, m: Method): Limit {
  const M = V * e;
  if (cope.bottom > 0) {
    const ho = s.d - cope.top - cope.bottom, Cb = Math.max(1.84, (3 + Math.log(cope.c / s.d)) * (1 - cope.top / s.d)), q = plateFlexure(s.tw, ho, cope.c, Cb, Fy), R = avail(m, q.Mn, 0.9, 1.67);
    return limit('Flexure of the web between the copes', 'F11, Manual Part 9', 'M', M, R, [f => `$M_r = Ve$ = ${f.F(V)} × ${f.d(e)} = ${f.M(M)}; a plate of ${f.d(ho)} × ${f.d(s.tw)}, unbraced over the cope of ${f.d(cope.c)}`, f => `$C_b = [3 + \\ln(L_b/d)](1 - d_{ct}/d) \\ge 1.84$ = ${f.n(Cb)}; $L_bd/t^2$ = ${f.n(q.x)}: $M_n$ = ${f.M(q.Mn)}  (${q.ltb})`, f => availText(m, 'M_n', f.M(q.Mn), 0.9, 1.67, f.M(R))]);
  }
  const { ho, Z, S } = copedSection(s, cope.top), c = cope.c, k = c / ho <= 1 ? 2.2 * (ho / c) ** 1.65 : 2.2 * ho / c, fa = Math.min(3, c / s.d <= 1 ? 2 * c / s.d : 1 + c / s.d), k1 = Math.max(1.61, fa * k), lam = ho / s.tw, lp = 0.475 * Math.sqrt(k1 * E_STEEL / Fy), Mp = Fy * Z, My = Fy * S, Fcr = 0.903 * E_STEEL * k1 / lam ** 2, Mn = lam <= lp ? Mp : lam <= 2 * lp ? Mp - (Mp - My) * (lam / lp - 1) : Math.min(My, Fcr * S), R = avail(m, Mn, 0.9, 1.67);
  return limit('Flexure and local buckling at the cope', 'Manual Part 9', 'M', M, R, [f => `$M_r = Ve$ = ${f.F(V)} × ${f.d(e)} = ${f.M(M)}; tee of depth $h_o$ = ${f.d(ho)}: $Z$ = ${f.Z(Z)}, $S$ = ${f.Z(S)} (without fillets)`, f => `$f$ = ${f.n(fa)}, $k$ = ${f.n(k)}, $k_1 = fk \\ge 1.61$ = ${f.n(k1)}; $\\lambda = h_o/t_w$ = ${f.n(lam)}, $\\lambda_p = 0.475\\sqrt{k_1E/F_y}$ = ${f.n(lp)}`, f => `${lam <= lp ? '$M_n = F_yZ$' : lam <= 2 * lp ? '$M_n = M_p - (M_p - M_y)(\\lambda/\\lambda_p - 1)$' : '$M_n = F_{cr}S$ with $F_{cr} = 0.903Ek_1/\\lambda^2$'} = ${f.M(Mn)}`, f => availText(m, 'M_n', f.M(Mn), 0.9, 1.67, f.M(R))]);
}
export interface BeamEnd { shape: SteelShape; Fy: number; Fu: number; /** From the last bolt line to the end of the web, and from the top bolt to the cut edge of the web when the top is coped. */ Leh: number; Lev: number; cope: Cope | null; /** From the support to the end of the beam. */ setback: number }
/** Does a connection of the length Lp with its bolts at the spacing s stand on the flat part of the web? Without a cope it is centered; with a cope at the top the bolts hang from its edge. */
export function fits(B: BeamEnd, n: number, s: number, lev: number, emin: number, what: string): string[] {
  const d = B.shape.d, k = B.shape.k ?? B.shape.tf, ct = B.cope?.top ?? 0, cb = B.cope?.bottom ?? 0, top = ct > 0 ? d - ct - B.Lev : d / 2 + (n - 1) * s / 2, low = top - (n - 1) * s, inch = (x: number) => `${Number(x.toPrecision(3))} in (${(x * 25.4).toFixed(0)} mm)`, Lp = (n - 1) * s + 2 * lev, out: string[] = [];
  if ((ct === 0 && top + lev > d - k + 0.02) || (cb === 0 && low - lev < k - 0.02)) out.push(`The ${what} of ${inch(Lp)} does not fit on the flat part of the web between the flanges, ${inch(d - Math.max(ct, k) - Math.max(cb, k))}.`);
  if (cb > 0 && low - cb < emin - 1e-6) out.push(`The lowest bolt is ${low <= cb ? 'outside of the web' : `only ${inch(low - cb)} above the edge of the cope at the bottom, less than ${inch(emin)} (Table J3.4)`}.`); if (ct > 0 && ct < k && top + lev > d - ct) out.push(`The ${what} touches the fillet beside the cope.`); return out;
}
/** Web of the beam: yielding, and for a coped end rupture, block shear and bending. */
export function webLimits(V: number, b: Bolt, h: Holes, B: BeamEnd, n: number, m: number, s: number, g: number, bolted: boolean, me: Method, ed: Edition): Limit[] {
  const sh = B.shape, dh = holeShape(b, h, 'x'), cut = B.cope, dv = dh.y + holeDamage(b), dx = dh.x + holeDamage(b); if (!cut) { const r = webShear(sh, { Fy: B.Fy, Lb: 0, Lcx: 0, Lcy: 0, method: me, edition: ed }, 'y'); return [limit('Shear in the beam web', 'G2.1', 'F', V, r.avail, [f => `$V_n = 0.6F_yA_wC_{v1}$ = ${f.F(r.Rn)} with $A_w$ = ${f.d(sh.d)} × ${f.d(sh.tw)}  (G2-1)`, f => availText(me, 'V_n', f.F(r.Rn), r.phi, r.omega, f.F(r.avail))])]; }
  const ho = sh.d - cut.top - cut.bottom, out = [shearYield('Shear yielding of the coped web', V, B.Fy, ho * sh.tw, me)];
  if (bolted) { out.push(shearRupture('Shear rupture of the coped web', V, B.Fu, (ho - n * dv) * sh.tw, me)); if (cut.top > 0) out.push(blockLimit('Block shear of the coped web', V, B.Fy, B.Fu, { Agv: (B.Lev + (n - 1) * s) * sh.tw, Anv: (B.Lev + (n - 1) * s - (n - 0.5) * dv) * sh.tw, Ant: (B.Leh + (m - 1) * g - (m - 0.5) * dx) * sh.tw, Ubs: m > 1 ? 0.5 : 1 }, me)); }
  out.push(copeFlexure(sh, B.Fy, V, cut, B.setback + cut.c, me)); return out;
}

// ---- single plate ------------------------------------------------------------------------------------------------------------------
export interface TabInput {
  V: number; bolt: Bolt; holes: Holes; n: number; m: number; s: number; g: number; /** From the weld to the first line of bolts. */ a: number; t: number; L: number; Fy: number; Fu: number; Lev: number; Leh: number; w: number; FEXX: number;
  beam: BeamEnd; /** Thickness and strength of the supporting element (0 = not checked). */ support: { t: number; Fu: number }; /** 0 = conventional if its limits are kept, 1 = extended. */ config: 0 | 1; method: Method; edition: Edition;
}
export interface TabResult { extended: boolean; e: number; C: number; limits: Limit[]; fails: string[]; notes: string[]; pts: P2[]; why: string }
export function shearTab(o: TabInput): TabResult {
  const { method: me, edition: ed, n, m } = o, b = longPattern(o.bolt, (n - 1) * o.s), fails: string[] = [], notes: string[] = [], tw = o.beam.shape.tw, db = b.d, inch = (x: number) => `${Number(x.toPrecision(3))} in (${(x * 25.4).toFixed(0)} mm)`;
  need(o.beam.shape.kind === 'I' || o.beam.shape.kind === 'BU', 'The beam must be an I-shape.'); need(n >= 2 && n <= 12, 'The number of bolt rows must lie between 2 and 12.'); need(m === 1 || m === 2, 'Columns must be 1 or 2.'); need(o.a > 0 && o.t > 0 && o.s > 0 && o.Lev > 0 && o.Leh > 0, 'Distances and thicknesses must be positive.'); need(o.w > 0, 'The weld size must be positive.');
  const Lp = o.L > 0 ? o.L : (n - 1) * o.s + 2 * o.Lev; need(Math.abs(Lp - (n - 1) * o.s - 2 * o.Lev) < 1e-6 || Lp > (n - 1) * o.s, 'The plate is shorter than the bolt rows.'); const lev = (Lp - (n - 1) * o.s) / 2;
  const slot = o.holes === 'SSL' || o.holes === 'LSL', tmaxConv = n <= 5 ? (slot ? Infinity : db / 2 + 1 / 16) : slot ? db / 2 + 1 / 16 : db / 2 - 1 / 16, why: string[] = [];
  if (o.config === 1) why.push('chosen'); if (m > 1) why.push('two lines of bolts'); if (o.a > 3.5 + 1e-9) why.push('a is more than 3.5 in (89 mm)'); if (o.Leh < 2 * db - 1e-6 || o.beam.Leh < 2 * db - 1e-6) why.push('a horizontal edge distance is less than two bolt diameters'); if (Math.min(o.t, tw) > tmaxConv + 1e-6) why.push(`plate and web are both thicker than ${inch(tmaxConv)}`); if (o.holes === 'OVS' || o.holes === 'LSL') why.push('holes that are neither standard nor short-slotted');
  const extended = why.length > 0, e = extended ? o.a + (m - 1) * o.g / 2 : n > 5 && !slot ? o.a : o.a / 2, pts = Array.from({ length: n * m }, (_, i) => ({ x: Math.floor(i / n) * o.g, y: (i % n) * o.s })); need(o.beam.setback < o.a, `The setback of ${inch(o.beam.setback)} reaches the bolts, which are ${inch(o.a)} from the support: the bolts are not in the beam.`); need(o.beam.setback >= 0, 'The setback cannot be negative.'); const L = { Px: 0, Py: -o.V || -1, M: e * (o.V || 1) }, c = boltCenter(pts, L), f = c.f.map(q => ({ x: q.x * o.V, y: q.y * o.V })), h = holeShape(b, o.holes, 'x'); apart(pts, h);
  const plate: Ply = { name: 'plate', t: o.t, Fu: o.Fu, left: o.a, right: o.Leh, bottom: lev, top: lev }, web: Ply = { name: 'beam web', t: tw, Fu: o.beam.Fu, left: o.beam.Leh, right: Infinity, bottom: o.beam.cope?.bottom ? Math.max(0.01, o.beam.shape.d - o.beam.cope.top - o.beam.cope.bottom - o.beam.Lev - (n - 1) * o.s) : Infinity, top: o.beam.cope?.top ? o.beam.Lev : Infinity };
  const dv = h.y + holeDamage(b), dx = h.x + holeDamage(b), Agv = Lp * o.t, limits: Limit[] = [
    boltShearLimit('Bolts in shear', b, o.V, c.C, 1, me, ed, [() => `${extended ? 'Extended' : 'Conventional'} configuration${extended ? ` (${why.join(', ')})` : ''}`, q => `Eccentricity of the load on the bolts $e$ = ${q.d(e)}${extended ? ' from the weld to the center of the bolts' : n > 5 && !slot ? ' = $a$' : ' = $a/2$'}; instantaneous center: $C$ = ${q.n(c.C)} for ${n * m} bolts`]),
    bearingLimit('Bearing and tearout of the plate', b, pts, f, 1, plate, h, me, ed), bearingLimit('Bearing and tearout of the beam web', b, pts, f, -1, web, holeShape(b, 'STD', 'x'), me, ed),
    shearYield('Shear yielding of the plate', o.V, o.Fy, Agv, me), shearRupture('Shear rupture of the plate', o.V, o.Fu, (Lp - n * dv) * o.t, me),
    blockLimit('Block shear of the plate', o.V, o.Fy, o.Fu, { Agv: (lev + (n - 1) * o.s) * o.t, Anv: (lev + (n - 1) * o.s - (n - 0.5) * dv) * o.t, Ant: (o.Leh + (m - 1) * o.g - (m - 0.5) * dx) * o.t, Ubs: m > 1 ? 0.5 : 1 }, me)];
  if (extended) {
    const J = boltCenter(pts, { Px: 0, Py: 0, M: 1 }).C, Mmax = b.Fnv / 0.9 * b.Ab * J, tmax = 6 * Mmax / (o.Fy * Lp ** 2), one = m === 1 ? Math.min(o.t, tw) <= db / 2 + 1 / 16 + 1e-9 : Math.max(o.t, tw) <= db / 2 + 1 / 16 + 1e-9, free = one && o.Leh >= 2 * db - 1e-6 && o.beam.Leh >= 2 * db - 1e-6;
    limits.push(limit('Largest thickness, so that the plate yields before the bolts break', 'Manual Part 10', 'd', o.t, tmax, [q => `$C'$ = ${q.d(J)} for a moment alone; $M_{max} = (F_{nv}/0.90)A_bC'$ = ${q.M(Mmax)}  (10-3)`, q => `$t_{max} = 6M_{max}/(F_yL^2)$ = ${q.d(tmax)}  (10-4)`, ...(free ? [() => 'Not needed here: the thickness is at most half of the bolt diameter plus 1/16 in. (2 mm), with edge distances of at least two bolt diameters'] : [])], free ? { info: true } : {}));
    const Vc = avail(me, 0.6 * o.Fy * Agv, 1, 1.5), Mc = avail(me, o.Fy * o.t * Lp ** 2 / 4, 0.9, 1.67), M = o.V * o.a, r = (o.V / Vc) ** 2 + (M / Mc) ** 2, q = plateFlexure(o.t, Lp, o.a, 1.84, o.Fy), Ml = avail(me, q.Mn, 0.9, 1.67);
    limits.push(limit('Shear with bending of the plate', 'Manual Part 10', 'n', r, 1, [u => `At the first line of bolts $M_r = Va$ = ${u.F(o.V)} × ${u.d(o.a)} = ${u.M(M)}; $M_c$ = ${u.M(Mc)} from $F_yZ$, $V_c$ = ${u.F(Vc)}`, u => `$(V_r/V_c)^2 + (M_r/M_c)^2$ = ${u.n((o.V / Vc) ** 2)} + ${u.n((M / Mc) ** 2)} = ${u.n(r)}  (10-5)`]),
      limit('Lateral-torsional buckling of the plate', 'F11', 'M', M, Ml, [u => `$L_b = a$, $C_b$ = 1.84, $L_bd/t^2$ = ${u.n(q.x)}: $M_n$ = ${u.M(q.Mn)}  (${q.ltb})`, u => availText(me, 'M_n', u.M(q.Mn), 0.9, 1.67, u.M(Ml))]));
    const yc = (n - 1) * o.s / 2, Zn = o.t * (Lp ** 2 / 4 - Array.from({ length: n }, (_, i) => Math.abs(i * o.s - yc)).reduce((t, y) => t + (y < dv / 2 ? dv ** 2 / 4 + y * y : dv * y), 0)), Mr = avail(me, o.Fu * Zn, 0.75, 2);
    limits.push(limit('Flexural rupture of the plate at the bolts', 'J4.5, Manual Part 9', 'M', M, Mr, [u => `$Z_{net}$ = ${u.Z(Zn)}, $M_n = F_uZ_{net}$ = ${u.M(o.Fu * Zn)}`, u => availText(me, 'M_n', u.M(o.Fu * Zn), 0.75, 2, u.M(Mr))]));
  }
  const rw = filletStrength(o.w, o.FEXX), Rw = avail(me, 2 * Lp * rw, 0.75, 2), wr = 0.625 * o.t;
  if (o.w < wr - 1e-6) fails.push(`The fillets must be at least ${inch(wr)}, 5/8 of the thickness of the plate (Manual Part 10).`); limits.push(limit('Size of the weld, so that the plate yields before it', 'Manual Part 10', 'd', wr, o.w, [q => `Fillets on both sides of at least $(5/8)t_p$ = ${q.d(wr)} develop the strength of a plate of 36 or 50 ksi (250 or 345 MPa)`], { info: true }), limit('Weld in shear', 'J2.4', 'F', o.V, Rw, [q => `$R_n = 2 \\times 0.60F_{EXX}(0.707w)L$ = 2 × ${q.w(rw)} × ${q.d(Lp)} = ${q.F(2 * Lp * rw)}  (J2-3)`, q => availText(me, 'R_n', q.F(2 * Lp * rw), 0.75, 2, q.F(Rw))]));
  if (o.support.t > 0) limits.push(shearRupture('Shear rupture of the support at the welds', o.V, o.support.Fu, 2 * Lp * o.support.t, me)); else fails.push(open('the support at the welds: give its thickness as Support.'));
  if (o.holes === 'OVS') fails.push('Oversized holes are for slip-critical joints only (J3.2), which this component does not check. Use standard holes or short slots.'); if (o.holes === 'LSL') fails.push('Long slots are not covered by the single plate of Part 10. Use standard holes or short slots.'); if (o.beam.Leh > o.a - o.beam.setback + 1e-6) fails.push(`The beam ends ${inch(o.a - o.beam.setback)} from the bolts (a less Setback), which is less than the Beam Edge of ${inch(o.beam.Leh)}.`);
  limits.push(...webLimits(o.V, b, 'STD', o.beam, n, m, o.s, o.g, true, me, ed));
  // ---- rules
  const emin = minEdge(b); for (const [x, what] of [[lev, 'vertical edge distance of the plate'], [o.Leh, 'horizontal edge distance of the plate'], [o.beam.Leh, 'distance from the bolts to the end of the beam'], ...(o.beam.cope?.top ? [[o.beam.Lev, 'distance from the top bolt to the cope']] : [])] as [number, string][]) if (x < emin - 1e-6) fails.push(`The ${what} of ${inch(x)} is less than ${inch(emin)} (Table J3.4).`);
  for (const [x, what] of [[o.s, 'rows'], ...(m > 1 ? [[o.g, 'columns']] : [])] as [number, string][]) if (x < 8 / 3 * db - 1e-6) fails.push(`The bolt ${what} are closer than 2⅔ diameters, ${inch(8 / 3 * db)} (J3.3).`);
  const ts = o.support.t > 0 ? Math.min(o.t, o.support.t) : o.t; if (o.w < minFillet(ts) - 1e-6) fails.push(`The weld is smaller than ${inch(minFillet(ts))} (Table J2.4).`);
  const sh = o.beam.shape, T = sh.d - 2 * (sh.k ?? sh.tf); if (Lp < T / 2 - 0.02) notes.push(`The plate is shorter than half of the flat part of the web (${inch(T / 2)}), which Part 10 of the Manual asks for to hold the end of the beam.`); fails.push(...fits(o.beam, n, o.s, lev, emin, 'plate'));
  if (o.Fy > 51) notes.push('The rule of 5/8 of the thickness for the weld is for plates of 36 or 50 ksi.'); if (!extended && n > 5) notes.push('The eccentricity and the largest thickness for six or more rows (Table 10-9 of the Manual) could not be confirmed, because the table could not be opened.');
  if (extended && o.a > 3.5) notes.push('Note: The beam must be braced against twist at its end, for example by a slab.'); return { extended, e, C: c.C, limits, fails, notes, pts, why: why.join(', ') };
}

// ---- double angle, bolted to the web and to the support -------------------------------------------------------------------------------
export interface AngleInput { V: number; bolt: Bolt; holes: Holes; n: number; s: number; t: number; L: number; Fy: number; Fu: number; Lev: number; /** From the bolts to the edge of the angle, in the leg on the web and in the other one. */ Leh: number; Leo: number; beam: BeamEnd; support: { t: number; Fu: number; /** Beams on both sides load the same bolts. */ both: boolean }; method: Method; edition: Edition }
export function doubleAngle(o: AngleInput): { limits: Limit[]; fails: string[]; notes: string[]; pts: P2[] } {
  const { n, method: me, edition: ed } = o, b = longPattern(o.bolt, (n - 1) * o.s), fails: string[] = [], notes: string[] = [], inch = (x: number) => `${Number(x.toPrecision(3))} in (${(x * 25.4).toFixed(0)} mm)`; need(o.beam.shape.kind === 'I' || o.beam.shape.kind === 'BU', 'The beam must be an I-shape.'); need(n >= 2 && n <= 12, 'The number of bolt rows must lie between 2 and 12.'); need(o.t > 0 && o.s > 0 && o.Lev > 0 && o.Leh > 0 && o.Leo > 0, 'Distances and thicknesses must be positive.');
  need(o.beam.setback >= 0, 'The setback cannot be negative.'); const Lp = o.L > 0 ? o.L : (n - 1) * o.s + 2 * o.Lev; need(Lp > (n - 1) * o.s, 'The angles are shorter than the bolt rows.'); const lev = (Lp - (n - 1) * o.s) / 2, pts = Array.from({ length: n }, (_, i) => ({ x: 0, y: i * o.s })), one = pts.map(() => ({ x: 0, y: -o.V / n })), half = one.map(q => ({ x: 0, y: q.y / 2 })), h = holeShape(b, o.holes, 'x'), dv = h.y + holeDamage(b), dx = h.x + holeDamage(b), A = 2 * o.t, both = o.support.both ? 2 : 1;
  apart(pts, h); const far = { left: Infinity, right: Infinity, bottom: Infinity, top: Infinity }, std = holeShape(b, 'STD', 'x'), down = { x: 0, y: -1 }, ang: Ply = { name: 'angle', t: o.t, Fu: o.Fu, left: Infinity, right: o.Leh, bottom: lev, top: lev }, web: Ply = { name: 'web', t: o.beam.shape.tw, Fu: o.beam.Fu, ...far, left: o.beam.Leh, top: o.beam.cope?.top ? o.beam.Lev : Infinity }, sup: Ply = { name: 'support', t: o.support.t, Fu: o.support.Fu, ...far };
  const limits = [boltShearLimit('Bolts through the web in shear', b, o.V, n, 2, me, ed, [() => 'Two shear planes; the small eccentricity of the usual gages is left out, as in Part 10 of the Manual']), boltShearLimit('Bolts at the support in shear', b, o.V, 2 * n, 1, me, ed, []), jointLimit('Bolts through the web, each with its least strength', b, pts, o.V, down, 2, [{ part: ang, h, sign: 1, share: 0.5 }, { part: web, h: std, sign: -1, share: 1 }], me, ed), jointLimit('Bolts at the support, each with its least strength', b, pts, o.V / 2, down, 1, [{ part: ang, h, sign: 1, share: 1 }, ...(o.support.t > 0 ? [{ part: sup, h: std, sign: -1 as const, share: both }] : [])], me, ed),
    aside(bearingLimit('Bearing and tearout of the angles', b, pts, half, 1, ang, h, me, ed)), aside(bearingLimit('Bearing and tearout of the beam web', b, pts, one, -1, web, std, me, ed)), ...(o.support.t > 0 ? [aside(bearingLimit('Bearing on the support', b, pts, half.map(q => ({ x: 0, y: q.y * both })), 1, sup, std, me, ed))] : []),
    shearYield('Shear yielding of the angles', o.V, o.Fy, Lp * A, me), shearRupture('Shear rupture of the angles', o.V, o.Fu, (Lp - n * dv) * A, me), blockLimit('Block shear of the angles', o.V, o.Fy, o.Fu, { Agv: (lev + (n - 1) * o.s) * A, Anv: (lev + (n - 1) * o.s - (n - 0.5) * dv) * A, Ant: (Math.min(o.Leh, o.Leo) - 0.5 * dx) * A, Ubs: 1 }, me), ...webLimits(o.V, b, 'STD', o.beam, n, 1, o.s, 0, true, me, ed)];
  const emin = minEdge(b); for (const [x, what] of [[lev, 'vertical edge distance of the angles'], [o.Leh, 'edge distance in the leg on the web'], [o.Leo, 'edge distance in the leg on the support'], [o.beam.Leh, 'distance from the bolts to the end of the beam'], ...(o.beam.cope?.top ? [[o.beam.Lev, 'distance from the top bolt to the cope']] : [])] as [number, string][]) if (x < emin - 1e-6) fails.push(`The ${what} of ${inch(x)} is less than ${inch(emin)} (Table J3.4).`); if (o.s < 8 / 3 * b.d - 1e-6) fails.push(`The bolts are closer than 2⅔ diameters, ${inch(8 / 3 * b.d)} (J3.3).`);
  if (o.t > 0.63) notes.push('Angles thicker than 5/8 in. (16 mm) are too stiff for the rotation of a simple beam.'); const T = o.beam.shape.d - 2 * (o.beam.shape.k ?? o.beam.shape.tf); if (Lp < T / 2 - 0.02) notes.push(`The angles are shorter than half of the flat part of the web (${inch(T / 2)}), which Part 10 of the Manual asks for.`);
  fails.push(...fits(o.beam, n, o.s, lev, emin, 'angle')); if (!(o.support.t > 0)) fails.push(open('bearing on the support: give its thickness as Support.')); if (o.beam.setback + o.beam.Leh > 3.01) fails.push(open('the bolts in the web are more than 3 in (76 mm) from the support, and their eccentricity is left out here.'));
  if (o.holes === 'OVS' || o.holes === 'LSL') fails.push(`${o.holes === 'OVS' ? 'Oversized holes are for slip-critical joints only (J3.2), which this component does not check' : 'Long slots are not covered'}. Use standard holes or short slots.`);
  return { limits, fails, notes, pts };
}
export { maxFillet };
