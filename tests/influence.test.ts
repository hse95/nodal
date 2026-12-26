import { describe, it, expect } from 'vitest';
import { influenceLine, parseResponse, influenceAreas, SECTION_FORCES } from '../src/fe/influence';
import { runAnalysis } from '../src/fe/analysis';
import { buildModel, secRect, material, ElementPart, SupportPart, LoadPart, BeamPart, FEModel } from '../src/fe/model';
import { beam, support, pointLoad, spring } from '../src/fe/parts';
import { memberForces, nearestNode } from '../src/fe/post';
import { V3, v, lerp, dist, planeFromAxes } from '../src/geom/vec';

const mat = material('Steel', 210e9, 0.3, 7850, 355e6, 1.2e-5), sec = secRect(0.2, 0.4), dir = v(0.2, -0.3, -0.9), D = Math.hypot(0.2, 0.3, 0.9);
/** The same member written as elements between the given fractions. */
const split = (m: BeamPart, ts: number[]): BeamPart[] => { const t = [...new Set([0, ...ts, 1])].sort((a, b) => a - b); return t.slice(1).map((b, i) => beam(lerp(m.a, m.b, t[i]), lerp(m.a, m.b, b), m.mat, m.sec, { id: m.id, type: m.type, shear: m.shear, angle: m.angle, rel: [...(i === 0 ? m.rel.slice(0, 6) : Array(6).fill(false)), ...(i === t.length - 2 ? m.rel.slice(6) : Array(6).fill(false))] })); };

/**
 * A space frame with everything that could go wrong: shear deformation, a rotated section, an internal hinge, a spring
 * support, a support in rotated axes, a settled support, columns, a brace and members drawn against the direction of travel.
 */
