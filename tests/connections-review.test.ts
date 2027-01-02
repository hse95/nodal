/**
 * Findings of an independent test of the connection components, each with a calculation by hand or a source: signs, limit states that were left unchecked and still gave OK, one
 * value taken for several parts, and limits of validity. US units (kip, in, ksi, kip ft).
 */
import { describe, it, expect } from 'vitest';
import { C, run } from './component-kit';
import { bearingGroup } from '../src/design/conn-groups';
import { boltCenter, extent, P2, Ply, readBolt, holeShape, tributary } from '../src/design/conn-bolts';

const near = (x: number, y: number, tol = 1e-3, what = '') => expect(Math.abs(x / y - 1), `${what} ${x} and ${y}`).toBeLessThan(tol), PI = Math.PI, AB = PI * 0.75 ** 2 / 4;
const BOLTS = { Rows: 4, Spacing: 3, Gage: 3, Thickness: [0.5], Fu: [58], 'Edge X': 2, 'Edge Y': 2 }, TAB = { V: [20], Rows: 3, Spacing: 3, 'Beam Fy': 50, 'Beam Fu': 65, Support: 0.5 }, ANG = { V: [40], Rows: 4, Spacing: 3, Angle: 0.3125, 'Angle Fy': 50, 'Angle Fu': 65, 'Beam Fy': 50, 'Beam Fu': 65, Support: 0.5 }, GUS = { Fy: 50, Fu: 65, Gage: 4, Plate: 1, T: [100], Spacing: 3, Edge: 1.5 }, WELD = { ...GUS, Rows: 0, 'Weld Length': 10, Weld: 0.3125, FEXX: 70, Welds: 4 };
const BASE = { N: 22, B: 22, Plate: 2.5, Fy: 36, fc: 4, P: [-50], M: [0], V: [0], 'Edge N': 2, 'Edge B': 2, 'Pedestal N': 40, 'Pedestal B': 40, hef: 12, Depth: 30, Anchors: '1 in F1554-36' };

describe('rods of a base plate', () => {
  it('ASD: the steel by AISC J3, by hand, and never OK without the concrete', async () => {
    const r = await run('conn.base', { ...BASE, Method: 1, Anchors: '1/2 in F1554-36' }, 'W12X96'), Ab = PI / 16; near(r.row('Steel of a rod in tension').demand, 12.5); near(r.row('Steel of a rod in tension').strength, 0.75 * 58 * Ab / 2, 2e-3); expect(r.ok).toBe(false); expect(r.msg).toMatch(/Not complete: breakout.*factored loads/);
    // Strong rods: the steel is enough, and the result still is not complete. Shear with tension: J3-3b.
    const s = await run('conn.base', { ...BASE, Method: 1, Anchors: '1-1/4 in F1554-55', V: [16] }, 'W12X96'), A = PI * 1.25 ** 2 / 4, f = 4 / A, Fnt = 0.75 * 75, Fnv = 0.45 * 75; near(s.row('Steel of a rod in shear').strength, Fnv * A / 2, 2e-3); near(s.row('Steel of a rod in tension with shear').strength, Math.min(Fnt, 1.3 * Fnt - 2 * Fnt / Fnv * f) * A / 2, 2e-3); expect(s.rows.every(q => q.info || q.result === 'OK')).toBe(true); expect(s.ok).toBe(false); expect(s.t!.summary).toMatch(/not complete$/); expect((await run('conn.base', { ...BASE, Method: 1, P: [200] }, 'W12X96')).ok).toBe(true);
  });
  it('without an embedment the concrete is not checked, and the steel takes tension and shear together', async () => { const r = await run('conn.base', { ...BASE, hef: 0, V: [20] }, 'W12X96'); expect(r.ok).toBe(false); expect(r.msg).toMatch(/Not complete: .*hef/); const a = r.row('Steel of a rod in tension'), v = r.row('Steel of a rod in shear'); near(r.row('Steel of a rod, tension with shear').demand, (a.demand / a.strength + v.demand / v.strength) / 1.2, 3e-3); });
  it('a plate without equilibrium gives no tension, no thickness and no pressure', async () => { for (const [P, M] of [[376, 300], [-50, 900]]) { const r = await run('conn.base', { ...BASE, N: 19, B: 19, 'Pedestal N': 19, 'Pedestal B': 19, P: [P], M: [M] }, 'W12X96'); expect(r.ok).toBe(false); expect(r.msg).toMatch(/too small: the pressure on the concrete cannot balance/); for (const n of ['Tension', 'Needed Thickness', 'Pressure']) expect(r.out(n) ?? null, n).toBeNull(); } });
  it('an emptied field of Anchors means none, as it says, and an emptied Bolt is refused', async () => { const c = { ...BASE, Anchors: '', P: [300] }; expect((await run('conn.base', c, 'W12X96')).t!.calc!.given.find(q => q[0] === 'Anchors')![1]).toBe('none'); expect((await run('conn.base', { ...c, P: [-50] }, 'W12X96')).msg).toMatch(/needs anchor rods/); for (const [t, k] of [['conn.bolts', 'Bolt'], ['conn.anchors', 'Anchors'], ['found.footing', 'Bar']]) { const r = await run(t, { [k]: '' }); expect(r.refused, t).toBe(true); expect(r.msg).toMatch(/not understood|size|bar/i); } });
});

