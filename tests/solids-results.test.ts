import { describe, it, expect } from 'vitest';
import { runAnalysis, ModelError } from '../src/fe/analysis';
import { material } from '../src/fe/model';
import { gravityLoad, tempLoad, support, pointLoad } from '../src/fe/parts';
import { solidError, solidPeak, innerEdges, cutSolids, SolidFinder } from '../src/fe/solid-post';
import { solidNodalValues } from '../src/fe/solid';
import { areaOf, pickFaces, spread } from '../src/fe/faces';
import { outerFacesOf } from '../src/fe/solid';
import * as ms from '../src/geom/mesh';
import { v } from '../src/geom/vec';
import { box, cylinder, cut, join, keep, quarterRing, mesh, steel, solids, build, run, hold, symmetric, pressure, force, plane, patch, value, near, points } from './solids-kit';

/** Order of convergence from two errors at sizes h and h/r. */
const order = (e1: number, e2: number, r: number) => Math.log(e1 / e2) / Math.log(r);

describe('meshed solids against exact solutions', () => {
  it('a linear displacement field is reproduced (patch test): exactly with straight edges, to a few parts in 100,000 with curved ones, whose integration is not exact', async () => {
    // u = A x on the whole skin; the stresses are then C A everywhere.
    for (const bend of [false, true]) { const b = bend ? await cut(box(0, 0, 0, 0.2, 0.2, 0.2), cylinder(0.1, 0.1, -0.1, 0.05, 0.5)) : await cut(box(0, 0, 0, 0.2, 0.2, 0.2), box(0.05, 0.05, -0.1, 0.1, 0.1, 0.5)), els = solids(mesh(b, 0.06), steel()), A = [[1, 0.5, 0.2], [0.5, -0.4, 0.3], [0.2, 0.3, 0.6]].map(r => r.map(x => x * 1e-4)), skin = new Set<number>();
    const m0 = build(els, [], []); for (const f of outerFacesOf(m0)) for (const n of f.n) skin.add(n);
    const X = (n: number) => [m0.nodes[3 * n], m0.nodes[3 * n + 1], m0.nodes[3 * n + 2]], u = (p: number[]) => A.map(r => r[0] * p[0] + r[1] * p[1] + r[2] * p[2]);
    const r = run(build(els, [...skin].map(n => support(v(...X(n) as [number, number, number]), 'ux uy uz', { disp: [...u(X(n)), 0, 0, 0] })), [])), E = 210e9, nu = 0.3, la = E * nu / (1.3 * 0.4), mu = E / 2.6, tr = A[0][0] + A[1][1] + A[2][2], s = [la * tr + 2 * mu * A[0][0], la * tr + 2 * mu * A[1][1], la * tr + 2 * mu * A[2][2], 2 * mu * A[0][1], 2 * mu * A[1][2], 2 * mu * A[2][0]];
    let e = 0; for (let i = 0; i < r.cases[0].solidN!.length; i++) e = Math.max(e, Math.abs(r.cases[0].solidN![i] - s[i % 6])); expect(e / s[0]).toBeLessThan(bend ? 5e-5 : 1e-8); }
  });
  it('thick pipe under inner pressure (Lamé 1833), plane strain: displacement and stresses, and how fast the error falls', () => {
    const a = 0.1, b = 0.2, p = 50e6, E = 210e9, nu = 0.3, err: number[][] = [], K = p * a * a / (b * b - a * a), ur = (r: number) => (1 + nu) / E * K * ((1 - 2 * nu) * r + b * b / r), th = (r: number) => K * (1 + b * b / r / r), rr = (r: number) => K * (1 - b * b / r / r);
    for (const h of [0.05, 0.025]) {
      const t = h, els = solids(mesh(quarterRing(a, b, t, 384), h, { through: 1, around: 40 }), steel()), r = run(build(els, hold(els, q => symmetric(q, t)), [pressure(patch([a * Math.SQRT1_2, a * Math.SQRT1_2, t / 2]), p)]));
      const c = Math.SQRT1_2, d = (R: number) => Math.hypot(value(r, [R * c, R * c, t / 2], 'ux'), value(r, [R * c, R * c, t / 2], 'uy')); let se = 0; for (const R of [0.105, 0.12, 0.14, 0.17]) { const x = value(r, [R * c, R * c, t / 2], 'sxx') + value(r, [R * c, R * c, t / 2], 'syy'), y = value(r, [R * c, R * c, t / 2], 'sxy'); se = Math.max(se, Math.abs(x - th(R) - rr(R)) / th(a), Math.abs(2 * y - (rr(R) - th(R))) / th(a)); }
      err.push([Math.abs(d(a) / ur(a) - 1), se]); if (h === 0.025) { expect(Math.abs(d(a) / ur(a) - 1)).toBeLessThan(1e-3); expect(Math.abs(d(b) / ur(b) - 1)).toBeLessThan(1e-3); expect(se).toBeLessThan(0.01); }
    }
    expect(err[1][0]).toBeLessThan(err[0][0]); expect(order(err[0][1], err[1][1], 2)).toBeGreaterThan(0.8);
  });
  it('hollow ball under inner pressure: ring stress p a³/(b³ − a³) (1 + b³/2r³)', async () => {
    const a = 0.05, b = 0.1, p = 20e6, ball = (r: number) => ms.meshSphere(v(), r, 192, 96), body = await keep(await cut(ball(b), ball(a)), box(0, 0, 0, 1, 1, 1)), els = solids(mesh(body, 0.011), steel()), r = run(build(els, hold(els, q => symmetric(q)), [pressure(patch([a * 0.577, a * 0.577, a * 0.577]), p)]));
    const th = (q: number) => p * a ** 3 / (b ** 3 - a ** 3) * (1 + b ** 3 / 2 / q ** 3); for (const q of [0.0505, 0.06, 0.075, 0.095]) expect(Math.abs(value(r, [q, 0.0003, 0.0003], 'syy') / th(q) - 1)).toBeLessThan(0.03);
    const u = (q: number) => p * a ** 3 * q / (210e9 * (b ** 3 - a ** 3)) * (0.4 + 1.3 * b ** 3 / 2 / q ** 3); expect(Math.abs(value(r, [0.0995, 0.0002, 0.0002], 'ux') / u(0.0995) - 1)).toBeLessThan(2e-3);
  });
  it('round hole in a wide plate in tension: three times the stress (Kirsch 1898; 3.03 for d/W = 0.1, Heywood), and −1 times at the top', async () => {
    const a = 0.01, W = 0.1, t = 0.004, body = await cut(box(0, 0, 0, 2 * W, W, t), cylinder(0, 0, -0.1, a, 1, 192)), els = solids(mesh(body, 0.012, { around: 32, through: 1 }), steel()), r = run(build(els, hold(els, q => symmetric(q, t)), [pressure(plane([2 * W, 0, 0], [1, 0, 0]), -100e6)])), K = (2 + 0.9 ** 3) / 0.9;
    expect(Math.abs(value(r, [0, a * 1.0005, t / 2], 'sxx') / 100e6 / K - 1)).toBeLessThan(0.02); expect(Math.abs(value(r, [a * 1.0005, 0, t / 2], 'syy') / 100e6 + 1)).toBeLessThan(0.08);
    // Along the line across the hole: s (1 + a²/2r² + 3a⁴/2r⁴), within the finite width.
    expect(Math.abs(value(r, [0, 2 * a, t / 2], 'sxx') / 100e6 / (1 + 1 / 8 + 3 / 32) - 1)).toBeLessThan(0.03);
  });
  it('round hollow in a large body in tension: (27 − 15ν)/(2(7 − 5ν)) at its equator (Goodier 1933)', async () => {
    const a = 0.01, L = 0.08, body = await cut(box(0, 0, 0, L, L, L), ms.meshSphere(v(), a, 128, 64)), els = solids(mesh(body, 0.02, { around: 28 }), steel()), r = run(build(els, hold(els, q => symmetric(q)), [pressure(plane([0, 0, L], [0, 0, 1]), -1e6)])), K = (27 - 4.5) / (2 * 5.5);
    expect(Math.abs(solidNodalValues(r.model, r.cases[0], 'szz').reduce((m, x) => Math.max(m, x), 0) / 1e6 / K - 1)).toBeLessThan(0.03);
  });
  it('twist of a square bar: angle T L / (0.1406 a⁴ G) and largest shear T / (0.208 a³) (Saint-Venant)', () => {
    const a = 0.1, L = 0.6, T = 10e3, G = 210e9 / 2.6, b = box(-a / 2, -a / 2, 0, a, a, L), els = solids(mesh(b, 0.03), steel()), r = run(build(els, hold(els, p => (near(p.z, 0) ? (near(Math.abs(p.x), a / 2) && near(Math.abs(p.y), a / 2) ? 'ux uy uz' : 'ux uy') : '')), [force(plane([0, 0, L], [0, 0, 1]), v(), v(0, 0, T))]));
    const turn = (z: number) => value(r, [0.03, 0, z], 'uy') / 0.03, rate = (turn(0.45) - turn(0.15)) / 0.3; expect(Math.abs(rate / (T / (0.1406 * a ** 4 * G)) - 1)).toBeLessThan(0.01);
    // The four corners do not warp, so they can be held along the bar.
    expect(Math.abs(Math.abs(value(r, [0.04999, 0, 0.3], 'syz')) / (T / (0.208 * a ** 3)) - 1)).toBeLessThan(0.03);
  });
  it('own weight and temperature on a meshed body: exact for a hanging bar without side strain, and free expansion without stress', () => {
    const M = material('m', 30e9, 0, 2500, 30e6, 1e-5), els = solids(mesh(box(0, 0, 0, 0.2, 0.2, 1), 0.1), M), top = hold(els, p => (near(p.z, 1) ? 'ux uy uz' : '')), r = run(build(els, top, [gravityLoad()])), q = 2500 * 9.80665;
    expect(value(r, [0.1, 0.1, 0], 'uz') / (-q / 2 / 30e9)).toBeCloseTo(1, 6); expect(Math.abs(value(r, [0.1, 0.1, 0.5], 'szz') / (q * 0.5) - 1)).toBeLessThan(1e-6);
    const el2 = solids(mesh(box(0, 0, 0, 0.2, 0.2, 0.2), 0.1), steel()), f = run(build(el2, hold(el2, p => symmetric(p)), [tempLoad(50)])); expect(value(f, [0.2, 0.2, 0.2], 'ux')).toBeCloseTo(1.2e-5 * 50 * 0.2, 12); expect(solidPeak(f.model, f.cases[0], 'vonMises').value).toBeLessThan(1);
  });
  it('natural frequencies of a bar fixed at one end: c/4L along it (exact without side strain), and bending by Timoshenko; and its buckling load', () => {
    const E = 210e9, rho = 7850, L = 1, a = 0.1, M = steel(0), els = solids(mesh(box(0, 0, 0, a, 1.2 * a, L), 0.08), M), sup = hold(els, p => (near(p.z, 0) ? 'ux uy uz' : '')), modes = runAnalysis(build(els, sup, []), { kind: 'modal', modes: 6 }).modes.map(m => m.value), axial = Math.sqrt(E / rho) / 4 / L;
    expect(Math.min(...modes.map(f => Math.abs(f / axial - 1)))).toBeLessThan(1e-3);
    // First bending mode, against the root of Timoshenko's equations.
    const I = 1.2 * a * a ** 3 / 12, A = 1.2 * a * a, f1 = timoshenko(E, E / 2, rho, A, I, 5 / 6, L); expect(Math.abs(modes[0] / f1 - 1)).toBeLessThan(5e-3);
    const P = 1e6, c = runAnalysis(build(els, sup, [pressure(plane([0, 0, L], [0, 0, 1]), P / A)]), { kind: 'buckling', modes: 1 }).modes[0].value * P, Pe = Math.PI ** 2 * E * I / 4; expect(Math.abs(c / (Pe / (1 + Pe / (5 / 6 * E / 2 * A))) - 1)).toBeLessThan(5e-3);
  });
});
/** First natural frequency of a cantilever by Timoshenko's equations, from the transfer matrix over the length (zero of the end condition, by bisection). */
function timoshenko(E: number, G: number, rho: number, A: number, I: number, k: number, L: number): number {
  const end = (w: number) => { const n = 400, h = L / n; // state (v, φ, M, V) integrated by Runge–Kutta for the two unknown starts
    const go = (y: number[]) => { const f = ([x, p, m, q]: number[]) => [p + q / (k * G * A), m / (E * I), -q - rho * I * w * w * p, -rho * A * w * w * x]; for (let i = 0; i < n; i++) { const k1 = f(y), k2 = f(y.map((x, j) => x + h / 2 * k1[j])), k3 = f(y.map((x, j) => x + h / 2 * k2[j])), k4 = f(y.map((x, j) => x + h * k3[j])); y = y.map((x, j) => x + h / 6 * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j])); } return y; }, a = go([0, 0, 1, 0]), b = go([0, 0, 0, 1]); return a[2] * b[3] - a[3] * b[2]; };
  let lo = 1, hi = 1; const s = Math.sign(end(lo)); while (Math.sign(end(hi)) === s) { lo = hi; hi *= 1.05; } for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (Math.sign(end(m)) === s) lo = m; else hi = m; } return lo / 2 / Math.PI;
}

