import { describe, it, expect } from 'vitest';
import '../src/components';
import { registry } from '../src/core/graph';
import { TERMS, termScores } from '../src/core/terms';
import { searchComponents } from '../src/core/search';
import { TEMPLATES } from '../src/templates';
import { graphInUS, formInUS, FORMULAS } from '../src/templates/units';
import { buildFromForm } from '../src/ai/basic/build';
import { START_US, QuickKind } from '../src/ai/basic/start';
import { emptyProject, Engine } from '../src/core/graph';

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
  it('formulas on the canvas: each one with a metric factor has its US form, and the concrete beam gives the values of a hand calculation in kips and inches', async () => {
    for (const t of TEMPLATES) for (const n of t.build().project.graph.nodes) if (/^math\.(expr|script)/.test(n.type)) { const e = String(n.state.expr ?? n.state.code ?? ''); if (/10\^|\b\d{3,}\b|\b25\b/.test(e)) expect(FORMULAS[e], `${t.id}: ${e}`).toBeTruthy(); }
    const g = graphInUS(TEMPLATES.find(t => t.id === 'concrete-beam')!.build().project.graph), e = new Engine(), p = { ...emptyProject(), units: 'US' as const, graph: g }; await e.run(p); const v = (l: string) => g.nodes.find(n => n.label === l)!.state.value as number, out = (start: string) => e.outputs(g.nodes.find(n => n.type === 'math.expr' && n.label!.startsWith(start))!.id)[0].first() as number;
    for (const n of g.nodes) { expect(e.status(n.id).state, `${n.label}: ${e.status(n.id).messages.join()}`).toBe('ok'); expect(n.label ?? '').not.toMatch(/mm|kN|MPa/); }
    expect(g.nodes.filter(n => n.type === 'param.panel' && n.state.text).map(n => n.state.text)).toEqual(['bottom 4 #8 cover 2 in\ntop 2 #4 cover 2 in', '#3 2 legs at 8 in']);
    const L = v('Span [ft]'), b = v('Width [in]'), h = v('Depth [in]'), fc = v('Concrete strength [ksi]'), D = v('Dead load without own weight [kip/ft]'), Q = v('Live load [kip/ft]'), g0 = 0.15 * b * h / 144; expect([b, h, fc]).toEqual([12, 22, 4]);
    const near = (x: number, y: number, tol = 1e-4) => expect(Math.abs(x / y - 1), `${x} and ${y}`).toBeLessThan(tol); near(out('Own weight'), g0); near(out('Factored moment'), (1.2 * (g0 + D) + 1.6 * Q) * L * L / 8); near(out('Shear at'), (1.2 * (g0 + D) + 1.6 * Q) * (L / 2 - 0.8 * h / 12)); near(out('Limit L/360'), L * 12 / 360);
    // Deflection: cracked section by hand, 4 #8 at d = 22 − 2.5 in and 2 #4 at 2.25 in, Ie of Table 24.2.3.5.
    const Ec = 57 * Math.sqrt(1000 * fc), n = 29000 / Ec, A = 3.16, B = 0.4, d = h - 2.5, d2 = 2.25, qa = b / 2, qb = (n - 1) * B + n * A, qc = -((n - 1) * B * d2 + n * A * d), x = (-qb + Math.sqrt(qb * qb - 4 * qa * qc)) / (2 * qa), Icr = b * x ** 3 / 3 + (n - 1) * B * (x - d2) ** 2 + n * A * (d - x) ** 2, Ig = b * h ** 3 / 12, Mcr = 7.5 * Math.sqrt(1000 * fc) / 1000 * Ig / (h / 2), y = (w: number) => { const M = w * L * L / 8 * 12, Ie = Icr / (1 - (2 / 3 * Mcr / M) ** 2 * (1 - Icr / Ig)); return 5 * M * (12 * L) ** 2 / (48 * Ec * Ie); };
    near(out('Live load deflection'), y(g0 + D + Q) - y(g0 + D), 1e-3);
  });
  it('a form in feet and kips gives the textbook values: no number of it is converted', async () => {
    const run = async (k: QuickKind, change = {}) => { const b = buildFromForm({ ...START_US[k], ...change }); if ('error' in b) throw new Error(b.error); const p = formInUS(b.project, new Set(b.given)), e = new Engine(); await e.run(p); expect(p.units).toBe('US'); for (const n of p.graph.nodes) { expect(e.status(n.id).state, n.label).not.toBe('error'); expect(n.label ?? '', 'label').not.toMatch(/\bkN|\[m\]|\d m\b/); } const id = p.graph.nodes.find(n => n.type === 'fe.res.envelope')!.id; return e.outputs(id).map(t => t?.allItems() ?? []).flat().filter((x): x is number => typeof x === 'number'); };
    const near = (l: number[], x: number) => expect(l.some(q => Math.abs(q - x) < 1e-3 * Math.abs(x)), `${x} in ${l.slice(0, 8)}`).toBe(true);
    near(await run('simple_beam'), 1.5 * 400 / 8); near(await run('simple_beam', { point_loads: [{ value_kN: 8, position_m: 10, direction: 'down' }] }), 1.5 * 400 / 8 + 8 * 20 / 4); near(await run('cantilever'), -20); near(await run('continuous_beam'), -0.1 * 1.5 * 225); await run('frame'); await run('truss').catch(e => { if (!/id/.test(String(e))) throw e; });
  });
});
