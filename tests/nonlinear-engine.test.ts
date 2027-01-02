import { describe, it, expect } from 'vitest';
import { v, V3 } from '../src/geom/vec';
import { material, secI, secRect, buildModel, FiberSection, LinkLaw, ElementPart, FEModel, G_STANDARD } from '../src/fe/model';
import { beam, beamChain, support, pointLoad, lineLoad, tempLoad, gravityLoad, pointMass, link, diaphragm, massSource, spring, combo } from '../src/fe/parts';
import { runAnalysis, solveNonlinear } from '../src/fe/analysis';
import { outlineFibers, rectFibers, steelLaw } from '../src/fe/fiber';
import { memberForces, nearestNode } from '../src/fe/post';
import type { NLOptions } from '../src/fe/nonlinear';
import type { FEResult } from '../src/fe/system';

const g = G_STANDARD, mat = material('Steel', 200e9, 0.3, 7850, 345e6, 1.2e-5), col = secI(0.3, 0.3, 0.012, 0.02), bm = secI(0.4, 0.2, 0.009, 0.015);
const fib = (s = col, b = 0.01, gmp = false, nip = 5, elastic = false): FiberSection => ({ name: s.name, fibers: outlineFibers(s, 6), mats: [elastic ? { t: 'elastic', E: 200e9 } : steelLaw(200e9, 345e6, b, gmp)], nip });
const withFiber = (els: ElementPart[], f: (s: any) => FiberSection) => els.map(e => (e.kind === 'beam' && e.type === 'beam' ? { ...e, fiber: f(e.sec) } : e));
const stat = (m: FEModel, nl: NLOptions) => runAnalysis(m, { kind: 'nl-static', nl }), hist = (m: FEModel, nl: NLOptions) => runAnalysis(m, { kind: 'nl-history', nl });
const last = <T>(x: T[]): T => x[x.length - 1], diff = (a: ArrayLike<number>, b: ArrayLike<number>) => { let d = 0, m = 0; for (let i = 0; i < a.length; i++) { d = Math.max(d, Math.abs(a[i] - b[i])); m = Math.max(m, Math.abs(b[i])); } return d / m; };
const wave = (A: number, T: number, D: number, dt = 0.01): number[][] => Array.from({ length: Math.round(D / dt) + 1 }, (_, i) => { const t = i * dt; return [t, A * Math.sin(2 * Math.PI * t / T) * Math.sin(Math.PI * t / D) ** 2]; });

/** One-bay space frame, `n` storeys, with floors; turned in plan by `a`. */
function tower(n: number, opt: { fiber?: (s: any) => FiberSection; a?: number; floors?: boolean; isolated?: boolean; dampers?: boolean } = {}) {
  const H = 3.5, B = 5, C = 4, a = opt.a ?? 0, R = (x: number, y: number, z: number): V3 => v(x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), z), els: ElementPart[] = [], sup: any[] = [], pts = [[0, 0], [B, 0], [B, C], [0, C]];
  const z0 = opt.isolated ? 0.3 : 0, lev = (k: number) => z0 + k * H, dir = R(0, 1, 0), bw: LinkLaw = { t: 'boucwen', k: 4e6, fy: 1.2e4, r: 0.1, exp: 2 };
  pts.forEach(([x, y], i) => {
    const [x2, y2] = pts[(i + 1) % 4];
    if (opt.isolated) { els.push(link(R(x, y, 0), R(x, y, z0), [{ t: 'linear', k: 1e9, c: 0 }, bw, bw], { id: 'iso', ref: R(-1, 0, 0) })); els.push(beam(R(x, y, z0), R(x2, y2, z0), mat, bm, { id: 'beam' })); }
    sup.push(support(R(x, y, 0), 'fixed'));
    for (let k = 0; k < n; k++) { els.push(beam(R(x, y, lev(k)), R(x, y, lev(k + 1)), mat, col, { id: 'column', ref: dir })); els.push(beam(R(x, y, lev(k + 1)), R(x2, y2, lev(k + 1)), mat, bm, { id: 'beam' })); }
  });
  if (opt.dampers) for (let k = 0; k < n; k++) els.push(link(R(0, 0, lev(k)), R(B, 0, lev(k + 1)), [{ t: 'damper', k: 5e7, c: 2e5, alpha: 0.4 }], { id: 'damper' }));
  if (opt.floors) for (let k = opt.isolated ? 0 : 1; k <= n; k++) sup.push(diaphragm(lev(k)));
  const m = buildModel(opt.fiber ? withFiber(els, opt.fiber) : els, sup, [lineLoad(v(0, 0, -2e4), v(0, 0, -2e4), { ids: ['beam'], lc: 'D' }), massSource({ D: 1 })]);
  return { m, top: nearestNode(m, R(B, C, lev(n))), R };
}

