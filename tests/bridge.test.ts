import { describe, it, expect } from 'vitest';
import { InfluenceSet, movingLoads, trainMax, valueAt, aashto, vehicle, vehicleSteps, divideBeams, Pieces, Axle, MovingResult, MovingStation, NUDGE } from '../src/fe/moving';
import { influenceLine } from '../src/fe/influence';
import { runAnalysis } from '../src/fe/analysis';
import { buildModel, secRect, secGeneric, material, ElementPart, SupportPart, LoadPart, BeamPart, FEModel, nodeXYZ, beamEnds } from '../src/fe/model';
import { beam, beamChain, support, spring, lineLoad, pointLoad, combo, tempLoad } from '../src/fe/parts';
import { memberForces } from '../src/fe/post';
import type { FEResult } from '../src/fe/system';
import { V3, v, lerp, dist, planeFromAxes, xRotate, xPoint, xVector } from '../src/geom/vec';
import ops from './fixtures/opensees-moving.json';

const FT = 0.3048, KIP = 4448.2216152605, KF = KIP * FT;
const mat = material('Steel', 210e9, 0.3, 7850, 355e6, 1.2e-5), sec = secRect(0.2, 0.4), down = v(0, 0, -1);
const flags = (s: string): boolean[] => (s === 'fixed' ? Array(6).fill(true) : ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'].map(k => s.includes(k)));
const line = (spans: number[], n: number, loads: LoadPart[] = [], s = sec): FEModel => { const x = [0]; spans.forEach(q => x.push(x[x.length - 1] + q)); return buildModel(spans.flatMap((_, i) => beamChain(v(x[i], 0, 0), v(x[i + 1], 0, 0), n, mat, s, { id: 'g' })), x.map((q, i) => support(v(q, 0, 0), i ? 'uy uz' : 'ux uy uz rx')), loads); };

/** Space frame with shear deformation, a turned section, an internal hinge, a backward member, an offset, springs and a support in rotated axes. */
const frameParts = (n = 1): { els: ElementPart[]; sups: SupportPart[] } => ({
  els: [
    ...beamChain(v(0, 0, 4), v(5, 0, 4), n, mat, sec, { id: 'deck', shear: true }), ...beamChain(v(11, 1, 4.5), v(5, 0, 4), n, mat, sec, { id: 'deck', angle: 0.4, relStart: 'ry' }),
    ...beamChain(v(11, 1, 4.5), v(16, 1, 4.5), n, mat, sec, { id: 'deck', shear: true, offB: v(0, 0, -0.3) }),
    beam(v(5, 0, 0), v(5, 0, 4), mat, sec, { id: 'col' }), beam(v(11, 1, 0), v(11, 1, 4.5), mat, sec, { id: 'col', shear: true }), beam(v(5, 0, 0), v(11, 1, 4.5), mat, sec, { id: 'brace', type: 'truss' }),
    spring(v(16, 1, 4.5), v(16, 3, 4.5), [1e6, 1e6, 1e6, 0, 0, 0]),
  ],
  sups: [support(v(0, 0, 4), flags('ux uy uz rx')), support(v(5, 0, 0), 'fixed', { disp: [0, 0, -0.01, 0, 0, 0] }), support(v(11, 1, 0), flags('ux uy uz')), support(v(16, 3, 4.5), 'fixed'),
    support(v(16, 1, 4.5), flags('uz rx'), { axes: planeFromAxes(v(), v(0.9, 0.2, 0.3), v(0, 1, 0)), spring: [0, 4e6, 0, 0, 0, 0] })],
});
const frame = (n = 1, loads: LoadPart[] = []): FEModel => { const p = frameParts(n); return buildModel(p.els, p.sups, loads, 1e-6); };

/** The response of a station read from an ordinary static result of the returned model. */
function read(r: FEResult, q: MovingResult, st: MovingStation, c: number): number {
  if (q.response.kind === 'reaction') return r.cases[c].reactions[6 * st.node + q.response.k];
  const eps = 1e-6; let out = NaN;
  r.model.beams.forEach((b, e) => {
    const [a, z] = beamEnds(r.model, b), L = dist(a, z), t = ((st.p.x - a.x) * (z.x - a.x) + (st.p.y - a.y) * (z.y - a.y) + (st.p.z - a.z) * (z.z - a.z)) / L;
    if (dist(lerp(a, z, t / L), st.p) > eps || t < -eps || t > L + eps) return;
    if (q.response.kind === 'displacement') { [t < eps, t > L - eps].forEach((on, i) => { if (!on) return; const u = r.cases[c].u.subarray(6 * b.n[i]), o = b.off?.[i] ?? [0, 0, 0]; out = u[q.response.k] + [u[4] * o[2] - u[5] * o[1], u[5] * o[0] - u[3] * o[2], u[3] * o[1] - u[4] * o[0]][q.response.k]; }); return; }
    // The element on the side of the section that the station belongs to.
    const own = r.model.beams[e].part === parts(q)[st.e].part, side = st.x < 1e-9 ? t < eps : t > L - eps;
    if (own && side) out = memberForces(r.model, r.cases[c], e, Math.min(L, Math.max(0, t)))[q.response.k];
  });
  return out;
}
let current: FEModel; const parts = (_q: MovingResult) => current.beams;

describe('exact influence lines', () => {
  it('equal the sampled influence lines of version 0.15 for every response of a space frame, loads inside coarse elements included', () => {
    const m = frame(1), dir = v(0.2, -0.3, -0.9), set = new InfluenceSet(m, ['deck'], dir);
    // Point inside the backward member with a hinge and a turned section; and one inside a column off the path.
    const deck = m.beams.findIndex(b => b.id === 'deck' && Math.abs(b.angle - 0.4) < 1e-12), col = m.beams.map(b => b.id).lastIndexOf('col'), first = 0;
    for (const [e, t] of [[deck, 0.35], [deck, 0.81], [col, 0.5], [first, 0.4], [2, 0.7]] as [number, number][]) {
      const [a, b] = beamEnds(m, m.beams[e]), L = dist(a, b), at = lerp(a, b, t);
      for (const [k, name] of ['N', 'Vy', 'Vz', 'T', 'My', 'Mz'].entries()) {
        const f = set.section(e, t * L, k), ref = influenceLine(m, { response: name, at, ids: ['deck'], dir, positions: 90 }), pk = Math.max(...ref.value.map(Math.abs), 1e-6), jump = (i: number) => ref.s[i] === ref.s[i - 1] || ref.s[i] === ref.s[i + 1];
        const worst = Math.max(...ref.s.map((s, i) => (jump(i) ? 0 : Math.abs(valueAt(f, s, s === 0 ? 1 : s >= ref.length - 1e-12 ? -1 : 0) - ref.value[i]))));
        expect(worst / pk, `${name} in element ${e}`).toBeLessThan(2e-7);
      }
      for (const [g, name] of [[v(1, 0, 0), 'ux'], [v(0, 1, 0), 'uy'], [v(0, 0, 1), 'uz']] as [V3, string][]) {
        const f = set.displacement(e, t * L, g), ref = influenceLine(m, { response: name, at, ids: ['deck'], dir, positions: 90 }), pk = Math.max(...ref.value.map(Math.abs));
        expect(Math.max(...ref.s.map((s, i) => Math.abs(valueAt(f, s, s === 0 ? 1 : s >= ref.length - 1e-12 ? -1 : 0) - ref.value[i]))) / pk, `${name} in element ${e}`).toBeLessThan(2e-7);
      }
    }
    for (const sp of m.supports) for (const [k, name] of ['x', 'y', 'z', 'mx', 'my', 'mz'].entries()) {
      let ref; try { ref = influenceLine(m, { response: `reaction ${name}`, at: nodeXYZ(m, sp.node), ids: ['deck'], dir, positions: 60 }); } catch { continue; }
      const f = set.reaction(sp.node, k), pk = Math.max(...ref.value.map(Math.abs), 1e-9);
      expect(Math.max(...ref.s.map((s, i) => Math.abs(valueAt(f, s, s === 0 ? 1 : s >= ref!.length - 1e-12 ? -1 : 0) - ref!.value[i]))) / pk, `reaction ${name}`).toBeLessThan(2e-7);
    }
    set.dispose();
  });
});

describe('governing position of a train of axles', () => {
  let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  it('is never worse than a brute-force search on random broken cubics with jumps, and is reached by the axles it reports', () => {
    for (let trial = 0; trial < 60; trial++) {
      const n = 3 + Math.floor(rnd() * 4), s = [0], c: number[][] = []; for (let i = 0; i < n; i++) { s.push(s[i] + 1 + 4 * rnd()); const h = s[i + 1] - s[i]; c.push([rnd() - 0.5, (rnd() - 0.5) * 2 / h, (rnd() - 0.5) * 3 / h ** 2, (rnd() - 0.5) * 3 / h ** 3]); }
      const f: Pieces = { s, c }, L = s[n], g0 = 0.5 + rnd() * 2, g1 = trial % 3 === 0 ? g0 : trial % 3 === 1 ? g0 + 3 * rnd() : 1e3, axles: Axle[] = [{ P: 1 + rnd(), gap: [0, 0] }, { P: 1 + 3 * rnd(), gap: [1, 1] }, { P: 1 + 3 * rnd(), gap: [g0, g1] }, { P: 1, gap: [0.7, 0.7] }];
      const t = trainMax(f, axles), off = (gap: number) => [0, 1, 1 + gap, 1.7 + gap]; let brute = 0;
      const N = 400, reach = 1.7 + Math.min(g1, 2 * L);
      for (const dir of [1, -1]) for (let k = 0; k <= (g1 > g0 ? 40 : 0); k++) { const gap = g0 + (Math.min(g1, 2 * L) - g0) * k / 40; for (let i = 0; i <= N; i++) { const x = -reach + (L + 2 * reach) * i / N; brute = Math.max(brute, axles.reduce((q, a, j) => q + a.P * valueAt(f, x - dir * off(gap)[j]), 0)); } }
      expect(t.v, `trial ${trial}`).toBeGreaterThanOrEqual(brute - 1e-9);
      expect(t.v).toBeLessThan(brute * 1.25 + 0.4);                    // the search is coarse, but not that coarse
      if (t.v === 0) continue;                                          // no position gives a positive effect
      expect(axles.reduce((q, a, j) => q + a.P * valueAt(f, t.pos[j], t.side[j]), 0)).toBeCloseTo(t.v, 7);
      const d = t.pos.map(x => -t.dir * (x - t.pos[0])); expect(d[1]).toBeCloseTo(1, 7); const gap = d[2] - d[1]; if (g1 > g0) expect(gap).toBeCloseTo(t.gap, 7); expect(gap).toBeGreaterThanOrEqual(g0 - 1e-9); expect(gap).toBeLessThanOrEqual(g1 + 1e-9);
    }
  });
});

describe('moving load envelope', () => {
  it('the returned load cases give the envelope values in an ordinary static analysis, on a space frame for every response', () => {
    current = frame(1); const truck = [vehicle('A', [{ P: 35e3, gap: [0, 0] }, { P: 145e3, gap: [2, 2] }, { P: 145e3, gap: [1.5, 6] }], { lane: 9e3, im: 0.33 })];
    for (const response of ['N', 'Vy', 'Vz', 'T', 'My', 'Mz', 'ux', 'uy', 'uz', 'reaction z', 'reaction x', 'reaction my']) for (const members of response.startsWith('reaction') ? [[]] : [[], ['col']]) {
      if (response.startsWith('u') && members.length) continue;
      const q = movingLoads(current, { response, vehicles: truck, ids: ['deck'], members, stations: 24, factor: 1.7 }), r = runAnalysis({ ...q.model, supports: q.model.supports.map(s => ({ ...s, disp: null })) }, { kind: 'static' }), peak = Math.max(q.stations[q.hi].max.value, -q.stations[q.lo].min.value);
      expect(peak).toBeGreaterThan(0);
      for (const [c, st, g] of [[0, q.stations[q.hi], q.stations[q.hi].max], [1, q.stations[q.lo], q.stations[q.lo].min]] as const) {
        // A wheel at a jump is moved by a small share of the path: the value then differs in the fourth digit.
        const moved = g.axles.some(a => a.side !== 0);
        expect(Math.abs(read(r, q, st, c) - g.value) / peak, `${response} ${members} case ${c}`).toBeLessThan(moved ? 20 * NUDGE : 2e-6);
      }
    }
  });
  it('OpenSees: 341 nodes, every axle position on a 1 ft grid, all spacings from 14 to 30 ft', () => {
    const c = material('c', ops.E, 0.2, 0, 1, 0), s0 = secGeneric('s', ops.A, ops.I, ops.I, 1), X = [0, 100, 240, 340].map(x => x * FT), m = buildModel([0, 1, 2].flatMap(i => beamChain(v(X[i], 0, 0), v(X[i + 1], 0, 0), ops.spans_ft[i] / 5, c, s0)), X.map((q, i) => support(v(q, 0, 0), flags(i ? 'uy uz' : 'ux uy uz rx'))), []);
    const q = movingLoads(m, { response: 'moment', vehicles: aashto('HL-93', true), stations: 68 });
    ops.x_ft.forEach((x, i) => {
      const st = q.stations.find(s => Math.abs(s.s - x * FT) < 1e-6)!, hi = st.max.value / KF, lo = st.min.value / KF;
      // The grid of OpenSees can only miss some of the effect: never above the envelope, and close to it.
      expect(hi, `max at ${x} ft`).toBeGreaterThan(ops.max_kipft[i] - 1e-3); expect(hi - ops.max_kipft[i], `max at ${x} ft`).toBeLessThan(1.5);
      expect(lo, `min at ${x} ft`).toBeLessThan(ops.min_kipft[i] + 1e-3); expect(ops.min_kipft[i] - lo, `min at ${x} ft`).toBeLessThan(1.5);
    });
    const r = movingLoads(m, { response: 'reaction', vehicles: aashto('HL-93', true) });
    r.stations.forEach((st, i) => { expect(Math.abs(st.max.value / KIP - ops.reaction_max_kip[i])).toBeLessThan(0.01); expect(Math.abs(st.min.value / KIP - ops.reaction_min_kip[i])).toBeLessThan(0.01); });
    const d = movingLoads(m, { response: 'deflection', vehicles: aashto('HL-93 truck', true), stations: 68 }); expect(-d.stations[d.lo].min.value / ops.truck_deflection_m).toBeCloseTo(1, 3);
  });
  it('does not depend on the mesh, on the direction the members are drawn in, or on the orientation of the model', () => {
    const vs = aashto('HL-93', false), spans = [18, 25], a = movingLoads(line(spans, 1), { response: 'My', vehicles: vs, stations: 43 }), b = movingLoads(line(spans, 9), { response: 'My', vehicles: vs, stations: 43 }), top = (q: MovingResult) => [q.stations[q.hi].max.value, q.stations[q.lo].min.value, q.stations[q.hi].s];
    top(b).forEach((x, i) => expect(x / top(a)[i]).toBeCloseTo(1, i < 2 ? 8 : 5));
    const X = xRotate(v(1, 2, 3), v(1, -2, 0.5), 0.7), els = [beam(v(0, 0, 0), v(18, 0, 0), mat, sec, { id: 'g' }), beam(v(43, 0, 0), v(18, 0, 0), mat, sec, { id: 'g' })], sup = [0, 18, 43];
    const turned = buildModel(els.map(e => ({ ...e, a: xPoint(X, e.a), b: xPoint(X, e.b), ref: xVector(X, v(0, 0, 1)) })), sup.map((s, i) => support(xPoint(X, v(s, 0, 0)), flags(i ? 'uy uz' : 'ux uy uz rx'), { axes: { k: 'plane', o: v(), x: xVector(X, v(1, 0, 0)), y: xVector(X, v(0, 1, 0)), z: xVector(X, v(0, 0, 1)) } })), []);
    const t = movingLoads(turned, { response: 'My', vehicles: vs, stations: 43, dir: xVector(X, down) }); expect(top(t)[0] / top(a)[0]).toBeCloseTo(1, 8); expect(top(t)[1] / top(a)[1]).toBeCloseTo(1, 8);
  });
  it('hinges, overhangs, a bridge shorter than the truck, and a truss deck', () => {
    // Overhang of 3 m past the support at 10 m: M over it = −P 3 with the axle at the tip.
    const P = 1e5, one = [vehicle('one', [{ P, gap: [0, 0] }])], over = buildModel([...beamChain(v(0, 0, 0), v(10, 0, 0), 2, mat, sec), ...beamChain(v(10, 0, 0), v(13, 0, 0), 2, mat, sec)], [support(v(0, 0, 0), flags('ux uy uz rx')), support(v(10, 0, 0), flags('uy uz'))], []);
    const q = movingLoads(over, { response: 'moment', vehicles: one }); expect(q.stations[q.lo].min.value / P).toBeCloseTo(-3, 9); expect(q.stations[q.lo].min.axles[0].s).toBeCloseTo(13, 9);
    const R = movingLoads(over, { response: 'reaction', vehicles: one }); expect(R.stations[1].max.value / P).toBeCloseTo(1.3, 9); expect(R.stations[0].min.value / P).toBeCloseTo(-0.3, 9); expect(R.stations[0].max.value / P).toBeCloseTo(1, 9);
    // Gerber beam: hinge 2 m into the second span; the moment there is zero for every position, and M over the support = −P 2.
    const gerber = buildModel([beam(v(0, 0, 0), v(8, 0, 0), mat, sec), beam(v(8, 0, 0), v(10, 0, 0), mat, sec, { relEnd: 'ry' }), beam(v(10, 0, 0), v(16, 0, 0), mat, sec)], [support(v(0, 0, 0), flags('ux uy uz rx')), support(v(8, 0, 0), flags('uy uz')), support(v(16, 0, 0), flags('uy uz'))], []);
    const h = movingLoads(gerber, { response: 'My', vehicles: one, stations: 32 }), pin = h.stations.find(s => Math.abs(s.s - 10) < 1e-9)!; expect(Math.abs(pin.max.value) + Math.abs(pin.min.value)).toBeLessThan(1e-3); expect(h.stations[h.lo].min.value / P).toBeCloseTo(-2, 9);
    // 3 m span: only one 32 kip axle fits, M = P L/4. The other axles are off the bridge and are not in the load case.
    const s = movingLoads(line([3], 2), { response: 'My', vehicles: aashto('HL-93 truck', true).map(x => ({ ...x, im: 0 })) }); expect(s.stations[s.hi].max.value / (32 * KIP * 3 / 4)).toBeCloseTo(1, 9); expect(s.stations[s.hi].max.axles).toHaveLength(1);
    expect(s.stations[s.lo].min.value).toBe(0); expect(s.stations[s.lo].min.vehicle).toBe('');
    // Truss: a deck of bars hands the axle to the joints; bottom chord force of a triangle under one load at mid span.
    const T = [v(0, 0, 0), v(4, 0, 0), v(8, 0, 0), v(4, 0, 3)], bar = (i: number, j: number, id: string) => beam(T[i], T[j], mat, sec, { type: 'truss', id }), tr = buildModel([bar(0, 1, 'd'), bar(1, 2, 'd'), bar(0, 3, 'r'), bar(3, 2, 'r'), bar(1, 3, 'p')], T.map((p, i) => support(p, flags(i === 0 ? 'ux uy uz' : i === 2 ? 'uy uz' : 'uy'))), []);
    const c = movingLoads(tr, { response: 'axial', vehicles: one, ids: ['d'] }); expect(c.stations[c.hi].max.value / P).toBeCloseTo(2 / 3, 9);
    const step = vehicleSteps(tr, { vehicle: one[0], positions: [1], ids: ['d'] }), rs = runAnalysis(step.model, { kind: 'static' }); expect(rs.cases[0].reactions[2] / P).toBeCloseTo(7 / 8, 9);
    expect(() => movingLoads(tr, { response: 'moment', vehicles: one, ids: ['d'] })).toThrow(/only an axial force/);
  });
  it('axles are left out only where the vehicle allows it; the dynamic allowance never acts on the lane load; factors multiply everything', () => {
    const m = line([20, 20], 2), P = 1e5, ax: Axle[] = [{ P, gap: [0, 0] }, { P, gap: [20, 20] }], at = (vs: any[], f = 1) => { const q = movingLoads(m, { response: 'My', vehicles: vs, stations: 40, factor: f }); return q.stations.find(s => Math.abs(s.s - 8) < 1e-9)!.max; };
    const skip = at([vehicle('a', ax)]), all = at([vehicle('a', ax, { neglect: false })]), single = at([vehicle('a', [ax[0]])]);
    expect(skip.value).toBeCloseTo(single.value, 3); expect(skip.axles).toHaveLength(1); expect(all.value).toBeLessThan(single.value * (1 + 1e-9));
    const w = at([vehicle('l', [], { lane: 1e4 })]).value, both = at([vehicle('b', [ax[0]], { lane: 1e4, im: 0.5, fAxle: 0.9, fLane: 0.8 })], 1.3); expect(both.value / (1.3 * (0.9 * 1.5 * single.value + 0.8 * w))).toBeCloseTo(1, 9);
    expect(both.w).toBeCloseTo(1.3 * 0.8 * 1e4, 6); expect(both.axles[0].P).toBeCloseTo(1.3 * 0.9 * 1.5 * P, 4);
  });
  it('two trucks only for negative moment near piers and for interior reactions, at least 50 ft apart', () => {
    const m = line([100 * FT, 100 * FT], 10), q = movingLoads(m, { response: 'My', vehicles: aashto('HL-93', true), stations: 80 }), two = q.stations.filter(s => s.min.vehicle.includes('two trucks'));
    expect(q.stations.every(s => !s.max.vehicle.includes('two'))).toBe(true); expect(two.length).toBeGreaterThan(3);
    // Uniform load on both spans: contraflexure at 3/4 of the span from the outer support.
    for (const s of two) { expect(s.s / FT).toBeGreaterThan(75 - 1e-6); expect(s.s / FT).toBeLessThan(125 + 1e-6); expect(s.min.gap / FT).toBeGreaterThanOrEqual(50 - 1e-9); }
    const r = movingLoads(m, { response: 'reaction', vehicles: aashto('HL-93', true) }); expect(r.stations.map(s => s.max.vehicle.includes('two'))).toEqual([false, true, false]);
  });
  it('keeps the loads, cases and combinations of the model, with members divided under the wheels', () => {
    const m = line([12, 12], 1, [lineLoad(v(0, 0, -1000), v(0, 0, -3000), { lc: 'DL' }), tempLoad(10, 0, 5, null, 'T'), pointLoad(v(12, 0, 0), v(0, 0, -5), v(), 'DL'), combo('U', { DL: 1.2, T: 1 })]);
    const q = movingLoads(m, { response: 'My', vehicles: aashto('HL-93', false) }); expect(q.model.cases).toEqual(['DL', 'T', 'LL max', 'LL min']); expect(q.model.combos[0].factors).toEqual([1.2, 1, 0, 0]); expect(q.model.beams.length).toBeGreaterThan(m.beams.length);
    const a = runAnalysis(m, { kind: 'static' }), b = runAnalysis(q.model, { kind: 'static' }); for (const c of ['DL', 'T', 'U']) { const x = a.cases.find(k => k.name === c)!, y = b.cases.find(k => k.name === c)!; for (let i = 0; i < x.u.length; i++) expect(Math.abs(x.u[i] - y.u[i])).toBeLessThan(1e-9 * Math.max(...x.u.map(Math.abs))); }
    expect(m.beams).toHaveLength(2);                                  // the input is not changed
    const d = divideBeams(m, new Map([[0, [0.25, 0.5]]])); expect(d.model.beams).toHaveLength(4);
  });
  it('steps: axles off the path are left out, reversal mirrors the vehicle', () => {
    const m = line([20], 2), t = aashto('HL-93 truck', false)[0], r = vehicleSteps(m, { vehicle: t, positions: [2, 10, 26] }), s = runAnalysis(r.model, { kind: 'static' }), sum = s.cases.map(c => -c.equilibrium.applied[2] / 1.33e3);
    expect(sum[0]).toBeCloseTo(35, 9); expect(sum[1]).toBeCloseTo(325, 9); expect(sum[2]).toBeCloseTo(145, 9);       // rear axles at 21.7 (off) and 17.4 m
    const back = runAnalysis(vehicleSteps(m, { vehicle: t, positions: [10], reverse: true }).model, { kind: 'static' }); expect(back.cases[0].reactions[2]).toBeCloseTo(s.cases[1].reactions[6 * m.supports[1].node + 2], 3);
  });
  it('says what is wrong in plain words, and can be stopped', () => {
    const m = line([10], 2), go = (o: any) => () => movingLoads(m, { response: 'My', vehicles: aashto('HL-93', true), ...o });
    expect(go({ vehicles: [] })).toThrow(/at least one Vehicle/); expect(go({ ids: ['x'] })).toThrow(/No line element has the ID "x".*"g"/); expect(go({ members: ['y'] })).toThrow(/No line element has the ID "y"/); expect(go({ response: 'rx' })).toThrow(/Rotations are not available/); expect(go({ factor: -1 })).toThrow(/must not be negative/); expect(go({ dir: v() })).toThrow(/must not be zero/);
    expect(() => vehicle('q', [{ P: 0, gap: [0, 0] }])).toThrow(/axle load 1 must be a positive/); expect(() => vehicle('q', [{ P: 1, gap: [0, 0] }, { P: 1, gap: [1, 2] }, { P: 1, gap: [1, 2] }])).toThrow(/more than one variable spacing/); expect(() => vehicle('q', [])).toThrow(/no axles and no lane load/); expect(() => aashto('HS20', true)).toThrow(/not known.*HL-93/);
    let n = 0; expect(() => movingLoads(m, { response: 'My', vehicles: aashto('HL-93', true) }, () => ++n > 3)).toThrow(/cancelled/);
  });
});
export type { BeamPart };
