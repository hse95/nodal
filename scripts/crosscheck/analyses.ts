/**
 * Comparison of the other analyses with OpenSees on random models:
 *   npx tsx scripts/crosscheck/analyses.ts [number per analysis] [python]
 * second-order, buckling, response spectrum and time history. Writes scripts/crosscheck/results/analyses.json.
 */
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomModel, rng } from './random-models';
import { compareCase, likeLinearFloors, OpsCase } from './compare';
import { runBatch, Job } from './opensees';
import { openSeesScript } from '../../src/io/opensees';
import { solveSecondOrder, solveBuckling } from '../../src/fe/analysis';
import { solveSpectrum, solveHistory, asce716Spectrum } from '../../src/fe/dynamics';
import { frameOnly } from './frame-only';
import type { FEModel } from '../../src/fe/model';
import type { FEResult } from '../../src/fe/system';

const HERE = dirname(fileURLToPath(import.meta.url)), count = Number(process.argv[2] ?? 100), python = process.argv[3];
type Check = (o: Record<string, any>) => Record<string, number>;
const jobs: Job[] = [], checks = new Map<number, { what: string; seed: number; run: Check }>(), skipped: Record<string, number> = {}, bad: string[] = [];
const skip = (what: string, why: string) => { const k = `${what}: ${why}`; skipped[k] = (skipped[k] ?? 0) + 1; };
const add = (what: string, seed: number, job: Omit<Job, 'seed'>, run: Check) => { const id = jobs.length + 1; jobs.push({ seed: id, static: false, modal: false, condition: false, ...job }); checks.set(id, { what, seed, run }); };
/** Buckling factors: the geometric stiffness is the small difference of two printed matrices, which costs some digits. */
const TOL = (what: string) => (what === 'response spectrum' ? 5e-5 : what === 'buckling' ? 1e-5 : 1e-6);
/** CQC correlation of two modes with equal damping (Der Kiureghian 1981), written out again. */
const cqc = (a: number, b: number, z: number) => { const q = b / a; return 8 * z * z * (1 + q) * q ** 1.5 / ((1 - q * q) ** 2 + 4 * z * z * q * (1 + q) ** 2); };
/** With FIXTURE=1 a few small models are kept with the answers of OpenSees for the unit tests (see fixture.ts). */
const kept: { what: string; seed: number; model: FEModel; options: Record<string, unknown>; opensees: unknown }[] = [];
const keep = (what: string, seed: number, model: FEModel, options: Record<string, unknown>, opensees: unknown) => { if (process.env.FIXTURE && model.nodes.length <= 30 && kept.filter(k => k.what === what).length < 4) kept.push({ what, seed, model, options, opensees }); };
const relMax = (a: ArrayLike<number>, b: ArrayLike<number>) => { let d = 0, s = 0; for (let i = 0; i < a.length; i++) { d = Math.max(d, Math.abs(a[i] - b[i])); s = Math.max(s, Math.abs(a[i])); } return s ? d / s : d; };

function scaleLoads(m: FEModel, s: number): void {
  for (const l of m.loads) { if (l.t === 'node') l.f = l.f.map(x => s * x); else if (l.t === 'line') { l.w1 = l.w1.map(x => s * x); l.w2 = l.w2.map(x => s * x); } else if (l.t === 'gravity') l.dir = l.dir.map(x => s * x); else if (l.t === 'temp') { l.dT *= s; l.gy *= s; l.gz *= s; } }
  for (const q of m.supports) if (q.disp) q.disp = q.disp.map(x => s * x);
}

