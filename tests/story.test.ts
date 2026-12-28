import { describe, it, expect } from 'vitest';
import { v, V3 } from '../src/geom/vec';
import { buildModel, material, secGeneric, secRect, FEModel, SupportPart, DiaphragmPart, ElementPart, LoadPart } from '../src/fe/model';
import { beam, support, pointLoad, lineLoad, gravityLoad, diaphragm, massSource, combo, shellsFromMesh, spring } from '../src/fe/parts';
import { runAnalysis } from '../src/fe/analysis';
import { FESystem } from '../src/fe/system';
import { sizeSections } from '../src/fe/sizing';
import { influenceLine } from '../src/fe/influence';
import { nodalMasses, floorOutlines } from '../src/fe/mass';
import { storyLevels, levelMasses, levelLoads, storyResults, levelShare } from '../src/fe/story';
import { seismicFloorLoads, windFloorLoads } from '../src/fe/lateral';
import { addLoads } from '../src/fe/addloads';
import { nearestNode } from '../src/fe/post';
import { quadRemesh } from '../src/geom/mesh';

const E = 200e9, g = 9.80665, steel = material('steel', E, 0.3, 7850, 345e6, 0), light = material('light', E, 0.3, 0, 345e6, 0);
const stiff = (k: number, h: number) => secGeneric(`k${k}`, 0.05, k * h ** 3 / 12 / E, k * h ** 3 / 12 / E, 1e-12);
const close = (a: number, b: number, rel = 1e-9) => expect(Math.abs(a - b), `${a} against ${b}`).toBeLessThanOrEqual(rel * Math.max(Math.abs(a), Math.abs(b)) + 1e-14);

/** Real space frame with beams: nx x ny bays, floors at the heights z, optionally turned by an angle about the vertical axis. */
function frame(o: { nx?: number; ny?: number; z?: number[]; turn?: number; floors?: boolean; loads?: LoadPart[]; self?: boolean; ecc?: boolean } = {}): FEModel {
  const { nx = 2, ny = 1, z = [3.5, 7], turn = 0, floors = true } = o, c = Math.cos(turn), s = Math.sin(turn), at = (x: number, y: number, h: number) => v(c * x - s * y, s * x + c * y, h);
  const els: ElementPart[] = [], sup: (SupportPart | DiaphragmPart)[] = [], col = secRect(0.35, 0.35), big = secRect(0.35, 0.8), bm = secRect(0.25, 0.5), lev = [0, ...z], loads: LoadPart[] = [];
  // The cross-sections of the columns turn with the building.
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) {
    sup.push(support(at(6 * i, 5 * j, 0)));
    for (let k = 1; k < lev.length; k++) {
      els.push(beam(at(6 * i, 5 * j, lev[k - 1]), at(6 * i, 5 * j, lev[k]), steel, o.ecc !== false && i === 0 ? big : col, { id: 'col', angle: turn }));
      loads.push(pointLoad(at(6 * i, 5 * j, lev[k]), v(0, 0, -(80e3 + 15e3 * i)), v(), 'D'));
      if (i < nx) els.push(beam(at(6 * i, 5 * j, lev[k]), at(6 * i + 6, 5 * j, lev[k]), steel, bm, { id: 'bx' }));
      if (j < ny) els.push(beam(at(6 * i, 5 * j, lev[k]), at(6 * i, 5 * j + 5, lev[k]), steel, bm, { id: 'by' }));
    }
  }
  if (floors) z.forEach((h, i) => sup.push(diaphragm(h, { name: `F${i + 1}` })));
  loads.push(pointLoad(at(0, 0, z[z.length - 1]), v(50e3 * c, 50e3 * s, 0), v(), 'W'), pointLoad(at(0, 0, z[0]), v(30e3 * c, 30e3 * s, 0), v(), 'W'));
  return buildModel(els, sup, [...loads, massSource({ D: 1 }), ...(o.loads ?? [])]);
}

