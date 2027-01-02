/**
 * Structural model data: materials, cross-sections, the geometry-level parts
 * produced by graph components, and the node/element model the solver works on.
 *
 * Internal units are strict SI: N, m, kg, s, K (so stresses are Pa and moments
 * N*m). Conversion to the display system happens only at component inputs and
 * outputs (see units.ts).
 *
 * Local member axes
 *   x  from the start node to the end node.
 *   z  the "up" direction of the cross-section: global Z made perpendicular to
 *      x (for vertical members: y = global Y instead). A reference vector, if
 *      given, replaces global Z. The pair (y, z) is then rotated about x by
 *      the orientation angle (right-hand rule).
 *   y  = z cross x, so (x, y, z) is right-handed.
 *   Iy is the second moment of area for bending about y (deflection along z),
 *   so for a beam under gravity Iy is the strong-axis value.
 */
import { touchingFaces } from './touch';
import { badPart } from './finite';
import type { CreepLaw } from './creep';
import { orientSolid, outerFaces, growFace } from './solid';
import { pickFaces, areaOf, spreadLoads, rigidTerms, distributingTerms, shellEdgeTerms, FaceRule, FECoupling, CouplingPart } from './faces';
import { V3, v, sub, unit, cross, dot, len, mul, add, xPoint, xRotate, Plane } from '../geom/vec';

export interface Material {
  k: 'material'; name: string;
  E: number;      // Young's modulus [Pa]
  G: number;      // shear modulus [Pa]
  nu: number;     // Poisson's ratio [-]
  rho: number;    // density [kg/m3]
  fy: number;     // yield / characteristic strength used for the simplified utilization [Pa]
  alpha: number;  // coefficient of thermal expansion [1/K]
  /** Creep and shrinkage (used by the staged construction analysis only). */
  creep?: CreepLaw;
}
/**
 * Outline of a section in (y, z) about its centroid: the outer face, the hole of a hollow section, and any more holes.
 * `standIn` marks a rectangle that only stands for the real shape: a section given by its properties alone.
 */
export interface SectionShape { outer: number[][]; inner?: number[][]; more?: number[][][]; standIn?: boolean }
export const holesOf = (s: SectionShape): number[][][] => (s.inner ? [s.inner, ...(s.more ?? [])] : []);
export interface Section {
  k: 'section'; name: string;
  A: number;      // area [m2]
  Iy: number;     // second moment about local y [m4]
  Iz: number;     // second moment about local z [m4]
  J: number;      // St. Venant torsion constant [m4]
  /** Product of inertia, the integral of y z over the area [m4]. Missing when y and z are the principal axes (one axis of symmetry is enough for that). */
  Iyz?: number;
  Asy: number;    // shear area for shear along y [m2]
  Asz: number;    // shear area for shear along z [m2]
  cy: number;     // extreme-fiber distance along y [m]
  cz: number;     // extreme-fiber distance along z [m]
  /** Outline used to draw the section in 3D: polygon(s) in (y, z). */
  shape?: SectionShape;
  /** Plastic section moduli for bending about local y and z [m3], where known (plastic hinges use Mp = Z fy). */
  Zy?: number; Zz?: number;
}
/** A section in its principal axes y' = c y + s z and z' = -s y + c z, where the product of inertia is zero. */
export interface PrincipalSection { c: number; s: number; sec: Section }
/**
 * Principal axes of a section, or null when y and z are principal already. The shear areas are estimates for shear along y and z;
 * their flexibilities 1/A are turned into the principal axes, without the small coupling between the two.
 */
export function principalSection(q: Section): PrincipalSection | null {
  if (!q.Iyz) return null;
  const a = Math.atan2(2 * q.Iyz, q.Iz - q.Iy) / 2, c = Math.cos(a), s = Math.sin(a), turn = (u: number, w: number) => (q.Asy > 0 && q.Asz > 0 ? 1 / (u * u / q.Asy + w * w / q.Asz) : 0);
  return { c, s, sec: { ...q, Iyz: undefined, Iy: c * c * q.Iy + s * s * q.Iz - 2 * c * s * q.Iyz, Iz: c * c * q.Iz + s * s * q.Iy + 2 * c * s * q.Iyz, Asy: turn(c, s), Asz: turn(s, c) } };
}
/** Product of inertia to store: values that are only rounding error are left out, so that a symmetric section keeps exactly its two inertias. */
export const productOfInertia = (Iyz: number, Iy: number, Iz: number): { Iyz?: number } => (Math.abs(Iyz) > 1e-9 * (Iy + Iz) ? { Iyz } : {});
/** Normal stress at (y, z), tension positive, for N, My and Mz in the signs of the member diagrams (My > 0: tension at -z; Mz > 0: tension at -y). */
export function normalStress(q: Section, N: number, My: number, Mz: number): (y: number, z: number) => number {
  const p = q.Iyz ?? 0, D = q.Iy * q.Iz - p * p, a = p ? (My * q.Iz - Mz * p) / D : q.Iy > 0 ? My / q.Iy : 0, b = p ? (Mz * q.Iy - My * p) / D : q.Iz > 0 ? Mz / q.Iz : 0;
  return (y, z) => N / q.A - a * z - b * y;
}
/** Largest normal stress without its sign. An unsymmetric section is read at the corners of its outline; otherwise |N|/A + |My|/Wy + |Mz|/Wz, which assumes that the two bending stresses add up somewhere. */
export function largestStress(q: Section, N: number, My: number, Mz: number): number {
  const out = q.Iyz ? q.shape?.outer : undefined;
  if (out) { const at = normalStress(q, N, My, Mz); let m = 0; for (const [y, z] of out) { const x = Math.abs(at(y, z)); if (!(x <= m)) m = x; } return m; }
  const { Wy, Wz } = sectionModuli(q); return Math.abs(N) / q.A + (Wy > 0 ? Math.abs(My) / Wy : 0) + (Wz > 0 ? Math.abs(Mz) / Wz : 0);
}
export const sectionModuli = (s: Section): { Wy: number; Wz: number } => ({ Wy: s.cz > 0 ? s.Iy / s.cz : 0, Wz: s.cy > 0 ? s.Iz / s.cy : 0 });

export function material(name: string, E: number, nu: number, rho: number, fy: number, alpha: number, G?: number): Material {
  return { k: 'material', name, E, nu, rho, fy, alpha, G: G ?? E / (2 * (1 + nu)) };
}
/** Typical values for preliminary work; always replace with project-specific data. */
export const MATERIAL_PRESETS: Record<string, Material> = {
  'Steel S355': material('Steel S355', 210e9, 0.3, 7850, 355e6, 1.2e-5),
  'Steel S235': material('Steel S235', 210e9, 0.3, 7850, 235e6, 1.2e-5),
  'Steel A992 (Fy 50 ksi)': material('Steel A992', 200e9, 0.3, 7850, 345e6, 1.17e-5),
  'Concrete C30/37': material('Concrete C30/37', 33e9, 0.2, 2500, 30e6, 1.0e-5),
  'Timber GL24h': material('Timber GL24h', 11.5e9, 0.3, 420, 24e6, 5e-6, 0.65e9),
  'Aluminum 6061-T6': material('Aluminum 6061-T6', 69e9, 0.33, 2700, 240e6, 2.3e-5),
};