describe('limits: the nonlinear engine equals the linear analyses when nothing yields', () => {
  const frame = (fiber: boolean, shear: boolean, plain = false) => {
    const els = [...beamChain(v(), v(0, 0, 4), 2, mat, col, { id: 'c1', shear }), ...beamChain(v(6, 1, 0), v(6, 1, 4), 1, mat, col, { id: 'c2', shear }), ...beamChain(v(0, 0, 4), v(6, 1, 4), 2, mat, bm, { id: 'b', relStart: 'pin', offA: v(0.2, 0, 0), shear }), spring(v(6, 1, 4), v(6, 4, 4), [1e5, 2e6, 1e5])];
    return buildModel(fiber ? withFiber(els, s => fib(s, 0, false, 5, true)) : els, [support(v()), support(v(6, 1, 0), 'fixed', plain ? {} : { disp: [0, 0, -0.01, 0, 0, 0] }), support(v(6, 4, 4))], [pointLoad(v(0, 0, 4), v(1e4, 5e3, 0), v(), 'W'), lineLoad(v(0, 1000, -5000), v(0, 0, -9000), { ids: ['b'], lc: 'W' }), gravityLoad(v(0, 0, -1), 'W'), tempLoad(30, 5, 20, ['b'], 'W')]);
  };
  for (const shear of [false, true]) it(`static: releases, offsets, settlement, temperature, varying loads${shear ? ', shear deformation' : ''}`, () => {
    const a = runAnalysis(frame(false, shear), { kind: 'static' }).cases[0];
    for (const fiber of [false, true]) {
      const m = frame(fiber, shear), c = last(stat(m, { geometry: 'linear', pattern: 'W', control: 'load', protocol: [1], step: 0.5, node: nearestNode(m, v(0, 0, 4)) }).cases);
      expect(diff(c.u, a.u)).toBeLessThan(1e-10); expect(diff(c.reactions, a.reactions)).toBeLessThan(1e-9); expect(c.equilibrium.relError).toBeLessThan(1e-10); expect(diff(c.springF!, a.springF!)).toBeLessThan(1e-9);
      for (let e = 0; e < m.beams.length; e++) for (const x of [0, 0.8]) expect(diff(memberForces(m, c, e, x), memberForces(m, a, e, x)), `element ${e}`).toBeLessThan(1e-8);
    }
  });
  it('static with P-Δ: elastic members equal the second-order analysis', () => {
    const els = [...beamChain(v(), v(0, 0, 5), 3, mat, col), ...beamChain(v(6, 0, 0), v(6, 0, 5), 3, mat, col), ...beamChain(v(0, 0, 5), v(6, 0, 5), 2, mat, bm)];
    const m = buildModel(els, [support(v()), support(v(6, 0, 0))], [pointLoad(v(0, 0, 5), v(3e4, 1e4, -7e5), v(), 'A'), pointLoad(v(6, 0, 5), v(0, 0, -7e5), v(), 'A')]);
    const a = runAnalysis(m, { kind: 'second-order', asDrawn: true, loadSet: 'A', tol: 1e-12 }).cases[0], c = last(stat(m, { geometry: 'pdelta', pattern: 'A', control: 'load', protocol: [1], step: 0.25, node: nearestNode(m, v(0, 0, 5)), tol: 1e-11 }).cases);
    expect(diff(c.u, a.u)).toBeLessThan(1e-8); expect(diff(c.reactions, a.reactions)).toBeLessThan(1e-8); expect(diff(c.beamQ, a.beamQ)).toBeLessThan(1e-7);
  });
  for (const consistentMass of [false, true]) it(`time history with floors, mass source and Rayleigh damping, ${consistentMass ? 'consistent' : 'lumped'} mass`, () => {
    const rec = wave(0.3, 0.5, 3), { m, top } = tower(2, { floors: true }), a = runAnalysis(m, { kind: 'history', record: rec, monitor: { node: top, dof: 0 }, consistentMass }).history!;
    for (const fiber of [undefined, (s: any) => fib(s, 0, false, 4, true)]) {
      const r = hist(tower(2, { floors: true, fiber }).m, { geometry: 'linear', ground: [rec, null, null], monitors: [top], consistentMass }), b = r.history!;
      expect(b.damping.a1).toBeCloseTo(a.damping.a1, 9); expect(diff(b.monitor, a.monitor)).toBeLessThan(1e-8); expect(diff(b.baseShear, a.baseShear)).toBeLessThan(1e-8); expect(r.nl!.energyError).toBeLessThan(1e-9);
    }
  });
  it('a load set with a first value starts from the same static state as the linear history', () => {
    const { m, top } = tower(1), m2 = { ...m, loads: [...m.loads, { lc: 1, t: 'node' as const, node: top, f: [1e4, 0, 0, 0, 0, 0] }], cases: ['D', 'P'], massSource: { factors: [1, 0], self: true } }, rec = [[0, 1], [0.1, 1], [0.2, 0], [1, 0]];
    const a = runAnalysis(m2, { kind: 'history', record: rec, input: 'P', dt: 0.01, monitor: { node: top, dof: 0 }, consistentMass: false }).history!, b = hist(m2, { geometry: 'linear', input: 'P', record: rec, dt: 0.01, monitors: [top] }).history!;
    expect(diff(b.monitor, a.monitor)).toBeLessThan(1e-8);
  });
});