describe('a limit state that was not checked never ends in OK', () => {
  const open: [string, string, C, string, C?][] = [
    ['conn.bolts', 'edges', { ...BOLTS, V: [5], 'Edge X': '', 'Edge Y': '' }, ''], ['conn.bolts', 'prying', { ...BOLTS, V: [0], T: [5] }, '', { 'Flange b': 0, 'Flange a': 0 }], ['conn.welds', 'support', { V: [5], Thickness: 0.5, Size: 0.25, FEXX: 70 }, '', { Support: 0.5 }], ['conn.welds', 'connected part', { V: [5], Thickness: 0, Support: 0.5, Size: 0.25, FEXX: 70 }, '', { Thickness: 0.5 }],
    ['conn.tab', 'support', { ...TAB, Support: 0 }, 'W16X50', { Support: 0.5 }], ['conn.angles', 'support', { ...ANG, Support: 0 }, 'W16X50', { Support: 0.5 }], ['conn.angles', 'eccentricity', { ...ANG, Setback: 2, 'Beam Edge': 1.5 }, 'W16X50', { Setback: 0.5 }], ['conn.base', 'weld', { ...BASE, Weld: 0 }, 'W12X96', { Weld: 0.3125 }], ['conn.base', 'concrete of the anchors', { ...BASE, hef: 0 }, 'W12X96', { hef: 12 }], ['conn.anchors', 'seismic', { T: [2], hef: 8, fc: 4, Depth: 30, Seismic: true }, '', { Overstrength: true }],
    ['found.footing', 'soil', { P: [60], Kind: [1], fc: 4, fy: 60, L: 6, B: 6, Thickness: 18 }, '', { Kind: [2] }], ['found.footing', 'concrete', { P: [60], Kind: [0], fc: 4, fy: 60, L: 6, B: 6, Thickness: 18 }, '', { Kind: [2] }], ['found.wall', 'bars', { 'Stem Bars': '' }, '', { 'Stem Bars': '#6 at 8 in' }],
  ];
  for (const [t, what, c, shape, fix] of open) it(`${t}: ${what}`, async () => { const r = await run(t, c, shape); expect(r.refused, r.msg).toBe(false); expect(r.ok).toBe(false); expect(r.msg).toMatch(/Not complete: /); expect(r.rows.every(q => q.info || q.result !== 'not OK'), JSON.stringify(r.rows)).toBe(true); expect(r.t!.calc!.steps.some(s => s.title === 'What was not checked')).toBe(true); if (fix) { const q = await run(t, { ...c, ...fix }, shape); expect(q.ok, q.msg).toBe(true); } });
});

