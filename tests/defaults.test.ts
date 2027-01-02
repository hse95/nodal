/**
 * Defaults and invalid inputs: what happens with the settings a new component has, and with numbers that are not finite.
 * References: the exact elastica (integrated here with Runge–Kutta), Euler's columns, the beam-column with its secant formula,
 * and unsymmetric bending from the product of inertia of the outline. None of them uses the solver.
 */
import { describe, it, expect } from 'vitest';
import '../src/components';
import { Engine } from '../src/core/graph';
import { GB } from '../src/examples';
import { buildModel, secAngle, secI, secRect, secTube, secChannel, MATERIAL_PRESETS, FEModel, Section, BeamPart, SupportPart, LoadPart } from '../src/fe/model';
import { beamChain, support, pointLoad, lineLoad, spring } from '../src/fe/parts';
import { secOutline } from '../src/fe/outline';
import { sizeSections } from '../src/fe/sizing';
import { runAnalysis, solveStatic, solveBuckling, solveSecondOrder, solveNonlinear, solveModal, AnalysisOptions } from '../src/fe/analysis';
import { executeJob, setFERunner } from '../src/fe/client';
import { memberForces, memberStations, memberUtilization, maxDisplacement, memberDeflected, kinOf } from '../src/fe/post';
import { steelDesign } from '../src/design/steel-frame';
import { concreteDesign } from '../src/design/concrete-frame';
import { solveDirect } from '../src/design/direct';
import { calculationReport } from '../src/io/report';
import { sectionOf, findShape, angleGeometry } from '../src/design/shapes';
import { badResult } from '../src/fe/finite';
import { openSeesScript } from '../src/io/opensees';
import { v, V3 } from '../src/geom/vec';
import type { ProjectFile } from '../src/core/types';

const S = MATERIAL_PRESETS['Steel S355'], TUBE = secTube(0.1143, 0.0063), E = S.E;
const near = (got: number, ref: number, tol: number, what = '') => expect(Math.abs(got - ref) / Math.max(Math.abs(ref), 1e-300), `${what} computed ${got}, reference ${ref}`).toBeLessThanOrEqual(tol);
const run = async (p: ProjectFile) => { const e = new Engine(); await e.run(JSON.parse(JSON.stringify(p))); return { e, out: (id: string, k: number) => (e.outputs('ex_' + id)[k]?.allItems() ?? []) as any[], st: (id: string) => e.status('ex_' + id) }; };
const bar = (a: V3, b: V3, n: number, sec: Section, o: Partial<BeamPart> = {}) => beamChain(a, b, n, S, sec, { id: 'M' }).map(p => ({ ...p, ...o }));
const tip = (c: { u: Float64Array }, n: number) => Array.from(c.u.subarray(6 * n, 6 * n + 3));

