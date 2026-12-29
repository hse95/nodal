import { describe, it, expect } from 'vitest';
import '../src/components';
import { registry } from '../src/core/graph';
import { Engine } from '../src/core/graph';
import { GB } from '../src/examples';
import { v, V3, add, mul, cross, unit } from '../src/geom/vec';
import { material, buildModel, ElementPart, SolidPart, secRect } from '../src/fe/model';
import { solid, solidBox, support, pointLoad, facePressure, gravityLoad, quadraticTet, beamChain, shell, combo, tempLoad } from '../src/fe/parts';
import { runAnalysis } from '../src/fe/analysis';
import { orientSolid, solidOperator, solidVolume, solidMass, outerFacesOf, principal3D, vonMises3D, solidNodalValues, solidSlots, solidElementValue, faceVectors } from '../src/fe/solid';
import { jacobiEigen } from '../src/fe/sparse';
import { nearestNode, modelMass } from '../src/fe/post';
import { splitHexes, pointsOf } from '../src/verify/builders-solids';

const M = material('c', 30e9, 0.2, 2500, 30e6, 1e-5), arr = (p: V3) => [p.x, p.y, p.z];
const box = (a: number, b: number, c: number, o = v()): V3[] => [0, 1].flatMap(k => [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => add(o, v(x * a, y * b, k * c))));
const HEX = [v(0, 0, 0), v(1.1, 0.1, -0.05), v(1, 0.9, 0.1), v(-0.1, 1, 0), v(0.1, 0, 1), v(1, -0.1, 1.2), v(1.2, 1.1, 1), v(0, 0.9, 0.9)];
const WEDGE = [v(0, 0, 0), v(1, 0.1, 0), v(0.2, 1.2, 0.1), v(0, 0.1, 1), v(1.1, 0, 1.2), v(0.1, 1, 0.9)], TET = [v(0, 0, 0), v(1, 0, 0.1), v(0.2, 1, 0), v(0.1, 0.2, 1)];
const SHAPES = [HEX, WEDGE, TET, quadraticTet(TET)];
const u3 = (r: any, p: V3, c = 0) => { const n = nearestNode(r.model, p); return Array.from(r.cases[c].u.subarray(6 * n, 6 * n + 3)) as number[]; };
const clamp = (els: ElementPart[]) => pointsOf(els).filter(p => p.x < 1e-9).map(p => support(p, 'ux uy uz'));
const close = (a: number, b: number, rel: number, what = '') => expect(Math.abs(a - b), `${what} ${a} vs ${b}`).toBeLessThanOrEqual(rel * Math.abs(b));

