/** Helpers for the blind run: models are built through the components a user has; the engine is called only where no component takes the given data. */
import '../../../src/components';
import { Engine, registry } from '../../../src/core/graph';
import { GB } from '../../../src/examples';
import { solveMember, beamStatics, readHold, Hold, LineQ, PointQ } from '../../../src/stability/member';
import type { ThinWalled } from '../../../src/stability/thinwall';

export const near = (a: number, b: number) => 100 * (a / b - 1);
export interface Sec { type: string; consts?: Record<string, unknown>; units?: 'SI' | 'US' }
export type Consts = Record<string, unknown>;
export async function run(g: GB) {
  const e = new Engine(); await e.run(g.p); const id = (k: string) => g.ids[k];
  return { st: (k: string) => e.status(id(k)), out: (k: string, name: string): any[] => { const d = registry.get(g.p.graph.nodes.find(n => n.id === id(k))!.type)!, i = d.outputs.findIndex(o => o.name === name); if (i < 0) throw new Error(`no output ${name} on ${d.id}`); return (e.outputs(id(k))[i]?.allItems() ?? []) as any[]; } };
}
export const STEEL: Consts = { E: 200000, Nu: 0.3, G: 76923.077 }, EU: Consts = { E: 210000, Nu: 0.3, G: 80769.231 };
/** I 300 x 150 x 7 x 10, the unequal I, the tee, all through Thin-Walled Section. */
export const S1: Sec = { type: 'fe.sec.thin', consts: { Shape: 4, Depth: 300, Width: 150, Thickness: 7, Flange: 10 } },
  MO: Sec = { type: 'fe.sec.thin', consts: { Shape: 4, Depth: 300, Width: 150, Thickness: 7.1, Flange: 10.7, 'Bottom Width': 75, 'Bottom Flange': 10.7 } },
  TEE: Sec = { type: 'fe.sec.thin', consts: { Shape: 5, Depth: 200, Width: 150, Thickness: 8, Flange: 10 } },
  CH: Sec = { type: 'fe.sec.thin', consts: { Shape: 1, Depth: 206, Width: 83, Thickness: 6 } };

export interface MemberOut { state: string; messages: string[]; factor: number; Mcr: number; Ncr: number; factors: number[]; kind: string; kinds: string[]; Cb: number; table: any; report: string }
/** Member Buckling. */
export async function member(sec: Sec, mat: Consts, consts: Consts, units: 'SI' | 'US' = 'SI'): Promise<MemberOut> {
  const g = new GB('t', '', units); g.n('s', sec.type, 0, 0, { consts: sec.consts }); g.n('mat', 'fe.material.custom', 0, 1, { consts: mat }); g.n('m', 'fe.stab.member', 1, 0, { consts: { Load: [0], ...consts } }); g.w('s', 'm', 'Section').w('mat', 'm', 'Material');
  const r = await run(g), st = r.st('m'), s0 = r.st('s'); if (s0.state === 'error') throw new Error('section: ' + s0.messages.join()); const t = r.out('m', 'Table')[0];
  return { state: st.state, messages: st.messages, factor: r.out('m', 'Factor')[0], Mcr: r.out('m', 'Mcr')[0], Ncr: r.out('m', 'Ncr')[0], factors: r.out('m', 'Factors'), kind: r.out('m', 'Kind')[0], kinds: (t?.rows ?? []).map((q: string[]) => q[2]), Cb: r.out('m', 'Cb')[0], table: t, report: JSON.stringify(r.out('m', 'Report')[0] ?? '') };
}
export async function sectionProps(sec: Sec): Promise<{ A: number; Iy: number; Iz: number; J: number; Cw: number; ys: number; zs: number }> {
  const g = new GB('t', ''); g.n('s', sec.type, 0, 0, { consts: sec.consts }); g.n('p', 'fe.sec.props', 1, 0); g.w('s', 'p', 'Section'); const r = await run(g), q = (n: string) => r.out('p', n)[0] as number, thin = sec.type === 'fe.sec.thin';
  return { A: q('A') * 1e-4, Iy: q('Iy') * 1e-8, Iz: q('Iz') * 1e-8, J: q('J') * 1e-8, Cw: thin ? r.out('s', 'Cw')[0] * 1e-18 : NaN, ys: thin ? r.out('s', 'Shear Center Y')[0] * 1e-3 : NaN, zs: thin ? r.out('s', 'Shear Center Z')[0] * 1e-3 : NaN };
}
/** A member section from given constants: no component accepts J and Cw as numbers, so these cases call the engine behind Member Buckling. */
export function givenSection(s: any, half: number): ThinWalled {
  const zs = s.shear_centre_above_centroid_m ?? 0, b = s.beta_x_m ?? 0, A = s.A_m2 ?? 1;
  return { name: 'given', A, Iy: Number(s.Ix_m4) || 1e-4, Iz: s.Iy_m4, Iyz: 0, J: s.J_m4, Cw: s.Cw_m6, ys: 0, zs, Py: 0, Pz: -b * (Number(s.Ix_m4) || 1e-4), r02: ((Number(s.Ix_m4) || 1e-4) + s.Iy_m4) / A + zs * zs, top: half, bottom: -half, right: 0.1, left: -0.1, source: 'given' };
}
export interface Load { lines?: LineQ[]; points?: PointQ[]; ends?: [number, number]; N?: number }
export const hold = (x: number, t: string, o: Partial<Hold> = {}): Hold => ({ x, kind: 'support', ...readHold(t, 'case'), ...o });
export function engine(E: number, G: number, s: ThinWalled, L: number, holds: Hold[], l: Load, modes = 3) {
  const st = beamStatics(E * s.Iy, L, holds, l.lines ?? [], l.points ?? [], l.ends ?? [0, 0]);
  return solveMember({ E, G, s, L, holds, lines: l.lines ?? [], points: l.points ?? [], breaks: [], state: (x, a) => ({ N: l.N ?? 0, My: st.M(x, a), Mz: 0, T: 0 }), modes });
}