// ---- cross-sections ----------------------------------------------------------
const rectPoly = (b: number, h: number) => [[-b / 2, -h / 2], [b / 2, -h / 2], [b / 2, h / 2], [-b / 2, h / 2]];
const circlePoly = (d: number, n = 20) => Array.from({ length: n }, (_, i) => [d / 2 * Math.cos(2 * Math.PI * i / n), d / 2 * Math.sin(2 * Math.PI * i / n)]);

/**
 * Plastic section modulus of a polygonal outline (points [y, z]) for bending about local y (c = z) or z (c = y):
 * the plastic neutral axis c0 halves the area (found by bisection), and Z = ∫|c − c0| dA.
 */
export function plasticModulus(outer: number[][], axis: 'y' | 'z', holes: number[][][] = []): number {
  const k = axis === 'y' ? 1 : 0;
  // Area and first moment (about c = c0) of the part of a polygon with c above (side +1) or below (side −1) c0.
  const part = (poly: number[][], c0: number, side: number): [number, number] => {
    const pts: number[][] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length], ina = side * (a[k] - c0) >= 0, inb = side * (b[k] - c0) >= 0;
      if (ina) pts.push(a);
      if (ina !== inb) { const t = (c0 - a[k]) / (b[k] - a[k]); pts.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]); }
    }
    let A = 0, S = 0;
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length], cr = a[0] * b[1] - b[0] * a[1]; A += cr / 2; S += (a[k] + b[k] - 2 * c0) * cr / 6; }
    return A < 0 ? [-A, -S] : [A, S];
  };
  const side = (c0: number, sd: number): [number, number] => { const o = part(outer, c0, sd); for (const h of holes) { const i = part(h, c0, sd); o[0] -= i[0]; o[1] -= i[1]; } return o; };
  const cs = outer.map(p => p[k]);
  let lo = Math.min(...cs), hi = Math.max(...cs);
  const total = side(lo, 1)[0];
  for (let it = 0; it < 200 && hi - lo > 1e-15 * (Math.abs(hi) + Math.abs(lo) + 1e-300); it++) { const mid = (lo + hi) / 2; if (side(mid, 1)[0] > total / 2) lo = mid; else hi = mid; }
  const c0 = (lo + hi) / 2;
  return Math.abs(side(c0, 1)[1]) + Math.abs(side(c0, -1)[1]);
}

export function secRect(b: number, h: number): Section {
  const a = Math.max(b, h), c = Math.min(b, h);
  // Torsion constant of a solid rectangle (Roark's formulas, a = long side, c = short side).
  const J = a * c ** 3 * (1 / 3 - 0.21 * (c / a) * (1 - c ** 4 / (12 * a ** 4)));
  return { k: 'section', name: `Rect ${fmt(b)}x${fmt(h)}`, A: b * h, Iy: b * h ** 3 / 12, Iz: h * b ** 3 / 12, J, Asy: 5 / 6 * b * h, Asz: 5 / 6 * b * h, cy: b / 2, cz: h / 2, shape: { outer: rectPoly(b, h) }, Zy: b * h * h / 4, Zz: h * b * b / 4 };
}
export function secRectHollow(b: number, h: number, t: number): Section {
  if (2 * t >= Math.min(b, h)) throw new Error('Wall thickness is too large for the hollow section');
  const bi = b - 2 * t, hi = h - 2 * t, Am = (b - t) * (h - t), pm = 2 * ((b - t) + (h - t));
  return {
    k: 'section', name: `RHS ${fmt(b)}x${fmt(h)}x${fmt(t)}`, A: b * h - bi * hi, Iy: (b * h ** 3 - bi * hi ** 3) / 12, Iz: (h * b ** 3 - hi * bi ** 3) / 12,
    J: 4 * Am * Am * t / pm,                 // Bredt's formula for a closed thin-walled cell
    Asy: 2 * b * t, Asz: 2 * h * t, cy: b / 2, cz: h / 2, shape: { outer: rectPoly(b, h), inner: rectPoly(bi, hi) },
    Zy: (b * h * h - bi * hi * hi) / 4, Zz: (h * b * b - hi * bi * bi) / 4,
  };
}
export function secCircle(d: number): Section {
  const A = Math.PI * d * d / 4, I = Math.PI * d ** 4 / 64;
  return { k: 'section', name: `Round ${fmt(d)}`, A, Iy: I, Iz: I, J: 2 * I, Asy: 0.9 * A, Asz: 0.9 * A, cy: d / 2, cz: d / 2, shape: { outer: circlePoly(d) }, Zy: d ** 3 / 6, Zz: d ** 3 / 6 };
}
export function secTube(d: number, t: number): Section {
  if (2 * t >= d) throw new Error('Wall thickness is too large for the tube');
  const di = d - 2 * t, A = Math.PI * (d * d - di * di) / 4, I = Math.PI * (d ** 4 - di ** 4) / 64;
  return { k: 'section', name: `CHS ${fmt(d)}x${fmt(t)}`, A, Iy: I, Iz: I, J: 2 * I, Asy: 0.5 * A, Asz: 0.5 * A, cy: d / 2, cz: d / 2, shape: { outer: circlePoly(d), inner: circlePoly(di) }, Zy: (d ** 3 - di ** 3) / 6, Zz: (d ** 3 - di ** 3) / 6 };
}
export function secI(h: number, b: number, tw: number, tf: number): Section {
  if (2 * tf >= h || tw >= b) throw new Error('Flange/web thickness is too large for the I-section');
  const hw = h - 2 * tf;
  const o = [[-b / 2, -h / 2], [b / 2, -h / 2], [b / 2, -h / 2 + tf], [tw / 2, -h / 2 + tf], [tw / 2, h / 2 - tf], [b / 2, h / 2 - tf], [b / 2, h / 2], [-b / 2, h / 2], [-b / 2, h / 2 - tf], [-tw / 2, h / 2 - tf], [-tw / 2, -h / 2 + tf], [-b / 2, -h / 2 + tf]];
  return {
    k: 'section', name: `I ${fmt(h)}x${fmt(b)}x${fmt(tw)}x${fmt(tf)}`, A: 2 * b * tf + hw * tw,
    Iy: (b * h ** 3 - (b - tw) * hw ** 3) / 12, Iz: (2 * tf * b ** 3 + hw * tw ** 3) / 12,
    J: (2 * b * tf ** 3 + (h - tf) * tw ** 3) / 3,          // open thin-walled approximation
    Asy: 5 / 6 * 2 * b * tf, Asz: h * tw, cy: b / 2, cz: h / 2, shape: { outer: o },
    Zy: b * tf * (h - tf) + tw * hw * hw / 4, Zz: tf * b * b / 2 + hw * tw * tw / 4,
  };
}
/** Channel with the web on the -y side. Properties are about centroidal axes; the shear-center offset is ignored. */
export function secChannel(h: number, b: number, tw: number, tf: number): Section {
  const hw = h - 2 * tf, A = 2 * b * tf + hw * tw;
  const ey = (2 * tf * b * b / 2 + hw * tw * tw / 2) / A;             // centroid from the back of the web
  const Iz = 2 * (tf * b ** 3 / 12 + tf * b * (b / 2 - ey) ** 2) + hw * tw ** 3 / 12 + hw * tw * (ey - tw / 2) ** 2;
  const y0 = -ey, o = [[y0, -h / 2], [y0 + b, -h / 2], [y0 + b, -h / 2 + tf], [y0 + tw, -h / 2 + tf], [y0 + tw, h / 2 - tf], [y0 + b, h / 2 - tf], [y0 + b, h / 2], [y0, h / 2]];
  return { k: 'section', name: `C ${fmt(h)}x${fmt(b)}x${fmt(tw)}x${fmt(tf)}`, A, Iy: (b * h ** 3 - (b - tw) * hw ** 3) / 12, Iz, J: (2 * b * tf ** 3 + (h - tf) * tw ** 3) / 3, Asy: 5 / 6 * 2 * b * tf, Asz: h * tw, cy: Math.max(ey, b - ey), cz: h / 2, shape: { outer: o }, Zy: plasticModulus(o, 'y'), Zz: plasticModulus(o, 'z') };
}
/**
 * Angle with legs h (along z) and b (along y), the heel at the lower left. Properties are about the
 * centroidal axes parallel to the legs, with the product of inertia (negative here), so that
 * an angle loaded along one leg also moves sideways. The shear-center offset is ignored.
 */
