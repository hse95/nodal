/**
 * Writes tests/fixtures/opensees-models.json: small random models with the answers of OpenSees, so that the unit tests
 * notice a change of results without OpenSees. Run it again only when the generator or the exporter changes:
 *   npx tsx scripts/crosscheck/fixture.ts [python with openseespy]
 */
import { writeFileSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { randomModel } from './random-models';
import { runBatch, Job } from './opensees';
import { openSeesScript } from '../../src/io/opensees';
import type { FEModel } from '../../src/fe/model';

const HERE = dirname(fileURLToPath(import.meta.url)), python = process.argv[2] ?? 'python3', COUNT = 32;
interface Row { seed: number; nodes: number; differs?: string; refused?: string; unstable?: true }
const rows = (JSON.parse(readFileSync(join(HERE, 'results', 'random-models.json'), 'utf8')).models as Row[]);
// Small models first; each one kept must bring a pair of features that is not covered yet.
const seen = new Set<string>(), picked: number[] = [];
const small = rows.filter(r => !r.differs && !r.refused && !r.unstable && r.nodes <= 10).map(r => ({ seed: r.seed, f: randomModel(r.seed).features }));
const pairs = (f: string[]) => f.flatMap((a, i) => f.slice(i).map(b => (a < b ? `${a}+${b}` : `${b}+${a}`)));
while (picked.length < COUNT) {
  let best = small[0], gain = -1;
  for (const s of small) if (!picked.includes(s.seed)) { const g = pairs(s.f).filter(p => !seen.has(p)).length; if (g > gain) { gain = g; best = s; } }
  picked.push(best.seed); pairs(best.f).forEach(p => seen.add(p));
}
const unstable = rows.filter(r => r.unstable && r.nodes <= 10).slice(0, 6).map(r => r.seed);
/** Drawings and texts have no part in the analysis. */
const slim = (m: FEModel): FEModel => ({ ...m, sections: m.sections.map(({ shape: _shape, ...s }) => s), summary: '' });
const round = (n: number) => (_k: string, x: unknown) => (typeof x === 'number' && !Number.isInteger(x) ? Number(x.toPrecision(n)) : x), digits = round(12);
/** The answers are kept with 9 digits; the tests ask for 7. */
const short = <T,>(x: T): T => JSON.parse(JSON.stringify(x, round(9))) as T;
const jobs: Job[] = picked.map(seed => { const x = randomModel(seed); return { seed, script: openSeesScript(x.model, { modes: 6, consistentMass: x.consistent }), modal: x.sameMass, condition: false }; });
const ops = runBatch(jobs, python), file = join(tmpdir(), `nodal-fixture-${process.pid}.json`);
execFileSync('npx', ['tsx', join(HERE, 'analyses.ts'), '40', python], { env: { ...process.env, DRY: '1', FIXTURE: file }, stdio: ['ignore', 'ignore', 'inherit'] });
const other = JSON.parse(readFileSync(file, 'utf8')) as { model: FEModel; opensees: unknown }[]; rmSync(file);
const models = picked.sort((a, b) => a - b).map(seed => { const x = randomModel(seed), o = ops.get(seed)!; if (o.error) throw new Error(`seed ${seed}: ${o.error}`); return { seed, kind: x.kind, features: x.features, consistent: x.consistent, model: slim(x.model), opensees: short({ cases: o.cases, frequency: o.modes?.frequency }) }; });
const version = execFileSync(python, ['-c', 'import openseespy.opensees as o; print(o.version())']).toString().trim().split('\n')[0];
const all = models.map(m => JSON.stringify(m, digits)), text = `{"source":"OpenSeesPy ${version}, scripts of src/io/opensees.ts (scripts/crosscheck/fixture.ts)",\n"static":[\n${all.join(',\n')}\n],\n"unstable":[\n${unstable.map(seed => JSON.stringify({ seed, model: slim(randomModel(seed).model) }, digits)).join(',\n')}\n],\n"analyses":[\n${other.map(a => JSON.stringify({ ...a, model: slim(a.model), opensees: short(a.opensees) }, digits)).join(',\n')}\n]}\n`;
writeFileSync(join(HERE, '..', '..', 'tests', 'fixtures', 'opensees-models.json'), text);
console.log(`${models.length} static models, ${unstable.length} unstable, ${other.length} other analyses, ${(text.length / 1024).toFixed(0)} kB`);
