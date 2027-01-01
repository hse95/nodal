/**
 * Fiber sections (distributed plasticity): layouts, section state determination, moment–curvature analysis, and the
 * force-based beam-column element.
 *
 * Section axes as everywhere in Nodal: x along the member, (y, z) in the section. Deformations e = [ε0, κy, κz] with
 *   ε = ε0 + z κy − y κz,   s = [N, My, Mz] = Σ [σ A, z σ A, −y σ A]   (moments are vectors about +y and +z).
 * Plane sections stay plane; shear and torsion are elastic and uncoupled from the fibers.
 *
 * Layouts. Rectangular parts are divided into cells and every cell gets 2 × 2 fibers at its Gauss points, so the area
 * and both second moments of area are exact for any number of cells, and the plastic moment is exact when the neutral
 * axis falls on a cell boundary. Circular parts are rings of equally spaced fibers at the radius √((r1² + r2²)/2),
 * which also makes A and I exact.
 */
import { holesOf, type FiberSection, type Section, type UniaxialMaterial } from './model';
import { REBAR_STATE } from './rebar';
import { NS, UniaxialPoint, checkUniaxial, initialModulus, recoverable, referenceStrain, referenceStress, sweep, mander, Confinement, ManderResult } from './uniaxial';

// ---- layouts -----------------------------------------------------------------------------
const G2 = 0.5 / Math.sqrt(3);
/** Fibers of the rectangle [y0, y1] × [z0, z1] with ny × nz cells of 2 × 2 Gauss points. */
export function rectFibers(y0: number, y1: number, z0: number, z1: number, ny: number, nz: number, mat: number): number[][] {
  const out: number[][] = [], dy = (y1 - y0) / ny, dz = (z1 - z0) / nz;
  for (let i = 0; i < ny; i++) for (let j = 0; j < nz; j++) for (const a of [-G2, G2]) for (const b of [-G2, G2]) out.push([y0 + (i + 0.5 + a) * dy, z0 + (j + 0.5 + b) * dz, dy * dz / 4, mat]);
  return out;
}
/** Fibers of the ring between r0 and r1 with nr rings of nt fibers. */
export function ringFibers(r0: number, r1: number, nr: number, nt: number, mat: number): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < nr; i++) {
    const a = r0 + (r1 - r0) * i / nr, b = r0 + (r1 - r0) * (i + 1) / nr, r = Math.sqrt((a * a + b * b) / 2), A = Math.PI * (b * b - a * a) / nt;
    for (let k = 0; k < nt; k++) { const t = 2 * Math.PI * (k + 0.5) / nt; out.push([r * Math.cos(t), r * Math.sin(t), A, mat]); }
  }
  return out;
}
const isCircle = (p: number[][]): boolean => { const r = Math.hypot(p[0][0], p[0][1]); return p.length >= 12 && p.every(q => Math.abs(Math.hypot(q[0], q[1]) - r) < 1e-6 * r); };
const inside = (poly: number[][], y: number, z: number): boolean => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > z) !== (b[1] > z) && y < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c; }
  return c;
};
/**
 * Fibers of an outline with sloping edges. The depth is cut into layers at every corner and evenly between them; each
 * layer is cut where the edges cross it, and every trapezoid between two edges becomes one or more fibers with its exact
 * area and centroid. The area and the centroid of the section are exact; the second moments converge with the layers.
 */
function slopedFibers(rings: number[][][], zs: number[], H: number, B: number, n: number, mat: number): number[][] {
  const out: number[][] = [];
  for (let j = 0; j + 1 < zs.length; j++) {
    const layers = Math.max(2, Math.ceil(2 * n * (zs[j + 1] - zs[j]) / H));
    for (let k = 0; k < layers; k++) {
      const a = zs[j] + (zs[j + 1] - zs[j]) * k / layers, b = zs[j] + (zs[j + 1] - zs[j]) * (k + 1) / layers, m = (a + b) / 2, h = b - a, cut: { y: number; s: number }[] = [];
      for (const r of rings) r.forEach((p, i) => { const q = r[(i + 1) % r.length]; if ((p[1] > m) !== (q[1] > m)) { const s = (q[0] - p[0]) / (q[1] - p[1]); cut.push({ y: p[0] + s * (m - p[1]), s }); } });
      cut.sort((x, y) => x.y - y.y);
      for (let i = 0; i + 1 < cut.length; i += 2) {
        const L = cut[i], R = cut[i + 1], parts = Math.max(1, Math.round(n * (R.y - L.y) / B)) * 2;
        for (let t = 0; t < parts; t++) {
          // A trapezoid of width w = w0 + w1 ζ at the height ζ from the middle of the layer.
          const edge = (f: number) => ({ y: L.y + (R.y - L.y) * f, s: L.s + (R.s - L.s) * f }), e = edge(t / parts), g = edge((t + 1) / parts), w0 = g.y - e.y, w1 = g.s - e.s, I = h ** 3 / 12;
          out.push([(e.y + g.y) / 2 + (e.s + g.s) / 2 * w1 * I / (w0 * h), m + w1 * I / (w0 * h), w0 * h, mat]);
        }
      }
    }
  }
  return out;
}
/**
 * Fibers of a section of one material from its outline: solid and hollow rectangles, I, channel and angle shapes (any
 * outline with edges parallel to y and z), round bars and tubes; other outlines go through slopedFibers. `n` is the number of cells over the depth and over the
 * width; thin plates have one cell (two rows of fibers) through their thickness. Rolled W shapes have fillets that the outline does
 * not show: the missing area is added at the four web–flange corners, at the centroid of a circular fillet.
 */
