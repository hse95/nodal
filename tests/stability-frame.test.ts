/** Whole-model buckling with warping and twist (src/stability/frame.ts) against closed forms, the member engine, a shell model, and the analysis without the option. */
import { describe, it, expect } from 'vitest';
import { runAnalysis, TWIST_IS_OFF } from '../src/fe/analysis';
import { solveTwistBuckling } from '../src/stability/frame';
import { thinWalled, sectionFromPlates, platesT, platesI, platesC, ThinWalled } from '../src/stability/thinwall';
import { solveMember, beamStatics, readHold, uniformMcr } from '../src/stability/member';
import { findShape, sectionOf } from '../src/design/shapes';
import * as fm from '../src/fe/model';
import { beam, beamChain, support, pointLoad, lineLoad, gravityLoad, combo, shell } from '../src/fe/parts';
import { v, V3 } from '../src/geom/vec';

const mat = fm.material('Steel', 200e9, 0.3, 7850, 345e6, 1e-5), { E, G } = mat, W = sectionOf(findShape('W21x50')!), w = thinWalled(W)!, pi = Math.PI, EB = { shear: false };
const near = (a: number, b: number, tol: number, what = '') => expect(Math.abs(a / b - 1), `${what} ${a} and ${b}`).toBeLessThan(tol);
const run = (e: fm.ElementPart[], s: fm.SupportPart[], l: fm.LoadPart[], o = {}) => solveTwistBuckling(fm.buildModel(e, s, l), o), first = (...a: Parameters<typeof run>) => run(...a).modes[0].value;
const bar = (a: V3, b: V3, sec: fm.Section = W, o = {}) => beam(a, b, mat, sec, { ...EB, ...o }), fork = (L: number, s = 'uy uz rx') => [support(v(0, 0, 0), `ux ${s}`), support(v(L, 0, 0), s)];

