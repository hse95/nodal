import { describe, expect, it } from 'vitest';
import { doubleTeeOutline, outlineProperties, secOutline, teeOutline, torsionConstant } from '../src/fe/outline';
import { findPrecast, PRECAST_NAMES } from '../src/design/precast';
import { outlineFibers } from '../src/fe/fiber';
import { notionalSize } from '../src/fe/creep';
import { secAngle, secChannel, secGeneric, secI, secRect, secRectHollow, secTube } from '../src/fe/model';
import '../src/components';
import { GB } from '../src/examples';
import { Engine } from '../src/core/graph';

const IN = 0.0254, rel = (a: number, b: number, tol: number) => expect(Math.abs(a / b - 1), `${a} vs ${b}`).toBeLessThan(tol);

describe('sections from their outline', () => {
  it('standard precast sections have the published area, centroid and moment of inertia', () => {
    // PCI design tables (double tees), PCI Bridge Design Manual, Appendix B (girders): in², in, in⁴.
    const book: Record<string, number[]> = {
      '8DT24': [401, 17.15, 20985], '10DT24': [449, 17.77, 22469], '8DT32': [567, 21.21, 55464], '10DT32': [615, 21.98, 59720], '10DT26': [689, 20.29, 30716], '10DT34': [855, 25.07, 80780],
      'AASHTO I': [276, 12.59, 22750], 'AASHTO II': [369, 15.83, 50980], 'AASHTO III': [560, 20.27, 125390], 'AASHTO IV': [789, 24.73, 260730], 'AASHTO V': [1013, 31.96, 521180], 'AASHTO VI': [1085, 36.38, 733320],
      'BT-54': [659, 27.63, 268077], 'BT-63': [713, 32.12, 392638], 'BT-72': [767, 36.60, 545894],
    };
    expect(Object.keys(book).sort()).toEqual([...PRECAST_NAMES].sort());
    for (const [n, [A, yb, I]] of Object.entries(book)) { const p = outlineProperties(findPrecast(n)!.outline); rel(p.A, A, 0.001); rel(-Math.min(...p.outer.map(q => q[1])), yb, 0.0005); rel(p.Iy, I, 0.0005); }
    expect(findPrecast('aashto type iv')!.name).toBe('AASHTO IV'); expect(findPrecast('Type 3 girder')!.name).toBe('AASHTO III'); expect(findPrecast('BT 72')!.name).toBe('BT-72'); expect(findPrecast('W12x26')).toBeNull();
  });
  it('torsion constant against closed forms and an independent finite element program', () => {
    rel(torsionConstant([[0, 0], [1, 0], [1, 1], [0, 1]]), 0.1405770, 1e-3); rel(torsionConstant([[0, 0], [4, 0], [4, 1], [0, 1]]), 4 * 0.2808, 2e-3);
    const c = (r: number) => Array.from({ length: 96 }, (_, i) => [r * Math.cos(i * Math.PI / 48), r * Math.sin(i * Math.PI / 48)]); rel(torsionConstant(c(1)), Math.PI / 2, 4e-3); rel(torsionConstant(c(1), [c(0.8)]), Math.PI / 2 * (1 - 0.8 ** 4), 6e-3);
    const s = Math.sqrt(3) / 2; rel(torsionConstant([[0, 0], [1, 0], [0.5, s]]), Math.sqrt(3) / 80, 2e-3);
    // sectionproperties 3 (Python), quadratic triangles: a two-cell box, a double tee and an I-girder.
    rel(torsionConstant([[0, 0], [40, 0], [40, 20], [0, 20]], [[[4, 4], [18, 4], [18, 16], [4, 16]], [[22, 4], [36, 4], [36, 16], [22, 16]]]), 56142.7, 3e-3);
    rel(torsionConstant(findPrecast('10DT24')!.outline), 1936.6, 4e-3); rel(torsionConstant(findPrecast('AASHTO IV')!.outline), 32882.6, 3e-3);
  });
  it('reproduces the parametric sections', () => {
    for (const s of [secRect(0.3, 0.6), secI(0.4, 0.2, 0.01, 0.016), secRectHollow(0.2, 0.3, 0.01), secChannel(0.2, 0.08, 0.009, 0.012), secAngle(0.15, 0.1, 0.01)]) {
      const p = outlineProperties(s.shape!.outer, s.shape!.inner ? [s.shape!.inner] : []); for (const k of ['A', 'Iy', 'Iz'] as const) rel(p[k], s[k], 1e-9); rel(p.Zy, s.Zy!, 1e-9); rel(p.Zz, s.Zz!, 1e-9);
    }
    rel(outlineProperties(secRect(0.3, 0.6).shape!.outer).Asz, 0.15, 1e-9);   // 5/6 A
    expect(secOutline('a', [[0, 0], [1, 0], [1, 1]])).toBe(secOutline('a', [[0, 0], [1, 0], [1, 1]]));
  });
  it('the direction of travel, the origin and repeated points do not matter', () => {
    const o = doubleTeeOutline(24, 120, 2, 60, 5.75, 3.75), a = outlineProperties(o), b = outlineProperties([...o, o[0]].reverse().map(q => [q[0] + 500, q[1] - 70]));
    for (const k of ['A', 'Iy', 'Iz', 'Asy', 'Asz', 'Zy'] as const) rel(a[k], b[k], 1e-9); rel(a.J, b.J, 1e-4); expect(Math.abs(b.Iyz)).toBeLessThan(1e-6 * b.Iy);
    const up = outlineProperties(teeOutline(0.6, 1.2, 0.15, 0.3)), down = outlineProperties(teeOutline(0.6, 1.2, 0.15, 0.3, 0.3, true)); rel(up.Iy, down.Iy, 1e-12); expect(Math.max(...up.outer.map(q => q[1]))).toBeCloseTo(-Math.min(...down.outer.map(q => q[1])), 12);
  });
  it('refuses outlines that are not sections, with a reason', () => {
    expect(() => outlineProperties([[0, 0], [1, 1], [1, 0], [0, 1]])).toThrow(/crosses itself/); expect(() => outlineProperties([[0, 0], [1, 0]])).toThrow(/three/); expect(() => outlineProperties([[0, 0], [1, 0], [2, 0]])).toThrow(/no area/);
    const sq = (x: number, a: number) => [[x, 0.1], [x + a, 0.1], [x + a, 0.1 + a], [x, 0.1 + a]], big = [[0, 0], [2, 0], [2, 1], [0, 1]];
    expect(() => outlineProperties(big, [sq(1.8, 0.4)])).toThrow(/outside/); expect(() => outlineProperties(big, [sq(0.2, 0.4), sq(0.4, 0.4)])).toThrow(/overlap/); expect(() => doubleTeeOutline(24, 60, 2, 58, 5, 5)).toThrow(/edge/);
  });
  it('fibers of a shape with sloping sides keep its area, centroid and stiffness', () => {
    for (const s of [secOutline('DT', findPrecast('10DT24')!.outline.map(q => q.map(x => x * IN))), secOutline('IV', findPrecast('AASHTO IV')!.outline.map(q => q.map(x => x * IN)))]) {
      const f = outlineFibers(s, 12), sum = (g: (q: number[]) => number) => f.reduce((t, q) => t + q[2] * g(q), 0);
      rel(sum(() => 1), s.A, 1e-12); expect(Math.abs(sum(q => q[1])) / (s.A * s.cz)).toBeLessThan(1e-12); expect(Math.abs(sum(q => q[0])) / (s.A * s.cz)).toBeLessThan(1e-12); rel(sum(q => q[1] ** 2), s.Iy, 0.003); rel(sum(q => q[0] ** 2), s.Iz, 0.03);
    }
    expect(() => outlineFibers(secGeneric('Double tee', 0.3, 1e-2, 1e-1, 1e-3), 8)).toThrow(/no outline/);
    const two = secOutline('two', [[0, 0], [2, 0], [2, 1], [0, 1]], [[[0.2, 0.2], [0.9, 0.2], [0.9, 0.8], [0.2, 0.8]], [[1.1, 0.2], [1.8, 0.2], [1.8, 0.8], [1.1, 0.8]]]);
    rel(outlineFibers(two, 10).reduce((t, q) => t + q[2], 0), 2 - 2 * 0.42, 1e-9); rel(notionalSize(two), 2 * two.A / (6 + 4 * 1.3), 1e-12); rel(notionalSize(secTube(1, 0.1)), 0.1, 0.01);
  });
});