describe('the sign of a force', () => {
  it('a reversed force or moment gives the same ratio where the part is symmetric', async () => {
    const same: [string, C, C, string?][] = [
      ['conn.bolts', { ...BOLTS, V: [20], H: [5], M: [3] }, { ...BOLTS, V: [-20], H: [-5], M: [-3] }], ['conn.bolts', { ...BOLTS, V: [5], T: [5], Mt: [4] }, { ...BOLTS, V: [-5], T: [5], Mt: [-4] }], ['conn.welds', { V: [20], H: [5], M: [3], Mx: [2], T: [4] }, { V: [-20], H: [-5], M: [-3], Mx: [-2], T: [-4] }], ['conn.tab', TAB, { ...TAB, V: [-20] }, 'W16X50'], ['conn.angles', ANG, { ...ANG, V: [-40] }, 'W16X50'],
      ['conn.flange', { M: [200], V: [30], 'Story Shear': [10], 'M Other': [50] }, { M: [-200], V: [-30], 'Story Shear': [-10], 'M Other': [-50] }, 'W18X50'], ['conn.base', { ...BASE, P: [60], M: [200], V: [5] }, { ...BASE, P: [60], M: [-200], V: [-5] }, 'W12X96'], ['conn.anchors', { T: [5], Mx: [3], My: [2], Vx: [2], Vy: [1], hef: 8, fc: 4, Depth: 30 }, { T: [5], Mx: [-3], My: [-2], Vx: [-2], Vy: [-1], hef: 8, fc: 4, Depth: 30 }],
      ['found.punching', { V: [40], Mx: [10], My: [20] }, { V: [-40], Mx: [-10], My: [-20] }], ['found.punching', { V: [0], Mx: [0], My: [20], 'Edge Left': 0 }, { V: [0], Mx: [0], My: [-20], 'Edge Left': 0 }], ['found.footing', { P: [80], Mx: [40], My: [30], Vx: [5], Vy: [-4], fc: 4, fy: 60, L: 8, B: 8, Thickness: 18 }, { P: [80], Mx: [-40], My: [-30], Vx: [-5], Vy: [4], fc: 4, fy: 60, L: 8, B: 8, Thickness: 18 }],
    ];
    for (const [t, a, b, s] of same) { const x = await run(t, a, s), y = await run(t, b, s); expect(x.refused, `${t} ${x.msg}`).toBe(false); expect(x.out('Ratio'), t).toBeGreaterThan(0); near(y.out('Ratio'), x.out('Ratio'), 1e-9, t); expect(y.ok, t).toBe(x.ok); }
  });
  it('a negative tension of a brace or a negative pull on a flange is compression: buckling and crippling are checked', async () => {
    const a = await run('conn.gusset', { ...GUS, Plate: 0.25, T: [-60], Type: 2, l1: 20 }), b = await run('conn.gusset', { ...GUS, Plate: 0.25, T: [0], C: [60], Type: 2, l1: 20 }); near(a.out('Ratio'), b.out('Ratio'), 1e-12); expect(a.row('Buckling').demand).toBeCloseTo(60, 6); expect(a.rows.some(r => r.name.startsWith('Yielding on'))).toBe(false);
    const p = await run('conn.forces', { Fy: 50, T: [-200], C: [0] }, 'W14X90'), q = await run('conn.forces', { Fy: 50, T: [0], C: [200] }, 'W14X90'); near(p.out('Ratio'), q.out('Ratio'), 1e-12); expect(p.rows.map(r => r.name)).toContain('Web local crippling');
  });
  it('story shear against the moment adds to the panel zone, and the larger of two beams loads the column', async () => { const go = async (c: C) => (await run('conn.flange', { M: [200], V: [30], Fy: 50, Fu: 65, ...c }, 'W18X50')); const d = 18 + 20 / 25.4, v = async (c: C) => (await go(c)).row('Column: shear of the panel').demand; near(await v({ 'Story Shear': [10] }), 2400 / d - 10, 2e-3); near(await v({ 'Story Shear': [-10] }), 2400 / d + 10, 2e-3); near(await v({ 'M Other': [-300] }), 1200 / d, 2e-3); near((await go({ 'M Other': [-300] })).row('Column: web local yielding').demand, 3600 / d, 2e-3); });
  it('a push on bolts or anchors is said', async () => { expect((await run('conn.bolts', { ...BOLTS, V: [5], T: [-10] })).msg).toMatch(/push/); expect((await run('conn.anchors', { T: [-10], hef: 8, fc: 4, Depth: 30 })).msg).toMatch(/push/); });
});