describe('one member, as a single element of the model', () => {
  const L = 8, M0 = uniformMcr(E, G, w, L), ends = (M: number) => [pointLoad(v(0, 0, 0), v(), v(0, M, 0)), pointLoad(v(L, 0, 0), v(), v(0, -M, 0))];
  it('uniform moment, both signs, and any number of pieces or elements', () => {
    near(first([bar(v(0, 0, 0), v(L, 0, 0))], fork(L), ends(M0)), 1, 5e-5); near(first([bar(v(0, 0, 0), v(L, 0, 0))], fork(L), ends(-M0)), 1, 5e-5); near(first([bar(v(0, 0, 0), v(L, 0, 0))], fork(L), ends(M0), { pieces: 20 }), 1, 2e-6); near(first(beamChain(v(0, 0, 0), v(L, 0, 0), 5, mat, W, EB), fork(L), ends(M0)), 1, 5e-5);
    const r = run([bar(v(0, 0, 0), v(L, 0, 0))], fork(L), ends(M0)); expect(r.twist!.kinds[0].text).toBe('lateral-torsional buckling'); expect(r.modes[0].label).toContain('lateral-torsional'); expect(r.model.beams).toHaveLength(1); expect(r.notes.join()).toContain('not design strengths');
  });
  it('the height of line loads and of loads at a node inside the member, as in the member engine', () => {
    const holds = [0, L].map(x => ({ x, kind: 'support' as const, ...readHold('fork', '') })), solo = (z: number, line: boolean) => { const lines = line ? [{ x0: 0, x1: L, q0: -1e4, q1: -1e4, z }] : [], points = line ? [] : [{ x: L / 2, F: -1e5, z }], st = beamStatics(E * w.Iy, L, holds, lines, points, [0, 0]); return solveMember({ E, G, s: w, L, holds, lines, points, breaks: [], state: (x, a) => ({ N: 0, My: st.M(x, a), Mz: 0, T: 0 }) }).modes[0].factor; };
    for (const h of [1, 0, -1]) { near(first([bar(v(0, 0, 0), v(L, 0, 0))], fork(L), [lineLoad(v(0, 0, -1e4))], { loadHeight: h }), solo(h * w.top, true), 3e-4, `line ${h}`); near(first([bar(v(0, 0, 0), v(L / 2, 0, 0)), bar(v(L / 2, 0, 0), v(L, 0, 0))], fork(L), [pointLoad(v(L / 2, 0, 0), v(0, 0, -1e5))], { loadHeight: h }), solo(h * w.top, false), 3e-4, `point ${h}`); }
    // Self-weight stays at the centroid whatever the height of the loads.
    const own = (h: number) => first([bar(v(0, 0, 0), v(L, 0, 0))], fork(L), [gravityLoad()], { loadHeight: h }); expect(own(1)).toBe(own(0));
  });
  it('a tee column buckles in bending and twist, also turned in space', () => {
    const T = sectionFromPlates('T', platesT(0.2, 0.15, 0.008, 0.012)), t = thinWalled(T)!, H = 3, Pe = pi ** 2 * E * t.Iz / H ** 2, Pt = (G * t.J + pi ** 2 * E * t.Cw / H ** 2) / t.r02, h = 1 - t.zs ** 2 / t.r02, P = (Pe + Pt - Math.sqrt((Pe + Pt) ** 2 - 4 * Pe * Pt * h)) / (2 * h);
    near(first([bar(v(0, 0, 0), v(0, 0, H), T)], [support(v(0, 0, 0), 'ux uy uz rz'), support(v(0, 0, H), 'ux uy rz')], [pointLoad(v(0, 0, H), v(0, 0, -1))]), P, 1e-4);
    const d = v(2 / 3 * H, 1 / 3 * H, 2 / 3 * H), e = v(d.x / H, d.y / H, d.z / H), ax = { k: 'plane' as const, o: v(), x: e, y: v(-e.y / Math.hypot(e.x, e.y), e.x / Math.hypot(e.x, e.y), 0), z: v() }; ax.z = v(ax.x.y * ax.y.z - ax.x.z * ax.y.y, ax.x.z * ax.y.x - ax.x.x * ax.y.z, ax.x.x * ax.y.y - ax.x.y * ax.y.x);
    near(first([bar(v(), d, T, { angle: 0.7 })], [support(v(), 'ux uy uz rx', { axes: ax }), support(d, 'uy uz rx', { axes: ax })], [pointLoad(d, v(-e.x, -e.y, -e.z))]), P, 1e-4, 'turned');
  });
  it('an angle column, whose principal axes are turned and whose shear center is at the heel', () => {
    const A = fm.secAngle(0.15, 0.1, 0.008), t = thinWalled(A)!, H = 2, P = solveMember({ E, G, s: t, L: H, holds: [0, H].map(x => ({ x, kind: 'support' as const, ...readHold('fork', '') })), lines: [], points: [], breaks: [], state: () => ({ N: -1, My: 0, Mz: 0, T: 0 }) }).modes[0].factor; near(first([bar(v(), v(0, 0, H), A)], [support(v(), 'ux uy uz rz'), support(v(0, 0, H), 'ux uy rz')], [pointLoad(v(0, 0, H), v(0, 0, -1))]), P, 2e-3);
  });
  it('a cantilever against the member engine, with warping free and held at the support', () => {
    const s = (warp: boolean) => solveMember({ E, G, s: w, L: 5, holds: [{ x: 0, kind: 'support', ...readHold(warp ? 'fixed' : 'vertical major lateral minor twist', '') }], lines: [], points: [{ x: 5, F: -1e4, z: 0 }], breaks: [], state: x => ({ N: 0, My: -1e4 * (5 - x), Mz: 0, T: 0 }) }).modes[0].factor;
    for (const e of [0, 1, 2] as const) { const f = first([bar(v(), v(5, 0, 0))], [support(v(), 'fixed')], [pointLoad(v(5, 0, 0), v(0, 0, -1e4))], { warpEnds: e }); if (e < 2) near(f, s(e === 1), 3e-4, `ends ${e}`); else expect(f).toBeGreaterThan(s(true)); }
  });
});
describe('joints', () => {
  it('a right-angled frame under end moments buckles at ±π√(EI GJ)/L (Argyris et al. 1979; Yang and Kuo 1994)', () => {
    // The joint keeps its equilibrium only with the terms of addEnds. Thin strip, legs of 240 mm, 30 × 0.6 mm.
    const m = fm.material('x', 71240e6, 0.31, 0, 1, 0), L = 0.24, s = { ...fm.secRect(0.0006, 0.03), J: 0.03 * 0.0006 ** 3 / 3, Iy: 1e3 * 0.0006 * 0.03 ** 3 / 12 }, Cw = (0.0006 * 0.03) ** 3 / 144, M = pi / L * Math.sqrt(m.E * s.Iz * (m.G * s.J + pi ** 2 * m.E * Cw / L ** 2)), a = L / Math.SQRT2;
    for (const c of [1, -1]) near(solveTwistBuckling(fm.buildModel([beam(v(), v(a, 0, a), m, s, EB), beam(v(a, 0, a), v(2 * a, 0, 0), m, s, EB)], [support(v(), 'ux uy uz rx rz'), support(v(2 * a, 0, 0), 'uy uz rx rz')], [pointLoad(v(), v(), v(0, c * M, 0)), pointLoad(v(2 * a, 0, 0), v(), v(0, -c * M, 0))]), { pieces: 16 }).modes[0].value, 1, 2e-3, `sign ${c}`);
  });
  it('warping runs on through joints in line: two spans equal one beam with a fork in the middle', () => {
    const L = 7, e = [bar(v(), v(L, 0, 0)), bar(v(L, 0, 0), v(2 * L, 0, 0))], f = first(e, [...fork(2 * L), support(v(L, 0, 0), 'uy uz rx')], [lineLoad(v(0, 0, -1e4))], { loadHeight: 1 }), holds = [0, L, 2 * L].map(x => ({ x, kind: 'support' as const, ...readHold('fork', '') })), lines = [{ x0: 0, x1: 2 * L, q0: -1e4, q1: -1e4, z: w.top }], st = beamStatics(E * w.Iy, 2 * L, holds, lines, [], [0, 0]);
    near(f, solveMember({ E, G, s: w, L: 2 * L, holds, lines, points: [], breaks: [L], state: (x, a) => ({ N: 0, My: st.M(x, a), Mz: 0, T: 0 }) }).modes[0].factor, 3e-4);
  });
  it('a closed or round section gives the same factors as the analysis without the option; the option off changes nothing', () => {
    const t = fm.secTube(0.1, 0.005), els = [...beamChain(v(), v(0, 0, 4), 8, mat, t, EB), ...beamChain(v(0, 0, 4), v(5, 0, 4), 8, mat, t, EB), ...beamChain(v(5, 0, 0), v(5, 0, 4), 8, mat, t, EB)], m = fm.buildModel(els, [support(v(), 'fixed'), support(v(5, 0, 0), 'fixed')], [pointLoad(v(0, 0, 4), v(0, 0, -1e5)), pointLoad(v(5, 0, 4), v(0, 0, -1e5))]), a = runAnalysis(m, { kind: 'buckling', modes: 4 }), b = runAnalysis(m, { kind: 'buckling', modes: 4, twist: {} });
    a.modes.forEach((q, i) => near(b.modes[i].value, q.value, 5e-4));      // the small difference is the effect of the moments on the sway modes expect(a.notes).toContain(TWIST_IS_OFF); expect(a.twist).toBeUndefined(); expect(Array.from(b.cases[0].u)).toEqual(Array.from(a.cases[0].u));
  });
  it('a hinge inside a member, combinations, and a member that only twists with its load', () => {
    const P = 1e5, H = 3, e = [bar(v(), v(0, 0, H))], s = [support(v(), 'ux uy uz rz'), support(v(0, 0, H), 'ux uy rz')], l = [pointLoad(v(0, 0, H), v(0, 0, -P), v(), 'A'), combo('2A', { A: 2 })]; near(first(e, s, l, { loadSet: 'A' }), 2 * first(e, s, l), 1e-9);
    // A pinned top end of a fixed column by end releases, against the same support without the release.
    const f = [support(v(), 'fixed'), support(v(0, 0, H), 'ux uy rx ry rz')], g = [support(v(), 'fixed'), support(v(0, 0, H), 'ux uy rz')], rel = new Array<boolean>(12).fill(false); rel[10] = rel[11] = true; near(first([bar(v(), v(0, 0, H), W, { rel })], f, [l[0]]), first(e, g, [l[0]]), 1e-8);
  });
});
describe('a beam made of shells', () => {
  it('has the same lateral-torsional factor as the seven-freedom members (uniform moment, unequal flanges)', () => {
    const h = 0.3, bt = 0.16, bb = 0.1, tt = 0.012, tb = 0.012, tw = 0.01, L = 4, nx = 24, parts: fm.ShellPart[] = [], H = h - (tt + tb) / 2, quad = (p: (s: number, x: number) => V3, n: number, t: number) => { for (let i = 0; i < nx; i++) for (let j = 0; j < n; j++) parts.push(shell([p(j / n, i * L / nx), p((j + 1) / n, i * L / nx), p((j + 1) / n, (i + 1) * L / nx), p(j / n, (i + 1) * L / nx)], mat, t)); };
    quad((s, x) => v(x, (s - 0.5) * bb, 0), 4, tb); quad((s, x) => v(x, (s - 0.5) * bt, H), 4, tt); quad((s, x) => v(x, 0, s * H), 4, tw);
    const s: ThinWalled = thinWalled(sectionFromPlates('I', platesI(h, bt, tt, bb, tb, tw)))!, zc = -s.plates!.nodes[4][1], sup: fm.SupportPart[] = [], loads: fm.LoadPart[] = [];
    // Fork ends: the web and the flange centers are held sideways. The moment is put in as normal stresses on both end sections.
    for (const X of [0, L]) { const at: [number, number, number][] = []; for (let j = 0; j <= 4; j++) { at.push([(j / 4 - 0.5) * bb, 0, bb / 4 * tb * (j % 4 ? 1 : 0.5)], [(j / 4 - 0.5) * bt, H, bt / 4 * tt * (j % 4 ? 1 : 0.5)], [0, j * H / 4, H / 4 * tw * (j % 4 ? 1 : 0.5)]); sup.push(support(v(X, 0, j * H / 4), 'uy')); } for (const [y, z, A] of at) loads.push(pointLoad(v(X, y, z), v((X ? -1 : 1) * A * (z - zc) / s.Iy * 1e5, 0, 0))); }
    sup.push(support(v(0, 0, 0), 'uz uy'), support(v(L, 0, 0), 'uz uy'), support(v(L / 2, 0, 0), 'ux'));
    const r = runAnalysis(fm.buildModel(parts, sup, loads), { kind: 'buckling', modes: 1 }), applied = loads.reduce((q, l) => q + (l.kind === 'point' && l.p.x === 0 ? l.f.x * l.p.z : 0), 0), M = r.modes[0].value * applied; near(M, uniformMcr(E, G, s, L, 1), 0.03);
  });
});
describe('refusals and messages', () => {
  const e = [bar(v(), v(5, 0, 0))];
  it('says what is wrong', () => {
    expect(() => run(e, [support(v(), 'ux uy uz'), support(v(5, 0, 0), 'uy uz')], [lineLoad(v(0, 0, -1))])).toThrow(); expect(() => run(e, fork(5), [lineLoad(v(0, 0, -1))], { loadHeight: 2 })).toThrow(/height/); expect(() => run(e, fork(5), [pointLoad(v(5, 0, 0), v(1, 0, 0))])).toThrow(/only puts the structure in tension/); expect(() => run(e, fork(5), [lineLoad(v(0, 0, -1))], { loadSet: 'no' })).toThrow(/not in the model/);
    const mine = fm.secGeneric('mine', 0.01, 1e-4, 1e-5, 1e-6); expect(() => run([bar(v(), v(5, 0, 0), mine)], fork(5), [lineLoad(v(0, 0, -1e3))])).toThrow(/"mine" are not known.*Type Cw in Generic Section/); const g = run([bar(v(), v(5, 0, 0), mine)], fork(5), [pointLoad(v(5, 0, 0), v(-1e3, 0, 0))]); expect(g.messages.join()).toMatch(/"mine" are not known/); expect(g.twist!.kinds[0].text).toMatch(/^bending/); const C = sectionFromPlates('C', platesC(0.2, 0.07, 0.006, 0.01)); expect(first([bar(v(), v(5, 0, 0), C)], fork(5), [lineLoad(v(0, 0, -1e3))])).toBeGreaterThan(0);
  });
});
describe('members as single elements', () => {
  const H = 6, F = (P: number) => fm.buildModel([bar(v(), v(0, 0, H))], [support(v(), 'fixed'), support(v(0, 0, H), 'ux uy rx ry rz')], [pointLoad(v(0, 0, H), v(0, 0, -P))]);
  it('a fixed-fixed column in one element: divided, drawn from the pieces, and as drawn when asked', () => {
    const r = runAnalysis(F(1e5), { kind: 'buckling', modes: 3, twist: {} }); near(r.modes[0].value * 1e5, (G * w.J + pi ** 2 * E * w.Cw / H ** 2) / w.r02, 1e-3, 'torsional, ends free to warp'); near(r.modes.find((_, i) => r.twist!.kinds[i].text.startsWith('bending'))!.value * 1e5, 4 * pi ** 2 * E * w.Iz / H ** 2, 2e-3, 'bending'); expect(r.model.beams).toHaveLength(1); expect(r.modes[0].shape).toHaveLength(12); expect(r.modes[0].fine!.n[0]).toBeGreaterThanOrEqual(8); expect(Math.max(...Array.from(r.modes[0].fine!.shape, Math.abs))).toBeGreaterThan(0.5); expect(r.twist!.steps[0]).toBe(r.modes[0].fine!.n[0]);
    const two = fm.buildModel([bar(v(), v(0, 0, H / 2)), bar(v(0, 0, H / 2), v(0, 0, H))], [support(v(), 'fixed'), support(v(0, 0, H), 'ux uy rx ry rz')], [pointLoad(v(0, 0, H), v(0, 0, -1e5))]), rough = runAnalysis(two, { kind: 'buckling', modes: 1, twist: {}, asDrawn: true }); expect(rough.modes[0].fine!.n[0]).toBe(1); expect(rough.modes[0].value).toBeGreaterThan(r.modes[0].value * 1.0001);
  });
  it('the axial force asks for more pieces than eight when higher modes are wanted', () => { const r = runAnalysis(F(1e5), { kind: 'buckling', modes: 12, twist: {} }); expect(r.modes[0].fine!.n[0]).toBeGreaterThan(8); });
});
