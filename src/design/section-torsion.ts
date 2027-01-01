/**
 * Torsion with shear by ACI 318-19, 22.7, for solid and hollow sections. Pounds and inches.
 *
 *   22.7.4    threshold  Tth = λ √f′c Acp²/pcp · k  (hollow sections: Ag² in place of Acp²)
 *   22.7.5    cracking   Tcr = 4 λ √f′c Acp²/pcp · k
 *             k = √(1 + fpc/(4 λ √f′c)) with prestress, √(1 + Nu/(4 Ag λ √f′c)) with an axial force
 *   22.7.6    space truss  Tn = 2 Ao (At/s) fyt cot θ = 2 Ao (Al/ph) fy tan θ,  Ao = 0.85 Aoh,  θ = 45°, or 37.5° with Aps fse >= 0.4 (Aps fpu + As fy)
 *   22.7.7    solid   √[(Vu/(bw d))² + (Tu ph/(1.7 Aoh²))²] <= φ (Vc/(bw d) + 8 √f′c);  hollow: the sum of the two, and Tu/(1.7 Aoh t) where t < Aoh/ph
 *   9.6.4     (Av + 2 At)/s >= max(0.75 √f′c, 50) bw/fyt;  Al,min = 5 √f′c Acp/fy − (At/s) ph fyt/fy with At/s of at least 25 bw/fyt
 *   9.7.6.3   s <= ph/8 and 12 in.;  hollow: at least 0.5 Aoh/ph of concrete inside the stirrup
 *
 * Aoh and ph are those of the centerline of the closed stirrup: the outline moved inward by the cover and half of the stirrup. This is
 * right for round outlines and for outlines without re-entrant corners, whose stirrup is one closed loop parallel to the faces. In a
 * T- or L-section the closed stirrup stands in the web, so its size has to be given; Acp, pcp then follow 9.2.4.4, with each
 * overhang limited to 4 times its thickness and to the projection of the web.
 */
import { clipRing, reach } from './column';
import { chords, polygonOf, RCSection, ringMoments, widthAt } from './section';
import { perimeterOf, sectionShear, SectionShear, ShearInput, Stirrups } from './section-shear';

