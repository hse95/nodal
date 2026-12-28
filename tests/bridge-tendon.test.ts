import { describe, it, expect } from 'vitest';
import { makeTendon, secondaryForces, profile, Tendon, TendonOptions } from '../src/fe/tendon';
import { runAnalysis } from '../src/fe/analysis';
import { buildModel, secRect, material, BeamPart, FEModel, nodeXYZ, beamEnds, memberAxes } from '../src/fe/model';
import { beam, beamChain, support, parseDofs } from '../src/fe/parts';
import { memberForces } from '../src/fe/post';
import { V3, v, add, sub, mul, cross, len, dist, lerp, xRotate, xPoint, xVector } from '../src/geom/vec';
import * as cv from '../src/geom/curve';

const mat = material('Concrete', 30e9, 0.2, 2500, 40e6, 1e-5), sec = secRect(0.6, 1.5), O = v();
const spec = (o: Partial<TendonOptions>): TendonOptions => ({ force: 5e6, area: 0.0035, E: 195e9, mu: 0.2, K: 0.0012, slip: 0.006, jack: 'both', ...o });
const g = (xs: number[], n = 1, o: any = {}): BeamPart[] => xs.slice(1).flatMap((x, i) => beamChain(v(xs[i], 0, 0), v(x, 0, 0), n, mat, sec, { id: 'g', ...o }));
const sup = (xs: number[]) => xs.map((x, i) => support(v(x, 0, 0), i ? 'uy uz' : 'ux uy uz rx'));

/** Sum of all loads of a model in global axes, and their moment about a point. */
function resultant(m: FEModel, about: V3): { F: V3; M: V3 } {
  let F = O, M = O; const put = (p: V3, f: V3, q: V3) => { F = add(F, f); M = add(M, add(q, cross(sub(p, about), f))); };
  for (const l of m.loads) {
    if (l.t === 'node') put(nodeXYZ(m, l.node), v(l.f[0], l.f[1], l.f[2]), v(l.f[3], l.f[4], l.f[5]));
    else if (l.t === 'line') { const b = m.beams[l.el], [a, z] = beamEnds(m, b), R = memberAxes(a, z, b.ref, b.angle), L = dist(a, z), turn = (w: number[]) => v(R[0] * w[0] + R[3] * w[1] + R[6] * w[2], R[1] * w[0] + R[4] * w[1] + R[7] * w[2], R[2] * w[0] + R[5] * w[1] + R[8] * w[2]); for (const s of [0.5 - Math.sqrt(1 / 12), 0.5 + Math.sqrt(1 / 12)]) put(lerp(a, z, s), mul(turn(lerp3(l.w1, l.w2, s)), L / 2), O); }
  }
  return { F, M };
}
const lerp3 = (a: number[], b: number[], t: number) => a.map((x, i) => x + t * (b[i] - x));
const balanced = (t: Tendon, scale: number, name: string) => { const m = buildModel(t.elements, [], t.loads, 1e-6), r = resultant(m, v(3, -7, 11)); expect(m.warnings, name).toEqual([]); expect(len(r.F) / 5e6, name).toBeLessThan(1e-11); expect(len(r.M) / (5e6 * scale), name).toBeLessThan(1e-11); };