export interface Frame {
  units?: 'SI' | 'US'; mat?: Consts; secs: Record<string, Sec>; pts: Record<string, [number, number, number]>;
  /** id, start, end, section, options of Beam, releases. */
  members: [string, string, string, string, Consts?, { s?: string; e?: string }?][];
  sup: [string, string, [string, string]?][]; springs?: [string, string, string][]; loads?: [string, string, string?][]; lines?: [string, string][]; more?: (g: GB) => void;
}
/** A frame through Construct Point, Line, Beam, End Releases, Support, Spring Support, loads and Assemble Model. */
export function frame(f: Frame): GB {
  const g = new GB('t', '', f.units ?? 'SI'); g.n('mat', 'fe.material.custom', 0, 0, { consts: { Density: 0, ...(f.mat ?? STEEL) } }); for (const [k, s] of Object.entries(f.secs)) g.n('s_' + k, s.type, 0, 0, { consts: s.consts }); for (const [k, [X, Y, Z]] of Object.entries(f.pts)) g.n('p_' + k, 'vec.point', 0, 0, { consts: { X, Y, Z } });
  g.n('model', 'fe.assemble', 3, 0);
  f.members.forEach(([id, a, b, s, o, rel], i) => { g.n('l' + i, 'crv.line', 1, 0); g.w('p_' + a, 'l' + i, 'A').w('p_' + b, 'l' + i, 'B'); g.n('b' + i, 'fe.beam', 2, 0, { consts: { ID: id, ...o } }); g.w('l' + i, 'b' + i, 'Curve').w('s_' + s, 'b' + i, 'Section').w('mat', 'b' + i, 'Material'); let last = 'b' + i; if (rel) { g.n('r' + i, 'fe.release', 2, 0, { consts: { Start: rel.s ?? '', End: rel.e ?? '' } }); g.w(last, 'r' + i, 'Elements'); last = 'r' + i; } g.w(last, 'model', 'Elements'); });
  f.sup.forEach(([p, c, ax], i) => { g.n('u' + i, 'fe.support', 2, 0, { consts: { Conditions: c } }); g.w('p_' + p, 'u' + i, 'Point'); if (ax) g.w(ax[0], 'u' + i, 'Plane'); g.w('u' + i, 'model', 'Supports'); });
  f.springs?.forEach(([p, K, R], i) => { g.n('k' + i, 'fe.support.spring', 2, 0, { consts: { Stiffness: K, Rotational: R } }); g.w('p_' + p, 'k' + i, 'Point'); g.w('k' + i, 'model', 'Supports'); });
  f.loads?.forEach(([p, F, M], i) => { g.n('f' + i, 'fe.load.point', 2, 0, { consts: { Force: F, Moment: M ?? '0, 0, 0' } }); g.w('p_' + p, 'f' + i, 'Point'); g.w('f' + i, 'model', 'Loads'); });
  f.lines?.forEach(([id, w], i) => { g.n('q' + i, 'fe.load.line', 2, 0, { consts: { Load: w, IDs: [id] } }); g.w('q' + i, 'model', 'Loads'); });
  f.more?.(g); return g;
}
export interface Buck { state: string; messages: string[]; factors: number[]; info: string[]; result: any }
export async function buckling(g: GB, consts: Consts = {}): Promise<Buck> { g.n('bk', 'fe.buckling', 4, 0, { consts }); g.w('model', 'bk', 'Model'); const r = await run(g), s = r.st('bk'), m = r.st('model'); return { state: s.state, messages: [...(m.state === 'ok' ? [] : m.messages), ...s.messages], factors: r.out('bk', 'Factors'), info: r.out('bk', 'Info'), result: r.out('bk', 'Result')[0] }; }
/** A plane column section: EI about the axis that matters, 1000 times more about the other. I in m4, A in m2, both shear areas in m2. */
export const colSec = (I: number, A: number, As = 0): Sec => ({ type: 'fe.sec.generic', consts: { A: A * 1e4, Iy: I * 1e8, Iz: I * 1e11, J: I * 1e11, Asy: As * 1e4, Asz: As * 1e4 } });
export const V = (x: number, y: number, z: number) => `${x}, ${y}, ${z}`;

