/**
 * Comparisons with laboratory tests (validation). The benchmarks of src/verify ask whether Nodal solves its equations
 * correctly; these ask how close the equations come to a real structure. There is no pass or fail against the test: the
 * difference is reported as it is. To add a test, put its measured data in data/Xnn.json and, if needed, a model in builders.ts.
 */
import { EXPERIMENT_BUILDERS, solve } from './builders';
import type { ExperimentSetup, Params, Response } from './builders';

export interface Comparison { label: string; quantity: string; measured: number | null; unit: string }
export interface Specimen { name: string; params: Params; protocol?: number[]; curve?: string; /** Largest force of each half cycle [mm, kN], at the displacement where the half cycle ends, when the full record is not stored. */ peaks?: number[][]; note?: string; compare: Comparison[]; setup?: { label: string; params: Params; value: number } }
export interface ExperimentDef { id: string; group: string; title: string; source: string; data: string; builder: string; axes: { d: string; f: string }; specimens: Specimen[]; assumptions: string[]; notModeled: string[]; /** Chosen and fixed before the first run; the model was not changed afterwards. */ blind?: boolean; /** What the comparison shows, in plain words. */ finding: string }
export interface ExperimentRow { specimen: string; label: string; computed: number; measured: number; difference: number; unit: string; quantity: string }

const files = import.meta.glob('./data/*.json', { eager: true, import: 'default' }) as Record<string, unknown>;
const file = (name: string) => files[`./data/${name}.json`];
export const EXPERIMENTS: ExperimentDef[] = Object.keys(files).filter(k => !k.includes('-curve')).sort().map(k => files[k] as ExperimentDef);
/** The measured curve of a specimen as [displacement, force], when the publication gives one. */
export const measuredCurve = (s: Specimen): number[][] | null => (s.curve ? file(s.curve) as number[][] : null);

/** Divides a cyclic record at the displacements of the protocol; every piece ends at one of them. */
export function halfCycles(d: number[], f: number[], protocol: number[]): { d: number[]; f: number[] }[] {
  const out: { d: number[]; f: number[] }[] = []; let i = 0;
  for (const t of protocol) { const s = { d: [] as number[], f: [] as number[] }; for (; i < d.length; i++) { s.d.push(d[i]); s.f.push(f[i]); if (Math.abs(d[i] - t) < 1e-6) break; } out.push(s); }
  return out;
}
/** Work of the force along the record [kJ for mm and kN]. */
export const work = (d: number[], f: number[]): number => { let s = 0; for (let i = 1; i < d.length; i++) s += (f[i] + f[i - 1]) / 2 * (d[i] - d[i - 1]); return s / 1000; };
/** The record up to the last target of the protocol. */
const until = (d: number[], last: number): number => { let k = d.length - 1; while (k > 0 && Math.abs(d[k] - last) > 1e-6) k--; return k > 0 ? k + 1 : d.length; };

export function quantity(name: string, r: { d: number[]; f: number[] }, protocol: number[] = []): number {
  const half = /^half(\d+)$/.exec(name);
  if (half) { const k = Number(half[1]) - 1, s = halfCycles(r.d, r.f, protocol)[k]; return protocol[k] > 0 ? Math.max(...s.f) : Math.min(...s.f); }
  switch (name) {
    case 'max': return Math.max(...r.f);
    case 'min': return Math.min(...r.f);
    case 'dAtMax': return r.d[r.f.indexOf(Math.max(...r.f))];
    case 'energy': { const n = until(r.d, protocol[protocol.length - 1]); return work(r.d.slice(0, n), r.f.slice(0, n)); }
    default: throw new Error(`Unknown quantity "${name}"`);
  }
}
export function setupOf(def: ExperimentDef, s: Specimen, change: Params = {}): ExperimentSetup {
  const build = EXPERIMENT_BUILDERS[def.builder]; if (!build) throw new Error(`Unknown experiment builder "${def.builder}"`);
  return build({ ...s.params, ...change }, s.protocol);
}
export const simulate = (def: ExperimentDef, s: Specimen, change: Params = {}): Response => solve(setupOf(def, s, change));
export function compareSpecimen(def: ExperimentDef, s: Specimen, r: Response = simulate(def, s)): ExperimentRow[] {
  const curve = measuredCurve(s), test = curve && { d: curve.map(q => q[0]), f: curve.map(q => q[1]) };
  return s.compare.map(c => {
    const measured = c.measured ?? (test ? quantity(c.quantity, test, s.protocol) : NaN), computed = quantity(c.quantity, r, s.protocol);
    return { specimen: s.name, label: c.label, computed, measured, difference: computed / measured - 1, unit: c.unit, quantity: c.quantity };
  });
}
/** The curve of OpenSees for the same model (scripts/crosscheck/experiments_opensees.py). */
export function openSeesCurve(def: ExperimentDef, s: Specimen): { d: number[]; f: number[] } {
  const c = (file(`${def.id}-opensees-curve`) as Record<string, number[][]>)[s.name]; return { d: c.map(q => q[0]), f: c.map(q => q[1]) };
}