export function secAngle(h: number, b: number, t: number): Section {
  const A = t * (h + b - t);
  const ey = (h * t * t / 2 + (b - t) * t * (t + (b - t) / 2)) / A, ez = (b * t * t / 2 + (h - t) * t * (t + (h - t) / 2)) / A;
  const Iy = b * t ** 3 / 12 + b * t * (ez - t / 2) ** 2 + t * (h - t) ** 3 / 12 + t * (h - t) * (t + (h - t) / 2 - ez) ** 2;
  const Iz = h * t ** 3 / 12 + h * t * (ey - t / 2) ** 2 + t * (b - t) ** 3 / 12 + t * (b - t) * (t + (b - t) / 2 - ey) ** 2;
  const o = [[-ey, -ez], [b - ey, -ez], [b - ey, t - ez], [t - ey, t - ez], [t - ey, h - ez], [-ey, h - ez]];
  const Iyz = b * t * (b / 2 - ey) * (t / 2 - ez) + t * (h - t) * (t / 2 - ey) * (t + (h - t) / 2 - ez);
  return { k: 'section', name: `L ${fmt(h)}x${fmt(b)}x${fmt(t)}`, A, Iy, Iz, Iyz, J: (h + b - t) * t ** 3 / 3, Asy: 5 / 6 * b * t, Asz: 5 / 6 * h * t, cy: Math.max(ey, b - ey), cz: Math.max(ez, h - ez), shape: { outer: o }, Zy: plasticModulus(o, 'y'), Zz: plasticModulus(o, 'z') };
}
export function secGeneric(name: string, A: number, Iy: number, Iz: number, J: number, Asy = 0, Asz = 0, cy = 0, cz = 0): Section {
  // With no fiber distances given, estimate them from an equivalent solid rectangle so stresses can still be reported.
  const h = Math.sqrt(12 * Iy / A), b = Math.sqrt(12 * Iz / A);
  return { k: 'section', name, A, Iy, Iz, J, Asy: Asy || 5 / 6 * A, Asz: Asz || 5 / 6 * A, cy: cy || b / 2, cz: cz || h / 2, shape: { outer: rectPoly(b, h), standIn: true } };
}
function fmt(x: number): string { return String(Math.round(x * 1e4) / 10); }   // meters -> millimeters for names

// ---- geometry-level parts (what graph components pass around) ----------------------
export type MemberType = 'beam' | 'truss' | 'cable' | 'tension' | 'compression';
export interface BeamPart {
  k: 'element'; kind: 'beam'; id: string; a: V3; b: V3; type: MemberType; mat: Material; sec: Section;
  shear: boolean;                 // true = Timoshenko, false = Euler–Bernoulli
  ref: V3 | null; angle: number;  // local-axis orientation
  rel: boolean[];                 // 12 release flags in local DOF order (ux,uy,uz,rx,ry,rz at start, then end)
  offA: V3 | null; offB: V3 | null;   // rigid offsets from node to member end, global [m]
  pre: number;                    // pretension for cables [N]
  l0: number;                     // unstressed length as a multiple of the drawn length (1 = as drawn; >1 = slack cable)
  ci: number; cn: number;         // position in a subdivided member: element ci of cn
  /** The stretch of its member that the element covers, as shares of the length, where ci and cn do not say it (members cut by a tendon). */
  span?: [number, number];
  /** Plastic hinge properties for pushover analysis (from the Plastic Hinges component). */
  hinge?: HingeProps;
  /** Fiber section for material nonlinear analysis (used by the nonlinear analyses only; linear analyses use `mat` and `sec`). */
  fiber?: FiberSection;
  summary: string;
}
/**
 * Fiber section (distributed plasticity): fibers [y, z, area, material index] in the section axes, uniaxial materials,
 * and the number of Gauss–Lobatto points along the element. Shear and torsion stay elastic.
 */
export interface FiberSection {
  name: string; fibers: number[][]; mats: UniaxialMaterial[]; nip: number;
  /** Length [m] added to the first and the last point for bars that stretch and slip in the footing or joint there (strain penetration). */
  slip?: [number, number];
  /** Joint between the member and a footing where the bars slip: a section of the given depth [m] at the chosen ends (start, end), in series with the element. Its strains are the deformation of the joint over that depth. */
  joint?: { depth: number; fibers: number[][]; mats: UniaxialMaterial[]; ends: [boolean, boolean] };
}
/** Uniaxial stress–strain laws; stresses in Pa, compression negative. See fe/uniaxial.ts for the equations. */
export type UniaxialMaterial = { /** Strain in the fiber while the section is not deformed: prestress, or stresses locked in during construction. */ pre?: number } & (
  | { t: 'elastic'; E: number }
  /** Bilinear steel with kinematic hardening: strain-hardening ratio b. */
  | { t: 'bilinear'; E: number; fy: number; b: number }
  /** Giuffré–Menegotto–Pinto steel. */
  | { t: 'menegotto'; E: number; fy: number; b: number; R0: number; cR1: number; cR2: number }
  /** Reinforcing steel with a yield plateau up to esh and curved hardening to fu at esu; Esh is the slope where hardening starts. See fe/rebar.ts. */
  | { t: 'rebar'; E: number; fy: number; fu: number; esh: number; Esh: number; esu: number }
  /** Bar stress against the slip at the face of a footing, alike in tension and compression: an envelope through the points (x, f), unloading with the slope k, reloading straight to the largest slip so far; y is the slip at yield. */
  | { t: 'slip'; x: number[]; f: number[]; k: number; y: number }
  /** Kent–Scott–Park concrete: peak stress fc at strain ec0, residual fcu from strain ecu (all given as positive numbers). No tension, unless ft is given: then straight up to ft with the initial modulus and straight down to zero at the strain et (cracking, with the tension that the concrete between cracks keeps). */
  | { t: 'concrete'; fc: number; ec0: number; fcu: number; ecu: number; ft?: number; et?: number });
/**
 * Plastic hinge properties of a frame element: plastic moments about local y and z (0 = Z·fy of the section),
 * the rotational stiffness of the hinge after yield (0 = elastic–perfectly plastic), and the axial force–moment
 * interaction: 0 none, 1 wide-flange strong axis (Mpc = 1.18 Mp (1 − P/Py) ≤ Mp), 2 solid rectangle (Mpc = Mp (1 − (P/Py)²)).
 */