export function outlineFibers(sec: Section, n: number, mat = 0): number[][] {
  const sh = sec.shape;
  if (!sh?.outer?.length || sh.standIn) throw new Error(`The section "${sec.name}" has no outline, so it cannot be divided into fibers. Use a section with a shape: a parametric, precast, AISC or Custom Section, or give this one an Outline.`);
  n = Math.max(2, Math.round(n));
  if (isCircle(sh.outer)) {
    const r1 = Math.hypot(sh.outer[0][0], sh.outer[0][1]), r0 = sh.inner ? Math.hypot(sh.inner[0][0], sh.inner[0][1]) : 0;
    return ringFibers(r0, r1, Math.max(2, Math.round(n * (r1 - r0) / (2 * r1))), 4 * Math.max(4, n), mat);
  }
  const holes = holesOf(sh), rings = [sh.outer, ...holes];
  const uniq = (k: number) => rings.flat().map(p => p[k]).sort((a, b) => a - b).filter((x, i, l) => i === 0 || x - l[i - 1] > 1e-9);
  const ys = uniq(0), zs = uniq(1), H = zs[zs.length - 1] - zs[0], B = ys[ys.length - 1] - ys[0], out: number[][] = [];
  if (rings.some(p => p.some((a, i) => { const q = p[(i + 1) % p.length]; return Math.abs(a[0] - q[0]) > 1e-9 && Math.abs(a[1] - q[1]) > 1e-9; }))) return slopedFibers(rings, zs, H, B, n, mat);
  // An even number of cells keeps the centroid of a symmetric section on a cell boundary; one cell through a thin plate.
  const cells = (len: number, all: number) => { if (len < 0.12 * all) return 1; const k = Math.max(2, Math.ceil(n * len / all - 1e-9)); return k + (k % 2); };
  for (let i = 0; i + 1 < ys.length; i++) for (let j = 0; j + 1 < zs.length; j++) {
    const y = (ys[i] + ys[i + 1]) / 2, z = (zs[j] + zs[j + 1]) / 2;
    if (inside(sh.outer, y, z) && !holes.some(p => inside(p, y, z))) out.push(...rectFibers(ys[i], ys[i + 1], zs[j], zs[j + 1], cells(ys[i + 1] - ys[i], B), cells(zs[j + 1] - zs[j], H), mat));
  }
  const A0 = out.reduce((s, f) => s + f[2], 0), dA = sec.A - A0;
  if (sh.outer.length === 12 && !holes.length && dA > 1e-4 * A0 && dA < 0.12 * A0) {
    // Fillet of radius r: area (1 − π/4) r², centroid 0.2234 r from each face.
    const r = Math.sqrt(dA / 4 / (1 - Math.PI / 4)), y = ys[2] + 0.2234 * r, z = zs[2] - 0.2234 * r;
    for (const a of [-1, 1]) for (const b of [-1, 1]) out.push([a * y, b * z, dA / 4, mat]);
  }
  return out;
}

export interface RCOptions {
  /** Unconfined concrete, its strain at peak, residual stress and strain (Kent–Scott–Park, positive numbers). */
  cover: Extract<UniaxialMaterial, { t: 'concrete' }>; core: Extract<UniaxialMaterial, { t: 'concrete' }>; steel: UniaxialMaterial;
  /** Cells over the depth and over the width of the core. */
  nz: number; ny: number;
}
/** Bars as [y, z, area] or [y, z, area, material]; the material is 2 unless given. */
export type Bars = number[][];
/**
 * Reinforced concrete section: cover (material 0), core inside the hoop centerline (material 1) and bars (material 2).
 * The concrete that the bars displace is taken out with a fiber of negative area at each bar.
 */
export function rcRect(b: number, h: number, c: number, bars: Bars, o: RCOptions): { fibers: number[][]; mats: UniaxialMaterial[] } {
  if (!(b > 0 && h > 0) || !(c >= 0) || 2 * c >= Math.min(b, h)) throw new Error('The cover must be smaller than half of the section');
  const f: number[][] = [], y = b / 2 - c, z = h / 2 - c, k = 2;
  f.push(...rectFibers(-y, y, -z, z, o.ny, o.nz, 1));
  if (c > 0) {
    f.push(...rectFibers(-b / 2, b / 2, z, h / 2, o.ny, k, 0), ...rectFibers(-b / 2, b / 2, -h / 2, -z, o.ny, k, 0));
    f.push(...rectFibers(y, b / 2, -z, z, k, o.nz, 0), ...rectFibers(-b / 2, -y, -z, z, k, o.nz, 0));
  }
  return { fibers: withBars(f, bars, (q) => (Math.abs(q[0]) <= y && Math.abs(q[1]) <= z ? 1 : 0), q => Math.abs(q[0]) < b / 2 && Math.abs(q[1]) < h / 2), mats: [o.cover, o.core, o.steel] };
}
export function rcCircle(d: number, c: number, bars: Bars, o: RCOptions): { fibers: number[][]; mats: UniaxialMaterial[] } {
  if (!(d > 0) || !(c >= 0) || 2 * c >= d) throw new Error('The cover must be smaller than half of the section');
  const r = d / 2 - c, nt = 4 * Math.max(4, Math.round(o.ny)), f = ringFibers(0, r, o.nz, nt, 1);
  if (c > 0) f.push(...ringFibers(r, d / 2, 2, nt, 0));
  return { fibers: withBars(f, bars, q => (Math.hypot(q[0], q[1]) <= r ? 1 : 0), q => Math.hypot(q[0], q[1]) < d / 2), mats: [o.cover, o.core, o.steel] };
}
function withBars(f: number[][], bars: Bars, zone: (b: number[]) => number, ok: (b: number[]) => boolean): number[][] {
  for (const q of bars) {
    if (!ok(q)) throw new Error('A bar lies outside the section');
    f.push([q[0], q[1], -q[2], zone(q)], [q[0], q[1], q[2], q[3] ?? 2]);
  }
  return f;
}
/** Bars of a rectangular section: rows at the top (+z) and bottom (−z), and side bars between them on both faces. `dc` is the distance from the face to the bar centers. */
export function rectBars(b: number, h: number, dc: number, nTop: number, aTop: number, nBot: number, aBot: number, nSide: number, aSide: number): Bars {
  const out: Bars = [], y = b / 2 - dc, z = h / 2 - dc, row = (n: number, zz: number, a: number) => { for (let i = 0; i < n; i++) out.push([n === 1 ? 0 : -y + 2 * y * i / (n - 1), zz, a]); };
  row(nTop, z, aTop); row(nBot, -z, aBot);
  for (let i = 1; i <= nSide; i++) { const zz = -z + 2 * z * i / (nSide + 1); out.push([-y, zz, aSide], [y, zz, aSide]); }
  return out;
}
export const circleBars = (d: number, dc: number, n: number, a: number): Bars => Array.from({ length: n }, (_, i) => { const t = 2 * Math.PI * (i + 0.5) / n; return [(d / 2 - dc) * Math.cos(t), (d / 2 - dc) * Math.sin(t), a]; });
/** Steel law of a material: Giuffré–Menegotto–Pinto when `gmp`, else bilinear. */
export const steelLaw = (E: number, fy: number, b: number, gmp: boolean): UniaxialMaterial => (gmp ? { t: 'menegotto', E, fy, b, R0: 20, cR1: 0.925, cR2: 0.15 } : { t: 'bilinear', E, fy, b });

/** Strain penetration of bars into a footing or joint after Priestley, Calvi and Kowalsky (2007): 0.022 fy db, with fy in MPa. */
export const strainPenetration = (fy: number, db: number): number => 0.022 * fy / 1e6 * db;
/**
 * Slip of a bar at the face of a footing against its stress.
 * 'bond': uniform bond stress √fc over the part of the bar that is elastic and √fc/2 where it yields (MPa; Sezen and Setzler
 *   2008). The slip is the strain integrated over these lengths: εs fs db/(8 ub) up to yield, so it grows with the square of
 *   the stress, and then εy fy db/(8 ub) + (εs + εy)(fs − fy) db/(8 ub′).
 * 'fit': the curve that Zhao and Sritharan (2007) fitted to pull-out tests: straight to the slip at yield,
 *   sy = 2.54 [db/8437 · fy/√fc · (2α + 1)]^(1/α) + 0.34 mm with α = 0.4, then curved towards fu at su = 35 sy, with b = 0.5.
 */