describe('bolts', () => {
  const pts: P2[] = Array.from({ length: 8 }, (_, i) => ({ x: 0, y: 3 * i })), A325 = readBolt('3/4 in A325-N');
  it('double angle, AISC II.A-1A: seven bolts by shear and the one at the edge by tearout, 281.3 kip, and not eight times the weakest', async () => {
    const r = await run('conn.angles', { V: [250], Rows: 8, Spacing: 3, Angle: 0.3125, 'Angle Fy': 50, 'Angle Fu': 65, 'Edge V': 1.25, 'Edge Web': 1.375, 'Edge Support': 1.375, 'Beam Fy': 50, 'Beam Fu': 65, Support: 0.5 }, 'W36X231'), edge = 1.2 * (1.25 - 13 / 32) * 0.3125 * 65, bolt = 54 * AB, by = 0.75 * (7 * 2 * bolt + 2 * edge); near(by, 281.34, 1e-4); near(r.row('Bolts through the web, each').strength, by); near(r.row('Bolts at the support, each').strength, by / 2); expect(r.ok).toBe(true);
  });
  it('two parts with their weak ends at opposite bolts: both weak bolts count', () => {
    const P: Ply = { name: '', t: 0.3, Fu: 65, left: 9, right: 9, bottom: 1, top: 1 }, l = bearingGroup('x', A325, pts, { Px: 0, Py: -100, M: 0 }, [P, P], holeShape(A325, 'STD', 'x'), 1, 'LRFD', '360-22', true, true), edge = 1.2 * (1 - 13 / 32) * 0.3 * 65; expect(edge).toBeLessThan(54 * AB); near(l.strength, 0.75 * (6 * 54 * AB + 2 * edge), 1e-9);
  });
  it('modified instantaneous center (Denavit et al.): continuous with the load through the center, in equilibrium, and the 36.99 kip of their two-bolt tests', async () => {
    const go = async (e: number) => (await run('conn.bolts', { ...BOLTS, Rows: 8, Planes: 2, V: [250], Eccentricity: e, Thickness: [0.625], Fu: [65], 'Edge X': 1.375, 'Edge Y': 1.25 })).out('Ratio'); near(await go(0), 250 / 281.34); near(await go(0.001), await go(0), 0.02); near(await go(0.001), await go(0.01), 1e-3); near(await go(-3), await go(3), 1e-9);
    const t = await run('conn.bolts', { Rows: 2, Spacing: 3, V: [10], Eccentricity: 3, Bolt: '3/4 in A490-X', Thickness: [0.2481], Fu: [75.48], 'Edge X': 2.5, 'Edge Y': 2.5, 'Hole Growth': false }); near(t.row('Bearing and tearout').strength / 0.75, 36.99, 0.01);
    const own = (i: number) => (i < 2 ? 0.3 : 1), L = { Px: 0.2, Py: -1, M: -9 }, c = boltCenter(pts, L, own), P = Math.hypot(0.2, 1), sum = (f: (i: number) => number) => pts.reduce((s, _, i) => s + f(i), 0) * P; near(sum(i => c.f[i].x), 0.2, 1e-6); near(sum(i => c.f[i].y), -1, 1e-6); near(sum(i => -(pts[i].y - 10.5) * c.f[i].x), -9, 1e-6); pts.forEach((_, i) => expect(Math.hypot(c.f[i].x, c.f[i].y) * c.C).toBeLessThanOrEqual(own(i) + 1e-9)); expect(c.C).toBeLessThan(boltCenter(pts, L).C);
  });
  it('patterns longer than 38 in. along the force count with 83.3 % of Fnv in every component', async () => {
    const one = 0.75 * 54 * AB, k = 0.833; near((await run('conn.gusset', { ...GUS, Rows: 14 })).row('Bolts of the brace in shear').strength, 28 * k * one, 2e-3); near((await run('conn.gusset', { ...GUS, Rows: 13 })).row('Bolts of the brace in shear').strength, 26 * one, 2e-3); near((await run('conn.bolts', { ...BOLTS, Rows: 14, V: [50] })).row('Bolts in shear').strength, 14 * k * one, 2e-3); near((await run('conn.bolts', { ...BOLTS, Rows: 14, V: [0], H: [50] })).row('Bolts in shear').strength, 14 * one, 2e-3);
    near((await run('conn.angles', { ...ANG, Rows: 11, Spacing: 4 }, 'W44X335')).row('Bolts through the web in shear').strength, 22 * k * one, 2e-3); near((await run('conn.flange', { M: [200], V: [30], Rows: 14, Spacing: 3 }, 'W18X50')).row('Bolts of a flange in shear').strength, 28 * k * one, 2e-3); near((await run('conn.tab', { ...TAB, Rows: 11, Spacing: 4 }, 'W44X335')).row('Bolts in shear').strength / (await run('conn.tab', { ...TAB, Rows: 11, Spacing: 4, Bolt: '3/4 in A325-X' }, 'W44X335')).row('Bolts in shear').strength, 54 / 68, 2e-3); expect(extent([{ x: 0, y: 0 }, { x: 3, y: 4 }], 0.6, 0.8)).toBeCloseTo(5, 9);
  });
  it('prying: each part with its own strength, at most 3.5 b of plate for a bolt, and the end of the plate', async () => {
    const pry = async (c: C) => (await run('conn.bolts', { ...BOLTS, Columns: 2, Rows: 2, Gage: 4, V: [0], T: [60], 'Flange b': 1.8, 'Flange a': 1.5, ...c })).row('Prying').strength, B = 0.75 * 90 * AB, hand = (p: number, t: number, Fu: number) => { const b = 1.425, a = 1.875, r = b / a, d = 1 - 0.8125 / p, tc = Math.sqrt(4 / 0.9 * B * b / (p * Fu)), al = Math.min(1, ((tc / t) ** 2 - 1) / (d * (1 + r))); return al < 0 ? B : B * (t / tc) ** 2 * (1 + d * al); };
    near(await pry({ Thickness: [1, 0.5], Fu: [65, 45], 'Flange End': 9 }), hand(3, 0.5, 45)); near(await pry({ Thickness: [0.5, 1], Fu: [45, 65], 'Flange End': 9 }), hand(3, 0.5, 45)); near(await pry({ Spacing: 12, Gage: 12, Fu: [65] }), hand(6.3, 0.5, 65)); near(hand(6.3, 0.5, 65), 23.9, 3e-3); near(await pry({ Spacing: 12, Gage: 12, Fu: [65], 'Flange End': 1 }), hand(1 + 3.15, 0.5, 65));
    expect(tributary(2, 20, null)).toBe(7); expect(tributary(2, 3, 1)).toBe(2.5); expect(tributary(2, Infinity, 1.5)).toBe(3); expect((await run('conn.bolts', { ...BOLTS, V: [0], T: [30], 'Flange b': 1.8, 'Flange a': 1.5 })).msg).toMatch(/Flange End is not given/);
  });
  it('overlapping holes, a negative slip coefficient and oversized holes', async () => {
    for (const [t, c, s] of [['conn.bolts', { ...BOLTS, V: [5], Spacing: 0.7 }], ['conn.bolts', { ...BOLTS, V: [5], Spacing: 1.5, Holes: 3, Slot: 1 }], ['conn.tab', { ...TAB, Spacing: 0.7 }, 'W16X50'], ['conn.angles', { ...ANG, Spacing: 0.7 }, 'W16X50'], ['conn.gusset', { ...GUS, Spacing: 0.7 }], ['conn.flange', { M: [50], Spacing: 0.7 }, 'W18X50']] as [string, C, string?][]) { const r = await run(t, c, s); expect(r.refused, t).toBe(true); expect(r.msg, t).toMatch(/holes overlap/); } expect((await run('conn.anchors', { T: [5], 'Spacing X': 0.5 })).msg).toMatch(/overlap/);
    expect((await run('conn.bolts', { ...BOLTS, V: [5], Slip: -0.3 })).msg).toMatch(/cannot be negative/); for (const t of ['conn.tab', 'conn.angles']) for (const [h, re] of [[1, /slip-critical/], [3, /Long slots/]] as [number, RegExp][]) { const r = await run(t, { ...(t === 'conn.tab' ? TAB : ANG), Holes: h }, 'W16X50'); expect(r.ok).toBe(false); expect(r.msg).toMatch(re); } expect((await run('conn.tab', { ...TAB, Holes: 2 }, 'W16X50')).ok).toBe(true);
  });
});

