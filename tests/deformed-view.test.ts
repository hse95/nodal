import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import '../src/components';
import { SceneBuilder } from '../src/ui/scene';
import { unitSystem } from '../src/fe/units';
import { VIEW_DEFAULTS } from '../src/components/structure';
import { runAnalysis } from '../src/fe/analysis';
import { buildModel, material, secI } from '../src/fe/model';
import { support, pointLoad, beamChain } from '../src/fe/parts';
import { v } from '../src/geom/vec';

const S = material('Steel', 210e9, 0.3, 7850, 355e6, 1.2e-5), u = unitSystem('SI'), opts = (o: any = {}) => ({ ...VIEW_DEFAULTS, ...o }) as any;
const model = () => buildModel(beamChain(v(0, 0, 0), v(0, 0, 4), 4, S, secI(0.3, 0.15, 0.01, 0.007), { id: 'c' }), [support(v(0, 0, 0), 'fixed')], [pointLoad(v(0, 0, 4), v(5e3, 0, -1e5))]);
const draw = (r: any, o: any) => { const b = new SceneBuilder(u, false); b.result(r, opts(o), 'n'); b.finish(); return b; };
/** The line along the original position of the members, and whether the solid members move. */
const look = (b: SceneBuilder) => { const line = b.pickables.find(p => p.userData.pick.kind === 'beam' && p.userData.pick.ids) as any; return { dashed: !!line.material.dashed, opacity: line.material.opacity, moving: b.morphs.length }; };

describe('a deformed shape is solid and the original is one line', () => {
  it('a buckling mode, still or moving', () => {
    const r = runAnalysis(model(), { kind: 'buckling', modes: 1 } as any);
    for (const animate of [false, true]) { const b = draw(r, { mode: 1, animate }), q = look(b); expect(q.dashed).toBe(true); expect(q.opacity).toBeGreaterThan(0.5); expect(q.moving).toBeGreaterThan(1); b.disposeShapes(); }
  });
  it('the line goes away with "Undeformed overlay"', () => { const r = runAnalysis(model(), { kind: 'buckling', modes: 1 } as any); expect(look(draw(r, { mode: 1, undeformed: false })).opacity).toBe(0); });
  it('a static result that stands still keeps the structure as built', () => { const r = runAnalysis(model(), { kind: 'static' }); expect(look(draw(r, {})).dashed).toBe(false); expect(look(draw(r, { animate: true })).dashed).toBe(true); });
  it('large displacements grow from the start; they have no mirror image', () => { const r = runAnalysis(model(), { kind: 'nonlinear', steps: 4 } as any), b = draw(r, { animate: true }); expect(b.ramp).toBe(true); expect(look(b).dashed).toBe(true); expect(draw(runAnalysis(model(), { kind: 'static' }), { animate: true }).ramp).toBe(false); });
});