describe('large displacements', () => {
  const L = 3, sec = secRect(0.05, 0.02), P = 3 * 200e9 * sec.Iy / (L * L), n = 8;
  const canti = (fiber: boolean) => buildModel(fiber ? withFiber(beamChain(v(), v(L, 0, 0), n, mat, sec), s => ({ ...fib(s, 0, false, 3, true), fibers: outlineFibers(s, 4) })) : beamChain(v(), v(L, 0, 0), n, mat, sec), [support(v())], [pointLoad(v(L, 0, 0), v(0, 0.2 * P, -P), v(), 'P')]);
  it('elastic cantilever: equal to the existing co-rotational analysis, also with (elastic) fiber sections', () => {
    const ref = solveNonlinear(canti(false), { kind: 'nonlinear', steps: 40, tol: 1e-7, asDrawn: true }), a = ref.cases[0].u; expect(ref.messages).toEqual([]);
    for (const f of [false, true]) { const m = canti(f), r = stat(m, { geometry: 'corot', pattern: 'P', direction: '-z', control: 'load', protocol: [1], step: 0.1, node: nearestNode(m, v(L, 0, 0)), tol: 1e-9 }); expect(r.nl!.completed, r.nl!.stop).toBe(true); expect(diff(last(r.cases).u.filter((_, i) => i % 6 < 3), a.filter((_, i) => i % 6 < 3))).toBeLessThan(1e-4); }
  });
  it('elastica: tip of a cantilever under a transverse load P L²/EI = 3 (Bisshopp and Drucker 1945: 0.603 L down)', () => {
    const m = buildModel(beamChain(v(), v(L, 0, 0), 16, mat, sec), [support(v()), ...Array.from({ length: 16 }, (_, i) => support(v(L * (i + 1) / 16, 0, 0), 'uy rx rz'))], [pointLoad(v(L, 0, 0), v(0, 0, -P), v(), 'P')]), node = nearestNode(m, v(L, 0, 0));
    // The same value from the equation of the elastica, θ'' = −(P/EI) cos θ, by shooting.
    const tip = (k0: number) => { const N = 4000, h = 1 / N; let t = 0, k = k0, z = 0; for (let i = 0; i < N; i++) { const f = (a: number) => -3 * Math.cos(a), k1 = k, m1 = f(t), k2 = k + h / 2 * m1, m2 = f(t + h / 2 * k1), k3 = k + h / 2 * m2, m3 = f(t + h / 2 * k2), k4 = k + h * m3, m4 = f(t + h * k3), tn = t + h / 6 * (k1 + 2 * k2 + 2 * k3 + k4); z += h * (Math.sin(t) + 4 * Math.sin(t + h / 2 * k2) + Math.sin(tn)) / 6; t = tn; k += h / 6 * (m1 + 2 * m2 + 2 * m3 + m4); } return [k, z]; };
    let a = 0, b = 3; for (let i = 0; i < 60; i++) { const q = (a + b) / 2; if (tip(q)[0] > 0) b = q; else a = q; } const exact = tip((a + b) / 2)[1]; expect(exact).toBeCloseTo(0.603, 2);
    const r = stat(m, { geometry: 'corot', pattern: 'P', direction: '-z', control: 'load', protocol: [1], step: 0.1, node }); expect(last(r.nl!.disp!) / L / exact).toBeCloseTo(1, 2);
  });
  it('snap-through of a two-bar truss under displacement control follows the exact curve', () => {
    const a = 2, h = 0.3, bar = secRect(0.02, 0.05), L0 = Math.hypot(a, h), EA = 200e9 * 1e-3, m = buildModel([beam(v(-a, 0, 0), v(0, 0, h), mat, bar, { type: 'truss' }), beam(v(a, 0, 0), v(0, 0, h), mat, bar, { type: 'truss' })], [support(v(-a, 0, 0), 'pinned'), support(v(a, 0, 0), 'pinned'), support(v(0, 0, h), 'ux uy')], [pointLoad(v(0, 0, h), v(0, 0, -1000), v(), 'P')]);
    const r = stat(m, { geometry: 'corot', pattern: 'P', direction: '-z', node: nearestNode(m, v(0, 0, h)), protocol: [2.3 * h], step: h / 20 }), n = r.nl!; expect(n.completed).toBe(true); expect(Math.min(...n.shear!)).toBeLessThan(0);
    n.disp!.forEach((w, i) => { const y = h - w, l = Math.hypot(a, y), ex = -2 * EA * (l - L0) / L0 * y / l; expect(Math.abs(n.shear![i] - ex)).toBeLessThan(1e-3 * 2 * EA * 4e-3); });
  });
});

