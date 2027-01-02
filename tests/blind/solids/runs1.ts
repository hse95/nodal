/** How the cases S01 to S29 (elastic solids) are run. Each entry returns one item per expected result, in the same order and unit. */
import { Job, Res, res, at, disp, stress, nodesWhere, reaction, principal, vonMises, mean, quality, nearest, P, pl, pi, C, P3, SEG } from './kit';
import { FESystem } from '../../../src/fe/system';
import { solidError } from '../../../src/fe/solid-post';
import { outerFacesOf, solidX, pointGradients, solidShape, solidVolume } from '../../../src/fe/solid';

export type Got = number | { ok: boolean; note: string } | { no: string; said: boolean };
/** default: Mesh Solid as it comes, without any size. fine: the finest size that the case names. half: once more half of it. */
export type Level = 'default' | 'fine' | 'half';
export const EXTRA: Record<string, unknown> = {};
export const say = (ok: boolean, note: string): Got => ({ ok, note }), lack = (no: string, said = true): Got => ({ no, said });
/** Mesh Solid for a level. Rule, fixed before any result: a size "at the hole" or "on the fillet" is the Curve Size; a size at a place is Refine At with a radius of twice that size. */
export function ms(l: Level, size: number, o: { curve?: number; at?: number[][]; s?: number; more?: C } = {}): C {
  if (l === 'default') return {}; const k = l === 'half' ? 0.5 : 1;
  return { Size: k * size, ...(o.curve ? { 'Curve Size': k * o.curve } : {}), ...(o.at ? { 'Refine At': o.at, 'Refine Size': k * o.s!, 'Refine Radius': 2 * k * o.s! } : {}), ...(o.more ?? {}) };
}
export const note = (id: string, l: Level, what: unknown) => { EXTRA[`${id} ${l}`] = what; };
/** Assembles, solves and returns the first result. */
export async function solve(j: Job, els: string[], sups: string[], loads: string[], type = 'fe.static', o: C = {}): Promise<Res & { key: string; model: string }> { const model = j.model(els, sups, loads), key = j.add(type, { Model: model, ...o }); await j.go(); j.must(); return { ...res(j.one(key)), key, model }; }
const worst = (l: number[], ref: number) => l.reduce((a, b) => (Math.abs(b - ref) > Math.abs(a - ref) ? b : a));
const near = (a: number, b: number, t = 1e-7) => Math.abs(a - b) < t;
/** Rotation by 37 degrees about (1,2,3) and a move. */
const ax = [1, 2, 3].map(x => x / Math.sqrt(14)), co = Math.cos(37 * pi / 180), si = Math.sin(37 * pi / 180);
export const R = (p: number[]): P3 => { const d = ax[0] * p[0] + ax[1] * p[1] + ax[2] * p[2], c = [ax[1] * p[2] - ax[2] * p[1], ax[2] * p[0] - ax[0] * p[2], ax[0] * p[1] - ax[1] * p[0]]; return p.map((x, i) => x * co + c[i] * si + ax[i] * d * (1 - co)) as P3; };
export const FAR = [100, -50, 20];
export interface Put { body: (j: Job, b: string) => string; p: (p: number[]) => P3; v: (p: number[]) => P3 }
export const STAY: Put = { body: (_j, b) => b, p: p => p as P3, v: p => p as P3 };
export const TURNED: Put = { body: (j, b) => j.add('xform.move', { Geometry: j.add('xform.rotate', { Geometry: b, Angle: 37 * pi / 180, Axis: P([1, 2, 3]), Origin: P([0, 0, 0]) }), Motion: j.p(FAR) }), p: p => R(p).map((x, i) => x + FAR[i]) as P3, v: R };