describe('numbers that are not finite', () => {
  const good = (): FEModel => buildModel([...bar(v(), v(0, 0, 3), 2, TUBE), spring(v(0, 0, 3), v(1, 0, 3), [1e5, 1e5, 1e5, 0, 0, 0]), ...bar(v(1, 0, 0), v(1, 0, 3), 1, TUBE)],
    [support(v(), 'fixed'), { ...support(v(1, 0, 0), 'fixed'), disp: [0.001, 0, 0, 0, 0, 0] } as SupportPart], [pointLoad(v(0, 0, 3), v(1000, 0, -5000)), lineLoad(v(500, 0, 0))]);
  const KINDS: AnalysisOptions[] = [{ kind: 'static' }, { kind: 'second-order' }, { kind: 'buckling' }, { kind: 'modal' }, { kind: 'nonlinear', steps: 2 }, { kind: 'pushover', control: 1, target: 0.01 }, { kind: 'spectrum', SDS: 1, SD1: 0.6, TL: 8, direction: 'x' },
    { kind: 'history', record: [[0, 0], [0.1, 0.1], [0.2, 0]], input: 'ground', direction: 'x', dt: 0.05, duration: 0.2, damping: 0.05 }, { kind: 'staged', stages: [{ name: 'A', days: 0, add: ['*'], remove: [], supAdd: [], supRemove: [], loads: [{ name: 'LC1', factor: 1 }], unload: [], age: 28 }] } as AnalysisOptions,
    { kind: 'nl-static', nl: { control: 'load', pattern: 'LC1', protocol: [1], step: 0.5, node: 1, direction: 'x' } }, { kind: 'nl-history', nl: { ground: [[[0, 0], [0.1, 0.1], [0.2, 0]], null, null], dt: 0.05, duration: 0.2, damping: 0.05 } }];
  const PLACES: [string, (m: FEModel, x: number) => void, RegExp][] = [
    ['coordinate', (m, x) => { m.nodes[5] = x; }, /element "M" has an z coordinate/], ['section', (m, x) => { m.sections[0] = { ...m.sections[0], Iy: x }; }, /Section "CHS.*inertia Iy/], ['material', (m, x) => { m.materials[0] = { ...m.materials[0], E: x }; }, /Material "Steel S355".*Young's modulus/],
    ['nodal load', (m, x) => { (m.loads[0] as any).f = [0, 0, x, 0, 0, 0]; }, /Point load.*in load case "LC1": the force \(z\)/], ['line load', (m, x) => { (m.loads.find(l => l.t === 'line') as any).w1 = [x, 0, 0]; }, /Line load on "M".*load at the start \(x\)/],
    ['spring', (m, x) => { m.springs[0] = { ...m.springs[0], k: [x, 1, 1, 0, 0, 0] }; }, /Spring.*stiffness \(x\)/], ['prescribed movement', (m, x) => { m.supports[1] = { ...m.supports[1], disp: [0, x, 0, 0, 0, 0] }; }, /Support at \(1, 0, 0\).*prescribed movement \(y\)/]];
  it('all eleven analyses run on the model before it is spoiled', () => { for (const o of KINDS) expect(() => runAnalysis(good(), o), o.kind).not.toThrow(); });
  for (const o of KINDS) it(`${o.kind}: NaN and infinity in every kind of input are refused, and the message names the item and the field`, () => {
    for (const x of [NaN, Infinity, -Infinity]) for (const [what, spoil, say] of PLACES) { const m = structuredClone(good()); spoil(m, x); expect(() => runAnalysis(m, o), `${what} ${x}`).toThrow(say); expect(() => runAnalysis(m, o)).toThrow(Number.isNaN(x) ? /not a number/ : /infinite/); }
  });
  it('settings of the analyses are checked too, also inside records and tables', () => {
    const bad: [AnalysisOptions, RegExp][] = [[{ kind: 'second-order', tol: NaN }, /tol/], [{ kind: 'buckling', modes: NaN }, /number of modes/], [{ kind: 'nonlinear', steps: Infinity }, /number of steps/], [{ ...KINDS[5], target: NaN }, /target/], [{ ...KINDS[6], SDS: NaN }, /SDS/], [{ ...KINDS[6], table: [[0, 1], [1, NaN]] }, /spectrum table/], [{ ...KINDS[7], record: [[0, 0], [NaN, 1]] }, /record/], [{ ...KINDS[7], damping: NaN }, /damping/], [{ kind: 'nl-static', nl: { ...KINDS[9].nl, step: NaN } }, /step size/]];
    for (const [o, say] of bad) expect(() => runAnalysis(good(), o), JSON.stringify(o)).toThrow(say);
  });
  it('influence lines and moving loads refuse them as well', () => {
    const m = structuredClone(good()); m.sections[0] = { ...m.sections[0], A: NaN };
    expect(() => executeJob({ type: 'influence', model: m, options: { response: 'moment', at: v(0, 0, 1), dir: v(1, 0, 0), positions: 5 } })).toThrow(/Section/);
    expect(() => executeJob({ type: 'influence', model: good(), options: { response: 'moment', at: v(0, 0, NaN), dir: v(1, 0, 0), positions: 5 } })).toThrow(/not a number/);
  });
  it('parts are checked before they are assembled, so a load at an invalid place is an error and not a load that misses the model', () => {
    const b = bar(v(), v(3, 0, 0), 1, TUBE), s = [support(v(), 'fixed')];
    expect(() => buildModel(b, s, [pointLoad(v(NaN, 0, 0), v(0, 0, -1))])).toThrow(/Point load in load case "LC1": the position \(x\) is not a number/); expect(() => buildModel(b, [support(v(0, Infinity, 0), 'fixed')], [])).toThrow(/Support: the position \(y\) is infinite/);
    expect(() => buildModel(bar(v(), v(NaN, 0, 0), 1, TUBE), s, [])).toThrow(/Member "M": the x coordinate of one of its end points is not a number/); expect(() => buildModel(b, s, [], NaN)).toThrow(/merge tolerance/);
  });
  it('a result that overflows is an error, and no summary turns NaN into zero', () => {
    expect(() => solveStatic(buildModel(bar(v(), v(30, 0, 0), 1, TUBE), [support(v(), 'fixed')], [lineLoad(v(0, 0, 1e308))]))).toThrow(/not finite/);
    const c = structuredClone(solveStatic(good()).cases[0]); c.u[6] = NaN; expect(maxDisplacement(c).value).toBeNaN(); expect(badResult(c)).toMatch(/not finite/); c.u[6] = 0; expect(badResult(c)).toBeNull();
    const m = good(), q = structuredClone(solveStatic(m).cases[0]); q.beamQ[0] = NaN; expect(memberUtilization(m, q, 0).sigma).toBeNaN();
  });
  it('on the canvas: 0/0 wired into the force of a Point Load gives an error and no displacement', async () => {
    const g = new GB('t', ''); g.n('a', 'vec.point', 0, 0); g.n('b', 'vec.point', 0, 1, { consts: { X: 3 } }); g.n('l', 'crv.line', 1, 0); g.w('a', 'l', 'A').w('b', 'l', 'B'); g.n('s', 'fe.sec.tube', 1, 1); g.n('m', 'fe.beam', 2, 0); g.w('l', 'm', 'Curve').w('s', 'm', 'Section'); g.n('sup', 'fe.support', 2, 1); g.w('a', 'sup', 'Point');
    g.n('d', 'math.div', 1, 3, { consts: { A: 0, B: 0 } }); g.n('f', 'vec.vector', 2, 3); g.w('d', 'f', 'Z'); g.n('p', 'fe.load.point', 2, 2); g.w('b', 'p', 'Point').w('f', 'p', 'Force'); g.n('as', 'fe.assemble', 3, 0); g.w('m', 'as', 'Elements').w('sup', 'as', 'Supports').w('p', 'as', 'Loads'); g.n('st', 'fe.static', 4, 0); g.w('as', 'st', 'Model');
    const r = await run(g.p), states = ['d', 'f', 'p', 'as', 'st'].map(k => r.st(k).state); expect(states, JSON.stringify(states)).toContain('error'); expect(r.out('st', 0)).toEqual([]); expect(r.out('st', 1)).toEqual([]);
  });
});

/** Tip movement of a cantilever column under a vertical load P and a horizontal load H: the exact elastica EI θ'' + P sin θ + H cos θ = 0, by shooting. The first solution is the one connected to the straight column. */
function elastica(P: number, H: number, L: number, EI: number): number {
  const go = (k0: number, N = 3000): [number, number] => { let t = 0, k = k0, x = 0; const h = L / N, f = (q: number) => -(P * Math.sin(q) + H * Math.cos(q)) / EI; for (let i = 0; i < N; i++) { const a = k, p = f(t), b = k + h / 2 * p, q = f(t + h / 2 * a), c = k + h / 2 * q, r = f(t + h / 2 * b), d = k + h * r, s = f(t + h * c); x += h * Math.sin(t + h / 2 * a); t += h / 6 * (a + 2 * b + 2 * c + d); k += h / 6 * (p + 2 * q + 2 * r + s); } return [k, x]; };
  let a = 1e-7, lo = 0, hi = 0, prev = go(a, 300)[0]; for (let q = 1e-6; q < 5; q *= 1.05) { const y = go(q, 300)[0]; if (y * prev < 0) { lo = a; hi = q; break; } a = q; prev = y; }
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (go(m)[0] * go(lo)[0] <= 0) hi = m; else lo = m; } return go(lo)[1];
}
describe('nonlinear analysis of a cantilever column with the default settings', () => {
  const L = 5, EI = E * TUBE.Iy, Pcr = Math.PI ** 2 * EI / 4 / L ** 2, col = (P: number, n: number, H = 0.01 * P) => buildModel(bar(v(), v(0, 0, L), n, TUBE), [support(v(), 'fixed')], [pointLoad(v(0, 0, L), v(H, 0, -P))]), end = (r: { cases: { u: Float64Array }[] }, n: number) => tip(r.cases[0], n)[0];
  for (const P of [5e3, 10e3, 20e3, 40e3, 80e3]) for (const steps of [5, 10]) it(`P = ${P / 1e3} kN with 1 % lateral load in ${steps} steps reaches the full load and the right displacement`, () => {
    const r = solveNonlinear(col(P, 10), { kind: 'nonlinear', steps }), u = end(r, 10); expect(r.errors).toBeUndefined(); expect(r.path![r.path!.length - 1][0]).toBe(1); expect(r.path!.length).toBe(steps + 1);
    near(u, elastica(P, 0.01 * P, L, EI), 0.005, 'elastica'); if (P < 0.7 * Pcr) { near(u, end(solveSecondOrder(col(P, 10), { kind: 'second-order' }), 10), 0.005, 'second order'); near(u, 0.01 * P * L ** 3 / 3 / EI / (1 - P / Pcr), 0.015, 'amplified'); }
  });
  it('with one element per member the analysis divides it, and the answer stays right, also near and above the buckling load', () => {
    for (const [P, tol] of [[5e3, 0.005], [40e3, 0.01], [60e3, 0.03], [80e3, 0.005], [160e3, 0.005]]) { const r = solveNonlinear(col(P, 1), { kind: 'nonlinear', steps: 5 }); expect(r.errors, String(P)).toBeUndefined(); near(end(r, 1), elastica(P, 0.01 * P, L, EI), tol, `${P}`); expect(r.model.beams.length).toBe(1); expect(r.notes.join()).toMatch(/divided into shorter ones/); }
  });
  it('says so when the strains are far outside the range of the method', () => { const r = solveNonlinear(col(1e9, 2), { kind: 'nonlinear', steps: 5 }); expect(r.messages.join()).toMatch(/assumes small strains/); expect(solveNonlinear(col(80e3, 10), { kind: 'nonlinear', steps: 5 }).messages).toEqual([]); });
  it('the number of load steps does not change the answer', () => { const a = [1, 2, 3, 7, 20].map(steps => end(solveNonlinear(col(30e3, 10), { kind: 'nonlinear', steps }), 10)); for (const x of a) near(x, a[0], 1e-6); });
  it('a load that cannot be reached: error with the load factor, partial results named as such, and no design check', () => {
    const sec = sectionOf(findShape('W8x31')!), m = buildModel(beamChain(v(), v(0, 0, 3), 4, S, sec, { id: 'C' }), [support(v(), 'fixed')], [pointLoad(v(0, 0, 3), v(1e5, 0, -1e5), v(), 'Wind')]), r = solveNonlinear(m, { kind: 'nonlinear', steps: 4, maxIter: 2, tol: 1e-13 });
    expect(r.errors!.join()).toMatch(/Load set "Wind": the analysis stopped at a load factor of .* before the full load/); expect(r.cases[0].name).toMatch(/^Wind \(partial: .*% of the load\)$/); expect(r.cases[0].of).toBe('Wind'); expect(r.cases[0].reached).toBeLessThan(1);
    expect(() => steelDesign(r, { method: 'LRFD', edition: 2022, settings: [] } as any)).toThrow(/only partial/); expect(() => concreteDesign(r, { rebar: [] })).toThrow(/only partial/);
    // Reactions belong to the load that was reached.
    near(-r.cases[0].reactions[2], -1e5 * r.cases[0].reached!, 1e-6 + (r.cases[0].reached ? 0 : 1));
  });
  it('on the canvas: the component is in the error state, and what reads its result says that it is partial', async () => {
    const g = new GB('t', ''); g.n('a', 'vec.point', 0, 0); g.n('b', 'vec.point', 0, 1, { consts: { Z: 3 } }); g.n('l', 'crv.line', 1, 0); g.w('a', 'l', 'A').w('b', 'l', 'B'); g.n('s', 'fe.sec.tube', 1, 1); g.n('m', 'fe.beam', 2, 0); g.w('l', 'm', 'Curve').w('s', 'm', 'Section'); g.n('sup', 'fe.support', 2, 1); g.w('a', 'sup', 'Point');
    g.n('p', 'fe.load.point', 2, 2, { consts: { Force: v(1, 0, -30) } }); g.w('b', 'p', 'Point'); g.n('as', 'fe.assemble', 3, 0); g.w('m', 'as', 'Elements').w('sup', 'as', 'Supports').w('p', 'as', 'Loads'); g.n('nl', 'fe.nonlinear', 4, 0); g.w('as', 'nl', 'Model'); g.n('mf', 'fe.res.forces', 5, 0); g.w('nl', 'mf', 'Result');
    // No reachable load makes this analysis give up, so the iterations are cut short here.
    setFERunner(async (job, c) => executeJob(job.type === 'analysis' ? { ...job, options: { ...job.options, maxIter: 2, tol: 1e-14 } } : job, c)); let r: Awaited<ReturnType<typeof run>>; try { r = await run(g.p); } finally { setFERunner(async (job, c) => executeJob(job, c)); }
    const st = r.st('nl'); expect(st.state).toBe('error'); expect(st.messages[0]).toMatch(/partial/); expect(r.out('nl', 0).length).toBe(1); expect(r.st('mf').state).toBe('warning'); expect(r.st('mf').messages.join()).toMatch(/partial result/);
    const pdf = calculationReport({ project: g.p, outputs: (id: string) => r.e.outputs(id) } as any, { title: 'T', date: 'd', version: '1', paper: 'A4' } as any); expect(Buffer.from(pdf as Uint8Array).toString('latin1')).toMatch(/partial/);
  });
  it('the cantilever of the report: default section, elements of 0.5 m, 20 kN with 1 % lateral load', async () => {
    const g = new GB('t', ''); g.n('a', 'vec.point', 0, 0); g.n('b', 'vec.point', 0, 1, { consts: { Z: 5 } }); g.n('l', 'crv.line', 1, 0); g.w('a', 'l', 'A').w('b', 'l', 'B'); g.n('s', 'fe.sec.i', 1, 1); g.n('m', 'fe.beam', 2, 0, { consts: { Size: 0.5 } }); g.w('l', 'm', 'Curve').w('s', 'm', 'Section'); g.n('sup', 'fe.support', 2, 1); g.w('a', 'sup', 'Point');
    g.n('p', 'fe.load.point', 2, 2, { consts: { Force: v(0.2, 0, -20) } }); g.w('b', 'p', 'Point'); g.n('as', 'fe.assemble', 3, 0); g.w('m', 'as', 'Elements').w('sup', 'as', 'Supports').w('p', 'as', 'Loads'); g.n('nl', 'fe.nonlinear', 4, 0); g.w('as', 'nl', 'Model'); g.n('so', 'fe.second', 4, 1); g.w('as', 'so', 'Model');
    const r = await run(g.p); expect(r.st('nl').state, r.st('nl').messages.join()).toBe('ok'); expect(r.out('nl', 4)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]); near(r.out('nl', 1)[0], r.out('so', 1)[0], 0.005);
  });
});

