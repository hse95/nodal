/**
 * Convenience constructors for structural parts. Used by the graph components,
 * the benchmark builders and the examples, so that all three create models
 * through the same code path.
 */
import { V3, v, lerp, dist } from '../geom/vec';
import type { BeamPart, ShellPart, SupportPart, LoadPart, Material, Section, MemberType, SpringPart, MassPart, DiaphragmPart, SolidPart, LinkPart, LinkLaw } from './model';
import type { Plane } from '../geom/vec';
import { Mesh, mv } from '../geom/mesh';

export interface BeamOptions {
  id?: string; type?: MemberType; shear?: boolean; ref?: V3 | null; angle?: number;
  /** Release flags: 12 booleans, or a string such as "ry,rz" applied to the start / end. */
  relStart?: string; relEnd?: string; rel?: boolean[];
  offA?: V3 | null; offB?: V3 | null; pre?: number; l0?: number;
}
const DOF_KEYS = ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'];
/** "ry, rz" -> six flags. Also accepts "pin" (ry, rz), "ball" (rx, ry, rz) and the digit form "000011". */
export function parseDofs(s: string | undefined | null): boolean[] {
  const out = [false, false, false, false, false, false];
  if (!s) return out;
  const t = s.trim().toLowerCase();
  if (/^[01]{6}$/.test(t)) return t.split('').map(c => c === '1');
  if (t === 'pin' || t === 'hinge') return [false, false, false, false, true, true];
  if (t === 'ball') return [false, false, false, true, true, true];
  if (t === 'fixed' || t === 'all') return [true, true, true, true, true, true];
  if (t === 'pinned') return [true, true, true, false, false, false];
  for (const tok of t.split(/[\s,;]+/).filter(x => x)) {
    const i = DOF_KEYS.indexOf(tok.replace(/^t/, 'u').replace(/^([xyz])$/, 'u$1'));
    if (i < 0) throw new Error(`Unknown degree of freedom "${tok}". Use ux, uy, uz, rx, ry, rz.`);
    out[i] = true;
  }
  return out;
}
export function beam(a: V3, b: V3, mat: Material, sec: Section, o: BeamOptions = {}): BeamPart {
  const rel = o.rel ?? [...parseDofs(o.relStart), ...parseDofs(o.relEnd)];
  const type = o.type ?? 'beam';
  return {
    k: 'element', kind: 'beam', id: o.id ?? 'B', a, b, type, mat, sec, shear: o.shear ?? false, ref: o.ref ?? null, angle: o.angle ?? 0,
    rel, offA: o.offA ?? null, offB: o.offB ?? null, pre: o.pre ?? 0, l0: o.l0 ?? 1, ci: 0, cn: 1,
    summary: `${type === 'beam' ? 'Beam' : type[0].toUpperCase() + type.slice(1)} "${o.id ?? 'B'}" L=${+dist(a, b).toFixed(3)} m, ${sec.name}, ${mat.name}`,
  };
}
/** A straight member split into n elements. Releases and offsets apply to the outer ends only. */
export function beamChain(a: V3, b: V3, n: number, mat: Material, sec: Section, o: BeamOptions = {}): BeamPart[] {
  const out: BeamPart[] = [], rs = parseDofs(o.relStart), re = parseDofs(o.relEnd), none = parseDofs('');
  const full = o.rel ?? [...rs, ...re];
  for (let i = 0; i < n; i++) {
    const rel = [...(i === 0 ? full.slice(0, 6) : none), ...(i === n - 1 ? full.slice(6) : none)];
    out.push(beam(lerp(a, b, i / n), lerp(a, b, (i + 1) / n), mat, sec, { ...o, rel, relStart: undefined, relEnd: undefined, offA: i === 0 ? o.offA : null, offB: i === n - 1 ? o.offB : null }));
    out[i].ci = i; out[i].cn = n;
  }
  return out;
}
/**
 * Two-node spring between points a and b: stiffness [kx, ky, kz, krx, kry, krz] (N/m and N·m/rad), in global axes or,
 * with `local`, in the spring's own axes (x from a to b, y and z as for a member). Its two ends must be different points.
 */
