/**
 * Steel shapes for design: one record per AISC shape (I-shapes, channels, tees, single and double angles, rectangular
 * and round HSS, pipe) and welded doubly symmetric I-shapes from their plates, and the analysis section made from it.
 * Inches and pounds per foot, as in the AISC tables.
 *
 * Axes. x and y are the AISC axes: x is the strong axis of I-shapes and channels, the axis parallel to the flange of a
 * tee, and the axis parallel to the short leg of an angle. In the model, bending about x is bending about local y
 * (moment My, shear Vz) and bending about y is bending about local z (moment Mz, shear Vy). Tees and double angles have
 * their flange (outstanding legs) on the +z side; angles have their heel at the −y, −z corner and the long leg along z;
 * channels have the web on the −y side.
 */
import { HSS_SHAPES, W_SHAPES } from '../data/aisc';
import { C_SHAPES, I_SHAPES, L_SHAPES, ROUND_SHAPES, ShapeRow, T_SHAPES } from '../data/aisc-more';
import * as fm from '../fe/model';

export type ShapeKind = 'I' | 'BU' | 'C' | 'T' | 'L' | '2L' | 'RHS' | 'CHS';
export interface SteelShape {
  kind: ShapeKind; name: string; W: number; A: number;
  /** I, C, T: depth, flange width, web and flange thickness. L: d long leg, bf short leg, tf = tw = thickness. 2L: d back-to-back leg, bf outstanding leg. RHS: d depth, bf width, tf design wall. CHS: d diameter, tf design wall. */
  d: number; bf: number; tw: number; tf: number;
  Ix: number; Zx: number; Sx: number; rx: number; Iy: number; Zy: number; Sy: number; ry: number; J: number; Cw: number;
  rts?: number; ho?: number; k?: number;
  /** Centroid: channels, from the back of the web (x); tees and 2L, from the outer face of the flange (y); angles, from the backs of the long (x) and short (y) legs. */
  x?: number; y?: number;
  /** Polar radius of gyration about the shear center and the flexural constant H (channels, tees, double angles). */
  ro?: number; H?: number;
  /** Angles: minor principal axis; tangent of the angle between the y and z axes. 2L: rz of one angle, and the gap between the angles. */
  Iz?: number; rz?: number; tanA?: number; gap?: number;
}
type Cols = (keyof SteelShape | '_')[];
const read = (kind: ShapeKind, cols: Cols) => (r: ShapeRow): SteelShape => { const s: any = { kind, name: r[0] }; cols.forEach((c, i) => { if (c !== '_') s[c] = r[i + 1]; }); return s; };
const readI = read('I', ['W', 'A', 'd', 'bf', 'tw', 'tf', 'Ix', 'Zx', 'Sx', 'rx', 'Iy', 'Zy', 'Sy', 'ry', 'J', 'Cw', 'rts', 'ho', 'k']);
const readC = read('C', ['W', 'A', 'd', 'bf', 'tw', 'tf', 'k', 'x', '_', 'Ix', 'Zx', 'Sx', 'rx', 'Iy', 'Zy', 'Sy', 'ry', 'J', 'Cw', 'ro', 'H', 'rts', 'ho']);
const readT = read('T', ['W', 'A', 'd', 'bf', 'tw', 'tf', 'k', 'y', 'Ix', 'Zx', 'Sx', 'rx', 'Iy', 'Zy', 'Sy', 'ry', 'J', 'Cw', 'ro', 'H']);
const readL0 = read('L', ['W', 'A', 'bf', 'd', 'tf', 'k', 'x', 'y', 'Ix', 'Zx', 'Sx', 'rx', 'Iy', 'Zy', 'Sy', 'ry', 'Iz', 'rz', 'J', 'Cw', 'ro', 'tanA']);
const readL = (r: ShapeRow): SteelShape => { const s = readL0(r); return { ...s, tw: s.tf }; };
const readR = (r: ShapeRow): SteelShape => { const [name, W, A, d, t, Ix, Zx, Sx, rx, J] = r; return { kind: 'CHS', name, W, A, d, bf: d, tw: t, tf: t, Ix, Zx, Sx, rx, Iy: Ix, Zy: Zx, Sy: Sx, ry: rx, J, Cw: 0 }; };
/** Mixed fractions are written "1/1/2" in the older HSS table; they read "1-1/2" here. */
const tidyName = (n: string) => n.replace(/(\d+)\/(\d+)\/(\d+)/g, '$1-$2/$3');
const readH = (r: ShapeRow): SteelShape => { const [name, W, A, Ht, B, t, Ix, Zx, Sx, rx, Iy, Zy, Sy, ry, J] = r; return { kind: 'RHS', name: tidyName(name), W, A, d: Ht, bf: B, tw: t, tf: t, Ix, Zx, Sx, rx, Iy, Zy, Sy, ry, J, Cw: 0 }; };