// ---- shared models
export interface Cyl { a: number; b: number; t: number; p: number; mat?: any; seg?: number; put?: Put; units?: 'SI' | 'US' }
/** Quarter of a thick cylinder in plane strain. */
export async function ring(o: Cyl, mesh: C, type = 'fe.static', run: C = {}, more?: (j: Job, els: string) => void): Promise<Res & { key: string; j: Job }> {
  const j = new Job(o.units), q = o.put ?? STAY, { a, b, t, p } = o, c = Math.SQRT1_2, body = q.body(j, j.rev([[a, 0], [b, 0], [b, t], [a, t]], pi / 2, o.seg ?? SEG)), els = j.mesh(body, j.mat(o.mat), mesh, 'mesh'), sym = (pt: number[], n: number[]) => j.hold(j.plane(els, q.p(pt), q.v(n)), 'normal');
  const r = await solve(j, [els], [sym([0, 0, 0], [1, 0, 0]), sym([0, 0, 0], [0, 1, 0]), sym([0, 0, 0], [0, 0, 1]), sym([0, 0, t], [0, 0, 1])], [j.press(j.at(els, q.p([a * c, a * c, t / 2])), p)], type, run); more?.(j, els); return { ...r, j };
}
/** Radial, hoop and axial stress at radius r and angle th. */
export const polar = (x: Res, r: number, th: number, z: number) => { const c = Math.cos(th), s = Math.sin(th), q = stress(x, [r * c, r * s, z]); return { r: q[0] * c * c + q[1] * s * s + 2 * q[3] * c * s, t: q[0] * s * s + q[1] * c * c - 2 * q[3] * c * s, z: q[2] }; };
/** One eighth of a hollow sphere. */
export function ball(j: Job, a: number, b: number, mat: any, mesh: C, p: number): { els: string; sups: string[]; loads: string[] } {
  const els = j.mesh(j.keep(j.cut(j.sphere([0, 0, 0], b), j.sphere([0, 0, 0], a)), j.box([0, 0, 0], 2 * b, 2 * b, 2 * b)), j.mat(mat), mesh, 'mesh'), d = a / Math.sqrt(3);
  return { els, sups: [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(n => j.hold(j.plane(els, [0, 0, 0], n as P3), 'normal')), loads: [j.press(j.at(els, [d, d, d]), p)] };
}
/** Hoop stress (mean of the two tangential ones) and radial displacement at all nodes at radius r. */
export const shellOf = (x: Res, r: number, tol = 2e-3) => nodesWhere(x, p => Math.abs(Math.hypot(...p) / r - 1) < tol).map(({ p, u, s }) => { const n = p.map(q => q / Math.hypot(...p)), rr = n[0] * n[0] * s[0] + n[1] * n[1] * s[1] + n[2] * n[2] * s[2] + 2 * (n[0] * n[1] * s[3] + n[1] * n[2] * s[4] + n[2] * n[0] * s[5]); return { t: (s[0] + s[1] + s[2] - rr) / 2, r: rr, u: u[0] * n[0] + u[1] * n[1] + u[2] * n[2] }; });
/** One eighth of a plate with a hole, pulled along X. */
export function plate(j: Job, W: number, d: number, L: number, t: number, mat: any, mesh: C) {
  const els = j.mesh(j.cut(j.box([0, 0, 0], L / 2, W / 2, t / 2), j.cyl([0, 0, -t], d / 2, 3 * t)), j.mat(mat), mesh, 'mesh'), sups = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(n => j.hold(j.plane(els, [0, 0, 0], n as P3), 'normal')); return { els, sups, end: j.plane(els, [L / 2, 0, 0], [1, 0, 0]) };
}
async function hole(id: string, l: Level, W: number, d: number, L: number, t: number, mat: any, mesh: C, s0 = 1e6) { const j = new Job(), m = plate(j, W, d, L, t, mat, mesh), x = await solve(j, [m.els], m.sups, [j.press(m.end, -s0)]); const o = { mid: at(x, [0, d / 2, 0], 'sxx') / s0, surf: at(x, [0, d / 2, t / 2], 'sxx') / s0, comp: at(x, [d / 2, 0, 0], 'syy') / s0, edge: at(x, [0, W / 2, 0], 'sxx') / s0 }; note(id, l, { ...o, ...quality(x) }); return { ...o, x, j }; }
const ell = (a: number, b: number, n: number, rev = false) => { const o = Array.from({ length: n + 1 }, (_, i) => { const t = pi / 2 * i / n; return [i === n ? 0 : a * Math.cos(t), i === 0 ? 0 : b * Math.sin(t)]; }); return rev ? o.reverse() : o; };
/** Twist per metre between z = 0.3 and 0.7, and the largest shear stress at mid length, of a prism under a torque. */
async function torsion(id: string, l: Level, c: any, xy: number[][], arm: [number, number], size: number) {
  const j = new Job(), els = j.mesh(j.ext(xy, 1), j.mat(c.given.material), ms(l, size), 'mesh'), x = await solve(j, [els], [j.hold(j.plane(els, [0, 0, 0], [0, 0, 1]), 'fixed')], [j.force(j.plane(els, [0, 0, 1], [0, 0, 1]), [0, 0, 0], [0, 0, 1000])]);
  const rot = (z: number) => (at(x, [arm[0], 0, z], 'uy') - at(x, [-arm[0], 0, z], 'uy')) / (2 * arm[0]), rot2 = (z: number) => -(at(x, [0, arm[1], z], 'ux') - at(x, [0, -arm[1], z], 'ux')) / (2 * arm[1]), th = (f: (z: number) => number) => (f(0.7) - f(0.3)) / 0.4, tau = Math.max(...nodesWhere(x, p => Math.abs(p[2] - 0.5) < 1.1 * size).map(q => Math.hypot(q.s[4], q.s[5]))); note(id, l, { 'twist read on the other axis': th(rot2), ...quality(x) }); return [(th(rot) + th(rot2)) / 2, tau];
}
/** Checks of a mesh that do not use the program's own report. */
export function meshFacts(m: any, size: number) {
  let jac = Infinity, vol = 0; const edges = new Map<string, number>(); for (const s of m.solids) { const X = solidX(m, s), w = pointGradients(X).map(g => g.w), a = mean(w); jac = Math.min(jac, Math.min(...w) / a); vol += solidVolume(X); for (let i = 0; i < 4; i++) for (let k = i + 1; k < 4; k++) edges.set([s.n[i], s.n[k]].sort((p, q) => p - q).join(), Math.hypot(...X[i].map((y: number, d: number) => y - X[k][d]))); }
  // The skin: every edge of it must belong to two triangles; its volume by the divergence theorem over the curved 6-node faces.
  const seen = new Map<string, number>(); let surf = 0; for (const f of outerFacesOf(m)) { for (let i = 0; i < 3; i++) { const k = [f.n[i], f.n[(i + 1) % 3]].sort((a, b) => a - b).join(); seen.set(k, (seen.get(k) ?? 0) + 1); } surf += faceVolume(f.n.map(n => [m.nodes[3 * n], m.nodes[3 * n + 1], m.nodes[3 * n + 2]])); }
  const long = [...edges.values()].filter(e => e > 2 * size).length / edges.size * 100; return { jac, open: [...seen.values()].filter(x => x !== 2).length, ratio: vol / surf, long, vol, faces: outerFacesOf(m).length };
}
const GT = [[0.0915762135, 0.0915762135, 0.109951743655322], [0.8168475730, 0.0915762135, 0.109951743655322], [0.0915762135, 0.8168475730, 0.109951743655322], [0.4459484909, 0.4459484909, 0.223381589678011], [0.1081030182, 0.4459484909, 0.223381589678011], [0.4459484909, 0.1081030182, 0.223381589678011]];
function faceVolume(X: number[][]): number { let v = 0; for (const [r, s, w] of GT) { const L = [1 - r - s, r, s], a = [-1, 1, 0], b = [-1, 0, 1], e = [[0, 1], [1, 2], [2, 0]], N = [...L.map(x => x * (2 * x - 1)), ...e.map(([i, j]) => 4 * L[i] * L[j])], da = [...L.map((x, i) => (4 * x - 1) * a[i]), ...e.map(([i, j]) => 4 * (a[i] * L[j] + L[i] * a[j]))], db = [...L.map((x, i) => (4 * x - 1) * b[i]), ...e.map(([i, j]) => 4 * (b[i] * L[j] + L[i] * b[j]))], S = (q: number[]) => [0, 1, 2].map(d => q.reduce((t, x, i) => t + x * X[i][d], 0)), x = S(N), t = S(da), u = S(db); v += w / 2 * (x[0] * (t[1] * u[2] - t[2] * u[1]) + x[1] * (t[2] * u[0] - t[0] * u[2]) + x[2] * (t[0] * u[1] - t[1] * u[0])) / 3; } return v; }
void solidShape;
const bodyA = (j: Job) => j.join(j.cut(j.box([0, 0, 0], 0.2, 0.1, 0.05), j.cyl([0.05, 0.05, -0.1], 0.02, 0.3)), j.cyl([0.15, 0.05, 0.03], 0.03, 0.06));
const LE = { outer: [3.25 * Math.SQRT1_2, 2.75 * Math.SQRT1_2] };
const le10 = (j: Job, h: number, n = 32) => j.ext([...ell(3.25, 2.75, n), ...ell(2, 1, n, true)], h);

export const RUN1: Record<string, (c: any, l: Level) => Promise<Got[]>> = {
  S01: async (_c, l) => {
    const E = 210e9, one = async (turn: boolean) => {
      const o = [[], [], [], []] as number[][], Q = turn ? R : (p: number[]) => p, A6 = [[0, 0], [1, 1], [2, 2], [0, 1], [1, 2], [2, 0]];
      for (const [k, [a, b]] of A6.entries()) {
        const j = new Job(), box = j.box([0, 0, 0], 0.2, 0.2, 0.2), els = j.mesh(turn ? j.add('xform.rotate', { Geometry: box, Angle: 37 * pi / 180, Axis: P([1, 2, 3]), Origin: P([0, 0, 0]) }) : box, j.mat(), l === 'default' ? {} : { Size: 0.15, 'Refine At': [Q([0, 0, 0])], 'Refine Size': 0.05, 'Refine Radius': 0.05 }, 'mesh'), all = j.pick(els, {}); await j.go(); j.must();
        // Strain given in the axes of the space, whatever way the cube lies.
        const u = (p: number[]) => { const v = [0, 0, 0]; if (a === b) v[a] = 1e-3 * p[a]; else { v[a] = 5e-4 * p[b]; v[b] = 5e-4 * p[a]; } return v; }, S = j.nodes(all), x = await solve(j, [els], [j.move(S, 'ux uy uz', S.map(u))], []);
        const key = new Set(S.map(p => p.map(q => q.toFixed(9)).join())), inner = nodesWhere(x, p => !key.has(p.map(q => q.toFixed(9)).join())); if (k === 0) EXTRA[`S01 ${l} ${turn ? 'turned' : ''}`] = { ...quality(x), inner: inner.length };
        for (const q of inner) o[3].push(Math.max(...u(q.p).map((w, d) => Math.abs(w - q.u[d]))) / 2e-4);
        for (const q of nodesWhere(x, () => true)) { if (k < 3) { o[0].push(q.s[k]); o[1].push(q.s[(k + 1) % 3], q.s[(k + 2) % 3]); } else o[2].push(q.s[k]); }
      }
      const lam = E * 0.3 / 1.3 / 0.4, mu = E / 2.6; return [worst(o[0], (lam + 2 * mu) * 1e-3), worst(o[1], lam * 1e-3), worst(o[2], mu * 1e-3), Math.max(...o[3])];
    };
    const a = await one(false), b = await one(true); note('S01 turned cube', l, b); return a;
  },
  S02: async (_c, l) => {
    const j = new Job(), els = j.mesh(j.box([0, -0.03, -0.05], 0.6, 0.06, 0.1), j.mat(), ms(l, 0.06), 'mesh'), face = j.plane(els, [0, 0, 0], [1, 0, 0]); await j.go(); j.must(); const N = j.nodes(face), A = nearest(N, [0, 0, 0]), B = nearest(N, [0, 0, 0.05]);
    const x = await solve(j, [els], [j.hold(face, 'ux'), j.sup([A], 'uy uz'), j.sup([B], 'uy')], [j.force(j.plane(els, [0.6, 0, 0], [1, 0, 0]), [0, 0, 0], [0, -1000, 0])]); note('S02', l, { ...quality(x), A, B });
    // No node need lie at (0,0,0): the nearest ones are held, which adds a small rigid movement. It is taken out by reading against the point (0,0,0), and by the mean of y = ±0.03.
    const z0 = at(x, [0, 0, 0], 'uz'), I = 0.06 * 0.1 ** 3 / 12, s = [0.05, -0.05].map(z => at(x, [0.3, 0, z], 'sxx')); EXTRA['S02 all nodes ' + l] = Math.max(...nodesWhere(x, () => true).map(q => Math.abs(q.s[0] + 1000 * q.p[2] / I))) / 1e7; return [Math.abs(worst(s.map(Math.abs), 1e7)), Math.abs(at(x, [0.6, 0, 0], 'uz') - z0), Math.abs((at(x, [0, 0.03, 0], 'uz') + at(x, [0, -0.03, 0], 'uz')) / 2 - z0)];
  },
  S03: async (_c, l) => {
    const j = new Job(), els = j.mesh(j.box([0, 0, 0], 0.1, 0.1, 0.1), j.mat(), ms(l, 0.03), 'mesh'), top = j.plane(els, [0, 0, 0.1], [0, 0, 1]), x = await solve(j, [els], [j.hold(j.plane(els, [0, 0, 0], [0, 0, 1]), 'fixed')], [j.press(top, 1e6, undefined, 'p'), j.press(top, Math.sqrt(13) * 1e6, [2, 3, 0], 't'), j.press(top, 2e6, [1, 0, 0], 'x')]);
    const r = [0, 1, 2].map(i => reaction(res(x.r, i), undefined, [0.05, 0.05, 0])), F = new FESystem(x.r.model).buildLoads(true)[0].F, corner = new Set<number>(x.r.model.solids.flatMap((s: any) => s.n.slice(0, 4))); let share = 0; for (const n of corner) share = Math.max(share, Math.hypot(F[6 * n], F[6 * n + 1], F[6 * n + 2])); return [r[0].f[2], r[1].f[0], r[2].m[1], share / 1e4];
  },
  S04: async (_c, l) => {
    const one = async (own: boolean, more: C = {}) => {
      const j = new Job(), body = own ? j.join(j.cut(j.cut(j.box([-0.1, -0.05, 0], 0.2, 0.1, 0.05), j.cyl([-0.05, 0, -0.1], 0.02, 0.3)), j.sphere([0.03, 0, 0.025], 0.015)), j.cyl([0.07, 0, 0.04], 0.02, 0.05)) : j.stl('stl11_plate_with_hole_mm.stl', 1e-3), els = j.mesh(body, j.mat(), { ...ms(l, 0.01), ...more }, 'mesh');
      const x = await solve(j, [els], [j.sup([[-0.1, -0.05, 0]], 'ux uy uz'), j.sup([[0.1, -0.05, 0]], 'uy uz'), j.sup([[-0.1, 0.05, 0]], 'uz')], [j.press(j.pick(els, {}), 10e6)]), all = nodesWhere(x, () => true), r = reaction(x); EXTRA[`S04 ${l} ${own ? 'own body with a cavity' : ''}`] = { ...quality(x), log: j.log() };
      const sup = [[-0.1, -0.05, 0], [0.1, -0.05, 0], [-0.1, 0.05, 0]].map(p => reaction(x, q => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 1e-6).f).flat(); void r;
      return [worst(all.flatMap(q => q.s.slice(0, 3)), -10e6), Math.max(...all.flatMap(q => q.s.slice(3).map(Math.abs))), disp(x, [0.1, -0.05, 0])[0], Math.max(...sup.map(Math.abs))];
    };
    const a = await one(false); note('S04 own body', l, await one(true)); if (l !== 'default') note('S04, 4-node elements (flat sides)', l, await one(false, { Nodes: 4 })); return a;
  },
  S05: async (c, l) => {
    const run = async (which: string) => {
      const j = new Job(), els = j.mesh(j.box([0, 0, 0], 0.2, 0.2, 0.2), j.mat(c.given.material), ms(l, 0.07), 'mesh'), q = 0.2, det = [j.sup([[0, 0, 0]], 'ux uy uz'), j.sup([[q, 0, 0]], 'uy uz'), j.sup([[0, q, 0]], 'uz')], f = (o: number[], n: P3) => j.hold(j.plane(els, o, n), 'normal');
      const sups = which === 'a' ? det : which === 'b' ? [[1, 0, 0], [0, 1, 0], [0, 0, 1]].flatMap(n => [f([0, 0, 0], n as P3), f([q, q, q], n as P3)]) : [f([0, 0, 0], [1, 0, 0]), f([q, q, q], [1, 0, 0]), j.sup([[0, 0, 0]], 'uy uz'), j.sup([[q, 0, 0]], 'uy uz'), j.sup([[0, q, 0]], 'uz')];
      const load = which === 'd' ? j.add('fe.load.temp', { Change: 20, 'Gradient Y': 100, 'Gradient Z': 100 }) : j.add('fe.load.temp', { Change: 50 }); const model = j.model([els], which === 'd' ? det : sups, [load]), k = j.add('fe.static', { Model: model }); await j.go(); j.must(); const x = res(j.one(k)); return { x, all: nodesWhere(x, () => true), log: j.log(), notes: j.one(k).notes };
    };
    const a = await run('a'), b = await run('b'), k = await run('c'), d = await run('d'), said = /gradient|solid/i.test([...d.log.warnings, ...d.notes].join()); note('S05 d, gradients typed for a solid', l, { warnings: d.log.warnings, notes: d.notes, 'ux at (0.2,0,0)': disp(d.x, [0.2, 0, 0]), 'uy at (0,0.2,0)': disp(d.x, [0, 0.2, 0]) });
    return [Math.max(...a.all.flatMap(q => q.s.map(Math.abs))), disp(a.x, [0.2, 0, 0])[0], worst(b.all.flatMap(q => q.s.slice(0, 3)), -315e6), worst(k.all.map(q => q.s[0]), -126e6), lack('a temperature that changes inside a solid; the gradients of Temperature Load are dropped for solids', said), lack('a temperature that changes inside a solid', said)];
  },
  S06: async (_c, l) => {
    const go = async (g: number[]) => { const j = new Job(), els = j.mesh(j.box([0, 0, 0], 0.2, 0.3, 10), j.mat(), ms(l, 0.15), 'mesh'), top = j.plane(els, [0, 0, 10], [0, 0, 1]), side = g[0] ? [j.hold(top, 'fixed')] : [j.hold(top, 'uz'), j.sup([[0, 0, 10]], 'ux uy'), j.sup([[0.2, 0, 10]], 'uy')]; return solve(j, [els], side, [j.add('fe.load.gravity', { Direction: P(g.map(x => x * 9.81 / 9.80665)) })]); };
    const x = await go([0, 0, -1]), y = await go([1, 0, 0]); note('S06', l, { ...quality(x), 'gravity along x: reaction': reaction(y).f, 'tip': disp(y, [0.1, 0.15, 0]), 'beam theory with shear': 385.0425 * 1e0 * 0 + (46205.1 / 10 * 1e4 / 8 / (210e9 * 0.3 * 0.2 ** 3 / 12) + 46205.1 * 5 / (5 / 6 * 210e9 / 2.6 * 0.06)) });
    const mid: number[] = []; for (let i = 0; i < 9; i++) for (let k = 0; k < 9; k++) mid.push(at(x, [0.2 * (i + 0.5) / 9, 0.3 * (k + 0.5) / 9, 5], 'szz')); const bot: number[] = []; for (let i = 0; i < 9; i++) for (let k = 0; k < 9; k++) bot.push(at(x, [0.2 * (i + 0.5) / 9, 0.3 * (k + 0.5) / 9, 0], 'uz')); return [reaction(x).f[2], mean(mid), mean(bot)];
  },
  S07: async (_c, l) => {
    const size = l === 'half' ? 0.008 : 0.02, j = new Job(), A = j.mesh(bodyA(j), j.mat(), l === 'default' ? {} : { Size: size }, 'A'), B = j.mesh(j.join(j.cyl([-0.1, 0, 0], 0.05, 0.2, [1, 0, 0]), j.cyl([0, -0.1, 0], 0.05, 0.2, [0, 1, 0])), j.mat(), l === 'default' ? {} : { Size: size }, 'B');
    const x = await solve(j, [A], [j.hold(j.plane(A, [0, 0, 0], [0, 0, 1]), 'fixed')], [j.add('fe.load.gravity', { Direction: P([0, 0, -9.81 / 9.80665]) })]), m = j.add('fe.assemble', { Elements: B, Supports: j.sup([[0.1, 0, 0]], 'ux') }); await j.go();  const V = j.one(A, 'Volume'), f = meshFacts(x.r.model, 1), fb = meshFacts(j.one(m), 1), n = pieces(j.one(m)); note('S07', l, { A: f, B: fb, reported: [V, j.one(B, 'Volume')], info: j.all(A, 'Info') }); return [V, j.one(B, 'Volume'), reaction(x).f[2] / (9.81 * 7850 * V), n - 1 + fb.open];
  },
  S08: async (_c, l) => {
    const go = async (k: string) => {
      const j = new Job(), m = ms(l, 0.05), a = k === 'd union' ? j.mesh(j.join(j.box([0, 0, 0], 0.1, 0.1, 0.1), j.box([0.1, 0, 0], 0.1, 0.1, 0.1)), j.mat(), m, 'mesh') : j.mesh(j.box([0, 0, 0], 0.1, 0.1, 0.1), j.mat(), m, 'mesh'), x1 = k === 'c' || k === 'c near' ? (k === 'c' ? 0.101 : 0.1005) : 0.1, two = k[0] === 'c' || k === 'd' ? j.mesh(j.box([x1, 0, 0], 0.1, 0.1, 0.1), j.mat(), { ...m, ID: 'W' }, 'mesh2') : null, end = two ?? a;
      const sup = k === 'a' ? [] : k === 'b' ? [j.hold(j.plane(a, [0, 0, 0], [0, 0, 1]), 'uz')] : [j.hold(j.plane(a, [0, 0, 0], [1, 0, 0]), 'fixed')], load = k === 'b' || k === 'a' ? j.press(j.plane(a, [0, 0, 0.1], [0, 0, 1]), 1e6, [1, 0, 0]) : j.press(j.plane(end, [two ? x1 + 0.1 : 0.2, 0, 0], [1, 0, 0]), -1e6);
      const s = j.add('fe.static', { Model: j.model(two ? [a, two] : [a], sup, [load]) }); await j.go(); const g = j.log(), r = j.one(s); return { errors: g.errors, warnings: g.warnings, reaction: r?.cases?.[0] ? reaction(res(r)).f[0] : null, largest: r?.cases?.[0] ? Math.max(...Array.from(r.cases[0].u as Float64Array).map(Math.abs)) : null };
    };
    const o: Record<string, any> = {}; for (const k of ['a', 'b', 'c', 'c near', 'd', 'd union']) o[k] = await go(k); note('S08', l, o); const ref = (q: any) => q.largest === null && /"Supports" has no data/.test(q.warnings.join()) || q.errors.length > 0 && /free|move|motion|mechanism|unstable|support|separate|touch|loose|connected/i.test(q.errors.join());
    return [say(ref(o.a) && ref(o.b) && ref(o.c), JSON.stringify({ a: o.a, b: o.b, c: o.c })), say(Math.abs((o['d union'].reaction ?? 0) / -1e4 - 1) < 1e-6, JSON.stringify(o['d union']))];
  },
  S09: async (_c, l) => {
    const o = { a: 0.1, b: 0.2, t: 0.05, p: 100e6 }, m = ms(l, 0.025), pts = [[0.1, 0, 0.025], [0.0707106, 0.0707108, 0.02], [0.15, 0.02, 0.01], [0.2, 0, 0.025]], read = (x: Res, q = (p: number[]) => p) => ({ u: pts.map(p => at(x, q(p), 'disp')), s: Math.max(...nodesWhere(x, () => true).map(n => vonMises(n.s))) });
    const a = read(await ring(o, m)), b = read(await ring({ ...o, put: TURNED }, m), TURNED.p), us = read(await ring({ ...o, units: 'US' }, m)), L0 = await elliptic(l, STAY), L1 = await elliptic(l, TURNED), du = Math.max(...a.u.map((u, i) => Math.abs(b.u[i] / u - 1)), ...L0.u.map((u, i) => Math.abs(L1.u[i] / u - 1))) * 100, dus = Math.max(...a.u.map((u, i) => Math.abs(us.u[i] / u - 1))) * 100;
    note('S09', l, { cylinder: a, turned: b, 'US units': us, 'LE10': L0, 'LE10 turned': L1, 'US units, change %': dus }); return [du, Math.max(Math.abs(b.s / a.s - 1), Math.abs(L1.s / L0.s - 1), Math.abs(us.s / a.s - 1)) * 100];
  },
  S10: async (_c, l) => {
    const j = new Job(), els = j.mesh(j.rev([[0.1, 0], [0.2, 0], [0.2, 0.05], [0.1, 0.05]], pi), j.mat(), ms(l, 0.03), 'mesh'), y0 = j.plane(els, [0, 0, 0], [0, 1, 0]), all = j.pick(els, {}); await j.go(); j.must(); const line = nearest(j.nodes(all), [0, 0.2, 0]);
    const x = await solve(j, [els], [j.hold(y0, 'uy'), j.sup([line], 'ux'), j.hold(j.plane(els, [0, 0, 0], [0, 0, 1]), 'uz')], [j.press(j.at(els, [0, 0.1, 0.025]), 100e6)]); note('S10', l, quality(x)); return [reaction(x).f[1]];
  },
  S11: async (_c, l) => {
    const o: any = {}, r = { jac: Infinity, open: 0, ratio: 1, long: 0 }, sizes: Record<string, number[]> = { A: [0.02, 0.01], cavity: [0.02, 0.01], LE10: [0.3, 0.15], stl08: [0.02, 0.01] };
    for (const [k, two] of Object.entries(sizes)) for (const s of l === 'default' ? [0] : two) {
      const j = new Job(), body = k === 'A' ? bodyA(j) : k === 'cavity' ? j.cut(j.box([0, 0, 0], 0.08, 0.08, 0.08), j.sphere([0, 0, 0], 0.01)) : k === 'LE10' ? le10(j, 0.6) : await cavityStl(j), els = j.mesh(body, j.mat(), { Size: s }, 'mesh'), m = j.add('fe.assemble', { Elements: els, Supports: j.hold(j.pick(els, {}), 'fixed') }), els2 = j.mesh(body, j.mat(), { Size: s }, 'again'), q = j.add('solid.props', { Body: body }); await j.go(); if (j.st(els).state === 'error') throw new Error(`${k} ${s}: ${j.st(els).messages}`);
      const size = s || Number(j.one(els, 'Quality').rows.find((w: string[]) => /^Element size/.test(w[0]))[1]), f = meshFacts(j.one(m), size), a = j.all(els), b = j.all(els2), same = a.length === b.length && a.every((e: any, i: number) => e.pts.every((p: any, t: number) => p.x === b[i].pts[t].x && p.y === b[i].pts[t].y && p.z === b[i].pts[t].z)); o[`${k} ${s}`] = { ...f, same, 'volume of the input': j.one(q, 'Volume'), pieces: pieces(j.one(m)), log: j.log() };
      r.jac = Math.min(r.jac, f.jac); r.open += f.open; if (Math.abs(f.ratio - 1) > Math.abs(r.ratio - 1)) r.ratio = f.ratio; r.long = Math.max(r.long, f.long); if (!same) r.open++;
    }
    note('S11', l, o); return [say(r.jac >= 0.1, `smallest ${r.jac}`), r.open, r.ratio, say(r.long <= 5, `${r.long} %`)];
  },
  S12: async (_c, l) => {
    const o: number[][] = []; for (const h of [0.05, 0.025, 0.0125]) { const x = await ring({ a: 0.1, b: 0.2, t: 0.05, p: 100e6 }, l === 'default' ? { Size: h } : { Size: h, 'Curve Size': h, Through: 1 }); o.push([at(x, [0.1, 0, 0.025], 'syy'), solidError(x.r.model, x.c).energy / 0.05, x.r.model.solids.length, 100 * (mean(nodesWhere(x, p => near(Math.hypot(p[0], p[1]), 0.1, 2e-4)).map(q => { const r2 = q.p[0] ** 2 + q.p[1] ** 2; return (q.s[0] * q.p[1] ** 2 + q.s[1] * q.p[0] ** 2 - 2 * q.s[3] * q.p[0] * q.p[1]) / r2; })) / 166.6666667e6 - 1)]); }
    const many = await ring({ a: 0.1, b: 0.2, t: 0.05, p: 100e6, seg: 384 }, { Size: 0.0125, 'Curve Size': 0.0125, Through: 1 }), cheap = await ring({ a: 0.1, b: 0.2, t: 0.05, p: 100e6, seg: 24 }, {}), full = (x: Res) => 100 * (at(x, [0.1, 0, 0.025], 'syy') / 166.6666667e6 - 1); EXTRA['S12 size 0.0125 with 384 facets, error %'] = full(many); EXTRA['S12 24 facets (the default of Cylinder), default mesh: error %, messages'] = [full(cheap), cheap.j.log()];
    const e = o.map(q => 100 * (q[0] / 166.6666667e6 - 1)); note('S12', l, { 'bore hoop at (a,0), error %': e, 'mean over the bore, error %': o.map(q => q[3]), energy: o.map(q => q[1]), elements: o.map(q => q[2]) }); return [say(Math.abs(e[0]) / Math.abs(e[1]) >= 3 || Math.abs(e[1]) < 0.1, `errors ${e.map(x => x.toFixed(3)).join(', ')} %`), Math.abs(e[2]), o[2][1]];
  },
  S13: async (c, l) => {
    // Two materials need meshes that share their nodes: Solid Box, as its help says. What two Mesh Solids do is kept beside it.
    const m = c.given.material, run = async (b: boolean, tets: boolean) => {
      const j = new Job(), m1 = j.mat({ ...m['1'], alpha_per_K: 1.2e-5 }), m2 = j.mat({ ...m['2'], alpha_per_K: 1.0e-5 }), blk = (o: number, mm: string, id: string) => tets ? j.mesh(j.box([o, 0, 0], 0.5, 0.1, 0.1), mm, { ...ms(l, 0.07), ID: id }, 'mesh' + id) : j.add('fe.solid.box', { Corner: P([o, 0, 0]), Size: P([0.5, 0.1, 0.1]), Nx: l === 'half' ? 14 : 7, Ny: l === 'half' ? 4 : 2, Nz: l === 'half' ? 4 : 2, Material: mm, ID: id }), A = blk(0, m1, 'A'), B = blk(0.5, m2, 'B');
      const L = j.plane(A, [0, 0, 0], [1, 0, 0]), E = j.plane(B, [1, 0, 0], [1, 0, 0]), s = j.add('fe.static', { Model: j.model([A, B], [j.hold(L, 'ux'), j.sup([[0, 0, 0]], 'uy uz'), j.sup([[0, 0.1, 0]], 'uz'), ...(b ? [j.hold(E, 'ux')] : [])], [b ? j.add('fe.load.temp', { Change: 30 }) : j.press(E, -10e6)]) }); await j.go(); return { j, s, x: j.one(s) ? res(j.one(s)) : null, log: j.log() };
    };
    const a = await run(false, false), b = await run(true, false), t = await run(false, true); a.j.must(); b.j.must(); const J = nodesWhere(a.x!, p => near(p[0], 0.5)).map(q => q.s[0]), i = a.x!.r.model.solids.length; void i;
    note('S13 two Mesh Solids that share a face', l, { log: t.log, 'tip': t.x ? disp(t.x, [1, 0.1, 0.1]) : null }); const side = (k: number) => { const x = a.x!, E = k ? 30e9 : 210e9; return worst(nodesWhere(x, p => near(p[0], k ? 0.50001 : 0.49999, 2e-5)).map(q => q.s[0] / E), 10e6 / E); };
    EXTRA['S13 nodes at the joint ' + l] = { places: J.length, 'b: end reaction over area': reaction(b.x!, p => near(p[0], 1)).f[0] / 0.01, 'b: stress at x = 0.25': at(b.x!, [0.25, 0.05, 0.05], 'sxx'), 'b: stress at x = 0.75': at(b.x!, [0.75, 0.05, 0.05], 'sxx') }; return [disp(a.x!, [1, 0.1, 0.1])[0], side2(a.x!, 210e9, 0), side2(a.x!, 30e9, 1), worst(nodesWhere(b.x!, () => true).map(q => q.s[0]), -17.325e6)]; void side;
  },
  S14: async (_c, l) => lame(l, { a: 0.1, b: 0.2, t: 0.05, p: 100e6 }, ms(l, 0.025)),
  S15: async (c, l) => { const x = await ring({ a: 0.1016, b: 0.2032, t: 0.03, p: 89.562897e6, mat: c.given.material }, ms(l, 0.025)), th = 40 * pi / 180, p = polar(x, 0.11176, th, 0.013), q = polar(x, 0.19304, th, 0.013); note('S15', l, quality(x)); return [p.r, p.t, q.r, q.t]; },
  S16: async (_c, l) => {
    const j = new Job(), els = j.mesh(j.rev([[0.1, 0], [0.2, 0], [0.2, 0.65], [0, 0.65], [0, 0.5], [0.1, 0.5]], pi / 2), j.mat(), ms(l, 0.04), 'mesh'), h = (n: P3) => j.hold(j.plane(els, [0, 0, 0], n), 'normal'), c = Math.SQRT1_2, x = await solve(j, [els], [h([1, 0, 0]), h([0, 1, 0]), h([0, 0, 1])], [j.press(j.at(els, [0.1 * c, 0.1 * c, 0.2]), 100e6), j.press(j.plane(els, [0, 0, 0.5], [0, 0, 1]), 100e6)]); note('S16', l, { ...quality(x), log: j.log() });
    let a = 0, b = 0; for (let i = 0; i <= 20; i++) { const r = 0.1 + 0.1 * i / 20, w = (i % 20 ? 1 : 0.5) * r; a += w * at(x, [r * c, r * c, 1e-9], 'szz'); b += w; } const o = polar(x, 0.2, pi / 4, 0), s = stress(x, [0.2 * c, 0.2 * c, 0]); void s; return [a / b, o.t, (o.t - 0.3 * (o.r + o.z)) / 210e9];
  },
  S17: async (_c, l) => { const j = new Job(), m = ball(j, 0.1, 0.2, {}, ms(l, 0.025), 100e6), x = await solve(j, [m.els], m.sups, m.loads), a = shellOf(x, 0.1), b = shellOf(x, 0.2), t = a.map(q => q.t), M = mean(t); note('S17', l, { ...quality(x), 'bore nodes': a.length, high: Math.max(...t) / M, low: Math.min(...t) / M }); return [M, 100 * Math.max(Math.max(...t) / M - 1, 1 - Math.min(...t) / M), mean(b.map(q => q.t)), mean(a.map(q => q.u)), mean(b.map(q => q.u))]; },
  S18: async (c, l) => {
    const o = { a: 0.1, b: 0.2, t: 0.05, p: 100e6 }, x = await ring({ ...o, mat: c.given.material }, ms(l, 0.025)), pm = nodesWhere(x, () => true).map(q => ({ r: Math.hypot(q.p[0], q.p[1]), p: (q.s[0] + q.s[1] + q.s[2]) / 3 })); let half = ''; try { await ring({ ...o, mat: { E_Pa: 210e9, nu: 0.5 } }, ms(l, 0.05)); } catch (e) { half = String(e); }
    note('S18', l, { ...quality(x), log: x.j.log(), 'nu = 0.5': half || 'accepted', 'mean stress, exact 33.33 MPa everywhere': { low: Math.min(...pm.map(q => q.p)), high: Math.max(...pm.map(q => q.p)) } }); return [disp(x, [0.1, 0, 0.025])[0], at(x, [0.1, 0, 0.025], 'syy')];
  },
  S19: async (_c, l) => { const j = new Job(), m = ball(j, 0.99, 1.01, {}, ms(l, 0.1, { more: { Through: 1 } }), 1e6), x = await solve(j, [m.els], m.sups, m.loads), i = shellOf(x, 0.99), o = shellOf(x, 1.01); note('S19', l, { ...quality(x), log: j.log(), time: x.r.stats }); return [mean(i.map(q => q.t)), mean(o.map(q => q.t)), mean(o.map(q => q.u))]; },
  S20: async (_c, l) => { const a = await hole('S20 d/W 0.2', l, 0.2, 0.04, 0.6, 0.01, {}, ms(l, 0.02, { curve: 0.0025 })), b = await hole('S20 d/W 0.5', l, 0.2, 0.1, 0.6, 0.01, {}, ms(l, 0.02, { curve: 0.005 })), g = (a.mid + a.surf) / 2, k = (b.mid + b.surf) / 2; return [g, k, 0.8 * g, 0.5 * k]; },
  S21: async (c, l) => { const a = await hole('S21', l, 0.1524, 0.0381, 0.45, 0.00635, c.given.material, ms(l, 0.015, { curve: 0.0025 }), 10.33e6); return [a.mid, a.edge]; },
  S22: async (_c, l) => { const a = await hole('S22', l, 0.2, 0.02, 0.3, 0.08, {}, ms(l, 0.02, { curve: 0.001 })); return [a.mid, a.surf]; },
  S23: async (_c, l) => {
    const go = async (nu: number) => { const j = new Job(), els = j.mesh(j.cut(j.box([0, 0, 0], 0.08, 0.08, 0.08), j.sphere([0, 0, 0], 0.01)), j.mat({ nu }), ms(l, 0.02, { curve: 0.0008 }), 'mesh'), x = await solve(j, [els], [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(n => j.hold(j.plane(els, [0, 0, 0], n as P3), 'normal')), [j.press(j.plane(els, [0, 0, 0.08], [0, 0, 1]), -1e6)]); note(`S23 nu ${nu}`, l, quality(x)); return x; }, a = await go(0.3), b = await go(0);
    return [at(a, [0.01, 0, 0], 'szz') / 1e6, at(a, [0, 0, 0.01], 'sxx') / 1e6, at(b, [0.01, 0, 0], 'szz') / 1e6];
  },
  S24: async (_c, l) => {
    const r = 0.005, arc = Array.from({ length: 25 }, (_, i) => { const t = pi / 2 * i / 24; return [0.025 - r * Math.sin(t), r - r * Math.cos(t)]; }), j = new Job(), ringPts = Array.from({ length: 48 }, (_, i) => { const t = 2 * pi * i / 48; return [0.0215 * Math.cos(t), 0.0215 * Math.sin(t), 0.0015]; });
    const body = j.rev([[0, -0.12], [0.03, -0.12], [0.03, 0], ...arc, [0.02, 0.12], [0, 0.12]]), els = j.mesh(body, j.mat(), l === 'default' ? {} : { Size: 0.014, 'Refine At': ringPts, 'Refine Size': l === 'half' ? 0.0009 : 0.0013, 'Refine Radius': 0.004, Limit: 150000 }, 'mesh'), end = j.plane(els, [0, 0, 0.12], [0, 0, 1]), A = pi * 4e-4, I = pi * 0.02 ** 4 / 4;
    const x = await solve(j, [els], [j.hold(j.plane(els, [0, 0, -0.12], [0, 0, 1]), 'fixed')], [j.press(end, -1e6, undefined, 'a'), j.force(end, [0, 0, 0], [I / 0.02 * 1e6, 0, 0], undefined, 'b'), j.force(end, [0, 0, 0], [0, 0, 2 * I / 0.02 * 1e6], undefined, 'c')]); void A;
    const on = (p: number[]) => p[2] > -1e-6 && p[2] < r + 1e-6 && Math.abs(Math.hypot(Math.hypot(p[0], p[1]) - 0.025, p[2] - r) - r) < 2e-5, K = [0, 1, 2].map(i => Math.max(...nodesWhere(res(x.r, i), on).map(q => { const s = principal(q.s); return i < 2 ? s[0] : (s[0] - s[2]) / 2; })) / 1e6); note('S24', l, { K, ...quality(x), log: j.log() }); return [...K, K[2]];
  },
  S25a: async (c, l) => torsion('S25a', l, c, [[-0.05, -0.05], [0.05, -0.05], [0.05, 0.05], [-0.05, 0.05]], [0.03, 0.03], 0.02),
  S25b: async (c, l) => torsion('S25b', l, c, [[-0.1, -0.05], [0.1, -0.05], [0.1, 0.05], [-0.1, 0.05]], [0.06, 0.03], 0.03),
  S25c: async (c, l) => torsion('S25c', l, c, [...Array(96)].map((_, i) => [0.1 * Math.cos(2 * pi * i / 96), 0.05 * Math.sin(2 * pi * i / 96)]), [0.06, 0.03], 0.025),
  S25d: async (c, l) => { const H = 0.1 * Math.sqrt(3) / 2; return torsion('S25d', l, c, [[-0.05, -H / 3], [0.05, -H / 3], [0, 2 * H / 3]], [0.015, 0.015], 0.02); },
  S26: async (_c, l) => {
    // A line support inside a face: no such input in Mesh Solid. Tetrahedra: the nodes of the outer face within 50 mm of mid-height. Hexahedra (Solid Elements): the nodes of the line itself.
    const t = await elliptic(l, STAY), h = await le10hex(l); note('S26', l, { tetrahedra: t, hexahedra: h }); return [t.D, t.V, t.Rz];
  },
  S27: async () => [lack('a temperature that changes inside a solid: Temperature Load has one change for all of a body, and the form says so ("Uniform temperature change")'), await le11volume()],
  S28: async (c, l) => {
    const j = new Job(), els = j.mesh(le10(j, 0.05), j.mat(c.given.material), ms(l, 0.12, { at: [[2, 0, 0], [2, 0, 0.05]], s: 0.03 }), 'mesh'), x = await solve(j, [els], [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(n => j.hold(j.plane(els, [0, 0, 0], n as P3), 'normal')), [j.press(j.at(els, [...LE.outer, 0.025]), -10e6)]), a = at(x, [2, 0, 0], 'syy'), b = at(x, [2, 0, 0.05], 'syy'); note('S28', l, { mid: a, surface: b, ...quality(x) }); return [(a + b) / 2];
  },
  S29: async (_c, l) => {
    // The case gives the load twice, with opposite signs: "t_x = -M (y-0.15)/I" on a face that looks along -x presses the inside, the words "the inside is in tension" do not. The words and the expected signs are followed.
    const j = new Job(), t = 0.02, els = j.mesh(j.rev([[0.1, 0], [0.2, 0], [0.2, t], [0.1, t]], pi / 2), j.mat(), ms(l, 0.015, { at: [[0.1, 0, 0], [0.1, 0, t]], s: 0.005 }), 'mesh'), y0 = j.plane(els, [0, 0, 0], [0, 1, 0]); await j.go(); j.must(); const e = j.nodes(y0).filter(p => near(p[0], 0.1, 1e-6));
    const x = await solve(j, [els], [j.hold(y0, 'uy'), j.sup(e, 'ux'), j.hold(j.plane(els, [0, 0, 0], [0, 0, 1]), 'uz')], [j.force(j.plane(els, [0, 0, 0], [1, 0, 0]), [0, 0, 0], [0, 0, -1000])]), m = (r: number) => (at(x, [r, 0, 0], 'syy') + at(x, [r, 0, t], 'syy')) / 2, a = m(0.1), b = m(0.2); note('S29', l, quality(x)); return [a, b, a / b];
  },
};

/** Bodies that do not hang together in the skin of a mesh. */
export function pieces(m: any): number { const F = outerFacesOf(m), up = new Map<number, number>(), f = (a: number): number => { let b = a; while ((up.get(b) ?? b) !== b) b = up.get(b)!; up.set(a, b); return b; }; for (const q of F) for (const n of q.n) up.set(f(n), f(q.n[0])); return new Set([...up.keys()].map(f)).size; }
const side2 = (x: Res, E: number, k: number) => { const m = x.r.model, sl = nodesWhere(x, p => near(p[0], 0.5)).map(q => q.s[0]), want = 10e6; void m; void k; return worst(sl, want) / E; };
async function cavityStl(j: Job): Promise<string> { return j.stl('stl08_box_with_spherical_cavity.stl', 1e-3); }
async function lame(l: Level, o: Cyl, m: C): Promise<Got[]> { const x = await ring(o, m), z = o.t / 2, s = stress(x, [o.a, 0, z]), q = stress(x, [o.b, 0, z]); note('S14', l, { ...quality(x), log: x.j.log(), 'at 45 degrees': polar(x, o.a, pi / 4, z) }); return [s[1], s[0], q[1], s[2], disp(x, [o.a, 0, z])[0], disp(x, [o.b, 0, z])[0], reaction(x, p => near(p[0], 0)).f[0] / o.t]; }
/** LE10 with Mesh Solid. */
async function elliptic(l: Level, q: Put) {
  const j = new Job(), D = [2, 0, 0.6], els = j.mesh(q.body(j, le10(j, 0.6)), j.mat(), ms(l, 0.15, { at: [q.p(D)], s: 0.05 }), 'mesh'), sym = (n: P3) => j.hold(j.plane(els, q.p([0, 0, 0]), q.v(n)), 'normal'), outer = j.at(els, q.p([...LE.outer, 0.3])); await j.go(); j.must();
  const N = j.nodes(outer), back = (p: number[]) => { const d = q === STAY ? p : p.map((x, i) => x - FAR[i]), c = [0, 1, 2].map(k => { const e = [0, 0, 0]; e[k] = 1; const r = q.v(e); return r[0] * d[0] + r[1] * d[1] + r[2] * d[2]; }); return c; }, line = N.filter(p => Math.abs(back(p)[2] - 0.3) < 0.05), axes = q === STAY ? undefined : { k: 'plane', o: P([0, 0, 0]), x: P(q.v([1, 0, 0])), y: P(q.v([0, 1, 0])), z: P(q.v([0, 0, 1])) };
  const rest = N.filter(p => Math.abs(back(p)[2] - 0.3) >= 0.05), edge = (p: number[]) => { const b = back(p); return Math.abs(b[0]) < 1e-6 || Math.abs(b[1]) < 1e-6; }; const free = (L: number[][]) => (q === STAY ? L : L.filter(p => !edge(p)));
  const sups = q === STAY ? [sym([1, 0, 0]), sym([0, 1, 0]), j.sup(rest, 'ux uy'), j.sup(line, 'ux uy uz')] : await (async () => { // a node can have one set of turned axes: the nodes of both the outer face and a plane of symmetry take theirs from the outer face
    const own = new Set(N.map(p => p.map(x => x.toFixed(6)).join())), A = j.nodes(j.plane(els, q.p([0, 0, 0]), q.v([1, 0, 0]))), B = j.nodes(j.plane(els, q.p([0, 0, 0]), q.v([0, 1, 0]))); void A; void B; void own; const pa = j.plane(els, q.p([0, 0, 0]), q.v([1, 0, 0])), pb = j.plane(els, q.p([0, 0, 0]), q.v([0, 1, 0])); await j.go(); const no = (L: number[][]) => L.filter(p => !own.has(p.map(x => x.toFixed(6)).join())); return [j.sup(no(j.nodes(pa)), 'ux', axes), j.sup(no(j.nodes(pb)), 'uy', axes), j.sup(rest, 'ux uy', axes), j.sup(line, 'ux uy uz', axes)]; })(); void free;
  const x = await solve(j, [els], sups, [j.press(j.plane(els, q.p(D), q.v([0, 0, 1])), 1e6)]), s = stress(x, q.p(D)), e = q.v([0, 1, 0]), syy = e[0] * e[0] * s[0] + e[1] * e[1] * s[1] + e[2] * e[2] * s[2] + 2 * (e[0] * e[1] * s[3] + e[1] * e[2] * s[4] + e[2] * e[0] * s[5]), f = reaction(x).f, z = q.v([0, 0, 1]);
  return { D: syy, V: j.one(els, 'Volume') as number, Rz: f[0] * z[0] + f[1] * z[1] + f[2] * z[2], u: [D, [2.5, 0, 0.3], [0, 1, 0.6]].map(p => at(x, q.p(p), 'disp')), s: vonMises(s), 'held in z': line.length, ...quality(x), log: j.log() };
}
/** LE10 with 8-node hexahedra from Solid Elements: the line at mid-height is a line of nodes. */
async function le10hex(l: Level) {
  const k = l === 'default' ? 1 : l === 'fine' ? 2 : 3, nr = 6 * k, nt = 10 * k, nz = 4 * k, j = new Job(), G = (a: number, b: number) => { const t = pi / 2 * b / nt, s = (a / nr) ** 1.3, ex = 2 + 1.25 * s, ey = 1 + 1.75 * s; return [b === nt ? 0 : ex * Math.cos(t), b === 0 ? 0 : ey * Math.sin(t)]; }, pts: any[] = [];
  for (let a = 0; a < nr; a++) for (let b = 0; b < nt; b++) for (let c = 0; c < nz; c++) for (const z of [c, c + 1]) for (const [p, q] of [[a, b], [a + 1, b], [a + 1, b + 1], [a, b + 1]]) pts.push(P([...G(p, q), 0.6 * z / nz]));
  const els = j.add('fe.solid', { Points: pts, Corners: 8, Material: j.mat() }, 'mesh'), sym = (n: P3) => j.hold(j.plane(els, [0, 0, 0], n), 'normal'), outer = j.at(els, [...LE.outer, 0.31]); await j.go(); j.must(); const N = j.nodes(outer), x = await solve(j, [els], [sym([1, 0, 0]), sym([0, 1, 0]), j.sup(N.filter(p => !near(p[2], 0.3, 1e-6)), 'ux uy'), j.sup(N.filter(p => near(p[2], 0.3, 1e-6)), 'ux uy uz')], [j.press(j.plane(els, [2, 0, 0.6], [0, 0, 1]), 1e6)]); return { D: at(x, [2, 0, 0.6], 'syy'), elements: pts.length / 8, Rz: reaction(x).f[2] };
}
async function le11volume(): Promise<number> { const c = Math.SQRT1_2, arc = (r: number, a: number, b: number, n: number) => Array.from({ length: n + 1 }, (_, i) => { const t = a + (b - a) * i / n; return [r * Math.cos(t), r * Math.sin(t)]; }), j = new Job(), b = j.rev([...arc(1.4, 0, pi / 6, 8), [1, 1.39], [1, 1.79], [c, 1.79], ...arc(1, pi / 4, 0, 12)], pi / 2), m = j.mesh(b, j.mat(), { Size: 0.1 }, 'mesh'); await j.go(); j.must(); return j.one(m, 'Volume'); }
void pl;
