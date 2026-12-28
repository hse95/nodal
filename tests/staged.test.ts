import { describe, it, expect } from 'vitest';
import '../src/components';
import { Engine } from '../src/core/graph';
import { GB } from '../src/examples';
import { v, V3, unit, cross, add, mul } from '../src/geom/vec';
import { material, buildModel, secRect, secI, secGeneric, ElementPart, Material, SupportPart, LoadPart, BeamPart, FEModel } from '../src/fe/model';
import { beam, beamChain, support, pointLoad, lineLoad, gravityLoad, tempLoad, spring, shell, solidBox, pressureLoad, combo, diaphragm } from '../src/fe/parts';
import { runAnalysis } from '../src/fe/analysis';
import type { StageDef } from '../src/fe/staged';
import { stageView } from '../src/fe/staged';
import { creepFunctions, CreepLaw, ACI209_DEFAULT, timeSteps, notionalSize } from '../src/fe/creep';
import { memberForces, nearestNode } from '../src/fe/post';
import { volterraRelaxation, pointsOf } from '../src/verify/builders-solids';
import type { CaseResult, FEResult } from '../src/fe/system';

const st = (name: string, o: Partial<StageDef> = {}): StageDef => ({ name, days: 0, add: [], remove: [], supAdd: [], supRemove: [], loads: [], unload: [], age: 28, ...o });
const put = (...n: string[]) => n.map(name => ({ name, factor: 1 }));
const C0 = material('Concrete', 30e9, 0.2, 2500, 30e6, 1e-5), STEEL = material('Steel', 200e9, 0.3, 7850, 355e6, 1.2e-5);
const ACI: CreepLaw = { ...ACI209_DEFAULT }, EC2: CreepLaw = { t: 'ec2', RH: 60, h0: 0, ts: 7, cls: 'N', fcm: 0 };
const con = (creep: CreepLaw): Material => ({ ...C0, creep });
const close = (a: number, b: number, rel: number, what = '') => expect(Math.abs(a - b), `${what} ${a} vs ${b}`).toBeLessThanOrEqual(rel * Math.abs(b));
const same = (a: ArrayLike<number>, b: ArrayLike<number>, rel: number, what = '') => { expect(a.length, what).toBe(b.length); let mx = 0, d = 0; for (let i = 0; i < a.length; i++) { mx = Math.max(mx, Math.abs(b[i])); d = Math.max(d, Math.abs(a[i] - b[i])); } expect(d, `${what}: largest difference ${d} of ${mx}`).toBeLessThanOrEqual(rel * mx + 1e-300); };
const last = (r: FEResult) => r.cases[r.cases.length - 1];
const at = (r: FEResult, c: CaseResult, p: V3, d: number) => c.u[6 * nearestNode(r.model, p) + d];
const KEYS = ['u', 'reactions', 'beamQ', 'beamD', 'beamW', 'shellS', 'springF', 'solidS', 'solidN'] as const;

/** A model with one of everything: frame with releases and offsets, truss, spring, shell, solids, rotated support, spring support, settlement, temperature. */
function zoo(): FEModel {
  const s = secRect(0.3, 0.5), q = secI(0.3, 0.15, 0.007, 0.011), q3 = unit(v(1, 0.3, 0.1)), y3 = unit(cross(v(0, 0, 1), q3)), els: ElementPart[] = [
    ...beamChain(v(0, 0, 0), v(0, 0, 4), 2, C0, s, { id: 'col' }), ...beamChain(v(6, 0, 0), v(6, 0, 4), 2, C0, s, { id: 'col' }), ...beamChain(v(0, 0, 4), v(6, 0, 4), 3, STEEL, q, { id: 'beam', relEnd: 'pin', shear: true, offA: v(0, 0, 0.2) }),
    beam(v(0, 0, 0), v(6, 0, 4), STEEL, secGeneric('bar', 1e-3, 1e-6, 1e-6, 1e-6), { id: 'bar', type: 'truss' }), spring(v(6, 0, 4), v(8, 0, 4), [1e7, 1e7, 1e7, 1e6, 1e6, 1e6], { id: 'spr' }),
    shell([v(0, 0, 4), v(2, 0, 4), v(2, 2, 4), v(0, 2, 4)], C0, 0.2, 'slab'), shell([v(2, 0, 4), v(4, 0, 4), v(4, 2, 4), v(2, 2, 4)], C0, 0.2, 'slab'), ...solidBox([0, 1].flatMap(k => [[8, 0], [9, 0], [9, 1], [8, 1]].map(([x, y]) => v(x, y, 4 + k))), [2, 2, 2], C0, 'blk')];
  const sup: SupportPart[] = [support(v(0, 0, 0), 'fixed'), support(v(6, 0, 0), 'ux uy uz rx', { axes: { k: 'plane', o: v(), x: q3, y: y3, z: cross(q3, y3) } }), support(v(2, 2, 4), 'uz', { disp: [0, 0, -0.004, 0, 0, 0] }), support(v(4, 2, 4), [false, false, false, false, false, false], { spring: [0, 0, 5e6, 0, 0, 0] }), ...pointsOf(els).filter(p => p.x === 9).map(p => support(p, 'ux uy uz'))];
  return buildModel(els, sup, [gravityLoad(v(0, 0, -1), 'DL'), lineLoad(v(0, 0, -1e4), v(0, 3e3, -2e4), { ids: ['beam'], lc: 'LL' }), pointLoad(v(0, 0, 4), v(2e4, 1e4, 0), v(0, 3e3, 0), 'LL'), pressureLoad(-3000, { dir: v(0, 0, 1), lc: 'LL' }), tempLoad(20, 5, 12, ['beam', 'col', 'blk'], 'T'), combo('all', { DL: 1.2, LL: 1.5, T: 1 })]);
}