export type SlipLaw = 'bond' | 'fit';
/** Depth of the joint over which its concrete deforms [m]: the unit length of the zero-length section of Zhao and Sritharan, taken as one inch. */
export const JOINT_DEPTH = 0.0254;
/** Slip law of a bar over the joint depth. `steel` is the law of the bar in the member, fc the concrete strength of the footing. */
export function barSlip(law: SlipLaw, steel: UniaxialMaterial, db: number, fc: number, depth = JOINT_DEPTH): UniaxialMaterial {
  if (steel.t !== 'rebar' && steel.t !== 'menegotto' && steel.t !== 'bilinear') throw new Error('Bar slip needs a steel law with a yield stress');
  const { E, fy } = steel, ey = fy / E, eu = steel.t === 'rebar' ? steel.esu : 0.1, e0 = steel.t === 'rebar' ? steel.esh : ey, x = [0], f = [0], n = 24;
  const stress = (e: number): number => { if (steel.t !== 'rebar') return fy + steel.b * E * (e - ey); const p = new UniaxialPoint(steel); p.trial(e); return p.stress; };
  let sy: number;
  if (law === 'bond') {
    const ub = Math.sqrt(fc / 1e6) * 1e6; sy = ey * fy * db / (8 * ub);
    for (let i = 1; i <= 10; i++) { x.push(sy * (i / 10) ** 2); f.push(fy * i / 10); }
    for (let i = 1; i <= n; i++) { const e = e0 + (eu - e0) * (i / n) ** 2, s = stress(e); x.push(sy + (e + ey) * (s - fy) * db / (4 * ub)); f.push(s); }
  } else {
    sy = (2.54 * (db * 1000 / 8437 * (fy / 1e6) / Math.sqrt(fc / 1e6) * 1.8) ** 2.5 + 0.34) / 1000; const fu = steel.t === 'rebar' ? steel.fu : 1.5 * fy, m = 34, b = 0.5;
    x.push(sy); f.push(fy);
    for (let i = 1; i <= n; i++) { const q = m * (i / n) ** 2, r = i < n ? q / (m - q) : Infinity, y = r === Infinity ? 1 : r / (1 / (m * b) + r); x.push(sy * (1 + q)); f.push(fy + y * (fu - fy)); }
  }
  return { t: 'slip', x: x.map(q => q / depth), f, k: (law === 'bond' ? 2 : 1) * fy / sy * depth, y: sy / depth };
}
/** A row of bars at the height z above the bottom face. */
export interface BarLayer { z: number; n: number; db: number; fy: number }
export interface RCInput {
  round: boolean; B: number; H: number; cover: number; fc: number; ec0: number; fy: number; db: number; top: number; bottom: number; side: number; layers: BarLayer[];
  dh: number; s: number; legs: number; fyh: number; esu: number; hard: number; cells: number;
  /** Hardening curve of the bars (reinforcing steel law) in place of the straight line with the share `hard`. */
  curve?: { fu: number; esh: number; Esh: number; esu: number };
}
export interface RCSection { fibers: number[][]; mats: UniaxialMaterial[]; bars: Bars; rho: number; confined: ManderResult | null; slip: number; /** The joint with a footing, for a law of the bar slip. */ joint: (law: SlipLaw) => { depth: number; fibers: number[][]; mats: UniaxialMaterial[] } }

/**
 * Reinforced concrete section from its dimensions: cover to the hoop centerline, bars on the perimeter and in layers, core
 * confined after Mander, Priestley and Park. Used by the component and by the models of the laboratory tests.
 */
export function rcSection(p: RCInput): RCSection {
  const { round, B, H, cover: c, fc, ec0, db, dh } = p, ab = Math.PI * db * db / 4, ah = Math.PI * dh * dh / 4, dc = c + (dh + db) / 2, steel = (fy: number): UniaxialMaterial => (p.curve ? { t: 'rebar', E: 200e9, fy, ...p.curve } : steelLaw(200e9, fy, p.hard, true)), laws: UniaxialMaterial[] = [steel(p.fy)], fys = [p.fy];
  if (round && p.layers.length) throw new Error('Layers of bars are for rectangular sections');
  const bars: Bars = round ? circleBars(H, dc, p.top, ab) : rectBars(B, H, dc, p.top, ab, p.bottom, ab, p.side, ab);
  for (const l of p.layers) {
    if (!(l.n >= 1 && l.db > 0 && l.fy > 0)) throw new Error('A layer of bars needs its height, number of bars and diameter, all positive');
    if (!(l.z > c && l.z < H - c)) throw new Error(`The layer at ${(l.z * 1000).toPrecision(4)} mm lies outside the hoops`);
    let k = fys.indexOf(l.fy); if (k < 0) { k = fys.push(l.fy) - 1; laws.push(steel(l.fy)); }
    const y = B / 2 - c - (dh + l.db) / 2, a = Math.PI * l.db * l.db / 4;
    for (let i = 0; i < l.n; i++) bars.push([l.n === 1 ? 0 : -y + 2 * y * i / (l.n - 1), l.z - H / 2, a, 2 + k]);
  }
  if (!bars.length) throw new Error('The section has no bars');
  const rho = bars.reduce((s, q) => s + q[2], 0), Ac = round ? Math.PI * (H / 2 - c) ** 2 : (B - 2 * c) * (H - 2 * c), cover = { t: 'concrete' as const, fc, ec0, fcu: 0, ecu: 0.006 };
  let core = { ...cover, fcu: 0.2 * fc }, confined: ManderResult | null = null;
  if (dh > 0) {
    if (!(p.s > dh)) throw new Error('The hoop spacing must be larger than the hoop diameter');
    const sClear = p.s - dh;
    confined = mander(fc, ec0, p.esu, round ? { shape: 'circle', ds: H - 2 * c, s: p.s, sClear, Asp: ah, fyh: p.fyh, spiral: false, rhoCC: rho / Ac }
      : { shape: 'rect', bc: B - 2 * c, dc: H - 2 * c, s: p.s, sClear, Asx: p.legs * ah, Asy: p.legs * ah, fyh: p.fyh, rhoCC: rho / Ac, w: clearGaps(bars) });
    core = { t: 'concrete', fc: confined.fcc, ec0: confined.ecc, fcu: confined.residual, ecu: confined.ecu };
  }
  const o: RCOptions = { cover, core, steel: laws[0], nz: Math.max(2, p.cells), ny: Math.max(2, Math.round(p.cells / 2)) }, f = round ? rcCircle(H, c, bars, o) : rcRect(B, H, c, bars, o), mats = [...f.mats, ...laws.slice(1)];
  mats.forEach(checkUniaxial);
  const joint = (law: SlipLaw) => {
    // The footing confines the concrete of the joint: the confined strength everywhere, and not less than 80 % of it after the peak.
    const cf = core as Extract<UniaxialMaterial, { t: 'concrete' }>, low = Math.max(0.8 * cf.fc, cf.fcu), conc: UniaxialMaterial = { t: 'concrete', fc: cf.fc, ec0: cf.ec0, fcu: low, ecu: cf.fcu >= low ? cf.ecu : cf.ec0 + (cf.ecu - cf.ec0) * (cf.fc - low) / (cf.fc - cf.fcu) };
    const own: UniaxialMaterial[] = [conc], keys: string[] = [''];
    const fibers = f.fibers.map(q => { if (q[3] < 2) return [q[0], q[1], q[2], 0]; const key = `${q[3]} ${q[2].toPrecision(9)}`; let k = keys.indexOf(key); if (k < 0) { k = keys.push(key) - 1; own.push(barSlip(law, mats[q[3]], Math.sqrt(4 * q[2] / Math.PI), fc)); } return [q[0], q[1], q[2], k]; });
    return { depth: JOINT_DEPTH, fibers, mats: own };
  };
  return { fibers: f.fibers, mats, bars, rho, confined, slip: Math.max(p.top + p.bottom + p.side > 0 ? strainPenetration(p.fy, db) : 0, ...p.layers.map(l => strainPenetration(l.fy, l.db))), joint };
}
/** Clear distances between neighboring bars around the core (the arches of the confinement model). */
function clearGaps(bars: Bars): number[] {
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6, dia = (q: number[]) => Math.sqrt(4 * q[2] / Math.PI), out: number[] = [], ends = (k: 0 | 1) => [Math.min(...bars.map(q => q[k])), Math.max(...bars.map(q => q[k]))];
  for (const [on, along] of [[1, 0], [0, 1]] as [0 | 1, 0 | 1][]) for (const face of on === 1 ? ends(1).reverse() : ends(0).reverse()) {
    const row = bars.filter(q => near(q[on], face)).sort((a, b) => a[along] - b[along]).filter((q, i, l) => i === 0 || !near(q[along], l[i - 1][along]));
    for (let i = 1; i < row.length; i++) out.push(Math.max(0, row[i][along] - row[i - 1][along] - (dia(row[i]) + dia(row[i - 1])) / 2));
  }
  return out;
}