describe('masses and levels', () => {
  it('nodal masses hold the whole mass, also at supports and on rigid floors', () => {
    const m = frame(), total = nodalMasses(m).reduce((a, x) => a + x, 0), D = 2 * 2 * (80e3 + 95e3 + 110e3) / g;
    const own = m.beams.reduce((a, b) => { const p = (n: number) => [0, 1, 2].map(i => m.nodes[3 * n + i]), A = p(b.n[0]), B = p(b.n[1]); return a + 7850 * m.sections[b.sec].A * Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]); }, 0);
    close(total, D + own, 1e-12);
    const sys = new FESystem(m); expect(sys.diaphragms.length).toBe(2);
  });
  it('level weights: columns give half to each end, wherever they are divided', () => {
    const one = (n: number) => { const els: ElementPart[] = []; for (let i = 0; i < n; i++) els.push(beam(v(0, 0, 6 * i / n), v(0, 0, 6 * (i + 1) / n), steel, secRect(0.3, 0.3))); return buildModel([...els, beam(v(0, 0, 6), v(4, 0, 6), steel, secRect(0.2, 0.2))], [support(v(0, 0, 0))], []); };
    const w = [1, 2, 3, 7].map(n => { const m = one(n); return levelMasses(m, storyLevels(m))[0].m; }); for (const x of w) close(x, 7850 * (0.09 * 3 + 0.04 * 4), 1e-12);
    const L = { z: [3, 6], names: ['a', 'b'], base: 0, tol: 1e-3 };
    expect(levelShare(L, 0)).toEqual([]); expect(levelShare(L, 1.5)).toEqual([[0, 0.5]]); expect(levelShare(L, 4)[0][1]).toBeCloseTo(2 / 3, 12); expect(levelShare(L, 9)).toEqual([[1, 1]]); expect(levelShare(L, 3)).toEqual([[0, 1]]);
  });
  it('vertical loads by level include line loads and self-weight', () => {
    const m = frame({ loads: [lineLoad(v(0, 0, -10e3), undefined, { ids: ['bx', 'by'], lc: 'L' }), gravityLoad(v(0, 0, -1), 'SW'), combo('all', { D: 1, L: 0.5, SW: 1 })] }), L = storyLevels(m);
    const beams = 2 * 12 + 3 * 5; for (const x of levelLoads(m, L, 'L')) close(x, beams * 10e3, 1e-12);
    const mass = levelMasses(m, L), sum = levelLoads(m, L, 'all'); mass.forEach((l, i) => close(sum[i], l.m * g + 0.5 * beams * 10e3, 1e-12));
    expect(() => levelLoads(m, L, 'nope')).toThrow(/no load case or combination named "nope"/);
  });
  it('warns when the self-weight is counted twice', () => {
    const m = frame({ loads: [gravityLoad(v(0, 0, -1), 'D')] }); expect(m.warnings.join()).toMatch(/counts the self-weight twice/); expect(frame().warnings).toEqual([]);
  });
  it('finds the levels of a frame without rigid floors and says when there are none', () => {
    expect(storyLevels(frame({ floors: false })).z).toEqual([3.5, 7]);
    const post = buildModel([beam(v(0, 0, 0), v(0, 0, 3), steel, secRect(0.3, 0.3))], [support(v(0, 0, 0))], []);
    expect(() => storyLevels(post)).toThrow(/No floor levels/); expect(storyLevels(post, [3]).z).toEqual([3]); expect(() => storyLevels(post, [2.5])).toThrow(/no node at the level 2.5/);
  });
  it('outline of a floor is its convex hull', () => { expect(floorOutlines(frame()).map(o => o.length)).toEqual([4, 4]); });
});

