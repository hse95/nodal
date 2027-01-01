/**
 * A reinforced or pretensioned concrete section of any outline, and its strength by ACI 318-19.
 *
 * The section is the `ColumnSection` of column.ts with the shape 'any': its outline with holes, its bars and its bonded
 * strands about the centroid of the gross concrete, y to the right and z up, in pounds and inches. The strength functions of
 * column.ts (Whitney block on the true shape, strain compatibility, φ from Table 21.2.2) then work for it as they stand. This
 * file reads the bar layout, finds the initial strain of the strands, and solves for bending about a given axis.
 *
 * Strands. The strain of a strand is e0 − ε, where ε is the compression strain of the concrete beside it and
 *   e0 = fse/Ep + εce,   εce = [Pe/A + My z/Iy + …]/Ec at the strand, from the effective prestress alone on the gross section.
 * Stress–strain curve 0, the equations of the PCI Design Handbook: fps = Ep ε up to εy, then fpu − 0.04/(ε − ε0) [ksi], with
 *   Ep = 28,500 ksi; Grade 270: εy = 0.0086, ε0 = 0.007; Grade 250: εy = 0.0076, ε0 = 0.0064.
 * Curve 1, Devalapura and Tadros (PCI Journal, 1992), Grade 270, low relaxation: the lower bound for strand that just meets ASTM A416,
 *   fps = ε [887 + 27613/(1 + (112.4 ε)^7.36)^(1/7.36)] <= 270 ksi.
 * Unbonded tendons (the word "unbonded" in every line of strands) have no strain of their own: they are forces of the stress fse in
 * service and of the stress of Table 20.3.2.4.1 at the bending strength (column.ts). Bonded and unbonded strands together are refused.
 */
import type { Section, SectionShape } from '../fe/model';
import { holesOf } from '../fe/model';
import { cleanRing, inside, moments } from '../fe/outline';
import { axialLimits, Bar, beta1Of, blockArea, ColumnSection, EcOf, grossArea, Point, reach, Ring, Strand, strengthAt } from './column';

const IN = 0.0254;
export const ES = 29e6, EP = 28.5e6;

// ---- strands -----------------------------------------------------------------------------------------------------------------
export type StrandCurve = 0 | 1;
/** Grade 250 or 270 from fpu in psi; 1725 and 1860 MPa are the same grades. */
export function strandGrade(fpu: number): 250 | 270 { const g = [250, 270].find(x => Math.abs(fpu / 1000 - x) < 0.006 * x); if (!g) throw new Error(`fpu = ${(fpu / 1000).toPrecision(4)} ksi (${(fpu * 0.00689476).toFixed(0)} MPa) is not a grade of seven-wire strand. Use 270 ksi (1860 MPa) or 250 ksi (1725 MPa).`); return g as 250 | 270; }
/** Stress [psi] against strain of a seven-wire, low-relaxation strand. */
export function strandStress(fpu: number, curve: StrandCurve): (e: number) => number {
  const g = strandGrade(fpu); if (curve === 1 && g !== 270) throw new Error('The lower-bound curve is for Grade 270 strand. Use Curve = 0 for Grade 250.');
  if (curve === 1) return e => (e <= 0 ? EP * e : !(e < 0.2) ? fpu : Math.min(fpu, 1000 * e * (887 + 27613 / (1 + (112.4 * e) ** 7.36) ** (1 / 7.36))));
  // The two branches meet within 0.1 ksi; the smaller one is used, so that the curve has no jump.
  const [ey, e0] = g === 270 ? [0.0086, 0.007] : [0.0076, 0.0064]; return e => (e <= ey ? EP * e : Math.min(EP * e, fpu - 40 / (e - e0)));
}
/** Nominal diameter [in] and area [in²] of seven-wire strand (ASTM A416). */
const STRANDS: Record<250 | 270, [number, number][]> = { 270: [[0.375, 0.085], [0.4375, 0.115], [0.5, 0.153], [0.6, 0.217], [0.7, 0.294]], 250: [[0.375, 0.080], [0.4375, 0.108], [0.5, 0.144], [0.6, 0.216]] };
/** Diameter [in] and area [in²] of the bars #3 to #18 (ASTM A615). */
const BARS: Record<number, [number, number]> = { 3: [0.375, 0.11], 4: [0.5, 0.20], 5: [0.625, 0.31], 6: [0.75, 0.44], 7: [0.875, 0.60], 8: [1, 0.79], 9: [1.128, 1], 10: [1.27, 1.27], 11: [1.41, 1.56], 14: [1.693, 2.25], 18: [2.257, 4] };

// ---- the section -------------------------------------------------------------------------------------------------------------
export interface Steel extends Bar { /** Diameter [in]. */ d: number }
export interface RCSection {
  k: 'rc-section'; name: string; summary: string;
  /** The gross concrete section for the model and for drawing [m]; `steel` are [y, z, diameter, 1 for a strand] in the same axes. */
  section: Section; steel: number[][];
  /** For strength: pounds and inches, about the centroid of the gross concrete. */
  col: ColumnSection; bars: Steel[]; strands: (Strand & { d: number })[];
  Ec: number; lambda: number; fpu: number; curve: StrandCurve; fse: number; /** The strands are unbonded tendons. */ unbonded: boolean;
  /** Gross concrete: area and second moments ∫z², ∫y², ∫yz; distances from the centroid to the four sides. */
  g: { A: number; Iy: number; Iz: number; Iyz: number; top: number; bottom: number; right: number; left: number };
  /** What a designer should look at: spacing and cover below the usual minimum, a flange that may not be fully effective, the modulus of lightweight concrete. */
  notes: string[];
}
/** Settings of a section [in, psi]; the layouts are texts in section units, `f` inches per unit and `fa` in² per unit of area. */
export interface RCInput { section: Section; fc: number; fy: number; bars: string[]; strands: string[]; side: number; spacing: number; fpu: number; fse: number; curve: StrandCurve; spiral: boolean; Ec: number; lambda: number; f: number; fa: number; /** Span over depth of the member (0 = not given), for the stress of unbonded tendons. */ spanRatio?: number }