describe('large displacements in time', () => {
  it('a pendulum released from 60 degrees has the period of the complete elliptic integral', () => {
    const L = 1, W = 1000 * g, bar = secRect(0.02, 0.02), m = buildModel([beam(v(), v(0, 0, -L), material('Rod', 200e9, 0.3, 0, 1e9, 0), bar, { type: 'truss' }), pointMass(v(0, 0, -L), 1000)], [support(v(), 'pinned'), support(v(0, 0, -L), 'uy')], [pointLoad(v(0, 0, -L), v(0, 0, -W), v(), 'W'), pointLoad(v(0, 0, -L), v(W * Math.tan(Math.PI / 3), 0, 0), v(), 'H')]);
    // T = 4 K(k) √(L/g), k = sin(θ0/2); K = π/(2 AGM(1, √(1 − k²))).
    let a = 1, b = Math.cos(Math.PI / 6); for (let i = 0; i < 8; i++) [a, b] = [(a + b) / 2, Math.sqrt(a * b)]; const T = 4 * Math.PI / (2 * a) * Math.sqrt(L / g);
    const r = hist(m, { geometry: 'corot', gravity: 'W', input: 'H', record: [[0, 1], [0, 0], [2 * T, 0]], dt: T / 1000, damping: 0, alpha: -0.05, monitors: [1], maxIter: 40 }), u = r.nl!.nodes[0].u[0], t = r.nl!.t, i = u.findIndex(x => x <= 0);
    expect(r.nl!.completed, r.nl!.stop).toBe(true); expect(u[0] / (L * Math.sin(Math.PI / 3))).toBeCloseTo(1, 1); expect((t[i - 1] + u[i - 1] / (u[i - 1] - u[i]) * (t[i] - t[i - 1])) / (T / 4)).toBeCloseTo(1, 2);
  });
});