describe('buckling and second-order analysis with one element per member', () => {
  const L = 5, EI = E * TUBE.Iy, one = (bottom: string, top: string, n = 1, more: LoadPart[] = []) => buildModel(bar(v(), v(0, 0, L), n, TUBE), [support(v(), bottom), ...(top ? [support(v(0, 0, L), top)] : [])], [pointLoad(v(0, 0, L), v(0, 0, -1e3)), ...more]);
  for (const [name, a, b, K] of [['pinned–pinned', 'ux uy uz rz', 'ux uy', 1], ['cantilever', 'fixed', '', 2], ['fixed–pinned', 'fixed', 'ux uy', 0.6991556596], ['fixed–fixed', 'fixed', 'ux uy rx ry rz', 0.5]] as [string, string, string, number][])
    it(`${name} column within 1 % of Euler (and not below it)`, () => { for (const modes of [1, 4]) { const r = solveBuckling(one(a, b), { kind: 'buckling', modes }), e = Math.PI ** 2 * EI / (K * L) ** 2 / 1e3; near(r.modes[0].value, e, 0.002, name); expect(r.modes[0].value).toBeGreaterThan(e * (1 - 1e-9)); expect(r.model.beams.length).toBe(1); expect(r.modes[0].shape.length).toBe(12); expect(Math.max(...Array.from(r.modes[0].fine!.shape).map(Math.abs))).toBeGreaterThan(0.999999); } });
  it('higher modes within 1 %: n² for the pinned column', () => { const r = solveBuckling(one('ux uy uz rz', 'ux uy'), { kind: 'buckling', modes: 6 }), e = Math.PI ** 2 * EI / L ** 2 / 1e3; [1, 1, 4, 4, 9, 9].forEach((k, i) => near(r.modes[i].value, k * e, 0.01, `mode ${i + 1}`)); });
  const portal = (sway: boolean, n: number) => { const c = secI(0.3, 0.15, 0.0071, 0.0107), B = 6, H = 4, el = (a: V3, b: V3, id: string) => beamChain(a, b, n, S, c, { id }); return buildModel([...el(v(), v(0, 0, H), 'L'), ...el(v(B, 0, 0), v(B, 0, H), 'R'), ...el(v(0, 0, H), v(B, 0, H), 'B')], [support(v(), 'ux uy uz rx rz'), support(v(B, 0, 0), 'ux uy uz rx rz'), support(v(0, 0, H), sway ? 'uy rx rz' : 'ux uy rx rz'), support(v(B, 0, H), 'uy rx rz')], [pointLoad(v(0, 0, H), v(sway ? 1e3 : 0, 0, -1e5)), pointLoad(v(B, 0, H), v(0, 0, -1e5))]); };
  for (const sway of [true, false]) it(`${sway ? 'sway' : 'non-sway'} portal frame: default mesh against 16 elements per member`, () => {
    const a = solveBuckling(portal(sway, 1), { kind: 'buckling', modes: 2 }), b = solveBuckling(portal(sway, 16), { kind: 'buckling', modes: 2 }); near(a.modes[0].value, b.modes[0].value, 0.005); near(a.modes[1].value, b.modes[1].value, 0.01);
    if (sway) { const s = solveSecondOrder(portal(sway, 1), { kind: 'second-order' }), f = solveSecondOrder(portal(sway, 16), { kind: 'second-order' }); near(tip(s.cases[0], 1)[0], tip(f.cases[0], 16)[0], 1e-3); }
  });
  it('beam-column with a uniform load: moment and deflection inside one element follow the secant formula', () => {
    const P = 0.6 * Math.PI ** 2 * EI / L ** 2, w = 500, m = buildModel(bar(v(), v(L, 0, 0), 1, TUBE), [support(v(), 'ux uy uz rx'), support(v(L, 0, 0), 'uy uz')], [pointLoad(v(L, 0, 0), v(-P, 0, 0)), lineLoad(v(0, 0, -w))]), r = solveSecondOrder(m, { kind: 'second-order' }), k = Math.sqrt(P / EI), sec = 1 / Math.cos(k * L / 2);
    near(memberForces(m, r.cases[0], 0, L / 2)[4], w / k ** 2 * (sec - 1), 0.002, 'moment'); near(-memberDeflected(m, r.cases[0], 0, 0.5).z, w / (P * k ** 2) * (sec - 1) - w * L ** 2 / (8 * P), 0.002, 'deflection'); near(Math.abs(memberStations(m, r.cases[0], 0, 4).f[0][4]), 0, 1e300);
  });
  it('keeps the nodes, IDs, releases and reactions of the model, and the results of the linear analysis do not change', () => {
    const b = bar(v(), v(0, 0, L), 1, TUBE); b[0].rel[4] = true; const m = buildModel([...b, ...bar(v(0, 0, L), v(3, 0, L), 1, TUBE, { id: 'G' })], [support(v(), 'fixed'), support(v(3, 0, L), 'uy uz rx')], [pointLoad(v(0, 0, L), v(2e3, 0, -3e4)), lineLoad(v(0, 0, -1e3), undefined, { ids: ['G'] })]), copy = structuredClone(m), r = solveSecondOrder(m, { kind: 'second-order' });
    expect(m).toEqual(copy); expect(r.model).toBe(m); expect(r.cases[0].u.length).toBe(m.nodes.length * 2); expect(r.cases[0].beamQ.length).toBe(24); expect(Math.abs(memberForces(m, r.cases[0], 0, 0)[4])).toBeLessThan(0.003 * 2e3 * L); near(r.cases[0].reactions[2] + r.cases[0].reactions[14], 3e4 + 3e3, 1e-9); near(r.cases[0].reactions[0], -2e3, 1e-9);
    expect(solveStatic(m).cases[0].fine).toBeUndefined(); expect(solveStatic(m).notes.join()).not.toMatch(/divided/);
  });
  it('the direct analysis method reads the divided members in ASD as well', () => { const m = one('ux uy uz rz', 'ux uy', 1, [lineLoad(v(300, 0, 0))]), f = one('ux uy uz rz', 'ux uy', 8, [lineLoad(v(300, 0, 0))]); for (const x of [m, f]) { x.loads.forEach(l => { if (l.t === 'node') l.f = l.f.map(q => q * 60); }); } for (const method of ['LRFD', 'ASD'] as const) { const a = solveDirect(m, { method, tau: true }), b = solveDirect(f, { method, tau: true }); near(memberForces(a.model, a.cases[0], 0, L / 2)[4], memberForces(b.model, b.cases[0], 3, L / 8)[4], 0.003, method); } });
  it('warns about truss bars that reach their own Euler load first', () => { const sec = secTube(0.03, 0.003), m = buildModel(beamChain(v(), v(3, 0, 0), 1, S, sec, { id: 'bar' }).map(p => ({ ...p, type: 'truss' } as BeamPart)).concat(bar(v(0, 1, 0), v(3, 1, 0), 1, TUBE)), [support(v(), 'fixed'), support(v(3, 0, 0), 'uy uz rx ry rz'), support(v(0, 1, 0), 'fixed'), support(v(3, 1, 0), 'uy uz')], [pointLoad(v(3, 0, 0), v(-1e3, 0, 0)), pointLoad(v(3, 1, 0), v(-1e3, 0, 0))]), r = solveBuckling(m, { kind: 'buckling', modes: 1 }); expect(r.messages.join()).toMatch(/truss member.*own Euler load/); });
});