/** Outline and holes [in], counterclockwise; regular polygons with 20 corners or more are the drawings of circles and become circles. */
export function ringsOf(sh: SectionShape): Ring[] {
  const conv = (p0: number[][]): Ring => {
    let p = cleanRing(p0).map(q => [q[0] / IN, q[1] / IN]); const n = p.length, y = p.reduce((s, q) => s + q[0], 0) / n, z = p.reduce((s, q) => s + q[1], 0) / n, r = Math.hypot(p[0][0] - y, p[0][1] - z), side = (i: number) => Math.hypot(p[(i + 1) % n][0] - p[i][0], p[(i + 1) % n][1] - p[i][1]);
    if (n >= 20 && p.every((q, i) => Math.abs(Math.hypot(q[0] - y, q[1] - z) - r) < 1e-5 * r && Math.abs(side(i) - side(0)) < 1e-4 * r)) return { y, z, r };
    if (p.reduce((s, q, i) => s + q[0] * p[(i + 1) % n][1] - p[(i + 1) % n][0] * q[1], 0) < 0) p = [...p].reverse(); return p;
  };
  return [sh.outer, ...holesOf(sh)].map(conv);
}
/** A ring as a polygon; a circle becomes one of 360 corners with the same area. */
export const polygonOf = (r: Ring, n = 360): number[][] => { if (Array.isArray(r)) return r; const R = r.r * Math.sqrt(2 * Math.PI / n / Math.sin(2 * Math.PI / n)); return Array.from({ length: n }, (_, i) => [r.y + R * Math.cos(2 * Math.PI * (i + 0.5) / n), r.z + R * Math.sin(2 * Math.PI * (i + 0.5) / n)]); };
/** [A, ∫z, ∫y, ∫z², ∫y², ∫yz] of the concrete about the axes, for the whole section. */
export function ringMoments(rings: Ring[]): number[] {
  return rings.map(r => { if (Array.isArray(r)) return moments(r); const A = Math.PI * r.r ** 2, I = A * r.r ** 2 / 4; return [A, A * r.z, A * r.y, I + A * r.z ** 2, I + A * r.y ** 2, A * r.y * r.z]; }).reduce((s, m, i) => (i ? s.map((x, k) => x - m[k]) : m), [] as number[]);
}
const within = (rings: Ring[], y: number, z: number): boolean => rings.every((r, i) => (Array.isArray(r) ? inside(r, y, z) : Math.hypot(y - r.y, z - r.z) < r.r) === (i === 0));
/** Distance from a point to the nearest edge of the concrete. */
function edgeDistance(rings: Ring[], y: number, z: number): number {
  let best = Infinity; for (const r of rings) {
    if (!Array.isArray(r)) { best = Math.min(best, Math.abs(Math.hypot(y - r.y, z - r.z) - r.r)); continue; }
    r.forEach((a, i) => { const b = r[(i + 1) % r.length], dy = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((y - a[0]) * dy + (z - a[1]) * dz) / (dy * dy + dz * dz))); best = Math.min(best, Math.hypot(y - a[0] - t * dy, z - a[1] - t * dz)); });
  }
  return best;
}
/** Where a line of constant n·p = t (n at the angle θ) lies in the concrete: [from, to] along the direction 90° clockwise from n. For θ = 90° these are y at the height z = t. */
export function chords(rings: Ring[], theta: number, t: number): [number, number][] {
  const cy = Math.cos(theta), cz = Math.sin(theta), cuts: number[] = [];
  for (const r of rings) {
    if (!Array.isArray(r)) { const u = t - r.y * cy - r.z * cz; if (Math.abs(u) < r.r) { const m = r.y * cz - r.z * cy, w = Math.sqrt(r.r ** 2 - u ** 2); cuts.push(m - w, m + w); } continue; }
    r.forEach((a, i) => { const b = r[(i + 1) % r.length], da = a[0] * cy + a[1] * cz - t, db = b[0] * cy + b[1] * cz - t; if (da >= 0 !== db >= 0) { const q = da / (da - db), y = a[0] + q * (b[0] - a[0]), z = a[1] + q * (b[1] - a[1]); cuts.push(y * cz - z * cy); } });
  }
  cuts.sort((a, b) => a - b); const out: [number, number][] = []; for (let i = 0; i + 1 < cuts.length; i += 2) if (cuts[i + 1] - cuts[i] > 1e-9) out.push([cuts[i], cuts[i + 1]]); return out;
}
const widthAt = (rings: Ring[], theta: number, t: number) => chords(rings, theta, t).reduce((s, [a, b]) => s + b - a, 0);