export interface HingeProps { my: number; mz: number; kh: number; pm: number }
export interface ShellPart { k: 'element'; kind: 'shell'; id: string; pts: V3[]; mat: Material; t: number; summary: string }
/** Two-node spring: translational and rotational stiffness on all six DOFs, in global axes or in its own axes (x from a to b). */
export interface SpringPart { k: 'element'; kind: 'spring'; id: string; a: V3; b: V3; stiff: number[]; local: boolean; summary: string }
/** Point mass at a node: translational mass and rotational inertia about global X, Y, Z. Mass only: it adds no weight to gravity loads. */
export interface MassPart { k: 'element'; kind: 'mass'; p: V3; m: number; I: number[]; summary: string }
/** Solid element: 8 corners (hexahedron: bottom face counter-clockwise seen from above, then the top face), 6 (wedge: bottom triangle, then the top one), 4 (tetrahedron) or 10 (tetrahedron with midside nodes 12, 23, 31, 14, 24, 34). */
/** `near`: smallest distance between two nodes of the mesh it belongs to; nodes that close are not joined, whatever the merge tolerance. */
export interface SolidPart { k: 'element'; kind: 'solid'; id: string; pts: V3[]; mat: Material; near?: number; summary: string }
/**
 * Two-node nonlinear link in its own axes (x from a to b; y and z as for a member with `ref` and `angle`; for coincident
 * or zero-length use, `ref` is required). Each of the six directions has its own law or none. Linear analyses use the
 * law's elastic (initial) stiffness.
 */
export interface LinkPart { k: 'element'; kind: 'link'; id: string; a: V3; b: V3; laws: (LinkLaw | null)[]; ref: V3 | null; angle: number; summary: string }
/** Force–deformation laws of a link direction. SI units; for rotational directions read N·m, rad. */
export type LinkLaw =
  | { t: 'linear'; k: number; c: number }                                   // spring k and viscous dashpot c in parallel
  | { t: 'damper'; k: number; c: number; alpha: number }                    // Maxwell: spring k in series with F = c |v|^alpha sign(v) (k = 0: no series spring)
  | { t: 'bilinear'; k: number; fy: number; r: number }                     // elastoplastic with post-yield stiffness ratio r (uncoupled)
  | { t: 'boucwen'; k: number; fy: number; r: number; exp: number }         // Wen (1976); in both shear directions y and z = biaxial isolator (Park, Wen and Ang 1986)
  | { t: 'friction'; k: number; mu: number; R: number }                     // friction pendulum: friction mu x compression of direction x, radius R (0 = flat)
  | { t: 'gap'; k: number; open: number }                                   // compression-only after closing by `open`
  | { t: 'hook'; k: number; open: number };                                 // tension-only after opening by `open`
export type ElementPart = BeamPart | ShellPart | SpringPart | MassPart | SolidPart | LinkPart;
/**
 * Rigid floor diaphragm: every node with |z − level| <= tol and, if `outline` is given (points in plan), inside it, moves
 * in plan as one rigid body (ux, uy and rz follow the master node; uz, rx and ry stay free).
 */
export interface DiaphragmPart { k: 'support'; kind: 'diaphragm'; name: string; level: number; outline: number[][] | null; tol: number; summary: string }
export interface SupportPart {
  k: 'support'; kind?: undefined; p: V3; fix: boolean[]; axes: Plane | null;
  disp: number[] | null;          // prescribed displacement / rotation for fixed DOFs
  spring: number[] | null;        // spring stiffness per DOF [N/m, N*m/rad]
  summary: string;
}
/** `tendon`: equivalent load of a tendon inside a member; analyses with geometric stiffness do not take it. */
export type LoadPart = { k: 'load'; lc: string; summary: string; tendon?: true } & (
  /** `pattern` describes a generated lateral load (see addloads.ts). */
  | { kind: 'point'; p: V3; f: V3; m: V3; snap?: boolean; pattern?: string }
  /** `at`: only elements that lie between these two points take the load, each its own part of the variation from w1 to w2 (loads of a tendon). */
  | { kind: 'line'; ids: string[] | null; w1: V3; w2: V3; sys: 'global' | 'local' | 'projected'; at?: [V3, V3] }
  | { kind: 'gravity'; dir: V3 }                 // multiples of g, e.g. (0,0,-1)
  | { kind: 'temp'; ids: string[] | null; dT: number; gy: number; gz: number }
  | { kind: 'pressure'; ids: string[] | null; p: number; dir: V3 | null; projected: boolean }
  /** Pressure on the outer face of the solids nearest to p, and on all faces reached from it over edges that turn by less than `angle` degrees. Positive pushes into the solid, or along `dir` if given. */
  | { kind: 'face'; p: V3; angle: number; q: number; dir: V3 | null; projected: boolean; /** Replaces the point and the angle. */ rule?: FaceRule }
  /** Force and moment at a point (null = the middle of the area), spread over faces of the solids. */
  | { kind: 'resultant'; rule: FaceRule; f: V3; m: V3; at: V3 | null }
  /** Mass source: masses equal to the vertical loads of these cases times a factor over g, added to the element and point masses (`self`: false leaves the element masses out). */
  | { kind: 'mass'; factors: Record<string, number>; self: boolean; shift?: [number, number] }
  | { kind: 'combo'; factors: Record<string, number> });

// ---- solver model --------------------------------------------------------------
export interface FEBeam {
  id: string; n: [number, number]; type: MemberType; mat: number; sec: number; shear: boolean;
  ref: number[] | null; angle: number; rel: boolean[]; off: [number[], number[]] | null; pre: number; l0: number;
  /** Index of the geometry-level part this element came from (several elements share one when a member is subdivided). */
  part: number;
  /** Position in a subdivided member: piece ci of cn (missing for a member that is one element). */
  ci?: number; cn?: number; span?: [number, number];
  hinge?: HingeProps;
  fiber?: FiberSection;
}
/** The stretch of its member that an element covers: a load that varies from the start to the end of the member is read there. */
export const spanOf = (b: FEBeam): [number, number] => b.span ?? (b.cn ? [b.ci! / b.cn, (b.ci! + 1) / b.cn] : [0, 1]);
/** A line load from w1 at the start of a member to w2 at its end, on one element of it. */
export function lineOn(b: FEBeam, w1: V3, w2: V3): { w1: number[]; w2: number[] } { const [s, t] = spanOf(b), at = (q: number) => (q <= 0 ? toArr(w1) : q >= 1 ? toArr(w2) : toArr(add(w1, mul(sub(w2, w1), q)))); return { w1: at(s), w2: at(t) }; }
export interface FEShell { id: string; n: number[]; mat: number; t: number; part: number }
/** Two-node spring; `axes` holds the spring axes as rows (identity for global axes). */
export interface FESpring { id: string; n: [number, number]; k: number[]; axes: number[]; part: number }
export interface FESolid { id: string; n: number[]; mat: number; part: number }
export interface FELink { id: string; n: [number, number]; laws: (LinkLaw | null)[]; axes: number[]; part: number }
/** Rigid diaphragm: the slaves follow the master (the floor node nearest to the center of the floor) in ux, uy and rz. */
export interface FEDiaphragm { name: string; level: number; master: number; slaves: number[]; tol?: number }
export interface FEMass { node: number; m: number; I: number[] }
export interface FESupport { node: number; fix: boolean[]; axes: number[] | null; disp: number[] | null; spring: number[] | null }
export type FELoad = { lc: number; tendon?: true } & (
  /** `spread`: a share of a force on faces of a solid; the first share also holds the whole force and where it acts, for pictures and reports. */
  | { t: 'node'; node: number; f: number[]; spread?: true | { f: number[]; m: number[]; at: number[] } }
  | { t: 'line'; el: number; w1: number[]; w2: number[]; sys: 'global' | 'local' | 'projected' }
  | { t: 'gravity'; dir: number[] }
  | { t: 'temp'; el: number; dT: number; gy: number; gz: number }
  /** Temperature change of a solid, and pressure on a face of a solid (see solidFaces). */
  | { t: 'solidTemp'; el: number; dT: number }
  | { t: 'face'; el: number; face: number; p: number; dir: number[] | null; projected: boolean }
  | { t: 'pressure'; el: number; p: number; dir: number[] | null; projected: boolean });