export function sectionSums(s: FiberSection): { A: number; EA: number; EIy: number; EIz: number; yc: number; zc: number } {
  let A = 0, EA = 0, Sy = 0, Sz = 0, Iy = 0, Iz = 0;
  for (const [y, z, a, m] of s.fibers) { const E = initialModulus(s.mats[m]); A += a; EA += E * a; Sy += E * a * y; Sz += E * a * z; Iy += E * a * z * z; Iz += E * a * y * y; }
  const yc = Sy / EA, zc = Sz / EA;
  return { A, EA, EIy: Iy - EA * zc * zc, EIz: Iz - EA * yc * yc, yc, zc };
}

// ---- section state -----------------------------------------------------------------------
/** Fibers sorted by material, with the scales used by the convergence tests. Shared by all sections with the same layout. */
export class CompiledSection {
  readonly n: number; readonly geo: Float64Array; readonly groups: { m: UniaxialMaterial; n0: number; n1: number; more: number }[] = [];
  /** Numbers in the state of one section: NS per fiber, then the longer histories of reinforcing steel. */
  readonly size: number;
  /** Reference forces (N, My, Mz), the initial tangent [nn, ny, nz, yy, yz, zz], and the smallest reference strain of the steel. */
  readonly scale = new Float64Array(3); readonly k0 = new Float64Array(6); readonly eRef: number; readonly ry: number; readonly rz: number;
  /** Only elastic and bilinear laws: then a section stays linear within a strain margin around a known state. */
  readonly piecewise: boolean;
  constructor(readonly def: FiberSection) {
    if (!def.fibers.length) throw new Error(`The fiber section "${def.name}" has no fibers`);
    def.mats.forEach(checkUniaxial); this.piecewise = def.mats.every(m => m.t === 'elastic' || m.t === 'bilinear');
    this.n = def.fibers.length; this.geo = new Float64Array(3 * this.n);
    let i = 0, ry = 0, rz = 0, er = Infinity, erc = Infinity, size = NS * this.n;
    def.mats.forEach((m, k) => {
      const n0 = i, e = referenceStrain(m);
      for (const f of def.fibers) if (f[3] === k) { this.geo.set([f[0], f[1], f[2]], 3 * i++); const p = referenceStress(m) * Math.abs(f[2]); this.scale[0] += p; this.scale[1] += p * Math.abs(f[1]); this.scale[2] += p * Math.abs(f[0]); ry = Math.max(ry, Math.abs(f[0])); rz = Math.max(rz, Math.abs(f[1])); }
      if (i > n0) { this.groups.push({ m, n0, n1: i, more: size }); if (m.t === 'rebar') size += REBAR_STATE * (i - n0); if (m.t === 'concrete') erc = Math.min(erc, e); else if (e > 0) er = Math.min(er, e); }
    });
    if (i !== this.n) throw new Error(`The fiber section "${def.name}" refers to a material that is not in its list`);
    this.eRef = Number.isFinite(er) ? er : Number.isFinite(erc) ? erc : 2e-3; this.ry = ry; this.rz = rz;
    const acc = new Float64Array(9), c = new Float64Array(size), t = new Float64Array(size); this.size = size;
    this.eval(0, 0, 0, c, t, 0, acc);
    for (let j = 0; j < 6; j++) this.k0[j] = acc[3 + j];
    // A layout with all fibers on one line has no bending stiffness about it: keep the scales positive.
    const big = Math.max(this.scale[1], this.scale[2]) || this.scale[0]; for (const j of [1, 2]) if (!(this.scale[j] > 1e-9 * big)) this.scale[j] = big;
  }
  eval(e0: number, ky: number, kz: number, c: Float64Array, t: Float64Array, base: number, acc: Float64Array): void {
    acc.fill(0);
    for (const g of this.groups) sweep(g.m, this.geo, g.n0, g.n1, e0, ky, kz, c, t, base, acc, g.more);
  }
  recoverable(t: Float64Array, base: number): number {
    let u = 0;
    for (const g of this.groups) for (let i = g.n0; i < g.n1; i++) u += recoverable(g.m, t, base + NS * i) * this.geo[3 * i + 2];
    return u;
  }
  /** Smallest strain change that can make a fiber yield from this state (piecewise linear laws only). */
  margin(t: Float64Array, base: number): number {
    let d = Infinity;
    for (const g of this.groups) if (g.m.t === 'bilinear') { const { E, b, fy } = g.m, y = (1 - b) * fy, k = E * (1 - b); for (let i = g.n0; i < g.n1; i++) { const o = base + NS * i, x = t[o + 1] - b * E * t[o]; const q = (y - Math.abs(x)) / k; if (q < d) d = q; } }
    return Math.max(0, d);
  }
  /** Strain demand: largest fiber strain (on the box around the fibers) over the reference strain of the steel. */
  demand(e0: number, ky: number, kz: number): number { return (Math.abs(e0) + Math.abs(ky) * this.rz + Math.abs(kz) * this.ry) / this.eRef; }
}
/** Inverse (6 numbers, upper triangle) of a section tangent. Pivots below 1e-5 of the initial stiffness are held at that value: this keeps the iteration regular when every fiber yields, and changes the tangent only, not the equilibrium. */
export function invertSection(k: Float64Array, ko: number, k0: Float64Array, f: Float64Array, fo: number): void {
  const tol = 1e-5, p = (x: number, r: number) => (Math.abs(x) > tol * r ? x : tol * r);
  const d0 = p(k[ko], k0[0]), l1 = k[ko + 1] / d0, l2 = k[ko + 2] / d0;
  const d1 = p(k[ko + 3] - l1 * l1 * d0, k0[3] || k0[5]), l3 = (k[ko + 4] - l1 * l2 * d0) / d1, d2 = p(k[ko + 5] - l2 * l2 * d0 - l3 * l3 * d1, k0[5] || k0[3]);
  // L⁻¹ = [[1,0,0],[−l1,1,0],[l1 l3 − l2, −l3, 1]], F = L⁻ᵀ D⁻¹ L⁻¹
  const a = -l1, b = l1 * l3 - l2, c = -l3, i0 = 1 / d0, i1 = 1 / d1, i2 = 1 / d2;
  f[fo] = i0 + a * a * i1 + b * b * i2; f[fo + 1] = a * i1 + b * c * i2; f[fo + 2] = b * i2; f[fo + 3] = i1 + c * c * i2; f[fo + 4] = c * i2; f[fo + 5] = i2;
}