describe('welds', () => {
  it('a brace loads its welds at their end: 1.2 − 0.002 l/w, and 180 w beyond 300 w', async () => {
    const r = 0.75 * 0.6 * 70 * Math.SQRT1_2 * 0.3125, go = async (L: number) => (await run('conn.gusset', { ...WELD, 'Weld Length': L })).row('Welds of the brace').strength; near(await go(30), 4 * 30 * r, 2e-3); near(await go(62.5), 4 * 62.5 * 0.8 * r, 2e-3); near(await go(100), 4 * 180 * 0.3125 * r, 2e-3); near((await run('conn.gusset', { ...WELD, Weld: 0.1875, 'Weld Length': 60 })).row('Welds of the brace').strength, 564, 3e-3);
  });
  it('least sizes of Table J2.4 by the thinner part: gusset and web plate', async () => {
    const thin = await run('conn.gusset', { ...WELD, Weld: 0.1875 }); expect(thin.ok).toBe(false); expect(thin.msg).toMatch(/smaller than 0\.313.*J2\.4/); expect((await run('conn.gusset', { ...WELD, Weld: 0.1875, 'Brace Thickness': 0.25 })).ok).toBe(true); expect((await run('conn.gusset', { ...WELD, Weld: 0.3125, 'Brace Thickness': 0.25 })).msg).toMatch(/at most/);
    const f = await run('conn.flange', { M: [50], V: [10], 'Web Plate': 0.5, 'Web Weld': 0.125 }, 'W18X50'); expect(f.ok).toBe(false); expect(f.msg).toMatch(/weld of the web plate is smaller than 0\.188/);
  });
});

