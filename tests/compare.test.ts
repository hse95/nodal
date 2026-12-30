import { describe, expect, it } from 'vitest';
import '../src/components';
import { Engine, makeNode, portsOf } from '../src/core/graph';
import * as cmp from '../src/core/compare';
import type { NodeData, ProjectFile } from '../src/core/types';
import { EXAMPLES } from '../src/examples';
import { executeTool, GraphHost } from '../src/ai/tools';
import { buildSystemPrompt } from '../src/ai/catalogue';

const blank = (): ProjectFile => { const p = JSON.parse(JSON.stringify(EXAMPLES.find(e => e.id === 'evolve-beam')!.build().project)) as ProjectFile; p.graph = { nodes: [], wires: [], groups: [] }; p.units = 'SI'; return p; };
function host(p = blank()): GraphHost & { p: ProjectFile } { const engine = new Engine(); return { p, project: () => p, mutate: fn => fn(p), settle: async () => { await engine.run(p); }, engine }; }
const call = async (h: GraphHost, name: string, input: unknown) => (await executeTool(h, name, input)).result as any;
/** A simple beam under a uniform load with sliders for span and depth, and its deflection and mass. */
async function beam(h: GraphHost) {
  const add = async (type: string, label: string, inputs = {}, settings = {}) => { const r = await call(h, 'add_component', { type, label, inputs, settings }); expect(r.error, label).toBeUndefined(); };
  await add('param.slider', 'Span', {}, { value: 6, min: 4, max: 12, step: 1 }); await add('param.slider', 'Depth', {}, { value: 400, min: 200, max: 800, step: 50 });
  await add('vec.point', 'End', { X: { from: 'Span' } }); await add('crv.line', 'Axis', { A: '0, 0, 0', B: { from: 'End' } });
  await add('fe.material', 'Steel', {}, { index: 0 }); await add('fe.sec.rect', 'Section', { Width: 100, Height: { from: 'Depth' } }).catch(async () => add('fe.sec.rect', 'Section', { Width: 100, Depth: { from: 'Depth' } }));
  await add('fe.beam', 'Beam', { Curve: { from: 'Axis' }, Section: { from: 'Section' }, Material: { from: 'Steel' }, Size: 1 });
  await add('fe.support', 'Pin', { Point: '0, 0, 0', Conditions: 'ux uy uz rx' }); await add('fe.support', 'Roller', { Point: { from: 'End' }, Conditions: 'uy uz' });
  await add('fe.load.line', 'Load', { Load: '0, 0, -10' }); await add('fe.assemble', 'Model', { Elements: { from: 'Beam' }, Supports: [{ from: 'Pin' }, { from: 'Roller' }], Loads: { from: 'Load' } });
  await add('fe.static', 'Analysis', { Model: { from: 'Model' } });
}
const setup = { vary: [{ id: 'Span', values: '6 to 10 step 2' }, { id: 'Depth', values: [300, 400, 500] }], measures: [{ name: 'Mass', unit: 'kg', from: { from: 'Model', output: 'Mass' } }, { name: 'Deflection', unit: 'mm', at_most: 10, from: { from: 'Analysis', output: 'Max Displacement' } }] };

describe('values of an input', () => {
  const s = makeNode('param.slider', 0, 0), l = makeNode('param.valuelist', 0, 0), t = makeNode('param.toggle', 0, 0);
  Object.assign(s.state, { min: 0, max: 10, step: 0.5, value: 5, integer: false }); l.state.items = [{ name: 'W10x33', value: 'a' }, { name: 'W12x26', value: 'b' }];
  it('reads lists and ranges', () => {
    expect(cmp.parseValues('6, 8, 10', s)).toEqual([6, 8, 10]); expect(cmp.parseValues('6 to 12 step 2', s)).toEqual([6, 8, 10, 12]); expect(cmp.parseValues('0.1 to 0.3 step 0.1, 5', s)).toEqual([0.1, 0.2, 0.3, 5]);
    expect(cmp.parseValues('3 to 1 step 1', s)).toEqual([3, 2, 1]); expect(cmp.parseValues('', l)).toEqual([0, 1]); expect(cmp.parseValues('w12x26', l)).toEqual([1]); expect(cmp.parseValues('', t)).toEqual([0, 1]);
  });
  it('explains what it cannot read', () => {
    expect(() => cmp.parseValues('six', s)).toThrow(/not a number/); expect(() => cmp.parseValues('', s)).toThrow(/at least one/); expect(() => cmp.parseValues('W8', l)).toThrow(/not in the list/); expect(() => cmp.parseValues('0 to 1 step 0.001', s)).toThrow(/200 is the most/);
    expect(() => cmp.grid(Array.from({ length: 4 }, () => Array.from({ length: 10 }, (_, i) => i)))).toThrow(/too many/);
  });
  it('makes every combination once, the last input fastest', () => { expect(cmp.grid([[1, 2], [3, 4, 5]])).toEqual([[1, 3], [1, 4], [1, 5], [2, 3], [2, 4], [2, 5]]); });
  it('sets the input and widens a slider', () => { const n = JSON.parse(JSON.stringify(s)) as NodeData; cmp.setValue(n, 14); expect(n.state).toMatchObject({ value: 14, max: 14, min: 0 }); });
});

