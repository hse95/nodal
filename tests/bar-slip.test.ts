/** Strain penetration of bars into a footing, and bars in layers. */
import { describe, expect, it } from 'vitest';
import '../src/components';
import { Engine, emptyProject, makeNode, registry } from '../src/core/graph';
import type { ProjectFile } from '../src/core/types';
import { v } from '../src/geom/vec';
import { beam, pointLoad, support } from '../src/fe/parts';
import { buildModel, material, secRect } from '../src/fe/model';
import type { BeamPart } from '../src/fe/model';
import { nearestNode } from '../src/fe/post';
import { rectFibers, strainPenetration } from '../src/fe/fiber';
import { runAnalysis } from '../src/fe/analysis';

describe('strain penetration', () => {
  it('is 0.022 fy db', () => expect(strainPenetration(474e6, 0.02)).toBeCloseTo(0.022 * 474 * 0.02, 12));
  it('turns the end of an elastic member by the end curvature times the slip length', () => {
    const E = 200e9, L = 2, P = 1000, Ls = 0.2, mat = material('S', E, 0.3, 0, 0, 0), sec = secRect(0.05, 0.1), fibers = rectFibers(-0.025, 0.025, -0.05, 0.05, 1, 20, 0), EI = E * fibers.reduce((s, f) => s + f[1] ** 2 * f[2], 0);
    const tip = (slip: [number, number] | undefined, start: boolean, nip: number) => {
      const fiber = { name: '', fibers, mats: [{ t: 'elastic' as const, E }], nip, slip }, m = buildModel([{ ...beam(v(), v(L, 0, 0), mat, sec), fiber }], [support(start ? v() : v(L, 0, 0))], [pointLoad(start ? v(L, 0, 0) : v(), v(0, 0, -P), v(), 'P')]), node = nearestNode(m, start ? v(L, 0, 0) : v());
      const r = runAnalysis(m, { kind: 'nl-static', nl: { geometry: 'linear', pattern: 'P', direction: 'z', node, protocol: [-0.01], step: 0.005 } }).nl!; return -r.disp![r.disp!.length - 1] / r.t[r.t.length - 1];
    };
    const exact = P * L ** 3 / (3 * EI), slip = P * L / EI * Ls * L;
    for (const n of [3, 4, 5]) { expect(tip(undefined, true, n) / exact).toBeCloseTo(1, 8); expect(tip([Ls, 0], true, n) / (exact + slip)).toBeCloseTo(1, 8); expect(tip([0, Ls], false, n) / (exact + slip)).toBeCloseTo(1, 8); expect(tip([0, Ls], true, n) / exact).toBeCloseTo(1, 8); }
  });
});

