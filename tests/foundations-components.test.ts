/** Soil springs against closed forms, the design of all supports against the engines, and the eccentric groups behind Bolt Group and Weld Group. */
import { describe, it, expect } from 'vitest';
import '../src/components';
import { Engine, registry } from '../src/core/graph';
import { GB } from '../src/examples';
import { TEMPLATES } from '../src/templates';
import { boltGroup, BoltGroupInput, weldGroup, WeldGroupInput } from '../src/design/conn-groups';
import { readBolt } from '../src/design/conn-bolts';
import { pattern } from '../src/design/conn-welds';

const near = (x: number, y: number, tol: number, what = '') => expect(Math.abs(x / y - 1), `${what} ${x} and ${y}`).toBeLessThan(tol);
const strip = async (o: { L: number; x: number; P: number; b: number; h: number; ks: number; oneWay?: boolean; units?: 'SI' | 'US'; size?: number; at?: number }) => {
  const g = new GB('t', '', o.units ?? 'SI'); g.n('l1', 'crv.line', 0, 0, { consts: { A: '0, 0, 0', B: `${o.x}, 0, 0` } }); g.n('l2', 'crv.line', 0, 1, { consts: { A: `${o.x}, 0, 0`, B: `${o.L}, 0, 0` } }); g.n('sec', 'fe.sec.rect', 0, 2, { consts: { Width: o.b, Depth: o.h } }); g.n('mat', 'fe.material', 0, 3, { state: { index: 3 } }); g.n('beam', 'fe.beam', 1, 0, { consts: { Size: o.size ?? o.L / 40 } }); g.w('l1', 'beam', 'Curve').w('l2', 'beam', 'Curve').w('sec', 'beam', 'Section').w('mat', 'beam', 'Material');
  g.n('soil', 'found.springs', 2, 0, { consts: { Modulus: o.ks, Width: o.b, 'One Way': o.oneWay ?? true } }); g.w('beam', 'soil', 'Elements'); g.n('load', 'fe.load.point', 2, 2, { consts: { Point: `${o.at ?? o.x}, 0, 0`, Force: `0, 0, ${-o.P}` } }); g.n('m', 'fe.assemble', 3, 0); g.w('soil', 'm', 'Elements').w('soil', 'm', 'Supports', 'Supports').w('load', 'm', 'Loads'); g.n('s', 'fe.static', 4, 0); g.w('m', 's', 'Model'); g.n('q', 'found.pressure', 5, 0); g.w('s', 'q', 'Result').w('soil', 'q', 'Soil', 'Soil'); g.n('env', 'fe.res.envelope', 5, 2); g.w('s', 'env', 'Result');
  const e = new Engine(); await e.run(g.p); for (const k of Object.keys(g.ids)) expect(e.status(g.ids[k]).state, `${k}: ${e.status(g.ids[k]).messages.join()}`).not.toBe('error'); const v = (k: string, n: string) => e.outputs(g.ids[k])[registry.get(g.p.graph.nodes.find(x => x.id === g.ids[k])!.type)!.outputs.findIndex(p => p.name === n)]; return { v, n: (k: string, p: string) => v(k, p).first() as number, e, g };
};