// ---- moment–curvature ----------------------------------------------------------------------
export interface MKOptions {
  /** Axial force, tension positive [N], angle of the moment vector from +y towards +z [rad], and the curvatures to pass through [1/m]. */
  N: number; angle: number; path: number[];
  /** Largest curvature increment [1/m] (0 = the largest curvature / 200). */
  dk?: number;
  /** Stop limits: concrete compression strain, steel tension strain, and drop of the moment to this share of the peak (0 = none). */
  ecu?: number; esu?: number; drop?: number;
}
export interface MKPoint { k: number; M: number }
export interface MKResult {
  /** Curvature, moment, axial strain, and the largest concrete compression strain and steel strain at every point. */
  k: number[]; M: number[]; e0: number[]; ec: number[]; es: number[];
  /** Curvature about the perpendicular axis at every point (zero for a symmetric section). */
  kq: number[];
  /** First yield (steel at fy/E, or concrete at its peak strain), the equal-area idealization, and the end of the curve. */
  first: (MKPoint & { why: string }) | null; yield: MKPoint | null; ultimate: MKPoint & { why: string }; peak: MKPoint; EI: number; converged: boolean;
}
/**
 * Moment–curvature analysis with a constant axial force. The curvature about the axis at `angle` is prescribed, and the
 * axial strain and the curvature about the perpendicular axis follow from N = given and a zero perpendicular moment.
 */
export function momentCurvature(def: FiberSection, o: MKOptions): MKResult {
  const s = new CompiledSection(def), c = new Float64Array(s.size), t = new Float64Array(s.size), acc = new Float64Array(9), ca = Math.cos(o.angle), sa = Math.sin(o.angle);
  const kmax = Math.max(0, ...o.path.map(Math.abs)), dk = o.dk && o.dk > 0 ? o.dk : kmax / 200;
  if (!(kmax > 0)) throw new Error('Give a curvature larger than zero');
  let e0 = 0, kq = 0, k = 0;
  const at = (kk: number, a: number, q: number) => s.eval(a, kk * ca - q * sa, kk * sa + q * ca, c, t, 0, acc);
  const M = () => acc[1] * ca + acc[2] * sa, Mq = () => -acc[1] * sa + acc[2] * ca, mRef = Math.max(s.scale[1], s.scale[2]);
  const solve = (kk: number): boolean => {
    let a = e0, q = kq;
    for (let it = 0; it < 60; it++) {
      at(kk, a, q);
      const r0 = o.N - acc[0], r1 = -Mq(), e = Math.abs(r0) / s.scale[0] + Math.abs(r1) / mRef;
      if (e < 1e-11) { e0 = a; kq = q; return true; }
      const kn = acc[3] || 1e-10 * s.k0[0], nq = -acc[4] * sa + acc[5] * ca, qq = acc[6] * sa * sa - 2 * acc[7] * sa * ca + acc[8] * ca * ca;
      const D = kn * qq - nq * nq;
      if (Math.abs(D) > 1e-14 * s.k0[0] * Math.max(s.k0[3], s.k0[5])) { a += (qq * r0 - nq * r1) / D; q += (kn * r1 - nq * r0) / D; } else a += r0 / kn;
      if (!Number.isFinite(a) || !Number.isFinite(q)) return false;
      if (it === 59 && e < 1e-8) { e0 = a; kq = q; return true; }
    }
    return false;
  };
  const strains = () => {
    let ec = 0, es = 0, yielded = 0;
    for (const g of s.groups) for (let i = g.n0; i < g.n1; i++) {
      if (s.geo[3 * i + 2] < 0) continue;
      const e = t[NS * i], r = referenceStrain(g.m);
      if (g.m.t === 'concrete') { if (-e > ec) ec = -e; if (-e / r > yielded) yielded = -e / r; } else { es = Math.max(es, Math.abs(e)); if (r > 0) yielded = Math.max(yielded, Math.abs(e) / r); }
    }
    return { ec, es, yielded };
  };
  const out: MKResult = { k: [], M: [], e0: [], ec: [], es: [], kq: [], first: null, yield: null, ultimate: { k: 0, M: 0, why: '' }, peak: { k: 0, M: 0 }, EI: s.k0[3] * ca * ca + 2 * s.k0[4] * sa * ca + s.k0[5] * sa * sa, converged: true };
  const push = () => { const q = strains(), m = M(); out.k.push(k); out.M.push(m); out.e0.push(e0); out.ec.push(q.ec); out.es.push(q.es); out.kq.push(kq); if (Math.abs(m) > Math.abs(out.peak.M)) out.peak = { k, M: m }; return q; };
  // The axial force first, in steps, without curvature.
  const Nfull = o.N; let ok = true;
  for (let i = 1; i <= 10 && ok; i++) { o = { ...o, N: Nfull * i / 10 }; ok = solve(0); if (ok) c.set(t); }
  if (!ok) throw new Error('The section cannot carry this axial force: no equilibrium was found at zero curvature.');
  let q0 = push(); const why0 = 'the end of the curvature path';
  let prev = q0.yielded, stop = '';
  for (const target of o.path) {
    const n = Math.max(1, Math.ceil(Math.abs(target - k) / dk - 1e-9)), from = k;
    for (let i = 1; i <= n && !stop; i++) {
      const kk = from + (target - from) * i / n;
      if (!solve(kk)) { stop = 'no equilibrium was found with this axial force'; out.converged = false; break; }
      const kOld = k, mOld = out.M[out.M.length - 1];
      k = kk; c.set(t); q0 = push();
      if (!out.first && q0.yielded >= 1) {
        const f = q0.yielded > prev ? (1 - prev) / (q0.yielded - prev) : 1;
        out.first = { k: kOld + f * (k - kOld), M: mOld + f * (out.M[out.M.length - 1] - mOld), why: 'first yield' };
      }
      prev = q0.yielded;
      const m = Math.abs(out.M[out.M.length - 1]);
      if (o.ecu && q0.ec >= o.ecu) stop = 'the concrete reached its ultimate strain';
      else if (o.esu && q0.es >= o.esu) stop = 'the steel reached its ultimate strain';
      else if (o.drop && o.path.length === 1 && m < o.drop * Math.abs(out.peak.M)) stop = `the moment fell to ${(100 * o.drop).toFixed(0)} % of its peak`;
    }
    if (stop) break;
  }
  out.ultimate = { k, M: out.M[out.M.length - 1], why: stop || why0 };
  // Equal-area bilinear idealization of a monotonic curve through the first yield point: elastic at M'y/κ'y, then flat.
  if (out.first && o.path.length === 1) {
    let area = 0; for (let i = 1; i < out.k.length; i++) area += (out.M[i] + out.M[i - 1]) / 2 * (out.k[i] - out.k[i - 1]);
    const K = out.first.M / out.first.k, ku = k, disc = ku * ku - 2 * area / K;
    if (K > 0 && disc >= 0) { const ky = ku - Math.sign(ku) * Math.sqrt(disc); if (Math.abs(ky) >= 0.5 * Math.abs(out.first.k)) out.yield = { k: ky, M: K * ky }; }
  }
  return out;
}