function graph(rc: Record<string, any>, units: 'SI' | 'US' = 'SI', size = 0): ProjectFile {
  const si = units === 'SI', d = (x: number) => (si ? x : x / 25.4), S = (x: number) => (si ? x : x / 6.8947572931783), F = (x: number) => (si ? x : x / 4.4482216152605), L = si ? 3 : 3 / 0.3048, p = emptyProject(); p.units = units;
  const nodes: Record<string, [string, Record<string, any>]> = {
    line: ['crv.line', { A: '0,0,0', B: `0,0,${L}` }], sec: ['fe.sec.rect', { Width: d(400), Depth: d(400) }], mat: ['fe.material.custom', { E: S(30000), Nu: 0.2, Density: 0, Strength: S(30) }], beam: ['fe.beam', { Size: size }],
    rc: ['fe.fiber.rc', { fy: S(420), Cover: d(40), 'Bar Diameter': d(20), 'Hoop Diameter': d(10), 'Hoop Spacing': d(100), 'Hoop fy': S(420), ...rc }], mk: ['fe.fiber.mk', { 'Axial Force': F(-500), Curvature: [si ? 0.1 : 0.1 * 0.3048] }],
  };
  for (const [k, [t, consts]] of Object.entries(nodes)) p.graph.nodes.push(makeNode(t, 0, 0, { id: k, consts } as any));
  const wire = (a: string, o: string, b: string, i: string) => p.graph.wires.push({ id: `${a}${b}`, from: a, out: registry.get(nodes[a][0])!.outputs.findIndex(x => x.name === o), to: b, inp: registry.get(nodes[b][0])!.inputs.findIndex(x => x.name === i) });
  wire('line', 'Line', 'beam', 'Curve'); wire('sec', 'Section', 'beam', 'Section'); wire('mat', 'Material', 'beam', 'Material'); wire('beam', 'Elements', 'rc', 'Elements'); wire('rc', 'Elements', 'mk', 'Elements'); return p;
}
async function run(p: ProjectFile) {
  const e = new Engine(); await e.run(p); const st = e.status('rc'), k = (id: string, n: string) => e.outputs(id)[registry.get(p.graph.nodes.find(q => q.id === id)!.type)!.outputs.findIndex(o => o.name === n)]?.allItems() ?? [];
  return { state: st.state, text: st.messages.join('; '), els: k('rc', 'Elements') as BeamPart[], info: k('rc', 'Info') as string[], M: k('mk', 'Moment') as number[] };
}
describe('RC Fibers', () => {
  it('adds the slip at the chosen ends of the member and nowhere between', async () => {
    const Ls = 0.022 * 420 * 0.02;
    const slips = async (Anchorage: number, size = 0) => (await run(graph({ Anchorage }, 'SI', size))).els.map(x => x.fiber!.slip ?? null);
    expect(await slips(0)).toEqual([null]); expect(await slips(1)).toEqual([[expect.closeTo(Ls, 10), 0]]); expect(await slips(3)).toEqual([[expect.closeTo(Ls, 10), expect.closeTo(Ls, 10)]]);
    const three = await slips(3, 1); expect(three.length).toBe(3); expect(three).toEqual([[expect.closeTo(Ls, 10), 0], null, [0, expect.closeTo(Ls, 10)]]); expect((await slips(2, 1))[2]).toEqual([0, expect.closeTo(Ls, 10)]);
    const us = await run(graph({ Anchorage: 1 }, 'US')); expect(us.els[0].fiber!.slip![0]).toBeCloseTo(Ls, 8); expect(us.info.join()).toContain('Strain penetration at the start of each member');
    expect((await run(graph({ Anchorage: 7 }))).text).toMatch(/Anchorage must be/);
  });
  it('puts a joint with the slip law at the chosen ends, and none between', async () => {
    const r = await run(graph({ Anchorage: 3, 'Slip Law': 1 }, 'SI', 1)), sy = (420 / 200000) * 420 * 20 / (8 * Math.sqrt(30)); expect(r.els.map(x => x.fiber!.joint?.ends ?? null)).toEqual([[true, false], null, [false, true]]); expect(r.els.every(x => !x.fiber!.slip)).toBe(true);
    expect(r.info.join()).toContain(`growing with the bar stress: ${Number(sy.toPrecision(5))} mm at yield`); const j = r.els[0].fiber!.joint!; expect(j.mats.map(q => q.t)).toEqual(['concrete', 'slip']); expect(j.fibers.length).toBe(r.els[0].fiber!.fibers.length);
    const us = (await run(graph({ Anchorage: 1, 'Slip Law': 1 }, 'US'))).els[0].fiber!.joint!.mats[1]; expect(us.t === 'slip' && us.y * 25.4).toBeCloseTo(sy, 6);
    expect((await run(graph({ Anchorage: 1, 'Slip Law': 4 }))).text).toMatch(/Slip Law must be/); expect((await run(graph({ 'Slip Law': 1 }))).els[0].fiber!.joint).toBeUndefined();
  });
  it('gives the same section from rows of bars and from layers', async () => {
    const a = await run(graph({ Top: 3, Bottom: 3, Side: 1 })), none = { Top: 0, Bottom: 0, Side: 0 }, b = await run(graph({ ...none, Layers: ['55, 3, 20', '200, 2, 20', '345, 3, 20, 420'] })), us = await run(graph({ ...none, Layers: [55, 200, 345].map((z, i) => `${z / 25.4}, ${i === 1 ? 2 : 3}, ${20 / 25.4}`) }, 'US'));
    expect(b.els[0].fiber!.fibers.length).toBe(a.els[0].fiber!.fibers.length); const top = (x: number[]) => Math.max(...x.map(Math.abs)); expect(top(b.M) / top(a.M)).toBeCloseTo(1, 9); expect(top(us.M) * 1.3558179483314 / top(a.M)).toBeCloseTo(1, 5);
    const mixed = await run(graph({ Layers: ['290, 2, 25, 500'] })); expect(mixed.els[0].fiber!.mats.length).toBe(4); expect(top(mixed.M)).toBeGreaterThan(1.1 * top(a.M));
    expect((await run(graph({ Layers: ['20, 2, 25'] }))).text).toMatch(/outside the hoops/); expect((await run(graph({ Layers: ['120, 2'] }))).text).toMatch(/does not have them/);
  });
});