describe('equilibrium, energy and invariance', () => {
  const recs = [wave(0.5, 0.6, 4), wave(0.35, 0.45, 4)];
  it('the response does not depend on the direction of the building in plan (fibers, biaxial isolators, dampers, floors)', () => {
    const run = (a: number, isolated: boolean) => { const { m, top } = tower(1, { a, isolated, floors: true, fiber: s => fib(s, 0.01, true, 4), dampers: true }), c = Math.cos(a), s = Math.sin(a), X = recs[0].map((q, i) => [q[0], c * q[1] - s * recs[1][i][1]]), Y = recs[0].map((q, i) => [q[0], s * q[1] + c * recs[1][i][1]]), r = hist(m, { gravity: 'D', ground: [X, Y, null], monitors: [top], damping: 0.02, tol: 1e-9 }), u = r.nl!.nodes[0].u; return { x: u[0].map((q, i) => c * q + s * u[1][i]), y: u[0].map((q, i) => -s * q + c * u[1][i]), r }; };
    for (const iso of [false, true]) { const p = run(0, iso), q = run(0.6, iso); expect(p.r.nl!.completed).toBe(true); expect(diff(q.x, p.x)).toBeLessThan(2e-5); expect(diff(q.y, p.y)).toBeLessThan(2e-5); expect(p.r.nl!.energyError).toBeLessThan(1e-6); }
  });
  it('reactions balance the loads in a yielded frame, and the energy balance closes', () => {
    const { m, top } = tower(2, { fiber: s => fib(s, 0.02) }), r = stat(m, { geometry: 'linear', gravity: 'D', pattern: 'triangular', node: top, protocol: [0.12, -0.08], step: 0.004 }), n = r.nl!; expect(n.completed).toBe(true);
    for (const c of r.cases) expect(c.equilibrium.relError).toBeLessThan(1e-6); expect(n.energyError).toBeLessThan(1e-6); expect(last(n.energy.members)).toBeGreaterThan(0); expect(n.sections[0].demand).toBeGreaterThan(1.5);
    n.energy.members.forEach((x, i, a) => { if (i) expect(x - a[i - 1]).toBeGreaterThan(-1e-6 * last(a)); });          // dissipation never goes back
  });
  it('numerical damping: α = −0.1 loses energy, α = 0 does not', () => {
    const m = buildModel([link(v(), v(1, 0, 0), [{ t: 'linear', k: 4e5, c: 0 }]), pointMass(v(1, 0, 0), 1000)], [support(v()), support(v(1, 0, 0), 'uy uz rx ry rz')], [pointLoad(v(1, 0, 0), v(4e3, 0, 0), v(), 'P')]), go = (alpha: number) => { const r = hist(m, { geometry: 'linear', input: 'P', record: [[0, 1], [0, 0], [10, 0]], dt: 0.05, damping: 0, alpha, monitors: [1] }); return Math.max(...r.history!.monitor.slice(-20).map(Math.abs)) / 0.01; };
    expect(go(0)).toBeGreaterThan(0.99); expect(go(-0.1)).toBeLessThan(0.9); expect(() => go(0.2)).toThrow(/between/);
  });
  it('damping proportional to the initial stiffness adds false forces after yielding; the default does not', () => {
    const { m, top } = tower(1, { fiber: s => fib(s, 0.001) }), rec = [wave(2, 0.5, 4), null, null], go = (dampingStiffness: 'initial' | 'committed') => hist(m, { gravity: 'D', ground: rec, damping: 0.05, monitors: [top], dampingStiffness }).nl!;
    const a = go('initial'), b = go('committed'); expect(b.sections[0].demand).toBeGreaterThan(1.5); expect(last(a.energy.damping)).toBeGreaterThan(last(b.energy.damping));
  });
  it('steps are cut where Newton fails, and the time step order is right for a yielding frame', () => {
    const { m, top } = tower(1, { fiber: s => fib(s, 0.05, true, 4) }), rec = wave(0.8, 0.6, 1.8), u = [0.01, 0.005, 0.0025, 0.00125].map(dt => last(hist(m, { ground: [rec, null, null], monitors: [top], damping: 0.02, dt, geometry: 'linear', periodA: 0.4, periodB: 0.1 }).history!.monitor));
    expect(Math.abs(u[2] - u[3])).toBeLessThan(Math.abs(u[0] - u[1]) / 4);
  });
});