describe('solid elements: element matrices', () => {
  it('six zero eigenvalues (rigid body motions) and no others, for distorted elements', () => {
    for (const X of SHAPES) {
      const ev = jacobiEigen(solidOperator(X.map(arr), M).K).values.sort((a, b) => a - b), top = ev[ev.length - 1];
      for (let i = 0; i < 6; i++) expect(Math.abs(ev[i])).toBeLessThan(1e-10 * top);
      expect(ev[6]).toBeGreaterThan(1e-4 * top);
    }
  });
  it('the hexahedron does not depend on which corner is numbered first', () => {
    const turn = [1, 2, 3, 0, 5, 6, 7, 4], side = [0, 4, 5, 1, 3, 7, 6, 2], K = solidOperator(HEX.map(arr), M).K;
    for (const o of [turn, side]) {
      expect(orientSolid(o.map(i => arr(HEX[i]))).order).toBeNull();
      const Q = solidOperator(o.map(i => arr(HEX[i])), M).K; let e = 0;
      for (let a = 0; a < 24; a++) for (let b = 0; b < 24; b++) e = Math.max(e, Math.abs(Q[a][b] - K[3 * o[Math.floor(a / 3)] + a % 3][3 * o[Math.floor(b / 3)] + b % 3]));
      expect(e).toBeLessThan(1e-9 * K[0][0]);
    }
  });
  it('mass: consistent and lumped matrices hold the whole mass; lumped masses are positive', () => {
    for (const X of SHAPES) {
      const op = solidOperator(X.map(arr), M), V = solidVolume(X.map(arr));
      close(op.volume, V, 1e-12);
      for (const c of [true, false]) { const m = solidMass(op, 2500, c); let s = 0; for (let i = 0; i < m.length; i += 3) for (let j = 0; j < m.length; j += 3) s += m[i][j]; close(s, 2500 * V, 1e-12); if (!c) for (let i = 0; i < m.length; i++) expect(m[i][i]).toBeGreaterThan(0); }
    }
  });
  it('closed surface: the outward normals add up to zero and give the volume', () => {
    for (const X of SHAPES) {
      const m = buildModel([solid(X, M)], [], []), s = [0, 0, 0]; let V = 0;
      const xyz = (n: number) => m.nodes.slice(3 * n, 3 * n + 3);
      for (const f of outerFacesOf(m)) faceVectors(f.n.map(xyz)).vec.forEach((a, k) => { a.forEach((q, i) => { s[i] += q; V += q * xyz(f.n[k])[i] / 3; }); });
      for (const q of s) expect(Math.abs(q)).toBeLessThan(1e-13);
      // The divergence theorem holds exactly, also for warped faces: both integrals are polynomials within the rules.
      close(V, solidVolume(X.map(arr)), 1e-12);
    }
  });
  it('principal stresses and von Mises stress against an eigenvalue solver', () => {
    for (const s of [[1, 2, 3, 0, 0, 0], [5, 5, 5, 0, 0, 0], [3, -2, 7, 4, -1, 2], [0, 0, 0, 1, 1, 1], [1e6, 1e6, -2e6, 1, 0, 0], [0, 0, 0, 0, 0, 0]]) {
      const e = jacobiEigen([[s[0], s[3], s[5]], [s[3], s[1], s[4]], [s[5], s[4], s[2]]]).values.sort((a, b) => b - a), p = principal3D(s), k = Math.max(...s.map(Math.abs), 1);
      p.forEach((x, i) => expect(Math.abs(x - e[i])).toBeLessThan(1e-7 * k));
      expect(Math.abs(vonMises3D(s) - Math.sqrt(((e[0] - e[1]) ** 2 + (e[1] - e[2]) ** 2 + (e[2] - e[0]) ** 2) / 2))).toBeLessThan(1e-7 * k);
    }
  });
});

describe('solid elements: input that is wrong', () => {
  it('mirrored corners are turned around, with a note', () => {
    for (const X of SHAPES) {
      const k = X.length, mir = k === 8 ? [4, 5, 6, 7, 0, 1, 2, 3] : k === 6 ? [3, 4, 5, 0, 1, 2] : k === 4 ? [1, 0, 2, 3] : [1, 0, 2, 3, 4, 6, 5, 8, 7, 9], m = buildModel([solid(mir.map(i => X[i]), M)], [], []);
      expect(m.warnings.join()).toMatch(/mirrored/);
      const Y = m.solids![0].n.map(n => m.nodes.slice(3 * n, 3 * n + 3)); expect(orientSolid(Y).order).toBeNull(); close(solidOperator(Y, M).volume, solidVolume(X.map(arr)), 1e-12);
    }
  });
  it('twisted, flat and degenerate elements are refused with advice', () => {
    const b = box(1, 1, 1);
    expect(() => buildModel([solid([0, 1, 2, 3, 5, 4, 7, 6].map(i => b[i]), M)], [], [])).toThrow(/order around the face/);
    expect(() => buildModel([solid(b.map(p => v(p.x, p.y, 0)), M)], [], [])).toThrow(/flat/);
    expect(() => buildModel([solid(b.slice(0, 5), M)], [], [])).toThrow(/5 corners/);
    const w = [b[0], b[1], b[2], b[2], b[4], b[5], b[6], b[6]];
    expect(() => runAnalysis(buildModel([solid(w, M)], [support(v(), 'fixed')], []), { kind: 'static' })).toThrow(/degenerate|6 corners|twisted/);
  });
  it('a Poisson ratio of 0.5 is refused, and a model that can turn is reported as a mechanism', () => {
    const els = solidBox(box(1, 1, 1), [1, 1, 1], material('rubber', 1e6, 0.5, 0, 0, 0));
    expect(() => runAnalysis(buildModel(els, clamp(els), []), { kind: 'static' })).toThrow(/Poisson/);
    // "fixed" at one corner holds no rotation, because a solid has none.
    const e2 = solidBox(box(1, 1, 1), [2, 2, 2], M);
    expect(() => runAnalysis(buildModel(e2, [support(v(), 'fixed')], [gravityLoad()]), { kind: 'static' })).toThrow(/not stable/);
  });
  it('a moment on a solid node is refused, not dropped', () => {
    const els = solidBox(box(1, 1, 1), [1, 1, 1], M);
    expect(() => runAnalysis(buildModel(els, clamp(els), [pointLoad(v(1, 1, 1), v(), v(0, 1e3, 0))]), { kind: 'static' })).toThrow(/rotation about Y/);
  });
  it('pushover refuses solids', () => { const els = solidBox(box(1, 1, 1), [1, 1, 1], M); expect(() => runAnalysis(buildModel(els, clamp(els), []), { kind: 'pushover', control: 1, target: 1 })).toThrow(/does not support solid/); });
  it('4-node tetrahedra give a warning, and bend far too stiffly; quadratic ones do not', () => {
    const els = solidBox(box(4, 0.4, 0.4), [10, 1, 1], M), I = 0.4 ** 4 / 12, exact = 1000 * 64 / (3 * 30e9 * I);
    const tip = (t: number) => { const q = splitHexes(els, t), r = runAnalysis(buildModel(q, clamp(q), [facePressure(v(4, 0.2, 0.2), 1000 / 0.16, { dir: v(0, 0, -1) })]), { kind: 'static' }); return { u: -u3(r, v(4, 0, 0))[2] / exact, msg: r.messages.join() }; };
    expect(tip(4).msg).toMatch(/too stiff/); expect(tip(4).u).toBeLessThan(0.4); expect(tip(10).u).toBeGreaterThan(0.97); expect(tip(8).u).toBeGreaterThan(0.98); expect(tip(6).u).toBeGreaterThan(0.6);
  });
});