describe('staged construction: elastic', () => {
  it('one stage gives the linear static result for every kind of element, support and load', () => {
    const m = zoo(), a = runAnalysis(m, { kind: 'static' }).cases.find(c => c.name === 'all')!, b = runAnalysis(m, { kind: 'staged', stages: [st('all', { loads: put('all') })] }).cases[0];
    // Settlements enter a static combination once per case (1.2 + 1.5 + 1 times here), and a stage once: compare with a factor on the settlement.
    const m2 = zoo(); m2.supports.forEach(s => { if (s.disp) s.disp = s.disp.map(x => x * 3.7); });
    const c = runAnalysis(m2, { kind: 'staged', stages: [st('all', { loads: put('all') })] }).cases[0];
    for (const k of KEYS) same(c[k]!, a[k]!, 1e-8, k);
    expect(b.equilibrium.relError).toBeLessThan(1e-9);
  });
  it('loads put on one after the other add up; taken off again, everything returns to zero', () => {
    const m = zoo(); m.supports.forEach(s => { s.disp = null; });
    const r = runAnalysis(m, { kind: 'staged', stages: [st('a', { loads: put('T') }), st('b', { loads: [{ name: '1.2 DL', factor: 1 }] }), st('c', { loads: [{ name: '1.5 LL', factor: 1 }] }), st('d', { unload: ['all'] })] }), a = runAnalysis(m, { kind: 'static' }).cases.find(c => c.name === 'all')!;
    for (const k of KEYS) same(r.cases[2][k]!, a[k]!, 1e-8, k);
    let mx = 0; for (const x of r.cases[3].u) mx = Math.max(mx, Math.abs(x)); expect(mx).toBeLessThan(1e-14);
  });
  it('P-Delta in one stage agrees with the second-order analysis', () => {
    const els = beamChain(v(), v(0, 0, 6), 6, C0, secRect(0.3, 0.3), { id: 'c' }), m = buildModel(els, [support(v(), 'fixed')], [pointLoad(v(0, 0, 6), v(5e3, 2e3, -8e5))]);
    const a = runAnalysis(m, { kind: 'second-order' }).cases[0], b = runAnalysis(m, { kind: 'staged', pDelta: true, stages: [st('x', { loads: put('LC1') })] }).cases[0];
    for (const k of ['u', 'reactions', 'beamQ', 'beamD'] as const) same(b[k], a[k], 1e-7, k);
    // Put on in two steps, the end is the same: the equilibrium does not depend on the path.
    const m2 = buildModel(els, [support(v(), 'fixed')], [pointLoad(v(0, 0, 6), v(5e3, 2e3, 0), v(), 'H'), pointLoad(v(0, 0, 6), v(0, 0, -8e5), v(), 'V')]), c = last(runAnalysis(m2, { kind: 'staged', pDelta: true, stages: [st('x', { loads: put('H') }), st('y', { loads: put('V') })] })); same(c.u, a.u, 1e-7);
    expect(() => runAnalysis(m2, { kind: 'staged', pDelta: true, stages: [st('x', { loads: [{ name: 'V', factor: 3 }] })] })).toThrow(/not stable under its axial forces/);
  });
  it('new nodes on the tangent or at their drawn position: other displacements, the same forces', () => {
    const els = [...beamChain(v(), v(4, 0, 0), 2, C0, secRect(0.3, 0.5), { id: 'A' }), ...beamChain(v(4, 0, 0), v(8, 0, 1), 2, C0, secRect(0.3, 0.5), { id: 'B' })], m = buildModel(els, [support(v(), 'fixed')], [gravityLoad(v(0, 0, -1), 'G')]);
    const go = (tangent: boolean) => runAnalysis(m, { kind: 'staged', tangent, stages: [st('a', { add: ['A'], loads: put('G') }), st('b', { add: ['B'] })] }), a = go(false), b = go(true);
    same(b.cases[1].beamQ, a.cases[1].beamQ, 1e-9); same(b.cases[1].reactions, a.cases[1].reactions, 1e-9);
    // The tangent adds the rigid motion of the tip of A: w + θ × arm.
    const n = 6 * nearestNode(m, v(4, 0, 0)), w = a.cases[0].u[n + 2], th = a.cases[0].u[n + 4], d = at(b, b.cases[1], v(8, 0, 1), 2) - at(a, a.cases[1], v(8, 0, 1), 2), dx = at(b, b.cases[1], v(8, 0, 1), 0) - at(a, a.cases[1], v(8, 0, 1), 0);
    close(d, w - th * 4, 1e-8); close(dx, th * 1, 1e-8);
    // On the tangent the final state is that of a structure built at once and loaded in the same order.
    expect(a.cases[1].equilibrium.applied[2]).toBeCloseTo(-(4 + Math.hypot(4, 1)) * 0.15 * 2500 * 9.80665, 6);
  });
  it('a diaphragm, a removed element and a support that moves in: equilibrium at every stage', () => {
    const s = secRect(0.4, 0.4), els: ElementPart[] = []; for (const [i, x, y] of [[0, 0, 0], [1, 5, 0], [2, 5, 4], [3, 0, 4]]) { els.push(beam(v(x, y, 0), v(x, y, 3), C0, s, { id: `c1.${i}` }), beam(v(x, y, 3), v(x, y, 6), C0, s, { id: `c2.${i}` })); }
    for (const z of [3, 6]) for (const [a, b] of [[v(0, 0, z), v(5, 0, z)], [v(5, 0, z), v(5, 4, z)], [v(5, 4, z), v(0, 4, z)], [v(0, 4, z), v(0, 0, z)]]) els.push(beam(a, b, C0, s, { id: `b${z}` }));
    const m = buildModel(els, [...[[0, 0], [5, 0], [5, 4], [0, 4]].map(([x, y]) => support(v(x, y, 0), 'fixed')), support(v(5, 4, 3), 'uz'), diaphragm(3), diaphragm(6)], [gravityLoad(v(0, 0, -1), 'G'), pointLoad(v(0, 0, 3), v(3e4, 1e4, 0), v(), 'W'), pointLoad(v(5, 4, 6), v(2e4, 0, 0), v(), 'W')]);
    const r = runAnalysis(m, { kind: 'staged', stages: [st('1', { add: ['c1*', 'b3'], loads: put('G') }), st('2', { add: ['c2*', 'b6'] }), st('W', { loads: put('W') }), st('prop', { supAdd: [[5, 4, 3]] }), st('cut', { remove: ['c1.2'] })] });
    for (const c of r.cases) { expect(c.equilibrium.relError).toBeLessThan(1e-9); expect(c.equilibrium.maxResidual).toBeLessThan(1e-4); }
    const c = r.cases[4], n = (x: number, y: number) => 6 * nearestNode(m, v(x, y, 3)), ux = (x: number, y: number, k: number) => c.u[n(x, y) + k];
    close(ux(5, 4, 0) - ux(5, 0, 0), -4 * ux(0, 0, 5), 1e-8); expect(Math.abs(memberForces(m, c, els.findIndex(e => (e as BeamPart).id === 'c1.2'), 0)[0])).toBe(0);
    expect(r.cases[3].reactions[n(5, 4) + 2]).toBeCloseTo(0, 4); expect(c.reactions[n(5, 4) + 2]).toBeGreaterThan(1e4);
    // The force the removed column carried goes into the new support and the frame: the total stays the weight.
    close(c.equilibrium.reactions[2], -c.equilibrium.applied[2], 1e-9);
  });
  it('an element that is placed between moved nodes is free of stress', () => {
    const m = buildModel([...beamChain(v(), v(4, 0, 0), 2, C0, secRect(0.3, 0.5), { id: 'A' }), beam(v(2, 0, 0), v(4, 0, 0), STEEL, secGeneric('t', 1e-3, 1e-6, 1e-6, 1e-6), { id: 'T', type: 'truss' }), beam(v(4, 0, 0), v(4, 0, 2), C0, secRect(0.3, 0.3), { id: 'P' })], [support(v(), 'fixed'), support(v(4, 0, 2), 'fixed')], [pointLoad(v(4, 0, 0), v(1e5, 0, -1e5), v(), 'P')]);
    const r = runAnalysis(m, { kind: 'staged', stages: [st('a', { add: ['A'], loads: put('P') }), st('b', { add: ['T', 'P'] })] });
    for (const e of [2, 3]) for (const x of memberForces(m, r.cases[1], e, 0)) expect(Math.abs(x)).toBeLessThan(1e-5); same(r.cases[1].beamQ.subarray(0, 24), r.cases[0].beamQ.subarray(0, 24), 1e-9);
  });
  it('a support that is taken away before it is set is refused', () => {
    // Failed before: such a support was left out of every stage, without a message.
    const m = buildModel(beamChain(v(), v(10, 0, 0), 4, C0, secRect(0.4, 0.4), { id: 'B' }), [support(v(), 'ux uy uz rx rz'), support(v(10, 0, 0), 'uy uz'), support(v(5, 0, 0), 'uz')], [gravityLoad(v(0, 0, -1), 'G')]), P = [[5, 0, 0]];
    expect(() => runAnalysis(m, { kind: 'staged', stages: [st('a', { loads: put('G') }), st('away', { supRemove: P }), st('back', { supAdd: P })] })).toThrow(/support at \(5, 0, 0\) is taken away in stage "away" and set in stage "back"/);
  });
  it('after everything is unloaded, round-off is not reported as an equilibrium error', () => {
    // Failed before: the round-off was compared with itself, which gave an error of 100 %.
    const m = buildModel(beamChain(v(), v(10, 0, 0), 4, con(ACI), secRect(0.4, 0.4), { id: 'B' }), [support(v(), 'fixed'), support(v(10, 0, 0), 'fixed')], [pointLoad(v(5, 0, 0), v(0, 3e4, -1e5))]);
    const r = runAnalysis(m, { kind: 'staged', shrinkage: false, stages: [st('on', { loads: put('LC1'), days: 90 }), st('off', { unload: ['LC1'], days: 300 })] }); for (const c of r.cases) expect(c.equilibrium.relError).toBeLessThan(1e-9);
  });
  it('input errors name the stage and say what to do', () => {
    const m = buildModel([...beamChain(v(), v(4, 0, 0), 2, C0, secRect(0.3, 0.5), { id: 'A' }), beam(v(4, 0, 0), v(6, 0, 0), C0, secRect(0.3, 0.5), { id: 'B' })], [support(v(), 'fixed'), support(v(6, 0, 0), 'uz')], [gravityLoad(v(0, 0, -1), 'G')]), go = (...stages: StageDef[]) => () => runAnalysis(m, { kind: 'staged', stages });
    expect(go()).toThrow(/at least one construction stage/); expect(go(st('one', { add: ['X'] }))).toThrow(/Stage "one".*"X".*IDs in the model: A, B/);
    expect(go(st('one', { add: ['A'] }), st('two', { add: ['A'] }))).toThrow(/added in stage "one" and again/); expect(go(st('one', { remove: ['A'] }))).toThrow(/not placed before/);
    expect(go(st('one', { loads: put('Z') }))).toThrow(/no load case or combination "Z"/); expect(go(st('one', { supRemove: [[1, 1, 1]] }))).toThrow(/no support at \(1, 1, 1\)/);
    expect(go(st('B first', { add: ['B'] }), st('then A', { add: ['A'] }))).toThrow(/Stage 1 "B first".*not stable/); expect(go(st('neg', { days: -1 }))).toThrow(/must not be negative/); expect(go(st('neg', { age: 0 }))).toThrow(/age/);
    expect(runAnalysis(m, { kind: 'staged', stages: [st('one', { add: ['A'], loads: put('G') })] }).messages.join()).toMatch(/No stage adds the elements B/);
  });
});

