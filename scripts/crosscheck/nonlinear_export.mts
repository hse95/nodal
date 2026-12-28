/**
 * Runs the cross-check cases of the nonlinear engine in Nodal and writes the models and results as JSON for
 * nonlinear_opensees.py. Usage: npx tsx scripts/crosscheck/nonlinear_export.mts out-folder [case]
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { FESystem } from '../../src/fe/system';
import { runAnalysis } from '../../src/fe/analysis';
import { loadWasmKernel } from '../../src/fe/wasm';
import { CASES } from './nonlinear_cases';

await loadWasmKernel();
const dir = process.argv[2] ?? '/tmp/nlx', only = process.argv[3] ?? ''; mkdirSync(dir, { recursive: true });
for (const { name, kind, model, nl } of CASES) {
  if (only && !name.includes(only)) continue;
  const r = runAnalysis(model, { kind, nl }), sys = new FESystem(model, undefined, false, true), Md = sys.assembleM(false).diagonal(), mass = Array.from(sys.eq, q => (q >= 0 ? Md[q] : 0));
  writeFileSync(`${dir}/${name}.json`, JSON.stringify({ name, kind, model: { ...model, warnings: [] }, nl, mass, damping: r.history?.damping ?? null, result: { t: r.nl!.t, disp: r.nl!.disp, shear: r.nl!.shear, nodes: r.nl!.nodes, links: r.nl!.links } }));
  console.log(name, r.nl!.stop, `${r.nl!.seconds.toFixed(1)} s, energy error ${r.nl!.energyError.toExponential(1)}`, r.messages.join(' | ').slice(0, 160));
}
