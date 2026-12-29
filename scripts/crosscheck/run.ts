/**
 * Compares Nodal with OpenSees on random models:
 *   npx tsx scripts/crosscheck/run.ts [first seed] [number] [python with openseespy]
 * Writes scripts/crosscheck/results/random-models.json (one row per model) and prints a summary with the worst cases.
 * With APPEND=1 the rows are added to those of an earlier run, so that a long run can be made in parts.
 */
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomModel } from './random-models';
import { compareCase, compareModes } from './compare';
import { runBatch, Job } from './opensees';
import { openSeesScript } from '../../src/io/opensees';
import { solveStatic, solveModal } from '../../src/fe/analysis';
import type { FEResult } from '../../src/fe/system';

const [first = 1, count = 1000] = process.argv.slice(2, 4).map(Number), python = process.argv[4], MODES = 6, TOL = 1e-6;
const FILE = join(dirname(fileURLToPath(import.meta.url)), 'results', 'random-models.json');
const QUANTITIES = ['disp', 'reactions', 'members', 'springs', 'frequency', 'shape'] as const;
interface Row { seed: number; kind: string; nodes: number; elements: number; equations?: number; loadSets?: number; modes?: number; unstable?: true; differs?: string; refused?: string; [k: string]: unknown }

const rows: Row[] = process.env.APPEND && existsSync(FILE) ? (JSON.parse(readFileSync(FILE, 'utf8')).models as Row[]).filter(r => r.seed < first || r.seed >= first + count) : [];
const e1 = (x: number) => Number(x.toExponential(1));
for (let from = first; from < first + count; from += 100) {
  const jobs: Job[] = [], solved = new Map<number, { stat?: FEResult; modal?: FEResult; error?: string; exportError?: string }>();
  for (let seed = from; seed < Math.min(from + 100, first + count); seed++) {
    const x = randomModel(seed), s: { stat?: FEResult; modal?: FEResult; error?: string; exportError?: string } = {};
    solved.set(seed, s);
    try { s.stat = solveStatic(x.model); } catch (e) { s.error = (e as Error).message; }
    try { s.modal = solveModal(x.model, { kind: 'modal', modes: MODES, consistentMass: x.consistent }); } catch (e) { if (!/no mass/.test((e as Error).message)) s.error ??= (e as Error).message; }
    try { jobs.push({ seed, script: openSeesScript(x.model, { modes: MODES, consistentMass: x.consistent }), modal: !!s.modal && x.sameMass }); } catch (e) { s.exportError = (e as Error).message; }
  }
  const ops = runBatch(jobs, python);
  for (const [seed, { stat, modal, error, exportError }] of solved) {
    const x = randomModel(seed), o = ops.get(seed), row: Row = { seed, kind: x.kind, nodes: x.model.nodes.length / 3, elements: x.model.beams.length };
    rows.push(row);
    // A mechanism shows in OpenSees as a failed solution or as a stiffness matrix that is singular to rounding error.
    const mechanism = !o || !!o.error || !(o.rcond! > 1e-13);
    if (exportError && error === exportError) { row.refused = error; continue; }                 // a load in a direction without stiffness: neither program can carry it
    if (exportError && !error) { row.differs = `export: ${exportError}`; continue; }
    if (error && mechanism) { row.unstable = true; continue; }
    if (error || mechanism) { row.differs = `Nodal: ${error ?? 'stable'}; OpenSees: ${o?.error ?? `reciprocal condition number ${o?.rcond?.toExponential(1)}`}`; continue; }
    const e: Record<string, number> = { disp: 0, reactions: 0, members: 0, springs: 0 };
    for (const c of stat!.cases) { const d = compareCase(x.model, c, o!.cases![c.name]); for (const k of ['disp', 'reactions', 'members', 'springs'] as const) if (!(d[k] <= e[k])) e[k] = d[k]; }
    if (o!.modes) { const f = compareModes(modal!, o!.modes); row.modes = f.count; e.frequency = f.frequency; e.shape = f.shape; }
    row.equations = o!.equations; row.loadSets = stat!.cases.length;
    for (const [k, q] of Object.entries(e)) row[k] = e1(q);
    if (!Object.values(e).every(q => q < TOL)) row.differs = `${x.features.join(', ')}; reciprocal condition number ${o!.rcond!.toExponential(1)}`;
  }
}
rows.sort((a, b) => a.seed - b.seed);
const same = rows.filter(r => !r.unstable && !r.differs && !r.refused), coverage = new Map<string, number>();
for (const r of same) for (const f of randomModel(r.seed).features) coverage.set(f, (coverage.get(f) ?? 0) + 1);
const sum = (k: 'loadSets' | 'modes') => same.reduce((s, r) => s + (r[k] ?? 0), 0);
const summary = {
  models: rows.length, tolerance: TOL, agree: same.length, unstableInBoth: rows.filter(r => r.unstable).length, loadWithoutStiffness: rows.filter(r => r.refused).length, differ: rows.filter(r => r.differs).length, loadSets: sum('loadSets'), modes: sum('modes'),
  largestModel: { equations: Math.max(...same.map(r => r.equations ?? 0)), lineElements: Math.max(...same.map(r => r.elements)) },
  worst: Object.fromEntries(QUANTITIES.map(k => { let w: Row | null = null; for (const r of rows) if (typeof r[k] === 'number' && (!w || (r[k] as number) > (w[k] as number))) w = r; return [k, w ? { error: w[k], seed: w.seed } : null]; })),
  coverage: Object.fromEntries([...coverage].sort((a, b) => b[1] - a[1])),
};
console.log(JSON.stringify(summary, null, 1)); for (const r of rows.filter(q => q.differs).slice(0, 40)) console.log(JSON.stringify(r));
if (!process.env.DRY) writeFileSync(FILE, `{"summary":${JSON.stringify(summary)},\n"models":[\n${rows.map(r => JSON.stringify(r)).join(',\n')}\n]}\n`);