describe('creep laws', () => {
  it('J starts at 1/E(t0), grows with time, and is smaller for older concrete', () => {
    for (const law of [ACI, EC2, { ...EC2, cls: 'R' as const }, { ...EC2, cls: 'S' as const, fcm: 28e6 }, { ...ACI, steam: true, type3: true, RH: 35 }]) {
      const f = creepFunctions(law, C0, secRect(0.4, 0.4));
      for (const t0 of [1, 7, 28, 365]) { close(f.J(t0, t0), 1 / f.E(t0), 1e-12); let p = f.J(t0, t0); for (const d of [0.01, 1, 10, 100, 1e4]) { const J = f.J(t0 + d, t0); expect(J).toBeGreaterThan(p); p = J; } expect(f.J(t0 + 1000, t0)).toBeGreaterThan(f.J(2 * t0 + 1000, 2 * t0)); }
      expect(f.shrink(3650)).toBeGreaterThan(f.shrink(100)); expect(f.shrink(3650)).toBeLessThan(1.2e-3);
    }
  });
  it('EN 1992-1-1 factors of the example DCE-EN18 (C35/45, h0 = 500 mm, RH = 80 %)', () => {
    const f = creepFunctions({ t: 'ec2', RH: 80, h0: 0.5, ts: 0, cls: 'N', fcm: 43e6 }, material('C35', 34077e6, 0.2, 0, 35e6, 0), secRect(1, 1));
    close((f.J(1000028, 28) - 1) * 1.05, 1.463 * 0.9996, 5e-4); close(f.shrink(1e12), 0.7 * 2.533e-4 + 6.25e-5, 1e-3); close(f.E(28), 1, 1e-12);
  });
  it('EN 1992-1-1 for cement class R and for fcm of 35 MPa or less: published values', () => {
    // First three: expected values in the tests of structuralcodes (fib International, GitHub, test_ec2_2004_shrinkage_and_creep.py). Last: example A1 of Composite Structures according to Eurocode 4, Worked Examples (Ernst & Sohn).
    for (const [cls, fcm, RH, h0, t0, t, phi, sh] of [['R', 43, 50, 0.1385, 7, 18263, 2.567, 6.560211e-4], ['N', 38, 55, 0.1365, 7, 18263, 3.083, 0], ['N', 28, 55, 0.1365, 7, 18263, 3.748, 0], ['N', 28, 50, 0.16, 28, 90, 1.55, 0]] as const) {
      const f = creepFunctions({ t: 'ec2', RH, h0, ts: 28, cls, fcm: fcm * 1e6 }, C0, secRect(1, 1)); expect(Math.abs((f.J(t, t0) - f.J(t0, t0)) * 1.05 - phi)).toBeLessThan(t0 === 28 ? 5e-3 : 5e-4); if (sh) close(f.shrink(t), sh, 1e-6);
    }
  });
  it('notional size of plain and hollow sections, and geometric time steps', () => {
    close(notionalSize(secRect(0.4, 0.4)), 0.2, 1e-12); close(notionalSize(secRect(0.3, 0.6)), 0.2, 1e-12);
    const t = timeSteps(1000, 10); expect(t[0]).toBe(0.01); expect(t[t.length - 1]).toBe(1000); close(t[2] / t[1], t[20] / t[19], 1e-9); expect(timeSteps(0, 10)).toEqual([]); expect(timeSteps(0.005, 10)).toEqual([0.005]);
  });
});

