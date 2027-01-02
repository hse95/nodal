/** The buckling components through the graph: units, results, messages, drawing data and the report. */
import { describe, it, expect } from 'vitest';
import '../src/components';
import { Engine, registry } from '../src/core/graph';
import { GB } from '../src/examples';
import { calculationReport } from '../src/io/report';
import { uniformMcr } from '../src/stability/member';
import { thinWalled } from '../src/stability/thinwall';
import { findShape, sectionOf } from '../src/design/shapes';
import { plateCoefficient } from '../src/components/stability';
import type { BuckledShape } from '../src/stability/shape';

const near = (a: number, b: number, tol: number, what = '') => expect(Math.abs(a / b - 1), `${what} ${a} and ${b}`).toBeLessThan(tol), E = 210e9, G = E / 2.6, w = thinWalled(sectionOf(findShape('W21x50')!))!;
async function run(g: GB) { const e = new Engine(); await e.run(g.p); const id = (k: string) => g.ids[k]; return { e, st: (k: string) => e.status(id(k)), out: (k: string, name: string) => { const d = registry.get(g.p.graph.nodes.find(n => n.id === id(k))!.type)!; return e.outputs(id(k))[d.outputs.findIndex(o => o.name === name)]?.allItems() as any[]; } }; }
const member = (consts: Record<string, unknown>, units: 'SI' | 'US' = 'SI') => { const g = new GB('t', '', units); g.n('s', 'fe.sec.aisc', 0, 0, { consts: { Name: 'W21x50' } }); g.n('m', 'fe.stab.member', 1, 0, { consts }); g.w('s', 'm', 'Section'); return g; };

