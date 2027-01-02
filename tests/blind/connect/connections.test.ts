/**
 * Blind test of the components for connections and foundations: connections-cases.json was written without sight of the program and is compared here unchanged.
 * Every expected value is one test. Values that differ are in KNOWN with the reason and must go on failing; values that were not run are in NOT_RUN and are skipped.
 * BLIND_OUT=file writes all numbers as JSON; BLIND_ONLY=ID,ID runs some cases.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { RUN, EXTRA, Got } from './connections-runs';
import { KNOWN, NOT_RUN } from './connections-known';

const raw = readFileSync(new URL('./connections-cases.json', import.meta.url), 'utf8'), cases = JSON.parse(raw) as any[], done: any[] = [], only = process.env.BLIND_ONLY?.split(',');
afterAll(() => { if (process.env.BLIND_OUT) writeFileSync(process.env.BLIND_OUT, JSON.stringify({ done, EXTRA }, null, 1)); });
it('the cases are the ones that were handed over, and each has a way to be run', () => { expect(createHash('sha256').update(raw).digest('hex')).toBe('982eeb830113946ee6cf92a1533accaf1f9aba912a50727e38405bb8bf491a68'); expect(cases.map(c => c.id).filter(id => !RUN[id])).toEqual([]); });
for (const c of cases) if (!only || only.includes(c.id)) describe(`${c.id} ${c.title}`, () => {
  let all: Promise<Got[]> | undefined; const got = () => (all ??= RUN[c.id](c));
  c.expected.forEach((e: any, i: number) => {
    const key = `${c.id}/${i}`, why = KNOWN[key], not = NOT_RUN[key];
    (not ? it.skip : why ? it.fails : it)(`${e.name}${why || not ? ` [${why ?? not}]` : ''}`, async () => {
      const r = await got(), g = r[i]; expect(r.length).toBe(c.expected.length); done.push({ id: c.id, i, name: e.name, value: e.value, unit: e.unit, tol: e.tolerance_percent, got: g });
      if (typeof g === 'number') { const d = e.value === 0 ? Math.abs(g) * 100 : Math.abs(g / e.value - 1) * 100; expect(d, `${g} against ${e.value} ${e.unit}`).toBeLessThanOrEqual(e.tolerance_percent + 1e-9); } else { expect(g, 'not run, and not listed').not.toBeNull(); expect(g!.ok, g!.note).toBe(true); }
    }, 300000);
  });
});
