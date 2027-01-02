/** What the buckling components say about the limits of linear elastic buckling: weak-axis bending, deflections before buckling, curved shells, yielding, sections that are not known, braces. */
import { describe, it, expect } from 'vitest';
import '../src/components';
import { Engine, registry } from '../src/core/graph';
import { GB, EXAMPLES } from '../src/examples';
import { ALL_TEMPLATES } from '../src/templates';
import { runAnalysis } from '../src/fe/analysis';
import { NOT_LINEAR, IMPERFECT, curvedShells, flatShells } from '../src/stability/checks';
import { solveTwistBuckling } from '../src/stability/frame';
import { thinWalled, typedConstants, sectionFromPlates, platesI, platesCold } from '../src/stability/thinwall';
import { uniformMcr } from '../src/stability/member';
import * as fm from '../src/fe/model';
import { beam, beamChain, support, pointLoad, shell, lineLoad } from '../src/fe/parts';
import { v, V3, mul } from '../src/geom/vec';

const near = (a: number, b: number, tol: number, what = '') => expect(Math.abs(a / b - 1), `${what} ${a} and ${b}`).toBeLessThan(tol), pi = Math.PI, EB = { shear: false };
async function run(g: GB) { const e = new Engine(); await e.run(g.p); const id = (k: string) => g.ids[k]; return { st: (k: string) => e.status(id(k)), out: (k: string, name: string) => { const d = registry.get(g.p.graph.nodes.find(n => n.id === id(k))!.type)!; return e.outputs(id(k))[d.outputs.findIndex(o => o.name === name)]?.allItems() as any[]; } }; }
const S1 = { Shape: 4, Depth: 300, Width: 150, Thickness: 7, Flange: 10 }, STEEL = { E: 200000, Nu: 0.3, G: 76923.077, Strength: 235 };
async function member(sec: Record<string, unknown>, consts: Record<string, unknown>, type = 'fe.sec.thin', mat: Record<string, unknown> = STEEL) { const g = new GB('t', ''); g.n('s', type, 0, 0, { consts: sec }); g.n('mat', 'fe.material.custom', 0, 1, { consts: mat }); g.n('m', 'fe.stab.member', 1, 0, { consts: { Load: [0], ...consts } }); g.w('s', 'm', 'Section').w('mat', 'm', 'Material'); const r = await run(g); return { state: r.st('m').state, msg: r.st('m').messages.join(' | '), out: (n: string) => r.out('m', n)?.[0] ?? null, foot: r.out('m', 'Table')?.[0]?.foot as string, report: JSON.stringify(r.out('m', 'Report')?.[0] ?? '') }; }
const ends = { 'Start Moment': 100, 'End Moment': 100 }, mat = fm.material('S', 200e9, 0.3, 0, 355e6, 0), W = sectionFromPlates('W', platesI(0.3, 0.15, 0.01, 0.15, 0.01, 0.007));