describe('soil springs', () => {
  it('a beam of finite length with a load at the end: the closed form of Hetényi, and more settlement once the far end may lift', async () => {
    // Load at one end: y(0) = 2Pλ/k (Sh Ch − Si Co)/(Sh² − Si²); long beam M at π/(4λ) is 0.3224 P/λ.
    const E = 33e9, b = 1, h = 0.4, L = 3, P = 200, ks = 30e6, EI = E * b * h ** 3 / 12, a = (ks * b / (4 * EI)) ** 0.25, x = a * L, y = 2 * P * 1e3 * a / (ks * b) * (Math.sinh(x) * Math.cosh(x) - Math.sin(x) * Math.cos(x)) / (Math.sinh(x) ** 2 - Math.sin(x) ** 2);
    const r = await strip({ L, x: L / 2, at: L, P, b: 1000, h: 400, ks: 30000, oneWay: false }); expect(r.e.status(r.g.ids.q).messages.join()).toMatch(/pulls/); near(r.n('q', 'Settlement') / 1000, y, 2e-3); const q = (await strip({ L, x: L / 2, at: L, P, b: 1000, h: 400, ks: 30000 })); expect(q.n('q', 'Contact')).toBeLessThan(1); expect(q.n('q', 'Settlement')).toBeGreaterThan(r.n('q', 'Settlement')); });
  it('load in the middle of a short strip: pressure, settlement and moment', async () => {
    const E = 33e9, L = 6, P = 600e3, k = 20e6, EI = E * 0.5 ** 3 / 12, a = (k / (4 * EI)) ** 0.25, x = a * L, d = Math.sinh(x) + Math.sin(x), y = P * a / (2 * k) * (Math.cosh(x) + Math.cos(x) + 2) / d, M = P / (4 * a) * (Math.cosh(x) - Math.cos(x)) / d, r = await strip({ L, x: 3, P: 600, b: 1000, h: 500, ks: 20000 });
    near(r.n('q', 'Largest'), y * k / 1e3, 1e-3); near(Math.max(...(r.v('env', 'Highest').allItems() as number[]).map(Math.abs), ...(r.v('env', 'Lowest').allItems() as number[]).map(Math.abs)), M / 1e3, 4e-3); expect(r.n('q', 'Contact')).toBe(1);
  });
  it('the same strip in feet and kips gives the same settlement', async () => { const a = await strip({ L: 3, x: 1.5, P: 300, b: 900, h: 400, ks: 15000 }), b = await strip({ L: 3 / 0.3048, x: 1.5 / 0.3048, P: 300 / 4.4482216152605, b: 900 / 25.4, h: 400 / 25.4, ks: 15000 / 157.087463846246, units: 'US' }); near(b.n('q', 'Settlement') * 25.4, a.n('q', 'Settlement'), 1e-6); });
  it('the soil does not pull: a stiff strip under an eccentric load lifts off as the triangle of pressure says', async () => { const L = 4, e = 1.2, P = 100, r = await strip({ L, x: L / 2 + e, P, b: 1000, h: 3000, ks: 5000, size: 0.05 }), c = 3 * (L / 2 - e); near(r.n('q', 'Largest'), 2 * P / c, 0.02); near(r.n('q', 'Contact') * L, c, 0.03); });
  it('a mat under an even load has an even pressure, and the horizontal springs hold it in place', async () => {
    const g = new GB('t', ''); g.n('p', 'srf.4pt', 0, 0, { consts: { A: '0, 0, 0', B: '6, 0, 0', C: '6, 4, 0', D: '0, 4, 0' } }); g.n('sh', 'fe.shell', 1, 0, { consts: { Thickness: 300, Size: 1 } }); g.w('p', 'sh', 'Geometry'); g.n('soil', 'found.springs', 2, 0, { consts: { Modulus: 15000 } }); g.w('sh', 'soil', 'Elements'); g.n('q', 'fe.load.area', 1, 2, { consts: {} }); g.n('m', 'fe.assemble', 3, 0); g.w('soil', 'm', 'Elements').w('soil', 'm', 'Supports', 'Supports').w('q', 'm', 'Loads'); g.n('s', 'fe.static', 4, 0); g.w('m', 's', 'Model'); g.n('sp', 'found.pressure', 5, 0); g.w('s', 'sp', 'Result').w('soil', 'sp', 'Soil', 'Soil');
    const e = new Engine(); await e.run(g.p); expect(e.status(g.ids.sp).state, Object.values(g.ids).map(i => e.status(i).messages.join()).join('|')).toBe('ok'); const q = e.outputs(g.ids.sp)[1].allItems() as number[], area = e.outputs(g.ids.soil)[3].first() as number; near(area, 24, 1e-9); near(Math.max(...q), Math.min(...q), 1e-3); expect(q[0]).toBeGreaterThan(0);
  });
});