describe('story results', () => {
  it('story shear and moment balance the loads above, for frames, offsets and shell walls', () => {
    const wall = shellsFromMesh(quadRemesh({ k: 'mesh', v: [0, 0, 0, 4, 0, 0, 4, 0, 3, 0, 0, 3, 0, 0, 6, 4, 0, 6], f: [[0, 1, 2, 3], [3, 2, 5, 4]] } as any, 1), light, 0.2, 'wall');
    const off = beam(v(0, 5, 0), v(0, 5, 3), light, secRect(0.3, 0.3), { offA: v(0.2, 0.1, 0), offB: v(0.2, 0.1, 0) }), off2 = beam(v(0, 5, 3), v(0, 5, 6), light, secRect(0.3, 0.3), { offA: v(0.2, 0.1, 0), offB: v(0.2, 0.1, 0) });
    const ties = [3, 6].flatMap(z => [beam(v(0, 0, z), v(0, 5, z), light, secRect(0.3, 0.3)), beam(v(4, 0, z), v(0, 5, z), light, secRect(0.3, 0.3))]);
    const sup: any[] = [support(v(0, 5, 0)), ...[0, 1, 2, 3, 4].map(x => support(v(x, 0, 0)))];
    for (const floors of [false, true]) {
      const m = buildModel([...wall, off, off2, ...ties], [...sup, ...(floors ? [diaphragm(3), diaphragm(6)] : [])], [pointLoad(v(0, 5, 6), v(3e3, 7e3, -1e3)), pointLoad(v(4, 0, 3), v(-1e3, 2e3, 0))]);
      const r = runAnalysis(m, { kind: 'static' }), X = storyResults(r, { dir: 0, levels: [3, 6] }).rows, Y = storyResults(r, { dir: 1, levels: [3, 6] }).rows;
      close(X[1].V, 3e3, 1e-7); close(X[0].V, 2e3, 1e-7); close(Y[1].V, 7e3, 1e-7); close(Y[0].V, 9e3, 1e-7);
      // Moments about the center of the nodes of the level, with the vertical load at its distance from it.
      const c1 = X[1], c0 = X[0]; close(X[1].M, 3e3 * 3 + 1e3 * (0 - c1.x), 1e-6); close(X[0].M, 3e3 * 6 - 1e3 * 3 + 1e3 * (0 - c0.x), 1e-6); close(Y[0].M, 7e3 * 6 + 2e3 * 3 + 1e3 * (5 - c0.y), 1e-6);
    }
  });
  it('does not change when the building is turned in plan, static and spectrum', () => {
    const a = frame({ nx: 2, ny: 2 }), b = frame({ nx: 2, ny: 2, turn: Math.PI / 2 });
    const sa = storyResults(runAnalysis(a, { kind: 'static' }), { dir: 0, set: 'W', gravity: 'D' }).rows, sb = storyResults(runAnalysis(b, { kind: 'static' }), { dir: 1, set: 'W', gravity: 'D' }).rows;
    const pa = storyResults(runAnalysis(a, { kind: 'spectrum', SDS: 1, SD1: 0.6, direction: 'x', modes: 10 }), { dir: 0 }).rows, pb = storyResults(runAnalysis(b, { kind: 'spectrum', SDS: 1, SD1: 0.6, direction: 'y', modes: 10 }), { dir: 1 }).rows;
    for (const [p, q] of [[sa, sb], [pa, pb]]) p.forEach((x, i) => { for (const k of ['disp', 'dispMax', 'drift', 'driftMax', 'V', 'M', 'K', 'W', 'theta'] as const) close(x[k], q[i][k], 1e-7); });
  });
  it('periods and base shear do not depend on the angle of the building', () => {
    const T = [0, 0.4, 1.1].map(t => runAnalysis(frame({ nx: 2, ny: 2, turn: t }), { kind: 'modal', modes: 6 }).modes.map(x => x.value));
    for (const t of T) t.forEach((x, i) => close(x, T[0][i], 1e-7));
  });
  it('the drift at the center of mass uses the motion of the floor below at the same point', () => {
    // Upper floor covers one half of the lower one, so the centers of mass are not above each other.
    const h = 3, s = stiff(1e7, h), pts = [[0, 0], [4, 0], [8, 0], [0, 4], [4, 4], [8, 4]], els = pts.map(([x, y]) => beam(v(x, y, 0), v(x, y, h), light, x === 8 ? stiff(4e7, h) : s)), up = pts.filter(p => p[0] < 8);
    const sup = [...pts.map(([x, y]) => support(v(x, y, 0))), ...pts.map(([x, y]) => support(v(x, y, h), 'uz rx ry')), ...up.map(([x, y]) => support(v(x, y, 2 * h), 'uz rx ry')), diaphragm(h), diaphragm(2 * h)];
    const m = buildModel([...els, ...up.map(([x, y]) => beam(v(x, y, h), v(x, y, 2 * h), light, s))], sup, [pointLoad(v(0, 0, 2 * h), v(0, 1e5, 0))]), r = runAnalysis(m, { kind: 'static' }), st = storyResults(r, { dir: 1 }).rows;
    const uy = (p: V3) => r.cases[0].u[6 * nearestNode(m, p) + 1];
    expect(st[0].x).toBeCloseTo(4, 9); expect(st[1].x).toBeCloseTo(2, 9);
    close(st[1].drift, (uy(v(0, 0, 6)) + uy(v(4, 0, 6))) / 2 - (uy(v(0, 0, 3)) + uy(v(4, 0, 3))) / 2, 1e-9);
    close(st[1].driftMax, Math.max(...[0, 4].map(x => Math.abs(uy(v(x, 0, 6)) - uy(v(x, 0, 3))))), 1e-9);
  });
  it('works for a braced building of pin-ended bars, where only the rigid floor holds some nodes sideways', () => {
    const t = secRect(0.1, 0.1), P = [[0, 0], [6, 0], [6, 5], [0, 5]], bar = (a: V3, b: V3) => beam(a, b, steel, t, { type: 'truss' });
    const m = buildModel([...P.map(([x, y]) => bar(v(x, y, 0), v(x, y, 4))), bar(v(0, 0, 0), v(6, 0, 4)), bar(v(0, 0, 0), v(0, 5, 4)), bar(v(0, 5, 0), v(6, 5, 4))], [...P.map(([x, y]) => support(v(x, y, 0), 'pinned')), diaphragm(4)], [...P.map(([x, y]) => pointLoad(v(x, y, 4), v(0, 0, -1e5), v(), 'D')), pointLoad(v(6, 5, 4), v(1e4, 2e4, 0), v(0, 0, 5e3), 'E'), massSource({ D: 1 })]);
    const s = storyResults(runAnalysis(m, { kind: 'static' }), { dir: 1, set: 'E', gravity: 'D' }).rows[0]; close(s.V, 2e4); close(s.P, 4e5); close(s.M, 8e4, 1e-9);
    const sp = runAnalysis(m, { kind: 'spectrum', SDS: 1, SD1: 0.6, direction: 'x', modes: 7 }); close(storyResults(sp, { dir: 0 }).rows[0].V, sp.spectrum!.baseShear, 1e-9);
  });
  it('says what it cannot do', () => {
    const m = frame(); expect(() => storyResults(runAnalysis(m, { kind: 'modal' }), { dir: 0 })).toThrow(/need displacements/); expect(() => storyResults(runAnalysis(m, { kind: 'nonlinear', loadSet: 'W', steps: 1 }), { dir: 0 })).toThrow(/large-displacement/);
    expect(() => storyResults(runAnalysis(m, { kind: 'static' }), { dir: 0, set: 'Q' })).toThrow(/"Q" is not in the results/);
  });
});

