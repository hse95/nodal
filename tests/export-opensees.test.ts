import { describe, it, expect } from 'vitest';
import '../src/components';
import { Engine } from '../src/core/graph';
import { EXAMPLES, GB } from '../src/examples';
import { v } from '../src/geom/vec';
import { material, secRect, secCircle, buildModel, FEModel } from '../src/fe/model';
import { beam, support, pointLoad, lineLoad, tempLoad, gravityLoad, combo, solid, diaphragm, spring, link, massSource, pointMass, pressureLoad, shell } from '../src/fe/parts';
import { openSeesScript, openSeesProblems, modelToExport } from '../src/io/opensees';
import type { ProjectFile } from '../src/core/types';

const steel = material('Steel', 210e9, 0.3, 7850, 355e6, 1.2e-5), S = secRect(0.2, 0.4), A = v(0, 0, 0), B = v(4, 0, 0), C = v(4, 3, 0), up = v(0, 0, -1000);
const has = (t: string, re: RegExp) => expect(t).toMatch(re);
/** Number arguments of the first line that contains `key`. */
const args = (t: string, key: string) => { const l = t.split('\n').find(x => x.includes(key)); expect(l, key).toBeTruthy(); return [...l!.slice(l!.indexOf('(')).matchAll(/-?\d+(\.\d+)?(e[+-]?\d+)?/gi)].map(m => Number(m[0])); };

