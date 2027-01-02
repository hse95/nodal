/** Helpers for the blind run of meshed solids: every model is built and solved through the components a user has. */
import '../../../src/components';
import { Engine, registry } from '../../../src/core/graph';
import { GB } from '../../../src/examples';
import { SolidFinder, quantityAt, valueAt, solidError, solidPeak } from '../../../src/fe/solid-post';
import { solidSlots, solidNodalValues, SolidQuantity } from '../../../src/fe/solid';
import { readFileSync } from 'node:fs';
import { parseSTL } from '../../../src/io/formats';
import { unitSystem } from '../../../src/fe/units';

export type P3 = [number, number, number];
export type C = Record<string, unknown>;
export const P = (p: number[]) => ({ x: p[0], y: p[1], z: p[2] });
export const arr = (p: any): P3 => [p.x, p.y, p.z];
export const pi = Math.PI;
export const pct = (a: number, b: number) => 100 * (a / b - 1);
/** Flat facets around a full circle: 96, which the help of Cylinder and Sphere asks for. */
export const SEG = 96;

/** A graph that can grow after a run: nodes that are done are not run again. */
export class Job {
  g: GB; e = new Engine(); last = 0;
  readonly U; 
  constructor(readonly units: 'SI' | 'US' = 'SI') { this.g = new GB('blind', '', units); this.U = unitSystem(units); }
  /** A point of the case (m) in the length of the project. */
  p(p: number[]) { const f = this.U.len.f; return P(p.map(x => x / f)); }
  pl(o: number[], z?: number[]) { return pl(o.map(x => x / this.U.len.f), z); }
  n(k: string, type: string, consts: C = {}): string { this.g.n(k, type, 0, 0, { consts } as never); return k; }
  w(a: string, b: string, inp: string, out: string | number = 0): this { this.g.w(a, b, inp, out); return this; }
  uid(s: string) { return `${s}${++this.last}`; }
  /** A node with wires: inputs given as '@key' or '@key.Output' are wired. */
  add(type: string, inputs: C = {}, key = this.uid('n')): string {
    const c: C = {}, ws: [string, string | number, string][] = [];
    for (const [k, x] of Object.entries(inputs)) { if (x === undefined) continue; const l = typeof x === 'string' && x[0] === '@' ? [x] : Array.isArray(x) && typeof x[0] === 'string' && x[0][0] === '@' ? x as string[] : null; if (l) for (const r of l) { const [a, o] = r.slice(1).split('.'); ws.push([a, o ?? 0, k]); } else c[k] = x; }
    this.n(key, type, c); for (const [a, o, k] of ws) this.w(a, key, k, o); return '@' + key;
  }
  /** The pause lets the test runner speak between long runs. */
  async go() { await new Promise(r => setTimeout(r, 0)); await this.e.run(this.g.p); return this; }
  st(k: string) { return this.e.status(this.g.ids[k.replace('@', '')]); }
  all(k: string, name?: string): any[] { const id = k.replace('@', ''), d = registry.get(this.g.p.graph.nodes.find(n => n.id === this.g.ids[id])!.type)!, i = name ? d.outputs.findIndex(o => o.name === name) : 0; if (i < 0) throw new Error(`no output ${name} on ${d.id}`); return (this.e.outputs(this.g.ids[id])[i]?.allItems() ?? []) as any[]; }
  one(k: string, name?: string): any { return this.all(k, name)[0]; }
  /** Messages of all components, and whether one of them failed. */
  log(): { errors: string[]; warnings: string[] } { const errors: string[] = [], warnings: string[] = []; for (const [k, id] of Object.entries(this.g.ids)) { const s = this.e.status(id), t = this.g.p.graph.nodes.find(n => n.id === id)!.type; if (s.state === 'error') errors.push(...s.messages.map(m => `${t}: ${m}`)); else if (s.state !== 'ok' && s.state !== 'idle') warnings.push(...s.messages.map(m => `${t}: ${m}`)); void k; } return { errors, warnings }; }
  must(): this { const l = this.log(); if (l.errors.length) throw new Error(l.errors.join(' | ')); return this; }