describe('creep in structures', () => {
  const frame = (m: Material, loads: LoadPart[], disp: number[] | null = null, turn: (p: V3) => V3 = p => p) => buildModel([...beamChain(turn(v()), turn(v(0, 0, 4)), 3, m, secRect(0.4, 0.4), { id: 'c', ref: turn(v(1, 0, 0)) }), ...beamChain(turn(v(0, 0, 4)), turn(v(6, 0, 4)), 4, m, secRect(0.4, 0.4), { id: 'b', ref: turn(v(0, 0, 1)) }), ...beamChain(turn(v(6, 0, 4)), turn(v(6, 3, 0)), 3, m, secRect(0.4, 0.4), { id: 'd', relStart: 'ry', ref: turn(v(1, 0, 0)) })], [support(turn(v()), 'fixed'), support(turn(v(6, 3, 0)), 'fixed', { disp })], loads);
  it('first theorem: under constant loads the forces of a homogeneous structure stay, and its displacements grow with J', () => {
    for (const law of [ACI, EC2]) {
      const m = con({ ...law, h0: 0.2 } as CreepLaw), r = runAnalysis(frame(m, [lineLoad(v(0, 4e3, -2e4), undefined, { ids: ['b'] })]), { kind: 'staged', shrinkage: false, stages: [st('x', { loads: put('LC1'), days: 2000, age: 14 })], stepsPerDecade: 6 }), f = creepFunctions(m.creep!, m, secRect(0.4, 0.4)), k = f.J(2014, 14) / f.J(14, 14);
      same(last(r).beamQ, r.cases[0].beamQ, 1e-9); same(last(r).reactions, r.cases[0].reactions, 1e-9); same(last(r).u, r.cases[0].u.map(x => x * k), 1e-9); expect(k).toBeGreaterThan(2);
    }
  });
  it('second theorem: under a constant imposed movement all forces relax by the same factor, and the displacements stay', () => {
    const m = con({ ...ACI, h0: 0.2 } as CreepLaw), r = runAnalysis(frame(m, [], [0.01, 0, -0.02, 0, 0, 0]), { kind: 'staged', shrinkage: false, stages: [st('x', { days: 1000 })], stepsPerDecade: 48 }), R = volterraRelaxation(m.creep!, m, 28, 1028, 600);
    same(last(r).beamQ, r.cases[0].beamQ.map(x => x * R), 1e-3); same(last(r).u, r.cases[0].u, 1e-9);
  });
  it('the answer does not depend on the direction of the global axes', () => {
    const x = unit(v(1, 0.5, 0.2)), y = unit(cross(v(0, 0.3, 1), x)), z = cross(x, y), turn = (p: V3) => add(add(mul(x, p.x), mul(y, p.y)), mul(z, p.z)), m = con(ACI), run = (t: (p: V3) => V3) => runAnalysis(frame(m, [lineLoad(t(v(0, 4e3, -2e4)), undefined, { ids: ['b'] })], null, t), { kind: 'staged', stages: [st('c', { add: ['c', 'b', 'd'], days: 100, age: 7 }), st('l', { loads: put('LC1'), days: 900 })] });
    same(last(run(turn)).beamQ, last(run(p => p)).beamQ, 1e-7);
  });
  it('spans made continuous with ACI 209 creep: near the estimate with the aging coefficient (Trost 1967, Bažant 1972)', () => {
    const m = con({ ...ACI, h0: 0.4 } as CreepLaw), s = secRect(0.5, 1), L = 20, els = [...beamChain(v(), v(L, 0, 0), 4, m, s, { id: 'A' }), ...beamChain(v(L + 1, 0, 0), v(2 * L + 1, 0, 0), 4, m, s, { id: 'B' }), beam(v(L, 0, 0), v(L + 1, 0, 0), m, s, { id: 'J' })];
    const model = buildModel(els, [0, L, L + 1, 2 * L + 1].map((x, i) => support(v(x, 0, 0), i % 2 ? 'uy uz rx' : 'ux uy uz rx')), [lineLoad(v(0, 0, -1e4), undefined, { ids: ['A', 'B'] })]);
    const go = (t1: number) => { const r = runAnalysis(model, { kind: 'staged', shrinkage: false, stages: [st('1', { add: ['A', 'B'], loads: put('LC1'), days: t1 - 14, age: 14 }), st('2', { add: ['J'], days: 10000, age: t1 })] }), M = memberForces(model, last(r), 8, 0)[4], M0 = -1e4 * L ** 3 / (4 * (2 * L + 3)); return M / M0; };
    const f = creepFunctions(m.creep!, m, s); let before = 1;
    for (const t1 of [20, 60, 200]) { const X = go(t1), te = t1 + 10000, est = (f.J(te, 14) - f.J(t1, 14)) * f.E(t1) / (1 + 0.8 * (f.J(te, t1) * f.E(t1) - 1)); expect(Math.abs(X / est - 1), `t1 = ${t1}: ${X} and ${est}`).toBeLessThan(0.1); expect(X).toBeLessThan(before); before = X; }
  });
  it('a temperature change of a held creeping member relaxes; steel beside it does not creep', () => {
    const m = con({ ...EC2, h0: 0.2 } as CreepLaw), go = (mat: Material) => runAnalysis(buildModel(beamChain(v(), v(3, 0, 0), 2, mat, secRect(0.4, 0.4), { id: 'a' }), [support(v(), 'fixed'), support(v(3, 0, 0), 'fixed')], [tempLoad(20, 0, 15, null, 'T')]), { kind: 'staged', shrinkage: false, stages: [st('x', { loads: put('T'), days: 1000 })], stepsPerDecade: 48 });
    const r = go(m), R = volterraRelaxation(m.creep!, m, 28, 1028, 600), N = (c: CaseResult) => memberForces(r.model, c, 0, 0); close(N(r.cases[0])[0], -30e9 * 0.16 * 1e-5 * 20, 1e-9); close(N(last(r))[0] / N(r.cases[0])[0], R, 1e-3); close(N(last(r))[4] / N(r.cases[0])[4], R, 1e-3);
    const s = go(STEEL); same(last(s).beamQ, s.cases[0].beamQ, 1e-9);
  });
  it('concrete of two ages: the younger bar sheds load to the older one, and the sum stays', () => {
    const m = con({ ...ACI, h0: 0.2 } as CreepLaw), s = secRect(0.4, 0.4), top = v(0, 0, 3), model = buildModel([beam(v(), top, m, s, { id: 'old', type: 'truss' }), beam(v(), v(0, 0, 1.5), m, s, { id: 'new', type: 'truss' }), beam(v(0, 0, 1.5), top, m, s, { id: 'new', type: 'truss' })], [support(v(), 'fixed'), support(v(0, 0, 1.5), 'ux uy'), support(top, 'ux uy')], [pointLoad(top, v(0, 0, -1e6))]);
    const r = runAnalysis(model, { kind: 'staged', shrinkage: false, stages: [st('o', { add: ['old'], days: 300 }), st('n', { add: ['new'], age: 7, loads: put('LC1'), days: 3000 })] }), N = (c: CaseResult, e: number) => memberForces(model, c, e, 0)[0], c0 = r.cases[2], c1 = last(r);
    close(N(c0, 0) + N(c0, 1), -1e6, 1e-9); close(N(c1, 0) + N(c1, 1), -1e6, 1e-9); expect(Math.abs(N(c1, 0))).toBeGreaterThan(Math.abs(N(c0, 0)) * 1.05);
  });
  it('more time steps converge with the square of the step', () => {
    const m = con({ t: 'rate', phi: 2, tau: 100, sh: 4e-4 }), go = (k: number) => { const r = runAnalysis(buildModel([beam(v(), v(3, 0, 0), m, secRect(0.4, 0.4), { id: 'a' })], [support(v(), 'fixed'), support(v(3, 0, 0), 'fixed')], []), { kind: 'staged', stages: [st('x', { days: 500 })], stepsPerDecade: k }); return memberForces(r.model, last(r), 0, 0)[0]; };
    const f = (t: number) => 2 * (1 - Math.exp(-t / 100)), exact = 30e9 * 0.16 * 2e-4 * (1 - Math.exp(-(f(528) - f(28)))), e = [8, 16, 32].map(k => Math.abs(go(k) - exact)); expect(Math.log2(e[0] / e[1])).toBeGreaterThan(1.8); expect(Math.log2(e[1] / e[2])).toBeGreaterThan(1.8);
  });
  it('shells and solids of a creeping material stay elastic, with a message; high stress gives a warning', () => {
    const m = con(ACI), els = solidBox([0, 1].flatMap(k => [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => v(x, y, k))), [1, 1, 1], m), r = runAnalysis(buildModel(els, pointsOf(els).filter(p => p.z === 0).map(p => support(p, 'ux uy uz')), [gravityLoad(v(0, 0, -1), 'G')]), { kind: 'staged', stages: [st('x', { loads: put('G'), days: 100 })] });
    expect(r.messages.join()).toMatch(/line elements only/); same(last(r).u, r.cases[0].u, 1e-12);
    const q = runAnalysis(buildModel([beam(v(), v(0, 0, 3), m, secRect(0.3, 0.3), { id: 'c' })], [support(v(), 'fixed')], [pointLoad(v(0, 0, 3), v(0, 0, -2e6))]), { kind: 'staged', stages: [st('x', { loads: put('LC1') })] }); expect(q.messages.join()).toMatch(/reaches 74 % of the concrete strength/);
  });
  it('creep and shrinkage can be switched off, and other analyses ignore them', () => {
    const m = con(ACI), model = frame(m, [lineLoad(v(0, 0, -2e4), undefined, { ids: ['b'] })]), r = runAnalysis(model, { kind: 'staged', creep: false, stages: [st('x', { loads: put('LC1'), days: 500 })] }), s = runAnalysis(model, { kind: 'static' }); same(last(r).beamQ, s.cases[0].beamQ, 1e-9); expect(r.staged!.creep).toBe(false);
  });
});