describe('bending about the weaker axis', () => {
  const tube = { Shape: 7, Depth: 100, Width: 100, Thickness: 5 };
  it('a square tube: no Mcr, no Cb, and the factor is named as what it is', async () => { const r = await member(tube, { Spans: [6], ...ends }); expect(r.msg).toMatch(/Lateral-torsional buckling does not occur in this member.*comes from linear theory/); expect(r.out('Mcr')).toBeNull(); expect(r.out('Cb')).toBeNull(); expect(r.out('Kind')).toBe('twist in bending about the weaker axis'); expect(r.foot).not.toMatch(/Mcr =/); expect(r.report).not.toMatch(/M_\{cr\} =|Mcr =/); });
  it('a tube that is deeper than wide, and an I-beam about its strong axis, keep their values', async () => { for (const s of [{ ...tube, Depth: 200 }, S1]) { const r = await member(s, { Spans: [6], ...ends }); expect(r.msg).not.toMatch(/does not occur/); expect(r.out('Mcr')).toBeGreaterThan(0); expect(r.out('Kind')).toBe('lateral-torsional buckling'); } });
  it('the whole model: an I-beam turned by 90° under moments, and the same beam upright', () => { const go = (angle: number) => solveTwistBuckling(fm.buildModel([beam(v(), v(6, 0, 0), mat, W, { ...EB, angle, id: 'B' })], [support(v(), 'ux uy uz rx'), support(v(6, 0, 0), 'uy uz rx')], [pointLoad(v(), v(), v(0, 1e5, 0)), pointLoad(v(6, 0, 0), v(), v(0, -1e5, 0))]), {}), a = go(pi / 2), b = go(0); expect(a.messages.join()).toMatch(/does not occur in "B"/); expect(a.modes[0].label).toMatch(/weaker axis/); expect(b.messages.join()).not.toMatch(/does not occur/); expect(b.twist!.kinds[0].text).toBe('lateral-torsional buckling'); });
});
describe('deflections before buckling', () => {
  const s = fm.secGeneric('bar', 1e-3, 1e-2, 1e-2, 1e-2), two = (h: number, P: number) => fm.buildModel([0, 1].map(i => beam(v(i, 0, i * h), v(i + 1, 0, (1 - i) * h), mat, s, { type: 'truss' })), [support(v(), 'ux uy uz'), support(v(2, 0, 0), 'ux uy uz'), support(v(1, 0, h), 'uy')], [pointLoad(v(1, 0, h), v(0, 0, -P))]);
  it('a shallow truss of two bars: linear buckling 49.94 kN, limit point 9.59 kN, and a warning', () => {
    const r = runAnalysis(two(0.05, 1e4), { kind: 'buckling', modes: 1 }); near(r.modes[0].value * 10, 49.94, 1e-3); expect(r.messages).toContain(NOT_LINEAR);
    const p = runAnalysis(two(0.05, 2e4), { kind: 'nonlinear', steps: 60, arcLength: true, monitor: { node: 1, dof: 2 } }).path!.map(q => q[0] * 20), i = p.findIndex((x, k) => k > 0 && k < p.length - 1 && x > p[k - 1] && x >= p[k + 1]); near(p[i], 9.59, 5e-3, 'arc length');
    expect(solveTwistBuckling(fm.buildModel([0, 1].map(i => beam(v(i, 0, i * 0.05), v(i + 1, 0, (1 - i) * 0.05), fm.material('no strength', 200e9, 0.3, 0, 0, 0), fm.secRect(0.1, 0.1), EB)), [0, 2].map(x => support(v(x, 0, 0), 'ux uy uz rx rz')).concat(support(v(1, 0, 0.05), 'uy rx rz')), [pointLoad(v(1, 0, 0.05), v(0, 0, -1e3))]), {}).messages).toContain(NOT_LINEAR);
  });
  it('a shallow arch is warned about, a deep one is not', () => {
    const arch = (f: number) => { const n = 16, pt = (i: number) => v(10 * i / n, 0, 4 * f * i * (n - i) / n ** 2); return runAnalysis(fm.buildModel(Array.from({ length: n }, (_, i) => beam(pt(i), pt(i + 1), mat, fm.secRect(0.1, 0.1), EB)), [0, n].map(i => support(pt(i), 'ux uy uz rx rz')).concat(Array.from({ length: n - 1 }, (_, i) => support(pt(i + 1), 'uy rx rz'))), [pointLoad(pt(n / 2), v(0, 0, -1e4))]), { kind: 'buckling', modes: 3 }).messages; };
    expect(arch(0.2)).toContain(NOT_LINEAR); for (const f of [0.8, 1.5, 3]) expect(arch(f), `rise ${f}`).not.toContain(NOT_LINEAR);
  });
  it('columns with central and eccentric loads and portal frames that sway are not', () => {
    const T = fm.secRect(0.1, 0.2); for (const e of [0, 0.1, 1]) expect(runAnalysis(fm.buildModel(beamChain(v(), v(0, 0, 6), 4, mat, T, EB), [support(v(), 'fixed')], [pointLoad(v(0, 0, 6), v(0, 0, -1e4), v(0, 1e4 * e, 0))]), { kind: 'buckling', modes: 3 }).messages).toEqual([]);
    for (const H of [0, 0.1, 0.5]) expect(runAnalysis(fm.buildModel([beam(v(), v(0, 0, 4), mat, T, EB), beam(v(0, 0, 4), v(8, 0, 4), mat, T, EB), beam(v(8, 0, 0), v(8, 0, 4), mat, T, EB)], [support(v(), 'fixed'), support(v(8, 0, 0), 'fixed'), support(v(0, 0, 4), 'uy'), support(v(8, 0, 4), 'uy')], [pointLoad(v(0, 0, 4), v(H * 1e4, 0, -1e4)), pointLoad(v(8, 0, 4), v(0, 0, -1e4))]), { kind: 'buckling', modes: 3 }).messages).toEqual([]);
  });
  it('no model of the examples and templates gets this warning', async () => {
    let n = 0; for (const b of [...EXAMPLES, ...ALL_TEMPLATES]) { const { project } = b.build(), e = new Engine(); if (!project.graph.nodes.some(q => q.type === 'fe.assemble')) continue; await e.run(project);
      for (const q of project.graph.nodes.filter(k => k.type === 'fe.assemble')) { const m = e.outputs(q.id)[0]?.allItems()[0] as fm.FEModel | undefined; if (!m || m.nodes.length > 2400) continue; let r; try { r = runAnalysis(m, { kind: 'buckling', modes: 4 }); } catch { continue; } n++; expect(r.messages, b.title).not.toContain(NOT_LINEAR); } }
    expect(n).toBeGreaterThan(9);
  }, 300000);
});
describe('curved shells in compression', () => {
  const al = fm.material('A', 70e9, 0.3, 0, 0, 0);
  /** A tube of n sides: a cylinder for many sides, a box for four. */
  const tube = (n: number, na: number, k = 1, sign = 1) => { const R = 0.5, t = 0.005, p = (i: number, j: number) => { const a = 2 * pi * Math.floor((i % (n * k)) / k) / n, b = a + 2 * pi / n, s = (i % k) / k; return v(R * (Math.cos(a) * (1 - s) + Math.cos(b) * s), R * (Math.sin(a) * (1 - s) + Math.sin(b) * s), j / na); }, parts: fm.ShellPart[] = [], sup: fm.SupportPart[] = [], loads: fm.LoadPart[] = [], N = n * k; for (let i = 0; i < N; i++) { for (let j = 0; j < na; j++) parts.push(shell([p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)], al, t)); sup.push(support(p(i, 0), 'ux uy uz'), support(p(i, na), 'ux uy')); loads.push(pointLoad(p(i, na), v(0, 0, -sign * 1e3))); } return fm.buildModel(parts, sup, loads); };
  it('a cylinder gets the remark about imperfections; a box and a flat plate do not', () => { const r = runAnalysis(tube(40, 16), { kind: 'buckling', modes: 2 }); expect(r.messages).toContain(IMPERFECT); const b = runAnalysis(tube(4, 8, 8), { kind: 'buckling', modes: 1 }); expect(b.messages).not.toContain(IMPERFECT); expect(curvedShells(tube(4, 2, 2)).size).toBe(0); expect(flatShells(tube(4, 2, 2))).toBe(false); });
  it('a column beside a curved wall: the column governs, so nothing is said', () => { const m = tube(40, 4), c = fm.buildModel([beam(v(3, 0, 0), v(3, 0, 5), al, fm.secRect(0.02, 0.02), EB)], [support(v(3, 0, 0), 'fixed')], [pointLoad(v(3, 0, 5), v(0, 0, -1e3))]), n = m.nodes.length / 3, both: fm.FEModel = { ...m, nodes: [...m.nodes, ...c.nodes], beams: c.beams.map(b => ({ ...b, n: [b.n[0] + n, b.n[1] + n] as [number, number], mat: b.mat + m.materials.length, sec: 0 })), sections: c.sections, materials: [...m.materials, ...c.materials], supports: [...m.supports, ...c.supports.map(s => ({ ...s, node: s.node + n }))], loads: [...m.loads, ...c.loads.map(l => (l.t === 'node' ? { ...l, node: l.node + n } : l))] }; expect(runAnalysis(both, { kind: 'buckling', modes: 1 }).messages).not.toContain(IMPERFECT); });
  it('Plate Buckling Factor refuses curved shells', async () => {
    const f = registry.get('fe.stab.plate')!.solve as (i: unknown[], c: unknown) => unknown, r = runAnalysis(tube(40, 8), { kind: 'buckling', modes: 1 }), warn: string[] = [], ctx = { units: 'SI', warn: (t: string) => warn.push(t) };
    expect(() => f([r, 1, 1, 0, undefined], ctx)).toThrow(/shells are curved/); f([runAnalysis(tube(4, 8, 8), { kind: 'buckling', modes: 1 }), 0.7, 1, 0, undefined], ctx); expect(warn.join()).toMatch(/do not lie in one plane/);
  });
});
describe('first yield', () => {
  it('Mcr above the yield moment is said with both numbers, in the message, the table and the report', async () => { const r = await member(S1, { Spans: [2], ...ends }), t = thinWalled(W)!, My = t.Iy / 0.15 * 235e6 / 1e3, Mcr = r.out('Mcr') as number; expect(Mcr).toBeGreaterThan(My); for (const x of [r.msg, r.foot, r.report]) { const q = /Mcr = ([\d.,]+) kN m exceeds the yield moment ([\d.,]+) kN m \(fy = 235/.exec(x.replace(/·/g, ' ')); expect(q, x).toBeTruthy(); near(+q![1].replace(',', ''), Mcr, 1e-3); near(+q![2].replace(',', ''), My, 1e-3); } expect((await member(S1, { Spans: [9], ...ends })).msg).toBe(''); });
  it('a stocky column, and a material without a strength', async () => { expect((await member(S1, { Spans: [1], Compression: 100 })).msg).toMatch(/Ncr = .* exceeds the axial force at first yield/); expect((await member(S1, { Spans: [2], ...ends }, 'fe.sec.thin', { ...STEEL, Strength: 0 })).msg).toBe(''); });
  it('Buckling Analysis notes both factors', () => { const r = runAnalysis(fm.buildModel([beam(v(), v(0, 0, 1), mat, W, { ...EB, id: 'col' })], [support(v(), 'fixed')], [pointLoad(v(0, 0, 1), v(0, 0, -1e5))]), { kind: 'buckling', modes: 1 }), n = r.notes.find(x => /Yielding comes first/.test(x))!; near(+/load factor of ([\d.]+)/.exec(n)![1], 355e6 * W.A / 1e5, 1e-3); near(+/first buckling factor is ([\d.]+)\. /.exec(n)![1], r.modes[0].value, 1e-3); });
});
describe('sections from tables', () => {
  const Cw = 1.25e12, k = { Spans: [8], ...ends };
  it('Generic Section asks for Cw, and with it gives the same as the shape itself', async () => {
    const t = thinWalled(W)!, gen = { A: t.A * 1e4, Iy: t.Iy * 1e8, Iz: t.Iz * 1e8, J: t.J * 1e8 }; expect((await member(gen, k, 'fe.sec.generic')).state).toBe('error'); near((await member({ ...gen, Cw: t.Cw * 1e18 }, k, 'fe.sec.generic')).out('Mcr') as number, (await member(S1, k)).out('Mcr') as number, 1e-6);
  });
  it('J and Cw typed at Thin-Walled Section: IPE 500 with the values of the profile tables', async () => { const I = { Shape: 4, Depth: 500, Width: 200, Thickness: 10.2, Flange: 16 }, a = await member(I, k), b = await member({ ...I, J: 89.3, Cw }, k), s = { ...thinWalled(sectionFromPlates('I', platesI(0.5, 0.2, 0.016, 0.2, 0.016, 0.0102)))!, J: 89.3e-8, Cw: 1.25e-6 }; near(b.out('Mcr') as number, uniformMcr(200e9, 76.923077e9, s, 8) / 1e3, 1e-4); expect(a.out('Mcr') as number).toBeLessThan((b.out('Mcr') as number) * 0.95); expect(() => typedConstants(W, -1)).toThrow(/positive/); });
});
describe('braces', () => {
  it('on the flange in tension: says how little it helps; on the compressed flange or against twist nothing', async () => { const b = { Spans: [8], ...ends, 'Brace Positions': [4] }, free = (await member(S1, { Spans: [8], ...ends })).out('Mcr') as number, low = await member(S1, { ...b, 'Brace Height': -1 }), gain = 100 * ((low.out('Mcr') as number) / free - 1); expect(gain).toBeLessThan(25); expect(low.msg).toMatch(/brace at 4 m holds the flange in tension, which helps little/); expect(low.msg).toMatch(new RegExp(`only ${gain.toFixed(0)} %`)); expect((await member(S1, { ...b, 'Brace Height': 1 })).msg).not.toMatch(/tension/); expect((await member(S1, { ...b, 'Brace Height': -1, 'Brace Type': 2 })).msg).not.toMatch(/tension/); });
  it('hogging turns the flanges around', async () => { const b = { Spans: [8], 'Start Moment': -100, 'End Moment': -100, 'Brace Positions': [4] }; expect((await member(S1, { ...b, 'Brace Height': 1 })).msg).toMatch(/helps little/); expect((await member(S1, { ...b, 'Brace Height': -1 })).msg).not.toMatch(/helps little/); });
});
describe('Member Buckling From Result puts the loads where the whole model puts them', () => {
  const I = sectionFromPlates('I', platesI(0.3, 0.15, 0.0107, 0.075, 0.0107, 0.0071)), C = sectionFromPlates('C', platesCold('C', 0.206, 0.083, 0, 0.006)), m0 = fm.material('E', 210e9, 0.3, 0, 0, 0), f = registry.get('fe.stab.result')!.solve as (i: unknown[], c: unknown) => any[];
  const go = (sec: fm.Section, x: V3, ref: V3, F: V3, lift: number, line: boolean) => { const at = (t: number) => mul(x, t), fix = x.z ? 'ux uy rz' : 'uy uz rx', m = fm.buildModel([0, 3].map(t => beam(at(t), at(t + 3), m0, sec, { ...EB, ref, id: 'B' })), [support(at(0), fix + (x.z ? ' uz' : ' ux')), support(at(6), fix)], [line ? lineLoad(mul(F, 1 / 6)) : pointLoad(at(3), F)]), warn: string[] = [], r = f([runAnalysis(m, { kind: 'static' }), 'B', 0, '', 'fork', 'fork', 'vertical', lift, [], 1, 0, 0, 0, 1, 1, false], { units: 'SI', warn: (t: string) => warn.push(t) }); return { a: r[0], b: solveTwistBuckling(m, { loadHeight: lift }).modes[0].value, warn: warn.join() }; };
  it('standing with unequal flanges, and a channel with its flanges up', () => { for (const line of [false, true]) for (const lift of [1, 0, -1]) { for (const s of [1, -1]) { const q = go(I, v(0, 0, 1), v(1, 0, 0), v(s * 1e4, 0, 0), lift, line); near(q.a, q.b, 1e-3, `I ${s} ${lift} ${line}`); } const c = go(C, v(1, 0, 0), v(0, -1, 0), v(0, 0, -1e4), lift, line); near(c.a, c.b, 1e-3, `C ${lift} ${line}`); expect(c.warn).not.toMatch(/shear center/); } expect(go(C, v(1, 0, 0), v(0, 0, 1), v(0, 0, -1e4), 0, true).warn).toMatch(/would also twist it before buckling/); });
});
describe('columns with shear deformation', () => {
  it('converge to Engesser’s load with an extra −N γ²/10 per unit length, which is up to some percent lower (theory manual 2.3)', () => {
    const EI = 2e6, L = 4, Pe = pi ** 2 * EI / L ** 2, G = 76.923077e9; for (const r of [0.05, 0.1, 0.25, 0.5]) { const kGA = Pe / r, sec = fm.secGeneric('c', 0.005, EI / 200e9, EI / 200e6, EI / 200e6, kGA / G, kGA / G), m = fm.material('m', 200e9, 0.3, 0, 0, 0, G), P = runAnalysis(fm.buildModel(beamChain(v(), v(0, 0, L), 64, m, sec, { shear: true, ref: v(1, 0, 0) }), [support(v(), 'ux uy uz rz rx'), support(v(0, 0, L), 'ux uy rz rx')], [pointLoad(v(0, 0, L), v(0, 0, -1))]), { kind: 'buckling', modes: 1, asDrawn: true }).modes[0].value;
      let x = Pe; for (let i = 0; i < 200; i++) x = Pe * (kGA - x / 5) / (Pe + kGA - x / 5); near(P, x, 2e-3, `Pe/kGA = ${r}`); const engesser = Pe / (1 + r); expect(P).toBeLessThan(engesser * 1.001); expect(P).toBeGreaterThan(engesser * 0.975); }
  });
});