export interface PlateIn { a: number; b: number; t: number; nx: number; ny: number; /** Conditions of a boundary node; x0, x1, y0, y1 say on which edges it lies. */ edge: (e: { x0: boolean; x1: boolean; y0: boolean; y1: boolean }) => string; /** Membrane line loads per edge [kN/m]: normal stress times t, compression positive, at the two long and the two short edges, and shear. */ sx?: (y: number) => number; sy?: number; tau?: number }
/** A plate of shells in the XY plane with consistent edge loads; held in its plane at three places only. */
export function plate(p: PlateIn, E = 200000): GB {
  const g = new GB('t', ''), { a, b, nx, ny } = p; g.n('mat', 'fe.material.custom', 0, 0, { consts: { E, Nu: 0.3, G: 0, Density: 0 } }); g.n('srf', 'srf.plane', 0, 0, { consts: { 'X Size': a, 'Y Size': b } }); g.n('ms', 'mesh.surface', 1, 0, { consts: { 'U Count': nx, 'V Count': ny } }); g.w('srf', 'ms', 'Surface'); g.n('sh', 'fe.shell', 2, 0, { consts: { Thickness: p.t, Size: 0 } }); g.w('ms', 'sh', 'Geometry').w('mat', 'sh', 'Material'); g.n('model', 'fe.assemble', 3, 0); g.w('sh', 'model', 'Elements');
  const F = new Map<string, [number, number]>(), key = (i: number, j: number) => `${i}_${j}`, add = (i: number, j: number, fx: number, fy: number) => { const q = F.get(key(i, j)) ?? [0, 0]; q[0] += fx; q[1] += fy; F.set(key(i, j), q); }, dx = a / nx, dy = b / ny;
  for (let j = 0; j < ny; j++) { const s = p.sx ?? (() => 0), q0 = s(j * dy), q1 = s((j + 1) * dy), f0 = dy * (2 * q0 + q1) / 6, f1 = dy * (q0 + 2 * q1) / 6, t = (p.tau ?? 0) * dy / 2; for (const [i, sg] of [[0, 1], [nx, -1]]) { add(i, j, sg * f0, -sg * t); add(i, j + 1, sg * f1, -sg * t); } }
  for (let i = 0; i < nx; i++) { const f = (p.sy ?? 0) * dx / 2, t = (p.tau ?? 0) * dx / 2; for (const [j, sg] of [[0, 1], [ny, -1]]) { add(i, j, -sg * t, sg * f); add(i + 1, j, -sg * t, sg * f); } }
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) {
    const e = { x0: i === 0, x1: i === nx, y0: j === 0, y1: j === ny }; if (!(e.x0 || e.x1 || e.y0 || e.y1)) continue; const k = key(i, j), c = [p.edge(e), i === 0 && j === 0 ? 'ux uy' : '', i === nx && j === 0 ? 'uy' : ''].join(' ').trim(), f = F.get(k); g.n('p' + k, 'vec.point', 0, 0, { consts: { X: i * dx, Y: j * dy } });
    if (c) { g.n('u' + k, 'fe.support', 1, 0, { consts: { Conditions: c } }); g.w('p' + k, 'u' + k, 'Point').w('u' + k, 'model', 'Supports'); }
    if (f && (f[0] || f[1])) { g.n('f' + k, 'fe.load.point', 1, 0, { consts: { Force: V(f[0], f[1], 0) } }); g.w('p' + k, 'f' + k, 'Point').w('f' + k, 'model', 'Loads'); }
  }
  return g;
}
/** Buckling Analysis and Plate Buckling Factor: critical stress in MPa. `ref` is the edge stress of the loads for bending. */
export async function plateStress(g: GB, o: { a: number; b: number; kind: 0 | 1 | 2; ref?: number }, modes = 2): Promise<{ s: number; k: number; r: Buck; st: string; msg: string[] }> {
  g.n('k', 'fe.stab.plate', 5, 0, { consts: { Width: o.b, Length: o.a, Stress: o.kind, ...(o.ref !== undefined ? { 'Reference Stress': o.ref } : {}) } }); g.n('bk', 'fe.buckling', 4, 0, { consts: { Modes: modes } }); g.w('model', 'bk', 'Model').w('bk', 'k', 'Result'); const r = await run(g), b = r.st('bk');
  return { s: r.out('k', 'Critical Stress')[0], k: r.out('k', 'k')[0], r: { state: b.state, messages: b.messages, factors: r.out('bk', 'Factors'), info: r.out('bk', 'Info'), result: r.out('bk', 'Result')[0] }, st: r.st('k').state, msg: r.st('k').messages };
}
export interface Strip { at: (a: number) => Promise<number>; local: number | null; dist: number | null; minima: { a: number; factor: number; kind: string }[]; table: any; messages: string[]; state: string }
/** Section Buckling; the forces are 100 kN or 10 kN m, half-wavelengths in m. */
export async function strip(sec: Sec, mat: Consts, load: Consts, o: Consts = {}): Promise<Strip> {
  const go = async (c: Consts) => { const g = new GB('t', ''); g.n('s', sec.type, 0, 0, { consts: sec.consts }); g.n('mat', 'fe.material.custom', 0, 1, { consts: mat }); g.n('b', 'fe.stab.section', 1, 0, { consts: { Compression: 0, ...load, ...o, ...c } }); g.w('s', 'b', 'Section').w('mat', 'b', 'Material'); return run(g); }, r = await go({}), c = r.out('b', 'Curve')[0], st = r.st('b');
  return { at: async a => (await go({ Show: a * 1000 })).out('b', 'Curve')[0].shown.y, local: r.out('b', 'Local')[0] ?? null, dist: r.out('b', 'Distortional')[0] ?? null, minima: (c?.minima ?? []).map((m: any) => ({ a: m.x / 1000, factor: m.y, kind: m.kind })), table: r.out('b', 'Table')[0], messages: st.messages, state: st.state };
}
/** Lipped channel with round corners by its middle line: corner radius at the middle line r, n pieces per corner. Plates as text for Thin-Walled Section, sizes in mm. */
export function roundLipped(H: number, B: number, D: number, t: number, ri: number, n = 4): { text: string; zmax: number } {
  const h = H - t, b = B - t, d = D - t / 2, r = ri + t / 2, arc = (y: number, z: number, a0: number, a1: number) => Array.from({ length: n + 1 }, (_, i) => { const a = (a0 + (a1 - a0) * i / n) * Math.PI / 180; return [y + r * Math.cos(a), z + r * Math.sin(a)]; }), P = [[b, d], ...arc(b - r, r, 0, -90), ...arc(r, r, -90, -180), ...arc(r, h - r, 180, 90), ...arc(b - r, h - r, 90, 0), [b, h - d]].map(q => q.map(x => x.toFixed(7)));
  return { text: P.slice(1).map((q, i) => `${P[i][0]} ${P[i][1]} ${q[0]} ${q[1]} ${t}`).join('\n'), zmax: h / 2 };
}