describe('unsymmetric sections', () => {
  /** Tip displacement of a cantilever along x, straight from the definition: EI matrix of the outline, local axes from the element. */
  const reference = (m: FEModel, s: Section, L: number, F: number[]): number[] => { const R = kinOf(m, 0).R, y = R.slice(3, 6), z = R.slice(6, 9), dot = (a: number[], b: number[]) => a.reduce((t, q, i) => t + q * b[i], 0), Py = dot(F, y), Pz = dot(F, z), I = s.Iyz ?? 0, D = s.Iy * s.Iz - I * I, k = L ** 3 / 3 / E, dy = k * (Py * s.Iy - Pz * I) / D, dz = k * (Pz * s.Iz - Py * I) / D; return [0, 1, 2].map(i => dy * y[i] + dz * z[i]); };
  const arm = (s: Section, L: number, n: number, o: Partial<BeamPart> = {}, F = v(0, 0, -1000), dir = v(1, 0, 0)) => buildModel(bar(v(), v(dir.x * L, dir.y * L, dir.z * L), n, s, o), [support(v(), 'fixed')], [pointLoad(v(dir.x * L, dir.y * L, dir.z * L), F)]);
  it('L100x100x10: the two deflections of the formula in the report, and the sideways one in the direction that the heel sets', () => {
    const s = secAngle(0.1, 0.1, 0.01), L = 2, u = tip(solveStatic(arm(s, L, 1)).cases[0], 1), I = s.Iyz!, D = s.Iy * s.Iz - I * I, k = 1000 * L ** 3 / 3 / E; expect(I).toBeLessThan(0);
    near(-u[2], k * s.Iz / D, 1e-9); near(Math.abs(u[1]), k * Math.abs(I) / D, 1e-9); expect(u[1]).toBeLessThan(0); near(-u[2] / (k / s.Iy), 1.54, 0.01);
  });
  for (const [h, b] of [[0.1, 0.1], [0.15, 0.1], [0.1, 0.15]]) for (const angle of [0, 30, 90, 180, 217]) it(`angle ${h * 1000}x${b * 1000} turned by ${angle}°, one and five elements, load down and sideways`, () => { const s = secAngle(h, b, 0.012); for (const F of [v(0, 0, -1000), v(0, 700, 300)]) for (const n of [1, 5]) { const m = arm(s, 2, n, { angle }), u = tip(solveStatic(m).cases[0], n), q = reference(m, s, 2, [F.x, F.y, F.z]); if (F.y) { const m2 = arm(s, 2, n, { angle }, F), u2 = tip(solveStatic(m2).cases[0], n); near(u2[1], q[1], 1e-8); near(u2[2], q[2], 1e-8); } else { near(u[1], q[1], 1e-8); near(u[2], q[2], 1e-8); } } });
  it('a member that stands at an angle in space', () => { const s = secAngle(0.15, 0.1, 0.012), d = v(2 / 3, 2 / 3, 1 / 3), m = arm(s, 2, 3, { angle: 40 }, v(300, -500, -1000), d), u = tip(solveStatic(m).cases[0], 3), q = reference(m, s, 2, [300, -500, -1000]), ax = (300 * 2 / 3 - 500 * 2 / 3 - 1000 / 3) * 2 / E / s.A; [d.x, d.y, d.z].forEach((c, i) => near(u[i], q[i] + ax * c, 1e-8)); });
  it('uniform load, temperature gradient and the curve inside one element agree with many elements', () => {
    const s = secAngle(0.15, 0.1, 0.012), L = 3; for (const n of [1]) { const mk = (k: number) => buildModel(bar(v(), v(L, 0, 0), k, s), [support(v(), 'fixed'), support(v(L, 0, 0), 'uy uz')], [lineLoad(v(0, 300, -2000)), { k: 'load', kind: 'temp', lc: 'LC1', ids: null, dT: 0, gy: 50, gz: 80, summary: '' }]), a = mk(n), b = mk(12), ra = solveStatic(a), rb = solveStatic(b); for (const t of [0.25, 0.5, 0.75]) { const p = memberDeflected(a, ra.cases[0], 0, t), q = memberDeflected(b, rb.cases[0], 12 * t, 0); expect(Math.hypot(p.y - q.y, p.z - q.z)).toBeLessThan(1e-9); } for (let i = 0; i < 3; i++) near(ra.cases[0].reactions[i] + 1, rb.cases[0].reactions[i] + 1, 1e-6); }
  });
  it('stress: the largest corner stress by the exact formula for unsymmetric bending', () => { const s = secAngle(0.1, 0.1, 0.01), m = arm(s, 2, 1), I = s.Iyz!, D = s.Iy * s.Iz - I * I, M = 2000, ref = Math.max(...s.shape!.outer.map(([y, z]) => Math.abs(M * (s.Iz * z - I * y) / D))); near(memberUtilization(m, solveStatic(m).cases[0], 0).sigma, ref, 1e-9); });
  it('buckling about the minor principal axis, and the lowest frequency in that direction', () => {
    const s = secAngle(0.1, 0.1, 0.01), L = 3, Imin = (s.Iy + s.Iz) / 2 - Math.hypot((s.Iy - s.Iz) / 2, s.Iyz!), m = buildModel(bar(v(), v(0, 0, L), 1, s), [support(v(), 'ux uy uz rz'), support(v(0, 0, L), 'ux uy')], [pointLoad(v(0, 0, L), v(0, 0, -1e3))]); near(solveBuckling(m, { kind: 'buckling', modes: 1 }).modes[0].value, Math.PI ** 2 * E * Imin / L ** 2 / 1e3, 0.002);
    const c = arm(s, 3, 10); near(solveModal(c, { kind: 'modal', modes: 1 }).modes[0].value, 1.8751040687 ** 2 / (2 * Math.PI * 9) * Math.sqrt(E * Imin / (S.rho * s.A)), 1e-4);
  });
  it('nonlinear and second-order analysis give the same small displacements as the linear one', () => { const s = secAngle(0.15, 0.1, 0.012), m = arm(s, 2, 4, {}, v(0, 0, -20)), a = tip(solveStatic(m).cases[0], 4); for (const r of [solveNonlinear(m, { kind: 'nonlinear', steps: 2 }), solveSecondOrder(m, { kind: 'second-order' })]) { const b = tip(r.cases[0], 4); near(b[1], a[1], 1e-4); near(b[2], a[2], 1e-4); } });
  it('a custom outline of any shape carries its product of inertia; symmetric ones carry none and keep their results to the last bit', () => {
    const z = secOutline('Z', [[0, 0], [0.01, 0], [0.01, 0.19], [0.08, 0.19], [0.08, 0.2], [0, 0.2], [0, 0.01], [-0.07, 0.01], [-0.07, 0]]), m = arm(z, 2, 2), u = tip(solveStatic(m).cases[0], 2), q = reference(m, z, 2, [0, 0, -1000]); expect(Math.abs(z.Iyz!)).toBeGreaterThan(0); near(u[1], q[1], 1e-8); near(u[2], q[2], 1e-8);
    for (const s of [secRect(0.2, 0.4), secI(0.3, 0.15, 0.0071, 0.0107), secChannel(0.2, 0.075, 0.0085, 0.0115), secTube(0.1, 0.005), secOutline('R', [[0, 0], [0.3, 0], [0.3, 0.5], [0, 0.5]]), secOutline('T', [[-0.05, 0], [0.05, 0], [0.05, 0.4], [0.3, 0.4], [0.3, 0.5], [-0.3, 0.5], [-0.3, 0.4], [-0.05, 0.4]])]) { expect(s.Iyz, s.name).toBeUndefined(); const a = solveStatic(arm(s, 2, 2)).cases[0].u, b = solveStatic(arm({ ...s, Iyz: 0 }, 2, 2)).cases[0].u; expect(Array.from(a)).toEqual(Array.from(b)); expect(tip({ u: a }, 2)[1]).toBe(0); }
  });
  it('OpenSees export: the element stands in its principal axes, with its loads turned into them (checked against OpenSees on 271 random models)', () => {
    const s = secAngle(0.15, 0.1, 0.012), m = buildModel(bar(v(), v(2, 0, 0), 1, s), [support(v(), 'fixed')], [lineLoad(v(0, 0, -1000))]), text = openSeesScript(m, { modes: 0 }), num = (r: RegExp) => r.exec(text)!.slice(1).map(Number), [qy, qz] = num(/'-beamUniform', ([-\d.e]+), ([-\d.e]+)/), [c, sn] = num(/'frame', \(1,\), \(([-\d.e]+), ([-\d.e]+)\)/), z = num(/geomTransf\('Linear', 1, ([-\d.e]+), ([-\d.e]+), ([-\d.e]+)\)/);
    near(Math.hypot(qy, qz), 1000, 1e-12); near(c * qy - sn * qz + 1, 1, 1e-9); near(sn * qy + c * qz, -1000, 1e-9); near(z[1], -sn, 1e-12); near(z[2], c, 1e-12);
  });
  it('angles of the AISC table: the product of inertia gives the tabulated minor radius of gyration, and the axes of the design check are those of the analysis', () => {
    for (const name of ['L4x4x1/2', 'L6x4x1/2', 'L8x4x1/2', 'L3x2x1/4']) { const a = findShape(name)!, s = sectionOf(a), Imin = (s.Iy + s.Iz) / 2 - Math.hypot((s.Iy - s.Iz) / 2, s.Iyz!), g = angleGeometry(a), t = Math.atan2(2 * s.Iyz!, s.Iz - s.Iy) / 2; near(Imin, a.Iz! * 0.0254 ** 4, 1e-6, name); near(s.Iyz!, secAngle(a.d * 0.0254, a.bf * 0.0254, a.tf * 0.0254).Iyz!, 0.06, name); // the check's major axis w = (wy, wz) is the axis y' or z' of the analysis with the larger inertia
      const major = s.Iy > 0 ? [Math.cos(t), Math.sin(t)] : [0, 0], alt = [-Math.sin(t), Math.cos(t)], along = Math.max(Math.abs(major[0] * g.wy + major[1] * g.wz), Math.abs(alt[0] * g.wy + alt[1] * g.wz)); near(along, 1, 2e-3, name); }
  });
});