// ---- bar layouts ---------------------------------------------------------------------------------------------------------------
const NUM = '(-?\\d*\\.?\\d+)\\s*(mm|in)?';
const HELP = 'Write for example "bottom 4 #8 cover 1.5 in", "top 2 #5 at 60 mm", "around 8 #9 cover 1.5 in" or "point 0 60 mm #8"';
/** Lines of a layout text, without comments and empty lines. */
export const layoutLines = (t: string[]): string[] => (t ?? []).flatMap(l => String(l ?? '').split(/\r?\n|;/)).map(l => l.trim()).filter(l => l && !l.startsWith('//'));
interface Reader { f: number; fa: number; /** Diameter and area [in, in²] of a size. */ size: (t: string) => [number, number] }
const length = (v: string, unit: string | undefined, f: number) => Number(v) * (unit === 'mm' ? 1 / 25.4 : unit === 'in' ? 1 : f);
/** "#8", "Ø25 mm" or "area 0.79". */
function barSize(t: string, f: number, fa: number): [number, number] {
  let m = /^#\s*(\d+)$/.exec(t); if (m) { const b = BARS[Number(m[1])]; if (!b) throw new Error(`There is no bar #${m[1]}. Sizes: ${Object.keys(BARS).map(x => '#' + x).join(', ')}, or a diameter such as Ø25 mm.`); return b; }
  m = new RegExp(`^[øØd]\\s*${NUM}$`, 'i').exec(t); if (m) { const d = length(m[1], m[2], f); if (!(d > 0.1 && d < 4)) throw new Error(`A bar diameter of ${m[1]}${m[2] ? ' ' + m[2] : ''} is ${(d * 25.4).toPrecision(3)} mm. Check the units; write Ø25 mm or Ø1 in.`); return [d, Math.PI * d * d / 4]; }
  m = /^area\s*(\d*\.?\d+)$/i.exec(t); if (m && Number(m[1]) > 0) { const A = Number(m[1]) * fa; return [Math.sqrt(4 * A / Math.PI), A]; }
  throw new Error(`"${t}" is not a bar size. Use #8, Ø25 mm, or area 0.79 (in the area unit of the project).`);
}
/** "0.5", "12.7", "0.5 in" or "area 0.167". */
function strandSize(t: string, f: number, fa: number, grade: 250 | 270): [number, number] {
  let m = /^area\s*(\d*\.?\d+)$/i.exec(t); if (m && Number(m[1]) > 0) { const A = Number(m[1]) * fa; if (A > 0.5) throw new Error(`A strand area of ${m[1]} is more than that of any seven-wire strand. Check the units.`); return [Math.sqrt(4 * A / Math.PI / 0.77), A]; }
  m = new RegExp(`^[øØd]?\\s*${NUM}$`, 'i').exec(t); const d = m ? length(m[1], m[2], f) : NaN, hit = STRANDS[grade].find(q => Math.abs(q[0] - d) < 0.012 * q[0]); if (hit) return hit;
  throw new Error(`"${t}" is not a strand size of Grade ${grade}. Diameters: ${STRANDS[grade].map(q => `${q[0]} in (${(q[0] * 25.4).toFixed(1)} mm)`).join(', ')}; or "area" and the area of one strand.`);
}
/** Positions of n bars of diameter d in a row at the height z: equally shared by the separate parts of the concrete there (the stems of a double tee, the webs of a box). `gap` is the distance between centers, or null to spread the bars over the width. */
function rowAt(rings: Ring[], z: number, n: number, d: number, side: number, gap: number | null, line: string): number[] {
  const parts = chords(rings, Math.PI / 2, z), k = parts.length; if (!k) throw new Error(`"${line}": there is no concrete at this height`);
  if (n % k) throw new Error(`"${line}": the concrete has ${k} separate parts at this height, so the number of bars must be a multiple of ${k}. Or give the positions with "point".`);
  const m = n / k, out: number[] = [];
  for (const [a, b] of parts) {
    const room = b - a - 2 * side - d, mid = (a + b) / 2, w = gap === null ? room : (m - 1) * gap; if (room < -1e-9 || w > room + 1e-9) throw new Error(`"${line}": ${m} ${gap === null ? 'bars do' : `strands ${gap.toPrecision(3)} in apart do`} not fit in the width of ${(b - a).toPrecision(4)} in (${((b - a) * 25.4).toPrecision(4)} mm) with ${side.toPrecision(3)} in of side cover`);
    for (let i = 0; i < m; i++) out.push(m === 1 ? mid : mid - w / 2 + w * i / (m - 1));
  }
  if (gap === null && m > 1) { const clear = (parts[0][1] - parts[0][0] - 2 * side - d) / (m - 1) - d; if (clear < -1e-9) throw new Error(`"${line}": the bars overlap. Use fewer bars or a second row.`); }
  return out;
}
/** Bars all around: at every corner of the outline moved inward, and evenly between the corners. Round sections: equally spaced, the first at the top. */
function around(rings: Ring[], count: string, d: number, inset: number, line: string): [number, number][] {
  const o = rings[0], n = Number(count);
  if (!Array.isArray(o)) { const R = o.r - inset; if (/x/i.test(count)) throw new Error(`"${line}": give one number of bars for a round section`); if (!(R > 0)) throw new Error(`"${line}": the cover is too large`); if (n < 3) throw new Error(`"${line}": at least 3 bars are needed around a round section`); return Array.from({ length: n }, (_, i) => [o.y + R * Math.sin(2 * Math.PI * i / n), o.z + R * Math.cos(2 * Math.PI * i / n)]); }
  const k = o.length, dir = o.map((a, i) => { const b = o[(i + 1) % k], L = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; });
  const turn = dir.map((v, i) => { const u = dir[(i + k - 1) % k]; return u[0] * v[1] - u[1] * v[0]; }); if (turn.some(t => t < 1e-9)) throw new Error(`"${line}": "around" works for round sections and for outlines without re-entrant corners. Give rows with "bottom" and "top", or "point".`);
  // Corner i moved inward by the same distance from both of its edges.
  const c = o.map((p, i) => { const u = dir[(i + k - 1) % k], v = dir[i], s = inset / (u[0] * v[1] - u[1] * v[0]); return [p[0] + s * (v[0] - u[0]), p[1] + s * (v[1] - u[1])]; }), L = c.map((p, i) => Math.hypot(c[(i + 1) % k][0] - p[0], c[(i + 1) % k][1] - p[1])), extra = L.map(() => 0);
  if (c.some((p, i) => (c[(i + 1) % k][0] - p[0]) * dir[i][0] + (c[(i + 1) % k][1] - p[1]) * dir[i][1] <= 0)) throw new Error(`"${line}": the cover is too large for this section`);
  const grid = /^(\d+)x(\d+)$/i.exec(count);
  if (grid) { const a = Number(grid[1]), b = Number(grid[2]); if (k !== 4 || a < 2 || b < 2) throw new Error(`"${line}": "3x4" gives the bars along the width and along the depth of a rectangle, corners included, at least 2 each`); dir.forEach((v, i) => { extra[i] = (Math.abs(v[0]) > Math.abs(v[1]) ? a : b) - 2; }); }
  else {
    if (n < k) throw new Error(`"${line}": this outline has ${k} corners, so at least ${k} bars are needed`);
    for (let left = n - k; left > 0;) { const gap = L.map((l, i) => l / (extra[i] + 1)), g = Math.max(...gap), set = gap.map((x, i) => (x > g * (1 - 1e-6) ? i : -1)).filter(i => i >= 0); if (set.length > left) throw new Error(`"${line}": ${n} bars cannot be placed evenly on this outline. Use ${n - left} or ${n - left + set.length}${k === 4 ? ', or write the bars along width x depth, such as 3x4' : ''}.`); set.forEach(i => { extra[i]++; }); left -= set.length; }
  }
  return c.flatMap((p, i) => { const q = c[(i + 1) % k], m = extra[i] + 1; return Array.from({ length: m }, (_, j): [number, number] => [p[0] + (q[0] - p[0]) * j / m, p[1] + (q[1] - p[1]) * j / m]); });
}
/** Reads the layout of the bars: one line per row, ring or point. Heights are measured from the lowest or highest point of the concrete. */
function readBars(lines: string[], rings: Ring[], lo: number, hi: number, side: number, r: Reader): Steel[] {
  const out: Steel[] = [], N = NUM;
  for (const line of lines) {
    let m = new RegExp(`^point\\s+${N}[\\s,]+${N}[\\s,]+(.+)$`, 'i').exec(line);
    if (m) { const [d, A] = r.size(m[5].trim()), u2 = m[4], u1 = m[2] ?? u2; out.push({ y: length(m[1], u1, r.f), z: lo + length(m[3], u2, r.f), A, d }); continue; }
    m = new RegExp(`^(bottom|top|around)\\s+(\\d+(?:\\s*[x×]\\s*\\d+)?)\\s*[x×-]?\\s*(.+?)\\s+(cover|at)\\s*${N}(?:\\s+side\\s*${N})?$`, 'i').exec(line); if (!m) throw new Error(`"${line}" is not understood. ${HELP}.`);
    const where = m[1].toLowerCase(), [d, A] = r.size(m[3].trim()), x = length(m[5], m[6], r.f), at = m[4].toLowerCase() === 'at' ? x : x + d / 2, sd = m[7] !== undefined ? length(m[7], m[8], r.f) : m[4].toLowerCase() === 'cover' ? x : side; if (!(at > 0) || sd < 0) throw new Error(`"${line}": the distances must be positive`);
    if (where === 'around') { for (const [y, z] of around(rings, m[2].replace(/\s/g, '').replace('×', 'x'), d, at, line)) out.push({ y, z, A, d }); continue; }
    if (/[x×]/i.test(m[2])) throw new Error(`"${line}": give one number of bars for a row`); const n = Number(m[2]); if (!(n >= 1 && n <= 500)) throw new Error(`"${line}": the number of bars must be at least 1`);
    const z = where === 'bottom' ? lo + at : hi - at; for (const y of rowAt(rings, z, n, d, sd, null, line)) out.push({ y, z, A, d });
  }
  return out;
}
const UNBONDED = /(?<![a-z])unbonded(?![a-z])/i;
/** Reads the strands: "6 x 0.5 in at 2 in" (number, size, height above the bottom), or "point 0 2 in 0.5 in". */
function readStrands(lines: string[], rings: Ring[], lo: number, side: number, spacing: number, r: Reader): Steel[] {
  const out: Steel[] = [];
  for (const line0 of lines) {
    const line = line0.replace(UNBONDED, ' ').replace(/\s+/g, ' ').trim();
    let m = new RegExp(`^point\\s+${NUM}[\\s,]+${NUM}[\\s,]+(.+)$`, 'i').exec(line);
    if (m) { const [d, A] = r.size(m[5].trim()), u2 = m[4], u1 = m[2] ?? u2; out.push({ y: length(m[1], u1, r.f), z: lo + length(m[3], u2, r.f), A, d }); continue; }
    m = new RegExp(`^(\\d+)\\s*(?:[x×]\\s*|\\s)(.+?)\\s+at\\s+${NUM}$`, 'i').exec(line); if (!m) throw new Error(`"${line}" is not understood. Write the number of strands, their size and their height above the bottom face, for example "6 x 0.5 in at 2 in" or "6 x 12.7 mm at 50 mm".`);
    const n = Number(m[1]), [d, A] = r.size(m[2].trim()), z = lo + length(m[3], m[4], r.f); if (!(n >= 1 && n <= 500)) throw new Error(`"${line}": the number of strands must be at least 1`);
    for (const y of rowAt(rings, z, n, d, side, spacing, line)) out.push({ y, z, A, d });
  }
  return out;
}
/** Compression strain of the concrete at (y, z) under an axial force P and moments My, Mz on the gross section. */
export function grossStrain(g: RCSection['g'], Ec: number, P: number, My: number, Mz: number): (y: number, z: number) => number {
  const D = g.Iy * g.Iz - g.Iyz ** 2, a = (My * g.Iz - Mz * g.Iyz) / D, b = (Mz * g.Iy - My * g.Iyz) / D; return (y, z) => (P / g.A + a * z + b * y) / Ec;
}
/** The initial strains of the strands for an effective stress [psi]. */
function prestrain(strands: Steel[], g: RCSection['g'], Ec: number, fse: number, stress: (e: number) => number): Strand[] {
  const P = strands.reduce((s, b) => s + b.A * fse, 0), e = grossStrain(g, Ec, P, strands.reduce((s, b) => s + b.A * fse * b.z, 0), strands.reduce((s, b) => s + b.A * fse * b.y, 0));
  return strands.map(b => ({ ...b, fse, Ep: EP, stress, e0: fse / EP + e(b.y, b.z) }));
}
const n3 = (x: number) => String(parseFloat(x.toPrecision(3)));
const both = (x: number) => `${n3(x)} in (${n3(x * 25.4)} mm)`;
/** Refuses steel that overlaps, which would count twice, and lists spacings and covers below those of 25.2 and 20.5.1.3. */
function detailing(bars: Steel[], strands: Steel[], rings: Ring[], unbonded: boolean): string[] {
  const all = [...bars.map(b => ({ ...b, s: false })), ...strands.map(b => ({ ...b, s: true }))], what = (s: boolean) => (s ? 'strand' : 'bar'), notes: string[] = []; let bar = [Infinity, 0], strand = [Infinity, 0], touch = false;
  for (let i = 0; i < all.length; i++) for (let j = 0; j < i; j++) {
    const p = all[i], q = all[j], a = Math.hypot(p.y - q.y, p.z - q.z), clear = a - (p.d + q.d) / 2; if (clear < -0.02) throw new Error(`A ${what(q.s)} and a ${what(p.s)} overlap: their centers are ${both(a)} apart, and their diameters are ${both(q.d)} and ${both(p.d)}. The same row may be given twice; a second layer needs its own cover or height.`);
    if (p.s && q.s) { const need = Math.max(p.d, q.d) > 0.55 ? 2 : 1.75; if (!unbonded && a < need - 0.04 && a < strand[0]) strand = [a, need]; }
    else if (!p.s && !q.s) { const need = Math.abs(p.z - q.z) < Math.max(p.d, q.d) / 2 ? Math.max(1, p.d, q.d) : 1; if (clear < 0.02) touch = true; else if (clear < need - 0.02 && clear < bar[0]) bar = [clear, need]; }
  }
  if (bar[1]) notes.push(`The clear distance between two bars is ${both(bar[0])}; ACI 318-19 requires at least ${both(bar[1])} (25.2.1, 25.2.2), and more for large aggregate and in columns.`); if (touch) notes.push('Bars touch: the rules for bundled bars (25.6) are not checked.');
  if (strand[1]) notes.push(`Two strands are ${both(strand[0])} apart, center to center; ${both(strand[1])} is the usual minimum at the ends of a member (25.2.4).`);
  const cover = Math.min(...all.map(b => edgeDistance(rings, b.y, b.z) - b.d / 2)); if (cover < 0.74) notes.push(`The clear cover is only ${both(Math.max(0, cover))}. Beams and columns usually need 1.5 in (40 mm), and no member less than 0.625 in (16 mm) at bars of ordinary size (20.5.1.3).`);
  return notes;
}
/** A flange that reaches farther than 8 times its thickness from the web on a side is not fully effective (6.3.2.1); for prestressed T-beams 6.3.2.3 permits that width but does not require it, so it is not asked there. Counts the webs at mid-depth, so it also works for a double tee and a box. */
function wideFlange(rings: Ring[], top: number, bottom: number): string | null {
  if (!Array.isArray(rings[0])) return null; const h = top + bottom, N = 400, w = Array.from({ length: N }, (_, i) => widthAt(rings, Math.PI / 2, -bottom + h * (i + 0.5) / N)), bw = Math.min(...w.slice(N / 4, 3 * N / 4)), webs = Math.max(1, chords(rings, Math.PI / 2, -bottom + h * (0.5 + 1e-4)).length);
  for (const l of [w, [...w].reverse()]) { const bf = l[0], out = (bf - bw) / (2 * webs); if (!(out > 0.1 * bw)) continue; let n = 0; while (n < N && l[n] > (bf + bw) / 2) n++; const t = n * h / N; if (n < N && out > 8 * t * 1.02) return `The flange reaches ${both(out)} from the web, more than 8 times its thickness of ${both(t)}. Only the effective width of 6.3.2.1 may be used: give that width as the width of the section.`; }
  return null;
}
export function buildSection(o: RCInput): RCSection {
  const sh = o.section.shape; if (!sh?.outer?.length || sh.standIn) throw new Error(`The true shape of "${o.section.name}" is not known. Use a section with an outline: Rectangular, Tee, Double Tee, Precast, Circular or Custom Section.`);
  if (/^(W|WT|HP|HSS|C|MC|L|2L|M|S)\d/.test(o.section.name)) throw new Error(`"${o.section.name}" is a steel shape. Connect the outline of the concrete.`);
  const range = (what: string, x: number, lo: number, hi: number, why: string) => { if (!(x >= lo && x <= hi)) throw new Error(`${what} = ${n3(x / 1000)} ksi (${n3(x * 0.00689476)} MPa) ${why}. Check the units.`); };
  range('f′c', o.fc, 2500 * 0.985, 20000, 'is outside 2.5 to 20 ksi (17 to 138 MPa); ACI 318-19 requires at least 2500 psi (Table 19.2.1.1)'); range('fy', o.fy, 30000, 100500, 'is outside 30 to 100 ksi (207 to 690 MPa), the range for bars in ACI 318-19 (Table 20.2.2.4(a))');
  if (!(o.lambda >= 0.75 && o.lambda <= 1)) throw new Error('λ is between 0.75 (lightweight) and 1 (normalweight concrete), Section 19.2.4'); if (o.side < 0) throw new Error('The side cover cannot be negative');
  // The axes go through the centroid of this outline.
  let rings = ringsOf(sh); const m0 = ringMoments(rings), y0 = m0[2] / m0[0], z0 = m0[1] / m0[0]; if (Math.hypot(y0, z0) > 1e-9) rings = rings.map(r => (Array.isArray(r) ? r.map(q => [q[0] - y0, q[1] - z0]) : { y: r.y - y0, z: r.z - z0, r: r.r }));
  const m = ringMoments(rings), base: ColumnSection = { shape: 'any', b: 0, h: 0, bars: [], fc: o.fc, fy: o.fy, spiral: o.spiral, rings }, top = reach(base, Math.PI / 2), bottom = reach(base, -Math.PI / 2), right = reach(base, 0), left = reach(base, Math.PI), g = { A: m[0], Iy: m[3], Iz: m[4], Iyz: m[5], top, bottom, right, left };
  const Ec = o.Ec > 0 ? o.Ec : EcOf(o.fc), lines = layoutLines(o.strands), free = lines.filter(l => UNBONDED.test(l)).length, unbonded = free > 0, grade = lines.length ? strandGrade(o.fpu) : 270, bars = readBars(layoutLines(o.bars), rings, -bottom, top, o.side, { f: o.f, fa: o.fa, size: t => barSize(t, o.f, o.fa) }), raw = readStrands(lines, rings, -bottom, o.side, o.spacing, { f: o.f, fa: o.fa, size: t => strandSize(t, o.f, o.fa, grade) });
  if (o.Ec > 0) range('Ec', Ec, 1e6, 10e6, 'is not a modulus of concrete'); if (!bars.length && !raw.length) throw new Error(`The section has no reinforcement. ${HELP}.`);
  for (const [list, what] of [[bars, 'bar'], [raw, 'strand']] as [Steel[], string][]) for (const b of list) if (!within(rings, b.y, b.z) || edgeDistance(rings, b.y, b.z) < b.d / 2 - 1e-6) throw new Error(`A ${what} at ${n3(b.y / o.f)}, ${n3((b.z + bottom) / o.f)} (from the axis, above the bottom) is not inside the concrete. Check its position and the cover.`);
  if (raw.length) { if (o.fse < 0) throw new Error('The effective stress cannot be negative'); if (o.fse > 0.8 * o.fpu) throw new Error(`An effective stress of ${n3(o.fse / 1000)} ksi (${n3(o.fse * 0.00689476)} MPa) is more than 0.80 fpu, the largest jacking stress (Table 20.3.2.5.1). Check the units.`); }
  if (unbonded && free < lines.length) throw new Error('Bonded strands and unbonded tendons in one section are not covered: write "unbonded" in every line of strands or in none.');
  const ratio = o.spanRatio ?? 0; if (!(ratio >= 0 && ratio < 200)) throw new Error('The span over depth is a number such as 25'); if (unbonded && !(ratio > 0)) throw new Error('Unbonded tendons need Span/Depth, the clear span over the depth of the member: their stress at the bending strength depends on it (Table 20.3.2.4.1).');
  const strands: RCSection['strands'] = !raw.length ? [] : unbonded ? raw.map(b => ({ ...b, fse: o.fse, Ep: EP, stress: () => o.fse, e0: o.fse / EP })) : prestrain(raw, g, Ec, o.fse, strandStress(o.fpu, o.curve)) as RCSection['strands'], col: ColumnSection = { ...base, b: left + right, h: top + bottom, bars, ...(strands.length ? { strands } : {}), ...(unbonded ? { unbonded: { fse: o.fse, fpu: o.fpu, long: ratio > 35 } } : {}) };
  const notes = detailing(bars, raw, rings, unbonded), flange = raw.length ? null : wideFlange(rings, top, bottom); if (flange) notes.push(flange); if (o.lambda < 0.999 && !(o.Ec > 0)) notes.push('λ is that of lightweight concrete, but Ec is still that of normalweight concrete. Give Ec (19.2.2.1), or deflections and losses come out too small.');
  const As = bars.reduce((s, b) => s + b.A, 0), Ap = strands.reduce((s, b) => s + b.A, 0); if (As + Ap > 0.3 * g.A) throw new Error('The steel is more than 30 % of the concrete. Check the bars and the units.');
  const section: Section = { ...o.section, shape: { outer: polygonOf(rings[0], 72).map(q => [q[0] * IN, q[1] * IN]), ...(rings.length > 1 ? { inner: polygonOf(rings[1], 48).map(q => [q[0] * IN, q[1] * IN]) } : {}), ...(rings.length > 2 ? { more: rings.slice(2).map(r => polygonOf(r, 48).map(q => [q[0] * IN, q[1] * IN])) } : {}) } };
  return { k: 'rc-section', name: o.section.name, section, steel: [...bars.map(b => [b.y * IN, b.z * IN, b.d * IN, 0]), ...strands.map(b => [b.y * IN, b.z * IN, b.d * IN, 1])], col, bars, strands, Ec, lambda: o.lambda, fpu: o.fpu, curve: o.curve, fse: o.fse, unbonded, g, notes, summary: `${o.section.name} with ${[bars.length ? `${bars.length} bars` : '', strands.length ? `${strands.length} ${unbonded ? 'unbonded ' : ''}strands` : ''].filter(Boolean).join(' and ')}` };
}
/** The same section with another effective stress in the strands. */
export function withStress(s: RCSection, fse: number): RCSection { const strands = prestrain(s.strands, s.g, s.Ec, fse, strandStress(s.fpu, s.curve)) as RCSection['strands']; return { ...s, fse, strands, col: { ...s.col, strands } }; }
/** Effective prestress: force, and its moments about the axes (compression above and to the right positive, so strands below give a negative My). */
export function prestressOf(s: RCSection): { P: number; My: number; Mz: number } { return { P: s.strands.reduce((t, b) => t + b.A * b.fse, 0), My: s.strands.reduce((t, b) => t + b.A * b.fse * b.z, 0), Mz: s.strands.reduce((t, b) => t + b.A * b.fse * b.y, 0) }; }
/** Strength needs a known stress in the strands. */
export function needStress(s: RCSection): void { if (s.unbonded && !(s.fse > 0)) throw new Error('The effective stress of the unbonded tendons is not known. Give Effective Stress in Reinforced Section, after all losses; Prestressed Beam covers only pretensioned strands.'); if (s.strands.length && !(s.fse > 0)) throw new Error('The effective stress of the strands is not known. Give Effective Stress in Reinforced Section, or take the section from the output of Prestressed Beam, which calculates the losses.'); }
/** Components that cannot treat unbonded tendons refuse them. */
export function bondedOnly(s: RCSection, why: string): void { if (s.unbonded) throw new Error(`This component does not cover unbonded tendons: ${why}`); }
/** Modulus of rupture (19.2.3.1) [psi]. */
export const ruptureOf = (s: RCSection) => 7.5 * s.lambda * Math.sqrt(s.col.fc);