describe('Compare Designs', () => {
  it('agrees with hand formulas and with setting the sliders one by one, and leaves the model alone', async () => {
    const h = host(); await beam(h); await h.settle();
    const before = JSON.stringify(h.p.graph.nodes.map(n => n.state)), r = await call(h, 'compare_designs', setup);
    expect(r.error).toBeUndefined(); expect(r.designs).toBe(9);
    const n = h.p.graph.nodes.find(q => q.type === 'opt.compare')!, c = cmp.compareState(n);
    expect(JSON.stringify(h.p.graph.nodes.filter(q => q !== n).map(q => q.state))).toBe(before);
    const span = h.p.graph.nodes.find(q => q.label === 'Span')!, depth = h.p.graph.nodes.find(q => q.label === 'Depth')!, copy = host(JSON.parse(JSON.stringify(h.p)));
    for (const row of c.rows) {
      const [L, d] = row.x, A = 0.1 * d / 1000, I = 0.1 * (d / 1000) ** 3 / 12;
      expect(row.m[0]! / (7850 * A * L)).toBeCloseTo(1, 6);
      // Bending only (the shear deformation of a Beam is off unless asked for): 5wL⁴/384EI.
      const by = 5 * 10e3 * L ** 4 / (384 * 210e9 * I) * 1000;
      expect(Math.abs(row.m[1]! / by - 1), `L ${L}, d ${d}: ${row.m[1]} vs ${by}`).toBeLessThan(1e-6);
      copy.p.graph.nodes.find(q => q.id === span.id)!.state.value = L; copy.p.graph.nodes.find(q => q.id === depth.id)!.state.value = d; await copy.settle();
      const ins = copy.engine.inputs(n.id); expect(row.m).toEqual([ins[0]!.first(), ins[1]!.first()]);
    }
    const ok = c.rows.filter(q => q.m[1]! <= 10), lightest = ok.reduce((a, b) => (b.m[0]! < a.m[0]! ? b : a));
    expect(cmp.best(c)).toEqual(lightest); expect(r.meet_every_limit).toBe(ok.length); expect(r.best).toMatchObject({ Span: lightest.x[0], Depth: lightest.x[1] });
    expect(r.limits[0].broken_by).toBe(9 - ok.length); expect(ok.length).toBeGreaterThan(0); expect(ok.length).toBeLessThan(9);
    // The outputs of the component.
    await h.settle(); expect(h.engine.outputs(n.id)[1].first()).toBe(lightest.m[0]); expect(h.engine.outputs(n.id)[2].first()).toBe(ok.length);
    expect(cmp.toCSV(h.p, c).trim().split('\n').length).toBe(10);
  });
  it('gives the same results on several copies as on one', async () => {
    const h = host(); await beam(h); await call(h, 'compare_designs', setup);
    const n = h.p.graph.nodes.find(q => q.type === 'opt.compare')!, { designs } = cmp.designsOf(h.p, cmp.compareState(n)), got: cmp.Row[][] = [];
    await cmp.runDesigns(h.p, n.id, designs, 4, () => false, (i, r) => { got[i] = r; });
    expect(got.flat()).toEqual(cmp.compareState(n).rows);
    let seen = 0; expect(await cmp.runDesigns(h.p, n.id, designs, 1, () => seen >= 3, () => { seen++; })).toBe(3);
  });
  it('knows when the model has changed, but not because a varied slider moved', async () => {
    const h = host(); await beam(h); await call(h, 'compare_designs', setup);
    const n = h.p.graph.nodes.find(q => q.type === 'opt.compare')!, key = n.state.key; expect(cmp.modelKey(h.p, n.id)).toBe(key);
    cmp.setValue(h.p.graph.nodes.find(q => q.label === 'Span')!, 15); expect(cmp.modelKey(h.p, n.id)).toBe(key);
    n.state.measures[1].value = 5; expect(cmp.modelKey(h.p, n.id)).toBe(key);          // a limit only sorts the designs that are there
    await call(h, 'set_parameter', { id: 'Load', name: 'Load', value: '0, 0, -20' }); expect(cmp.modelKey(h.p, n.id)).not.toBe(key);
    const r = await call(h, 'compare_designs', { id: n.id }); expect(r.designs).toBe(9); expect(n.state.key).toBe(cmp.modelKey(h.p, n.id));
  });
  it('keeps the wires with their measures and systems when some are removed', async () => {
    const h = host(); await beam(h); await call(h, 'compare_designs', setup); const n = h.p.graph.nodes.find(q => q.type === 'opt.compare')!, id = n.id;
    const into = () => h.p.graph.wires.filter(w => w.to === id).map(w => `${h.p.graph.nodes.find(q => q.id === w.from)!.label}>${portsOf(n, h.p).inputs[w.inp].name}`).sort();
    cmp.reshape(h.p, id, { systems: ['A', 'B'] }); expect(into()).toEqual(['Analysis>A: Deflection', 'Model>A: Mass']); expect(cmp.unwired(h.p, id)).toEqual(['B: Mass', 'B: Deflection']);
    cmp.setSource(h.p, id, 1, 1, { from: h.p.graph.nodes.find(q => q.label === 'Analysis')!.id, out: 1 }, 'w_t');
    cmp.reshape(h.p, id, { measures: [n.state.measures[1]] }, [-1, 0]); expect(into()).toEqual(['Analysis>A: Deflection', 'Analysis>B: Deflection']);
    cmp.reshape(h.p, id, { systems: ['B'] }, undefined, [-1, 0]); expect(into()).toEqual(['Analysis>Deflection']);
  });
  it('reports a design that cannot be solved instead of stopping', async () => {
    const h = host(); await beam(h); await call(h, 'compare_designs', { ...setup, vary: [{ id: 'Depth', values: [0, 400] }] });
    const c = cmp.compareState(h.p.graph.nodes.find(q => q.type === 'opt.compare')!); expect(c.rows[0].m[1]).toBeNull(); expect(c.rows[0].e).toBeTruthy(); expect(cmp.passes(c.rows[0], c)).toBe(false); expect(c.rows[1].m[1]).toBeGreaterThan(0);
  });
  it('rejects a wrong request with a reason and changes nothing', async () => {
    const h = host(); await beam(h); const n = h.p.graph.nodes.length;
    for (const [bad, why] of [[{}, /"vary" and "measures"/], [{ ...setup, vary: [{ id: 'Beam', values: [1] }] }, /cannot vary/], [{ ...setup, vary: [{ id: 'Span' }] }, /Give the values/], [{ ...setup, vary: [{ id: 'Span', values: 'wide' }] }, /not a number/], [{ ...setup, measures: [{ name: 'Mass' }] }, /where "Mass" is read/], [{ ...setup, measures: [{ name: 'Mass', from: { from: 'Model', output: 'Weigth' } }] }, /no output/], [{ ...setup, goal: 'Cost' }, /name of a measure/], [{ ...setup, measures: setup.measures.map(({ from: _, ...m }) => m), systems: [{ name: 'A', measures: { Mass: { from: 'Model', output: 'Mass' } } }] }, /no source for "Deflection"/]] as [object, RegExp][]) { const got = await call(h, 'compare_designs', bad); expect(got.error ?? 'accepted ' + JSON.stringify(bad)).toMatch(why); }
    expect(h.p.graph.nodes.length).toBe(n);
  });
  it('puts the best design in the model when asked', async () => { const h = host(); await beam(h); const r = await call(h, 'compare_designs', { ...setup, apply_best: true }); expect(h.p.graph.nodes.find(q => q.label === 'Depth')!.state.value).toBe(r.best.Depth); });
  it('is explained to the assistant', () => { expect(buildSystemPrompt('SI')).toMatch(/\*\*Comparing designs\*\*[\s\S]*compare_designs/); });
});