describe('the connection fits the beam', () => {
  it('a plate or angles longer than the flat part of the web are not OK', async () => { for (const [t, c] of [['conn.tab', TAB], ['conn.angles', ANG]] as [string, C][]) { const r = await run(t, { ...c, Rows: 12 }, 'W12X26'); expect(r.ok).toBe(false); expect(r.msg).toMatch(/does not fit on the flat part of the web/); expect((await run(t, { ...c, Rows: 2 }, 'W12X26')).ok, t).toBe(true); } expect((await run('conn.flange', { M: [50], V: [10], 'Web Rows': 7, 'Web Spacing': 3 }, 'W18X50')).msg).toMatch(/web plate of .* does not fit/); });
  it('with copes the bolts hang from the cut edge', async () => { const c = { ...TAB, Rows: 4, 'Cope Length': 4, 'Cope Top': 1.5, 'Top Edge': 1.5 }; expect((await run('conn.tab', c, 'W16X50')).ok).toBe(true); const r = await run('conn.tab', { ...c, 'Cope Bottom': 4 }, 'W16X50'); expect(r.ok).toBe(false); expect(r.msg).toMatch(/lowest bolt/); });
  it('the setback ends before the bolts', async () => { const r = await run('conn.tab', { ...TAB, Setback: 5, a: 3 }, 'W16X50'); expect(r.refused).toBe(true); expect(r.msg).toMatch(/not in the beam/); expect((await run('conn.tab', { ...TAB, Setback: 1.5, a: 3, 'Beam Edge': 2 }, 'W16X50')).msg).toMatch(/less than the Beam Edge/); });
});

describe('anchors and columns', () => {
  const A = { Anchors: '3/4 in F1554-36', T: [5], hef: 8, fc: 4, Depth: 60, 'Spacing X': 8, 'Spacing Y': 8 };
  it('cover, torque and the depths that were tested', async () => { const r = await run('conn.anchors', { ...A, 'Edge Left': 1 }); expect(r.ok).toBe(false); expect(r.msg).toMatch(/cover of only 0\.625/); const m = await run('conn.anchors', { ...A, 'Edge Left': 2 }); expect(m.msg).toMatch(/cover of 1\.63/); expect(m.msg).toMatch(/six diameters, 4\.5/); expect((await run('conn.anchors', { ...A, 'Spacing X': 4 })).msg).toMatch(/torque/); expect((await run('conn.anchors', { ...A, hef: 30 })).msg).toMatch(/more than 25 in/); expect((await run('conn.anchors', A)).msg).toBe(''); });
  it('no doubler can help a web that the axial force uses up', async () => { const r = await run('conn.forces', { Fy: 50, C: [0], V: [200], P: [2000], 'End Distance': 10, 'Beam Depth': 18 }, 'W14X90'); expect(r.ok).toBe(false); expect(r.msg).toMatch(/no doubler can help: choose a larger column/); expect(r.msg).not.toMatch(/Infinity/); expect(r.out('Doubler') ?? null).toBeNull(); });
});
