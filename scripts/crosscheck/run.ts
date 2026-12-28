/**
 * Compares Nodal with OpenSees on random models: npx tsx scripts/crosscheck/run.ts [first seed] [number] [python]
 * Writes scripts/crosscheck/results/random-models.json (one row per model) and prints a summary with the worst cases.
 */
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomModel, RandomModel } from './random-models';
import { compareCase, compareModes } from './compare';
import { runBatch, Job } from './opensees';
import { openSeesScript } from '../../src/io/opensees';
import { solveStatic, solveModal } from '../../src/fe/analysis';
import type { FEResult } from '../../src/fe/system';

const HERE = dirname(fileURLToPath(import.meta.url)), [first = 1, count = 1000] = process.argv.slice(2, 4).map(Number), python = process.argv[4] ;
const MODES = 6, TOL = 1e-6;
interface Row { x: RandomModel; stat?: FEResult; modal?: FEResult; error?: string; exportError?: string }
const rows: Row[] = [], jobs: Job[] = [];
for (let seed = first; seed < first + count; seed++) {
  const row: Row = { x: randomModel(seed) };
  rows.push(row);
  try { row.stat = solveStatic(row.x.model); } catch (e) { row.error = (e as Error).message; }
  try { row.modal = solveModal(row.x.model, { kind: 'modal', modes: MODES, consistentMass: row.x.consistent }); } catch (e) { if (!/no mass/.test((e as Error).message)) row.error ??= (e as Error).message; }
  try { jobs.push({ seed, script: openSeesScript(row.x.model, { modes: MODES, consistentMass: row.x.consistent }), modal: !!row.modal }); } catch (e) { row.exportError = (e as Error).message; }
}
const ops = runBatch(jobs, python);

const table: Record<string, unknown>[] = [], worst = { disp: [0, 0], reactions: [0, 0], members: [0, 0], springs: [0, 0], frequency: [0, 0], shape: [0, 0] } as Record<string, number[]>, coverage = new Map<string, number>(), bad: string[] = [];
let same = 0, unstable = 0, sets = 0, modes = 0, otherMass = 0;
for (const { x, stat, modal, error, exportError } of rows) {
  const o = ops.get(x.seed), mech = !o || !!o.error || !(o.rcond! > 1e-13);
  const base = { seed: x.seed, kind: x.kind, nodes: x.model.nodes.length / 3, members: x.model.beams.length };
  if (exportError && !error) { bad.push(`seed ${x.seed} (${x.kind}): export: ${exportError}`); continue; }
  if (error || mech) {
    if (error && mech) { unstable++; table.push({ ...base, unstable: true }); } else bad.push(`seed ${x.seed} (${x.kind}): Nodal says ${error ?? 'stable'}; OpenSees says ${o?.error ?? `rcond ${o?.rcond?.toExponential(1)}`}`);
    continue;
  }
  const e: Record<string, number> = { disp: 0, reactions: 0, members: 0, springs: 0 };
  for (const c of stat!.cases) { const d = compareCase(x.model, c, o!.cases![c.name]); sets++; for (const k of ['disp', 'reactions', 'members', 'springs'] as const) if (!(d[k] <= e[k])) e[k] = d[k]; }
  if (x.sameMass && modal) { const f = compareModes(modal!, o!.modes!); modes += f.count; e.frequency = f.frequency; e.shape = f.shape; } else otherMass++;
  for (const [k, q] of Object.entries(e)) if (!(q <= worst[k][0])) worst[k] = [q, x.seed];
  for (const k of x.features) coverage.set(k, (coverage.get(k) ?? 0) + 1);
  if (Object.values(e).every(q => q < TOL)) same++; else bad.push(`seed ${x.seed} (${x.kind}; ${x.features.slice(1).join(', ')}; rcond ${o!.rcond!.toExponential(1)}): ${Object.entries(e).map(([k, q]) => `${k} ${q.toExponential(1)}`).join(', ')}`);
  table.push({ ...base, equations: o!.equations, loadSets: stat!.cases.length, ...Object.fromEntries(Object.entries(e).map(([k, q]) => [k, Number(q.toExponential(1))])) });
}
const summary = { models: count, firstSeed: first, tolerance: TOL, compared: same, flaggedUnstableByBoth: unstable, differing: bad.length, loadSets: sets, modes, modalNotComparable: otherMass, worst: Object.fromEntries(Object.entries(worst).map(([k, [q, s]]) => [k, { error: Number(q.toExponential(2)), seed: s }])), coverage: Object.fromEntries([...coverage].sort((a, b) => b[1] - a[1])) };
console.log(JSON.stringify(summary, null, 1)); console.log(bad.slice(0, 40).join('\n'));
if (!process.env.DRY) writeFileSync(join(HERE, 'results', 'random-models.json'), `{"summary":${JSON.stringify(summary)},\n"models":[\n${table.map(t => JSON.stringify(t)).join(',\n')}\n]}\n`);