  // ---- bodies
  box(o: number[], a: number, b: number, c: number) { return this.add('solid.box', { Plane: this.pl(o), X: a / this.U.len.f, Y: b / this.U.len.f, Z: c / this.U.len.f }); }
  cyl(o: number[], r: number, h: number, z: P3 = [0, 0, 1], seg = SEG) { return this.add('solid.cylinder', { Plane: this.pl(o, z), Radius: r / this.U.len.f, Height: h / this.U.len.f, Segments: seg }); }
  sphere(o: number[], r: number, seg = SEG) { return this.add('solid.sphere', { Center: this.p(o), Radius: r / this.U.len.f, Segments: seg }); }
  poly(pts: number[][]) { return this.add('crv.polyline', { Vertices: pts.map(p => this.p(p)), Closed: true }); }
  /** Profile in (r, z), turned about Z. */
  rev(rz: number[][], angle = 2 * pi, seg = SEG) { return this.add('solid.revolve', { Profile: this.poly(rz.map(([r, z]) => [r, 0, z])), Angle: angle, Segments: seg }); }
  ext(xy: number[][], h: number, z0 = 0) { return this.add('solid.extrude', { Curve: this.poly(xy.map(([x, y]) => [x, y, z0])), Direction: this.p([0, 0, h]) }); }
  cut(a: string, b: string) { return this.add('solid.difference', { A: a, B: b }); }
  keep(a: string, b: string) { return this.add('solid.intersection', { A: a, B: b }); }
  join(a: string, b: string) { return this.add('solid.union', { A: a, B: b }); }
  stl(name: string, scale = 1) { const b = readFileSync(new URL('./files/' + name, import.meta.url)), m = parseSTL(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer), v: any[] = []; for (let i = 0; i < m.v.length; i += 3) v.push(P([m.v[i], m.v[i + 1], m.v[i + 2]])); const k = this.add('mesh.construct', { Vertices: v, Faces: m.f.map(f => f.join(';')) }); return scale === 1 ? k : this.add('xform.scale', { Geometry: k, Factor: scale, Center: P([0, 0, 0]) }); }
  // ---- structure. All numbers in SI units of the cases (m, N, Pa); this turns them into kN, MPa and so on.
  mat(m: any = {}, key?: string) { const E = m.E_Pa ?? 210e9, nu = m.nu ?? 0.3; return this.add('fe.material.custom', { Name: 'M', E: E / this.U.stress.f, Nu: nu, G: 0, Density: (m.rho_kg_m3 ?? 7850) / this.U.density.f, Strength: (m.yield_Pa ?? 1e15) / this.U.stress.f, Alpha: (m.alpha_per_K ?? 1.2e-5) / this.U.alpha.f }, key); }
  mesh(body: string, mat: string, o: C = {}, key?: string) { const f = this.U.len.f; o = { ...o }; for (const k of ['Size', 'Curve Size', 'Refine Size', 'Refine Radius']) if (typeof o[k] === 'number') o[k] = (o[k] as number) / f; if (o['Refine At']) o['Refine At'] = (o['Refine At'] as number[][]).map(p => this.p(p)); return this.add('fe.solid.mesh', { Mesh: body, Material: mat, ...o }, key); }
  pick(els: string, o: C) { return this.add('fe.solid.pick', { Elements: els, ...o }); }
  plane(els: string, o: number[], n: P3, more: C = {}) { return this.pick(els, { Plane: this.pl(o, n), ...more }); }
  at(els: string, p: number[], more: C = {}) { return this.pick(els, { Point: this.p(p), ...more }); }
  hold(faces: string, cond: string, move?: number[]) { return this.add('fe.solid.hold', { Faces: faces, Conditions: cond, Movement: move ? P(move.map(x => x / this.U.dim.f)) : undefined }); }
  /** A list of points, typed into a Panel, one per line. */
  list(pts: { x: number; y: number; z: number }[]) { const k = this.uid('panel'); this.g.n(k, 'param.panel', 0, 0, { state: { text: pts.map(p => `${p.x}, ${p.y}, ${p.z}`).join('\n') } } as never); return '@' + k; }
  sup(pts: number[][], cond: string, plane?: C) { return this.add('fe.support', { Point: this.list(pts.map(p => this.p(p))), Conditions: cond, Plane: plane }); }
  /** Prescribed movements, one per point, in meters. */
  move(pts: number[][], cond: string, u: number[][]) { return this.add('fe.support.disp', { Point: this.list(pts.map(p => this.p(p))), Conditions: cond, Translation: this.list(u.map(x => P(x.map(y => y / this.U.dim.f)))) }); }
  press(faces: string, p: number, dir?: number[], lc?: string) { return this.add('fe.solid.press', { Faces: faces, Pressure: p / this.U.pressure.f, Direction: dir ? P(dir) : undefined, Case: lc }); }
  force(faces: string, f: number[], m: number[] = [0, 0, 0], at?: number[], lc?: string) { return this.add('fe.solid.force', { Faces: faces, Force: P(f.map(x => x / this.U.force.f)), Moment: P(m.map(x => x / this.U.moment.f)), Point: at ? this.p(at) : undefined, Case: lc }); }
  model(els: string[], sups: string[], loads: string[] = []) { return this.add('fe.assemble', { Elements: els, Supports: sups.length ? sups : undefined, Loads: loads.length ? loads : undefined }); }
  nodes(faces: string): P3[] { return this.all(faces, 'Points').map(p => arr(p).map(x => x * this.U.len.f) as P3); }
}
/** Plane with normal z. */
export function pl(o: number[], z: number[] = [0, 0, 1]): C {
  const l = Math.hypot(...z), n = z.map(x => x / l), a = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], d = a[0] * n[0] + a[1] * n[1] + a[2] * n[2], x0 = a.map((q, i) => q - d * n[i]), L = Math.hypot(...x0), x = x0.map(q => q / L), y = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]];
  return { k: 'plane', o: P(o), x: P(x), y: P(y), z: P(n) };
}
export const nearest = (pts: number[][], p: number[]): P3 => pts.reduce((a, b) => (Math.hypot(b[0] - p[0], b[1] - p[1], b[2] - p[2]) < Math.hypot(a[0] - p[0], a[1] - p[1], a[2] - p[2]) ? b : a)) as P3;

