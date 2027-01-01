/** The components for any cross-section on the canvas: units, outputs, tables, warnings and refusals. */
import { describe, it, expect } from 'vitest';
import '../src/components';
import { Engine, registry } from '../src/core/graph';
import { GB } from '../src/examples';
import { hasIcon } from '../src/ui/icons';
import { portLabel } from '../src/ui/portLabels';
import { calculationReport } from '../src/io/report';
import type { TableValue } from '../src/core/types';

const IDS = ['fe.rc.section', 'fe.rc.strength', 'fe.rc.interaction', 'fe.rc.cracked', 'fe.rc.curvature', 'fe.rc.prestress', 'fe.rc.shear', 'fe.rc.torsion', 'fe.rc.slender', 'fe.rc.development', 'fe.composite'];
const near = (got: number, ref: number, tol = 1e-6) => expect(Math.abs(got - ref) / Math.max(Math.abs(ref), 1e-300), `computed ${got}, reference ${ref}`).toBeLessThanOrEqual(tol);
const port = (id: string, name: string) => registry.get(id)!.outputs.findIndex(p => p.name === name);
async function run(g: GB) { const e = new Engine(); await e.run(g.p); return { num: (k: string, name: string) => e.outputs(g.ids[k])[port(g.p.graph.nodes.find(n => n.id === g.ids[k])!.type, name)]?.first() as any, all: (k: string, name: string) => e.outputs(g.ids[k])[port(g.p.graph.nodes.find(n => n.id === g.ids[k])!.type, name)]?.allItems() as any[], st: (k: string) => e.status(g.ids[k]), src: { project: g.p, outputs: (id: string) => e.outputs(id) } }; }
const MM = 25.4, KSI = 6.8947572931783, KN = 4.4482216152605, KNM = 1.3558179483314, FT = 0.3048, CM2 = 6.4516;
/** A pretensioned T-section and a reinforced one, the same in both unit systems. */
function graph(us: boolean) {
  const g = new GB('t', '', us ? 'US' : 'SI'), L = us ? 1 : MM, S = us ? 1 : KSI, M = us ? 1 : KNM, F = us ? 1 : KN, W = us ? 1 : KN / FT, l = us ? 1 : FT;
  g.n('tee', 'fe.sec.tee', 0, 0, { consts: { Depth: 30 * L, Width: 48 * L, Flange: 6 * L, Web: 14 * L } });
  g.n('rc', 'fe.rc.section', 1, 0, { consts: { fc: 5 * S, fy: 60 * S, Bars: ['bottom 4 #8 cover 1.5 in', 'top 4 #6 cover 38.1 mm'], 'Side Cover': 1.5 * L, 'Strand Spacing': 2 * L } }); g.w('tee', 'rc', 'Section');
  g.n('ps', 'fe.rc.section', 1, 4, { consts: { fc: 6 * S, fy: 60 * S, fpu: us ? 270 : 1860, Strands: ['4 x 0.5 in at 2 in', '4 x 12.7 mm at 101.6 mm'], 'Side Cover': 1.5 * L, 'Strand Spacing': 2 * L } }); g.w('tee', 'ps', 'Section');
  g.n('str', 'fe.rc.strength', 2, 0, { consts: { Mu: 250 * M, Pu: 40 * F } }); g.w('rc', 'str', 'Section'); g.n('int', 'fe.rc.interaction', 2, 2, { consts: { Pu: [100 * F, 200 * F], My: [200 * M, -50 * M], Mz: [60 * M, 20 * M] } }); g.w('rc', 'int', 'Section');
  g.n('cr', 'fe.rc.cracked', 2, 4, { consts: { My: 180 * M, P: 30 * F } }); g.w('rc', 'cr', 'Section'); g.n('mk', 'fe.rc.curvature', 2, 6, { consts: { 'Axial Force': 50 * F } }); g.w('rc', 'mk', 'Section');
  g.n('pb', 'fe.rc.prestress', 2, 8, { consts: { Span: 50 * l, Dead: 0.2 * W, Live: 0.5 * W, Density: us ? 150 : 150 * 16.01846337396, fci: 4 * S, 'Jacking Stress': 202.5 * S } }); g.w('ps', 'pb', 'Section'); g.n('ps2', 'fe.rc.strength', 3, 8); g.w('pb', 'ps2', 'Section'); g.n('pc', 'fe.rc.cracked', 3, 10, { consts: { My: 450 * M } }); g.w('pb', 'pc', 'Section'); g.n('pm', 'fe.rc.curvature', 3, 12); g.w('pb', 'pm', 'Section');
  g.n('w', 'fe.sec.aisc', 0, 14, { consts: { Name: 'W21x50' } }); g.n('cb', 'fe.composite', 1, 14, { consts: { Fy: 50 * S, Span: 45 * l, 'Slab Left': 5 * l, 'Slab Right': 5 * l, Concrete: 4.5 * L, 'Rib Height': 3 * L, 'Rib Width': 6 * L, fc: 4 * S, Density: us ? 145 : 145 * 16.01846337396, Studs: 23, 'Stud Diameter': 0.75 * L, 'Stud Length': 4.5 * L, Fu: 65 * S, Mu: 687 * M, Load: 1 * W, Vu: 70 * F, 'Wet Moment': 350 * M, 'Wet Length': 5 * l } }); g.w('w', 'cb', 'Section'); return g;
}