/** The distorted block of scripts/crosscheck/opensees_solids.py. */
const grid = (nx: number, ny: number, nz: number, amp: number): SolidPart[] => {
  const P = (i: number, j: number, k: number) => { let x = 4 * i / nx, y = j / ny, z = k / nz; const q = i + 7 * j + 13 * k; if (amp) { if (i > 0 && i < nx) x += amp * Math.sin(5 * q); if (j > 0 && j < ny) y += amp * Math.sin(7 * q + 1); if (k > 0 && k < nz) z += amp * Math.sin(11 * q + 2); } return v(x, y, z); };
  const out: SolidPart[] = [];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) out.push(solid([P(i, j, k), P(i + 1, j, k), P(i + 1, j + 1, k), P(i, j + 1, k), P(i, j, k + 1), P(i + 1, j, k + 1), P(i + 1, j + 1, k + 1), P(i, j + 1, k + 1)], M));
  return out;
};
const cornerLoads = [...[0, 1].flatMap(y => [0, 1].map(z => pointLoad(v(4, y, z), v(0, 0, -3000)))), pointLoad(v(4, 0, 0), v(0, 2000, 0))];
const solveGrid = (els: ElementPart[]) => runAnalysis(buildModel(els, clamp(els), cornerLoads, 1e-7), { kind: 'static' });

describe('solid elements: stored results of OpenSees (openseespy 3.8, scripts/crosscheck/opensees_solids.py)', () => {
  it('tetrahedra on a distorted mesh agree to round-off', () => {
    const g = grid(6, 2, 2, 0.08), t4 = u3(solveGrid(splitHexes(g, 4)), v(4, 1, 1)), t10 = u3(solveGrid(splitHexes(g, 10)), v(4, 1, 1));
    [6.371985261892788e-06, 1.2736676471472615e-05, -5.023690821385598e-05].forEach((x, i) => close(t4[i], x, 1e-10));
    // openseespy returns displacements six times larger for its 10-node tetrahedron; the stored values are its results divided by 6.
    [1.6118695613094822e-05, 1.6853471220734067e-05, -0.000105642046460638].forEach((x, i) => close(t10[i], x, 1e-10));
  });
  it('hexahedra under a shear force agree with the enhanced strain brick SSPbrick on the same regular mesh within 0.01 %', () => {
    const els = grid(16, 4, 4, 0), r = runAnalysis(buildModel(els, clamp(els), [facePressure(v(4, 0.5, 0.5), 12000, { dir: v(0, 0, -1) })]), { kind: 'static' });
    close(u3(r, v(4, 0.5, 0.5))[2], -0.00010565165719332634, 1e-4);
  });
});