const frames = ['plane frame', 'space frame', 'building'] as const;
for (let i = 0, seed = 5001; i < count; seed++) {
  const m = frameOnly(randomModel(seed, frames[seed % 3]).model), sets = [...m.cases, ...m.combos.map(c => c.name)];
  let factors: Map<string, number[]>;
  try {
    factors = new Map(sets.map(name => { try { return [name, likeLinearFloors(() => solveBuckling(m, { kind: 'buckling', asDrawn: true, loadSet: name, modes: 3 })).modes.map(x => x.value)]; } catch (e) { if (/only puts|no axial/.test((e as Error).message)) return [name, []]; throw e; } }));
  } catch (e) { skip('second-order', /not stable/.test((e as Error).message) ? 'not stable' : (e as Error).message); continue; }
  i++;
  add('buckling', seed, { script: openSeesScript(m, { modes: 0 }), extra: { buckling: { modes: 3 } } }, o => {
    let e = 0; for (const [name, f] of factors) f.forEach((x, k) => { e = Math.max(e, Math.abs(x / (o.buckling[name][k] ?? NaN) - 1) || 0); if (o.buckling[name][k] === undefined) e = Infinity; });
    if (process.env.SHOW && !(e < 1e-6)) console.log(seed, JSON.stringify([...factors]), JSON.stringify(o.buckling));
    keep('buckling', seed, m, { modes: 3 }, o.buckling);
    return { factor: e };
  });
  // Second order: loads scaled so that the worst load set stands at 20 to 70 % of its critical load.
  const lowest = Math.min(...[...factors.values()].map(f => f[0] ?? Infinity)), m2 = structuredClone(m);
  if (Number.isFinite(lowest)) scaleLoads(m2, lowest * (0.2 + 0.5 * rng(seed + 7)()));
  const second = (name: string) => likeLinearFloors(() => solveSecondOrder(m2, { kind: 'second-order', asDrawn: true, loadSet: name, tol: 1e-12, maxIter: 200 }));
  const settles = (name: string) => { if (second(name).messages.some(x => /did not converge/.test(x))) throw new Error('the iteration does not settle'); };
  // The axial forces change with the deflections, so a structure can lose its stability below the linear buckling load.
  for (let k = 0; k < 4; k++) try { sets.forEach(settles); break; } catch (e) { if (process.env.SHOW) console.log(seed, k, (e as Error).message.slice(0, 60)); skip('second-order', 'loads halved'); scaleLoads(m2, 0.5); }
  const res = sets.map(name => second(name).cases[0]);
  add('second-order', seed, { script: openSeesScript(m2, { modes: 0 }), extra: { second_order: {} } }, o => {
    const w: Record<string, number> = { disp: 0, reactions: 0, members: 0 };
    res.forEach(c => { const d = compareCase(m2, c, o.second_order[c.name] as OpsCase); for (const k of ['disp', 'reactions', 'members'] as const) w[k] = Math.max(w[k], d[k]); });
    keep('second-order', seed, m2, {}, o.second_order);
    return w;
  });
}
// Dynamics. The response spectrum command of OpenSees works on eigenvectors, so those models must do without Lagrange multipliers.
let spectra = 0, histories = 0;
for (let seed = 7001; spectra < count || histories < count; seed++) {
  const x = randomModel(seed, seed % 4 ? 'building' : 'space frame'), m = x.model, r = rng(seed + 11), consistentMass = seed % 2 === 0;
  m.supports.forEach(s => { s.disp = null; if (seed % 3) s.axes = null; });
  m.loads = m.loads.filter(l => l.t !== 'temp' || m.beams[l.el].type === 'beam');       // an initial strain cannot follow a time function
  m.beams.forEach(b => { b.rel = b.rel.map(() => false); if (seed % 3) b.off = null; });
  const d = Math.floor(r() * 3), dir = 'xyz'[d], g = m.g, opt = { SDS: 0.4 + r(), SD1: 0.1 + 0.4 * r(), TL: 8 }, combination = r() < 0.7 ? 'CQC' as const : 'SRSS' as const, damping = 0.02 + 0.05 * r();
  let sp: FEResult, script: string, lumped: string;
  try {
    script = openSeesScript(m, { modes: 6, consistentMass }); lumped = openSeesScript(m, { modes: 6, consistentMass: false });
    sp = solveSpectrum(m, { kind: 'spectrum', direction: dir, modes: 5, consistentMass: false, combination, damping, ...opt });
  } catch (e) { skip('dynamics', /not stable/.test((e as Error).message) ? 'not stable' : (e as Error).message.slice(0, 60)); continue; }
  const T = sp.spectrum!.modes.map(q => q.T);
  // OpenSees leaves the mass between free and supported nodes out of the participation factors, so spectra are compared with lumped masses.
  if (spectra < count && lumped.includes("('Transformation',)")) { spectra++;
  add('response spectrum', seed, { script: lumped, extra: { spectrum: { dir: d + 1, modes: T.length, Sa: T.map(t => asce716Spectrum(t, opt.SDS, opt.SD1, opt.TL) * g) } } }, o => {
    const q = o.spectrum, w = (q.omega2 as number[]).map(Math.sqrt), rho = (a: number, b: number) => (combination === 'SRSS' ? (a === b ? 1 : 0) : cqc(w[a], w[b], damping));
    // The combination is written out here again from the modal values of OpenSees.
    const mix = (get: (c: OpsCase) => number[]): number[] => { const v = (q.modes as OpsCase[]).map(get); return v[0].map((_, j) => { let s = 0; for (let a = 0; a < v.length; a++) for (let b = 0; b < v.length; b++) s += rho(a, b) * v[a][j] * v[b][j]; return Math.sqrt(Math.max(0, s)); }); };
    const c = sp.cases[0], n = m.nodes.length / 3, disp = mix(k => Array.from({ length: n }, (_, j) => k.disp[j + 1]).flat()), mem = mix(k => m.beams.map((_, j) => k.members[j + 1]).flat());
    const part = <A,>(a: ArrayLike<A>, rot: boolean) => Array.from(a).filter((_, j) => (j % 6 > 2) === rot);
    keep('spectrum', seed, m, { direction: dir, modes: 5, consistentMass: false, combination, damping, ...opt }, { period: w.map(q2 => 2 * Math.PI / q2), mass: q.mass, disp, members: mem });
    return {
      period: Math.max(...T.map((t, k) => Math.abs(t * w[k] / (2 * Math.PI) - 1))), mass: Math.max(...sp.spectrum!.modes.map((z, k) => Math.abs(z.mEff - q.mass[k]) / sp.spectrum!.totalMass)),
      disp: relMax(part(c.u, false), part(disp, false)), force: relMax(part(c.beamQ, false), part(mem, false)), moment: relMax(part(c.beamQ, true), part(mem, true)),
    };
  });
  }
  if (histories >= count) continue;
  histories++;
  // Time history: a modulated sine sweep, or a load case that follows it.
  const N = 160, record = Array.from({ length: N + 1 }, (_, k) => [k * 0.02, Math.sin(k * 0.02 * (3 + 4 * k / N)) * Math.exp(-k / N) * (k ? 1 : 0)]), node = Math.floor(r() * (m.nodes.length / 3)), ground = r() < 0.6, input = ground ? 'ground' : m.cases[0], dt = [0.02, 0.01, 0.013][seed % 3], steps = 200;
  const h = solveHistory(m, { kind: 'history', direction: dir, input, record, dt, duration: dt * steps, damping, consistentMass, monitor: { node, dof: d }, periodA: T[0], periodB: T[Math.min(2, T.length - 1)] * 0.7, frames: 3 });
  const end = [...record, [1e3, record[N][1]]];
  add('time history', seed, { script, extra: { history: { dir: d + 1, input, record: end, factor: ground ? g : 1, a0: h.history!.damping.a0, a1: h.history!.damping.a1, dt, steps, node: node + 1, dof: d + 1 } } }, o => {
    keep('history', seed, m, { direction: dir, input, record, dt, duration: dt * steps, damping, consistentMass, monitor: { node, dof: d }, periodA: T[0], periodB: T[Math.min(2, T.length - 1)] * 0.7, frames: 3 }, { every: 10, u: (o.history.u as number[]).filter((_, k) => k % 10 === 0) });
    const u = h.history!.monitor, last = h.cases[h.cases.length - 1].u, all = Float64Array.from((o.history.last as number[][]).flat());
    return { monitor: Math.max(...u.map(Math.abs)) > 1e-12 ? relMax(u, o.history.u) : 0, last: h.history!.frameTimes.at(-1)! > dt * steps - 1e-9 && all.some(x => Math.abs(x) > 1e-12) ? relMax(Array.from(last).filter((_, j) => j % 6 < 3), Array.from(all).filter((_, j) => j % 6 < 3)) : 0 };
  });
}