export function spring(a: V3, b: V3, stiff: number[], o: { local?: boolean; id?: string } = {}): SpringPart {
  const k = [0, 1, 2, 3, 4, 5].map(i => stiff[i] ?? 0);
  return { k: 'element', kind: 'spring', id: o.id ?? 'K', a, b, stiff: k, local: !!o.local, summary: `Spring "${o.id ?? 'K'}" ${o.local ? 'local' : 'global'} k = (${k.slice(0, 3).join(', ')}) N/m, (${k.slice(3).join(', ')}) N·m/rad` };
}
/** Point mass m (kg) with rotational inertia I = [Ix, Iy, Iz] (kg·m²) about global axes. Mass only: no weight under gravity loads. */
export function pointMass(p: V3, m: number, I: number[] = [0, 0, 0]): MassPart {
  return { k: 'element', kind: 'mass', p, m, I: [0, 1, 2].map(i => I[i] ?? 0), summary: `Point mass ${m} kg at (${+p.x.toFixed(3)}, ${+p.y.toFixed(3)}, ${+p.z.toFixed(3)})${I.some(x => x) ? `, inertia (${I.join(', ')}) kg·m²` : ''}` };
}
export function shell(pts: V3[], mat: Material, t: number, id = 'S'): ShellPart {
  return { k: 'element', kind: 'shell', id, pts, mat, t, summary: `Shell "${id}" t=${+(t * 1000).toFixed(1)} mm, ${mat.name}` };
}
export function shellsFromMesh(m: Mesh, mat: Material, t: number, id = 'S'): ShellPart[] {
  const out: ShellPart[] = [];
  for (const f of m.f) {
    if (f.length === 3 || f.length === 4) out.push(shell(f.map(i => mv(m, i)), mat, t, id));
    else for (let i = 1; i + 1 < f.length; i++) out.push(shell([mv(m, f[0]), mv(m, f[i]), mv(m, f[i + 1])], mat, t, id));
  }
  return out;
}
export function support(p: V3, fix: string | boolean[] = 'fixed', o: { axes?: Plane | null; disp?: number[] | null; spring?: number[] | null } = {}): SupportPart {
  const f = typeof fix === 'string' ? parseDofs(fix) : fix;
  const names = f.map((x, i) => (x ? DOF_KEYS[i] : '')).filter(x => x).join(' ');
  return { k: 'support', p, fix: f, axes: o.axes ?? null, disp: o.disp ?? null, spring: o.spring ?? null, summary: `Support at (${+p.x.toFixed(3)}, ${+p.y.toFixed(3)}, ${+p.z.toFixed(3)}) fixing ${names || 'nothing'}${o.spring ? ' + springs' : ''}` };
}
export function pointLoad(p: V3, f: V3, m: V3 = v(), lc = 'LC1'): LoadPart {
  return { k: 'load', kind: 'point', p, f, m, lc, summary: `Point load (${f.x}, ${f.y}, ${f.z}) N in ${lc}` };
}
export function lineLoad(w1: V3, w2: V3 = w1, o: { ids?: string[] | null; sys?: 'global' | 'local' | 'projected'; lc?: string } = {}): LoadPart {
  return { k: 'load', kind: 'line', ids: o.ids ?? null, w1, w2, sys: o.sys ?? 'global', lc: o.lc ?? 'LC1', summary: `Line load (${w1.x}, ${w1.y}, ${w1.z}) N/m in ${o.lc ?? 'LC1'}` };
}
export function gravityLoad(dir: V3 = v(0, 0, -1), lc = 'LC1'): LoadPart { return { k: 'load', kind: 'gravity', dir, lc, summary: `Self-weight x (${dir.x}, ${dir.y}, ${dir.z}) g in ${lc}` }; }
export function tempLoad(dT: number, gy = 0, gz = 0, ids: string[] | null = null, lc = 'LC1'): LoadPart { return { k: 'load', kind: 'temp', ids, dT, gy, gz, lc, summary: `Temperature dT=${dT} K in ${lc}` }; }
export function pressureLoad(p: number, o: { dir?: V3 | null; projected?: boolean; ids?: string[] | null; lc?: string } = {}): LoadPart {
  return { k: 'load', kind: 'pressure', ids: o.ids ?? null, p, dir: o.dir ?? null, projected: !!o.projected, lc: o.lc ?? 'LC1', summary: `Area load ${p} Pa in ${o.lc ?? 'LC1'}` };
}
export function combo(name: string, factors: Record<string, number>): LoadPart {
  return { k: 'load', kind: 'combo', lc: name, factors, summary: `Combination ${name} = ${Object.entries(factors).map(([k, f]) => `${f} ${k}`).join(' + ')}` };
}
/** Mass source for modal, spectrum, seismic and time history analyses: masses from the vertical loads of these cases times the factors. */
export function massSource(factors: Record<string, number>, self = true, shift?: [number, number]): LoadPart {
  return { k: 'load', kind: 'mass', lc: '', factors, self, ...(shift?.some(x => x !== 0) ? { shift } : {}), summary: `Mass source: ${self ? 'element and point masses' : 'point masses only'}${Object.entries(factors).map(([k, f]) => ` + ${f} ${k}`).join('')}` };
}
/** Rigid floor diaphragm at a level (global Z, m), over all nodes at that level or those inside an outline in plan. */
export function diaphragm(level: number, o: { name?: string; outline?: V3[] | null; tol?: number } = {}): DiaphragmPart {
  const name = o.name ?? `Floor ${+level.toFixed(3)}`;
  return { k: 'support', kind: 'diaphragm', name, level, outline: o.outline?.length ? o.outline.map(p => [p.x, p.y]) : null, tol: o.tol ?? 1e-3, summary: `Rigid diaphragm "${name}" at Z = ${+level.toFixed(3)} m` };
}
/** Solid element from 8 (hexahedron), 6 (wedge), 4 or 10 (tetrahedron) points. */
export function solid(pts: V3[], mat: Material, id = 'V'): SolidPart { return { k: 'element', kind: 'solid', id, pts, mat, summary: `${pts.length === 8 ? 'Hexahedron' : pts.length === 6 ? 'Wedge' : 'Tetrahedron'} "${id}", ${mat.name}` }; }
/** Nonlinear link from a to b; `laws` are for the six directions in link axes (x from a to b). */
export function link(a: V3, b: V3, laws: (LinkLaw | null)[], o: { id?: string; ref?: V3 | null; angle?: number } = {}): LinkPart {
  const L = [0, 1, 2, 3, 4, 5].map(i => laws[i] ?? null);
  return { k: 'element', kind: 'link', id: o.id ?? 'Link', a, b, laws: L, ref: o.ref ?? null, angle: o.angle ?? 0, summary: `Link "${o.id ?? 'Link'}": ${L.map((l, i) => (l ? `${DOF_KEYS[i]} ${l.t}` : '')).filter(x => x).join(', ') || 'no stiffness'}` };
}
/** Midside nodes added to the 4 corners of a tetrahedron, in the order 12, 23, 31, 14, 24, 34. */
export function quadraticTet(p: V3[]): V3[] { return [...p, ...[[0, 1], [1, 2], [2, 0], [0, 3], [1, 3], [2, 3]].map(([i, j]) => lerp(p[i], p[j], 0.5))]; }
/** Structured hexahedra between 8 corners (bottom face around, then the top face), n[0] x n[1] x n[2] elements; trilinear in between. */
export function solidBox(c: V3[], n: number[], mat: Material, id = 'V'): SolidPart[] {
  const [nx, ny, nz] = n, at = (i: number, j: number, k: number): V3 => {
    const r = i / nx, s = j / ny, t = k / nz, w = [(1 - r) * (1 - s) * (1 - t), r * (1 - s) * (1 - t), r * s * (1 - t), (1 - r) * s * (1 - t), (1 - r) * (1 - s) * t, r * (1 - s) * t, r * s * t, (1 - r) * s * t];
    let x = 0, y = 0, z = 0; w.forEach((q, a) => { x += q * c[a].x; y += q * c[a].y; z += q * c[a].z; });
    return v(x, y, z);
  }, out: SolidPart[] = [];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) out.push(solid([at(i, j, k), at(i + 1, j, k), at(i + 1, j + 1, k), at(i, j + 1, k), at(i, j, k + 1), at(i + 1, j, k + 1), at(i + 1, j + 1, k + 1), at(i, j + 1, k + 1)], mat, id));
  return out;
}
/** Pressure on the outer face of the solids at point p, and on the faces that continue it (edges turning by less than `angle` degrees). */
export function facePressure(p: V3, q: number, o: { dir?: V3 | null; projected?: boolean; angle?: number; lc?: string } = {}): LoadPart {
  return { k: 'load', kind: 'face', p, q, angle: o.angle ?? 30, dir: o.dir ?? null, projected: !!o.projected, lc: o.lc ?? 'LC1', summary: `Pressure ${q} Pa on the solid face at (${+p.x.toFixed(3)}, ${+p.y.toFixed(3)}, ${+p.z.toFixed(3)}) in ${o.lc ?? 'LC1'}` };
}