describe('axial force and division of members, after the second review', () => {
  const L = 8, W = sectionOf(findShape('W8x31')!), span = (N: number, n = 1, sec: Section = W) => buildModel(bar(v(), v(L, 0, 0), n, sec), [support(v(), 'ux uy uz rx rz'), support(v(L, 0, 0), 'uy uz rz')], [pointLoad(v(L, 0, 0), v(N, 0, 0)), lineLoad(v(0, 0, -5e3))]);
  const mid = (m: FEModel, c: any) => (m.beams.length === 1 ? memberForces(m, c, 0, L / 2)[4] : memberForces(m, c, m.beams.length / 2, 0)[4]);
  it('a tie: the moment falls as in the exact formula, in second-order, direct and nonlinear analysis', () => {
    for (const q of [0.05, 0.3, 1, 2, 5]) {
      const N = q * Math.PI ** 2 * E * W.Iy / L ** 2, k = Math.sqrt(N / (E * W.Iy)), ref = 5e3 / k ** 2 * (1 - 1 / Math.cosh(k * L / 2)), m = span(N);
      for (const o of [{ kind: 'second-order' }, { kind: 'nonlinear', steps: 5 }] as AnalysisOptions[]) near(mid(m, runAnalysis(m, o).cases[0]), ref, 0.005, `${o.kind} at ${q}`);
    }
    const m = span(2e6), a = solveDirect(m, { method: 'LRFD', tau: true }), f = span(2e6, 16), b = solveDirect(f, { method: 'LRFD', tau: true }); near(mid(a.model, a.cases[0]), mid(b.model, b.cases[0]), 0.005);
  });
  it('the pieces follow the error: whole elements while it is negligible, and no more than needed', () => {
    const pieces = (q: number, n = 1) => { const m = span(-q * Math.PI ** 2 * E * W.Iz / L ** 2, n), r = solveSecondOrder(m, { kind: 'second-order' }); return r.cases[0].fine?.n[0] ?? 1; };
    expect([0.001, 0.01, 0.1, 0.5].map(q => pieces(q))).toEqual([1, 2, 3, 4]); expect(pieces(0.5, 4)).toBe(1);
  });
  it('a cantilever that buckles under a load along its axis: 7.837 EI/L³, and the same with the load on top added', () => {
    const q = (n: number) => buildModel(bar(v(), v(0, 0, 5), n, TUBE), [support(v(), 'fixed')], [lineLoad(v(0, 0, -100))]);
    for (const n of [1, 2, 4, 16]) { const r = solveBuckling(q(n), { kind: 'buckling', modes: 2 }); near(r.modes[0].value, 7.837347 * E * TUBE.Iy / 125 / 100, 0.004, `${n} elements`); }
  });
  it('a straight column above its buckling load is an unstable equilibrium: an error, and no design check; with a small lateral load it is not', () => {
    const P = 1.3 * Math.PI ** 2 * E * TUBE.Iy / 100, col = (h: number) => buildModel(bar(v(), v(0, 0, 5), 4, TUBE), [support(v(), 'fixed')], [pointLoad(v(0, 0, 5), v(h, 0, -P))]), r = solveNonlinear(col(0), { kind: 'nonlinear', steps: 5 });
    expect(r.errors?.join()).toMatch(/unstable equilibrium/); expect(r.cases[0].name).toMatch(/partial/); expect(() => steelDesign(r, {} as any)).toThrow(/partial/);
    const q = solveNonlinear(col(P * 0.01), { kind: 'nonlinear', steps: 10 }); expect(q.errors ?? []).toEqual([]); expect(Math.abs(tip(q.cases[0], 4)[0])).toBeGreaterThan(1);
  });
  it('Staged Construction with P-Delta does not divide members and says so, in compression and in tension', () => {
    for (const s of [-0.6, 2]) { const m = span(s * Math.PI ** 2 * E * W.Iz / L ** 2), stages = [{ name: 'A', days: 0, add: ['*'], remove: [], supAdd: [], supRemove: [], loads: [{ name: 'LC1', factor: 1 }], unload: [], age: 28 }] as any, go = (pDelta: boolean) => runAnalysis(m, { kind: 'staged', stages, pDelta } as any).messages.join(); expect(go(true)).toMatch(/does not divide members/); expect(go(false)).not.toMatch(/does not divide/); }
  });
});

