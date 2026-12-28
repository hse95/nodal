import { describe, it, expect } from 'vitest';
import { movingLoads, aashto, vehicle } from '../src/fe/moving';
import { makeTendon, TendonOptions } from '../src/fe/tendon';
import { runAnalysis, AnalysisOptions } from '../src/fe/analysis';
import { buildModel, secGeneric, material, BeamPart, ElementPart, LoadPart } from '../src/fe/model';
import { beam, beamChain, support, pointLoad, lineLoad, combo } from '../src/fe/parts';
import { registry } from '../src/core/graph';
import '../src/components/bridge';
import { V3, v } from '../src/geom/vec';

/** Cases added by an independent review: each of them failed before the matching correction. */
const mat = material('Concrete', 30e9, 0.2, 2500, 40e6, 1e-5), sec = secGeneric('s', 1, 0.2, 0.1, 0.7);
const spec = (o: Partial<TendonOptions>): TendonOptions => ({ force: 5e6, area: 0.0035, E: 195e9, mu: 0.2, K: 0.0012, slip: 0, jack: 'start', ...o });

describe('two-truck combination with turned local axes', () => {
  const env = (angle: number, response: string) => {
    const x = [0, 30, 62, 88], m = buildModel(x.slice(1).flatMap((q, i) => beamChain(v(x[i], 0, 0), v(q, 0, 0), 2, mat, secGeneric('q', 1, 0.2, 0.2, 0.7), { id: 'g', angle })), x.map((q, i) => support(v(q, 0, 0), i ? 'uy uz' : 'ux uy uz rx')), []);
    return movingLoads(m, { response, vehicles: aashto('HL-93', false), stations: 22 }).stations;
  };
  it('hogging gets the two trucks whatever the sign of the moment is called: section turned by 180° and by ±90°', () => {
    const ref = env(0, 'My'); expect(ref.some(s => s.min.vehicle.includes('two trucks'))).toBe(true);
    for (const [angle, name, sign] of [[Math.PI, 'My', -1], [Math.PI / 2, 'Mz', 1], [-Math.PI / 2, 'Mz', -1]] as [number, string, number][]) {
      const q = env(angle, name);
      for (const s of [0, 15, 30, 31, 46, 62, 75]) {
        const a = ref.find(k => Math.abs(k.s - s) < 1.1)!, b = q.find(k => Math.abs(k.s - a.s) < 1e-9)!, [hog, sag] = sign > 0 ? [b.min, b.max] : [b.max, b.min];
        expect(sign * hog.value / 1e6, `${name} turned by ${angle} at ${s} m`).toBeCloseTo(a.min.value / 1e6, 8); expect(sign * sag.value / 1e6).toBeCloseTo(a.max.value / 1e6, 8); expect(hog.vehicle).toBe(a.min.vehicle);
      }
    }
  });
});

describe('tendon', () => {
  it('overlapping slip zones that meet at a kink: every side of the kink has its own force', () => {
    // Two straight legs of 10 m, kink α over the middle, jacked at both ends. By symmetry the zones meet at the kink, and each leg loses the slip:
    // P (1 − e^−Kl)/K − c (e^Kl − 1)/K = Δ E A, with the force c e^Kl on both sides of the kink.
    const a = 0.4, o = spec({ ecc: [0, a, 0], shape: 'straight', slip: 0.012, jack: 'both' }), t = makeTendon([beam(v(0, 0, 0), v(20, 0, 0), mat, sec, { id: 'g' })], o), l = Math.hypot(10, a), K = o.K, c = (o.force * (1 - Math.exp(-K * l)) / K - o.slip * o.E * o.area) * K / (Math.exp(K * l) - 1), mid = t.stations.filter(s => Math.abs(s.s - 10) < 1e-9);
    expect(mid).toHaveLength(2); for (const s of mid) expect(s.P / (c * Math.exp(K * l))).toBeCloseTo(1, 9); expect(t.stations[0].P / c).toBeCloseTo(1, 9);
  });
  it('members whose local z axes point to opposite sides are refused, since the eccentricity would change sides; a V and a frame corner are fine', () => {
    const go = (p: [V3, V3][]) => () => makeTendon(p.map(([a, b]) => beam(a, b, mat, sec, { id: 'c' })), spec({ ecc: [0.2, 0.2], shape: 'straight' }));
    expect(go([[v(0, 0, 0), v(0, 0, 5)], [v(0, 0, 10), v(0, 0, 5)]])).toThrow(/local z axes.*opposite sides/);
    expect(go([[v(0, 0, 0), v(0, 0, 5)], [v(0, 0, 5), v(0, 0, 10)]])).not.toThrow();
    expect(go([[v(0, 0, 10), v(2, 0, 0)], [v(2, 0, 0), v(4, 0, 10)]])).not.toThrow();
    expect(go([[v(0, 0, 5), v(8, 0, 5)], [v(8, 0, 5), v(8, 0, 0)]])).not.toThrow();
    expect(go([[v(0, 0, 5), v(8, 0, 5)], [v(8, 0, 0), v(8, 0, 5)]])).toThrow(/opposite sides/);
  });
});