export interface FEModel {
  k: 'model';
  nodes: number[];                 // flat xyz
  beams: FEBeam[]; shells: FEShell[];
  /** Two-node springs and point masses (from version 0.6; older saved models have none). */
  springs: FESpring[]; masses: FEMass[];
  /** Solids, nonlinear links, rigid diaphragms and the mass source (from version 0.16; older saved models have none). */
  solids?: FESolid[]; links?: FELink[]; diaphragms?: FEDiaphragm[];
  /** Connections of solids to nodes with rotations (faces.ts). */
  couplings?: FECoupling[];
  /** `shift`: accidental torsion, the masses of every rigid floor moved by these fractions of its size in X and Y. */
  massSource?: { factors: number[]; self: boolean; shift?: [number, number] };
  materials: Material[]; sections: Section[];
  supports: FESupport[]; loads: FELoad[];
  cases: string[];
  combos: { name: string; factors: number[] }[];   // factor per load case
  g: number;                       // gravitational acceleration [m/s2]
  /** How the equations of a mesh of 10-node tetrahedra are solved (missing = chosen by size; see solid-solver.ts). */
  solver?: { method: 'direct' | 'iterative'; tol?: number };
  warnings: string[];
  summary: string;
}
export const G_STANDARD = 9.80665;
export const nodeXYZ = (m: FEModel, i: number): V3 => v(m.nodes[3 * i], m.nodes[3 * i + 1], m.nodes[3 * i + 2]);
export const nodeCount = (m: FEModel): number => m.nodes.length / 3;

/** Merge points closer than `tol` using a spatial hash. */
export class NodeMerger {
  readonly coords: number[] = [];
  private cells = new Map<string, number[]>();
  constructor(readonly tol: number) {}
  /** The node closest to p within the tolerance; with `create`, a new one if there is none. */
  find(p: V3, create: boolean, tol = this.tol): number {
    // Cells much larger than the tolerance: nearly always the point and everything within reach of it share one cell.
    const h = 16 * Math.max(this.tol, 1e-9), t = tol, at = (x: number) => Math.floor(x / h);
    let best = -1, bd = Infinity;
    for (let i = at(p.x - t); i <= at(p.x + t); i++) for (let j = at(p.y - t); j <= at(p.y + t); j++) for (let k = at(p.z - t); k <= at(p.z + t); k++) {
      const cell = this.cells.get(`${i},${j},${k}`); if (!cell) continue;
      for (const n of cell) { const x = this.coords[3 * n] - p.x, y = this.coords[3 * n + 1] - p.y, z = this.coords[3 * n + 2] - p.z, d = Math.sqrt(x * x + y * y + z * z); if (d <= t && d < bd) { bd = d; best = n; } }
    }
    if (best >= 0 || !create) return best;
    const idx = this.coords.length / 3, key = `${at(p.x)},${at(p.y)},${at(p.z)}`, cell = this.cells.get(key);
    this.coords.push(p.x, p.y, p.z);
    if (cell) cell.push(idx); else this.cells.set(key, [idx]);
    return idx;
  }
}

const p3 = (a: V3): string => `(${+a.x.toFixed(3)}, ${+a.y.toFixed(3)}, ${+a.z.toFixed(3)})`;
/** Where the closest node is, for the messages about supports and loads that miss the model. */
function nearestHint(coords: number[], p: V3): string {
  let bd = Infinity, b = -1;
  for (let i = 0; i < coords.length / 3; i++) { const d = Math.hypot(coords[3 * i] - p.x, coords[3 * i + 1] - p.y, coords[3 * i + 2] - p.z); if (d < bd) { bd = d; b = i; } }
  return b < 0 ? '' : ` The nearest node is at ${p3(v(coords[3 * b], coords[3 * b + 1], coords[3 * b + 2]))} (coordinates in m).`;
}