/** Comparable form of a name: the family and its numbers, with fractions as decimals: L4x3-1/2x3/8 -> L|4|3.5|0.375|. */
function key(name: string): string | null {
  const s = tidyName(String(name).toUpperCase().replace(/\s+/g, '').replace(/[×*]/g, 'X').replace(/_/g, '.').replace(/[–—]/g, '-')), m = /^(2L|HSS|PIPE|WT|MT|ST|HP|MC|W|M|S|C|L)([\d./X-]+?)(STD|XXS|XS|LLBB|SLBB)?$/.exec(s);
  if (!m) return null;
  const nums = m[2].split('X').map(t => { const f = /^(?:(\d+)-)?(\d+)\/(\d+)$/.exec(t); return f ? Number(f[1] ?? 0) + Number(f[2]) / Number(f[3]) : /^[\d.]+$/.test(t) ? Number(t) : NaN; });
  return nums.some(x => !Number.isFinite(x)) ? null : `${m[1]}|${nums.map(x => Math.round(x * 1000) / 1000).join('|')}|${m[3] ?? ''}`;
}
let index: Map<string, () => SteelShape> | null = null;
function table(): Map<string, () => SteelShape> {
  if (index) return index;
  index = new Map();
  const put = (rows: ShapeRow[], f: (r: ShapeRow) => SteelShape) => rows.forEach(r => { const k = key(r[0]); if (k && !index!.has(k)) index!.set(k, () => f(r)); });
  put(W_SHAPES, readI); put(I_SHAPES, readI); put(C_SHAPES, readC); put(T_SHAPES, readT); put(L_SHAPES, readL); put(HSS_SHAPES, readH); put(ROUND_SHAPES, readR);
  return index;
}
/** Finds a shape by its AISC name: W12x26, C10x20, WT7x34, L4x4x1/4, HSS8x4x1/4, HSS6.625x0.280, Pipe6STD, 2L4x3-1/2x3/8x3/4LLBB. */
export function findShape(name: string): SteelShape | undefined {
  const k = key(name); if (!k) return undefined;
  if (k.startsWith('2L|')) {
    const [, ...rest] = k.split('|'), side = rest.pop()!, n = rest.map(Number); if (n.length < 3 || n.length > 4) return undefined;
    const one = table().get(`L|${n.slice(0, 3).join('|')}|`) ?? table().get(`L|${n[1]}|${n[0]}|${n[2]}|`);
    return one ? doubleAngle(one(), n[3] ?? 0, side === 'SLBB' ? 'SLBB' : 'LLBB') : undefined;
  }
  return table().get(k)?.();
}
export const shapeNames = (kinds?: ShapeKind[]): string[] => [...table().values()].map(f => f()).filter(s => !kinds || kinds.includes(s.kind)).map(s => s.name);

