/**
 * Blind test of meshed solids: solids-cases.json was written without sight of the program and is compared here unchanged
 * (the cases S01 to S54; import, files and assistant cases of the same set belong to other tests).
 * Every expected value is one test, at the finest element size the case names. A value the program cannot give passes only if
 * the program refuses or has no input for it.
 * BLIND_OUT=file writes all numbers as JSON; BLIND_ONLY=ID,ID runs some cases; BLIND_MESH=default takes Mesh Solid without any
 * size, BLIND_MESH=half one more halving.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { RUN1, EXTRA, Got, Level } from './runs1';
import { RUN2 } from './runs2';
import { KNOWN, ABS } from './known';

const RUN = { ...RUN1, ...RUN2 }, level = (process.env.BLIND_MESH ?? 'fine') as Level, done: any[] = [], only = process.env.BLIND_ONLY?.split(',');
const cases = (JSON.parse(readFileSync(new URL('../import/solids-cases.json', import.meta.url), 'utf8')) as any[]).filter(c => c.id[0] === 'S');
afterAll(() => { if (process.env.BLIND_OUT) writeFileSync(process.env.BLIND_OUT, JSON.stringify({ level, done, EXTRA }, null, 1)); });
it('every case has a way to be run', () => { expect(cases.map(c => c.id).filter(id => !RUN[id])).toEqual([]); });
/** Left out unless named in BLIND_ONLY. */
/** Cases that take longer than about 12 s are left out of the normal run; BLIND_ALL=1 runs them too, BLIND_ONLY=ID runs one (S41: 45 minutes for 21,742 nodes). */
const SLOW = new Set(['S41', 'S04', 'S19', 'S20', 'S24', 'S28', 'S30', 'S33', 'S34', 'S35', 'S36', 'S37', 'S38', 'S40', 'S48', 'S50', 'S51', 'S52', 'S53']);
for (const c of cases) if (!only || only.includes(c.id)) (SLOW.has(c.id) && !only && !(process.env.BLIND_ALL && c.id !== 'S41') ? describe.skip : describe)(`${c.id} ${c.title}`, () => {
  let all: Promise<Got[]> | undefined; const got = () => (all ??= RUN[c.id](c, level));
  c.expected.forEach((e: any, i: number) => {
    const key = `${c.id}/${i}`, why = level === 'fine' ? KNOWN[key] : undefined;
    (why ? it.fails : it)(`${e.name}${why ? ` [${why}]` : ''}`, async () => {
      const r = await got(), g = r[i]; expect(r.length).toBe(c.expected.length); done.push({ id: c.id, i, name: e.name, value: e.value, unit: e.unit, tol: e.tolerance_percent, got: g });
      if (typeof g !== 'number') { if ('ok' in g) expect(g.ok, g.note).toBe(true); else expect(g.said, `not supported and not said: ${g.no}`).toBe(true); return; }
      if (e.value === 0) { expect(ABS[key], 'absolute limit').toBeDefined(); expect(Math.abs(g), e.name).toBeLessThanOrEqual(ABS[key]); } else expect(Math.abs(g / e.value - 1) * 100, `${g} against ${e.value} ${e.unit}`).toBeLessThanOrEqual(e.tolerance_percent);
    }, 1800000);
  });
});