// ---- force-based element -------------------------------------------------------------------
/** Gauss–Lobatto points and weights on [0, 1]. */
export function gaussLobatto(n: number): { x: number[]; w: number[] } {
  const m = n - 1, x: number[] = [], w: number[] = [];
  for (let i = 0; i < n; i++) {
    // Newton iteration for the roots of (1 − t²) P'm(t), from the Chebyshev–Lobatto points.
    let t = -Math.cos(Math.PI * i / m), P = 0;
    for (let it = 0; it < 100; it++) {
      let p0 = 1, p1 = t;
      for (let k = 2; k <= m; k++) { const p2 = ((2 * k - 1) * t * p1 - (k - 1) * p0) / k; p0 = p1; p1 = p2; }
      P = p1;
      const d = (t * p1 - p0) / (n * p1);
      t -= d;
      if (Math.abs(d) < 1e-16) break;
    }
    x.push((t + 1) / 2); w.push(1 / (m * n * P * P));
  }
  x[0] = 0; x[m] = 1;
  return { x, w };
}

/** Section row (N 0, My 1, Mz 2) that each basic force [N, MzI, MzJ, MyI, MyJ] produces. */
const ROW = [0, 2, 2, 1, 1];
/** Position of (i, j) in the upper triangle of a 3 × 3 matrix. */
const TRI = [0, 1, 2, 1, 3, 4, 2, 4, 5];
/**
 * Force-based beam-column element on the simply supported basic system (Spacone, Filippou and Taucer 1996; Neuenhofer
 * and Filippou 1997). Basic forces q = [N, MzI, MzJ, MyI, MyJ, T], deformations v = [elongation, θzI, θzJ, θyI, θyJ,
 * twist] relative to the chord.
 *
 * Equilibrium holds exactly at every section: s(ξ) = b(ξ) q + sp(ξ), with sp from the member loads on a simple span,
 *   N = N,  My = (ξ − 1) MyI + ξ MyJ,  Mz = (ξ − 1) MzI + ξ MzJ.
 * Compatibility in the mean: v = Σ w L bᵀ e + (elastic shear) + (free thermal deformation), over Gauss–Lobatto points.
 * For given v, Newton's method on (q, e) satisfies compatibility at every iteration and drives s(e) − b q − sp to zero.
 */