describe('Design All Supports', () => {
  const frame = () => TEMPLATES.find(t => t.id === 'found-frame')!.build().project;
  it('sizes a footing for every support over all combinations; the numbers are those of Spread Footing with the forces of Design Forces', async () => {
    const p = frame(), e = new Engine(); await e.run(p); const id = (t: string) => p.graph.nodes.find(n => n.type === t)!.id, out = e.outputs(id('found.supports')), def = registry.get('found.supports')!, at = (n: string) => out[def.outputs.findIndex(q => q.name === n)], S = at('Sizes').allItems() as { x: number; y: number; z: number }[]; expect(S.length).toBe(2); expect(S[0]).toEqual(S[1]); expect(at('OK').first()).toBe(true); const ratio = at('Ratio').first() as number; expect(ratio).toBeGreaterThan(0.85); expect(ratio).toBeLessThanOrEqual(1);
    near(at('Volume').first() as number, 2 * S[0].x * S[0].y * S[0].z, 1e-6); const F = e.outputs(id('conn.demand')), names = F[6].allItems() as string[], sv = names.map(n => (/1\.4|1\.2|0\.9|1\.6/.test(n) ? 1 : 0)), g = new GB('t', ''), pick = (i: number) => F[i].allItems() as number[]; expect(sv.filter(x => x).length).toBeGreaterThan(3);
    g.n('f', 'found.footing', 0, 0, { consts: { P: pick(0), Vx: pick(1), Vy: pick(2), Mx: pick(3), My: pick(4), Kind: sv, 'Weight Factor': names.map((n, i) => (/0\.9/.test(n) ? 0.9 : /0\.6D/.test(n) ? 0.6 : sv[i] ? 1.2 : 1)), Cases: names, Bearing: 150, L: S[0].x, B: S[0].y, Thickness: S[0].z * 1000 } as any }); const q = new Engine(); await q.run(g.p); near(q.outputs(g.ids.f)[0].first() as number, ratio, 1e-6, q.status(g.ids.f).messages.join());
  });
  it('asks which combinations are which, and refuses names that do not exist', async () => { for (const [consts, re] of [[{}, /Say which combinations are service/], [{ Service: ['1.4*'], Strength: ['1.4*'] }, /as service and as strength/], [{ Service: ['Q9'], Strength: ['1.4*'] }, /No case or combination is called "Q9"/]] as [any, RegExp][]) { const p = frame(), n = p.graph.nodes.find(q => q.type === 'found.supports')!; p.graph.wires = p.graph.wires.filter(w => w.to !== n.id || w.inp === 0); Object.assign(n.consts, consts); const e = new Engine(); await e.run(p); expect(e.status(n.id).messages.join()).toMatch(re); } });
  it('base plates for the same frame, with a column shape', async () => {
    const p = frame(), n = p.graph.nodes.find(q => q.type === 'found.supports')!; Object.assign(n.consts, { What: 1, N: 600, B: 450, Plate: 50, 'Anchor Edge': 60 }); const g = new GB('t', ''); g.n('c', 'fe.sec.aisc', 0, 0, { consts: { Name: 'W14X90' } }); p.graph.nodes.push(g.p.graph.nodes[0]); p.graph.wires.push({ id: 'zz', from: g.ids.c, out: 0, to: n.id, inp: registry.get('found.supports')!.inputs.findIndex(q => q.name === 'Column') });
    const e = new Engine(); await e.run(p); expect(e.status(n.id).state, e.status(n.id).messages.join()).not.toBe('error'); const t = e.outputs(n.id)[2].first() as any; expect(t.rows.length).toBe(2); expect(t.rows.flat().join()).not.toMatch(/NaN|undefined/); expect((e.outputs(n.id)[3].allItems() as any[])[0].calc.figure ?? (e.outputs(n.id)[3].allItems() as any[])[0].figure).toBeTruthy();
  });
});

