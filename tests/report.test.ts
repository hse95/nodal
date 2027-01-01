import { describe, it, expect } from 'vitest';
import '../src/components';
import { Engine, makeNode } from '../src/core/graph';
import { EXAMPLES, GB } from '../src/examples';
import { TEMPLATES } from '../src/templates';
import { calculationReport, reportItems, reportChecks, reportInfluence, ReportOptions } from '../src/io/report';
import { texLine, withMath, textWidth } from '../src/io/pdf';
import { setScriptRunner, SCRIPT_PRELUDE } from '../src/components/structure';
import type { ProjectFile } from '../src/core/types';
import { unitSystem } from '../src/fe/units';
import { governingCases, memberStations } from '../src/fe/post';
import { n4 } from '../src/design/calc';

setScriptRunner(async (code, inputs, outputs) => { const names = Object.keys(inputs); return new Function(...names, `"use strict"; ${SCRIPT_PRELUDE} let ${outputs.join(', ')};\n${code}\nreturn {${outputs.join(', ')}};`)(...names.map(n => inputs[n])); });
const OPT: ReportOptions = { title: 'Test (1)', by: 'A. Engineer', date: 'December 26, 2026', version: '9.9.9', paper: 'Letter' };
const open = async (p: ProjectFile) => { const e = new Engine(); await e.run(p); return { e, src: { project: p, outputs: (id: string) => e.outputs(id) } }; };
const raw = (b: Uint8Array) => Buffer.from(b).toString('latin1');
/** The words of a report, with subscripts and superscripts joined to their letters. */
const words = (b: Uint8Array) => [...raw(b).matchAll(/\((.*?)(?<!\\)\) Tj/g)].map(m => m[1].replace(/\\([()\\])/g, '$1')).join('|');
/** The first broken number, with the words around it. */
const broken = (t: string) => /.{0,60}(NaN|undefined|\[object|Infinity).{0,60}/.exec(t)?.[0] ?? '';
const wellFormed = (t: string) => { const xref = Number(/startxref\n(\d+)/.exec(t)![1]); [...t.slice(xref).matchAll(/^(\d{10}) 00000 n /gm)].forEach((m, i) => expect(t.slice(Number(m[1]), Number(m[1]) + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`)); };

describe('calculation report', () => {
  it('every example and template gives a well-formed report without broken numbers', async () => {
    for (const x of [...EXAMPLES.filter(e => !e.id.startsWith('bench')), ...TEMPLATES]) {
      const { src } = await open(x.build().project), t = raw(calculationReport(src, { ...OPT, members: true }));
      wellFormed(t); expect(broken(t), x.id).toBe(''); expect(t, x.id).toContain('Basis of the calculation');
    }
  }, 120000);
  it('the summary gives the largest value over all combinations, for every example', async () => {
    // Worked out here from the names of the combinations, not with the function that the report uses.
    let combos = 0; for (const x of EXAMPLES.filter(e => !e.id.startsWith('bench'))) {
      const { src } = await open(x.build().project), w = words(calculationReport(src, OPT)), u = unitSystem(src.project.units), items = reportItems(src);
      for (const { name, result: r } of items) {
        const names = new Set(r.model.combos.map(c => c.name)), own = r.cases.filter(c => names.has(c.name)), cases = own.length ? own : r.cases; if (!cases.length) continue; if (own.length) combos++;
        const d = Math.max(...cases.map(c => { let m = 0; for (let i = 0; i < c.u.length; i += 6) m = Math.max(m, Math.hypot(c.u[i], c.u[i + 1], c.u[i + 2])); return m; })) / u.dim.f, got = w.split('|').join(' '); expect(got, `${x.id}: ${name}`).toContain(`largest displacement ${n4(d)}`);
      }
    } expect(combos).toBeGreaterThan(5);
  }, 120000);
  it('second-order results with more combinations than load cases: no combination is left out of the summary, the reactions and the design', async () => {
    const { src } = await open(EXAMPLES.find(x => x.id === 'steel-frame-design' || /all members checked/.test(x.title))!.build().project), it = reportItems(src).find(r => r.result.model.combos.length > r.result.model.cases.length)!, r = it.result; expect(r.cases.length).toBe(r.model.combos.length);
    expect(governingCases(r)).toEqual(r.cases); const w = words(calculationReport(src, OPT)); const flat = (q: string) => q.replace(/[|\s]/g, '').replace(/−/g, '-'); for (const c of r.model.combos) expect(flat(w), c.name).toContain(flat(c.name));
    let M = 0; for (const c of r.cases) r.model.beams.forEach((_, e) => { for (const f of memberStations(r.model, c, e, 10).f) M = Math.max(M, Math.abs(f[4])); }); expect(w.replace(/\|/g, ' ')).toMatch(new RegExp(`largest bending moment.{0,12}-?${String(n4(M / unitSystem(src.project.units).moment.f)).replace('.', '\\.')}`)); expect(w).toContain('0.8 times that of the material');
  });
  it('a section alone gives a report: drawing, data, steps and the strength', async () => {
    const { src } = await open(TEMPLATES.find(t => t.id === 'concrete-tee')!.build().project), t = raw(calculationReport(src, OPT)), w = words(calculationReport(src, OPT)); expect(reportChecks(src).length).toBe(2); wellFormed(t); expect(w.replace(/\|/g, ' ')).toContain('400.2 kN'); expect(w).toContain('Neutral axis'); expect(w).toContain('the concrete, the bars and the strands'); expect(w).not.toContain('There is no analysis result');
  });
  it('every benchmark can be reported', async () => {
    for (const x of EXAMPLES.filter(e => e.id.startsWith('bench'))) { const { src } = await open(x.build().project), t = raw(calculationReport(src, OPT)); wellFormed(t); expect(broken(t), x.id).toBe(''); }
  }, 120000);
  it('prints the numbers of the analysis and of the check: steel beam', async () => {
    const { src } = await open(EXAMPLES.find(x => x.id === 'steel-beam')!.build().project), w = words(calculationReport(src, OPT));
    expect(reportItems(src).map(r => r.name)).toEqual(['Linear Static']); expect(reportChecks(src)).toHaveLength(1);
    // Factored load 1.2 (12 + self-weight) + 1.6 × 16 kN/m on 9 m.
    const q = 1.2 * (12 + 14.7 * 0.0254 ** 2 * 7850 * 9.80665 / 1000) + 1.6 * 16, M = q * 81 / 8, V = q * 4.5;
    expect(w).toContain(`${parseFloat(M.toPrecision(4))} kN·m`.replace('·', '\xb7')); expect(w).toContain(String(parseFloat(V.toPrecision(4))));
    expect(w).toContain('1.2D + 1.6L'); expect(w).toContain('W18x50'); expect(w).toContain('prepared by A. Engineer'); expect(w).toContain('Test (1)');
    for (const c of ['F2-1', 'F2-5', 'F2-2', 'G2-1']) expect(w).toContain(c);
    expect(w).toContain('passes these checks');
  });
  it('the written-out steel check can be followed by hand', async () => {
    // W14x90 (A = 26.5 in², ry = 3.70 in), Fy = 50 ksi, effective lengths 14 ft; compared with E3 worked out here.
    const g = new GB('t', '', 'US'); g.n('s', 'fe.sec.aisc', 0, 0, { consts: { Name: 'W14x90' } }); g.n('c', 'fe.check.aisc', 1, 0, { consts: { Fy: 50, Lb: 14, Lcx: 14, Lcy: 14, P: -400, Mx: 100, My: 20, V: 30 } }); g.w('s', 'c', 'Section');
    const { src } = await open(g.p), c = reportChecks(src)[0].value.calc, line = (ref: string, re: RegExp) => { const l = c.steps.find(s => s.ref.startsWith(ref))!.lines.find(x => re.test(x)); expect(l, `${ref} ${re}`).toBeTruthy(); return l!; }, last = (l: string) => Number(/= ([\d.]+)[^=]*$/.exec(l)![1]);
    const KLr = 14 * 12 / 3.70, Fe = Math.PI ** 2 * 29000 / KLr ** 2, Fcr = 0.658 ** (50 / Fe) * 50;
    expect(last(line('E3', /F_e =/))).toBeCloseTo(Fe, 0); expect(last(line('E3', /F_\{cr\} = 0.658/))).toBeCloseTo(Fcr, 1); expect(last(line('E3', /phi P_n/)) / (0.9 * Fcr * 26.5)).toBeCloseTo(1, 2);
    const H = line('H1.1', /H1-1a/), n = [...H.matchAll(/= ([\d.]+) \+ 8\/9 \(([\d.]+) \+ ([\d.]+)\) = ([\d.]+)/g)][0].slice(1).map(Number); expect(n[0] + 8 / 9 * (n[1] + n[2])).toBeCloseTo(n[3], 2); expect(c.ratio).toBeCloseTo(n[3], 2);
    expect(c.given.map(x => x[0])).toEqual(['Shape', 'Steel', 'Lengths', 'Section', 'Required strength']); expect(c.ok).toBe(true);
  });
  it('the written-out concrete check multiplies out', async () => {
    const g = new GB('t', '', 'US'); g.n('c', 'fe.check.aci', 0, 0, { consts: { b: 12, h: 20, d: 17.5, As: 3, fc: 4, fy: 60, Av: 0.22, s: 7, Mu: 180, Vu: 30, As2: 0, d2: 0 } });
    const { src } = await open(g.p), c = reportChecks(src)[0].value.calc, all = c.steps.flatMap(s => s.lines).join('\n'), a = 3 * 60 / (0.85 * 4 * 12), Mn = 180 * (17.5 - a / 2) / 12;
    expect(all).toContain(`= ${parseFloat(a.toPrecision(4))} in`); expect(all).toContain(`${parseFloat(Mn.toPrecision(4))} kip·ft`); expect(all).toContain(`${parseFloat((0.9 * Mn).toPrecision(4))} kip·ft`); expect(c.ratio).toBeCloseTo(180 / (0.9 * Mn), 3);
  });
  it('influence lines alone are reported with the model they belong to', async () => {
    const { src } = await open(EXAMPLES.find(x => x.id === 'influence')!.build().project), w = words(calculationReport(src, OPT));
    expect(reportInfluence(src)).toHaveLength(2); expect(w).toContain('Influence lines'); expect(w).toContain('Largest 4.128 with the load at 8 m'); expect(w).toContain('W36x150'); expect(w).not.toContain('There is no analysis result');
  });
  it('leaves out what was not chosen, and says when there is nothing', async () => {
    const { src } = await open(EXAMPLES.find(x => x.id === 'tower')!.build().project), items = reportItems(src); expect(items.length).toBe(2);
    const w = words(calculationReport(src, { ...OPT, include: [items[1].id], by: '' })); expect(w).toContain('Modal analysis'); expect(w).not.toContain('Linear static analysis'); expect(w).not.toContain('prepared by');
    const empty = await open({ ...EXAMPLES[0].build().project, graph: { nodes: [makeNode('param.panel', 0, 0)], wires: [], groups: [] } }); expect(words(calculationReport(empty.src, OPT))).toContain('There is no analysis result');
  });
});
describe('formulas in the PDF', () => {
  it('turns simple TeX into one line with subscripts, superscripts and Greek letters', () => {
    const plain = (s: string) => s.replace(/\uE001/g, '_').replace(/\uE002/g, '^').replace(/\uE003/g, '').replace(/\uE004/g, ' ');
    expect(plain(texLine('\\phi M_{nx} \\le 0.9'))).toBe('φ M_nx ≤ 0.9'); expect(plain(texLine('F_{cr} = 0.658^{F_y/F_e} F_y'))).toBe('F_cr = 0.658^F_y/F_e F_y'); expect(plain(texLine('\\frac{wL^2}{8}'))).toMatch(/wL\^2\)?\/8/); expect(plain(withMath('a $\\sqrt{E/F_y}$ b'))).toBe('a √(E/F_y) b');
    expect(textWidth(texLine('M_{nx}'), 10)).toBeLessThan(textWidth('Mnx', 10));
  });
});
describe('influence line component', () => {
  it('gives values, extremes, areas and a drawn line in project units', async () => {
    const g = new GB('t', '', 'US'); g.n('l', 'crv.line', 0, 0, { consts: { A: '0, 0, 0', B: '20, 0, 0' } }); g.n('s', 'fe.sec.aisc', 0, 1, { consts: { Name: 'W12x26' } }); g.n('b', 'fe.beam', 1, 0); g.w('l', 'b', 'Curve').w('s', 'b', 'Section');
    g.n('p', 'fe.support', 1, 1, { consts: { Point: '0, 0, 0', Conditions: 'ux uy uz rx' } }); g.n('r', 'fe.support', 1, 2, { consts: { Point: '20, 0, 0', Conditions: 'uy uz' } }); g.n('m', 'fe.assemble', 2, 0); g.w('b', 'm', 'Elements').w('p', 'm', 'Supports').w('r', 'm', 'Supports');
    for (const [k, resp] of [['a', 'moment'], ['c', 'deflection']]) { g.n(k, 'fe.influence', 3, 0, { consts: { Response: resp, Point: '10, 0, 0', Scale: 4 } }); g.w('m', k, 'Model'); }
    const { e } = await open(g.p), o = (k: string, i: number) => e.outputs(g.ids[k])[i].allItems() as any[];
    expect(o('a', 3)[0]).toBeCloseTo(5, 6); expect(o('a', 4)[0]).toBeCloseTo(10, 6); expect(o('a', 7)[0]).toBeCloseTo(50, 4); expect(o('a', 0)[0]).toBe(0); expect(o('a', 0).at(-1)).toBeCloseTo(20, 9);
    // PL³/48EI in inches for 1 kip on 240 in, I = 204 in⁴, E = 210 GPa (the default steel).
    expect(o('c', 5)[0]).toBeCloseTo(-(240 ** 3) / (48 * 210e9 / 6894757.2931783 * 204), 5);
    const z = o('a', 2)[0].pts.map((p: any) => p.z); expect(Math.max(...z)).toBeCloseTo(4, 6); expect(z[0]).toBe(0);
    expect(o('a', 9)[0].title).toBe('Influence line of the bending moment My at (10, 0, 0) ft');
  });
});
