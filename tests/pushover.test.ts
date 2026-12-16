import { describe, it, expect } from 'vitest';
import { buildModel, material, secRect, secI, plasticModulus, BeamPart, ElementPart } from '../src/fe/model';
import { beamChain, support, pointLoad, pointMass, lineLoad } from '../src/fe/parts';
import { runAnalysis } from '../src/fe/analysis';
import { nearestNode } from '../src/fe/post';
import { v } from '../src/geom/vec';
import { twoStorey, twoStoreyCollapse } from '../src/verify/builders-pushover';
import { resultTable } from '../src/components/structure';
import { unitSystem } from '../src/fe/units';
import opensees from './fixtures/opensees-two-storey.json';

const mat = material('Steel', 210e9, 0.3, 7850, 355e6, 0), sec = secRect(0.1, 0.2), Mp = sec.Zy! * 355e6, Py = sec.A * 355e6;
const hinged = (els: ElementPart[]) => els.map(e => ({ ...e, hinge: { my: 0, mz: 0, kh: 0, pm: 0 } } as BeamPart));
const inPlane = (els: ElementPart[]) => { const seen = new Set<string>(); return els.flatMap(e => e.kind === 'beam' ? [e.a, e.b] : []).filter(p => { const k = `${p.x},${p.z}`; if (seen.has(k)) return false; seen.add(k); return true; }).map(p => support(p, 'uy rx rz')); };

describe('plastic section moduli', () => {
  it('match the closed forms, and the outline method agrees with them', () => {
    expect(sec.Zy).toBeCloseTo(0.1 * 0.2 ** 2 / 4, 15);
    expect(plasticModulus(sec.shape!.outer, 'y')).toBeCloseTo(sec.Zy!, 15);
    const I = secI(0.3, 0.15, 0.0071, 0.0107);
    expect(plasticModulus(I.shape!.outer, 'y')).toBeCloseTo(I.Zy!, 12);
    expect(plasticModulus(I.shape!.outer, 'z')).toBeCloseTo(I.Zz!, 12);
  });
});