describe('bolt and weld groups', () => {
  const b = readBolt('3/4 in A325-N'), A = Math.PI / 4 * 0.5625, base: BoltGroupInput = { bolt: b, pts: [0, 3, 6, 9].map(y => ({ x: 0, y })), holes: 'STD', slot: 'x', planes: 1, load: { Px: 0, Py: -50, M: 0 }, T: 0, Mx: 0, My: 0, elastic: false, deform: true, plies: [], ex: null, ey: null, mu: 0, hf: 1, pry: null, method: 'LRFD', edition: '22' as any }, get = (o: BoltGroupInput, n: RegExp) => boltGroup(o).limits.find(l => n.test(l.name))!;
  it('four bolts by hand: shear, tension, both, slip, tearout at the edge, and ASD', () => {
    near(get(base, /shear$/).strength, 4 * 0.75 * 54 * A, 1e-9); near(get({ ...base, method: 'ASD' }, /shear$/).strength, 4 * 54 * A / 2, 1e-9); near(get({ ...base, planes: 2 }, /shear$/).strength, 8 * 0.75 * 54 * A, 1e-9);
    const t = get({ ...base, T: 60 }, /tension/), v = 50 / 4 / A, F = Math.min(90, 1.3 * 90 - 90 / (0.75 * 54) * v); near(t.demand, 15, 1e-9); near(t.strength, 0.75 * F * A, 1e-9); const m = get({ ...base, load: { Px: 0, Py: 0, M: 0 }, Mx: 90 }, /tension/); near(m.demand, 90 * 4.5 / 45, 1e-9);
    near(get({ ...base, mu: 0.3 }, /^Slip/).strength, 0.3 * 1.13 * 28 * 4, 1e-9);
    // Plate 3/8 in, Fu = 58 ksi, edge 1.5 in, load along the line: at the edge lc = 1.5 − 13/32, between the bolts 2dtFu limits.
    const e = get({ ...base, plies: [{ t: 0.375, Fu: 58 }], ex: 1.5, ey: 1.5 }, /tearout/), rn = 54 * A, one = (lc: number) => Math.min(rn, 2.4 * 0.75 * 0.375 * 58, 1.2 * lc * 0.375 * 58); near(e.strength, 0.75 * (one(1.5 - 13 / 32) + 3 * one(3 - 13 / 16)), 1e-9);
    expect(boltGroup({ ...base, holes: 'OVS' }).fails.join()).toMatch(/slip-critical/); expect(boltGroup({ ...base, pts: [0, 1.5].map(y => ({ x: 0, y })) }).fails.join()).toMatch(/2⅔/);
  });
  it('a line of weld by hand: along its length, across it, and with a moment out of the plane', () => {
    const w: WeldGroupInput = { segs: pattern(0, 10, 0), w: 0.25, FEXX: 70, load: { Px: 0, Py: -30, M: 0 }, T: 0, Mx: 0, My: 0, elastic: false, t1: 0, Fu1: 58, t2: 0, Fu2: 58, sides: 1, endLoaded: false, method: 'LRFD' }, r = 0.75 * 0.6 * 70 * 0.25 * Math.SQRT1_2; near(weldGroup(w).limits[0].strength, 10 * r, 1e-3); near(weldGroup({ ...w, load: { Px: 30, Py: 0, M: 0 } }).limits[0].strength, 15 * r, 1e-3); near(weldGroup({ ...w, load: { Px: 0, Py: 0, M: 0 }, Mx: 20 }).limits[0].demand, 20 / (100 / 6), 1e-9); near(weldGroup({ ...w, t1: 0.25, sides: 2 }).limits.find(l => /connected/.test(l.name))!.demand, 2 * 3, 1e-3);
  });
});