// ---- results
export interface Res { r: any; c: any; find: SolidFinder }
export const res = (r: any, c = 0): Res => ({ r, c: r.cases[c], find: new SolidFinder(r.model) });
const node = (r: any, p: number[], on?: (x: number[]) => boolean): number => { const X = r.model.nodes; let b = -1, d = Infinity; for (let i = 0; i < X.length / 3; i++) { const q = [X[3 * i], X[3 * i + 1], X[3 * i + 2]]; if (on && !on(q)) continue; const e = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]); if (e < d) { d = e; b = i; } } return b; };
/** A value at a point, as Stress Along Line gives it; on a curved face that the point misses by a hair, at the nearest node. */
export function at(x: Res, p: number[], q: SolidQuantity): number {
  const h = x.find.find(p); if (h) return quantityAt(x.r.model, x.c, h, q);
  const n = node(x.r, p), sl = solidSlots(x.r.model), vals = solidNodalValues(x.r.model, x.c, q), l: number[] = []; for (let i = 0; i < sl.count; i++) if (sl.node[i] === n) l.push(vals[i]); return l.reduce((a, b) => a + b, 0) / l.length;
}
export function stress(x: Res, p: number[]): number[] { const h = x.find.find(p); if (h) return valueAt(x.r.model, x.c, h).s; return (['sxx', 'syy', 'szz', 'sxy', 'syz', 'szx'] as SolidQuantity[]).map(q => at(x, p, q)); }
/** Displacement of the node nearest to a point (Displacement At Point). */
export const disp = (x: Res, p: number[]): P3 => { const n = node(x.r, p); return [0, 1, 2].map(d => x.c.u[6 * n + d]) as P3; };
/** All nodes with a condition: position, displacement and smoothed stresses. */
export function nodesWhere(x: Res, on: (p: number[]) => boolean): { p: number[]; u: number[]; s: number[] }[] {
  const m = x.r.model, sl = solidSlots(m), out: { p: number[]; u: number[]; s: number[] }[] = [];
  for (let i = 0; i < sl.count; i++) { const n = sl.node[i], p = [m.nodes[3 * n], m.nodes[3 * n + 1], m.nodes[3 * n + 2]]; if (on(p)) out.push({ p, u: [0, 1, 2].map(d => x.c.u[6 * n + d]), s: Array.from(x.c.solidN.subarray(6 * i, 6 * i + 6)) }); } return out;
}
/** Sum of the reactions of the nodes with a condition, and their moment about a point. */
export function reaction(x: Res, on: (p: number[]) => boolean = () => true, o: number[] = [0, 0, 0]): { f: P3; m: P3 } {
  const X = x.r.model.nodes, R = x.c.reactions, f: P3 = [0, 0, 0], m: P3 = [0, 0, 0];
  for (let i = 0; i < X.length / 3; i++) { const p = [X[3 * i], X[3 * i + 1], X[3 * i + 2]]; if (!on(p)) continue; const q = [R[6 * i], R[6 * i + 1], R[6 * i + 2]], d = p.map((a, k) => a - o[k]); for (let k = 0; k < 3; k++) { f[k] += q[k]; m[k] += d[(k + 1) % 3] * q[(k + 2) % 3] - d[(k + 2) % 3] * q[(k + 1) % 3] + R[6 * i + 3 + k]; } } return { f, m };
}
export const principal = (s: number[]): number[] => { const [a, b, c, d, e, f] = s, m = (a + b + c) / 3, q = (a - m) ** 2 + (b - m) ** 2 + (c - m) ** 2 + 2 * (d * d + e * e + f * f), p = Math.sqrt(q / 6) || 1e-300, A = (a - m) / p, B = (b - m) / p, K = (c - m) / p, D = d / p, E = e / p, F = f / p, r = Math.max(-1, Math.min(1, (A * (B * K - E * E) - D * (D * K - E * F) + F * (D * E - B * F)) / 2)), t = Math.acos(r) / 3; return [m + 2 * p * Math.cos(t), m + 2 * p * Math.cos(t - 2 * pi / 3), m + 2 * p * Math.cos(t + 2 * pi / 3)]; };
export const vonMises = (s: number[]) => Math.sqrt(((s[0] - s[1]) ** 2 + (s[1] - s[2]) ** 2 + (s[2] - s[0]) ** 2) / 2 + 3 * (s[3] ** 2 + s[4] ** 2 + s[5] ** 2));
export const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
/** What the program itself says about the mesh: number of nodes, its error estimate, and its doubt about the peak. */
export function quality(x: Res): C { const m = x.r.model; if (!x.c?.solidN) return { nodes: m.nodes.length / 3, elements: m.solids?.length }; const pk = solidPeak(m, x.c, 'vonMises'); let err = NaN; try { err = 100 * solidError(m, x.c).total; } catch { /* mixed models */ } return { nodes: m.nodes.length / 3, elements: m.solids.length, 'estimated error %': +err.toFixed(2), 'peak von Mises': pk.value, 'spread %': +(100 * pk.spread).toFixed(0), doubt: pk.doubt }; }