/** Assemble geometry-level parts into a node/element model, merging coincident nodes within `tol`. */
export function buildModel(elements: ElementPart[], supports: (SupportPart | DiaphragmPart | CouplingPart)[], loads: LoadPart[], tol = 1e-4, g = G_STANDARD): FEModel {
  const bad = badPart(elements, supports, loads, tol, g); if (bad) throw new Error(bad);
  const merger = new NodeMerger(tol), warnings: string[] = [];
  const materials: Material[] = [], sections: Section[] = [];
  // Members share their material and section objects, so the object itself is looked up first; equal ones are joined by their contents.
  const seen = new Map<unknown, number>(), keys = new Map<unknown[], Map<string, number>>([[materials, new Map()], [sections, new Map()]]);
  const indexOf = <T>(list: T[], item: T): number => {
    let i = seen.get(item); if (i !== undefined) return i;
    const known = keys.get(list)!, key = JSON.stringify(item); i = known.get(key);
    if (i === undefined) { i = list.length; list.push(item); known.set(key, i); }
    seen.set(item, i); return i;
  };
  const beams: FEBeam[] = [], shells: FEShell[] = [], springs: FESpring[] = [], masses: FEMass[] = [], solids: FESolid[] = [], links: FELink[] = [];
  let turned = 0, skewed = 0, pulled = 0; const met = new Map<V3, number>();
  elements.forEach((e, part) => {
    if (e.kind === 'mass') return;                 // after all elements, so that its node exists
    if (e.kind === 'spring') {
      const n: [number, number] = [merger.find(e.a, true), merger.find(e.b, true)];
      if (n[0] === n[1]) { warnings.push(`The spring "${e.id}" at ${p3(e.a)} has both ends on the same node and was ignored. Give its ends different points.`); return; }
      springs.push({ id: e.id, n, k: [...e.stiff], axes: e.local ? memberAxes(e.a, e.b, null, 0) : [1, 0, 0, 0, 1, 0, 0, 0, 1], part });
      return;
    }
    if (e.kind === 'link') {
      const n: [number, number] = [merger.find(e.a, true), merger.find(e.b, true)];
      if (n[0] === n[1]) { warnings.push(`The link "${e.id}" at ${p3(e.a)} has both ends on the same node and was ignored. Give its ends different points (a short distance apart is enough).`); return; }
      links.push({ id: e.id, n, laws: e.laws.map(l => (l ? { ...l } : null)), axes: memberAxes(e.a, e.b, e.ref ? toArr(e.ref) : null, e.angle), part });
      return;
    }
    if (e.kind === 'solid') {
      const o = orientSolid(e.pts.map(toArr), e.id), pts = o.order ? o.order.map(i => e.pts[i]) : e.pts;
      if (o.order) turned++; if (o.corner) skewed++;
      // Points of a generated mesh are shared by its elements: each is looked up once.
      solids.push({ id: e.id, n: pts.map(p => { if (!e.near) return merger.find(p, true); let i = met.get(p); if (i === undefined) { met.set(p, i = merger.find(p, true, Math.min(tol, e.near / 3))); pulled = Math.max(pulled, Math.hypot(merger.coords[3 * i] - p.x, merger.coords[3 * i + 1] - p.y, merger.coords[3 * i + 2] - p.z)); } return i; }), mat: indexOf(materials, e.mat), part });
      return;
    }
    if (e.kind === 'beam') {
      const off = e.offA || e.offB ? [toArr(e.offA ?? v()), toArr(e.offB ?? v())] as [number[], number[]] : null;
      beams.push({ id: e.id, n: [merger.find(e.a, true), merger.find(e.b, true)], type: e.type, mat: indexOf(materials, e.mat), sec: indexOf(sections, e.sec), shear: e.shear, ref: e.ref ? toArr(e.ref) : null, angle: e.angle, rel: [...e.rel], off, pre: e.pre, l0: e.l0 || 1, part, ...(e.cn > 1 ? { ci: e.ci, cn: e.cn } : {}), ...(e.span ? { span: [...e.span] as [number, number] } : {}), ...(e.hinge ? { hinge: { ...e.hinge } } : {}), ...(e.fiber ? { fiber: e.fiber } : {}) });
    } else {
      shells.push({ id: e.id, n: e.pts.map(p => merger.find(p, true)), mat: indexOf(materials, e.mat), t: e.t, part });
    }
  });
  if (turned) warnings.push(`${turned} solid element${turned === 1 ? ' had its' : 's had their'} corners in the mirrored order; ${turned === 1 ? 'it was' : 'they were'} turned around.`);
  if (skewed) warnings.push(`${skewed} solid element${skewed === 1 ? ' has a corner' : 's have corners'} with an angle of 180° or more. Stresses there are unreliable: use a better mesh.`);
  if (pulled > Math.max(1e-5, 0.02 * tol)) warnings.push(`Nodes of solid bodies that were up to ${+(1000 * pulled).toPrecision(2)} mm apart are now one node, because the Tolerance of Assemble Model is larger than that gap. If the bodies are separate, use a smaller Tolerance.`);
  for (const e of elements) {
    if (e.kind !== 'mass') continue;
    const node = merger.find(e.p, false);
    if (node < 0) { warnings.push(`A point mass at ${p3(e.p)} does not touch any node of the model and was ignored. Move it onto an element end.`); continue; }
    masses.push({ node, m: e.m, I: [...e.I] });
  }
  const couplings = connect(supports.filter((s): s is CouplingPart => s.kind === 'couple'), merger, { beams, shells, springs, links, solids, masses }, warnings), own = (n: number) => couplings.split.get(n) ?? n;
  const fsup: FESupport[] = [], supportAt = new Map<number, FESupport>();
  for (const s of supports) {
    if (s.kind) continue;                          // rigid diaphragms after the supports, connections before them
    const node = own(merger.find(s.p, false));
    if (node < 0) { warnings.push(`A support at ${p3(s.p)} does not touch any node of the model and was ignored. Move it onto an element end or increase the merge tolerance.${nearestHint(merger.coords, s.p)}`); continue; }
    const existing = supportAt.get(node);
    const axes = s.axes ? [s.axes.x.x, s.axes.x.y, s.axes.x.z, s.axes.y.x, s.axes.y.y, s.axes.y.z, s.axes.z.x, s.axes.z.y, s.axes.z.z] : null;
    if (existing) {
      // Two supports on one node: union of fixities.
      existing.fix = existing.fix.map((f, i) => f || s.fix[i]);
      if (s.disp) existing.disp = (existing.disp ?? [0, 0, 0, 0, 0, 0]).map((d, i) => d + s.disp![i]);
      if (s.spring) existing.spring = (existing.spring ?? [0, 0, 0, 0, 0, 0]).map((d, i) => d + s.spring![i]);
    } else { const q: FESupport = { node, fix: [...s.fix], axes, disp: s.disp ? [...s.disp] : null, spring: s.spring ? [...s.spring] : null }; fsup.push(q); supportAt.set(node, q); }
  }
  const diaphragms: FEDiaphragm[] = [];
  for (const d of supports) {
    if (d.kind !== 'diaphragm') continue;
    const inside: number[] = [];
    for (let i = 0; i < merger.coords.length / 3; i++) if (Math.abs(merger.coords[3 * i + 2] - d.level) <= d.tol && (!d.outline || inOutline(d.outline, merger.coords[3 * i], merger.coords[3 * i + 1], d.tol))) inside.push(i);
    if (inside.length < 2) { warnings.push(`The rigid diaphragm "${d.name}" at level ${+d.level.toFixed(3)} m found ${inside.length} node${inside.length === 1 ? '' : 's'} and was ignored. Check its level.`); continue; }
    const cx = inside.reduce((a, i) => a + merger.coords[3 * i], 0) / inside.length, cy = inside.reduce((a, i) => a + merger.coords[3 * i + 1], 0) / inside.length;
    let master = inside[0], bd = Infinity;
    for (const i of inside) { const q = Math.hypot(merger.coords[3 * i] - cx, merger.coords[3 * i + 1] - cy); if (q < bd - 1e-9) { bd = q; master = i; } }
    diaphragms.push({ name: d.name, level: d.level, master, slaves: inside.filter(i => i !== master), tol: d.tol });
  }
  const cases: string[] = [];
  const caseIndex = (name: string) => { let i = cases.indexOf(name); if (i < 0) { i = cases.length; cases.push(name); } return i; };
  const fl: FELoad[] = [];
  let outer: ReturnType<typeof outerFaces> | null = null;
  const match = (ids: string[] | null, id: string) => ids === null || ids.length === 0 || ids.includes(id);
  let lost = 0;
  /** A line load between two points: goes to the elements inside that stretch; true when they cover all of it. */
  const lineBetween = (at: [V3, V3], ids: string[] | null, w1: V3, w2: V3, lc: number, sys: 'global' | 'local' | 'projected'): boolean => {
    const d = sub(at[1], at[0]), L = len(d), on = (i: number, off?: number[]): number | null => { const p = v(merger.coords[3 * i] + (off?.[0] ?? 0), merger.coords[3 * i + 1] + (off?.[1] ?? 0), merger.coords[3 * i + 2] + (off?.[2] ?? 0)), t = dot(sub(p, at[0]), d) / (L * L); return t > -2 * tol / L && t < 1 + 2 * tol / L && len(sub(p, add(at[0], mul(d, t)))) < 2 * tol ? Math.min(1, Math.max(0, t)) : null; };
    let sum = 0;
    beams.forEach((b, el) => {
      if (!match(ids, b.id)) return;
      const t0 = on(b.n[0], b.off?.[0]), t1 = t0 === null ? null : on(b.n[1], b.off?.[1]);
      if (t0 === null || t1 === null || !(t1 > t0)) return;
      const w = (t: number) => toArr(add(w1, mul(sub(w2, w1), t))); sum += t1 - t0; fl.push({ lc, t: 'line', el, w1: w(t0), w2: w(t1), sys });
    });
    return Math.abs(sum - 1) < 1e-6 + 4 * tol / L;
  };
  for (const l of loads) {
    if (l.kind === 'combo' || l.kind === 'mass') continue;
    const lc = caseIndex(l.lc || 'LC1'), before = fl.length;
    switch (l.kind) {
      case 'point': {
        let node = own(merger.find(l.p, false));
        if (node < 0 && l.snap) {
          // Loads that come from a load mesh go to the nearest node.
          let bd = Infinity;
          for (let i = 0; i < merger.coords.length / 3; i++) { const d = Math.hypot(merger.coords[3 * i] - l.p.x, merger.coords[3 * i + 1] - l.p.y, merger.coords[3 * i + 2] - l.p.z); if (d < bd) { bd = d; node = i; } }
        }
        if (node < 0) warnings.push(`A point load at ${p3(l.p)} does not touch any node and was ignored.${nearestHint(merger.coords, l.p)}`);
        else fl.push({ lc, t: 'node', node, f: [l.f.x, l.f.y, l.f.z, l.m.x, l.m.y, l.m.z] });
        break;
      }
      case 'line': {
        let n = 0;
        if (l.at) { if (!lineBetween(l.at, l.ids, l.w1, l.w2, lc, l.sys)) lost++; break; }
        beams.forEach((b, el) => { if (match(l.ids, b.id)) { n++; fl.push({ lc, t: 'line', el, ...lineOn(b, l.w1, l.w2), sys: l.sys }); } });
        if (!n) warnings.push(`A line load refers to element IDs (${l.ids?.join(', ')}) that are not in the model.`);
        break;
      }
      case 'gravity': fl.push({ lc, t: 'gravity', dir: toArr(l.dir) }); break;
      case 'temp': {
        let n = 0; const onSolids = solids.filter(s => match(l.ids, s.id)).length, onShells = shells.filter(s => match(l.ids, s.id)).length;
        beams.forEach((b, el) => { if (match(l.ids, b.id)) { n++; fl.push({ lc, t: 'temp', el, dT: l.dT, gy: l.gy, gz: l.gz }); } });
        if (l.dT) solids.forEach((s, el) => { if (match(l.ids, s.id)) fl.push({ lc, t: 'solidTemp', el, dT: l.dT }); });
        if (!n && !onSolids && !onShells) warnings.push(`A temperature load refers to element IDs (${l.ids?.join(', ')}) that are not in the model.`);
        if (onSolids && (l.gy || l.gz)) warnings.push('The temperature gradients of Temperature Load act on line elements only. On solid elements only the uniform change acts; give layers of the body their own change instead.');
        if (onShells) warnings.push(`Temperature Load does not act on shell elements (${onShells} in this model match it). Their expansion is left out.`);
        break;
      }
      case 'face': {
        outer ??= outerFaces(solids); const hit = l.rule ? pickFaces(merger.coords, outer, l.rule, solids) : growFace(merger.coords, outer, toArr(l.p), l.angle);
        for (const f of hit) fl.push({ lc, t: 'face', el: f.el, face: f.face, p: l.q, dir: l.dir ? toArr(l.dir) : null, projected: l.projected });
        if (!hit.length) warnings.push('A solid face load found no solid elements to act on.');
        break;
      }
      case 'resultant': {
        const hit = pickFaces(merger.coords, (outer ??= outerFaces(solids)), l.rule, solids);
        if (!hit.length) { warnings.push('A force on faces of a solid found no face to act on.'); break; }
        fl.push(...spreadLoads(merger.coords, hit, toArr(l.f), toArr(l.m), l.at ? toArr(l.at) : null, lc));
        break;
      }
      case 'pressure': {
        let n = 0;
        shells.forEach((s, el) => { if (match(l.ids, s.id)) { n++; fl.push({ lc, t: 'pressure', el, p: l.p, dir: l.dir ? toArr(l.dir) : null, projected: l.projected }); } });
        if (!n) warnings.push('An area load found no shell elements to act on.');
        break;
      }
    }
    if (l.tendon) for (let i = before; i < fl.length; i++) fl[i].tendon = true;
  }
  if (lost) warnings.push(`${lost} tendon load${lost === 1 ? '' : 's'} found no matching elements, so the prestress is not complete. Connect the Elements output of the Tendon component to Assemble Model (instead of the elements that went into it).`);
  if (cases.length === 0) cases.push('LC1');
  const combos = loads.filter(l => l.kind === 'combo').map(l => {
    const c = l as Extract<LoadPart, { kind: 'combo' }>;
    for (const name of Object.keys(c.factors)) if (!cases.includes(name)) warnings.push(`Combination "${c.lc}" refers to load case "${name}", which has no loads.`);
    return { name: c.lc, factors: cases.map(name => c.factors[name] ?? 0) };
  });
  let massSource: FEModel['massSource'];
  for (const l of loads) if (l.kind === 'mass') {
    for (const name of Object.keys(l.factors)) if (!cases.includes(name)) warnings.push(`The mass source refers to load case "${name}", which has no loads.`);
    const f = cases.map(name => l.factors[name] ?? 0);
    massSource = massSource ? { factors: massSource.factors.map((x, i) => x + f[i]), self: massSource.self && l.self, ...(massSource.shift ?? l.shift ? { shift: massSource.shift ?? l.shift } : {}) } : { factors: f, self: l.self, ...(l.shift ? { shift: l.shift } : {}) };
  }
  if (massSource?.self) for (const c of new Set(fl.filter(l => l.t === 'gravity' && massSource!.factors[l.lc] !== 0).map(l => cases[l.lc]))) warnings.push(`The mass source counts the self-weight twice: once as element mass and once through Self Weight in load case "${c}". Turn off "Include Self" on the Mass Source, or put the self-weight in its own load case.`);
  if (solids.length) {
    const t = touchingFaces(merger.coords, outer ?? outerFaces(solids), 1.5 * tol);
    if (t) warnings.push(`Solid bodies touch, or nearly touch, without sharing their nodes: ${t.faces} faces of elements, about ${+t.area.toPrecision(2)} m², e.g. at (${t.at.map(x => +x.toFixed(4)).join(', ')}) m. Elements are joined by common nodes only, so these bodies are not connected there and the model is too soft. Join them with Solid Union before Mesh Solid, or give them matching nodes.`);
  }
  const nn = merger.coords.length / 3;
  return {
    k: 'model', nodes: merger.coords, beams, shells, springs, masses, ...(solids.length ? { solids } : {}), ...(links.length ? { links } : {}), ...(diaphragms.length ? { diaphragms } : {}), ...(couplings.list.length ? { couplings: couplings.list } : {}), ...(massSource ? { massSource } : {}), materials, sections, supports: fsup, loads: fl, cases, combos, g, warnings,
    summary: `Model: ${nn} nodes, ${beams.length} line elements, ${shells.length} shell elements${springs.length ? `, ${springs.length} spring${springs.length === 1 ? '' : 's'}` : ''}${masses.length ? `, ${masses.length} point mass${masses.length === 1 ? '' : 'es'}` : ''}${solids.length ? `, ${solids.length} solid element${solids.length === 1 ? '' : 's'}` : ''}${links.length ? `, ${links.length} link${links.length === 1 ? '' : 's'}` : ''}${diaphragms.length ? `, ${diaphragms.length} rigid diaphragm${diaphragms.length === 1 ? '' : 's'}` : ''}, ${fsup.length} supports, ${cases.length} load case${cases.length === 1 ? '' : 's'}`,
  };
}
const toArr = (p: V3): number[] => [p.x, p.y, p.z];
/** The connections of solids: the faces they take, and the constraints that follow. A member that ends on a node of the solid gets an end node of its own at the same place. */
function connect(parts: CouplingPart[], merger: NodeMerger, m: { beams: FEBeam[]; shells: FEShell[]; springs: FESpring[]; links: FELink[]; solids: FESolid[]; masses: FEMass[] }, warnings: string[]): { list: FECoupling[]; split: Map<number, number> } {
  const list: FECoupling[] = [], split = new Map<number, number>(); if (!parts.length) return { list, split };
  const outer = outerFaces(m.solids), X = merger.coords, inSolid = new Set(m.solids.flatMap(s => s.n));
  const separate = (n: number): number => {
    if (!inSolid.has(n)) return n; const q = split.get(n); if (q !== undefined) return q;
    const k = X.length / 3; X.push(X[3 * n], X[3 * n + 1], X[3 * n + 2]); split.set(n, k);
    for (const e of [...m.beams, ...m.springs, ...m.links]) e.n = e.n.map(x => (x === n ? k : x)) as [number, number];
    for (const e of m.shells) e.n = e.n.map(x => (x === n ? k : x)); for (const e of m.masses) if (e.node === n) e.node = k;
    return k;
  };
  for (const c of parts) {
    const hit = pickFaces(X, outer, c.rule, m.solids); if (!hit.length) { warnings.push(`The connection "${c.name}" found no face of a solid, so it joins nothing. Check the rules of its Pick Solid Faces component.`); continue; }
    if (c.type === 'shell') {
      // Shell nodes that lie on the picked faces, and the shell edges between them.
      const area = new Set(hit.flatMap(f => f.n)), tree = hit.map(f => f.n.slice(0, f.n.length === 6 ? 3 : f.n.length).map(n => [X[3 * n], X[3 * n + 1], X[3 * n + 2]])), ids = c.ids?.length ? c.ids : null, sh = m.shells.filter(s => !ids || ids.includes(s.id)), t = Math.max(0, ...sh.map(s => s.t)), band = c.band > 0 ? c.band : t / 2;
      let size = 0; for (const f of tree) for (const p of f) size = Math.max(size, Math.hypot(p[0] - tree[0][0][0], p[1] - tree[0][0][1], p[2] - tree[0][0][2]));
      const onFace = (n: number) => tree.some(f => { const [a, b, q] = f, u = [0, 1, 2].map(d => b[d] - a[d]), w = [0, 1, 2].map(d => q[d] - a[d]), k = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], L = Math.hypot(k[0], k[1], k[2]) || 1, p = [0, 1, 2].map(d => X[3 * n + d] - a[d]); if (Math.abs(k[0] * p[0] + k[1] * p[1] + k[2] * p[2]) / L > Math.max(merger.tol, 1e-5 * size)) return false; return f.every((v, i) => { const z = f[(i + 1) % f.length], e = [0, 1, 2].map(d => z[d] - v[d]), r = [0, 1, 2].map(d => X[3 * n + d] - v[d]), g = [e[1] * r[2] - e[2] * r[1], e[2] * r[0] - e[0] * r[2], e[0] * r[1] - e[1] * r[0]]; return (g[0] * k[0] + g[1] * k[1] + g[2] * k[2]) / L > -1e-3 * size * Math.hypot(e[0], e[1], e[2]); }); });
      const on = new Map<number, boolean>(), test = (n: number) => { let q = on.get(n); if (q === undefined) on.set(n, q = onFace(n)); return q; }, count = new Map<string, [number, number]>();
      for (const s of sh) s.n.forEach((a, i) => { const b = s.n[(i + 1) % s.n.length]; if (test(a) && test(b)) { const k = a < b ? `${a},${b}` : `${b},${a}`; if (count.has(k)) count.delete(k); else count.set(k, [a, b]); } });
      const edge = [...count.values()].map(([a, b]) => [separate(a), separate(b)] as [number, number]); if (!edge.length) { warnings.push(`The connection "${c.name}" found no edge of a shell on the picked faces.`); continue; }
      const q = shellEdgeTerms(X, edge, [...area], band); if (q.nodes.length < 3 || !q.rows) { warnings.push(`The connection "${c.name}" found only ${q.nodes.length} nodes of the solid within ${+(band * 1000).toPrecision(3)} mm of the edge of the shell, too few to pass a moment. Use smaller solid elements there, or a wider band.`); if (!q.nodes.length) continue; }
      list.push({ name: c.name, type: 'shell', ref: -1, nodes: q.nodes, terms: q.terms }); continue;
    }
    const a = areaOf(X, hit), ref = separate(merger.find(c.p ?? v(a.center[0], a.center[1], a.center[2]), true));
    if (c.type === 'distributing' && a.nodes.length > 1500) warnings.push(`The distributing connection "${c.name}" joins ${a.nodes.length} nodes, which makes the equations much slower to solve. Pick a smaller area, or use the rigid type.`);
    list.push({ name: c.name, type: c.type, ref, nodes: a.nodes, terms: c.type === 'rigid' ? rigidTerms(X, ref, a.nodes) : distributingTerms(X, ref, a) });
  }
  return { list, split };
}
/** Point in polygon (plan), counting points on the edge as inside. */
function inOutline(poly: number[][], x: number, y: number, tol: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j], dx = xj - xi, dy = yj - yi, l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - xi) * dx + (y - yi) * dy) / l2)) : 0;
    if (Math.hypot(x - xi - t * dx, y - yi - t * dy) <= tol) return true;
    if ((yi > y) !== (yj > y) && x < xi + (y - yi) / (yj - yi) * dx) inside = !inside;
  }
  return inside;
}