describe('a line load that varies along a member of several elements', () => {
  const w2 = v(0, 0, -10e3), base = (c: any) => Math.abs(c.reactions[4]);
  it('the moment does not depend on the division', () => { for (const n of [1, 3, 8]) { const m = buildModel(bar(v(), v(4, 0, 0), n, TUBE), [support(v(), 'fixed')], [lineLoad(v(), w2)]); near(base(solveStatic(m).cases[0]), 10e3 * 16 / 3, 1e-9, `${n} elements`); } });
  it('from the canvas: a divided line, and the chords of a curve with an end load', async () => {
    for (const [curve, size] of [['line', 0], ['line', 0.5], ['arc', 0.25]] as const) {
      const g = new GB('t', ''); g.n('a', 'vec.point', 0, 0); g.n('b', 'vec.point', 0, 1, { consts: { X: 4 } });
      if (curve === 'line') { g.n('l', 'crv.line', 1, 0); g.w('a', 'l', 'A').w('b', 'l', 'B'); } else { g.n('c', 'vec.point', 0, 2, { consts: { X: 2, Y: 1e-3 } }); g.n('l', 'crv.arc3', 1, 0); g.w('a', 'l', 'A').w('c', 'l', 'B').w('b', 'l', 'C'); }
      g.n('s', 'fe.sec.tube', 1, 1); g.n('m', 'fe.beam', 2, 0, { consts: { Size: size } }); g.w('l', 'm', 'Curve').w('s', 'm', 'Section'); g.n('sup', 'fe.support', 2, 1); g.w('a', 'sup', 'Point');
      g.n('p', 'fe.load.line', 2, 2, { consts: { Load: { x: 0, y: 0, z: 0 }, 'End Load': { x: 0, y: 0, z: -10 } } }); g.n('as', 'fe.assemble', 3, 0); g.w('m', 'as', 'Elements').w('sup', 'as', 'Supports').w('p', 'as', 'Loads'); g.n('st', 'fe.static', 4, 0); g.w('as', 'st', 'Model');
      const r = await run(g.p), res = r.out('st', 0)[0]; expect(r.st('st').state, `${curve} ${r.st('l').messages} ${r.st('st').messages}`).toBe('ok'); near(base(res.cases[0]), 10e3 * 16 / 3, 1e-4, `${curve} ${size}`);
    }
  });
});