describe('the example with three framing systems', () => {
  it('knows which view belongs to which system, and compares them', { timeout: 120_000 }, async () => {
    const { project: p } = EXAMPLES.find(e => e.id === 'compare-frames')!.build(), h = host(p), id = 'ex_cmp', views = cmp.viewsOf(p, id);
    expect([...views]).toEqual([['ex_view0', 0], ['ex_view1', 1], ['ex_view2', 2]]);
    expect(cmp.designsOf(p, cmp.compareState(p.graph.nodes.find(n => n.id === id)!)).designs.length).toBe(100);
    const n = p.graph.nodes.find(q => q.id === id)!; n.state.vary[0].values = '6, 12'; n.state.vary[1].values = 'W10x33, W12x79'; n.state.vary[2].values = 'W12x26, W21x68';
    const r = await call(h, 'compare_designs', { id }); expect(r.designs).toBe(24); expect(r.best).toMatchObject({ system: 'Chevron-braced', 'Bay width [m]': 6, 'Column shape': 'W10x33', 'Beam shape': 'W12x26' });
    // At 12 m the moment frame is lighter than the braced frames.
    const wide = cmp.bestBy(cmp.compareState(n), 0).filter(b => b.x === 12 && b.row).sort((a, b) => a.row!.m[0]! - b.row!.m[0]!); expect(wide[0].s).toBe(0);
  });
});
