/**
 * Writes the models of the laboratory tests (src/experiments) with their analyses as JSON for experiments_opensees.py.
 * Usage: npx vite-node scripts/crosscheck/experiments_export.mts out-folder
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { EXPERIMENTS, setupOf, simulate } from '../../src/experiments/runner';

const dir = process.argv[2] ?? '/tmp/exp'; mkdirSync(dir, { recursive: true });
for (const e of EXPERIMENTS) for (const s of e.specimens) {
  const { model, nl, sign } = setupOf(e, s), r = simulate(e, s);
  writeFileSync(`${dir}/${e.id} ${s.name}.json`, JSON.stringify({ id: e.id, name: s.name, model: { ...model, warnings: [] }, nl, sign, result: { d: r.d, f: r.f } }));
  console.log(e.id, s.name, r.d.length, 'points', r.complete ? '' : 'stopped early');
}