describe('ground motion and rigid floors', () => {
  it('a floor pinned at one corner turns about it: period and response of the pendulum in plan', () => {
    const h = 3, k = 1e7, pts = [[0, 0], [6, 0], [6, 4], [0, 4]], M = 5e4, sup = [...pts.map(([x, y]) => support(v(x, y, 0))), ...pts.map(([x, y], i) => support(v(x, y, h), i ? 'uz rx ry' : 'ux uy uz rx ry')), diaphragm(h)];
    const loads = [...pts.map(([x, y]) => pointLoad(v(x, y, h), v(0, 0, -M / 4 * g), v(), 'D')), massSource({ D: 1 }, false)];
    const m = buildModel(pts.map(([x, y]) => beam(v(x, y, 0), v(x, y, h), light, stiff(k, h))), sup, loads);
    const J = M / 4 * (36 + 52 + 16), Kt = k * (36 + 52 + 16), w2 = Kt / J, Sa = 0.4, r = runAnalysis(m, { kind: 'spectrum', table: [[0, Sa], [9, Sa]], direction: 'y', modes: 1 });
    close(r.spectrum!.modes[0].T, 2 * Math.PI / Math.sqrt(w2)); const th = M * 3 / J * Sa * g / w2, a = nearestNode(m, v(6, 0, h));
    close(r.cases[0].u[6 * a + 5], th); close(r.cases[0].u[6 * a + 1], 6 * th);
    // Constant ground acceleration without damping: the peak is twice the static value.
    const T = 2 * Math.PI / Math.sqrt(w2), hist = runAnalysis(m, { kind: 'history', record: [[0, 0], [1e-9, Sa], [T, Sa]], dt: T / 400, damping: 0, direction: 'y', monitor: { node: a, dof: 5 }, frames: 401 });
    close(Math.abs(hist.history!.peak.value), 2 * th, 2e-3);
  });
  it('undamped step motion of a story: peak drift twice the static drift, story shear equals base shear at every stored time', () => {
    const h = 3, k = 2e7, pts = [[0, 0], [6, 0], [6, 4], [0, 4]], M = 8e4;
    const m = buildModel(pts.map(([x, y]) => beam(v(x, y, 0), v(x, y, h), light, stiff(k, h))), [...pts.map(([x, y]) => support(v(x, y, 0))), ...pts.map(([x, y]) => support(v(x, y, h), 'uz rx ry')), diaphragm(h)], [...pts.map(([x, y]) => pointLoad(v(x, y, h), v(0, 0, -M / 4 * g), v(), 'D')), massSource({ D: 1 }, false)]);
    const w = Math.sqrt(4 * k / M), T = 2 * Math.PI / w, r = runAnalysis(m, { kind: 'history', record: [[0, 0], [1e-9, 0.2], [2 * T, 0.2]], dt: T / 200, damping: 0, direction: 'x', monitor: { node: nearestNode(m, v(0, 0, h)), dof: 0 }, frames: 401 });
    const s = storyResults(r, { dir: 0 }); close(s.rows[0].drift, 2 * 0.2 * g / w ** 2, 1e-3); expect(s.notes).toEqual([]);
    close(s.rows[0].V, Math.max(...r.history!.baseShear.map(Math.abs)), 1e-9);
    const few = storyResults(runAnalysis(m, { kind: 'history', record: [[0, 0], [1, 0.2]], dt: 0.01, direction: 'x', frames: 11 }), { dir: 0 }); expect(few.notes.join()).toMatch(/stored times/);
  });
  it('accidental shift of the mass: coupled frequencies of an eccentric mass on a symmetric story', () => {
    const h = 3, k = 2e7, a = 10, b = 6, M = 6e4, pts = [[0, 0], [a, 0], [a, b], [0, b]], ex = 0.07 * a;
    const make = (shift?: [number, number]) => buildModel(pts.map(([x, y]) => beam(v(x, y, 0), v(x, y, h), light, stiff(k, h))), [...pts.map(([x, y]) => support(v(x, y, 0))), ...pts.map(([x, y]) => support(v(x, y, h), 'uz rx ry')), diaphragm(h)], [...pts.map(([x, y]) => pointLoad(v(x, y, h), v(0, 0, -M / 4 * g), v(), 'D')), massSource({ D: 1 }, false, shift)]);
    // About the center of mass, moved by ex: K = [[Ky, -Ky ex], [-Ky ex, Kt + Ky ex²]], M = diag(M, J).
    const Ky = 4 * k, Kt = 4 * k * (a * a + b * b) / 4 + Ky * ex * ex, J = M * (a * a + b * b) / 4, A = Ky / M, D = Kt / J, tr = A + D, det = A * D - (Ky * ex) ** 2 / (M * J), lam = [tr / 2 - Math.sqrt(tr * tr / 4 - det), A, tr / 2 + Math.sqrt(tr * tr / 4 - det)];
    const f = runAnalysis(make([0.07, 0]), { kind: 'modal', modes: 3 }).modes.map(x => (2 * Math.PI * x.value) ** 2); f.forEach((x, i) => close(x, lam[i], 1e-9));
    const r = runAnalysis(make([0, -0.05]), { kind: 'spectrum', SDS: 1, SD1: 0.6, direction: 'x', modes: 3 }); close(r.spectrum!.totalMass, M, 1e-12); expect(r.cases[0].u[6 * nearestNode(make(), v(0, 0, h)) + 5]).toBeGreaterThan(1e-5);
    expect(runAnalysis(make([0, 0]), { kind: 'modal', modes: 3 }).modes[0].value).toBeCloseTo(Math.sqrt(A) / 2 / Math.PI, 9);
  });
});

