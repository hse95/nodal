import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import '../src/components';
import { SceneBuilder, standDir } from '../src/ui/scene';
import { unitSystem } from '../src/fe/units';
import { VIEW_DEFAULTS } from '../src/components/structure';
import { runAnalysis } from '../src/fe/analysis';
import { buildModel, material, secRect } from '../src/fe/model';
import { beamChain, support, pointLoad } from '../src/fe/parts';
import { v, V3 } from '../src/geom/vec';

const u = unitSystem('SI'), S = material('Steel', 200e9, 0.3, 7850, 345e6, 1.2e-5), sec = secRect(0.2, 0.2);
const m = (x: number, y: number, z: number, bar = false) => { const k = Math.hypot(x, y, z); return { d: v(x / k, y / k, z / k), bar }; };
const near = (a: V3, b: V3) => { expect(a.x).toBeCloseTo(b.x, 9); expect(a.y).toBeCloseTo(b.y, 9); expect(a.z).toBeCloseTo(b.z, 9); };
const draw = (els: any[], sup: any[], loads: any[], o: any = {}) => { const r = runAnalysis(buildModel(els, sup, loads), { kind: 'static' }), b = new SceneBuilder(u, false); b.result(r, { ...VIEW_DEFAULTS, loads: false, deformed: false, undeformed: false, ...o } as any, 'n'); b.finish(); return { r, b }; };
/** Labels of reactions with their number and the direction in which they are pushed away from the support. */
const labels = (b: SceneBuilder) => b.labels.filter(l => l.cls === 'react');

describe('support symbols stand straight', () => {
  it('a column gives a level footing, also with a brace, a beam or a slope', () => {
    near(standDir([m(0, 0, 1)]), v(0, 0, 1)); near(standDir([m(0, 0, 1), m(6, 0, 5, true)]), v(0, 0, 1)); near(standDir([m(0, 0, 1), m(6, 0, 5)]), v(0, 0, 1));
    near(standDir([m(0, 0, 1), m(1, 0, 0)]), v(0, 0, 1)); near(standDir([m(0.4, 0.2, 1)]), v(0, 0, 1)); near(standDir([m(0, 0, 1), m(0, 0, -1)]), v(0, 0, 1)); near(standDir([m(0, 0, -1)]), v(0, 0, -1)); near(standDir([]), v(0, 0, 1));
  });
  it('a beam gives an upright wall square to it in plan, also when it slopes or has a brace', () => {
    near(standDir([m(1, 0, 0)]), v(1, 0, 0)); near(standDir([m(1, 0, 0.5)]), v(1, 0, 0)); near(standDir([m(-1, -1, 0)]), v(-Math.SQRT1_2, -Math.SQRT1_2, 0)); near(standDir([m(1, 0, 0), m(1, 0, 5, true)]), v(1, 0, 0));
    near(standDir([m(1, 0, 0), m(-1, 0, 0)]), v(0, 0, 1)); near(standDir([m(1, 0, 3, true)]), v(0, 0, 1));
  });
  it('the footing under a braced column is drawn level', () => {
    const els = [...beamChain(v(0, 0, 0), v(0, 0, 5), 1, S, sec, {}), ...beamChain(v(0, 0, 5), v(6, 0, 5), 1, S, sec, {}), ...beamChain(v(6, 0, 0), v(6, 0, 5), 1, S, sec, {}), { ...beamChain(v(0, 0, 0), v(6, 0, 5), 1, S, sec, {})[0], type: 'truss' }];
    const { b } = draw(els, [support(v(0, 0, 0), 'fixed'), support(v(6, 0, 0), 'fixed')], [pointLoad(v(0, 0, 5), v(1e4, 0, 0))], { reactions: false });
    const o = b.group.getObjectByName('supports') as THREE.Mesh, p = o.geometry.getAttribute('position'); let top = -Infinity; const levels = new Set<number>();
    for (let i = 0; i < p.count; i++) { top = Math.max(top, p.getZ(i)); levels.add(Math.round(p.getZ(i) * 1e4)); }
    expect(top).toBeCloseTo(0, 6); expect(levels.size).toBe(2);
  });
});

describe('reactions are drawn as components', () => {
  const col = () => beamChain(v(0, 0, 0), v(0, 0, 4), 1, S, sec, {}), run = (f: V3, o: any = {}) => draw(col(), [support(v(0, 0, 0), 'fixed')], [pointLoad(v(0, 0, 4), f)], o);
  it('one arrow and one value for each direction, equal to the reactions of the analysis', () => {
    const { r, b } = run(v(3000, 4000, -50000)), q = r.cases[0].reactions, t = labels(b).map(l => l.text).sort();
    expect(q[0]).toBeCloseTo(-3000, 3); expect(q[1]).toBeCloseTo(-4000, 3); expect(q[2]).toBeCloseTo(50000, 3);
    expect(t).toEqual(['12 kN·m', '16 kN·m', '3 kN', '4 kN', '50 kN']);
  });
  it('a push comes in from behind; a pull at a column base is drawn below it, not over the column', () => {
    const at = (b: SceneBuilder, text: string) => labels(b).find(l => l.text === text)!.p;
    const a = run(v(3000, 0, -50000)).b; expect(at(a, '3 kN').x).toBeGreaterThan(0); expect(at(a, '3 kN').z).toBeCloseTo(0, 9); expect(at(a, '50 kN').z).toBeLessThan(0); expect(at(a, '50 kN').x).toBeCloseTo(0, 9);
    expect(at(run(v(-3000, 0, 50000)).b, '3 kN').x).toBeLessThan(0); expect(at(run(v(0, 0, 50000)).b, '50 kN').z).toBeLessThan(0);
  });
  it('a component that is zero is not drawn', () => { expect(labels(run(v(0, 0, -50000)).b).map(l => l.text)).toEqual(['50 kN']); });
});