const members: BeamPart[] = [
  beam(v(0, 0, 4), v(5, 0, 4), mat, sec, { id: 'deck', shear: true }),
  beam(v(11, 1, 4.5), v(5, 0, 4), mat, sec, { id: 'deck', angle: 0.4, relStart: 'ry' }),          // drawn backwards, hinge at its start
  beam(v(11, 1, 4.5), v(16, 1, 4.5), mat, sec, { id: 'deck' }),
  beam(v(5, 0, 0), v(5, 0, 4), mat, sec, { id: 'col' }), beam(v(11, 1, 0), v(11, 1, 4.5), mat, sec, { id: 'col', shear: true }),
  beam(v(5, 0, 0), v(11, 1, 4.5), mat, sec, { id: 'brace', type: 'truss' }),
];
const sups: SupportPart[] = [
  support(v(0, 0, 4), parse('ux uy uz rx')), support(v(5, 0, 0), parse('fixed'), { disp: [0, 0, -0.01, 0, 0, 0] }), support(v(11, 1, 0), parse('ux uy uz')),
  support(v(16, 1, 4.5), parse('uz rx'), { axes: planeFromAxes(v(), v(0.9, 0.2, 0.3), v(0, 1, 0)), spring: [0, 4e6, 0, 0, 0, 0] }),
];
function parse(s: string): boolean[] { return s === 'fixed' ? Array(6).fill(true) : ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'].map(k => s.includes(k)); }
const extra: ElementPart[] = [spring(v(16, 1, 4.5), v(16, 3, 4.5), [1e6, 1e6, 1e6, 0, 0, 0])], extraSup = support(v(16, 3, 4.5), Array(6).fill(true));
const model = (els: ElementPart[], loads: LoadPart[], settle: boolean): FEModel => buildModel(els, [...sups.map(s => (settle ? s : { ...s, disp: null })), extraSup], loads, 1e-6);

/** Position at a distance along the deck: which member, at which fraction of it. */
const deck = [{ m: 0, flip: false }, { m: 1, flip: true }, { m: 2, flip: false }], Ls = deck.map(x => dist(members[x.m].a, members[x.m].b));
const place = (s: number): { m: number; t: number; p: V3 } => { let i = 0; while (i < 2 && s > Ls[i]) { s -= Ls[i]; i++; } const t = deck[i].flip ? 1 - s / Ls[i] : s / Ls[i], M = members[deck[i].m]; return { m: deck[i].m, t, p: lerp(M.a, M.b, t) }; };

describe('influence lines', () => {
  it('every response of a space frame equals an ordinary solution with the load at that position', () => {
    const at = { m: 1, t: 0.35 }, P = lerp(members[1].a, members[1].b, 0.35), base = model(members, [], true), column = lerp(members[4].a, members[4].b, 0.5);
    const cases: { response: string; at: V3; read: (r: any, m: FEModel) => number }[] = [
      ...SECTION_FORCES.map((name, k) => ({ response: name, at: P, read: (r: any, m: FEModel) => { const e = m.beams.findIndex(b => dist(node(m, b.n[1]), P) < 1e-6 && b.id === 'deck' ); return memberForces(m, r.cases[0], e, dist(node(m, m.beams[e].n[0]), P))[k]; } })),
      { response: 'My', at: column, read: (r, m) => { const e = m.beams.findIndex(b => dist(node(m, b.n[0]), column) < 1e-6); return memberForces(m, r.cases[0], e, 0)[4]; } },
      ...['x', 'y', 'z', 'mx', 'my', 'mz'].map((k, i) => ({ response: `reaction ${k}`, at: v(5, 0, 0), read: (r: any, m: FEModel) => r.cases[0].reactions[6 * nearestNode(m, v(5, 0, 0)) + i] })),
      ...['x', 'y', 'z'].map((k, i) => ({ response: `reaction ${k}`, at: v(16, 1, 4.5), read: (r: any, m: FEModel) => r.cases[0].reactions[6 * nearestNode(m, v(16, 1, 4.5)) + i] })),
      ...['ux', 'uy', 'uz', 'rx', 'ry', 'rz'].map((k, i) => ({ response: k, at: P, read: (r: any, m: FEModel) => r.cases[0].u[6 * nearestNode(m, P) + i] })),
      { response: 'N', at: lerp(members[5].a, members[5].b, 0.5), read: (r, m) => memberForces(m, r.cases[0], m.beams.findIndex(b => b.id === 'brace'), 0)[0] },
    ];
    // Positions away from the section itself, where the force jumps; the two sides of the jump are checked below.
    const positions = [0, 0.7, 3.1, 5, 6.2, 8.4, Ls[0] + Ls[1], 12.5, Ls[0] + Ls[1] + Ls[2]];
    for (const c of cases) {
      const line = influenceLine(base, { response: c.response, at: c.at, ids: ['deck'], dir, positions: 160 });
      expect(line.length).toBeCloseTo(Ls[0] + Ls[1] + Ls[2], 9);
      const peak = Math.max(...line.value.map(Math.abs)); expect(peak).toBeGreaterThan(0);
      for (const target of positions) {
        const i = line.s.reduce((b, s, j) => (Math.abs(s - target) < Math.abs(line.s[b] - target) ? j : b), 0), w = place(line.s[i]);
        const els = members.flatMap((m, k) => split(m, [...(k === w.m && w.t > 1e-9 && w.t < 1 - 1e-9 ? [w.t] : []), ...(k === at.m ? [at.t] : []), ...(k === 4 ? [0.5] : [])]));
        const m = model([...els, ...extra], [pointLoad(w.p, v(dir.x / D * 1000, dir.y / D * 1000, dir.z / D * 1000))], false), r = runAnalysis(m, { kind: 'static' });
        // `extra` is part of both structures.
        const full = influenceLine(model([...members, ...extra], [], true), { response: c.response, at: c.at, ids: ['deck'], dir, positions: 160 }), pk = Math.max(...full.value.map(Math.abs));
        expect(Math.abs(full.value[i] - c.read(r, m) / 1000) / pk, `${c.response} at s = ${line.s[i].toFixed(2)}`).toBeLessThan(1e-7);
      }
    }
  }, 60000);
  it('a force jumps by the load at the section, and only there; signs follow the direction of travel', () => {
    const m = buildModel([beam(v(0, 0, 0), v(10, 0, 0), mat, sec, { id: 'a' })], [support(v(0, 0, 0), parse('ux uy uz rx')), support(v(10, 0, 0), parse('uy uz'))], []);
    const l = influenceLine(m, { response: 'shear', at: v(4, 0, 0) }), j = l.s.map((s, i) => i).filter(i => i > 0 && l.s[i] === l.s[i - 1]);
    expect(j).toHaveLength(1); expect(l.s[j[0]]).toBeCloseTo(4, 9); expect(l.value[j[0] - 1]).toBeCloseTo(0.4, 7); expect(l.value[j[0]]).toBeCloseTo(-0.6, 7);
    // The same beam drawn from right to left: x runs the other way, so the shear changes sign; the moment does not.
    const b = buildModel([beam(v(10, 0, 0), v(0, 0, 0), mat, sec, { id: 'a' })], [support(v(0, 0, 0), parse('ux uy uz rx')), support(v(10, 0, 0), parse('uy uz'))], []), lb = influenceLine(b, { response: 'shear', at: v(4, 0, 0) });
    expect(Math.max(...l.value.map((x, i) => Math.abs(x + lb.value[i])))).toBeLessThan(1e-7);
    const mb = influenceLine(b, { response: 'moment', at: v(4, 0, 0) }); expect(Math.max(...mb.value)).toBeCloseTo(2.4, 7);
  });
  it('at the ends of the path the section is inside the beam: the support shear of a cantilever is 1 for every load', () => {
    const m = buildModel([beam(v(0, 0, 0), v(3, 0, 0), mat, sec)], [support(v(0, 0, 0), parse('fixed'))], []);
    const s = influenceLine(m, { response: 'shear', at: v(0, 0, 0) }); expect(s.value[0]).toBeCloseTo(0, 7); expect(s.value.slice(1).every(x => Math.abs(x + 1) < 1e-7)).toBe(true);
    const M = influenceLine(m, { response: 'moment', at: v(0, 0, 0) }); expect(M.value[M.value.length - 1]).toBeCloseTo(-3, 6);
    const right = buildModel([beam(v(0, 0, 0), v(3, 0, 0), mat, sec)], [support(v(3, 0, 0), parse('fixed'))], []), r = influenceLine(right, { response: 'shear', at: v(3, 0, 0) });
    expect(r.value[r.value.length - 1]).toBeCloseTo(0, 7); expect(r.value[0]).toBeCloseTo(1, 7); expect(r.value[r.value.length - 2]).toBeCloseTo(1, 7);
  });
  it('areas are the response to a uniform load', () => {
    const m = buildModel([beam(v(0, 0, 0), v(8, 0, 0), mat, sec)], [support(v(0, 0, 0), parse('ux uy uz rx')), support(v(8, 0, 0), parse('uy uz'))], []);
    const l = influenceLine(m, { response: 'My', at: v(4, 0, 0) }), a = influenceAreas(l.s, l.value); expect(a.positive).toBeCloseTo(8, 6); expect(a.negative).toBeCloseTo(0, 7);
    const q = influenceLine(m, { response: 'Vz', at: v(2, 0, 0) }), b = influenceAreas(q.s, q.value); expect(b.positive).toBeCloseTo(0.25 * 2 / 2, 6); expect(b.negative).toBeCloseTo(-0.75 * 6 / 2, 6);
  });
  it('a support in rotated axes: static and second-order analysis keep the structure in equilibrium', () => {
    const c = Math.SQRT1_2, m = buildModel([beam(v(0, 0, 0), v(2, 0, 0), mat, sec), beam(v(2, 0, 0), v(4, 0, 0), mat, sec)], [support(v(0, 0, 0), parse('ux uy uz rx')), support(v(4, 0, 0), parse('uy uz'), { axes: planeFromAxes(v(), v(c, 0, c), v(0, 1, 0)) })], [pointLoad(v(2, 0, 0), v(0, 0, -10))]);
    for (const kind of ['static', 'second-order'] as const) {
      const r = runAnalysis(m, { kind }), n = nearestNode(m, v(4, 0, 0)), R = r.cases[0].reactions;
      expect(R[6 * n + 2], kind).toBeCloseTo(5, 3); expect(R[6 * n], kind).toBeCloseTo(-5, 3); expect(R[0], kind).toBeCloseTo(5, 3); expect(memberForces(m, r.cases[0], 1, 1)[0], kind).toBeCloseTo(-5, 3);
      expect(r.cases[0].equilibrium.relError, kind).toBeLessThan(1e-6);
    }
  });
  it('says what is wrong in plain words', () => {
    const frame = model([...members, ...extra], [], false), go = (o: any) => () => influenceLine(frame, { response: 'moment', at: v(2, 0, 4), ids: ['deck'], ...o });
    expect(go({ ids: [] })).toThrow(/branches at/); expect(go({ ids: ['slab'] })).toThrow(/No line element has the ID "slab".*"deck"/); expect(go({ ids: ['col'] })).toThrow(/2 separate parts/);
    expect(go({ at: v(2, 5, 4) })).toThrow(/There is no frame member at/); expect(go({ response: 'reaction', at: v(2, 0, 4) })).toThrow(/There is no support at/); expect(go({ response: 'reaction mx', at: v(11, 1, 0) })).toThrow(/does not restrain/);
    expect(() => parseResponse('force')).toThrow(/Response "force" is not known/); expect(parseResponse('Shear Force')).toEqual({ kind: 'section', k: 2 }); expect(parseResponse('Reaction FX')).toEqual({ kind: 'reaction', k: 0 });
    const free = buildModel([beam(v(0, 0, 0), v(4, 0, 0), mat, sec)], [support(v(0, 0, 0), parse('uz'))], []); expect(() => influenceLine(free, { response: 'moment', at: v(2, 0, 0) })).toThrow(/mechanism|move|unstable/i);
  });
});
const node = (m: FEModel, i: number): V3 => v(m.nodes[3 * i], m.nodes[3 * i + 1], m.nodes[3 * i + 2]);
