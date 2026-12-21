/**
 * Score saved sketch readings again with the current code (no model): node rescore.js <readings.jsonl> <cases.json>.
 * Each line: { c: case id, l: look answer, n: numbers answer }. Answers in older formats are brought up to date.
 */
import { readFileSync } from 'node:fs';
import { sketchToForm } from '../../src/ai/basic/sketch';
import { score } from '../../src/ai/basic/form';
import { sketchChecks } from './checks';

const [, , runsPath, casesPath, verbose] = process.argv;
const cases = new Map((JSON.parse(readFileSync(casesPath, 'utf8')) as any[]).map(c => [c.id, c]));
const runs = readFileSync(runsPath, 'utf8').trim().split('\n').map(l => JSON.parse(l));
const byKind: Record<string, [number, number]> = {}, fields: Record<string, number> = {};
let ok = 0;
for (const r of runs) {
  const c = cases.get(r.c); if (!c) continue;
  const n = { ...r.n };
  for (const k of ['point_loads']) if (Array.isArray(n[k])) n[k] = n[k].map((p: any) => typeof p === 'number' ? p : p?.value ?? 0);
  const f = sketchToForm(r.l, n), sc = score(f, sketchChecks(c.truth));
  byKind[c.kind] ??= [0, 0]; byKind[c.kind][1]++; if (sc.correct) { byKind[c.kind][0]++; ok++; }
  for (const x of sc.failed) fields[c.kind + '.' + x.field] = (fields[c.kind + '.' + x.field] ?? 0) + 1;
  if (verbose && !sc.correct) console.log(r.c, c.kind, sc.failed.map(x => `${x.field}: got ${JSON.stringify(x.got)}, want ${x.want}`).join(' / '));
}
console.log(`${ok}/${runs.length}`, JSON.stringify(byKind));
console.log(Object.entries(fields).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', '));