describe('solid elements: whole models', () => {
  const rot = (() => { const x = unit(v(1, 0.4, -0.3)), y = unit(cross(v(0.2, -0.5, 1), x)), z = cross(x, y); return { x, y, z, f: (p: V3) => add(add(mul(x, p.x), mul(y, p.y)), mul(z, p.z)) }; })();
  it('turning the whole model turns the displacements and leaves the invariants of stress', () => {
    const g = grid(4, 2, 2, 0.08), load = v(1e4, 2e4, -3e4), run = (f: (p: V3) => V3, axes: any) => { const els = g.map(e => solid(e.pts.map(f), M)), sup = clamp(g).map(s => support(f(s.p), s.p.z < 0.1 ? 'ux uy uz' : 'ux', { axes })); return runAnalysis(buildModel(els, sup, [pointLoad(f(v(4, 1, 1)), f(load))]), { kind: 'static' }); };
    const a = run(p => p, null), b = run(rot.f, { o: v(), x: rot.x, y: rot.y, z: rot.z }), ua = u3(a, v(4, 0, 1)), ub = u3(b, rot.f(v(4, 0, 1))), t = rot.f(v(ua[0], ua[1], ua[2])), size = Math.hypot(...ua);
    [t.x, t.y, t.z].forEach((x, i) => expect(Math.abs(x - ub[i])).toBeLessThan(1e-9 * size));
    for (const q of ['vonMises', 's1', 's3'] as const) for (let e = 0; e < 16; e++) expect(Math.abs(solidElementValue(a.model, a.cases[0], e, q) - solidElementValue(b.model, b.cases[0], e, q))).toBeLessThan(1e-6 * 1e5);
    expect(b.cases[0].equilibrium.relError).toBeLessThan(1e-9);
  });
  it('imposed displacements with a zero sum of forces do not report a false equilibrium error', () => {
    // Failed before: the error was compared with the resultant of the loads and reactions, which is zero here.
    const els = solidBox(box(1, 1, 1), [2, 2, 2], M), r = runAnalysis(buildModel(els, pointsOf(els).filter(p => p.z === 0 || p.z === 1).map(p => support(p, 'ux uy uz', { disp: [0, 0, p.z === 1 ? 1e-3 : 0, 0, 0, 0] })), []), { kind: 'static' });
    expect(r.messages.join()).not.toMatch(/equilibrium/); expect(r.cases[0].equilibrium.relError).toBeLessThan(1e-10);
  });
  it('weight, mass and face loads have the right resultants', () => {
    for (const type of [8, 6, 4, 10]) {
      const els = splitHexes(grid(4, 2, 2, 0.08), type), m = buildModel(els, clamp(els), [gravityLoad(v(0, 0, -1), 'G'), facePressure(v(2, 0.5, 1), 1000, { lc: 'P' }), facePressure(v(2, 0.5, 1), 1000, { dir: v(1, 0, -1), projected: true, lc: 'Q' }), combo('C', { G: 1.2, P: 2 })]), r = runAnalysis(m, { kind: 'static' });
      close(modelMass(m), 4 * 2500, 1e-9); close(r.cases[0].equilibrium.applied[2], -4 * 2500 * 9.80665, 1e-9); close(r.cases[1].equilibrium.applied[2], -4000, 1e-9);
      close(r.cases[2].equilibrium.applied[0], 4000 * 0.5, 1e-9); for (const c of r.cases) expect(c.equilibrium.relError).toBeLessThan(1e-9);
      // Superposition holds for the stresses as well.
      for (let i = 0; i < r.cases[3].solidN!.length; i++) expect(Math.abs(r.cases[3].solidN![i] - 1.2 * r.cases[0].solidN![i] - 2 * r.cases[1].solidN![i])).toBeLessThan(1e-3);
    }
  });
  it('a face selection stops at sharp edges and follows a curved surface', () => {
    const els = solidBox(box(1, 1, 1), [3, 3, 3], M), n = (p: V3, a: number) => buildModel(els, [], [facePressure(p, 1, { angle: a })]).loads.length;
    expect(n(v(0.5, 0.5, 1), 30)).toBe(9); expect(n(v(0.5, 0.5, 1), 91)).toBe(54); expect(n(v(0.999, 0.5, 1.2), 30)).toBe(9);
    expect(buildModel(els, [], [facePressure(v(1, 0.5, 0.5), 1)]).loads.every(l => l.t === 'face')).toBe(true);
  });
  it('stresses are not averaged across two materials: two layers strained together', () => {
    const a = material('a', 10e9, 0, 0, 0, 0), b = material('b', 30e9, 0, 0, 0, 0), els = [...solidBox(box(1, 1, 0.5), [2, 2, 1], a), ...solidBox(box(1, 1, 0.5, v(0, 0, 0.5)), [2, 2, 1], b)];
    const r = runAnalysis(buildModel(els, pointsOf(els).filter(p => p.x === 0 || p.x === 1).map(p => support(p, 'ux uy uz', { disp: [1e-4 * p.x, 0, 0, 0, 0, 0] })), []), { kind: 'static' }), s = solidNodalValues(r.model, r.cases[0], 'sxx');
    expect(solidSlots(r.model).count).toBe(36); s.forEach(x => expect(Math.min(Math.abs(x - 1e6), Math.abs(x - 3e6))).toBeLessThan(1e-3));
  });
  it('second order: a column with an axial and a lateral force follows δ = H (tan kL − kL)/(P k)', () => {
    const E = 30e9, m0 = material('c', E, 0, 0, 0, 0), els = solidBox(box(0.3, 0.3, 6), [1, 1, 30], m0), I = 0.3 ** 4 / 12, P = 0.4 * Math.PI ** 2 * E * I / 144, H = 1000, k = Math.sqrt(P / (E * I)), top = v(0.15, 0.15, 6);
    const r = runAnalysis(buildModel(els, pointsOf(els).filter(p => p.z === 0).map(p => support(p, 'ux uy uz')), [facePressure(top, P / 0.09), facePressure(top, H / 0.09, { dir: v(1, 0, 0) })]), { kind: 'second-order' });
    close(u3(r, v(0, 0, 6))[0], H * (Math.tan(k * 6) - k * 6) / (P * k), 0.006);
  });
  it('second order: the reactions of solids and shells balance the loads, and their moment includes P times the deflection', () => {
    // Failed before: the reactions left out the part of the geometric stiffness.
    const L = 6, H = 1000, m0 = material('c', 30e9, 0, 0, 0, 0), els = solidBox(box(0.3, 0.3, L), [1, 1, 30], m0), P = 0.4 * Math.PI ** 2 * 30e9 * 0.3 ** 4 / 12 / (4 * L * L), top = v(0.15, 0.15, L);
    const a = runAnalysis(buildModel(els, pointsOf(els).filter(p => p.z === 0).map(p => support(p, 'ux uy uz')), [facePressure(top, P / 0.09), facePressure(top, H / 0.09, { dir: v(1, 0, 0) })]), { kind: 'second-order' });
    const strip = Array.from({ length: 20 }, (_, i) => shell([v(0, 0, i * 0.3), v(0, 0.3, i * 0.3), v(0, 0.3, i * 0.3 + 0.3), v(0, 0, i * 0.3 + 0.3)], m0, 0.3)), ends = [v(0, 0, L), v(0, 0.3, L)];
    const b = runAnalysis(buildModel(strip, [support(v(0, 0, 0), 'fixed'), support(v(0, 0.3, 0), 'fixed')], ends.map(p => pointLoad(p, v(H / 2, 0, -P / 2)))), { kind: 'second-order' });
    for (const [r, x0] of [[a, 0.15], [b, 0]] as const) {
      const c = r.cases[0], w = u3(r, v(0, 0, L))[0]; close(c.equilibrium.reactions[0], -H, 1e-6); close(c.equilibrium.reactions[2], P, 1e-6);
      let M = 0; for (let n = 0; n < c.u.length / 6; n++) M += -(r.model.nodes[3 * n] - x0) * c.reactions[6 * n + 2] + c.reactions[6 * n + 4]; close(M, -(H * L + P * w), 1e-3); expect(P * w).toBeGreaterThan(0.3 * H * L);
    }
  });
  it('time history of a slow load ends at the static answer, and one mode of a spectrum analysis is a multiple of the mode', () => {
    const els = solidBox(box(2, 0.5, 0.5), [4, 1, 1], M), m = buildModel(els, clamp(els), [facePressure(v(2, 0.25, 0.25), 1e4, { dir: v(0, 0, -1), lc: 'P' })]), st = runAnalysis(m, { kind: 'static' });
    const h = runAnalysis(m, { kind: 'history', input: 'P', record: [[0, 0], [2, 1], [3, 1]], dt: 0.01, frames: 5, damping: 0.05 }); close(u3(h, v(2, 0, 0), h.cases.length - 1)[2], u3(st, v(2, 0, 0))[2], 1e-3);
    const s = runAnalysis(m, { kind: 'spectrum', SDS: 1, SD1: 0.6, modes: 1, direction: 'z', combination: 'SRSS' }); s.cases[0].solidS!.forEach((x, i) => close(x, Math.abs(s.cases[1].solidS![i]) || x, 1e-9));
    const nl = runAnalysis(m, { kind: 'nonlinear', steps: 2 }); close(u3(nl, v(2, 0, 0))[2], u3(st, v(2, 0, 0))[2], 1e-6);
  });
  it('a member that ends on a solid is reported as hinged; continued into a stiff block it is held as a beam over the nodes', () => {
    const hard = material('hard', 30e14, 0, 0, 0, 0), st = material('s', 210e9, 0.3, 0, 0, 0), sec = secRect(0.1, 0.1), a = 0.25, L = 2, P = 1000, EI = 210e9 * sec.Iy;
    const blk = solidBox(box(1, 1, 1), [4, 4, 4], hard), sup = pointsOf(blk).filter(p => p.x === 0).map(p => support(p, 'ux uy uz')), at = (x: number) => v(x, 0.5, 0.5);
    const beam = (x0: number, n: number) => [...(n ? beamChain(at(x0), at(1), n, st, sec, { id: 'B' }) : []), ...beamChain(at(1), at(1 + L), 2, st, sec, { id: 'B' })];
    const go = (n: number) => runAnalysis(buildModel([...blk, ...beam(1 - n * a, n)], [...sup, support(at(1), 'rx')], [pointLoad(at(1 + L), v(0, 0, -P))]), { kind: 'static' });
    expect(() => go(0)).toThrow(/not stable/);
    // Inside the block the member is a beam on supports a apart: the face node turns by M a/(3EI) with one element inside, 7/24 M a/(EI) with two.
    for (const [n, c] of [[1, 1 / 3], [2, 7 / 24]]) { const r = go(n); close(u3(r, at(1 + L))[2], -(P * L ** 3 / (3 * EI) + c * P * L * a / EI * L), 1e-4); expect(r.messages.join()).not.toMatch(/hinged/); }
    const pin = runAnalysis(buildModel([...blk, ...beam(1, 0)], [...sup, support(at(1), 'rx'), support(at(1 + L), 'uy uz')], [pointLoad(at(2), v(0, 0, -P))]), { kind: 'static' }); expect(pin.messages.join()).toMatch(/hinged there/);
  });
  it('a shell that meets a solid along its edge is reported', () => {
    const els: ElementPart[] = [...solidBox(box(1, 1, 1), [1, 1, 1], M), shell([v(1, 0, 1), v(2, 0, 1), v(2, 1, 1), v(1, 1, 1)], M, 0.1)];
    expect(runAnalysis(buildModel(els, [...clamp(els), support(v(2, 0, 1), 'uz'), support(v(2, 1, 1), 'uz')], [gravityLoad()]), { kind: 'static' }).messages.join()).toMatch(/shell is hinged/);
  });
  it('error of the thick cylinder falls with the square of the element size', async () => {
    const { BUILDERS } = await import('../src/verify/builders'), e = [6, 12, 24].map(n => { const b = BUILDERS.solidLame({ a: 3, b: 9, E: 1000, nu: 0.3, p: 1, nr: n, nt: n }); return Math.abs(b.quantities.u(runAnalysis(b.model, b.options)) - 0.0045825); });
    expect(Math.log2(e[0] / e[1])).toBeGreaterThan(1.8); expect(Math.log2(e[1] / e[2])).toBeGreaterThan(1.8);
  });
  it('trapezoidal elements in a slender beam lock: known limit, recorded here', () => {
    // MacNeal and Harder (1985), mesh of six trapezoids: their HEXA(8) gives 0.05 to 0.07 of the exact deflection too.
    const X = (i: number, top: boolean) => i + (i === 0 || i === 6 ? 0 : (i % 2 ? 1 : -1) * (top ? -0.1 : 0.1)), m = material('b', 1e7, 0.3, 0, 0, 0);
    const els = Array.from({ length: 6 }, (_, i) => solid([v(X(i, false), 0, 0), v(X(i + 1, false), 0, 0), v(X(i + 1, false), 0.1, 0), v(X(i, false), 0.1, 0), v(X(i, true), 0, 0.2), v(X(i + 1, true), 0, 0.2), v(X(i + 1, true), 0.1, 0.2), v(X(i, true), 0.1, 0.2)], m));
    const r = runAnalysis(buildModel(els, clamp(els), [facePressure(v(6, 0.05, 0.1), 50, { dir: v(0, 0, 1) })]), { kind: 'static' }), k = u3(r, v(6, 0, 0))[2] / 0.1081;
    expect(k).toBeGreaterThan(0.02); expect(k).toBeLessThan(0.2);
  });
  it('thousands of elements that are all different (their matrices are not all kept) still balance', () => {
    const els = grid(40, 10, 9, 0.02), r = runAnalysis(buildModel(els, clamp(els), [gravityLoad(), tempLoad(10)], 1e-7), { kind: 'static' });
    expect(r.model.solids!.length).toBe(3600); close(r.cases[0].equilibrium.reactions[2], 4 * 2500 * 9.80665, 1e-9); expect(r.cases[0].equilibrium.maxResidual).toBeLessThan(1e-2);
    // Free to expand along its length, the end moves by about αΔT L.
    close(u3(r, v(4, 0.5, 5 / 9))[0], 1e-5 * 10 * 4, 0.05);
  });
  it('results are plain data', () => { const els = solidBox(box(1, 1, 1), [1, 1, 1], M), r = runAnalysis(buildModel(els, clamp(els), [tempLoad(10)]), { kind: 'static' }); expect(structuredClone(r).cases[0].solidN).toEqual(r.cases[0].solidN); });
});

