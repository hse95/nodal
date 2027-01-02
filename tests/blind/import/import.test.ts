/**
 * Blind test of the model import and of the files for the assistant: solids-cases.json and files/ were written without sight of the program and are
 * compared here unchanged. Only the cases I.. and F.. are run; the S.. cases (stress analysis of solids) belong to another run.
 * Every expected value is one test. A value the program cannot give passes only if the program says so. Skipped: needs an AI, a browser
 * (e2e/blind-import.spec.ts) or the solid mesher. BLIND_OUT=file writes all numbers as JSON; BLIND_ONLY=ID,ID runs some cases; BLIND_LARGE=folder runs the large files.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { EXTRA, Out, RUN } from './runs';
import { KNOWN } from './known';

const cases = (JSON.parse(readFileSync(new URL('./solids-cases.json', import.meta.url), 'utf8')) as any[]).filter(c => /^[IF]/.test(c.id)), done: any[] = [], only = process.env.BLIND_ONLY?.split(',');
afterAll(() => { if (process.env.BLIND_OUT) writeFileSync(process.env.BLIND_OUT, JSON.stringify({ done, EXTRA }, null, 1)); });
it('every case has a way to be run', () => { expect(cases.map(c => c.id).filter(id => !RUN[id])).toEqual([]); expect(cases.length).toBe(46); });
for (const c of cases) if (!only || only.includes(c.id)) describe(`${c.id} ${c.title}`, () => {
  let all: Promise<Out[]> | undefined; const got = () => (all ??= RUN[c.id](c));
  c.expected.forEach((e: any, i: number) => {
    const why = KNOWN[`${c.id}/${i}`];
    (why ? it.fails : it)(`${e.name}${why ? ` [${why}]` : ''}`, async ctx => {
      const r = await got(), g = r[i]; expect(r.length).toBe(c.expected.length); done.push({ id: c.id, i, name: e.name, value: e.value, unit: e.unit, tol: e.tolerance_percent, got: g });
      if (typeof g !== 'number' && 'skip' in g) { ctx.skip(); return; }
      if (typeof g === 'number') { const d = e.value === 0 ? Math.abs(g) : Math.abs(g / e.value - 1) * 100; expect(d, `${g} against ${e.value} ${e.unit}`).toBeLessThanOrEqual(Math.max(e.tolerance_percent, 1e-7)); }
      else if ('ok' in g) expect(g.ok, g.note).toBe(true); else expect(g.said, `not supported and not said: ${g.no}`).toBe(true);
    }, 300000);
  });
});