describe('prestress in analyses with geometric stiffness', () => {
  const t = makeTendon([beam(v(0, 0, 0), v(20, 0, 0), mat, sec, { id: 'g' })], spec({ ecc: [0, 0.4, 0], lc: 'PT' })), sup = [support(v(0, 0, 0), 'ux uy uz rx'), support(v(20, 0, 0), 'uy uz')];
  const model = (extra: LoadPart[] = []) => buildModel(t.elements as ElementPart[], sup, [...t.loads, pointLoad(v(20, 0, 0), v(-1e6, 0, 0), v(), 'AX'), lineLoad(v(0, 0, -1e4), undefined, { lc: 'DL' }), ...extra]);
  it('a load set with tendon forces is refused with the reason; sets without them run', () => {
    const m = model();
    for (const kind of ['second-order', 'buckling', 'nonlinear'] as AnalysisOptions['kind'][]) {
      expect(() => runAnalysis(m, { kind, loadSet: 'PT', steps: 1 }), kind).toThrow(/"PT" contains tendon forces.*inside the member/s);
      expect(() => runAnalysis(m, { kind, loadSet: 'AX', steps: 1, modes: 1 }), kind).not.toThrow();
    }
    expect(() => runAnalysis(m, { kind: 'second-order' })).toThrow(/tendon forces/);                     // all cases
    const c = model([combo('U', { PT: 1, DL: 1.2 }), combo('S', { AX: 1, DL: 1, PT: 0 })]);
    expect(() => runAnalysis(c, { kind: 'second-order', loadSet: 'U' })).toThrow(/"U" contains tendon forces/); expect(() => runAnalysis(c, { kind: 'second-order', loadSet: 'S' })).not.toThrow();
    // The Euler load is that of the axial load alone: π²EI/L² over 1 MN.
    expect(runAnalysis(m, { kind: 'buckling', loadSet: 'AX', modes: 1 }).modes[0].value / (Math.PI ** 2 * 30e9 * 0.1 / 400 / 1e6)).toBeCloseTo(1, 4);
    expect(() => runAnalysis(m, { kind: 'static' })).not.toThrow(); expect(() => runAnalysis(m, { kind: 'modal', modes: 1 })).not.toThrow();
  });
  it('pushover: refused only when P-Δ uses gravity loads that hold a tendon', () => {
    const o: AnalysisOptions = { kind: 'pushover', gravity: 'PT', pattern: 'DL', direction: 'z', control: 5, target: 0.01 };
    expect(() => runAnalysis(model(), { ...o, pDelta: true })).toThrow(/tendon forces/);
    let text = ''; try { runAnalysis(model(), o); } catch (e) { text = String(e); } expect(text).not.toMatch(/tendon/);
  });
  it('the mark stays on the loads when a moving load divides the members', () => {
    const q = movingLoads(model(), { response: 'My', vehicles: [vehicle('a', [{ P: 1e5, gap: [0, 0] }])], stations: 7 });
    expect(() => runAnalysis(q.model, { kind: 'second-order', loadSet: 'PT' })).toThrow(/tendon forces/); expect(() => runAnalysis(q.model, { kind: 'second-order', loadSet: 'LL max' })).not.toThrow();
  });
});

describe('Vehicle component', () => {
  it('a lane load given for the deflection rule acts only in the combination that has a lane load', () => {
    const d = registry.get('fe.vehicle')!, run = (type: string, lane?: number) => (d.solve as any)([type, undefined, undefined, 0, lane, undefined, true, 'x'], { units: 'SI', warn() {} })[0];
    const q = run('HL-93 deflection', 12); expect(q[0].lane).toBe(0); expect(q[1].lane).toBeCloseTo(12e3, 6);      // the truck alone stays alone
    expect(run('HL-93 truck', 12)[0].lane).toBeCloseTo(12e3, 6); expect(run('HL-93', 12).map((k: any) => k.lane)).toEqual([12e3, 12e3, 12e3]);
  });
});
export type { BeamPart };