const run = async (g: GB) => { const p = JSON.parse(JSON.stringify(g.p)), e = new Engine(); await e.run(p); const id = (k: string) => (g as any).ids?.[k] ?? k; return { e, p, id }; };
const out = (e: Engine, p: any, type: string, port: number, k = 0) => e.outputs(p.graph.nodes.filter((n: any) => n.type === type)[k].id)[port].allItems() as any[];
const err = (e: Engine, p: any, type: string) => e.status(p.graph.nodes.find((n: any) => n.type === type).id);

describe('solid components', () => {
  it('box, face, support, load, analysis and results work together and survive a saved file', async () => {
    const g = new GB('t', 't');
    g.n('b', 'fe.solid.box', 0, 0, { consts: { Size: v(2, 0.5, 0.5), Nx: 8, Ny: 2, Nz: 2 } }); g.n('f', 'fe.solid.face', 1, 0, { consts: { Point: v(0, 0.25, 0.25) } }); g.n('s', 'fe.support', 2, 0, { consts: { Conditions: 'ux uy uz' } }); g.n('l', 'fe.solid.load', 2, 1, { consts: { Point: v(2, 0.25, 0.25), Pressure: 40, Direction: v(0, 0, -1) } });
    g.n('m', 'fe.assemble', 3, 0); g.n('a', 'fe.static', 4, 0); g.n('r', 'fe.res.solid', 5, 0, { consts: { Quantity: 'sxx' } }); g.n('t', 'fe.res.table', 5, 1, { consts: { Table: 20 } });
    g.w('b', 'f', 'Elements').w('f', 's', 'Point').w('b', 'm', 'Elements').w('s', 'm', 'Supports').w('l', 'm', 'Loads').w('m', 'a', 'Model').w('a', 'r', 'Result').w('a', 't', 'Result');
    const { e, p } = await run(g);
    for (const n of p.graph.nodes) expect(e.status(n.id).state, `${n.type} ${e.status(n.id).messages}`).toBe('ok');
    expect(out(e, p, 'fe.solid.face', 0).length).toBe(9); close(out(e, p, 'fe.solid.face', 2)[0], 0.25, 1e-12);
    // 10 kN over a lever arm of 2 m: σ = M/W = 20/(0.5³/6) = 960 kN/m² = 0.96 MPa at the clamped end (the clamp and the mesh change it a little).
    const mx = out(e, p, 'fe.res.solid', 4)[0]; expect(mx).toBeGreaterThan(0.8); expect(mx).toBeLessThan(1.15);
    expect(out(e, p, 'fe.res.solid', 0).length).toBe(32); expect(out(e, p, 'fe.res.table', 0).length).toBe(33);
  });
  it('extrusion along a vector and an arc, wedges from triangles, and loft give the right volumes', async () => {
    const solve = async (id: string, ins: any) => { const d = registry.get(id)!, ctx: any = { units: 'SI', warn() {}, cancelled: () => false, node: { state: {} } }; return (await d.solve!(d.inputs.map(q => (q.name in ins ? ins[q.name] : q.default)), ctx))[0] as SolidPart[]; };
    const vol = (l: SolidPart[]) => l.reduce((s, e) => s + solidVolume(e.pts.map(arr)), 0), sq = { k: 'mesh', v: [2, 0, 0, 3, 0, 0, 3, 0, 1, 2, 0, 1], f: [[0, 1, 2, 3]] }, tri = { ...sq, f: [[0, 1, 2], [0, 2, 3]] };
    close(vol(await solve('fe.solid.extrude', { Mesh: sq, Direction: v(0, 4, 0), Layers: 3 })), 4, 1e-12);
    const w = await solve('fe.solid.extrude', { Mesh: tri, Direction: v(1, 4, 0), Layers: 3 }); expect(w.every(e => e.pts.length === 6)).toBe(true); close(vol(w), 4, 1e-12);
    // Quarter turn about the Z axis: Pappus gives area x path of the centroid = 1 x 2.5 x π/2; chords make it a little smaller.
    const N = 40, arc = { k: 'polyline', closed: false, pts: Array.from({ length: 401 }, (_, i) => v(2.5 * Math.cos(Math.PI / 2 * i / 400), 2.5 * Math.sin(Math.PI / 2 * i / 400), 0.5)) }, ring = await solve('fe.solid.extrude', { Mesh: sq, Path: arc, Layers: N });
    close(vol(ring), 2.5 * Math.PI / 2, 2e-3); expect(buildModel(ring, [], []).warnings).toEqual([]);
    const last = ring.flatMap(e => e.pts); expect(Math.min(...last.map(q => Math.hypot(q.x, q.y - 2)))).toBeLessThan(0.02);
    close(vol(await solve('fe.solid.loft', { Start: { k: 'mesh', v: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], f: [[0, 1, 2, 3]] }, End: { k: 'mesh', v: [0, 0, 3, 2, 0, 3, 2, 2, 3, 0, 2, 3], f: [[0, 1, 2, 3]] }, Layers: 1 })), 7, 1e-12);
    await expect((async () => solve('fe.solid.loft', { Start: sq, End: tri }))()).rejects.toThrow(/same faces/);
    await expect((async () => solve('fe.solid.box', { Nx: 100, Ny: 100, Nz: 100 }))()).rejects.toThrow(/too many/);
    await expect((async () => solve('fe.solid', { Points: [v(), v(1, 0, 0)] }))()).rejects.toThrow(/multiple of 8/);
  });
  it('unknown quantities, and models without solids, get a clear message', async () => {
    const g = new GB('t', 't'); g.n('b', 'fe.solid.box', 0, 0); g.n('f', 'fe.solid.face', 1, 0, { consts: { Point: v(0.5, 0.5, 0) } }); g.n('s', 'fe.support', 2, 0); g.n('m', 'fe.assemble', 3, 0); g.n('a', 'fe.static', 4, 0); g.n('r', 'fe.res.solid', 5, 0, { consts: { Quantity: 'Nx' } }); g.w('b', 'f', 0).w('f', 's', 0).w('b', 'm', 0).w('s', 'm', 1).w('m', 'a', 0).w('a', 'r', 0);
    const { e, p } = await run(g); expect(err(e, p, 'fe.res.solid').messages.join()).toMatch(/Quantity must be one of/);
  });
});
