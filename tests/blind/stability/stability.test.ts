/**
 * Blind test of the buckling features: stability-cases.json was written without sight of the program and is compared here unchanged.
 * Every expected value is one test. A value the program cannot give passes only if the program refuses or has no input for it.
 * BLIND_OUT=file writes all numbers as JSON; BLIND_ONLY=ID,ID runs some cases.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { RUN, EXTRA, Got, otherRoutes, nodeAgainstLine } from './runs';
import { MO, CH, EU, STEEL, S1, member, frame, buckling } from './kit';
import { KNOWN } from './known';

const cases = JSON.parse(readFileSync(new URL('./stability-cases.json', import.meta.url), 'utf8')) as any[], done: any[] = [], only = process.env.BLIND_ONLY?.split(',');
afterAll(() => { if (process.env.BLIND_OUT) writeFileSync(process.env.BLIND_OUT, JSON.stringify({ done, EXTRA }, null, 1)); });
it('every case has a way to be run', () => { expect(cases.map(c => c.id).filter(id => !RUN[id])).toEqual([]); });
for (const c of cases) if (!only || only.includes(c.id)) describe(`${c.id} ${c.title}`, () => {
  let all: Promise<Got[]> | undefined; const got = () => (all ??= RUN[c.id](c, cases));
  c.expected.forEach((e: any, i: number) => {
    const why = KNOWN[`${c.id}/${i}`];
    (why ? it.fails : it)(`${e.name}${why ? ` [${why}]` : ''}`, async () => {
      const r = await got(), g = r[i]; expect(r.length).toBe(c.expected.length); done.push({ id: c.id, i, name: e.name, value: e.value, unit: e.unit, tol: e.tolerance_percent, own: e.own_solution, got: g });
      if (typeof g === 'number') { if (e.tolerance_percent == null) { expect(Number.isFinite(g)).toBe(true); return; } expect(Math.abs(g / e.value - 1) * 100, `${g} against ${e.value} ${e.unit}`).toBeLessThanOrEqual(e.tolerance_percent); } else if ('ok' in g) expect(g.ok, g.note).toBe(true); else expect(g.said, `not supported and not said: ${g.no}`).toBe(true);
    }, 300000);
  });
});
if (!only || only.includes('ROUTES')) describe('the same cases by another route', () => {
  it('Member Buckling From Result and Buckling Analysis with Warping and Twist', async () => {
    const r = await otherRoutes(); EXTRA['other routes'] = r; const miss: string[] = []; for (const [id, i, route, x] of r) { const e = cases.find(c => c.id === id).expected[i], d = 100 * Math.abs(x / e.value - 1); if (d > e.tolerance_percent) miss.push(`${id}/${i} ${route}`); }
    expect(miss).toEqual(['COL-06/1 Buckling Analysis, Warping and Twist']);      // the section constants of the reference, see known.ts
  }, 300000);
  it('a number typed for a warping spring is refused', async () => { expect((await member(S1, STEEL, { Spans: [6], Start: 'fork warping 22' })).messages.join()).toMatch(/"22" is not known/); });
  it('a level member: a load at a node and the same load as a short line load', async () => { for (const s of [MO, CH]) { const [a, b] = await nodeAgainstLine(s, EU, false, [0, 0, -10]); expect(Math.abs(a / b - 1)).toBeLessThan(1e-4); } });
  // Finding: the load at the node acts at the centroid here, although the result says "Loads act at the shear center".
  it('a standing member with unequal flanges', async () => { const [a, b] = await nodeAgainstLine(MO, EU, true, [-10, 0, 0]); EXTRA['node and line load, standing'] = [a, b]; expect(Math.abs(a / b - 1)).toBeLessThan(0.01); });
  it('a level channel loaded sideways', async () => { const [a, b] = await nodeAgainstLine(CH, STEEL, false, [0, 10, 0]); EXTRA['node and line load, sideways'] = [a, b]; expect(Math.abs(a / b - 1)).toBeLessThan(0.01); });
  it('a level beam with unequal flanges whose loaded node is a joint with a very soft cross member, Load Height 0: 51.7 kN at the shear center', async () => {
    const r = await buckling(frame({ mat: EU, secs: { s: MO, c: { type: 'fe.sec.generic', consts: { A: 0.1, Iy: 0.001, Iz: 0.001, J: 0.001 } } }, pts: { a: [0, 0, 0], m: [3, 0, 0], b: [6, 0, 0], q: [3, 3, 0] }, members: [['B', 'a', 'm', 's'], ['B', 'm', 'b', 's'], ['X', 'm', 'q', 'c']], sup: [['a', 'ux uy uz rx'], ['b', 'uy uz rx'], ['q', 'ux uz rx ry rz']], loads: [['m', '0, 0, -10']] }), { 'Warping and Twist': true, 'Load Height': 0 });
    EXTRA['load on a joint'] = [10 * r.factors[0], r.info]; expect(Math.abs(10 * r.factors[0] / 51.66 - 1)).toBeLessThan(0.02);
  });
});