describe('pushover', () => {
  const ts = { E: 210e9, fy: 355e6, b: 0.1, d: 0.2, L: 6, h: 4, H: 20000, V: 40000 };
  it('two-storey frame: the capacity curve agrees with OpenSeesPy at every hinge event', () => {
    const b = twoStorey(ts), r = runAnalysis(b.model, b.options), steps = r.pushover!.steps;
    const curve = opensees.curve as number[][];
    const at = (x: number) => { for (let i = 1; i < curve.length; i++) if (curve[i][0] >= x) { const t = (x - curve[i - 1][0]) / (curve[i][0] - curve[i - 1][0]); return curve[i - 1][1] + t * (curve[i][1] - curve[i - 1][1]); } return NaN; };
    for (const s of steps.slice(1)) expect(Math.abs(at(s.disp) - s.lambda) / s.lambda, `at ${s.disp}`).toBeLessThan(2e-3);
    expect(Math.abs(opensees.maxLoadFactor - steps[steps.length - 1].lambda) / steps[steps.length - 1].lambda).toBeLessThan(2e-3);
    expect(steps[steps.length - 1].lambda).toBeCloseTo(twoStoreyCollapse(4, 6, 20000, 40000, Mp), 8);
    // Base shear is the load factor times the horizontal pattern load (2H).
    expect(steps[steps.length - 1].baseShear).toBeCloseTo(steps[steps.length - 1].lambda * 40000, 4);
    // Equilibrium of every recorded step.
    for (const c of r.cases.slice(1)) expect(c.equilibrium.relError).toBeLessThan(1e-9);
  });

  it('gravity first, then the push: the collapse load follows from the combined mechanism with V fixed', () => {
    const h = 4, L = 8, B = v(0, 0, h), C = v(L / 2, 0, h), D = v(L, 0, h);
    const els = hinged([...beamChain(v(0, 0, 0), B, 4, mat, sec), ...beamChain(B, C, 4, mat, sec), ...beamChain(C, D, 4, mat, sec), ...beamChain(v(L, 0, 0), D, 4, mat, sec)]);
    for (const f of [0.8, 0.95]) {
      const V = f * 8 * Mp / L;
      const m = buildModel(els, [...inPlane(els), support(v(0, 0, 0)), support(v(L, 0, 0))], [pointLoad(C, v(0, 0, -V), v(), 'G'), pointLoad(B, v(1, 0, 0), v(), 'P')]);
      const r = runAnalysis(m, { kind: 'pushover', gravity: 'G', pattern: 'P', direction: 'x', control: nearestNode(m, D), target: 0.5 }), st = r.pushover!.steps;
      expect(r.pushover!.stop).toMatch(/mechanism/);
      expect(st[st.length - 1].baseShear).toBeCloseTo((6 * Mp - V * L / 2) / h, 4);
    }
  });

  it('a beam-end hinge formed by gravity unloads when the frame sways, and keeps its plastic rotation', () => {
    const h = 4, L = 8, B = v(0, 0, h), D = v(L, 0, h), col = secRect(0.15, 0.3), w = 14 * Mp / L ** 2;
    const els = hinged([...beamChain(v(0, 0, 0), B, 4, mat, col), ...beamChain(B, D, 8, mat, sec, { id: 'beam' }), ...beamChain(v(L, 0, 0), D, 4, mat, col)]);
    const m = buildModel(els, [...inPlane(els), support(v(0, 0, 0)), support(v(L, 0, 0))], [lineLoad(v(0, 0, -w), undefined, { lc: 'G', ids: ['beam'] }), pointLoad(B, v(1, 0, 0), v(), 'P')]);
    const r = runAnalysis(m, { kind: 'pushover', gravity: 'G', pattern: 'P', direction: 'x', control: nearestNode(m, D), target: 0.5 }), info = r.pushover!;
    expect(info.stop).toMatch(/mechanism/);
    const u = info.hinges.find(x => x.unloaded >= 0)!;
    expect(u).toBeTruthy();
    expect(u.formed).toBeLessThan(info.gravitySteps);                     // formed under gravity
    const last = r.cases[r.cases.length - 1], idx = 12 * u.e + 6 * u.end + 4;
    expect(Math.abs(last.beamQ[idx])).toBeLessThan(u.mp * 0.999);           // elastic again
    expect(u.rot[u.rot.length - 1]).toBeCloseTo(u.rot[u.unloaded], 12);     // plastic rotation frozen
    for (const c of r.cases.slice(1)) expect(c.equilibrium.relError).toBeLessThan(1e-9);
  });

  it('P-Δ: after the base hinge of a column forms, the base shear falls with slope −N/L', () => {
    const L = 3, N = 0.3 * Py, top = v(0, 0, L), els = hinged(beamChain(v(0, 0, 0), top, 6, mat, sec));
    const m = buildModel(els, [...inPlane(els), support(v(0, 0, 0))], [pointLoad(top, v(0, 0, -N), v(), 'G'), pointLoad(top, v(1, 0, 0), v(), 'P')]);
    const ctl = nearestNode(m, top);
    const r = runAnalysis(m, { kind: 'pushover', gravity: 'G', pattern: 'P', direction: 'x', control: ctl, target: 0.2, pDelta: true, minStiffness: -5 }), st = r.pushover!.steps;
    expect(r.pushover!.stop).toMatch(/target/);
    const a = st[st.length - 2], b = st[st.length - 1];
    expect((b.baseShear - a.baseShear) / (b.disp - a.disp)).toBeCloseTo(-N / L, 2);
    // Without a negative limit the analysis stops where the stiffness reaches zero.
    const r0 = runAnalysis(m, { kind: 'pushover', gravity: 'G', pattern: 'P', direction: 'x', control: ctl, target: 0.2, pDelta: true });
    expect(r0.pushover!.stop).toMatch(/stiffness/);
  });

  it('mass patterns: the pattern adds up to 1 N so the load factor is the base shear; triangular puts more load higher up', () => {
    const h = 3.5, L = 6, levels = [h, 2 * h];
    const els: ElementPart[] = [];
    for (const x of [0, L]) { els.push(...beamChain(v(x, 0, 0), v(x, 0, h), 2, mat, sec), ...beamChain(v(x, 0, h), v(x, 0, 2 * h), 2, mat, sec)); }
    for (const z of levels) els.push(...beamChain(v(0, 0, z), v(L, 0, z), 2, mat, sec));
    const m0 = material('Massless', 210e9, 0.3, 0, 355e6, 0);
    const parts = hinged(els.map(e => (e.kind === 'beam' ? { ...e, mat: m0 } : e)));
    const masses = levels.flatMap(z => [pointMass(v(0, 0, z), 10000), pointMass(v(L, 0, z), 10000)]);
    const m = buildModel([...parts, ...masses], [...inPlane(parts), support(v(0, 0, 0)), support(v(L, 0, 0))], []);
    const top = nearestNode(m, v(0, 0, 2 * h));
    for (const pattern of ['uniform', 'triangular', 'mode']) {
      const r = runAnalysis(m, { kind: 'pushover', pattern, direction: 'x', control: top, target: 0.02 });
      const s = r.pushover!.steps[1];
      expect(s.baseShear).toBeCloseTo(s.lambda, 6);
      expect(-r.cases[1].equilibrium.reactions[0]).toBeCloseTo(s.lambda, 3);
    }
    // Triangular: forces at the two levels in the ratio of their heights (1 : 2), so the overturning moment per unit
    // base shear is (1·h + 2·2h)/3 = 5h/3, against 3h/2 for the uniform pattern.
    const moment = (pattern: string) => { const r = runAnalysis(m, { kind: 'pushover', pattern, direction: 'x', control: top, target: 0.001 }), c = r.cases[1], s = r.pushover!.steps[1]; let M = 0; for (const sp of m.supports) M += c.reactions[6 * sp.node + 4]; for (const sp of m.supports) M += -c.reactions[6 * sp.node + 2] * m.nodes[3 * sp.node]; return Math.abs(M) / s.baseShear; };
    expect(moment('triangular')).toBeCloseTo(5 * h / 3, 6);
    expect(moment('uniform')).toBeCloseTo(3 * h / 2, 6);
    expect(() => runAnalysis(buildModel(parts, [...inPlane(parts), support(v(0, 0, 0)), support(v(L, 0, 0))], []), { kind: 'pushover', pattern: 'uniform', direction: 'x', control: top, target: 0.02 })).toThrow(/mass/);
  });

  it('reports a missing plastic moment, an unknown pattern and a model without hinges', () => {
    const top = v(0, 0, 3), els = beamChain(v(0, 0, 0), top, 2, mat, sec);
    const m = buildModel(hinged(els), [...inPlane(els), support(v(0, 0, 0))], [pointLoad(top, v(1, 0, 0), v(), 'P')]);
    expect(() => runAnalysis(m, { kind: 'pushover', pattern: 'wind', direction: 'x', control: 1, target: 0.1 })).toThrow(/pattern/);
    expect(() => runAnalysis(m, { kind: 'pushover', pattern: 'P', direction: 'w', control: 1, target: 0.1 })).toThrow(/Direction/);
    const plain = buildModel(els, [...inPlane(els), support(v(0, 0, 0))], [pointLoad(top, v(1, 0, 0), v(), 'P')]);
    const r = runAnalysis(plain, { kind: 'pushover', pattern: 'P', direction: 'x', control: nearestNode(plain, top), target: 0.1 });
    expect(r.messages.join(' ')).toMatch(/No element has plastic hinge properties/);
    const gsec = { ...sec, Zy: undefined, Zz: undefined };
    const m2 = buildModel(hinged(beamChain(v(0, 0, 0), top, 2, mat, gsec)), [support(v(0, 0, 0))], [pointLoad(top, v(1, 0, 0), v(), 'P')]);
    expect(() => runAnalysis(m2, { kind: 'pushover', pattern: 'P', direction: 'x', control: 1, target: 0.1 })).toThrow(/plastic modulus/);
  });

  it('writes the capacity curve and the hinges as tables', () => {
    const b = twoStorey(ts), r = runAnalysis(b.model, b.options), u = unitSystem('SI');
    const steps = resultTable(r, 0, 5, u), hinges = resultTable(r, 0, 6, u);
    expect(steps.length).toBe(r.pushover!.steps.length + 1);
    expect(steps[0]).toEqual(['Step', 'Load factor', 'Base shear [kN]', 'Displacement [mm]', 'Stiffness ratio', 'Hinges formed']);
    expect(hinges.length).toBe(r.pushover!.hinges.length + 1);
    expect(hinges.slice(1).map(x => x[0])).toEqual([...hinges.slice(1).map(x => x[0])].sort((a, b) => Number(a) - Number(b)));
  });
});