describe('tendon as equivalent loads', () => {
  it('is in equilibrium by itself: friction, slip, exact geometry, backward and offset members, arches, plan curves, tendons in 3D', () => {
    const prof = { ecc: [0.1, 0.5, -0.5, 0.45, -0.05], at: [0, 9, 20, 32, 40], inflection: 0.1 };
    for (const smallAngles of [true, false]) for (const jack of ['start', 'end', 'both'] as const) balanced(makeTendon(g([0, 20, 40]), spec({ ...prof, smallAngles, jack })), 40, `straight ${smallAngles} ${jack}`);
    const mixed = [beam(v(0, 0, 0), v(20, 0, 0), mat, sec, { id: 'g', offA: v(0, 0, -0.4), offB: v(0, 0.1, -0.4) }), beam(v(40, 0, 0), v(20, 0, 0), mat, sec, { id: 'g', angle: 0.3 })];
    balanced(makeTendon(mixed, spec({ ...prof, at: undefined })), 40, 'offset, backward, turned');
    const arch = Array.from({ length: 13 }, (_, i) => v(3 * i, 8 * Math.sin(i / 9), 6 * Math.sin(Math.PI * i / 12))), els = arch.slice(1).map((p, i) => (i % 3 === 1 ? beam(p, arch[i], mat, sec) : beam(arch[i], p, mat, sec)));
    balanced(makeTendon(els, spec({ ecc: [0, 0.4, 0] })), 36, 'arch curved in plan');
    const curve = cv.interpolateCurve([v(0, 0.1, -0.2), v(8, -0.2, -0.6), v(20, 0.15, 0.4), v(33, 0.2, -0.5), v(40, 0, 0)]); balanced(makeTendon(g([0, 20, 40]), spec({ curve })), 40, 'curve in space');
  });
  it('gives the tendon’s own section forces at every node of a determinate beam: N = −P cos θ, M = −P cos θ e, V = P sin θ', () => {
    for (const els of [g([0, 24]), [beam(v(24, 0, 0), v(0, 0, 0), mat, sec, { id: 'g' })]]) {
      const t = makeTendon(els, spec({ ecc: [0.1, 0.55, -0.2], at: [0, 10, 24] })), m = buildModel(t.elements, sup([0, 24]), t.loads, 1e-6), r = runAnalysis(m, { kind: 'static' }), at = (s: number) => t.stations.reduce((b, q) => (Math.abs(q.s - s) < Math.abs(b.s - s) ? q : b));
      expect(r.messages).toEqual([]);
      m.beams.forEach((b, e) => [0, 1].forEach(k => { const x = nodeXYZ(m, b.n[k]).x, q = at(x), f = memberForces(m, r.cases[0], e, k ? dist(nodeXYZ(m, b.n[0]), nodeXYZ(m, b.n[1])) : 0), c = 1 / Math.hypot(1, q.slope), forward = nodeXYZ(m, b.n[1]).x > nodeXYZ(m, b.n[0]).x ? 1 : -1; expect(f[0] / (-q.P * c)).toBeCloseTo(1, 9); expect(Math.abs(f[4] - q.P * c * q.z) / q.P).toBeLessThan(1e-9); expect(Math.abs(f[2] - forward * -q.P * c * q.slope) / q.P).toBeLessThan(1e-8); }));
      for (const s of secondaryForces(r, [t])) for (let k = 0; k < 6; k++) expect(Math.abs(s.total[k] - s.primary[k]) / 5e6).toBeLessThan(1e-8);
    }
  });
  it('does not depend on the mesh or on the orientation of the model', () => {
    const u = (els: BeamPart[], X?: number[]) => { const t = makeTendon(els, spec({ ecc: [0, 0.5, -0.5, 0.5, 0], inflection: 0.08 })), q = (p: V3) => (X ? xPoint(X, p) : p), ax = X ? { axes: { k: 'plane' as const, o: O, x: xVector(X, v(1, 0, 0)), y: xVector(X, v(0, 1, 0)), z: xVector(X, v(0, 0, 1)) } } : {}; const m = buildModel(t.elements, [0, 25, 50].map((x, i) => support(q(v(x, 0, 0)), parseDofs(i ? 'uy uz' : 'ux uy uz rx'), ax)), t.loads, 1e-6), r = runAnalysis(m, { kind: 'static' }), s = secondaryForces(r, [t]), b = s.reduce((a, c) => (Math.abs(c.s - 25) < Math.abs(a.s - 25) - 1e-9 ? c : a)); return [b.total[4], b.total[4] - b.primary[4]]; };
    const a = u(g([0, 25, 50])), b = u(g([0, 25, 50], 13)), X = xRotate(v(1, 0, 2), v(0.3, 1, -0.4), 0.9), c = u(g([0, 25, 50], 4).map(e => ({ ...e, a: xPoint(X, e.a), b: xPoint(X, e.b), ref: xVector(X, v(0, 0, 1)) })), X);
    // Friction at an eccentricity is a distributed moment, which line loads can only follow from node to node: the redundant moment depends on the mesh a little.
    for (const q of [b, c]) { expect(Math.abs(q[0] / a[0] - 1)).toBeLessThan(2e-4); expect(Math.abs(q[1] / a[1] - 1)).toBeLessThan(5e-4); }
  });
  it('a curve beside the beam gives the same tendon as its eccentricities', () => {
    const L = 30, a = 0.8, pts = Array.from({ length: 31 }, (_, i) => v(i, 0, -4 * a * (i / L) * (1 - i / L))), c = cv.nurbsFromControlPoints([v(0, 0, 0), v(L / 2, 0, -2 * a), v(L, 0, 0)], 2), e = makeTendon(g([0, L]), spec({ ecc: [0, a, 0] })), k = makeTendon(g([0, L]), spec({ curve: c })), back = makeTendon(g([0, L]), spec({ curve: cv.reverseCurve(c) }));
    for (const t of [k, back]) { expect(t.length / e.length).toBeCloseTo(1, 9); expect(t.angle / e.angle).toBeCloseTo(1, 7); expect(t.stations[0].P / e.stations[0].P).toBeCloseTo(1, 7); expect(t.zone[0] / e.zone[0]).toBeCloseTo(1, 5); }
    const poly = makeTendon(g([0, L]), spec({ curve: cv.polyline(pts), size: 1 })); expect(poly.length / e.length).toBeCloseTo(1, 4); expect(poly.angle / e.angle).toBeCloseTo(29 / 30, 2);      // a polygon has no kink at its ends
  });
  it('jacking from the other end mirrors the force; a tendon can start and stop inside the members', () => {
    const at = [0, 12, 25, 38, 50], ecc = [0, 0.5, -0.5, 0.5, 0], a = makeTendon(g([0, 25, 50]), spec({ ecc, at, jack: 'start' })), b = makeTendon(g([0, 25, 50]), spec({ ecc, at, jack: 'end' }));
    a.stations.forEach((s, i) => expect(s.P / b.stations[b.stations.length - 1 - i].P).toBeCloseTo(1, 9)); expect(a.zone[0]).toBeCloseTo(b.zone[1], 7); expect(a.elongation.start).toBeCloseTo(b.elongation.end, 12);
    const cap = makeTendon(g([0, 25, 50]), spec({ ecc: [-0.3, -0.6, -0.3], at: [18, 25, 32], shape: 'straight' })); balanced(cap, 50, 'cap tendon');
    const m = buildModel(cap.elements, sup([0, 25, 50]), cap.loads, 1e-6), r = runAnalysis(m, { kind: 'static' }), first = memberForces(m, r.cases[0], 0, 1); expect(Math.abs(first[0])).toBeLessThan(1); expect(m.beams.some((_, e) => memberForces(m, r.cases[0], e, 0)[0] < -4e6)).toBe(true);
    // Compared with −P e outside the tendon (zero), everything is secondary there and linear.
    const s = secondaryForces(r, [cap]); expect(s[0].s).toBeCloseTo(18, 6); expect(Math.min(...s.map(x => x.s))).toBeGreaterThan(17.9);
  });
  it('several tendons: the second one divides the members further and the loads of the first still find them', () => {
    const A = makeTendon(g([0, 25, 50]), spec({ ecc: [0, 0.5, -0.5, 0.5, 0], lc: 'PT' })), B = makeTendon(A.elements, spec({ ecc: [0.3, 0.45, 0.1], at: [0, 17.3, 50], lc: 'PT', force: 2e6 })), m = buildModel(B.elements, sup([0, 25, 50]), [...A.loads, ...B.loads], 1e-6), r = runAnalysis(m, { kind: 'static' });
    expect(m.warnings).toEqual([]); const f = resultant(m, O); expect(len(f.F)).toBeLessThan(1e-3); expect(len(f.M)).toBeLessThan(1e-2);
    const s = secondaryForces(r, [A, B]), X = s.find(q => Math.abs(q.s - 25) < 1e-6)!, k = (X.total[4] - X.primary[4]) / 25; for (const q of s) expect(Math.abs(q.total[4] - q.primary[4] - k * (q.s < 25 ? q.s : 50 - q.s)) / 5e6).toBeLessThan(4e-4);       // m; at the new nodes the loads of A are only as fine as its own elements
    const lost = buildModel(g([0, 25, 50]), sup([0, 25, 50]), A.loads, 1e-6); expect(lost.warnings.join()).toMatch(/Connect the Elements output of the Tendon/);
  });
});