/** Two equal angles back to back with a gap, by the parallel axis theorem from the properties of one angle. */
export function doubleAngle(a: SteelShape, gap: number, side: 'LLBB' | 'SLBB'): SteelShape {
  const long = side === 'LLBB', t = a.tf, d = long ? a.d : a.bf, b = long ? a.bf : a.d;
  // In the pair, x is the axis perpendicular to the back-to-back legs, y the axis of symmetry between them.
  const [I1, Z1, S1, r1, I2, off, y] = long ? [a.Ix, a.Zx, a.Sx, a.rx, a.Iy, a.x!, a.y!] : [a.Iy, a.Zy, a.Sy, a.ry, a.Ix, a.y!, a.x!], A = 2 * a.A, e = off + gap / 2;
  const Iy = 2 * (I2 + a.A * e * e), ry = Math.sqrt(Iy / A), yo = y - t / 2, ro2 = yo * yo + r1 * r1 + ry * ry;
  const label = `2L${a.name.slice(1)}${gap > 0 ? `x${fraction(gap)}` : ''}${a.d === a.bf ? '' : side}`;
  return { kind: '2L', name: label, W: 2 * a.W, A, d, bf: b, tw: t, tf: t, Ix: 2 * I1, Zx: 2 * Z1, Sx: 2 * S1, rx: r1, Iy, Zy: A * e, Sy: Iy / (b + gap / 2), ry, J: 2 * a.J, Cw: 0, y, ro: Math.sqrt(ro2), H: 1 - yo * yo / ro2, rz: a.rz, gap };
}
const fraction = (x: number): string => { for (const q of [1, 2, 4, 8, 16]) { const p = x * q; if (Math.abs(p - Math.round(p)) < 1e-6) { const n = Math.round(p), w = Math.floor(n / q), r = n % q; return r === 0 ? String(w) : `${w ? `${w}-` : ''}${r}/${q}`; } } return String(x); };

/** Welded I-shape with equal flanges, from its plates (no fillets): properties by the formulas for thin rectangles. */
export function builtUpI(d: number, bf: number, tw: number, tf: number, name?: string): SteelShape {
  if (!(d > 0 && bf > 0 && tw > 0 && tf > 0)) throw new Error('All dimensions must be positive');
  if (2 * tf >= d || tw >= bf) throw new Error('Flange or web thickness is too large for the I-section');
  const h = d - 2 * tf, A = 2 * bf * tf + h * tw, Ix = (bf * d ** 3 - (bf - tw) * h ** 3) / 12, Iy = (2 * tf * bf ** 3 + h * tw ** 3) / 12, Sx = 2 * Ix / d, ho = d - tf, Cw = Iy * ho * ho / 4;
  return { kind: 'BU', name: name ?? `Built-up I ${+d.toFixed(2)}x${+bf.toFixed(2)}`, W: A * 0.2836 * 12, A, d, bf, tw, tf, Ix, Zx: bf * tf * (d - tf) + tw * h * h / 4, Sx, rx: Math.sqrt(Ix / A), Iy, Zy: tf * bf * bf / 2 + h * tw * tw / 4, Sy: 2 * Iy / bf, ry: Math.sqrt(Iy / A), J: (2 * bf * tf ** 3 + h * tw ** 3) / 3, Cw, rts: Math.sqrt(Math.sqrt(Iy * Cw) / Sx), ho, k: tf };
}
/** The design record of an analysis section, if it has one (sections made by AISC Shape or Built-up I Section). */
export function shapeOf(sec: fm.Section | null | undefined): SteelShape | null {
  const s = (sec as any)?.aisc; if (!s) return null;
  return s.kind ? s as SteelShape : { kind: 'I', ...s } as SteelShape;       // W shapes of earlier versions carry no kind
}

// ---- geometry of single angles (sharp corners), about the principal axes w (major) and z (minor) -------------------------
export interface AngleGeometry {
  /** Unit vector of the w axis in (y, z) of the model section; the z axis is (−wz, wy). */
  wy: number; wz: number; Iw: number; Iz: number;
  /** Toe A of the long leg, heel B and toe C of the short leg: coordinate along the w axis (distance from the z axis), then along the z axis (distance from the w axis). The toes are taken at the middle of the tip, as in the AISC tables. */
  A: [number, number]; B: [number, number]; C: [number, number];
  /** Shear center in the same coordinates, and the section property βw (positive with the short leg in compression). */
  so: [number, number]; betaW: number;
}
export function angleGeometry(s: SteelShape): AngleGeometry {
  const { d, bf: b, tf: t } = s, x = s.x!, y = s.y!;
  // The minor axis z leans from the long leg away from the heel by α, so the major axis w leans from the short leg by α.
  const al = Math.atan(s.tanA!), wy = Math.cos(al), wz = Math.sin(al);
  const at = (py: number, pz: number): [number, number] => { const Y = py - x, Z = pz - y; return [Y * wy + Z * wz, -Y * wz + Z * wy]; };
  const Iw = s.Ix + s.Iy - s.Iz!, so = at(t / 2, t / 2);
  // βw = (1/Iw) ∫ v (u² + v²) dA − 2 v0, with v the distance from the w axis (Commentary F10, Table C-F10.1), by exact Gauss quadrature over the two legs.
  const g = [-Math.sqrt(0.6), 0, Math.sqrt(0.6)], wt = [5 / 9, 8 / 9, 5 / 9]; let I = 0;
  const cy = (d * t * t / 2 + (b - t) * t * (t + (b - t) / 2)) / (t * (b + d - t)), cz = (b * t * t / 2 + (d - t) * t * (t + (d - t) / 2)) / (t * (b + d - t));
  for (const [y0, y1, z0, z1] of [[0, t, 0, d], [t, b, 0, t]]) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const Y = (y0 + y1) / 2 + g[i] * (y1 - y0) / 2 - cy, Z = (z0 + z1) / 2 + g[j] * (z1 - z0) / 2 - cz, u = Y * wy + Z * wz, v = -Y * wz + Z * wy;
    I += wt[i] * wt[j] * (y1 - y0) * (z1 - z0) / 4 * v * (u * u + v * v);
  }
  const vs = -(t / 2 - cy) * wz + (t / 2 - cz) * wy, beta = I / Iw - 2 * vs;
  return { wy, wz, Iw, Iz: s.Iz!, A: at(t / 2, d), B: at(0, 0), C: at(b, t / 2), so, betaW: b === d ? 0 : Math.abs(beta) };
}