describe('nonlinear and second-order analyses with rigid floors', () => {
  it('large displacements: small loads give the linear answer, and turning the building does not change the result', () => {
    const lin = frame(), W = lin.cases.indexOf('W'), soft: FEModel = { ...lin, loads: lin.loads.map(l => (l.t === 'node' && l.lc === W ? { ...l, f: l.f.map(x => x * 1e-4) } : l)) }, a = runAnalysis(soft, { kind: 'static' }).cases[W], n = runAnalysis(soft, { kind: 'nonlinear', loadSet: 'W', steps: 1 }).cases[0];
    for (let i = 0; i < a.u.length; i++) if (Math.abs(a.u[i]) > 1e-9) close(a.u[i], n.u[i], 1e-3);
    const top = (t: number) => { const m = frame({ turn: t }), big: FEModel = { ...m, loads: m.loads.map(l => (l.t === 'node' && l.lc === W ? { ...l, f: l.f.map(x => x * 400) } : l)) }, r = runAnalysis(big, { kind: 'nonlinear', loadSet: 'W', steps: 4 }); expect(r.messages.filter(x => /converge/.test(x))).toEqual([]); const k = nearestNode(m, v(0, 0, 7)), c = r.cases[0]; expect(c.equilibrium.relError).toBeLessThan(1e-6); return [Math.hypot(c.u[6 * k], c.u[6 * k + 1]), c.u[6 * k + 2], c.u[6 * k + 5]]; };
    const p = top(0), q = top(0.8); p.forEach((x, i) => close(x, q[i], 1e-5)); expect(p[0]).toBeGreaterThan(0.05);
  });
  it('floor nodes keep their distances at large rotation', () => {
    const m = frame({ nx: 1, ny: 1, z: [3.5], loads: [pointLoad(v(0, 0, 3.5), v(), v(0, 0, 9e8), 'T')] }), r = runAnalysis(m, { kind: 'nonlinear', loadSet: 'T', steps: 5 }), c = r.cases[0], ids = [v(0, 0, 3.5), v(6, 0, 3.5), v(6, 5, 3.5)].map(p => nearestNode(m, p));
    const P = ids.map(n => [m.nodes[3 * n] + c.u[6 * n], m.nodes[3 * n + 1] + c.u[6 * n + 1]]); expect(Math.abs(c.u[6 * ids[0] + 5])).toBeGreaterThan(0.1);
    close(Math.hypot(P[0][0] - P[1][0], P[0][1] - P[1][1]), 6, 1e-12); close(Math.hypot(P[0][0] - P[2][0], P[0][1] - P[2][1]), Math.hypot(6, 5), 1e-12);
  });
  it('forces that press a floor together soften its rotation: exact amplification kt / (kt - F d)', () => {
    const kt = 5e5, d = 6, F = 5e4, T = 100, arm = secRect(0.2, 0.2), m = buildModel([spring(v(0, 0, 0), v(0, 0, 1), [1e9, 1e9, 1e9, 1e9, 1e9, kt]), beam(v(0, 0, 1), v(d / 2, 0, 1), steel, arm), beam(v(0, 0, 1), v(-d / 2, 0, 1), steel, arm)], [support(v(0, 0, 0)), diaphragm(1)], [pointLoad(v(d / 2, 0, 1), v(-F, 0, 0)), pointLoad(v(-d / 2, 0, 1), v(F, 0, 0)), pointLoad(v(0, 0, 1), v(), v(0, 0, T))]);
    const turn = (kind: any) => runAnalysis(m, { kind }).cases[0].u[6 * nearestNode(m, v(0, 0, 1)) + 5]; close(turn('static'), T / kt); close(turn('second-order'), T / (kt - F * d)); close(turn('nonlinear'), T / (kt - F * d), 1e-6);
  });
  it('refuses a floor that can turn about a support on it, and accepts one that cannot', () => {
    const f = (fix: string) => { const m = frame(), n = nearestNode(m, v(0, 0, 3.5)); m.supports.push({ node: n, fix: ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'].map(d => fix.includes(d)), axes: null, disp: null, spring: null }); return m; };
    expect(() => runAnalysis(f('ux uy'), { kind: 'nonlinear', loadSet: 'W' })).toThrow(/can still turn about them/);
    const r = runAnalysis(f('uy rz'), { kind: 'nonlinear', loadSet: 'W', steps: 2 }); expect(r.cases[0].equilibrium.relError).toBeLessThan(1e-6); expect(Math.abs(r.cases[0].reactions[6 * nearestNode(r.model, v(0, 0, 3.5)) + 5])).toBeGreaterThan(1);
    const s = runAnalysis(f('uy rz'), { kind: 'static' }).cases.find(c => c.name === 'W')!; expect(s.equilibrium.relError).toBeLessThan(1e-9);
  });
  it('second-order buckling limit of a sway frame with a rigid floor equals the buckling analysis', () => {
    const m = frame({ nx: 1, ny: 1, z: [3.5] }), f = runAnalysis(m, { kind: 'buckling', loadSet: 'D', modes: 1 }).modes[0].value, up = (s: number): FEModel => ({ ...m, loads: m.loads.map(l => (l.t === 'node' && l.lc === 0 ? { ...l, f: l.f.map(x => x * s) } : l)) });
    expect(() => runAnalysis(up(0.98 * f), { kind: 'second-order', loadSet: 'D' })).not.toThrow(); expect(() => runAnalysis(up(1.02 * f), { kind: 'second-order', loadSet: 'D' })).toThrow(/buckling load/);
  });
});

describe('pushover, sizing and influence lines with rigid floors', () => {
  /** Two equal portal frames in parallel, tied by the floor, against one of them: twice the collapse load. */
  const portal = (twice: boolean, kh = 0): FEModel => {
    const ys = twice ? [0, 5] : [0], s = secRect(0.1, 0.2), h = { my: 0, mz: 1e9, kh, pm: 0 };
    const els = ys.flatMap(y => [beam(v(0, y, 0), v(0, y, 4), steel, s), beam(v(6, y, 0), v(6, y, 4), steel, s), beam(v(0, y, 4), v(3, y, 4), steel, s), beam(v(3, y, 4), v(6, y, 4), steel, s)].map(b => ({ ...b, hinge: h })));
    // Hold the frames upright in Y, so that only their planes matter.
    const sup = ys.flatMap(y => [support(v(0, y, 0)), support(v(6, y, 0)), ...[0, 3, 6].map(x => support(v(x, y, 4), 'uy rx rz'))]);
    const D = ys.flatMap(y => [0, 6].map(x => pointLoad(v(x, y, 4), v(0, 0, -40e3), v(), 'D')));
    return buildModel(els, [...sup, diaphragm(4)], [...D, massSource({ D: 1 }, false)]);
  };
  for (const kh of [0, 2e5]) it(`two frames under one floor carry twice the load of one (hinge hardening ${kh})`, () => {
    const run = (t: boolean) => { const m = portal(t, kh); return runAnalysis(m, { kind: 'pushover', gravity: 'D', pattern: 'uniform', direction: 'x', control: nearestNode(m, v(0, 0, 4)), target: 0.3, pDelta: true }).pushover!; };
    const a = run(false), b = run(true); expect(b.steps.length).toBe(a.steps.length); a.steps.forEach((s, i) => { close(b.steps[i].baseShear, 2 * s.baseShear, 1e-6); close(b.steps[i].disp, s.disp, 1e-6); });
    // First-order collapse load of the sway mechanism 4 Mp/h, a little less with P-Δ.
    if (!kh) { const Mp = 0.1 * 0.2 ** 2 / 4 * 345e6, V = Math.max(...a.steps.map(s => s.baseShear)); expect(V).toBeLessThan(4 * Mp / 4); expect(V).toBeGreaterThan(0.93 * 4 * Mp / 4); }
  });
  it('mass-based push patterns act through the center of mass of an eccentric floor', () => {
    const m = frame({ nx: 2, ny: 1, z: [3.5] }), withHinges: FEModel = { ...m, beams: m.beams.map(b => ({ ...b, hinge: { my: 1e12, mz: 1e12, kh: 0, pm: 0 } })) }, n = nearestNode(m, v(0, 0, 3.5));
    const L = storyLevels(m), lev = levelMasses(m, L), r = runAnalysis(withHinges, { kind: 'pushover', pattern: 'uniform', direction: 'y', control: n, target: 0.001 }), V = r.pushover!.steps.at(-1)!.baseShear;
    const s = runAnalysis(addLoads(m, seismicFloorLoads(m, lev, nodalMasses(m), [V], 1, 0, 1, 'E', 'x')), { kind: 'static' }), c = s.cases.find(x => x.name === 'E')!, p = r.cases.at(-1)!;
    for (const q of [v(0, 0, 3.5), v(12, 0, 3.5)]) { const k = nearestNode(m, q); close(p.u[6 * k + 1], c.u[6 * k + 1], 1e-7); }
  });
  it('sizing keeps the floors, and influence lines work beside them', () => {
    const m = frame(), r = sizeSections(m, [secRect(0.3, 0.4), secRect(0.35, 0.6), secRect(0.4, 0.9)], 0.9); expect(r.model.diaphragms!.length).toBe(2);
    const c = r.result.cases[1], A = nearestNode(m, v(0, 0, 7)), B = nearestNode(m, v(12, 0, 7)); close(c.u[6 * A], c.u[6 * B], 1e-9);
    // Vertical deflection at a floor joint from a moving vertical load, against a static analysis with the load there (reciprocity).
    const only = frame({ nx: 2, ny: 1 }), at = v(6, 0, 7), il = influenceLine({ ...only, beams: only.beams.map((b, i) => ({ ...b, id: b.id === 'bx' && Math.abs(only.nodes[3 * b.n[0] + 1]) < 1e-9 && only.nodes[3 * b.n[0] + 2] === 7 ? 'path' : `${b.id}${i}` })) }, { response: 'uz', at, ids: ['path'], positions: 12 });
    const k = il.s.findIndex(s => Math.abs(s - 12) < 1e-9), probe = runAnalysis(addLoads(only, [pointLoad(v(12, 0, 7), v(0, 0, -1), v(), 'P')]), { kind: 'static' }).cases.find(x => x.name === 'P')!; close(il.value[k], probe.u[6 * nearestNode(only, at) + 2], 1e-7);
    const held = frame(); held.supports.push({ node: nearestNode(held, v(0, 0, 3.5)), fix: [true, false, false, false, false, false], axes: null, disp: null, spring: null });
    expect(() => influenceLine(held, { response: 'reaction x', at: v(0, 0, 3.5), ids: ['bx'] })).toThrow(/not available|branches|parts/);
  });
});

describe('forces on floors', () => {
  const resultant = (m: FEModel, parts: LoadPart[]) => { const R = [0, 0, 0]; for (const l of parts) if (l.kind === 'point') { R[0] += l.f.x; R[1] += l.f.y; R[2] += l.p.x * l.f.y - l.p.y * l.f.x + l.m.z; } void m; return R; };
  it('have the same resultant with and without rigid floors, with accidental torsion', () => {
    for (const dir of [0, 1] as const) {
      const [a, b] = [true, false].map(f => { const m = frame({ nx: 2, ny: 2, floors: f }), lev = levelMasses(m, storyLevels(m)); return { m, lev, parts: seismicFloorLoads(m, lev, nodalMasses(m), [1e5, 2e5], dir, 0.05, 1.5, 'E', 'p') }; });
      const x = resultant(a.m, a.parts), y = resultant(b.m, b.parts); x.forEach((q, i) => expect(Math.abs(q - y[i])).toBeLessThan(1e-6));
      close(x[dir], 3e5, 1e-12); const e = 0.075 * (dir === 0 ? 10 : 12), l = a.lev; close(x[2], dir === 0 ? -(1e5 * (l[0].y + e) + 2e5 * (l[1].y + e)) : 1e5 * (l[0].x + e) + 2e5 * (l[1].x + e), 1e-9);
      expect(a.parts.length).toBe(2); expect(b.parts.length).toBe(18);
    }
  });
  it('two separate floors at one level each get their share at their own center', () => {
    const tower = (x0: number, w: number) => { const p = [[x0, 0], [x0 + 5, 0], [x0 + 5, 5], [x0, 5]]; return { els: [...p.map(([x, y]) => beam(v(x, y, 0), v(x, y, 3), light, secRect(0.4, 0.4))), ...p.map(([x, y], i) => beam(v(x, y, 3), v(p[(i + 1) % 4][0], p[(i + 1) % 4][1], 3), light, secRect(0.3, 0.3)))], sup: p.map(([x, y]) => support(v(x, y, 0))), D: p.map(([x, y]) => pointLoad(v(x, y, 3), v(0, 0, -w), v(), 'D')), floor: diaphragm(3, { name: `T${x0}`, outline: [v(x0 - 1, -1), v(x0 + 6, -1), v(x0 + 6, 6), v(x0 - 1, 6)] }) }; };
    const A = tower(0, 1e5), B = tower(20, 3e5), m = buildModel([...A.els, ...B.els], [...A.sup, ...B.sup, A.floor, B.floor], [...A.D, ...B.D, massSource({ D: 1 }, false)]);
    const lev = levelMasses(m, storyLevels(m)), f = seismicFloorLoads(m, lev, nodalMasses(m), [4e5], 0, 0, 1, 'E', 'p') as any[]; expect(f.map(l => l.f.x)).toEqual([1e5, 3e5].map(x => expect.closeTo(x, 4)));
    const r = runAnalysis(addLoads(m, f), { kind: 'static' }).cases[1], a = r.u[6 * nearestNode(m, v(0, 0, 3))], b = r.u[6 * nearestNode(m, v(20, 0, 3))]; close(b, 3 * a, 1e-7); expect(Math.abs(r.u[6 * nearestNode(m, v(0, 0, 3)) + 5])).toBeLessThan(1e-12);
    expect(() => windFloorLoads(m, lev[0].nodes, { Fx: 1, Fy: 0, x: 0, y: 0, Mz: 0 }, 'W', 'w')).toThrow(/2 separate rigid floors/);
  });
  it('wind without a rigid floor is shared by the width between the nodes', () => {
    const m = frame({ nx: 1, ny: 2, z: [3.5], floors: false }), lev = levelMasses(m, storyLevels(m)), f = windFloorLoads(m, lev[0].nodes, { Fx: 1000, Fy: 0, x: 3, y: 5, Mz: 0 }, 'W', 'w') as any[];
    for (const l of f) expect(l.f.x).toBeCloseTo(Math.abs(l.p.y - 5) < 1e-9 ? 250 : 125, 9);
    const g2 = windFloorLoads(m, lev[0].nodes, { Fx: 1000, Fy: 400, x: 3, y: 5, Mz: 700 }, 'W', 'w'), R = resultant(m, g2); close(R[0], 1000); close(R[1], 400); close(R[2], 3 * 400 - 5 * 1000 + 700, 1e-9);
  });
  it('a line of nodes cannot take torsion', () => {
    const m = buildModel([beam(v(0, 0, 0), v(0, 0, 3), steel, secRect(0.3, 0.3)), beam(v(0, 0, 3), v(5, 0, 3), steel, secRect(0.3, 0.3))], [support(v(0, 0, 0))], []), n = nearestNode(m, v(5, 0, 3)), w = nodalMasses(m); w.fill(0); w[n] = 10;
    expect(() => seismicFloorLoads(m, levelMasses(m, storyLevels(m), w), w, [1e3], 1, 0.05, 1, 'E', 'p')).toThrow(/cannot take a torsional moment/);
  });
});

describe('adding loads to a model', () => {
  it('gives the same model as assembling everything at once', () => {
    const extra = [pointLoad(v(0, 0, 7), v(1e3, 0, 0), v(), 'X'), lineLoad(v(0, 0, -5e3), undefined, { ids: ['bx'], lc: 'L' }), gravityLoad(v(0, 0, -1), 'SW'), combo('C', { D: 1.2, X: 1, L: 1.6 })], a = frame({ loads: extra }), b = addLoads(frame(), extra);
    expect(b.cases).toEqual(a.cases); expect(b.combos).toEqual(a.combos); expect(b.loads.length).toBe(a.loads.length); expect(b.massSource).toEqual(a.massSource);
    const x = runAnalysis(a, { kind: 'static' }).cases, y = runAnalysis(b, { kind: 'static' }).cases; x.forEach((c, i) => { expect(y[i].name).toBe(c.name); for (let k = 0; k < c.u.length; k++) expect(Math.abs(c.u[k] - y[i].u[k])).toBeLessThan(1e-12); });
  });
  it('keeps old combinations, warns about missing cases, and stops two patterns in one case', () => {
    const m = frame({ loads: [combo('D only', { D: 1 })] }), r = addLoads(m, [combo('bad', { D: 1, Z: 1 })]); expect(r.warnings.join()).toMatch(/refers to load case "Z"/); expect(r.combos[0].factors.length).toBe(r.cases.length);
    expect(() => addLoads(m, [combo('D only', { W: 1 })])).toThrow(/already has a combination/);
    const lev = levelMasses(m, storyLevels(m)), w = nodalMasses(m), E = (e: number) => seismicFloorLoads(m, lev, w, [1, 2], 0, e, 1, 'E', `e ${e}`); expect(() => addLoads(m, [...E(0.05), ...E(-0.05)])).toThrow(/two different lateral load patterns/);
    expect(addLoads(m, [pointLoad(v(99, 0, 0), v(1, 0, 0), v(), 'Q')]).warnings.join()).toMatch(/does not touch any node/);
  });
  it('a spring between floors counts in the story shear', () => {
    const m = buildModel([beam(v(0, 0, 0), v(0, 0, 3), light, stiff(1e6, 3)), beam(v(0, 0, 3), v(4, 0, 3), light, secRect(0.3, 0.3)), spring(v(4, 0, 0), v(4, 0, 3), [3e6, 0, 1e9, 0, 0, 0])], [support(v(0, 0, 0)), support(v(4, 0, 0)), support(v(0, 0, 3), 'rx ry uz uy'), support(v(4, 0, 3), 'uy uz rx ry rz')], [pointLoad(v(0, 0, 3), v(8e3, 0, 0))]);
    const s = storyResults(runAnalysis(m, { kind: 'static' }), { dir: 0 }); close(s.rows[0].V, 8e3, 1e-9); close(s.rows[0].K, 4e6, 1e-3);
  });
});