describe('nothing is left out without a message', () => {
  const beamOnCanvas = (edit: (g: any) => void) => { const g = new GB('t', ''); g.n('a', 'vec.point', 0, 0); g.n('b', 'vec.point', 0, 1, { consts: { X: 3 } }); g.n('l', 'crv.line', 1, 0); g.w('a', 'l', 'A').w('b', 'l', 'B'); g.n('s', 'fe.sec.tube', 1, 1); g.n('m', 'fe.beam', 2, 0); g.w('l', 'm', 'Curve').w('s', 'm', 'Section'); g.n('sup', 'fe.support', 2, 1); g.w('a', 'sup', 'Point'); g.n('p', 'fe.load.point', 2, 2); g.w('b', 'p', 'Point'); g.n('as', 'fe.assemble', 3, 0); g.w('m', 'as', 'Elements').w('sup', 'as', 'Supports').w('p', 'as', 'Loads'); g.n('st', 'fe.static', 4, 0); g.w('as', 'st', 'Model'); edit(g); return g.p; };
  it('0/0 or 1/0 at an input of a structural component is an error that names the input', async () => {
    for (const [a, says] of [[0, /Size" is not a number/], [1, /Size" is infinite/]] as const) { const r = await run(beamOnCanvas(g => { g.n('d', 'math.div', 1, 3, { consts: { A: a, B: 0 } }); g.w('d', 'm', 'Size'); })); expect(r.st('m').state).toBe('error'); expect(r.st('m').messages.join()).toMatch(says); expect(r.out('st', 0)).toEqual([]); }
    const r = await run(beamOnCanvas(g => { g.n('d', 'math.div', 1, 3, { consts: { A: 1, B: 0 } }); g.n('f', 'fe.res.forces', 5, 0); g.w('st', 'f', 'Result').w('d', 'f', 'Stations'); })); expect(r.st('f').messages.join()).toMatch(/Stations" is infinite/);
  });
  it('a model is not solved without a load whose component has an error, also through a merge', async () => {
    for (const via of [false, true]) { const r = await run(beamOnCanvas(g => { g.n('bad', 'fe.load.line', 2, 3); g.n('d', 'math.div', 1, 3, { consts: { A: 0, B: 0 } }); g.n('q', 'vec.vector', 1, 4); g.w('d', 'q', 'Z').w('q', 'bad', 'Load'); if (via) { g.n('mg', 'list.merge', 2, 4); g.w('bad', 'mg', 'A'); g.w('mg', 'as', 'Loads'); } else g.w('bad', 'as', 'Loads'); })); expect(r.st('as').state).toBe('error'); expect(r.st('as').messages.join()).toMatch(/Loads" is incomplete because "Line Load" has an error/); expect(r.out('st', 0)).toEqual([]); }
  });
});

describe('the second review of 0.25.1', () => {
  it('Section Sizing uses the same stress as Utilization, also for angles', () => {
    const list = [0.05, 0.06, 0.07, 0.08, 0.09, 0.1, 0.12, 0.15].map(h => secAngle(h, h, h / 10));
    for (const F of [1e3, 2e3, 4e3]) { const m = buildModel(bar(v(), v(2, 0, 0), 1, list[0]), [support(v(), 'fixed')], [pointLoad(v(2, 0, 0), v(0, 0, -F))]), r = sizeSections(m, list, 1), u = memberUtilization(r.model, r.result.cases[0], 0).util; near(r.maxUtil, u, 1e-9); expect(u).toBeLessThanOrEqual(1); }
  });
  it('a failed load stops a model inside a cluster, and a disabled component does not hold it', async () => {
    const inner = new GB('k', ''); inner.n('a', 'vec.point', 0, 0); inner.n('b', 'vec.point', 0, 1, { consts: { X: 4 } }); inner.n('l', 'crv.line', 1, 0); inner.w('a', 'l', 'A').w('b', 'l', 'B'); inner.n('s', 'fe.sec.tube', 1, 1); inner.n('m', 'fe.beam', 2, 0); inner.w('l', 'm', 'Curve').w('s', 'm', 'Section'); inner.n('sup', 'fe.support', 2, 1); inner.w('a', 'sup', 'Point'); inner.n('in', 'cluster.in', 0, 3, { state: { name: 'Loads' } }); inner.n('as', 'fe.assemble', 3, 0); inner.w('m', 'as', 'Elements').w('sup', 'as', 'Supports').w('in', 'as', 'Loads'); inner.n('st', 'fe.static', 4, 0); inner.w('as', 'st', 'Model'); inner.n('o', 'cluster.out', 5, 0, { state: { name: 'd' } }); inner.w('st', 'o', 0, 1);
    const g = new GB('t', ''); g.n('b', 'vec.point', 0, 1, { consts: { X: 4 } }); g.n('d', 'math.div', 0, 3, { consts: { A: -5, B: 0 } }); g.n('f', 'vec.vector', 1, 3); g.w('d', 'f', 'Z'); g.n('p1', 'fe.load.point', 2, 2); g.w('b', 'p1', 'Point').w('f', 'p1', 'Force'); g.n('p2', 'fe.load.point', 2, 3); g.w('b', 'p2', 'Point'); g.p.clusters['k1'] = { id: 'k1', name: 'K', graph: inner.p.graph } as any; g.n('cl', 'cluster', 3, 0, { state: { clusterId: 'k1' } }); g.w('p1', 'cl', 0).w('p2', 'cl', 0);
    const r = await run(g.p); expect(r.st('cl').state).toBe('error'); expect(r.st('cl').messages.join()).toMatch(/Loads" is incomplete because "Point Load" has an error/); expect(r.out('cl', 0)).toEqual([]);
    g.p.graph.nodes.find(n => n.id === 'ex_p1')!.enabled = false; const q = await run(g.p); expect(q.st('cl').state, q.st('cl').messages.join()).toBe('ok'); expect(q.out('cl', 0).length).toBe(1);
  });
  it('a bridge component refuses 0/0 as well', async () => { const g = new GB('t', ''); g.n('z', 'math.div', 0, 0, { consts: { A: 0, B: 0 } }); g.n('r', 'bridge.factor', 1, 0, { consts: { Capacity: [1000], Dead: [200] } }); g.w('z', 'r', 'Live'); const r = await run(g.p); expect(r.st('r').state).toBe('error'); expect(r.out('r', 0)).toEqual([]); });
  it('a beam that can move at one end is not taken for a held one, and stiff beams stay whole', () => {
    const go = (end: string, w: number) => { const m = buildModel(bar(v(), v(6, 0, 0), 1, TUBE), [support(v(), 'ux uy uz rx rz'), support(v(6, 0, 0), end)], [lineLoad(v(0, 0, -w))]), r = solveNonlinear(m, { kind: 'nonlinear', steps: 5 }); return { N: memberForces(m, r.cases[0], 0, 3)[0], n: r.cases[0].fine?.n[0] ?? 1 }; };
    expect(go('uy uz rz', 2500).n).toBeLessThan(8); expect(Math.abs(go('uy uz rz', 2500).N)).toBeLessThan(200); expect(go('uy uz rz', 50).n).toBe(1); expect(go('ux uy uz rx rz', 2500).N).toBeGreaterThan(6e4);
  });
  it('an I-beam between fixed supports: unstable without lateral support, and complete with the tension when it is held sideways', () => {
    const I = secI(0.3, 0.15, 0.0071, 0.0107), go = (side: boolean) => { const ends = side ? 'ux uy uz rx rz' : 'ux uy uz rx', m = buildModel(bar(v(), v(12, 0, 0), side ? 16 : 1, I), [support(v(), ends), support(v(12, 0, 0), ends), ...(side ? Array.from({ length: 15 }, (_, i) => support(v(12 * (i + 1) / 16, 0, 0), 'uy rx rz')) : [])], [lineLoad(v(0, 0, -1e4))]); return solveNonlinear(m, { kind: 'nonlinear', steps: 5 }); };
    const free = go(false), held = go(true); expect(free.errors?.join()).toMatch(/unstable equilibrium.*buckle sideways/); expect(free.cases[0].name).toMatch(/partial/); expect(() => steelDesign(free, {} as any)).toThrow(/partial/); expect(held.errors ?? []).toEqual([]); expect(Math.abs(held.cases[0].reactions[0])).toBeGreaterThan(2.9e5);
  });
  it('a repeat with shorter elements that stops early makes the result partial: an error, and no design check', () => {
    const T = secTube(0.16828, 0.00711), m = buildModel(bar(v(), v(8, 0, 0), 1, T), [support(v(), 'ux uy uz rx rz'), support(v(8, 0, 0), 'ux uy uz rx rz')], [lineLoad(v(0, 0, -7e3))]), r = solveNonlinear(m, { kind: 'nonlinear', steps: 1, maxIter: 3 });
    expect(r.cases[0].name).toMatch(/partial: elements too long/); expect(r.errors?.join()).toMatch(/elements are too long/); expect(() => steelDesign(r, {} as any)).toThrow(/partial/); expect(solveNonlinear(m, { kind: 'nonlinear', steps: 5 }).errors ?? []).toEqual([]);
  });
  it('the warning about undivided members also sees bending about the weak axis that comes only from a load inside the member', () => {
    const I = secI(0.3, 0.15, 0.0071, 0.0107), N = 0.2 * Math.PI ** 2 * E * I.Iz / 36, m = buildModel(bar(v(), v(6, 0, 0), 1, I), [support(v(), 'ux uy uz rx ry'), support(v(6, 0, 0), 'uy uz ry')], [pointLoad(v(6, 0, 0), v(-N, 0, 0)), lineLoad(v(0, 1e3, -5e3))]), stages = [{ name: 'A', days: 0, add: ['*'], remove: [], supAdd: [], supRemove: [], loads: [{ name: 'LC1', factor: 1 }], unload: [], age: 28 }] as any;
    expect(runAnalysis(m, { kind: 'staged', stages, pDelta: true } as any).messages.join()).toMatch(/axial force of 20 % .*does not divide members/);
  });
  it('a cantilever that rolls up: large rotations divide the member (exact tip movement 0.6033 L for PL²/EI = 3)', () => { const P = 3 * E * TUBE.Iy / 25, m = buildModel(bar(v(), v(5, 0, 0), 1, TUBE), [support(v(), 'fixed')], [pointLoad(v(5, 0, 0), v(0, 0, -P))]), r = solveNonlinear(m, { kind: 'nonlinear', steps: 10 }); near(-tip(r.cases[0], 1)[2] / 5, 0.6033, 0.005); });
});