describe('cases that are easy to get wrong', () => {
  it('a rocking block on two compression-only supports lifts off at the hand-calculated load', () => {
    // Rigid block 2 m wide, 3 m high on two gaps with opening 0: uplift when H·3 = W·1.
    const stiff = secRect(1, 1), W = 1e5, els = [...[[-1, 0], [0, 1]].map(([a, b]) => beam(v(a, 0, 0.1), v(b, 0, 0.1), mat, stiff)), beam(v(0, 0, 0.1), v(0, 0, 3.1), mat, stiff), ...[-1, 1].map(x => link(v(x, 0, 0), v(x, 0, 0.1), [{ t: 'gap', k: 1e9, open: 0 }, null, { t: 'linear', k: 1e9, c: 0 }], { id: 'foot' }))];
    const m = buildModel(els, [support(v(-1, 0, 0)), support(v(1, 0, 0)), support(v(-1, 0, 0.1), 'uy rx rz'), support(v(1, 0, 0.1), 'uy rx rz'), support(v(0, 0, 3.1), 'uy')], [pointLoad(v(0, 0, 3.1), v(0, 0, -W), v(), 'W'), pointLoad(v(0, 0, 3.1), v(1000, 0, 0), v(), 'H')]);
    const r = stat(m, { geometry: 'pdelta', gravity: 'W', pattern: 'H', node: nearestNode(m, v(0, 0, 3.1)), protocol: [0.2], step: 0.005 }), n = r.nl!; expect(n.completed, n.stop).toBe(true);
    // After uplift H h + W Δ = W b with b = 1 m and h = 3.05 m from the shear springs of the feet (at mid-height of the links); the left foot carries nothing.
    const i = n.disp!.length - 1, tilt = n.disp![i]; expect(Math.abs(n.shear![i] * 3.05 + W * tilt - W) / W).toBeLessThan(0.01); expect(last(n.links[0].f[0])).toBe(0); expect(last(n.links[1].f[0])).toBeCloseTo(-W, -2);
  });
  it('tension-only X-bracing: one diagonal at a time, no force when both are slack', () => {
    const rod = secRect(0.02, 0.02), H = 3, B = 4, D = 5, k = 200e9 * 4e-4 / D * (B / D) ** 2, t = (a: V3, b: V3, type: any = 'truss', s = secRect(0.3, 0.3)) => beam(a, b, mat, s, { type });
    const m = buildModel([t(v(), v(0, 0, H)), t(v(B, 0, 0), v(B, 0, H)), t(v(0, 0, H), v(B, 0, H)), t(v(), v(B, 0, H), 'tension', rod), t(v(B, 0, 0), v(0, 0, H), 'tension', rod)], [support(v(), 'pinned'), support(v(B, 0, 0), 'pinned'), support(v(0, 0, H), 'uy'), support(v(B, 0, H), 'uy')], [pointLoad(v(0, 0, H), v(1000, 0, 0), v(), 'P')]);
    const r = stat(m, { geometry: 'linear', pattern: 'P', node: nearestNode(m, v(0, 0, H)), protocol: [0.01, -0.01, 0.01], step: 0.001 }), n = r.nl!; expect(n.completed, n.stop).toBe(true);
    expect(Math.max(...n.shear!) / (k * 0.01)).toBeCloseTo(1, 1); expect(Math.min(...n.shear!) / (k * 0.01)).toBeCloseTo(-1, 1); expect(n.energyError).toBeLessThan(1e-6);
  });
  it('a load beyond the collapse load stops with the reason, and keeps the results up to there', () => {
    const f = { name: '', fibers: rectFibers(-0.025, 0.025, -0.05, 0.05, 1, 20, 0), mats: [steelLaw(200e9, 250e6, 0, false)], nip: 5 }, m = buildModel(beamChain(v(), v(2, 0, 0), 2, mat, secRect(0.05, 0.1)).map(e => ({ ...e, fiber: f })), [support(v())], [pointLoad(v(2, 0, 0), v(0, 0, -1000), v(), 'P')]), Pu = 250e6 * 0.05 * 0.01 / 4 / 2;
    const r = stat(m, { geometry: 'linear', pattern: 'P', direction: '-z', control: 'load', protocol: [2 * Pu / 1000], step: 0.5, node: nearestNode(m, v(2, 0, 0)) }), n = r.nl!; expect(n.completed).toBe(false); expect(n.stop).toMatch(/no equilibrium found beyond a load factor/); expect(r.errors!.join()).toMatch(/stopped at a load factor of .* before the target/); expect(last(n.t) * 1000 / Pu).toBeGreaterThan(0.99); expect(last(n.t) * 1000 / Pu).toBeLessThan(1.0001);
  });
  it('a softening section is reported, and displacement control follows it down', () => {
    const conc = { t: 'concrete' as const, fc: 30e6, ec0: 0.002, fcu: 3e6, ecu: 0.004 }, f = { name: 'plain', fibers: rectFibers(-0.1, 0.1, -0.1, 0.1, 1, 10, 0), mats: [conc], nip: 5 }, m = buildModel([{ ...beam(v(), v(0, 0, 1), material('C', 3e10, 0.2, 0, 3e7, 0), secRect(0.2, 0.2)), fiber: f }], [support(v()), support(v(0, 0, 1), 'ux uy rx ry rz')], [pointLoad(v(0, 0, 1), v(0, 0, -1000), v(), 'P')]);
    const r = stat(m, { geometry: 'linear', pattern: 'P', direction: '-z', node: 1, protocol: [0.0032], step: 0.0001 }), n = r.nl!; expect(n.completed, n.stop).toBe(true); expect(Math.max(...n.shear!) / (30e6 * 0.04)).toBeGreaterThan(0.99); expect(last(n.shear!)).toBeLessThan(0.75 * Math.max(...n.shear!)); expect(r.messages.join()).toMatch(/softens/);
  });
  it('zero ground motion gives zero response; a long pause does not drift', () => {
    const { m, top } = tower(1, { fiber: s => fib(s, 0.01, true, 4) }), r = hist(m, { gravity: 'D', ground: [[[0, 0], [2, 0]], null, null], dt: 0.02, monitors: [top] }); expect(Math.max(...r.nl!.nodes[0].u[0].map(x => Math.abs(x - r.nl!.nodes[0].u[0][0])))).toBeLessThan(1e-9);
  });
  it('a fiber column under gravity, a settlement and rotated supports', () => {
    const a = 0.5, X = v(Math.cos(a), Math.sin(a), 0), Y = v(-Math.sin(a), Math.cos(a), 0), Z = v(0, 0, 1), els = beamChain(v(), v(0, 0, 3), 2, mat, col), top = v(0, 0, 3);
    const mk = (f: boolean) => buildModel(f ? withFiber(els, s => fib(s, 0, false, 5, true)) : els, [support(v(), 'fixed', { disp: [0.002, 0, -0.003, 0, 0.001, 0] }), support(top, 'ux', { axes: { o: top, x: X, y: Y, z: Z } as any })], [pointLoad(top, v(1e4, 2e4, -1e5), v(), 'P')]);
    const A = runAnalysis(mk(false), { kind: 'static' }).cases[0], B = last(stat(mk(true), { geometry: 'linear', pattern: 'P', direction: 'y', control: 'load', protocol: [1], step: 0.5, node: nearestNode(mk(true), top) }).cases); expect(diff(B.u, A.u)).toBeLessThan(1e-9); expect(diff(B.reactions, A.reactions)).toBeLessThan(1e-9);
  });
  it('coincident jump, load set and ground motion at once; two links between the same nodes', () => {
    const m = buildModel([link(v(), v(1, 0, 0), [{ t: 'linear', k: 4e5, c: 0 }]), link(v(), v(1, 0, 0), [{ t: 'damper', k: 1e7, c: 5e3, alpha: 0.3 }]), pointMass(v(1, 0, 0), 1000)], [support(v()), support(v(1, 0, 0), 'uy uz rx ry rz')], [pointLoad(v(1, 0, 0), v(4e3, 0, 0), v(), 'P')]);
    const r = hist(m, { geometry: 'linear', input: 'P', record: [[0, 0], [0.5, 0], [0.5, 1], [3, 1]], ground: [wave(0.1, 0.5, 3), null, null], dt: 0.005, damping: 0, monitors: [1] }); expect(r.nl!.completed).toBe(true); expect(r.nl!.energyError).toBeLessThan(1e-6);
  });
  it('clear messages for wrong input', () => {
    const { m, top } = tower(1), f = (o: NLOptions) => () => stat(m, { node: top, protocol: [0.01], ...o }), h = (o: NLOptions) => () => hist(m, o);
    expect(f({ pattern: 'X' })).toThrow(/no load case or combination named "X"/); expect(f({ protocol: [] })).toThrow(/at least one target/); expect(f({ node: 0 })).toThrow(/held by a support/); expect(f({ node: -1 })).toThrow(/control node/);
    expect(h({})).toThrow(/at least one ground motion/); expect(h({ ground: [[[0, 0]], null, null] })).toThrow(/two rows/); expect(h({ input: 'D' })).toThrow(/record of factors/);
    const bad = buildModel(beamChain(v(), v(2, 0, 0), 1, mat, col, { relEnd: 'uz' }).map(e => ({ ...e, fiber: fib() })), [support(v())], [pointLoad(v(2, 0, 0), v(1, 0, 0), v(), 'P')]); expect(() => stat(bad, { node: 1, pattern: 'P', protocol: [0.01] })).toThrow(/released end translation/);
    const loose = buildModel([link(v(), v(1, 0, 0), [{ t: 'gap', k: 1e6, open: 0.01 }])], [support(v()), support(v(1, 0, 0), 'uy uz rx ry rz')], [pointLoad(v(1, 0, 0), v(1000, 0, 0), v(), 'P')]); expect(() => stat(loose, { node: 1, gravity: 'P', pattern: 'P', protocol: [0.01] })).toThrow(/mechanism/);
  });
  it('results are plain data and combinations work as gravity loads', () => {
    const { m, top } = tower(1, { fiber: s => fib(s) }), m2 = { ...m, combos: [{ name: 'S', factors: [1.2] }] }; void combo; const r: FEResult = stat(m2, { gravity: 'S', node: top, protocol: [0.05], step: 0.01 }), c = structuredClone(r); expect(c.nl!.sections.length).toBeGreaterThan(0); expect(c.cases.length).toBe(r.cases.length); expect(g).toBeGreaterThan(9);
  });
});
