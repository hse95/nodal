/** The written-out calculations of the section components: every formula can be typeset, no number is missing, and failures are said in words. */
import { describe, it, expect } from 'vitest';
import katex from 'katex';
import '../src/components';
import { Engine, registry } from '../src/core/graph';
import { GB } from '../src/examples';
import type { TableValue } from '../src/core/types';

const check = (t: TableValue, name: string) => { let n = 0; for (const text of [t.title ?? '', ...t.head, ...t.rows.flat(), t.foot ?? '', ...(t.calc?.given.flat() ?? [])]) { expect(text, name).not.toMatch(/NaN|undefined|Infinity|\[object/); expect((text.match(/\$/g) ?? []).length % 2, `${name}: ${text}`).toBe(0); for (const m of text.matchAll(/\$([^$]+)\$/g)) { n++; expect(() => katex.renderToString(m[1], { throwOnError: true }), `${name}: ${m[1]}`).not.toThrow(); } } return n; };
/** One component behind a section in an SI or US project, for many settings. */
async function reports(type: string, cases: Record<string, unknown>[], sec: Record<string, unknown>, shape: [string, Record<string, unknown>] = ['fe.sec.rect', { Width: 14, Depth: 24 }]) {
  const g = new GB('t', '', 'US'); if (type !== 'fe.rc.development' && type !== 'fe.composite') { g.n('s', shape[0], 0, 0, { consts: shape[1] as any }); g.n('rc', 'fe.rc.section', 1, 0, { consts: { fc: 5, fy: 60, fpu: 270, 'Side Cover': 1.5, 'Strand Spacing': 1.5, ...sec } as any }); g.w('s', 'rc', 'Section'); } if (type === 'fe.composite') g.n('rc', 'fe.sec.aisc', 0, 0, { consts: { Name: 'W21x50' } });
  cases.forEach((c, i) => { g.n('x' + i, type, 2, 3 * i, { consts: c as any }); if (type !== 'fe.rc.development') g.w('rc', 'x' + i, 'Section'); }); const e = new Engine(); await e.run(g.p); return cases.map((_, i) => { const st = e.status(g.ids['x' + i]), outs = registry.get(type)!.outputs; expect(st.state, `${type} ${i}: ${st.messages.join(' | ')}`).not.toBe('error'); return { st, tables: outs.flatMap((p, j) => (p.name === 'Report' || p.name === 'Table' ? [e.outputs(g.ids['x' + i])[j].first() as TableValue] : [])) }; });
}
const BARS = { Bars: ['bottom 4 #9 at 3', 'top 2 #6 at 2.5'] }, PS = { Strands: ['6 x 0.5 at 4'], 'Effective Stress': 160, ...BARS };

describe('reports of the section components', () => {
  it('shear, torsion, slender columns, development, composite beam, unbonded tendons: typeset and complete', async () => {
    const U3 = { fyt: 60 }, sway = { Pu: 200, Length: [14], My: [40, -60], Sway: true, 'k Sway': [1.4], 'My Sway': [50, -70] }; let n = 0;
    const all = [
      ...await reports('fe.rc.shear', [{ ...U3 }, { ...U3, Vu: 20 }, { ...U3, Vu: 60, Stirrups: '#4 2 legs at 8', Nu: 30 }, { ...U3, Vu: 300, Stirrups: '#4 2 legs at 20' }, { fyt: 80, Vu: 90, Stirrups: '#6 4 legs at 3', Direction: 1 }, { ...U3, Vu: 20, Member: 1, Nu: 900 }], BARS),
      ...await reports('fe.rc.shear', [{ ...U3, Vu: 40, Mu: 100 }, { ...U3, Vu: 40, Mu: 100, Detailed: true, Vd: 5, Md: 20, 'End Distance': 1 }, { ...U3, Vu: 40, Mu: 0, Detailed: true }, { ...U3, Vu: 40, Mu: 100, 'End Distance': 1.5, Stirrups: '#4 2 legs at 12' }, { ...U3, Direction: 1, Vu: 10, Mu: 10 }], PS),
      ...await reports('fe.rc.shear', [{ ...U3, Vu: 40, Stirrups: '#4 2 legs at 6' }], { Bars: ['around 8 #8 at 2.5'] }, ['fe.sec.circle', { Diameter: 24 }]),
      ...await reports('fe.rc.torsion', [{ ...U3, Stirrups: '#4 2 legs at 5', Tu: 2, Vu: 20, Cover: 1.5 }, { ...U3, Stirrups: '#4 2 legs at 5', Tu: 40, Vu: 40, Cover: 1.5, Compatibility: true, 'Long Steel': 2 }, { ...U3, Stirrups: '#4 4 legs at 9', Tu: 90, Vu: 90, Cover: 1.5, Nu: 50 }], BARS), ...await reports('fe.rc.torsion', [{ ...U3, Stirrups: '#4 2 legs at 5', Tu: 40, Vu: 40, Mu: 100, Cover: 1.5 }], PS),
      ...await reports('fe.rc.torsion', [{ ...U3, Stirrups: '#5 2 legs at 6', Tu: 100, Vu: 40, Cover: 1.5 }], { Bars: ['bottom 8 #8 at 2.5'] }, ['fe.sec.rhs', { Width: 40, Depth: 40, Wall: 10, Thickness: 10 }]),
      ...await reports('fe.rc.slender', [{ Pu: 200, Length: [8], My: [50] }, { Pu: 300, Length: [18, 16], My: [40, 60], Mz: [10], Stiffness: 1 }, { Pu: 300, Length: [18], Stiffness: 3, Transverse: true, My: [90, 20] }, { ...sway, Q: [0.1] }, { ...sway, 'Sum Pu': [4000], 'Sum Pc': [20000] }, { Pu: 300, Length: [24, 1], My: [20] }], BARS),
      ...await reports('fe.rc.development', [{ fc: 4, fy: 60, Cover: 2, Spacing: 6 }, { Bar: '#14', fc: 12, fy: 80, Cover: 2, Spacing: 5, Epoxy: true, 'Top Bar': true, Atr: 0.4, 'Atr Spacing': 6, Bars: 3, 'Comp Ties': true, 'Hook Ties': true }], {}),
      ...await reports('fe.composite', [0, 1].map(m => ({ Fy: 50, Span: 45, 'Slab Left': 5, 'Slab Right': 5, Concrete: 4.5, 'Rib Height': 3, 'Rib Width': 6, fc: 4, Density: 145, Studs: 23, 'Stud Diameter': 0.75, 'Stud Length': 4.5, Fu: 65, Mu: 500, Method: m, ...(m ? { Vu: 40, 'Wet Moment': 600, 'Wet Length': 15 } : {}) })), {}),
      ...await reports('fe.rc.strength', [{ Mu: 100 }, { Mu: 100, Direction: 1 }], { Strands: ['4 x 0.5 unbonded at 4'], 'Effective Stress': 160, 'Span/Depth': 20, ...BARS }), ...await reports('fe.rc.cracked', [{ My: 200 }], { Strands: ['4 x 0.5 unbonded at 4'], 'Effective Stress': 160, 'Span/Depth': 20, ...BARS }),
    ]; all.forEach((r, i) => r.tables.forEach(t => { n += check(t, `${i} ${t.title}`); if (t.calc && !t.calc.ok) { expect(t.summary, t.title).toMatch(/not OK/); if (!/bending|compression at/i.test(t.title!)) expect(r.st.messages.length, t.title).toBeGreaterThan(0); } })); expect(n).toBeGreaterThan(500);
  });
});