describe('Member Buckling', () => {
  it('uniform moment in SI and US units, with Mcr, Cb = 1, the words and the comparison with F2-4', async () => {
    const a = await run(member({ Spans: [8], Load: [0], 'Start Moment': 100, 'End Moment': 100 })), M = uniformMcr(E, G, w, 8); expect(a.st('m').state).toBe('ok'); near(a.out('m', 'Mcr')[0], M / 1000, 1e-5); near(a.out('m', 'Factor')[0], M / 1e5, 1e-5); near(a.out('m', 'Cb')[0], 1, 1e-5); expect(a.out('m', 'Kind')[0]).toBe('lateral-torsional buckling'); expect(a.out('m', 'Ncr')[0] ?? null).toBeNull();
    expect(a.out('m', 'Table')[0].rows.find((r: string[]) => r[0] === 'AISC F2-4')[1]).toBe(String(Number((M / 1e5).toPrecision(4)))); const text = JSON.stringify(a.out('m', 'Report')[0].calc); expect(text).toContain('not a design strength'); expect(text).toContain('F2-4'); expect(text).not.toMatch(/NaN|undefined/);
    const ft = 8 / 0.3048, b = await run(member({ Spans: [ft], Load: [0], 'Start Moment': 100, 'End Moment': 100 }, 'US')); near(b.out('m', 'Mcr')[0] * 1355.8179483314, a.out('m', 'Mcr')[0] * 1000, 1e-5);
  });
  it('a higher load lowers the factor, a brace raises it, a stiffer spring helps more', async () => {
    const f = async (c: Record<string, unknown>) => (await run(member({ Spans: [9], Load: [20], ...c }))).out('m', 'Factor')[0] as number, t = await f({ 'Load Height': 1 }), c = await f({ 'Load Height': 0 }), b = await f({ 'Load Height': -1 }); expect(t).toBeLessThan(c); expect(c).toBeLessThan(b); const soft = await f({ 'Brace Positions': [4.5], 'Brace Stiffness': 50 }), stiff = await f({ 'Brace Positions': [4.5], 'Brace Stiffness': 500 }), rigid = await f({ 'Brace Positions': [4.5] }); expect(t).toBeLessThan(soft); expect(soft).toBeLessThan(stiff); expect(stiff).toBeLessThan(rigid); expect(await f({ 'Brace Positions': [4.5], 'Brace Type': 2 })).toBeGreaterThanOrEqual(rigid * (1 - 1e-9));
  });
  it('the picture: the section keeps its size while it turns, held points stay, and what is drawn is there', async () => {
    const r = await run(member({ Spans: [9], Load: [20], 'Brace Positions': [4.5] })), s = r.out('m', 'Shape')[0] as BuckledShape, p = s.parts[0], n = p.base.length / 3 / p.stations; expect(s.k).toBe('buckled'); expect(s.most).toBeGreaterThan(0.1);
    for (let i = 0; i < p.stations; i += 9) { const q = (k: number, d: number) => p.base[3 * (i * n + k) + d] + p.move[3 * (i * n + k) + d], b = (k: number, d: number) => p.base[3 * (i * n + k) + d]; const D = (f: (k: number, d: number) => number) => Math.hypot(...[0, 1, 2].map(d => f(0, d) - f(Math.floor(n / 2), d))); near(D(q), D(b), 1e-3); }
    const top = p.flat[0].findIndex(q => Math.abs(q[1] - w.top) < 1e-6), mid = (p.stations - 1) / 2; expect(Math.abs(p.move[3 * (mid * n + top) + 1])).toBeLessThan(0.03 * s.most); expect(s.marks.filter(m => m.t === 'arrow').length).toBeGreaterThan(10); expect(s.marks.some(m => m.t === 'rod' && !m.spring)).toBe(true);
  });
  it('two spans, a cantilever and a column; messages for wrong input', async () => {
    const a = await run(member({ Spans: [6, 8], Load: [10, 20], 'Inner Supports': 'vertical lateral' })); expect(a.st('m').messages.join()).toMatch(/reaction acts on the bottom flange/); expect(a.out('m', 'Factor')[0]).toBeGreaterThan(0); const c = await run(member({ Spans: [5], Load: [0], Start: 'fixed', End: 'free', 'Point Loads': [50], 'Point Positions': [5] })); expect(c.st('m').state).toBe('ok'); const n = await run(member({ Spans: [5], Load: [0], Compression: 100 })); expect(n.out('m', 'Mcr')[0] ?? null).toBeNull(); near(n.out('m', 'Ncr')[0], Math.PI ** 2 * E * w.Iz / 25 / 1000, 1e-4);
    for (const [k, t] of [[{ Start: 'clamped' }, /"clamped" is not known/], [{ Start: 'vertical', End: 'vertical' }, /not held/], [{ 'Load Height': 3 }, /Load Height/], [{ 'Brace Positions': [20] }, /outside the member/], [{ 'Point Loads': [1, 2], 'Point Positions': [1] }, /give one position/], [{ Start: 'vertical' , End: 'free' }, /held enough/], [{ Load: [0], Compression: -50 }, /only in tension/]] as [Record<string, unknown>, RegExp][]) { const r = await run(member({ Spans: [6], ...k })); expect(r.st('m').state, JSON.stringify(k)).toBe('error'); expect(r.st('m').messages.join()).toMatch(t); }
    const g = new GB('t', ''); g.n('s', 'fe.sec.generic', 0, 0); g.n('m', 'fe.stab.member', 1, 0); g.w('s', 'm', 'Section'); expect((await run(g)).st('m').messages.join()).toMatch(/Warping constant and shear center/);
  });
  it('the calculation appears in the report', async () => { const g = member({ Spans: [8] }), r = await run(g), text = JSON.stringify(calculationReport({ project: g.p, outputs: (id: string) => r.e.outputs(id), status: (id: string) => r.e.status(id) } as any, {} as any)); expect(text.length).toBeGreaterThan(1000); });
});
describe('Member Buckling From Result and the whole frame', () => {
  const frame = (twist: boolean) => { const g = new GB('t', ''); ([['a', 0, 0], ['b', 0, 5], ['c', 9, 5], ['d', 9, 0]] as const).forEach(([k, X, Z]) => g.n(k, 'vec.point', 0, 0, { consts: { X, Z } })); for (const [k, p, q] of [['l1', 'a', 'b'], ['l2', 'b', 'c'], ['l3', 'd', 'c']]) { g.n(k, 'crv.line', 1, 0); g.w(p, k, 'A').w(q, k, 'B'); }
    g.n('sec', 'fe.sec.aisc', 1, 0, { consts: { Name: 'W18x35' } }); g.n('tube', 'fe.sec.aisc', 1, 0, { consts: { Name: 'W10x33' } });      // open columns hardly hold the beam ends against turning in plan
    g.n('col', 'fe.beam', 2, 0, { consts: { ID: 'col' } }); g.w('l1', 'col', 'Curve').w('l3', 'col', 'Curve').w('tube', 'col', 'Section'); g.n('beam', 'fe.beam', 2, 0, { consts: { ID: 'beam' } }); g.w('l2', 'beam', 'Curve').w('sec', 'beam', 'Section');
    g.n('s', 'fe.support', 2, 0, { consts: { Conditions: 'fixed' } }); g.w('a', 's', 'Point').w('d', 's', 'Point'); g.n('k', 'fe.support', 2, 0, { consts: { Conditions: 'uy rx' } }); g.w('b', 'k', 'Point').w('c', 'k', 'Point'); g.n('q', 'fe.load.line', 2, 0, { consts: { Load: '0, 0, -20', IDs: 'beam' } }); g.n('m', 'fe.assemble', 3, 0); g.w('col', 'm', 'Elements').w('beam', 'm', 'Elements').w('s', 'm', 'Supports').w('k', 'm', 'Supports').w('q', 'm', 'Loads');
    g.n('st', 'fe.static', 4, 0); g.w('m', 'st', 'Model'); g.n('r', 'fe.stab.result', 5, 0, { consts: { Member: 'beam' } }); g.w('st', 'r', 'Result'); g.n('bk', 'fe.buckling', 4, 0, { consts: { 'Warping and Twist': twist } }); g.w('m', 'bk', 'Model'); return g; };
  it('agree when the joints hold sideways movement and twist, and the option off says what it leaves out', async () => {
    const r = await run(frame(true)); expect(r.st('bk').state, r.st('bk').messages.join()).not.toBe('error'); const f = r.out('bk', 'Factors')[0], m = r.out('r', 'Factor')[0]; near(f, m, 0.03); expect(f).toBeGreaterThan(m * 0.995); expect(r.out('bk', 'Result')[0].twist.kinds[0].member).toBe('beam'); expect((r.out('r', 'Shape')[0] as BuckledShape).around!.length).toBe(4);
    const o = await run(frame(false)); expect(o.out('bk', 'Info').join()).toMatch(/Modes in which members twist were not searched.*Turn on "Warping and Twist"/); expect(o.out('bk', 'Factors')[0]).toBeGreaterThan(3 * f);
  });
  it('tells which IDs there are', async () => { const g = frame(true); g.p.graph.nodes.find(n => n.id === g.ids.r)!.consts.Member = 'x'; const r = await run(g); expect(r.st('r').messages.join()).toMatch(/IDs in the model: col, beam/); });
});
describe('sections and plates', () => {
  it('Thin-Walled Section: every shape, a list of plates, and use in a Beam', async () => {
    for (let i = 0; i < 10; i++) { const g = new GB('t', ''); g.n('s', 'fe.sec.thin', 0, 0, { consts: { Shape: i } }); const r = await run(g); expect(r.st('s').state, `shape ${i}: ${r.st('s').messages.join()}`).toBe('ok'); expect(r.out('s', 'Cw')[0], `shape ${i}`).toBeGreaterThan(0); }
    const g = new GB('t', ''); g.n('s', 'fe.sec.thin', 0, 0, { consts: { Shape: 10, Plates: ['0 0 100 0 5', '0 0 0 200 5', '0 200 100 200 5'] } }); const r = await run(g), b = 100, h = 200; near(-r.out('s', 'Shear Center Y')[0], 3 * b * b / (h + 6 * b) + b * b / (2 * b + h), 5e-3); near(r.out('s', 'Cw')[0], 5 * b ** 3 * h * h / 12 * (3 * b + 2 * h) / (6 * b + h), 5e-3); const bad = new GB('t', ''); bad.n('s', 'fe.sec.thin', 0, 0, { consts: { Shape: 10, Plates: ['0 0 100 0'] } }); expect((await run(bad)).st('s').messages.join()).toMatch(/five numbers/);
  });
  it('Section Buckling: same section and moment in both unit systems; refuses tension', async () => {
    const mk = (u: 'SI' | 'US', d: number, m: number, N = 0) => { const g = new GB('t', '', u); g.n('s', 'fe.sec.thin', 0, 0, { consts: { Depth: 200 / d, Width: 75 / d, Lip: 20 / d, Thickness: 2 / d } }); g.n('b', 'fe.stab.section', 1, 0, { consts: { Compression: N, My: m } }); g.w('s', 'b', 'Section'); return g; }, a = await run(mk('SI', 1, 10)), b = await run(mk('US', 25.4, 10 / 1.3558179483314)); near(a.out('b', 'Local')[0], b.out('b', 'Local')[0], 1e-4); near(a.out('b', 'Distortional')[0], b.out('b', 'Distortional')[0], 1e-4); expect(a.out('b', 'Curve')[0].minima.map((m: any) => m.kind)).toEqual(['local', 'distortional']); expect((await run(mk('SI', 1, 0, -10))).st('b').messages.join()).toMatch(/No part of the section is in compression/);
  });
  it('coefficients of simply supported plates', () => { near(plateCoefficient(0, 1), 4, 1e-12); near(plateCoefficient(0, Math.SQRT2), 4.5, 1e-9); near(plateCoefficient(2, 1), 9.34, 1e-12); near(plateCoefficient(1, 2 / 3), 23.9, 1e-12); near(plateCoefficient(1, 0.5), 25.5, 0.01); });
});