const PHI = 0.75, DEG = Math.PI / 180;
export interface TorsionInput extends Omit<ShearInput, 'stirrups'> {
  stirrups: Stirrups; Tu: number; /** Torsion that redistributes: the design torsion is at most φTcr (22.7.3.2). */ compatibility: boolean; /** Clear cover of the stirrups [in]. */ cover: number;
  /** Width and depth of the closed stirrup, center to center [in] (0 = the outline moved inward). */ x1: number; y1: number; /** Area of the longitudinal bars that are free for torsion [in²] (null = not given). */ Al: number | null;
}
export interface SectionTorsion {
  shear: SectionShear; Acp: number; pcp: number; Ag: number; hollow: boolean; flanged: boolean; wall: number | null; fpc: number; kp: number; phiTth: number; phiTcr: number; neglect: boolean; /** Design torsion. */ T: number; reduced: boolean;
  Aoh: number; ph: number; Ao: number; theta: number; stress: { v: number; t: number; thin: boolean; sum: number; limit: number }; AtS: number; AvS: number; /** Given and required for both outer legs together with the shear (Av + 2At)/s, and the minimum. */ legNeed: number; legGiven: number; totalMin: number; totalGiven: number; sMax: number; sReq: number | null;
  AlT: number; AlMin: number; AlReq: number; Al: number | null; phiTn: number; ratio: number; inside: number | null; insideNeed: number; ok: boolean; fails: string[]; notes: string[];
}
const mm = (x: number, p = 3) => `${x.toPrecision(p)} in (${(x * 25.4).toPrecision(p)} mm)`;
/** Area and perimeter of a convex polygon moved inward by t, or the reason why that is no stirrup. */
function movedIn(o: number[][], t: number): { A: number; p: number } | string {
  const k = o.length, dir = o.map((a, i) => { const b = o[(i + 1) % k], L = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; }), turn = dir.map((v, i) => { const u = dir[(i + k - 1) % k]; return Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]); });
  if (turn.some(a => a < -1e-6)) return 're-entrant'; if (turn.some(a => a > 120.5 * DEG)) return 'The outline has a corner sharper than 60°: a stirrup cannot follow it, and the corner would spall, so Aoh from the outline would be too large.';
  const c = o.map((p, i) => { const u = dir[(i + k - 1) % k], v = dir[i], n = u[0] * v[1] - u[1] * v[0]; return n < 1e-9 ? [p[0] - t * v[1], p[1] + t * v[0]] : [p[0] + t / n * (v[0] - u[0]), p[1] + t / n * (v[1] - u[1])]; }); let A = 0, p = 0;
  for (let i = 0; i < k; i++) { const a = c[i], b = c[(i + 1) % k]; if ((b[0] - a[0]) * dir[i][0] + (b[1] - a[1]) * dir[i][1] <= 0) return 'The cover is too large for this outline: an edge of the stirrup would vanish. Give Stirrup Width and Stirrup Depth.'; A += (a[0] * b[1] - b[0] * a[1]) / 2; p += Math.hypot(b[0] - a[0], b[1] - a[1]); } return { A, p };
}
/** Smallest thickness between the outline and the holes. */
function wallOf(s: RCSection): number | null {
  const [o, ...holes] = s.col.rings!; if (!holes.length) return null; const edge = (r: number[][], y: number, z: number) => { let m = Infinity; r.forEach((a, i) => { const b = r[(i + 1) % r.length], u = b[0] - a[0], v = b[1] - a[1], t = Math.max(0, Math.min(1, ((y - a[0]) * u + (z - a[1]) * v) / (u * u + v * v))); m = Math.min(m, Math.hypot(y - a[0] - t * u, z - a[1] - t * v)); }); return m; };
  const O = polygonOf(o); let best = Infinity; for (const h of holes) { if (!Array.isArray(o) && !Array.isArray(h)) { best = Math.min(best, o.r - h.r - Math.hypot(h.y - o.y, h.z - o.z)); continue; } const q = polygonOf(h); for (const p of q) best = Math.min(best, edge(O, p[0], p[1])); for (const p of O) best = Math.min(best, edge(q, p[0], p[1])); } return best;
}
/** Acp and pcp of a section with flanges by 9.2.4.4, and the web that runs through the whole depth. */
function flanges(s: RCSection, want: number): { Acp: number; pcp: number; web: number; H: number } {
  const rings = s.col.rings!, o = rings[0] as number[][], top = reach(s.col, want), H = top + reach(s.col, want + Math.PI); let lo = -Infinity, hi = Infinity;
  for (let i = 0; i < 400; i++) { const q = chords(rings, want, top - H * (i + 0.5) / 400); if (q.length !== 1) throw new Error('The section has several webs side by side. Torsion of such a section is not covered: the stirrups form more than one loop.'); lo = Math.max(lo, q[0][0]); hi = Math.min(hi, q[0][1]); }
  const web = hi - lo; if (!(web > 0)) throw new Error('No web runs through the whole depth of this section, so there is no place for one closed stirrup. Torsion of this shape is not covered.');
  // Across: the coordinate of `chords`, 90° clockwise from `want`. Each overhang: at most 4 times its thickness and the projection of the web.
  const ax = want - Math.PI / 2, side = (at: number, sign: 1 | -1) => { const tf = widthAt(rings, ax, at + sign * 1e-3 * web); return tf > 0 && tf < 0.999 * H ? Math.min(4 * tf, H - tf) : 0; }, R = hi + side(hi, 1), L = lo - side(lo, -1), cy = Math.cos(ax), cz = Math.sin(ax), cut = clipRing(clipRing(o, -cy, -cz, -R), cy, cz, L);
  const A = Math.abs(ringMoments([cut])[0]), p = cut.reduce((t, a, i) => { const b = cut[(i + 1) % cut.length]; return t + Math.hypot(b[0] - a[0], b[1] - a[1]); }, 0), Aw = web * H, pw = 2 * (web + H); return A * A / p >= Aw * Aw / pw ? { Acp: A, pcp: p, web, H } : { Acp: Aw, pcp: pw, web, H };
}
export function sectionTorsion(s: RCSection, o: TorsionInput): SectionTorsion {
  const need = (ok: boolean, why: string) => { if (!ok) throw new Error(why); }, notes: string[] = [], fails: string[] = [], st = o.stirrups, rings = s.col.rings!, outer = rings[0]; need(!!st, 'Torsion needs closed stirrups. Give them as "#4 2 legs at 6 in".'); need(st.legs >= 2, 'Torsion needs closed stirrups with at least two legs.');
  need(o.cover >= 0, 'The cover cannot be negative'); need((o.x1 > 0) === (o.y1 > 0) && o.x1 >= 0 && o.y1 >= 0, 'Give both Stirrup Width and Stirrup Depth, or neither'); need(o.Al === null || o.Al >= 0, 'The longitudinal steel cannot be negative');
  const shear = sectionShear(s, o), T0 = Math.abs(o.Tu), Vu = Math.abs(o.Vu), lam = s.lambda, { bw, d, root } = shear, Ag = s.g.A, r = Math.min(100, root), root0 = Math.sqrt(s.col.fc), fyt = Math.min(o.fyt, 60000), fy = Math.min(s.col.fy, 60000), inset = o.cover + st.d / 2;
  // The loop of the stirrup.
  let Acp = Array.isArray(outer) ? Math.abs(ringMoments([outer])[0]) : Math.PI * outer.r ** 2, pcp = perimeterOf(s), flanged = false, Aoh: number, ph: number; const moved = Array.isArray(outer) ? movedIn(outer, inset) : outer.r > inset ? { A: Math.PI * (outer.r - inset) ** 2, p: 2 * Math.PI * (outer.r - inset) } : 'The cover is too large for this section.', concave = moved === 're-entrant';
  if (concave) {
    need(rings.length === 1, 'A hollow section with flanges or re-entrant corners is not covered: the flow of the shear around the cell and into the flanges needs a closer look. Give the closed box alone.'); need(o.x1 > 0, 'This outline has re-entrant corners (a T, L or I shape). Moving it inward would count a closed stirrup that also runs through the flanges, which is rarely built, and would give too much strength. Give Stirrup Width and Stirrup Depth of the closed stirrup in the web, center to center.');
    const f = flanges(s, o.want); Acp = f.Acp; pcp = f.pcp; flanged = true; need(o.x1 <= f.web - 2 * inset + 0.02 && o.y1 <= f.H - 2 * inset + 0.02, `The stirrup of ${mm(o.x1)} by ${mm(o.y1)} does not fit into the web of ${mm(f.web)} by ${mm(f.H)} with this cover.`);
  } else if (typeof moved === 'string' && !(o.x1 > 0)) throw new Error(moved);
  if (o.x1 > 0) { Aoh = o.x1 * o.y1; ph = 2 * (o.x1 + o.y1); if (!concave) { const H = reach(s.col, o.want) + reach(s.col, o.want + Math.PI), W = reach(s.col, o.want + Math.PI / 2) + reach(s.col, o.want - Math.PI / 2); need(o.x1 <= W - 2 * inset + 0.02 && o.y1 <= H - 2 * inset + 0.02 && (typeof moved === 'string' || Aoh <= moved.A * 1.002), `The stirrup of ${mm(o.x1)} by ${mm(o.y1)} does not fit into the section with this cover.`); need(rings.length === 1, 'For a hollow section the stirrups follow the outline: leave Stirrup Width and Stirrup Depth at 0.'); } } else { Aoh = (moved as { A: number }).A; ph = (moved as { p: number }).p; }
  const hollow = rings.length > 1 && Ag / Acp < 0.95, wall = hollow ? wallOf(s) : null, prestressed = s.strands.length > 0, P = s.strands.reduce((t, b) => t + b.A * b.fse, 0) * shear.share; if (prestressed) need(s.fse > 0 && o.Nu >= 0, 'With strands the effective stress must be known, and axial tension is not covered.');
  const fpc = prestressed ? P / Ag : 0, x = prestressed ? fpc : Math.min(o.Nu, 1e12) / Ag, kp = Math.sqrt(Math.max(0, 1 + x / (4 * lam * r))), phiTth = PHI * lam * r * (hollow ? Ag : Acp) ** 2 / pcp * kp, phiTcr = PHI * 4 * lam * r * Acp ** 2 / pcp * kp, neglect = T0 <= phiTth, reduced = !neglect && o.compatibility && T0 > phiTcr, T = neglect ? 0 : reduced ? phiTcr : T0;
  if (reduced) notes.push('Compatibility torsion: designed for φTcr. The moments and shears of the adjoining members have to be found again with this torsion (22.7.3.2, 22.7.3.3).'); if (o.Nu < 0 && kp === 0) notes.push('The axial tension is so large that the section cracks without torsion: threshold and cracking torsion are zero.');
  const theta = prestressed && shear.level >= 0.4 ? 37.5 * DEG : 45 * DEG, cot = 1 / Math.tan(theta), Ao = 0.85 * Aoh, n = st.legs;
  // Cross-section, 22.7.7.
  const v = Vu / (bw * d), thin = hollow && wall! < Aoh / ph, t1 = T * ph / (1.7 * Aoh ** 2), t = thin ? Math.max(t1, T / (1.7 * Aoh * wall!)) : t1, limit = PHI * (shear.Vc / (bw * d) + 8 * r), sum = hollow ? v + t : Math.hypot(v, t);
  // Steel: one leg for torsion, all legs for shear.
  const AtS = T / (PHI * 2 * Ao * fyt * cot), AvS = Math.max(0, Vu / PHI - shear.Vc) / (fyt * d), legNeed = AtS + AvS / n, legGiven = st.Ab / st.s, totalMin = neglect ? 0 : Math.max(0.75 * root0, 50) * bw / fyt, totalGiven = n * st.Ab / st.s, sMax = Math.min(neglect ? Infinity : Math.min(ph / 8, 12), shear.sMax), sReq = neglect ? shear.sReq : Math.min(st.Ab / legNeed, n * st.Ab / totalMin, sMax);
  const AlT = AtS * ph * fyt / fy * cot ** 2, AlMin = neglect ? 0 : Math.max(0, 5 * root0 * Acp / fy - Math.max(AtS, 25 * bw / fyt) * ph * fyt / fy), AlReq = Math.max(AlT, AlMin), Al = o.Al;
  // Strength: the stirrups left over by the shear, the longitudinal bars, and the limit on the cross-section.
  const unit = thin ? Math.max(ph / (1.7 * Aoh ** 2), 1 / (1.7 * Aoh * wall!)) : ph / (1.7 * Aoh ** 2), room = hollow ? Math.max(0, limit - v) : Math.sqrt(Math.max(0, limit ** 2 - v ** 2)), phiTn = Math.min(PHI * 2 * Ao * Math.max(0, legGiven - AvS / n) * fyt * cot, room / unit, Al === null ? Infinity : PHI * 2 * Ao * Al / ph * fy / cot);
  const inside = hollow ? wall! - inset : null, insideNeed = 0.5 * Aoh / ph, ratio = neglect ? shear.ratio : Math.max(phiTn > 0 ? T / phiTn : Infinity, sum / limit, shear.ratio, Al !== null && AlReq > 0 ? (Al > 0 ? AlReq / Al : Infinity) : 0);
  if (neglect) { fails.push(...shear.fails); if (T0 > 0) notes.push('The torsion is below the threshold and may be neglected (22.7.1.1): only shear counts.'); }
  else {
    if (sum > limit * (1 + 1e-9)) fails.push('The section is too small for this shear and torsion together (22.7.7.1).'); else if (legNeed > legGiven * (1 + 1e-9)) fails.push('The closed stirrups are not enough for shear and torsion together (9.5.4.3).'); fails.push(...shear.fails.filter(f => /too small|spacing|across the width|axial force alone/.test(f)));
    if (totalGiven < totalMin * 0.999) fails.push('The stirrups are less than the minimum of 9.6.4.2.'); if (st.s > Math.min(ph / 8, 12) * 1.001) fails.push(`The spacing of the stirrups is more than the ${mm(Math.min(ph / 8, 12))} of 9.7.6.3.3.`);
    if (Al === null) notes.push(`Longitudinal steel for torsion of ${AlReq.toPrecision(3)} in² (${(AlReq * 645.16).toPrecision(3)} mm²) is required in addition to the steel for bending; it is not checked here because Long Steel is not given.`); else if (Al < AlReq * 0.999) fails.push('The longitudinal steel for torsion is not enough (22.7.6.1, 9.6.4.3).');
    if (inside !== null && inside < insideNeed * 0.999) fails.push(`Between the stirrup and the inside face of the wall there are only ${mm(Math.max(0, inside))} of concrete; 9.7.6.3.4 asks for 0.5Aoh/ph = ${mm(insideNeed)}.`); if (n > 2) notes.push('Of the stirrups only the two outer legs count for torsion; the shear is shared by all legs (R9.5.4.3).');
    if (prestressed) notes.push('With strands, all longitudinal steel together must also resist Mu and a tension of Al fy at the centroid (9.5.4.4), which is not checked here.');
  }
  notes.unshift(...shear.notes.filter(n => !n.startsWith('End Distance'))); if (prestressed) notes.push('The full prestress is used, which is right only farther from the end of the strands than the transfer length.'); if (o.cover < 0.74) notes.push('The clear cover of the stirrups is less than 0.75 in (20 mm); beams usually need 1.5 in (40 mm) (20.5.1.3). A small cover gives a larger torsional strength.'); return { shear, Acp, pcp, Ag, hollow, flanged, wall, fpc, kp, phiTth, phiTcr, neglect, T, reduced, Aoh, ph, Ao, theta, stress: { v, t, thin, sum, limit }, AtS, AvS, legNeed, legGiven, totalMin, totalGiven, sMax, sReq, AlT, AlMin, AlReq, Al, phiTn, ratio, inside, insideNeed, ok: !fails.length, fails, notes };
}