describe('staged results in the app', () => {
  it('the view of a stage keeps only what is in place, and points back to the original elements', () => {
    const m = zoo(), r = runAnalysis(m, { kind: 'staged', stages: [st('a', { add: ['col', 'beam', 'bar', 'slab'], loads: put('DL') }), st('b', { add: ['spr', 'blk'], loads: put('LL') }), st('c', { remove: ['bar'] })] }), a = stageView(r, 0), c = stageView(r, 2);
    expect(a.solids.length).toBe(0); expect(a.beams.length).toBe(8); expect(c.beams.length).toBe(7); expect(c.beams.includes(7)).toBe(false); expect(c.result.model.supports.length).toBe(m.supports.length); expect(a.result.model.supports.length).toBe(4);
    c.beams.forEach((e, i) => { expect(c.result.model.beams[i].id).toBe(m.beams[e].id); same(c.result.cases[0].beamQ.subarray(12 * i, 12 * i + 12), r.cases[2].beamQ.subarray(12 * e, 12 * e + 12), 0); });
    same(c.result.cases[0].solidN!, r.cases[2].solidN!, 0); expect(a.result.model.loads.every(l => l.t === 'gravity')).toBe(true); expect(structuredClone(r).staged!.cases.length).toBe(3);
  });
  it('components: materials with creep, stages and analysis in a saved file', async () => {
    const g = new GB('t', 't'), n = (k: string, t: string, consts: any = {}) => g.n(k, t, 0, 0, { consts });
    n('sec', 'fe.sec.rect', { Width: 400, Depth: 800 }); n('cr', 'fe.creep.ec2', { Humidity: 60 }); n('l1', 'crv.line', { A: v(), B: v(12, 0, 0) }); n('l2', 'crv.line', { A: v(12, 0, 0), B: v(24, 0, 0) }); n('b1', 'fe.beam', { ID: 'A', Size: 3 }); n('b2', 'fe.beam', { ID: 'B', Size: 3 });
    n('s1', 'fe.support', { Point: v(), Conditions: 'ux uy uz rx' }); n('s2', 'fe.support', { Point: v(12, 0, 0), Conditions: 'uy uz' }); n('s3', 'fe.support', { Point: v(24, 0, 0), Conditions: 'uy uz' }); n('w', 'fe.load.gravity', { Case: 'DL' }); n('m', 'fe.assemble');
    n('st1', 'fe.stage', { Name: 'Span 1', Add: ['A'], Loads: ['DL'], Days: 28 }); n('st2', 'fe.stage', { Name: 'Span 2', Add: ['B'], Days: 1000 }); n('a', 'fe.staged', { Monitor: v(6, 0, 0), Snapshots: 1 }); n('v', 'fe.view'); n('t', 'fe.res.table', { Table: 21 }); n('cv', 'fe.creep.curve', { Ages: [28, 1000] });
    for (const [a, b, i] of [['sec', 'b1', 'Section'], ['sec', 'b2', 'Section'], ['cr', 'b1', 'Material'], ['cr', 'b2', 'Material'], ['l1', 'b1', 'Curve'], ['l2', 'b2', 'Curve'], ['b1', 'm', 'Elements'], ['b2', 'm', 'Elements'], ['s1', 'm', 'Supports'], ['s2', 'm', 'Supports'], ['s3', 'm', 'Supports'], ['w', 'm', 'Loads'], ['m', 'a', 'Model'], ['st1', 'a', 'Stages'], ['st2', 'a', 'Stages'], ['a', 'v', 'Result'], ['a', 't', 'Result'], ['cr', 'cv', 'Material'], ['sec', 'cv', 'Section']]) g.w(a, b, i);
    const p = JSON.parse(JSON.stringify(g.p)), e = new Engine(); await e.run(p);
    for (const q of p.graph.nodes) expect(e.status(q.id).state, `${q.type}: ${e.status(q.id).messages}`).not.toBe('error');
    const o = (k: string, i: number) => e.outputs(g.ids[k])[i].allItems() as any[];
    expect(o('a', 1)).toEqual(['1 Span 1, start (day 0)', expect.stringMatching(/^1 Span 1, day/), '1 Span 1, end (day 28)', '2 Span 2, start (day 28)', expect.stringMatching(/^2 Span 2, day/), '2 Span 2, end (day 1028)']);
    expect(o('a', 2).length).toBe(o('a', 3).length); expect(o('t', 0).length).toBe(7); close(o('cv', 4)[0], 2 * 400 * 800 / 2400, 1e-9); expect(o('cv', 0)[0]).toBe(0);
    // Span 1 alone at the start: 5 w L⁴/(384 E I) with the modulus at 7 days.
    const f = creepFunctions({ t: 'ec2', RH: 60, h0: 0, ts: 7, cls: 'N', fcm: 0 }, { ...C0, fy: 30e6 }, secRect(0.4, 0.8)), w = 0.32 * 2500 * 9.80665; close(o('a', 3)[0], -5 * w * 12 ** 4 / (384 * 33e9 * 0.4 * 0.8 ** 3 / 12) / f.E(7) * 1000, 1e-6);
  });
});