describe('components for any cross-section', () => {
  it('are registered with icon, example, labels, units and plain descriptions', () => {
    for (const id of IDS) { const d = registry.get(id)!; expect(d, id).toBeTruthy(); expect(hasIcon(id), id).toBe(true); expect(d.example, id).toBeTruthy(); for (const l of [d.inputs, d.outputs]) { expect(new Set(l.map(p => p.name)).size).toBe(l.length); for (const p of l) { expect(p.desc.length, `${id} ${p.name}`).toBeGreaterThan(5); expect(portLabel(id, p).length, `${id} ${p.name}`).toBeGreaterThan(1); } } }
  });
  it('SI and US projects give the same answers', async () => {
    const a = await run(graph(true)), b = await run(graph(false)); for (const k of ['rc', 'str', 'int', 'cr', 'mk', 'pb', 'ps2', 'pc', 'pm', 'cb']) for (const r of [a, b]) expect(r.st(k).state, `${k}: ${r.st(k).messages.join(' | ')}`).not.toBe('error');
    for (const [k, n, f] of [['rc', 'As', CM2], ['str', 'phiMn', KNM], ['str', 'c', MM], ['str', 'Ratio', 1], ['int', 'Ratio', 1], ['cr', 'fs', KSI], ['cr', 'Icr', MM ** 4 / 1e4], ['cr', 'Ie', MM ** 4 / 1e4], ['cr', 'Spacing', MM], ['mk', 'Largest Moment', KNM], ['mk', 'Ultimate Curvature', 1 / FT], ['cb', 'Strength', KNM], ['cb', 'ILB', MM ** 4 / 1e4], ['cb', 'Deflection', MM], ['cb', 'Shear', KN], ['cb', 'Steel Alone', KNM], ['cb', 'Ratio', 1]] as [string, string, number][]) near(b.num(k, n), a.num(k, n) * f, 1e-6);
    // 1860 MPa is 269.8 ksi.
    for (const [k, n, f] of [['pb', 'Losses', KSI], ['pb', 'fse', KSI], ['pb', 'Camber', MM], ['pb', 'Live Deflection', MM], ['ps2', 'phiMn', KNM], ['pc', 'fps', KSI], ['pm', 'Largest Moment', KNM]] as [string, string, number][]) near(b.num(k, n), a.num(k, n) * f, 2e-3);
  });
  it('the values hang together: reports, tables, the effective stress that Prestressed Beam passes on', async () => {
    const r = await run(graph(true)), rep = r.num('str', 'Report') as TableValue, text = JSON.stringify(rep.rows); expect(rep.head).toEqual(['Step', 'Clause', 'Calculation']); for (const s of ['22.2.2.4.1', 'Table 21.2.2', '9.6.1.2', '\\\\phi M_n']) expect(text).toContain(s); expect(rep.calc!.steps.length).toBeGreaterThan(3); near(rep.calc!.ratio, r.num('str', 'Ratio'));
    expect((r.num('str', 'Table') as TableValue).rows.length).toBe(4); near(r.num('pb', 'fse'), 202.5 - r.num('pb', 'Losses')); near(r.num('pb', 'Section').fse / 1000, r.num('pb', 'fse')); expect(JSON.stringify((r.num('ps2', 'Report') as TableValue).rows)).toContain('1.2M_{cr}'); expect(JSON.stringify((r.num('pb', 'Report') as TableValue).rows)).toContain('K_{re}'); expect(r.num('pb', 'Class')).toMatch(/^[UTC]$/);
    const Ms = r.all('int', 'M'), Ps = r.all('int', 'P'); expect(Ms.length).toBe(Ps.length); expect(Ms[0]).toBe(0); expect(Ms[Ms.length - 1]).toBe(0); expect(Ps[0]).toBe(Math.max(...Ps)); expect(r.all('int', 'Ratios').length).toBe(2); near(r.num('int', 'Ratio'), Math.max(...r.all('int', 'Ratios')));
    near(r.num('cb', 'Ratio'), Math.max(687 / r.num('cb', 'Strength'), 350 / r.num('cb', 'Steel Alone'))); near(r.num('cb', 'Shear'), 237, 1e-3); { const t = JSON.stringify((r.num('cb', 'Report') as TableValue).rows); expect(t).toContain('G2-1'); expect(t).toContain('wet concrete'); } { const g = graph(true); delete (g.p.graph.nodes.find(n => n.id === g.ids.cb) as any).consts['Wet Moment']; delete (g.p.graph.nodes.find(n => n.id === g.ids.cb) as any).consts.Vu; const q = await run(g); near(q.num('cb', 'Ratio'), 687 / q.num('cb', 'Strength')); expect(q.num('cb', 'Steel Alone') ?? null).toBeNull(); expect((q.num('cb', 'Report') as TableValue).foot).toMatch(/wet concrete is not checked/); } expect(r.all('pm', 'Moment')[0]).toBeCloseTo(0, 3); expect(r.all('pm', 'Curvature')[0]).toBeLessThan(0);
    const pdf = calculationReport(r.src as any, { title: 'T', date: 'd', version: '1', paper: 'Letter' } as any); expect((pdf as any).length ?? (pdf as any).byteLength).toBeGreaterThan(2000);
  });
  it('Interaction Diagram and Section Strength agree without axial force', async () => {
    const g = new GB('t', '', 'US'); g.n('s', 'fe.sec.rect', 0, 0, { consts: { Width: 14, Depth: 24 } }); g.n('rc', 'fe.rc.section', 1, 0, { consts: { fc: 4, fy: 60, Bars: ['around 3x4 #8 at 2.5'] } }); g.w('s', 'rc', 'Section'); g.n('a', 'fe.rc.strength', 2, 0, { consts: { Direction: 2, Mu: 100 } }); g.w('rc', 'a', 'Section'); g.n('b', 'fe.rc.interaction', 2, 2, { consts: { Mz: [100] } }); g.w('rc', 'b', 'Section'); const r = await run(g); near(r.num('b', 'Ratio'), r.num('a', 'Ratio'), 1e-6);
    // Column Check is the older component for the same column.
    g.n('c', 'fe.check.column', 2, 4, { consts: { b: 14, h: 24, 'Bars Y': 3, 'Bars Z': 4, 'Bar Area': 0.79, Cover: 2.5, fc: 4, fy: 60, Mz: 100, My: 50, Pu: 200 } }); g.n('d', 'fe.rc.interaction', 2, 6, { consts: { Mz: [100], My: [50], Pu: [200] } }); g.w('rc', 'd', 'Section'); const q = await run(g); near(q.num('d', 'Ratio'), q.num('c', 'Ratio'), 1e-6);
  });
  it('warnings about the section reach the place where the strength is read', async () => {
    const g = new GB('t', '', 'US'); g.n('s', 'fe.sec.rect', 0, 0, { consts: { Width: 14, Depth: 24 } }); g.n('rc', 'fe.rc.section', 1, 0, { consts: { fc: 4, fy: 60, Bars: ['bottom 9 #8 cover 1.5'] } }); g.w('s', 'rc', 'Section'); g.n('a', 'fe.rc.strength', 2, 0); g.w('rc', 'a', 'Section'); g.n('b', 'fe.rc.interaction', 2, 2, { consts: { My: [100] } }); g.w('rc', 'b', 'Section'); g.n('c', 'fe.rc.cracked', 2, 4, { consts: { My: 100 } }); g.w('rc', 'c', 'Section');
    const r = await run(g); for (const k of ['rc', 'a', 'b', 'c']) expect(r.st(k).messages.join(), k).toMatch(/clear distance between two bars/); for (const k of ['a', 'b', 'c']) expect((r.num(k, 'Report') as TableValue).foot, k).toMatch(/clear distance between two bars/);
  });
  it('says what is missing or wrong, and warns when a rule is not kept', async () => {
    const one = async (type: string, consts: any, from: 'rc' | 'tee' | 'ps' = 'rc') => { const g = graph(true); g.n('x', type, 4, 0, { consts }); g.w(from, 'x', 'Section'); const r = await run(g); return { ...r.st('x'), text: r.st('x').messages.join(' | '), ok: r.num('x', 'OK') }; };
    expect((await one('fe.rc.strength', {}, 'tee')).text).toMatch(/Put Reinforced Section between/); expect((await one('fe.rc.strength', {}, 'ps')).text).toMatch(/effective stress.*not known/); expect((await one('fe.rc.cracked', {})).text).toMatch(/service moment/); expect((await one('fe.rc.prestress', {})).text).toMatch(/Density|density|strands/); expect((await one('fe.rc.section', { fc: 4 }, 'tee')).text).toMatch(/Yield|fy =/); expect((await one('fe.rc.section', { fc: 4, fy: 60 }, 'tee')).text).toMatch(/no reinforcement/); expect((await one('fe.composite', {}, 'tee')).text).toMatch(/steel beam/); expect((await one('fe.rc.interaction', { Pu: [1, 2, 3], My: [1, 2] })).text).toMatch(/same number/);
    const few = new GB('t', '', 'US'); few.n('s', 'fe.sec.rect', 0, 0, { consts: { Width: 14, Depth: 24 } }); for (const [k, b] of [['lo', 'bottom 1 #4 cover 2'], ['hi', 'bottom 5 #14 cover 1.5']]) { few.n(k, 'fe.rc.section', 1, 0, { consts: { fc: 4, fy: 60, Bars: [b] } }); few.w('s', k, 'Section'); few.n(k + 'x', 'fe.rc.strength', 2, 0); few.w(k, k + 'x', 'Section'); } const r = await run(few); expect(r.st('lox').messages.join()).toMatch(/minimum of 9\.6\.1\.2/); expect(r.num('lox', 'OK')).toBe(false); expect(r.st('hix').messages.join()).toMatch(/not tension-controlled/); expect(r.num('hix', 'OK')).toBe(false);
  });
});