/**
 * Rows of the 3x3 rotation matrix are the local x, y, z axes of a member in
 * global coordinates (see the header for the convention).
 */
export function memberAxes(a: V3, b: V3, ref: number[] | null, angle: number): number[] {
  const x = unit(sub(b, a));
  let up = ref ? unit(v(ref[0], ref[1], ref[2])) : v(0, 0, 1);
  let z: V3, y: V3;
  if (len(cross(x, up)) < 1e-6) {
    // Member parallel to the reference direction (e.g. a vertical column): take y = global Y (or X if that is parallel too).
    y = Math.abs(x.y) < 0.999 ? v(0, 1, 0) : v(1, 0, 0);
    y = unit(sub(y, mul(x, dot(x, y))));
    z = cross(x, y);
  } else {
    z = unit(sub(up, mul(x, dot(up, x))));
    y = cross(z, x);
  }
  if (angle !== 0) {
    const r = xRotate(v(), x, angle);
    y = xPoint(r, y); z = xPoint(r, z);
  }
  return [x.x, x.y, x.z, y.x, y.y, y.z, z.x, z.y, z.z];
}
/** End points of a beam element including rigid offsets. */
export function beamEnds(m: FEModel, b: FEBeam): [V3, V3] {
  let a = nodeXYZ(m, b.n[0]), c = nodeXYZ(m, b.n[1]);
  if (b.off) { a = add(a, v(b.off[0][0], b.off[0][1], b.off[0][2])); c = add(c, v(b.off[1][0], b.off[1][1], b.off[1][2])); }
  return [a, c];
}