// ---- strength about an axis ----------------------------------------------------------------------------------------------------
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** All neutral axes with φPn = Pu (compression positive) for a compression side in direction θ. Where φ changes, there can be more than one. */
function axes(s: ColumnSection, theta: number, Pu: number): Point[] {
  const D = reach(s, theta) + reach(s, theta + Math.PI), n = 90, f = (w: number) => { const p = strengthAt(s, theta, D * Math.exp(w)); return p.phi * p.Pn - Pu; }, out: Point[] = []; let a = -7, fa = f(a);
  for (let i = 1; i <= n; i++) { const b = -7 + 16 * i / n, fb = f(b); if (fa < 0 !== fb < 0) { let lo = a, hi = b; const up = fa < 0; for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (f(m) < 0 === up) lo = m; else hi = m; } out.push(strengthAt(s, theta, D * Math.exp((lo + hi) / 2))); } a = b; fa = fb; }
  return out;
}
/**
 * Design strength for a moment in the direction `want` (the angle of the compression side: 90° for compression at the top)
 * with the factored axial force Pu: the neutral axis turns until the moment about the other axis is zero, as in a member that
 * is free to deflect sideways. For a section that is symmetric about the plane of bending it stays perpendicular to it. Of
 * several solutions the one with the smallest moment is returned.
 */