describe('losses', () => {
  it('anchorage slip: the lost area equals the slip for any profile, and the force meets the friction curve at the end of the zone', () => {
    for (const slip of [0.002, 0.006, 0.02, 0.06]) for (const jack of ['start', 'end', 'both'] as const) {
      const o = spec({ ecc: [0.2, 0.55, -0.6, 0.5, 0], at: [0, 11, 25, 39, 50], inflection: 0.1, slip, jack }), t = makeTendon(g([0, 25, 50]), o), t0 = makeTendon(g([0, 25, 50]), { ...o, slip: 0 });
      // ∫ (P before − P after) dl over the grid, against slip · E · A for each jacked end.
      let area = 0; for (let i = 1; i < t.stations.length; i++) { const a = t.stations[i - 1], b = t.stations[i]; area += ((a.Pjack - a.P) + (b.Pjack - b.P)) / 2 * dist(a.p, b.p); }
      expect(area / ((jack === 'both' ? 2 : 1) * slip * o.E * o.area), `${slip} ${jack}`).toBeCloseTo(1, 2); expect(t0.stations.every(s => Math.abs(s.P - s.Pjack) < 1e-6)).toBe(true);
      expect(t.stations.every(s => s.P <= s.Pjack + 1e-6)).toBe(true);
    }
  });
  it('worked example of the Caltrans Bridge Design Practice 5.2: friction to point E and slip zone', () => {
    // K = 0.0002/ft, μ = 0.15, x = 142.8 ft, α = 0.462 rad: FCpF = 0.907. A circular tendon with that angle, small angles: e″ = const.
    const FT = 0.3048, L = 142.8 * FT, a = 0.462 * L / 8, t = makeTendon(g([0, L]), spec({ ecc: [0, a, 0], mu: 0.15, K: 0.0002 / FT, slip: 0, jack: 'start', smallAngles: true })); expect(t.angle).toBeCloseTo(0.462, 9); expect(t.stations[t.stations.length - 1].P / 5e6).toBeCloseTo(0.907, 3);
    // Slip 0.375 in, Ep = 28,500 ksi, 11.34 ksi lost over 113.4 ft of a tendon stressed to 202.5 ksi: x = 94.37 ft with friction taken as a straight line, 18.87 ksi lost at the anchor.
    const KSI = 6894757.2931783, Ls = 113.4 * FT, lam = -Math.log(1 - 11.34 / 202.5) / Ls, s = makeTendon(g([0, 3 * Ls]), spec({ ecc: [0, 0], shape: 'straight', force: 202.5 * KSI * 0.0035, E: 28500 * KSI, mu: 0, K: lam, slip: 0.375 * 0.0254, jack: 'start' }));
    expect(s.zone[0] / FT / 94.37).toBeGreaterThan(0.97); expect(s.zone[0] / FT / 94.37).toBeLessThan(1.03); expect((202.5 - s.stations[0].P / 0.0035 / KSI) / 18.87).toBeGreaterThan(0.97); expect((202.5 - s.stations[0].P / 0.0035 / KSI) / 18.87).toBeLessThan(1.03);
  });
  it('without friction the slip is spread over the whole tendon; lump sum and shortening are uniform', () => {
    const t = makeTendon(g([0, 20]), spec({ ecc: [0.3, 0.3], shape: 'straight', mu: 0, K: 0, slip: 0.004, jack: 'start' })), P = 5e6 - 0.004 / 20 * 195e9 * 0.0035; t.stations.forEach(s => expect(s.P / P).toBeCloseTo(1, 10)); expect(t.messages.join()).toMatch(/far end/);
    const both = makeTendon(g([0, 20]), spec({ ecc: [0.3, 0.3], shape: 'straight', mu: 0, K: 0, slip: 0.004 })); both.stations.forEach(s => expect(s.P / (5e6 - 0.008 / 20 * 195e9 * 0.0035)).toBeCloseTo(1, 9)); expect(both.elongation.start).toBeCloseTo(both.elongation.end, 12);
    const lt = makeTendon(g([0, 20]), spec({ ecc: [0, 0.3, 0], slip: 0, longTerm: 1e8 })), l0 = makeTendon(g([0, 20]), spec({ ecc: [0, 0.3, 0], slip: 0 })); lt.stations.forEach((s, i) => expect(l0.stations[i].P - s.P).toBeCloseTo(1e8 * 0.0035, 3));
  });
  it('says what is wrong in plain words', () => {
    const go = (o: Partial<TendonOptions>, els = g([0, 25, 50])) => () => makeTendon(els, spec({ ecc: [0, 0.5, 0], ...o }));
    expect(go({}, [])).toThrow(/no members/); expect(go({ ecc: [0.1] })).toThrow(/two or more points/); expect(go({ at: [0, 1] })).toThrow(/3 eccentricities but 2 positions/); expect(go({ at: [0, 30, 20] })).toThrow(/must increase/); expect(go({ at: [0, 30, 60] })).toThrow(/between 0 and the length of the members, 50 m/);
    expect(go({ ecc: [0, 0.2, 0.4, 0] })).toThrow(/neither a low nor a high point/); expect(go({ ecc: [0, 0.5, -0.5, 0.5, 0], inflection: 0.6 })).toThrow(/would lie outside/); expect(go({ force: 0 })).toThrow(/jacking force must be positive/); expect(go({ slip: 5 })).toThrow(/takes away the whole tendon force/); expect(go({ longTerm: 5e9 })).toThrow(/larger than the tendon force/); expect(go({ mu: -1 })).toThrow(/friction coefficient must not be negative/); expect(go({ shortening: 2 })).toThrow(/between 0 and 1/);
    expect(go({ curve: cv.line(v(-5, 0, 0), v(50, 0, 0)) })).toThrow(/reaches past the ends/); expect(go({ curve: cv.polyline([v(0, 0, 0), v(30, 0, 0), v(20, 0, 1), v(50, 0, 0)]) })).toThrow(/turns back/);
    expect(go({ curve: cv.line(v(0, 0, 0), v(10, 0, 0)) }, [beam(v(0, 0, 0), v(10, 0, 0), mat, sec), beam(v(10, 0, 0), v(20, 0, 5), mat, sec)])).toThrow(/one straight line/);
    expect(go({}, [beam(v(0, 0, 0), v(10, 0, 0), mat, sec, { type: 'truss' })])).toThrow(/frame members/); expect(go({ ecc: [0.2, 0.5, 0] }, [beam(v(0, 0, 0), v(10, 0, 0), mat, sec, { relStart: 'ry' })])).toThrow(/released where the tendon is anchored/); expect(go({}, [beam(v(0, 0, 0), v(10, 0, 0), mat, sec), beam(v(11, 0, 0), v(20, 0, 0), mat, sec)])).toThrow(/separate parts/);
    expect(() => secondaryForces({ cases: [] } as any, [])).toThrow(/at least one Tendon/);
  });
  it('profile: slopes agree at the inflection points and are level at low and high points', () => {
    const { pieces } = profile([0, 10, 25, 40, 50], [0, -1, 0.8, -1, 0], 'parabola', 0.1), sl = (p: typeof pieces[number], s: number) => p.z[1] + 2 * p.z[2] * (s - p.a), val = (p: typeof pieces[number], s: number) => p.z[0] + p.z[1] * (s - p.a) + p.z[2] * (s - p.a) ** 2;
    for (let i = 1; i < pieces.length; i++) { expect(val(pieces[i - 1], pieces[i].a)).toBeCloseTo(pieces[i].z[0], 12); expect(sl(pieces[i - 1], pieces[i].a)).toBeCloseTo(pieces[i].z[1], 12); }
    expect(pieces.map(p => p.b)).toEqual([10, 22.5, 25, 27.5, 40, 50]);
  });
});
