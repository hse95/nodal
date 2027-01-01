import { describe, it, expect } from 'vitest';
import '../src/components';
import { registry } from '../src/core/graph';
import { TERMS, termScores } from '../src/core/terms';
import { searchComponents } from '../src/core/search';
import { TEMPLATES } from '../src/templates';
import { graphInUS, formInUS } from '../src/templates/units';
import { buildFromForm } from '../src/ai/basic/build';
import { START_US, QuickKind } from '../src/ai/basic/start';
import { Engine } from '../src/core/graph';

describe('search by engineering terms', () => {
  it('every term leads to components that exist', () => { const names = new Set(registry.all().map(d => d.name)); for (const [t, l] of Object.entries(TERMS)) { expect(l.length, t).toBeGreaterThan(0); for (const n of l) expect(names.has(n), `${t}: ${n}`).toBe(true); } });
  it('what a newcomer types finds the component within the first three results', () => {
    for (const [q, name] of [['distributed load', 'Line Load'], ['uniform load', 'Line Load'], ['moment diagram', 'Result View'], ['deflection', 'Result View'], ['rebar', 'Reinforced Section'], ['roller', 'Support'], ['natural frequency', 'Modal Analysis'], ['earthquake', 'ASCE 7 Seismic Load'], ['wide flange', 'AISC Shape'], ['p-delta', 'Second-Order Analysis'], ['P-M diagram', 'Interaction Diagram'], ['solve', 'Linear Static'], ['dead loads', 'Self Weight']]) expect(searchComponents(q).slice(0, 3).map(d => d.name), q).toContain(name);
    for (const d of registry.all().filter(d => /^fe\./.test(d.id))) expect(searchComponents(d.name)[0].name, 'a full name still comes first').toBe(d.name);
    expect(termScores('ab').size).toBe(0);
  });
});
describe('US units', () => {
  it('the templates have round sizes and the usual strengths', () => {
    const tee = graphInUS(TEMPLATES.find(t => t.id === 'concrete-tee')!.build().project.graph), val = (l: string) => tee.nodes.find(n => n.label === l)!.state.value, rc = tee.nodes.find(n => n.type === 'fe.rc.section')!;
    expect([val('Depth [in]'), val('Effective flange width [in]'), val('Flange thickness [in]'), val('Web width [in]')]).toEqual([24, 40, 4.5, 12]); expect([rc.consts.fc, rc.consts.fy, rc.consts.fpu]).toEqual([4, 60, 270]); expect(tee.nodes.find(n => n.type === 'param.panel' && n.state.text)!.state.text).toBe('bottom 4 #8 cover 2 in');
    for (const t of TEMPLATES) for (const n of graphInUS(t.build().project.graph).nodes) if (n.type === 'fe.sec.i') for (const k of ['Depth', 'Width']) { const x = Number(n.consts[k]); if (x) expect(x * 2, `${t.id} ${k}`).toBe(Math.round(x * 2)); }
  });
  it('a form in feet and kips gives the textbook values: no number of it is converted', async () => {
    const run = async (k: QuickKind, change = {}) => { const b = buildFromForm({ ...START_US[k], ...change }); if ('error' in b) throw new Error(b.error); const p = formInUS(b.project, new Set(b.given)), e = new Engine(); await e.run(p); expect(p.units).toBe('US'); for (const n of p.graph.nodes) { expect(e.status(n.id).state, n.label).not.toBe('error'); expect(n.label ?? '', 'label').not.toMatch(/\bkN|\[m\]|\d m\b/); } const id = p.graph.nodes.find(n => n.type === 'fe.res.envelope')!.id; return e.outputs(id).map(t => t?.allItems() ?? []).flat().filter((x): x is number => typeof x === 'number'); };
    const near = (l: number[], x: number) => expect(l.some(q => Math.abs(q - x) < 1e-3 * Math.abs(x)), `${x} in ${l.slice(0, 8)}`).toBe(true);
    near(await run('simple_beam'), 1.5 * 400 / 8); near(await run('simple_beam', { point_loads: [{ value_kN: 8, position_m: 10, direction: 'down' }] }), 1.5 * 400 / 8 + 8 * 20 / 4); near(await run('cantilever'), -20); near(await run('continuous_beam'), -0.1 * 1.5 * 225); await run('frame'); await run('truss').catch(e => { if (!/id/.test(String(e))) throw e; });
  });
});