describe('faces, loads and results of solids', () => {
  const plate = async () => cut(box(0, 0, 0, 0.3, 0.2, 0.02), cylinder(0.15, 0.1, -0.05, 0.03, 0.2));
  it('faces are picked by a point, a plane, a direction and a box, alone and together', async () => {
    const m = build(solids(mesh(await plate(), 0.03), steel()), [], []), F = outerFacesOf(m), A = (r: Parameters<typeof pickFaces>[2]) => areaOf(m.nodes, pickFaces(m.nodes, F, r)).area, c = 96 * Math.sin(Math.PI / 96) / Math.PI, hole = 2 * Math.PI * 0.03 * 0.02 * c, top = 0.06 - 96 * Math.sin(2 * Math.PI / 96) / 2 * 0.0009;
    expect(A({ plane: { o: [0, 0, 0.02], n: [0, 0, 2] } })).toBeCloseTo(top, 5); expect(Math.abs(A({ patch: { p: [0.15, 0.13, 0.01], angle: 30 } }) / hole - 1)).toBeLessThan(2e-3); expect(A({ normal: { n: [1, 0, 0], angle: 1 }, plane: { o: [0.3, 0, 0], n: [1, 0, 0] } })).toBeCloseTo(0.004, 10);
    expect(A({ normal: { n: [0, 0, 1], angle: 5 } })).toBeCloseTo(top, 5); expect(A({ box: { lo: [-1, -1, -1], hi: [0.001, 1, 1] } })).toBeCloseTo(0.004, 10); expect(pickFaces(m.nodes, F, { plane: { o: [0, 0, 5], n: [0, 0, 1] } }).length).toBe(0); expect(Math.abs(A({}) / (2 * top + hole + 0.02) - 1)).toBeLessThan(1e-3);
  });
  it('a force far from a face gives nodal forces with exactly its force and moment, on flat and on curved faces', async () => {
    const m = build(solids(mesh(await plate(), 0.03), steel()), [], []), F = outerFacesOf(m);
    for (const r of [{ plane: { o: [0.3, 0, 0], n: [1, 0, 0] } }, { patch: { p: [0.15, 0.13, 0.01], angle: 30 } }]) { const f = [1, -2, 3], M = [0.1, 0.2, -0.3], p = [1, 2, -1], q = spread(m.nodes, pickFaces(m.nodes, F, r), f, M, p), S = [0, 0, 0], T = [0, 0, 0]; for (const { node, f: g } of q) { const x = [0, 1, 2].map(d => m.nodes[3 * node + d] - p[d]); for (let d = 0; d < 3; d++) S[d] += g[d]; T[0] += x[1] * g[2] - x[2] * g[1]; T[1] += x[2] * g[0] - x[0] * g[2]; T[2] += x[0] * g[1] - x[1] * g[0]; } S.forEach((x, d) => expect(x).toBeCloseTo(f[d], 10)); T.forEach((x, d) => expect(x).toBeCloseTo(M[d], 8)); }
  });
  it('the reactions balance the load, and the estimated error falls as the elements get smaller', async () => {
    const e: number[] = []; for (const h of [0.05, 0.025]) { const els = solids(mesh(await plate(), h, { around: h === 0.05 ? 12 : 24 }), steel()), r = run(build(els, hold(els, p => (near(p.x, 0) ? 'ux uy uz' : '')), [force(plane([0.3, 0, 0], [1, 0, 0]), v(1e5, 0, -2e3))])); expect(r.cases[0].equilibrium.relError).toBeLessThan(1e-9); expect(r.cases[0].equilibrium.reactions[0]).toBeCloseTo(-1e5, 2); e.push(solidError(r.model, r.cases[0]).total); }
    expect(e[1]).toBeLessThan(0.75 * e[0]); expect(e[0]).toBeLessThan(0.3); expect(e[1]).toBeGreaterThan(0.005);
  });
  it('the estimated error is near the true one for the thick pipe', () => {
    const a = 0.1, b = 0.2, t = 0.03, p = 50e6, E = 210e9, nu = 0.3, els = solids(mesh(quarterRing(a, b, t), 0.05, { through: 1, around: 12 }), steel()), r = run(build(els, hold(els, q => symmetric(q, t)), [pressure(patch([a * Math.SQRT1_2, a * Math.SQRT1_2, t / 2]), p)])), est = solidError(r.model, r.cases[0]);
    // Energy error from the work of the pressure: |e|² = |u|² − |uh|².
    const K = p * a * a / (b * b - a * a), ua = (1 + nu) / E * K * ((1 - 2 * nu) * a + b * b / a), W = p * ua * Math.PI / 2 * a * t, true2 = 1 - 2 * est.energy / (W); expect(true2).toBeGreaterThan(0); expect(est.total / Math.sqrt(true2)).toBeGreaterThan(0.5); expect(est.total / Math.sqrt(true2)).toBeLessThan(2);
  });
  it('a sharp inner corner is found, and the largest stress there is doubted; at a hole it is not', async () => {
    const L = await join(box(0, 0, 0, 0.02, 0.1, 0.25), box(0, 0, 0, 0.15, 0.1, 0.02)), els = solids(mesh(L, 0.02, { through: 1, local: [{ p: [0.02, 0.05, 0.02], h: 0.004, r: 0.01 }] }), steel()), r = run(build(els, hold(els, p => (p.z > 0.2499 ? 'ux uy uz' : '')), [force(plane([0.15, 0, 0], [1, 0, 0]), v(0, 0, -1e3))])), ed = innerEdges(r.model); expect(ed.length).toBeGreaterThan(3); for (const [a] of ed) { expect(r.model.nodes[3 * a]).toBeCloseTo(0.02, 9); expect(r.model.nodes[3 * a + 2]).toBeCloseTo(0.02, 9); }
    expect(solidPeak(r.model, r.cases[0], 'vonMises').doubt).toMatch(/inner corner/);
    const e2 = solids(mesh(await plate(), 0.03), steel()), q = run(build(e2, hold(e2, p => (near(p.x, 0) ? 'ux' : '') + (near(p.x, 0) && near(p.y, 0) ? ' uy uz' : near(p.x, 0) && near(p.y, 0.2) ? ' uz' : '')), [pressure(plane([0.3, 0, 0], [1, 0, 0]), -1e6)])), pk = solidPeak(q.model, q.cases[0], 's1'); expect(pk.doubt).toBe(''); expect(Math.hypot(pk.place[0] - 0.15, pk.place[1] - 0.1)).toBeCloseTo(0.03, 3); expect(innerEdges(q.model).length).toBe(0);
  });
  it('a cut through the body has the area of the section, and values that are linear in the body', async () => {
    const els = solids(mesh(await plate(), 0.03), steel()), m = build(els, [], []), slots = solidNodalValues(m, { u: Float64Array.from({ length: 2 * m.nodes.length }, (_, i) => (i % 6 < 3 ? m.nodes[3 * Math.floor(i / 6) + i % 6] : 0)) }, 'uy'), c = cutSolids(m, m.nodes, [1, 0, 0], 0.15, slots); let A = 0;
    for (let i = 0; i < c.xyz.length; i += 9) { const q = Array.from(c.xyz.subarray(i, i + 9)), u = [q[3] - q[0], q[4] - q[1], q[5] - q[2]], w = [q[6] - q[0], q[7] - q[1], q[8] - q[2]], n = u[1] * w[2] - u[2] * w[1]; A += n / 2; expect(n).toBeGreaterThanOrEqual(-1e-12); } expect(A).toBeCloseTo(0.02 * 0.14, 5); for (let i = 0; i < c.val.length; i++) expect(Math.abs(c.val[i] - c.xyz[3 * i + 1])).toBeLessThan(1e-6);
  });
  it('points are found in elements of every kind, and not outside the body', async () => { const m = build(solids(mesh(await plate(), 0.03), steel()), [], []), f = new SolidFinder(m); for (const p of [[0.01, 0.01, 0.01], [0.299, 0.199, 0.019], [0.15, 0.1302, 0.01]]) { const h = f.find(p)!; const x = [0, 0, 0]; h.N.forEach((w, a) => { for (let d = 0; d < 3; d++) x[d] += w * m.nodes[3 * m.solids![h.e].n[a] + d]; }); x.forEach((q, d) => expect(q).toBeCloseTo(p[d], 9)); } expect(f.find([0.15, 0.1, 0.01])).toBeNull(); });
  it('small elements are not joined by the merge tolerance, and a body without supports is refused', () => {
    const els = solids(mesh(box(0, 0, 0, 0.01, 0.01, 0.01), 0.002), steel()), m = build(els, hold(els, p => (near(p.z, 0) ? 'ux uy uz' : '')), [pressure(plane([0, 0, 0.01], [0, 0, 1]), 1e6)], 1e-3); expect(m.nodes.length / 3).toBe(points(els).length); expect(run(m).cases[0].equilibrium.relError).toBeLessThan(1e-9);
    expect(() => run(build(els, [support(v(0, 0, 0), 'ux uy uz')], [pressure(plane([0, 0, 0.01], [0, 0, 1]), 1e6)]))).toThrow(ModelError);
  });
  it('solution by iteration gives the numbers of the factorization, finds loose bodies, and works for modes', async () => {
    const els = solids(mesh(await plate(), 0.03, { through: 1, around: 12 }), steel()), m = build(els, hold(els, p => (near(p.x, 0) ? 'ux uy uz' : '')), [force(plane([0.3, 0, 0], [1, 0, 0]), v(1e5, 0, -2e3)), { ...gravityLoad(), lc: 'G' }]), a = run({ ...m, solver: { method: 'direct' } }), b = run({ ...m, solver: { method: 'iterative' } }); expect(b.stats.kernel).toMatch(/iterative/); expect(b.notes.join()).toMatch(/Solved by iteration.*largest unbalanced force/);
    for (const c of [0, 1]) { let e = 0, x = 0; a.cases[c].u.forEach((q, i) => { e = Math.max(e, Math.abs(q - b.cases[c].u[i])); x = Math.max(x, Math.abs(q)); }); expect(e / x).toBeLessThan(1e-8); expect(b.cases[c].equilibrium.relError).toBeLessThan(1e-8); }
    const f = (s: 'direct' | 'iterative') => runAnalysis({ ...m, solver: { method: s } }, { kind: 'modal', modes: 3 }).modes.map(q => q.value), fa = f('direct'), fb = f('iterative'); fa.forEach((q, i) => expect(fb[i] / q).toBeCloseTo(1, 7));
    expect(() => run({ ...build(els, [support(v(0, 0, 0), 'ux uy uz')], [gravityLoad()]), solver: { method: 'iterative' } })).toThrow(/not stable/);
  });
  it('point loads on a mesh still work with the ordinary components', () => { const els = solids(mesh(box(0, 0, 0, 0.1, 0.1, 0.1), 0.05), steel()), r = run(build(els, hold(els, p => (near(p.z, 0) ? 'ux uy uz' : '')), [pointLoad(v(0, 0, 0.1), v(0, 0, -1e3))])); expect(r.cases[0].equilibrium.reactions[2]).toBeCloseTo(1e3, 6); expect(solidPeak(r.model, r.cases[0], 'vonMises').doubt).toMatch(/point load/); });
});