export function strengthAbout(s: ColumnSection, want: number, Pu = 0): Point {
  if (s.unbonded) { const u = s.unbonded; if (Pu !== 0) throw new Error('With unbonded tendons only bending without axial force is covered: the stress of the tendons in Table 20.3.2.4.1 is for that.'); if (u.fse < 0.5 * u.fpu * (1 - 1e-9)) throw new Error(`The effective stress of the unbonded tendons is ${(u.fse / u.fpu).toFixed(2)} fpu. Table 20.3.2.4.1 asks for at least 0.50 fpu (20.3.2.4).`); }
  const lim = axialLimits(s), sy = Math.sin(want), cz = Math.cos(want), along = (p: Point) => p.phi * (p.My * sy + p.Mz * cz), n = (x: number) => `${n3(x / 1000)} kip (${n3(x * 0.00444822)} kN)`;
  if (Pu > lim.phiPmax) throw new Error(`The axial compression Pu = ${n(Pu)} is more than φPn,max = ${n(lim.phiPmax)} (Table 22.4.2.1). No moment can be added.`);
  if (Pu < -lim.phiPt) throw new Error(`The axial tension ${n(-Pu)} is more than φPn = ${n(lim.phiPt)} of all the steel.`);
  const at = (th: number): Point | null => { const l = axes(s, th, Pu).filter(p => along(p) > 0 || th !== want); return l.length ? l.reduce((a, b) => (along(b) < along(a) ? b : a)) : null; }, off = (p: Point | null) => (p ? wrap(Math.atan2(p.My, p.Mz) - want) : NaN);
  const p0 = at(want); if (!p0) throw new Error('With this axial force the section cannot carry a moment in this direction. Interaction Diagram shows what it can carry.'); const H = reach(s, want) + reach(s, want + Math.PI), side = (p: Point) => Math.abs(p.My * cz - p.Mz * sy); if (side(p0) < 1e-7 * s.fc * grossArea(s) * H) return p0;
  let best: Point | null = null, was: [number, number] | null = null;
  for (let i = 0; i <= 36; i++) { const th = want - Math.PI / 2 + Math.PI * i / 36, e = off(at(th)); if (was && was[1] <= 0 && e > 0 && e - was[1] < Math.PI) { let a = was[0], b = th; for (let k = 0; k < 45; k++) { const m = (a + b) / 2; if (off(at(m)) <= 0) a = m; else b = m; } const p = at((a + b) / 2)!; if (Math.abs(off(p)) < 1e-6 && (!best || along(p) < along(best))) best = p; } if (Number.isFinite(e)) was = [th, e]; }
  if (!best) throw new Error('No neutral axis was found for which the moment about the other axis is zero'); return best;
}