describe('OpenSees export', () => {
  it('writes a cantilever with exact numbers', () => {
    const t = openSeesScript(buildModel([beam(A, B, steel, S, { id: 'B1' })], [support(A)], [pointLoad(B, up)]), { name: 'Canti"lever\\' });
    expect(args(t, "'elasticBeamColumn', 1,")).toEqual([1, 1, 2, S.A, steel.E, steel.G, S.J, S.Iy, S.Iz, 1]);
    expect(args(t, "geomTransf('Linear'")).toEqual([1, 0, 0, 1]);
    has(t, /ops\.fix\(1, 1, 1, 1, 1, 1, 1\)/); has(t, /ops\.load\(2, 0\.0, 0\.0, -1000\.0, 0\.0, 0\.0, 0\.0\)/); has(t, /'Transformation'/);
    expect(t.split('\n')[1]).toBe("OpenSeesPy script written by Nodal: Canti'lever\\\\");
    expect(t).not.toMatch(/undefined|NaN|\[object|@M/);
  });
  it('shear deformation, releases, offsets and rotated supports choose the right commands', () => {
    has(openSeesScript(buildModel([beam(A, B, steel, S, { shear: true })], [support(A)], [])), /ElasticTimoshenkoBeam', 1, 1, 2/);
    const rel = openSeesScript(buildModel([beam(A, B, steel, S, { relEnd: 'ry' }), beam(B, C, steel, S)], [support(A), support(C)], []));
    has(rel, /equalDOF\(2, \d+, 1, 2, 3, 4, 6\)/);                                    // local y of the first member is global Y
    const skew = openSeesScript(buildModel([beam(A, v(3, 4, 1), steel, S, { relEnd: 'ry' }), beam(v(3, 4, 1), C, steel, S)], [support(A), support(C)], []));
    has(skew, /equationConstraint/); has(skew, /'Lagrange'/); has(skew, /multiprocessing/);
    has(openSeesScript(buildModel([beam(A, B, steel, S, { offA: v(0, 0, 0.2) })], [support(A)], [])), /rigidLink\('beam', 1, \d+\)/);
    const a = Math.SQRT1_2, rot = openSeesScript(buildModel([beam(A, B, steel, S)], [support(A), support(B, 'uz', { axes: { k: 'plane', o: v(), x: v(a, 0, a), y: v(0, 1, 0), z: v(-a, 0, a) } })], []));
    has(rot, new RegExp(`equationConstraint\\(2, \\d, -?${a}, 2, \\d, -?${a}\\)`.replace('.', '\\.')));
  });
  it('a line load that varies becomes three point loads with the same resultant and moment', () => {
    const t = openSeesScript(buildModel([beam(A, B, steel, S)], [support(A)], [lineLoad(v(0, 0, -1000), v(0, 0, -4000))]));
    const p = [...t.matchAll(/'-beamPoint', (\S+), (\S+), (\S+), (\S+)\)/g)].map(m => m.slice(1).map(Number));
    expect(p).toHaveLength(3);
    expect(p.reduce((s, q) => s + q[1], 0)).toBeCloseTo(-10000, 8); expect(p.reduce((s, q) => s + q[1] * q[2] * 4, 0)).toBeCloseTo(-(1000 * 8 + 3000 * 16 / 3), 7);
  });
  it('support movements act once in every load set, temperature as restraint forces or strain', () => {
    const t = openSeesScript(buildModel([beam(A, B, steel, S), beam(B, C, steel, secCircle(0.05), { type: 'truss' })], [support(A), support(B, 'uz', { disp: [0, 0, -0.01, 0, 0, 0] }), support(C, 'ux uy uz')], [tempLoad(20, 0, 5), combo('K', { LC1: 1.5 })]));
    has(t, /def support_movements\(\):\n {4}ops\.sp\(2, 3, -0\.01\)/); has(t, /\("K", \{1: 1\.5\}\)/);
    const f = steel.E * S.A * steel.alpha * 20;
    expect(Number(/^ {4}1: \{1: \(([^,]+),/m.exec(t)![1])).toBeCloseTo(-f, 6); has(t, /STRAIN = \{\n {4}1: \{2: -0\.00024/);
  });
  it('floors, springs, links, masses, one-way bars and shells', () => {
    const t = openSeesScript(buildModel([
      beam(v(), v(0, 0, 3), steel, S), beam(v(5, 0, 0), v(5, 0, 3), steel, S), beam(v(0, 0, 3), v(5, 0, 3), steel, S), beam(v(), v(5, 0, 3), steel, secCircle(0.02), { type: 'tension' }),
      spring(v(0, 0, 3), v(0, 2, 3), [1e6, 0, 2e6, 0, 0, 0]), link(v(5, 0, 3), v(5, 1, 3), [{ t: 'linear', k: 1e6, c: 0 }, { t: 'bilinear', k: 2e6, fy: 1, r: 0.1 }, { t: 'gap', k: 1e6, open: 0 }, null, null, null]),
      pointMass(v(0, 0, 3), 500), shell([v(0, 0, 3), v(5, 0, 3), v(5, 4, 3), v(0, 4, 3)], steel, 0.01)],
    [support(v()), support(v(5, 0, 0)), support(v(0, 2, 3)), support(v(5, 1, 3)), diaphragm(3)], [gravityLoad(), pressureLoad(-100), massSource({ LC1: 0.5 })]));
    has(t, /rigidDiaphragm\(3, /); has(t, /'zeroLength'/); has(t, /'twoNodeLink'.*'-dir', 1, 2, /); has(t, /ShellMITC4/); has(t, /def load_masses\(\)/); has(t, /ops\.algorithm\('Newton'\)/); has(t, /only the elastic stiffness/); has(t, /different shell elements/);
  });
  it('says what it cannot write instead of leaving it out', () => {
    const c = [v(0, 0, 0), v(1, 0, 0), v(1, 1, 0), v(0, 1, 0), v(0, 0, 1), v(1, 0, 1), v(1, 1, 1), v(0, 1, 1)];
    const m = buildModel([beam(A, B, steel, S), solid(c, steel)], [support(A)], []);
    expect(openSeesProblems(m)[0]).toContain('solid element'); expect(() => openSeesScript(m)).toThrow(/cannot be exported to OpenSees: it has 1 solid element/);
    expect(() => openSeesScript(buildModel([beam(A, B, steel, S)], [], []))).toThrow(/no supports/);
    expect(() => openSeesScript(buildModel([], [], []))).toThrow(/no elements/);
    const bars = buildModel([beam(A, B, steel, secCircle(0.05), { type: 'truss' })], [support(A, 'ux uy uz')], [pointLoad(B, up)]);
    expect(() => openSeesScript(bars)).toThrow(/no element provides stiffness/);
  });
  it('names from the project cannot break out of the script', () => {
    const evil = 'x\n"""\nimport os\n\\';
    const m = buildModel([beam(A, B, material(evil, 2e11, 0.3, 7850, 1, 0), S, { id: evil })], [support(A), diaphragm(0, { name: evil })], [pointLoad(B, up, v(), evil), combo(evil + '2', { [evil]: 1 })]);
    const t = openSeesScript(m, { name: evil });
    for (const l of t.split('\n')) expect(l.trim()).not.toBe('import os');
    expect(t.match(/"""/g)!.length % 2).toBe(0);
  });
  it('every example that has a model can be exported', async () => {
    let n = 0;
    for (const x of EXAMPLES) {
      const p = x.build().project, e = new Engine(); if (!p.graph.nodes.some(q => q.type === 'fe.assemble')) continue;
      await e.run(p);
      for (const q of p.graph.nodes.filter(k => k.type === 'fe.assemble')) for (const m of (e.outputs(q.id)[0]?.allItems() ?? []) as FEModel[]) if (m?.k === 'model') { if (m.solids?.length) { expect(() => openSeesScript(m), x.id).toThrow(/solid elements/); continue; } n++; expect(openSeesScript(m), x.id).not.toMatch(/undefined|NaN|\[object|@M/); }
    }
    expect(n).toBeGreaterThan(10);
  }, 120000);
  it('takes the model of the selected component, or of the only one', async () => {
    const g = new GB('t', '', 'US'); g.n('l', 'crv.line', 0, 0, { consts: { A: '0, 0, 0', B: '4, 0, 0' } }); g.n('q', 'fe.sec.aisc', 0, 1, { consts: { Name: 'W12x26' } }); g.n('b', 'fe.beam', 1, 0); g.w('l', 'b', 'Curve').w('q', 'b', 'Section'); g.n('s', 'fe.support', 1, 1, { consts: { Point: '0, 0, 0', Conditions: 'fixed' } });
    g.n('m', 'fe.assemble', 2, 0); g.w('b', 'm', 'Elements').w('s', 'm', 'Supports');
    const one = structuredClone(g.p) as ProjectFile; g.n('m2', 'fe.assemble', 2, 1); g.w('b', 'm2', 'Elements').w('s', 'm2', 'Supports');
    const e = new Engine(); await e.run(one); expect(modelToExport(one, id => e.outputs(id), []).model.beams.length).toBeGreaterThan(0);
    const e2 = new Engine(); await e2.run(g.p); expect(() => modelToExport(g.p, id => e2.outputs(id), [])).toThrow(/Select the one/); expect(modelToExport(g.p, id => e2.outputs(id), [g.ids['m2']]).model.k).toBe('model');
    expect(() => modelToExport({ ...g.p, graph: { nodes: [], wires: [], groups: [] } }, () => [], [])).toThrow(/no structural model/);
  });
});