export class FiberElement {
  /** Points in all, points along the element (the joints at the ends come after them), positions, and lengths they stand for. */
  readonly nip: number; readonly main: number; readonly xi: Float64Array; readonly wL: Float64Array; private readonly secs: CompiledSection[];
  /** Basic forces and their committed values; section deformations and forces per point. */
  readonly q = new Float64Array(6); readonly qc = new Float64Array(6);
  readonly e: Float64Array; readonly ec: Float64Array; readonly s: Float64Array; readonly sc: Float64Array;
  /** Basic tangent (5 × 5, bending and axial) of the trial state. */
  readonly kb = new Float64Array(25);
  readonly kt: number;
  private readonly ht: Float64Array; private readonly hc: Float64Array; private readonly ks: Float64Array; private readonly ksc: Float64Array;
  private readonly fs: Float64Array; private readonly de: Float64Array; private readonly free: number[]; private readonly stride: number;
  private readonly F = new Float64Array(25); private readonly r = new Float64Array(5); private readonly dq = new Float64Array(5);
  private readonly acc = new Float64Array(9); private readonly v5 = new Float64Array(5); private readonly vc = new Float64Array(6); private readonly fsh: number[];
  private readonly spc: Float64Array; private readonly spw: Float64Array;
  /** Section states computed fiber by fiber so far (for the statistics). */
  static sweeps = 0;
  /** Anchor of each section: the deformation, forces and stored energy of the fiber states in hc, and the strain margin within which the section stays linear. */
  private readonly ea: Float64Array; private readonly sa: Float64Array; private readonly ua: Float64Array; private readonly mg: Float64Array; private readonly swept: Uint8Array;
  /**
   * @param GJ torsional rigidity, @param GAy @param GAz shear rigidities (0 = no shear deformation)
   * @param released released basic forces (true = always zero)
   */
  constructor(readonly sec: CompiledSection, readonly L: number, nip: number, readonly GJ: number, GAy: number, GAz: number, readonly released: boolean[] = [], slip: [number, number] = [0, 0], joint: { sec: CompiledSection; depth: number; ends: [boolean, boolean] } | null = null) {
    const g = gaussLobatto(nip), at = [0, 1].filter(i => joint?.ends[i]); this.main = nip; nip += at.length; this.nip = nip;
    this.xi = Float64Array.from([...g.x, ...at]); this.wL = Float64Array.from([...g.w.map(w => w * L), ...at.map(() => joint!.depth)]); this.secs = [...g.x.map(() => sec), ...at.map(() => joint!.sec)];
    // Strain penetration: the end section keeps its deformation over a further length inside the footing, which turns and stretches the end of the member.
    this.wL[0] += slip[0]; this.wL[this.main - 1] += slip[1];
    this.stride = Math.max(...this.secs.map(q => q.size));
    this.e = new Float64Array(3 * nip); this.ec = new Float64Array(3 * nip); this.s = new Float64Array(3 * nip); this.sc = new Float64Array(3 * nip);
    this.ht = new Float64Array(nip * this.stride); this.hc = new Float64Array(nip * this.stride);
    this.ks = new Float64Array(6 * nip); this.ksc = new Float64Array(6 * nip); this.fs = new Float64Array(6 * nip); this.de = new Float64Array(3 * nip); this.spc = new Float64Array(3 * nip); this.spw = new Float64Array(3 * nip);
    this.ea = new Float64Array(3 * nip); this.sa = new Float64Array(3 * nip); this.ua = new Float64Array(nip); this.swept = new Uint8Array(nip); this.mg = Float64Array.from(this.secs, q => (q.piecewise ? q.margin(this.hc, 0) : -1));
    this.free = [0, 1, 2, 3, 4].filter(i => !released[i]); this.kt = released[5] ? 0 : GJ / L;
    this.fsh = [GAy > 0 ? 1 / (GAy * L) : 0, GAz > 0 ? 1 / (GAz * L) : 0];
    for (let i = 0; i < nip; i++) for (let j = 0; j < 6; j++) { this.ks[6 * i + j] = this.secs[i].k0[j]; this.ksc[6 * i + j] = this.secs[i].k0[j]; }
    this.tangent();
  }
  private sections(): void {
    const { e, ea, sa, s, ks } = this;
    for (let i = 0; i < this.nip; i++) {
      const o = 3 * i, sec = this.secs[i], k = sec.k0;
      if (this.mg[i] > 0) {
        // No fiber can yield within the margin: the section is linear from its anchor.
        const a = e[o] - ea[o], b = e[o + 1] - ea[o + 1], c = e[o + 2] - ea[o + 2];
        if (Math.abs(a) + Math.abs(b) * sec.rz + Math.abs(c) * sec.ry < this.mg[i]) {
          s[o] = sa[o] + k[0] * a + k[1] * b + k[2] * c; s[o + 1] = sa[o + 1] + k[1] * a + k[3] * b + k[4] * c; s[o + 2] = sa[o + 2] + k[2] * a + k[4] * b + k[5] * c;
          for (let j = 0; j < 6; j++) ks[6 * i + j] = k[j];
          this.swept[i] = 0; continue;
        }
      }
      this.swept[i] = 1; FiberElement.sweeps++;
      sec.eval(this.e[3 * i], this.e[3 * i + 1], this.e[3 * i + 2], this.hc, this.ht, i * this.stride, this.acc);
      for (let j = 0; j < 3; j++) this.s[3 * i + j] = this.acc[j];
      for (let j = 0; j < 6; j++) this.ks[6 * i + j] = this.acc[3 + j];
    }
  }
  /** Element flexibility from the section tangents (F), with the elastic shear part. */
  private flexibility(): void {
    const { F, fs, xi, wL, nip } = this;
    F.fill(0);
    for (let i = 0; i < nip; i++) {
      invertSection(this.ks, 6 * i, this.secs[i].k0, fs, 6 * i);
      const a = xi[i] - 1, b = xi[i], c = C5; c[0] = 1; c[1] = a; c[2] = b; c[3] = a; c[4] = b;
      for (let m = 0; m < 5; m++) for (let n = m; n < 5; n++) F[5 * m + n] += wL[i] * c[m] * c[n] * fs[6 * i + TRI[3 * ROW[m] + ROW[n]]];
    }
    const [fy, fz] = this.fsh;
    F[6] += fy; F[7] += fy; F[12] += fy; F[18] += fz; F[19] += fz; F[24] += fz;
    for (let m = 0; m < 5; m++) for (let n = 0; n < m; n++) F[5 * m + n] = F[5 * n + m];
  }
  /** Basic tangent = inverse flexibility on the forces that are not released. */
  private tangent(): boolean { this.flexibility(); return invertOn(this.F, this.free, this.kb); }
  private demandS(i: number, q: Float64Array, sp: Float64Array, j: number): number {
    const a = this.xi[i] - 1, b = this.xi[i];
    return (j === 0 ? q[0] : j === 1 ? a * q[3] + b * q[4] : a * q[1] + b * q[2]) + sp[3 * i + j];
  }
  /** Newton iterations for the target deformation v; returns the last section force error (relative), or NaN. */
  private newton(v: Float64Array, sp: Float64Array, maxIt: number, tol: number): number {
    const { nip, wL, xi, fs, F, r, dq, q, e, s, de, secs, free } = this;
    let err = Infinity;
    for (let it = 0; it < maxIt; it++) {
      this.flexibility();
      for (let j = 0; j < 5; j++) r[j] = v[j];
      r[1] -= this.fsh[0] * (q[1] + q[2]); r[2] -= this.fsh[0] * (q[1] + q[2]); r[3] -= this.fsh[1] * (q[3] + q[4]); r[4] -= this.fsh[1] * (q[3] + q[4]);
      for (let i = 0; i < nip; i++) {
        const d0 = this.demandS(i, q, sp, 0) - s[3 * i], d1 = this.demandS(i, q, sp, 1) - s[3 * i + 1], d2 = this.demandS(i, q, sp, 2) - s[3 * i + 2], o = 6 * i;
        const e0 = fs[o] * d0 + fs[o + 1] * d1 + fs[o + 2] * d2, e1 = fs[o + 1] * d0 + fs[o + 3] * d1 + fs[o + 4] * d2, e2 = fs[o + 2] * d0 + fs[o + 4] * d1 + fs[o + 5] * d2;
        de[3 * i] = e0; de[3 * i + 1] = e1; de[3 * i + 2] = e2;
        const t0 = wL[i] * (e[3 * i] + e0), t1 = wL[i] * (e[3 * i + 1] + e1), t2 = wL[i] * (e[3 * i + 2] + e2), a = xi[i] - 1, b = xi[i];
        r[0] -= t0; r[1] -= a * t2; r[2] -= b * t2; r[3] -= a * t1; r[4] -= b * t1;
      }
      if (!solveOn(F, r, free, dq)) return NaN;
      for (const j of free) q[j] += dq[j];
      for (let i = 0; i < nip; i++) {
        const a = xi[i] - 1, b = xi[i], o = 6 * i, d0 = dq[0], d1 = a * dq[3] + b * dq[4], d2 = a * dq[1] + b * dq[2];
        e[3 * i] += de[3 * i] + fs[o] * d0 + fs[o + 1] * d1 + fs[o + 2] * d2;
        e[3 * i + 1] += de[3 * i + 1] + fs[o + 1] * d0 + fs[o + 3] * d1 + fs[o + 4] * d2;
        e[3 * i + 2] += de[3 * i + 2] + fs[o + 2] * d0 + fs[o + 4] * d1 + fs[o + 5] * d2;
      }
      this.sections();
      const old = err; err = 0;
      for (let i = 0; i < nip; i++) for (let j = 0; j < 3; j++) err = Math.max(err, Math.abs(this.demandS(i, q, sp, j) - s[3 * i + j]) / secs[i].scale[j]);
      if (!Number.isFinite(err)) return NaN;
      if (err < tol || (it > 8 && err < 1e-8 && err > 0.5 * old)) return err;
    }
    return err;
  }
  /**
   * Trial state for the basic deformations v (free thermal deformation already taken off) and the section forces sp of
   * the member loads (3 per point). Returns false when no equilibrium was found; the caller then cuts its step.
   */
  update(v: Float64Array, sp: Float64Array): boolean {
    const tol = 1e-8, ok = (x: number) => x < 1e-7;
    this.q[5] = this.kt * v[5];
    for (let j = 0; j < 5; j++) this.v5[j] = v[j];
    let err = this.newton(this.v5, sp, 25, tol);
    if (!ok(err)) for (const n of [4, 16, 64]) {
      // Approach the target from the committed state in equal parts; the materials still see one step from the committed state.
      this.restart(); err = 0;
      for (let k = 1; k <= n && ok(err); k++) {
        const f = k / n;
        for (let j = 0; j < 5; j++) this.v5[j] = this.vc[j] + f * (v[j] - this.vc[j]);
        for (let j = 0; j < sp.length; j++) this.spw[j] = this.spc[j] + f * (sp[j] - this.spc[j]);
        err = this.newton(this.v5, this.spw, 40, tol);
      }
      if (ok(err)) break;
    }
    this.q[5] = this.kt * v[5];
    if (!ok(err)) return false;
    for (let j = 0; j < 6; j++) this.vt[j] = v[j];
    this.spt = sp;
    return this.tangent();
  }
  private readonly vt = new Float64Array(6); private spt: Float64Array | null = null;
  private restart(): void { this.q.set(this.qc); this.e.set(this.ec); this.s.set(this.sc); this.ks.set(this.ksc); this.swept.fill(0); }
  /** Back to the committed state. */
  revert(): void { this.restart(); this.vt.set(this.vc); this.spt = null; this.tangent(); }
  /** Accept the trial state. Returns the work of the section forces in this step, and the part of it done by the member loads. */
  commit(): { work: number; load: number } {
    let work = 0, load = 0;
    for (let i = 0; i < this.nip; i++) for (let j = 0; j < 3; j++) {
      const k = 3 * i + j, d = this.wL[i] * (this.e[k] - this.ec[k]);
      work += 0.5 * (this.s[k] + this.sc[k]) * d; if (this.spt) load += 0.5 * (this.spt[k] + this.spc[k]) * d;
    }
    work += 0.5 * (this.q[5] + this.qc[5]) * (this.vt[5] - this.vc[5]) + this.shearEnergy(this.q) - this.shearEnergy(this.qc);
    for (let i = 0; i < this.nip; i++) if (this.swept[i]) {
      const b = i * this.stride, sec = this.secs[i]; this.hc.set(this.ht.subarray(b, b + this.stride), b); this.swept[i] = 0;
      if (sec.piecewise) { this.mg[i] = sec.margin(this.hc, b); this.ua[i] = sec.recoverable(this.hc, b); for (let j = 3 * i; j < 3 * i + 3; j++) { this.ea[j] = this.e[j]; this.sa[j] = this.s[j]; } }
    }
    this.qc.set(this.q); this.ec.set(this.e); this.sc.set(this.s); this.ksc.set(this.ks); this.vc.set(this.vt); if (this.spt) this.spc.set(this.spt);
    return { work, load };
  }
  private shearEnergy(q: Float64Array): number { return 0.5 * (this.fsh[0] * (q[1] + q[2]) ** 2 + this.fsh[1] * (q[3] + q[4]) ** 2); }
  /** Energy given back on unloading: fibers, shear and torsion (committed state). */
  stored(): number {
    let u = this.shearEnergy(this.qc) + (this.kt > 0 ? this.qc[5] ** 2 / (2 * this.kt) : 0);
    for (let i = 0; i < this.nip; i++) {
      if (!this.secs[i].piecewise) { u += this.wL[i] * this.secs[i].recoverable(this.hc, i * this.stride); continue; }
      // Σ σ²/(2E) A from the anchor: Ua + sa·Δe + ½ Δe·k0·Δe (exact for one modulus per fiber).
      let w = this.ua[i]; for (let j = 3 * i; j < 3 * i + 3; j++) w += 0.5 * (this.sa[j] + this.sc[j]) * (this.ec[j] - this.ea[j]);
      u += this.wL[i] * w;
    }
    return u;
  }
  /** Largest strain demand over the points (1 = first yield of the reference material). */
  demand(i: number): number { return this.secs[i].demand(this.ec[3 * i], this.ec[3 * i + 1], this.ec[3 * i + 2]); }
  /** True when a section has lost its bending or axial stiffness or softens (committed state). */
  softening(): boolean {
    for (let i = 0; i < this.main; i++) { const a = this.ksc[6 * i], b = this.ksc[6 * i + 3], c = this.ksc[6 * i + 5], d = this.ksc[6 * i + 1], g = this.ksc[6 * i + 2]; if (a < 0 || (a > 0 && (b - d * d / a < -1e-6 * this.sec.k0[3] || c - g * g / a < -1e-6 * this.sec.k0[5]))) return true; }
    return false;
  }
}
const C5 = new Float64Array(5), W = new Float64Array(50);
/** Solve F x = r on the rows and columns in `idx` (5 × 5, symmetric but maybe indefinite: elimination with pivoting). Other entries of x are 0. */
function solveOn(F: Float64Array, r: Float64Array, idx: number[], x: Float64Array): boolean {
  const n = idx.length;
  for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) W[6 * i + j] = F[5 * idx[i] + idx[j]]; W[6 * i + 5] = r[idx[i]]; }
  x.fill(0);
  for (let c = 0; c < n; c++) {
    let p = c; for (let i = c + 1; i < n; i++) if (Math.abs(W[6 * i + c]) > Math.abs(W[6 * p + c])) p = i;
    if (!(Math.abs(W[6 * p + c]) > 0)) return false;
    if (p !== c) for (let j = 0; j < 6; j++) { const t = W[6 * p + j]; W[6 * p + j] = W[6 * c + j]; W[6 * c + j] = t; }
    for (let i = c + 1; i < n; i++) { const f = W[6 * i + c] / W[6 * c + c]; if (f !== 0) { for (let j = c; j < n; j++) W[6 * i + j] -= f * W[6 * c + j]; W[6 * i + 5] -= f * W[6 * c + 5]; } }
  }
  for (let i = n - 1; i >= 0; i--) { let s = W[6 * i + 5]; for (let j = i + 1; j < n; j++) s -= W[6 * i + j] * x[idx[j]]; x[idx[i]] = s / W[6 * i + i]; }
  return true;
}
const UNIT = new Float64Array(5), COL = new Float64Array(5);
function invertOn(F: Float64Array, idx: number[], K: Float64Array): boolean {
  K.fill(0);
  for (const c of idx) { UNIT.fill(0); UNIT[c] = 1; if (!solveOn(F, UNIT, idx, COL)) return false; for (const i of idx) K[5 * i + c] = COL[i]; }
  for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) { const a = (K[5 * i + j] + K[5 * j + i]) / 2; if (!Number.isFinite(a)) return false; K[5 * i + j] = a; K[5 * j + i] = a; }
  return true;
}
export { mander };
export type { Confinement, ManderResult };