// ---- analysis sections ---------------------------------------------------------------------------------------------------
const IN = 0.0254;
/** The section used in the analysis: tabulated properties, an outline for drawing, and the shape itself for the checks. */
export function sectionOf(s: SteelShape): fm.Section {
  const i4 = IN ** 4, i3 = IN ** 3, i2 = IN ** 2, D = s.d * IN, B = s.bf * IN, tw = s.tw * IN, tf = s.tf * IN;
  const props = { name: s.name, A: s.A * i2, Iy: s.Ix * i4, Iz: s.Iy * i4, J: s.J * i4, Zy: s.Zx * i3, Zz: s.Zy * i3 };
  let base: fm.Section, shear: Partial<fm.Section> = {};
  switch (s.kind) {
    case 'I': case 'BU': base = fm.secI(D, B, tw, tf); shear = { Asz: D * tw, Asy: 5 / 3 * B * tf }; break;
    case 'C': { base = fm.secChannel(D, B, tw, tf); const x = s.x! * IN, dx = base.shape!.outer[0][0] + x; base = { ...base, cy: Math.max(x, B - x), shape: { outer: base.shape!.outer.map(p => [p[0] - dx, p[1]]) } }; shear = { Asz: D * tw, Asy: 5 / 3 * B * tf }; break; }
    case 'L': { const x = s.x! * IN, y = s.y! * IN, t = tf; base = { ...fm.secAngle(D, B, t), cy: Math.max(x, B - x), cz: Math.max(y, D - y), shape: { outer: [[-x, -y], [B - x, -y], [B - x, t - y], [t - x, t - y], [t - x, D - y], [-x, D - y]] } }; break; }
    case 'T': case '2L': {
      const y = s.y! * IN, hw = s.kind === '2L' ? tf + s.gap! * IN / 2 : tw / 2, hb = s.kind === '2L' ? B + s.gap! * IN / 2 : B / 2;
      base = { ...fm.secGeneric(s.name, 1, 1, 1, 1), cy: hb, cz: Math.max(y, D - y), Asz: D * 2 * (s.kind === '2L' ? tf : tw / 2), Asy: 5 / 6 * (s.kind === '2L' ? 2 * B : B) * tf, shape: { outer: [[-hw, y - D], [hw, y - D], [hw, y - tf], [hb, y - tf], [hb, y], [-hb, y], [-hb, y - tf], [-hw, y - tf]] } }; break;
    }
    case 'RHS': base = fm.secRectHollow(B, D, tf); break;
    case 'CHS': base = fm.secTube(D, tf); break;
  }
  // Angles: the product of inertia that gives the tabulated radius of gyration about the minor principal axis; negative with both legs on the positive sides.
  const Iyz: { Iyz?: number } = s.kind === 'L' ? { Iyz: -Math.sqrt(Math.max(0, (s.Ix - s.Iz!) * (s.Iy - s.Iz!))) * i4 } : {};
  return { ...base, ...shear, ...props, ...Iyz, aisc: s } as unknown as fm.Section;
}