describe('section components', () => {
  const run = async (g: InstanceType<typeof GB>) => { const e = new Engine(); await e.run(g.p); return { out: (k: string, i = 0) => e.outputs(g.ids[k])[i]?.first() as any, status: (k: string) => e.status(g.ids[k]) }; };
  it('gives the true shape, in SI and US units', async () => {
    const g = new GB('t', '', 'US'); g.n('p', 'fe.sec.precast', 0, 0, { consts: { Name: '10DT24' } }); g.n('d', 'fe.sec.doubletee', 0, 1, { consts: { Depth: 24, Width: 120, Flange: 2, Spacing: 60, 'Stem Top': 5.75, 'Stem Bottom': 3.75 } });
    g.n('o', 'fe.sec.outline', 0, 2, { consts: { Points: ['0, 0', '12, 0', '12, 24', '0, 24'] } }); g.n('q', 'fe.sec.props', 1, 0); g.w('p', 'q', 'Section'); g.n('x', 'fe.sec.precast', 0, 4, { consts: { Name: '9DT99' } }); g.n('n', 'fe.sec.outline', 0, 5);
    const r = await run(g); rel(r.out('p').A, r.out('d').A, 1e-9); expect(r.out('p').shape.outer.length).toBe(12); rel(r.out('p', 1), 449 / 144 * 0.150, 1e-6); rel(r.out('p', 2), 17.77, 1e-3); rel(r.out('q', 6), 17.77, 1e-3); rel(r.out('q', 5), 6.23, 2e-3); rel(r.out('o').Iy, secRect(12 * IN, 24 * IN).Iy, 1e-9);
    expect(r.status('x').messages.join()).toMatch(/10DT24/); expect(r.status('n').messages.join()).toMatch(/corner points/);
  });
  it('an outline from curves in any plane, with a hole; a generic section with an outline', async () => {
    const g = new GB('t', '', 'SI'); g.n('v', 'crv.polyline', 0, 0, { consts: { Vertices: ['0, 0, 0', '400, 0, 0', '400, 0, 600', '0, 0, 600'], Closed: true } }); g.n('h', 'crv.polyline', 0, 1, { consts: { Vertices: ['100, 0, 100', '300, 0, 100', '300, 0, 500', '100, 0, 500'], Closed: true } });
    g.n('s', 'fe.sec.outline', 1, 0); g.w('v', 's', 'Outline').w('h', 's', 'Holes'); g.n('g', 'fe.sec.generic', 1, 1, { consts: { A: 100, Outline: ['0, 0', '100, 0', '50, 90'] } }); g.n('e', 'fe.sec.generic', 1, 2);
    const r = await run(g); expect(r.status('s').messages).toEqual([]); rel(r.out('s').A, 0.24 - 0.08, 1e-9); expect(r.out('s').shape.inner.length).toBe(4); expect(r.out('g').shape.standIn).toBeUndefined(); rel(r.out('g').cz, 0.06, 1e-9); rel(r.out('g').A, 0.01, 1e-9); expect(r.out('e').shape.standIn).toBe(true);
  });
});