// ---- cracking and minimum steel --------------------------------------------------------------------------------------------------
/** Cracking moment of the gross section [lb·in] for compression on the side `want` (one of the four sides), with an axial force P and the effective prestress. */
export function crackingMoment(s: RCSection, want: number, P = 0): { Mcr: number; fr: number; S: number; fpe: number; fa: number; y: number } {
  const q = prestressOf(s), vertical = Math.abs(Math.sin(want)) > 0.5, I = vertical ? s.g.Iy : s.g.Iz, y = reach(s.col, want + Math.PI), S = I / y, sign = vertical ? Math.sign(Math.sin(want)) : Math.sign(Math.cos(want)), fr = ruptureOf(s), fpe = q.P / s.g.A - sign * (vertical ? q.My : q.Mz) / S, fa = P / s.g.A;
  return { Mcr: Math.max(0, (fr + fpe + fa) * S), fr, S, fpe, fa, y };
}
export interface MinSteel { rule: '9.6.1.2' | '9.6.2.1' | '9.6.2.3' | '10.6.1.1' | 'none'; ok: boolean; /** Given and required: area [in²], moment [lb·in] or steel ratio. */ given: number; needed: number; bw: number; d: number; waived: boolean; text: string }
/** Minimum reinforcement: 9.6.1.2 for beams, with the bars in the half of the depth that is in tension, 1.2 Mcr with bonded strands, bonded bars of 0.004 Act with unbonded tendons, 1 % to 8 % with an axial force of 0.10 f′c Ag or more. Mu only serves the exceptions 9.6.1.3 and 9.6.2.2. */
export function minimumSteel(s: RCSection, want: number, p: Point, o: { Pu: number; Mu: number; bw: number; determinate: boolean }): MinSteel {
  const c = s.col, Ast = axialLimits(c).Ast, phiMn = p.phi * Math.hypot(p.My, p.Mz), none: MinSteel = { rule: 'none', ok: true, given: 0, needed: 0, bw: 0, d: 0, waived: false, text: '' };
  if (o.Pu >= 0.1 * c.fc * s.g.A) { if (s.strands.length) return { ...none, text: 'not checked for prestressed compression members' }; const rho = Ast / s.g.A; return { ...none, rule: '10.6.1.1', given: rho, needed: rho > 0.08 ? 0.08 : 0.01, ok: rho >= 0.01 - 1e-9 && rho <= 0.08 + 1e-9 }; }
  if (s.unbonded) { const H = reach(c, want) + reach(c, want + Math.PI), top = reach(c, want), given = s.bars.filter(b => top - b.y * Math.cos(want) - b.z * Math.sin(want) > H / 2).reduce((t, b) => t + b.A, 0), needed = 0.004 * blockArea(c, want + Math.PI, 0)[0]; return { ...none, rule: '9.6.2.3', given, needed, ok: given >= needed * (1 - 1e-9) }; }
  if (s.strands.length) { const M = 1.2 * crackingMoment(s, want, o.Pu).Mcr, ok = phiMn >= M * (1 - 1e-9), waived = !ok && o.Mu > 0 && phiMn >= 2 * o.Mu; return { ...none, rule: '9.6.2.1', given: phiMn, needed: M, ok: ok || waived, waived }; }
  const cy = Math.cos(p.theta), cz = Math.sin(p.theta), h = reach(c, p.theta), at = (b: Bar) => b.y * cy + b.z * cz, tens = s.bars.filter(b => h - at(b) > Math.max(p.c, (h + reach(c, p.theta + Math.PI)) / 2)), As = tens.reduce((t, b) => t + b.A, 0); if (!As) return { ...none, ok: false, rule: '9.6.1.2', text: 'there is no steel in tension' };
  const t1 = tens.reduce((t, b) => t + b.A * at(b), 0) / As, d = h - t1, [A, Qz, Qy] = blockArea(c, p.theta, h - beta1Of(c.fc) * p.c), t2 = A > 0 ? (Qz * cz + Qy * cy) / A : h; let bw = o.bw;
  if (!(bw > 0)) { bw = Infinity; for (let i = 0; i <= 200; i++) bw = Math.min(bw, widthAt(c.rings!, p.theta, t1 + (t2 - t1) * (0.001 + 0.998 * i / 200))); }
  // A flange in tension of a statically determinate member: the smaller of its width and 2 bw (9.6.1.2).
  const bf = o.determinate ? widthAt(c.rings!, p.theta, -reach(c, p.theta + Math.PI) + 1e-6 * h) : 0, b = o.determinate && bf > bw * 1.001 ? Math.min(bf, 2 * bw) : bw, needed = Math.max(3 * Math.sqrt(c.fc), 200) / Math.min(c.fy, 80000) * b * d, ok = As >= needed * (1 - 1e-9), waived = !ok && o.Mu > 0 && phiMn >= 4 / 3 * o.Mu;
  return { ...none, rule: '9.6.1.2', given: As, needed, bw: b, d, ok: ok || waived, waived };
}