const ops = runBatch(jobs, python), stat: Record<string, { models: number; worst: Record<string, [number, number]> }> = {}, rows: unknown[] = [];
for (const [id, c] of checks) {
  const o = ops.get(id) as unknown as Record<string, any>, s = stat[c.what] ??= { models: 0, worst: {} };
  if (!o || o.error) { bad.push(`${c.what}, seed ${c.seed}: OpenSees: ${o?.error}`); continue; }
  const e = c.run(o); s.models++;
  for (const [k, x] of Object.entries(e)) if (!(x <= (s.worst[k]?.[0] ?? -1))) s.worst[k] = [Number(x.toExponential(2)), c.seed];
  // Modal forces follow the eigenvectors, which are known to about the square root of the tolerance on the eigenvalues (1e-10).
  if (!Object.values(e).every(x => x < TOL(c.what))) bad.push(`${c.what}, seed ${c.seed}: ${Object.entries(e).map(([k, x]) => `${k} ${x.toExponential(1)}`).join(', ')}`);
  rows.push({ analysis: c.what, seed: c.seed, ...Object.fromEntries(Object.entries(e).map(([k, x]) => [k, Number(x.toExponential(1))])) });
}
if (process.env.FIXTURE) writeFileSync(process.env.FIXTURE, JSON.stringify(kept));
console.log(JSON.stringify({ stat, skipped, differing: bad.length }, null, 1)); console.log(bad.slice(0, 40).join('\n'));
if (!process.env.DRY) writeFileSync(join(HERE, 'results', 'analyses.json'), `{"summary":${JSON.stringify({ tolerance: 1e-6, toleranceBuckling: 1e-5, toleranceSpectrum: 5e-5, analyses: stat, differing: bad.length })},\n"models":[\n${rows.map(r => JSON.stringify(r)).join(',\n')}\n]}\n`);
