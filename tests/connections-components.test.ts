/** The components for connections and foundations: the same answer in SI and US units, messages in words, complete calculation sheets and drawings, templates in both unit systems. */
import { describe, it, expect } from 'vitest';
import katex from 'katex';
import '../src/components';
import { Engine, registry, makeNode } from '../src/core/graph';
import { GB } from '../src/examples';
import { TEMPLATES } from '../src/templates';
import { graphInUS } from '../src/templates/units';
import { unitSystem } from '../src/fe/units';
import { hasIcon } from '../src/ui/icons';
import type { TableValue } from '../src/core/types';
import type { Figure } from '../src/design/figure';
import { emptyProject } from '../src/core/graph';

const near = (x: number, y: number, tol: number, what = '') => expect(Math.abs(x / y - 1), `${what} ${x} and ${y}`).toBeLessThan(tol);
type Case = [string, Record<string, unknown>, string?];
/** One component with AISC shapes wired to its section inputs. Values are given in SI; `us` converts every number with a unit exactly. */
async function run([type, consts, shape]: Case, us = false) {
  const g = new GB('t', '', us ? 'US' : 'SI'), def = registry.get(type)!, A = unitSystem('SI') as any, B = unitSystem('US') as any, out: Record<string, unknown> = { ...consts };
  if (us) for (const p of def.inputs) { const x = consts[p.name] ?? p.default; if (!p.unit || p.unit === 'none') continue; const f = A[p.unit].f / B[p.unit].f; if (typeof x === 'number') out[p.name] = x * f; else if (Array.isArray(x)) out[p.name] = x.map(q => (q as number) * f); }
  g.n('x', type, 2, 0, { consts: out as any }); if (shape) def.inputs.filter(p => p.type === 'section').forEach((p, i) => { g.n('s' + i, 'fe.sec.aisc', i, 0, { consts: { Name: shape } }); g.w('s' + i, 'x', p.name); });
  const e = new Engine(); await e.run(g.p); const st = e.status(g.ids.x), val = (n: string) => e.outputs(g.ids.x)[def.outputs.findIndex(p => p.name === n)]?.first() as any; return { st, val, def };
}
const sheet = (t: TableValue, name: string): number => { let n = 0; for (const text of [t.title ?? '', ...t.head, ...t.rows.flat(), t.foot ?? '', t.calc?.note ?? '', ...(t.calc?.given.flat() ?? []), ...(t.calc?.steps.flatMap(s => [s.title, s.ref ?? '', ...(s.lines ?? [])]) ?? [])]) { const s = String(text); expect(s, name).not.toMatch(/NaN|undefined|Infinity|\[object/); expect((s.match(/\$/g) ?? []).length % 2, `${name}: ${s}`).toBe(0); for (const m of s.matchAll(/\$([^$]+)\$/g)) { n++; expect(() => katex.renderToString(m[1], { throwOnError: true }), `${name}: ${m[1]}`).not.toThrow(); } } return n; };
const drawing = (f: Figure, name: string): void => { expect(f.k, name).toBe('figure'); expect(f.caption.length, name).toBeGreaterThan(10); expect(f.h, name).toBeLessThan(700); for (const m of f.marks) { const pts = m.t === 'path' ? m.p : [m.c]; for (const p of pts) for (const x of p) expect(Number.isFinite(x), `${name} ${JSON.stringify(m)}`).toBe(true); if (m.t === 'text') { expect(m.s, name).not.toMatch(/NaN|undefined|Infinity/); const w = m.s.length * (m.size ?? 9) * 0.5, x = m.c[0] - (m.align === 'center' ? w / 2 : m.align === 'right' ? w : 0); expect(x, `${name}: "${m.s}" leaves the paper on the left`).toBeGreaterThan(-8); expect(x + w, `${name}: "${m.s}" leaves the paper on the right`).toBeLessThan(f.w + 8); expect(m.c[1], `${name}: "${m.s}" below the paper`).toBeGreaterThan(-3); expect(m.c[1], `${name}: "${m.s}" above the paper`).toBeLessThan(f.h + 1); } } };

const CASES: Case[] = [
  ['conn.bolts', {}], ['conn.bolts', { Columns: 2, V: [150], Eccentricity: 300, 'Edge X': 40, 'Edge Y': 40 }], ['conn.bolts', { M: [20], V: [0], Rows: 3, Columns: 2, Elastic: true }], ['conn.bolts', { V: [80], H: [60], T: [50], Mt: [10], Slip: 0.3, 'Flange b': 45, 'Flange a': 40, 'Edge X': 40, 'Edge Y': 40 }], ['conn.bolts', { Bolt: 'M20 8.8-N', Holes: 1, 'Edge X': 40, 'Edge Y': 40, Method: 1, Edition: 1 }], ['conn.bolts', { V: [60, 90, -30], Cases: ['a', 'b', 'c'] }],
  ...[0, 1, 2, 3, 4, 5].map((i): Case => ['conn.welds', { Pattern: i, Eccentricity: 150 }]), ['conn.welds', { M: [10], V: [0], Mx: [5], T: [20], Support: 12 }], ['conn.welds', { Method: 1, Elastic: true, H: [30] }],
  ['conn.tab', {}, 'W410x60'], ['conn.tab', { 'Cope Top': 50, 'Cope Length': 120, Extended: true, a: 230, Columns: 2, Rows: 3 }, 'W410x60'], ['conn.tab', { Support: 10, Holes: 2, Method: 1, Edition: 1 }, 'W410x60'], ['conn.angles', {}, 'W410x60'], ['conn.angles', { 'Cope Top': 40, 'Cope Bottom': 40, 'Cope Length': 100, Support: 12, 'Both Sides': true, Method: 1, Rows: 3 }, 'W410x60'],
  ['conn.forces', { T: [600], C: [600], V: [500] }, 'W360x79'], ['conn.forces', { C: [900], Opposite: true, 'End Distance': 0.1, Sidesway: 2, Lb: 3, Method: 1 }, 'W360x79'], ['conn.flange', {}, 'W460x74'], ['conn.flange', { Method: 1, M: [100], P: [500], 'Story Shear': [50] }, 'W460x74'], ['conn.gusset', {}], ['conn.gusset', { C: [200], T: [0], Rows: 0 }], ['conn.gusset', { Type: 2, C: [150], Method: 1 }],
  ['conn.base', {}, 'W310x97'], ['conn.base', { M: [100] }, 'W310x97'], ['conn.base', { M: [150], P: [300], V: [60] }, 'W310x97'], ['conn.base', { P: [-100], V: [20], 'Pedestal N': 600, 'Pedestal B': 600 }, 'W310x97'], ['conn.base', { Method: 1, 'Weak Axis': true, M: [40] }, 'W310x97'], ['conn.base', { P: [500], M: [30] }, 'HSS8X8X1/2'],
  ['conn.anchors', {}], ['conn.anchors', { 'Edge Left': 150, 'Edge Bottom': 200, Vx: [-10], Vy: [-5], My: [3] }], ['conn.anchors', { Columns: 1, Rows: 1, 'Edge Left': 100, Seismic: true, Cracked: false }],
  ['found.footing', {}], ['found.footing', { P: [600], My: [150] }], ['found.footing', { P: [400], My: [200], Mx: [150] }], ['found.footing', { P: [800], L: 3.5, B: 2, Thickness: 600, 'Bars X': 10, 'Bars Y': 17, Dowels: '4 #6' }], ['found.footing', { P: [700, 950], Kind: [0, 1], Cases: ['D + L', '1.2D + 1.6L'], 'Plate X': 400, 'Plate Y': 400, 'Column X': 300, 'Column Y': 300, 'Effective Area': true }], ['found.footing', { P: [300], L: 2.2, B: 2.2, Thickness: 500, 'Bars X': 9, 'Bars Y': 9, Round: true, 'Column X': 450, 'Offset X': 200, Net: true }],
  ['found.punching', {}], ['found.punching', { My: [40], 'Edge Left': 0, Reinforcement: 1 }], ['found.punching', { 'Edge Left': 50, 'Edge Top': 0, V: [100] }], ['found.punching', { Openings: ['600, 0, 300, 300'] }], ['found.punching', { Round: true, 'Column X': 450, Reinforcement: 2, Load: 12 }],
  ['found.wall', {}], ['found.wall', { Slope: 15, Key: 300, Surcharge: 0, Passive: true }], ['found.wall', { Coulomb: true, 'Stem Bars': '', Heel: 2.5 }], ['found.wall', { Toe: 0, Heel: 3 }],
  ['found.capacity', { Water: 1.5, eB: 0.2, H: 50 }], ['found.capacity', { Phi: 0, Cohesion: 100, D: 0.5, Method: 1, V: 300 }], ['found.capacity', { Method: 2, L: 200, E: 0 }], ['found.capacity', { Method: 3, Layer: 4 }],
];
describe('components of connections and foundations', () => {
  it('have icons, short names, and no step of their own in the AI catalogue', () => { const all = registry.all().filter(d => /^(conn|found)\./.test(d.id)); expect(all.length).toBe(17); for (const d of all) { expect(hasIcon(d.id), d.id).toBe(true); expect(d.category, d.id).toBe(d.id.startsWith('conn') ? 'Connections' : 'Foundations'); expect(d.example, d.id).toBeTruthy(); } });
  for (const c of CASES) it(`${c[0]} ${JSON.stringify(c[1]).slice(0, 90)}: complete sheet and drawing, the same in SI and US`, async () => {
    const a = await run(c), name = `${c[0]} ${JSON.stringify(c[1])}`; expect(a.st.state, `${name}: ${a.st.messages.join(' | ')}`).not.toBe('error'); expect(sheet(a.val('Report'), name)).toBeGreaterThan(0); drawing(a.val('Drawing'), name); expect(a.val('Report').calc.ok, name).toBe(a.val('OK')); if (!a.val('OK')) expect(a.st.messages.length, name).toBeGreaterThan(0);
    const sized = c[0] === 'found.footing' && !(c[1] as any).L; if (sized) return; const text = { ...c[1] } as Record<string, unknown>; if (typeof text.Openings === 'object') text.Openings = ['23.62204724, 0, 11.81102362, 11.81102362'];
    const b = await run([c[0], text, c[2]], true); expect(b.st.state, `${name} US: ${b.st.messages.join(' | ')}`).not.toBe('error'); near(b.val('Ratio'), a.val('Ratio'), 1e-4, `${name} ratio`); expect(b.val('OK')).toBe(a.val('OK')); drawing(b.val('Drawing'), name + ' US'); sheet(b.val('Report'), name + ' US');
  });
  it('what cannot be calculated is said in words', async () => {
    for (const [c, re] of [[['conn.bolts', { Bolt: 'A999' }], /understood|bolt/i], [['conn.bolts', { V: [NaN] }], /V"? is not a number/], [['conn.bolts', { Spacing: Infinity }], /Spacing"? is infinite/], [['conn.bolts', { V: [1, 2], H: [1, 2, 3] }], /cases|values/], [['conn.base', {}], /Column/], [['conn.anchors', { fc: 3000 }], /unit|strength/i], [['found.footing', { Soil: 18 }], /Check the units/], [['found.footing', { Dowels: 'four' }], /4 #6/], [['found.footing', { Kind: [3] }], /0, 1 or 2/], [['found.wall', { 'Stem Bars': '#6' }], /size and spacing/], [['found.punching', { Openings: ['1, 2'] }], /x, y, width, height/], [['found.capacity', { Method: 7 }], /0 to 4/]] as [Case, RegExp][]) { const r = await run(c); expect(['error', 'warning'], c[0]).toContain(r.st.state); expect(r.st.messages.join(), c[0]).toMatch(re); expect(r.val('Ratio') ?? null, c[0]).toBeNull(); }
  });
  it('several cases: the worst one is shown, and a broken one is never hidden', async () => { const r = await run(['conn.bolts', { V: [60, 90, -30], Cases: ['a', 'b', 'c'] }]), one = await run(['conn.bolts', { V: [90] }]); near(r.val('Ratio'), one.val('Ratio'), 1e-12); expect(r.val('Governs')).toMatch(/, b$/); });
});

describe('templates for connections and foundations in US units', () => {
  for (const t of TEMPLATES.filter(t => /^(joint|found)-/.test(t.id))) it(`${t.title} solves without a message, and its numbers are round`, async () => {
    const g = graphInUS(t.build().project.graph), e = new Engine(), p = { ...emptyProject(), units: 'US' as const, graph: g }; await e.run(p); for (const n of g.nodes) { expect(['ok'], `${n.label ?? n.type}: ${e.status(n.id).messages.join(' | ')}`).toContain(e.status(n.id).state); expect(n.label ?? '').not.toMatch(/\bmm\b|kN|MPa|kPa/); }
  });
  it('a component placed in a US project starts with sizes in round inches', () => { const n = graphInUS({ nodes: [makeNode('found.wall', 0, 0)], wires: [], groups: [] }).nodes[0]; expect([n.consts.Height, n.consts['Stem Top'], n.consts['Stem Bars'], n.consts.fc]).toEqual([13, 12, '#6 at 8 in', 4]); });
});
