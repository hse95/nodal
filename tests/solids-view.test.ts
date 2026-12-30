import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import '../src/components';
import { SceneBuilder, contourNames } from '../src/ui/scene';
import { hasIcon } from '../src/ui/icons';
import { registry } from '../src/core/graph';
import { unitSystem } from '../src/fe/units';
import { VIEW_DEFAULTS, resultTable } from '../src/components/structure';
import { runAnalysis } from '../src/fe/analysis';
import { buildModel, material } from '../src/fe/model';
import { solidBox, support, gravityLoad, facePressure, beamChain, solid } from '../src/fe/parts';
import { secRect } from '../src/fe/model';
import { splitHexes, pointsOf } from '../src/verify/builders-solids';
import { v } from '../src/geom/vec';

const M = material('Concrete', 30e9, 0.2, 2500, 30e6, 1e-5), corners = [0, 1].flatMap(k => [[0, 0], [2, 0], [2, 1], [0, 1]].map(([x, y]) => v(x, y, k)));
const base = (els: any[]) => pointsOf(els).filter(p => p.x === 0).map(p => support(p, 'ux uy uz')), u = unitSystem('SI'), opts = (o: any = {}) => ({ ...VIEW_DEFAULTS, ...o }) as any;
const st = (name: string, add: string[], loads: string[] = [], days = 0) => ({ name, add, remove: [], supAdd: [], supRemove: [], unload: [], loads: loads.map(n => ({ name: n, factor: 1 })), days, age: 28 });
const solidMesh = (b: SceneBuilder) => b.pickables.find(p => p.userData.pick.kind === 'solid') as THREE.Mesh;

describe('solids and stages in the 3D view', () => {
  it('only the outer surface is drawn, colored by the chosen stress, and it moves with the deformation', () => {
    for (const [type, tris] of [[8, 2 * (4 * 3 * 4 + 2 * 9)], [10, 4 * 2 * (4 * 3 * 4 + 2 * 9)]]) {
      const els = splitHexes(solidBox(corners, [4, 3, 3], M), type), r = runAnalysis(buildModel(els, base(els), [gravityLoad(), facePressure(v(1, 0.5, 1), 5000)]), { kind: 'static' }), b = new SceneBuilder(u, false);
      b.result(r, opts({ contour: 'sxx', animate: true }), 'n1'); b.finish();
      const g = solidMesh(b).geometry; expect(g.index!.count / 3).toBe(tris); expect(b.legend!.title).toMatch(/σxx/); expect(b.legend!.max).toBeGreaterThan(0); expect(b.legend!.unit).toBe('MPa');
      expect(solidMesh(b).userData.pick.tri.length).toBe(tris); expect(Math.max(...solidMesh(b).userData.pick.tri)).toBeLessThan(r.model.solids!.length);
      const p0 = Float32Array.from(g.getAttribute('position').array); b.setFactor(-1); expect(g.getAttribute('position').array).not.toEqual(p0); expect(b.animated).toBe(true);
      const m = new SceneBuilder(u, true); m.draw(r.model, false, undefined, 'n1'); m.finish(); expect(solidMesh(m)).toBeTruthy(); b.disposeShapes(); m.disposeShapes();
    }
  });
  it('loose solid elements are drawn as one body', () => { const b = new SceneBuilder(u, false); for (const e of solidBox(corners, [4, 4, 4], M)) b.draw(e, false); b.finish(); const n = b.group.children.filter(o => (o as THREE.Mesh).isMesh); expect(n.length).toBe(1); expect((n[0] as THREE.Mesh).geometry.index!.count / 3).toBe(2 * 6 * 16); });
  it('a mode shape and a buckled shape of solids can be shown', () => { const els = solidBox(corners, [4, 1, 1], M), r = runAnalysis(buildModel(els, base(els), []), { kind: 'modal', modes: 2 }), b = new SceneBuilder(u, false); b.result(r, opts({ contour: 'disp', mode: 1 }), 'n'); b.finish(); expect(solidMesh(b)).toBeTruthy(); });
  it('stages: only what is in place is drawn, picks give the original numbers, and the animation shows one moment at a time', () => {
    const els = [...solidBox(corners, [2, 1, 1], M, 'foot'), ...beamChain(v(2, 0, 1), v(2, 0, 4), 2, M, secRect(0.3, 0.3), { id: 'c1' }), ...beamChain(v(2, 0, 4), v(2, 0, 7), 2, M, secRect(0.3, 0.3), { id: 'c2' })];
    const m = buildModel(els, [...base(els), support(v(2, 0, 1), 'rx ry rz'), support(v(2, 0, 7), 'ux uy')], [gravityLoad()]), r = runAnalysis(m, { kind: 'staged', stages: [st('col 2 last', ['c1'], ['LC1']), st('c2', ['c2']), st('foot', [])] }), pick = (ci: number) => { const b = new SceneBuilder(u, false); b.result(r, opts({ caseIndex: ci, diagram: 'My' }), 'n'); b.finish(); return new Set(b.pickables.filter(p => p.userData.pick.kind === 'beam').flatMap(p => p.userData.pick.ids ?? p.userData.pick.tri)); };
    expect([...pick(0)].sort()).toEqual([0, 1]); expect([...pick(1)].sort()).toEqual([0, 1, 2, 3]);
    const a = new SceneBuilder(u, false); a.result(r, opts({ animate: true }), 'n'); a.finish(); expect(a.frameCount).toBe(3); a.setFrame(1); expect(a.group.children.filter(o => (o as THREE.Group).isGroup).map(o => o.visible)).toEqual([false, true, false]);
    expect(resultTable(r, 0, 2, u).length).toBe(1 + 4); expect(resultTable(r, 1, 2, u).length).toBe(1 + 8); expect(resultTable(r, 0, 21, u).length).toBe(4); expect(resultTable(r, 0, 20, u).length).toBe(3);
  });
  it('contour lists follow the kinds of elements', () => { const m = buildModel([solid(corners, M)], [], []); expect(contourNames(m).map(x => x[0])).toContain('szz'); expect(contourNames(m).map(x => x[0])).not.toContain('Nx'); });
  it('every component of this package has an icon of its own', () => { const ids = registry.all().map(d => d.id).filter(i => /^fe\.(solid|creep|stage|res\.solid)/.test(i)); expect(ids.length).toBe(13); for (const i of ids) expect(hasIcon(i), i).toBe(true); });
});
