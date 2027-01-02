/** Design Forces: which ends count when an ID belongs to several members or pieces. The cases come from the review before 0.26.0. */
import { describe, it, expect } from 'vitest';
import '../src/components';
import { GB } from '../src/examples';
import { Engine } from '../src/core/graph';
type N = [number, number, number];
const p = (q: N) => q.join(', ');
async function forces(lines: [N, N][], fixed: N[], w: string, opt: { units?: 'SI' | 'US'; pin?: boolean; consts?: Record<string, unknown>; shape?: string; more?: [N, N][]; says?: boolean; arc?: boolean; wall?: 'across' | 'along'; slab?: boolean } = {}) {
  const g = new GB('t', '', opt.units ?? 'SI'); g.n('sec', 'fe.sec.aisc', 0, 0, { consts: { Name: opt.shape ?? 'W18X50' } }); g.n('bm', 'fe.beam', 1, 0, { consts: { ID: 'beams' } }); g.n('m', 'fe.assemble', 2, 0); g.w('sec', 'bm', 'Section').w('bm', 'm', 'Elements');
  lines.forEach(([a, b], i) => { g.n('l' + i, 'crv.line', 0, i, { consts: { A: p(a), B: p(b) } }); g.w('l' + i, 'bm', 'Curve'); });
  if (opt.wall) { const w = opt.wall === 'across' ? ['6, -1, 4', '6, 1, 4', '6, 1, 0', '6, -1, 0'] : ['0, 0, 4', '12, 0, 4', '12, 3, 4', '0, 3, 4']; g.n('sf', 'srf.4pt', 0, 40, { consts: { A: w[0], B: w[1], C: w[2], D: w[3] } }); g.n('wa', 'fe.shell', 1, 40, { consts: { Thickness: 200, Size: 1 } }); g.w('sf', 'wa', 'Geometry').w('wa', 'm', 'Elements'); }
  if (opt.slab) [['0, -2, 4', '18, -2, 4', '18, 2, 4', '0, 2, 4'], ['5, 0, 0', '7, 0, 0', '7, 0, 4', '5, 0, 4']].forEach((w, i) => { g.n('sf' + i, 'srf.4pt', 0, 50 + i, { consts: { A: w[0], B: w[1], C: w[2], D: w[3] } }); g.n('sh' + i, 'fe.shell', 1, 50 + i, { consts: { Thickness: 120, Size: 1 } }); g.w('sf' + i, 'sh' + i, 'Geometry').w('sh' + i, 'm', 'Elements'); });
  if (opt.arc) { g.n('arc', 'crv.arc3', 0, 30, { consts: { A: '0, 0, 0', B: '5, 0, 2', C: '10, 0, 0' } }); g.w('arc', 'bm', 'Curve'); }
  if (opt.more) { g.n('co', 'fe.beam', 1, 9, { consts: { ID: 'columns' } }); g.w('sec', 'co', 'Section').w('co', 'm', 'Elements'); opt.more.forEach(([a, b], i) => { g.n('c' + i, 'crv.line', 0, 20 + i, { consts: { A: p(a), B: p(b) } }); g.w('c' + i, 'co', 'Curve'); }); }
  fixed.forEach((q, i) => { g.n('s' + i, 'fe.support', 1, i, { consts: { Point: p(q), Conditions: opt.pin ? (i ? 'uy uz' : 'ux uy uz rx') : 'fixed' } }); g.w('s' + i, 'm', 'Supports'); });
  g.n('q', 'fe.load.line', 1, 5, { consts: { Load: w, IDs: ['beams'] } }); g.w('q', 'm', 'Loads'); g.n('st', 'fe.static', 3, 0); g.w('m', 'st', 'Model'); g.n('d', 'conn.demand', 4, 0, { consts: { Member: 'beams', ...opt.consts } }); g.w('st', 'd', 'Result');
  const e = new Engine(); await e.run(g.p); const o = e.outputs(g.ids.d), st = e.status(g.ids.d); if (!opt.says) expect(st.messages.join()).toBe('');
  return { V: o[2]?.allItems() as number[], M: o[3]?.allItems() as number[], names: o[6]?.allItems() as string[], at: o[7]?.allItems() as { x: number }[], st };
}
const max = (a: number[]) => Math.max(...a.map(Math.abs));
describe('Design Forces', () => {
  it('three fixed beams with one ID: the longest one counts', async () => {
    const L = [10, 30, 12], ls = L.map((l, i): [N, N] => [[0, 20 * i, 0], [l, 20 * i, 0]]), r = await forces(ls, ls.flat(), '0, 0, -2', { units: 'US' });
    expect(r.V.length).toBe(6); expect(max(r.V)).toBeCloseTo(30, 3); expect(max(r.M)).toBeCloseTo(150, 2); expect(r.names[2]).toMatch(/no\. 1, start/);
    const one = await forces(ls, ls.flat(), '0, 0, -2', { units: 'US', consts: { Number: 2, End: 1 } }); expect(one.V.length).toBe(1); expect(max(one.V)).toBeCloseTo(12, 3); expect(one.at[0].x).toBeCloseTo(12, 6);
  });
  it('one beam from two lines drawn toward its middle: both supports, with the signs of one beam', async () => {
    const r = await forces([[[0, 0, 0], [5, 0, 0]], [[10, 0, 0], [5, 0, 0]]], [[0, 0, 0], [10, 0, 0]], '0, 0, -20', { pin: true }), s = await forces([[[0, 0, 0], [10, 0, 0]]], [[0, 0, 0], [10, 0, 0]], '0, 0, -20', { pin: true });
    expect(r.V.length).toBe(2); expect(r.at.map(q => q.x)).toEqual([0, 10]); r.V.forEach((v, i) => expect(v).toBeCloseTo(s.V[i], 6)); expect(Math.abs(r.V[1])).toBeCloseTo(100, 6);
  });
  it('every joint is an end: beams over a column, secondary beams over a girder, braces in line past columns', async () => {
    const fr = await forces([[[0, 0, 4], [6, 0, 4]], [[6, 0, 4], [16, 0, 4]]], [[0, 0, 0], [6, 0, 0], [16, 0, 0]], '0, 0, -10', { more: [[[0, 0, 0], [0, 0, 4]], [[6, 0, 0], [6, 0, 4]], [[16, 0, 0], [16, 0, 4]]] });
    expect(fr.V.length).toBe(4); expect(fr.at.map(q => q.x)).toEqual([0, 6, 6, 16]); expect(max(fr.V)).toBeGreaterThan(48);
    // Two beams of 20 ft in line over a girder: 18.7 kip and 74 kip ft at the girder, 11.3 kip at the outer ends.
    const sec = (through: boolean) => forces([[[0, 0, 0], [20, 0, 0]], [[20, 0, 0], [40, 0, 0]]], [[0, 0, 0], [40, 0, 0], [20, -10, 0], [20, 10, 0]], '0, 0, -1.5', { units: 'US', more: [[[20, -10, 0], [20, 0, 0]], [[20, 0, 0], [20, 10, 0]]], consts: { Through: through }, says: through }), a = await sec(false), b = await sec(true);
    expect(a.V.length).toBe(4); expect(b.V.length).toBe(2); expect(b.at.map(q => q.x)).toEqual([0, 40]); expect(b.st.messages.join()).toMatch(max(a.M) > 1.01 * max(b.M) || max(a.V) > 1.01 * max(b.V) ? /turn Through off/ : /^$/);
    const br = await forces([0, 4, 8].map((x): [N, N] => [[x, 0, x], [x + 4, 0, x + 4]]), [0, 4, 8, 12].map((x): N => [x, 0, 0]), '0, 0, -1', { more: [0, 4, 8, 12].flatMap(x => [0, 4, 8].map((z): [N, N] => [[x, 0, z], [x, 0, z + 4]])) });
    expect(br.V.length).toBe(6);
  });
  it('pieces in line with nothing at their joint, and the chords of a curve, are one member', async () => {
    const r = await forces([[[0, 0, 0], [3, 0, 0]], [[3, 0, 0], [7, 0, 0]], [[7, 0, 0], [10, 0, 0]]], [[0, 0, 0], [10, 0, 0]], '0, 0, -10'); expect(r.at.map(q => q.x)).toEqual([0, 10]); expect(max(r.M)).toBeCloseTo(10 * 100 / 12, 3);
    const c = await forces([], [[0, 0, 0], [10, 0, 0]], '0, 0, -10', { arc: true }); expect(c.V.length).toBe(2); expect(c.at.map(q => Math.round(q.x * 1e6) / 1e6)).toEqual([0, 10]);
  });
  it('a shell wall under a beam is a joint; a slab along the beam is not', async () => {
    const ls: [N, N][] = [[[0, 0, 4], [6, 0, 4]], [[6, 0, 4], [12, 0, 4]]], ends: N[] = [[0, 0, 4], [12, 0, 4]], base: N[] = [-1, 0, 1].map(y => [6, y, 0]);
    const r = await forces(ls, [...ends, ...base], '0, 0, -20', { wall: 'across' }); expect(r.at.map(q => q.x)).toEqual([0, 6, 6, 12]); expect(max(r.V)).toBeGreaterThan(55);
    const t = await forces(ls, [...ends, ...base], '0, 0, -40', { wall: 'across', consts: { Through: true }, says: true }); expect(t.at.map(q => q.x)).toEqual([0, 12]);
    const pieces = Array.from({ length: 12 }, (_, i): [N, N] => [[i, 0, 4], [i + 1, 0, 4]]), s = await forces(pieces, ends, '0, 0, -20', { wall: 'along' }); expect(s.at.map(q => q.x)).toEqual([0, 12]);
  });
  it('a wall in the plane of the beam, under a slab, ends the member at both of its ends, whichever way the beam is drawn', async () => {
    for (const turn of [false, true]) {
      const X = (x: number) => (turn ? 18 - x : x), ls: [N, N][] = Array.from({ length: 18 }, (_, i) => [[X(i), 0, 4], [X(i + 1), 0, 4]]);
      const r = await forces(ls, [[0, 0, 4], [18, 0, 4], [5, 0, 0], [6, 0, 0], [7, 0, 0]], '0, 0, -20', { pin: true, slab: true }); expect([...new Set(r.at.map(q => Math.round(q.x)))].sort((a, b) => a - b)).toEqual([0, 5, 7, 18]); expect(max(r.V)).toBeGreaterThan(100); expect(max(r.M)).toBeGreaterThan(150);
    }
  });
});
