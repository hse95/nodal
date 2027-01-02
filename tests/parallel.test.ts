import { describe, it, expect, beforeAll } from 'vitest';
import { nodeTeam, helperFile } from './node-team';
import { v } from '../src/geom/vec';
import { material, secRect, secCircle, buildModel, ElementPart, SupportPart, FEModel } from '../src/fe/model';
import { beam, support, pointLoad, lineLoad } from '../src/fe/parts';
import { analysisSteps, runAnalysis, AnalysisOptions } from '../src/fe/analysis';
import { jobSteps, executeJob, FEJob } from '../src/fe/client';
import { SymCSC, buildPattern, factorLDL, Factor } from '../src/fe/sparse';
import { factorWasm } from '../src/fe/wasm';
import { factorSupernodalTS } from '../src/fe/supernodal';
import { factorParallel, planFactor } from '../src/fe/parallel-factor';
import { fronts, FreeList, solveFronts, trapezoid, NB } from '../src/fe/fronts';
import { chooseOrdering } from '../src/fe/ordering';
import { runSerial, runParts, definePart, factorStep, Steps } from '../src/fe/parallel';
import { BENCHMARKS } from '../src/verify/load';
import { BUILDERS } from '../src/verify/builders';
import { runBenchmark } from '../src/verify/runner';

function rng(seed: number) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
/** Matrix of a grid of nodes with nd equations each, in the solver's own order; values from the seed. */
function grid(kx: number, ky: number, kz: number, nd: number, seed = 1, diag = 1): SymCSC {
  const r = rng(seed), n = kx * ky * kz, adj: number[][] = Array.from({ length: n }, () => []), id = (i: number, j: number, k: number) => (k * ky + j) * kx + i;
  for (let k = 0; k < kz; k++) for (let j = 0; j < ky; j++) for (let i = 0; i < kx; i++) for (const [a, b, c] of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0]]) if (i + a < kx && j + b < ky && k + c < kz) { const p = id(i, j, k), q = id(i + a, j + b, k + c); adj[p].push(q); adj[q].push(p); }
  const { perm } = chooseOrdering(n, adj), inv = new Int32Array(n); for (let k = 0; k < n; k++) inv[perm[k]] = k;
  const eqs: Int32Array[] = []; adj.forEach((l, p) => l.forEach(q => { if (q > p) eqs.push(Int32Array.from({ length: 2 * nd }, (_, d) => inv[d < nd ? p : q] * nd + d % nd)); }));
  const A = buildPattern(n * nd, eqs);
  for (const e of eqs) for (let a = 0; a < e.length; a++) for (let b = a; b < e.length; b++) A.add(e[a], e[b], a === b ? diag * (1.2 * nd + r()) : r() - 0.5);
  return A;
}
/** Exactly the same numbers (0 and −0 count as the same, NaN as NaN). */
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && !(Number.isNaN(a[i]) && Number.isNaN(b[i]))) return false; return true; };
/** Where two results differ, leaving out times and core counts. */
function difference(a: any, b: any, at = ''): string {
  if (a === b || Number.isNaN(a) && Number.isNaN(b)) return '';
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return `${at}: ${a} vs ${b}`;
  if (ArrayBuffer.isView(a)) return same(a as any, b as any) ? '' : at;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) { if (['tAssemble', 'tFactor', 'tSolve', 'tTotal', 'cores', 'kernel', 'nnzL', 'ms', 'seconds'].includes(k)) continue; const d = difference(a[k], b[k], `${at}.${k}`); if (d) return d; }
  return '';
}
const snap = (f: Factor, b: Float64Array) => ({ D: Float64Array.from(f.D), x: f.solve(b), z: [...f.zeroPivots], neg: f.negativePivots });
const steel = material('Steel', 210e9, 0.3, 7850, 355e6, 1.2e-5);

beforeAll(async () => { await helperFile(); });

describe('factorization on several cores', () => {
  const cases: [string, () => SymCSC][] = [
    ['plate', () => grid(30, 30, 1, 6)], ['solid', () => grid(9, 9, 9, 3)], ['long and thin', () => grid(200, 3, 1, 6)],
    ['indefinite', () => { const A = grid(16, 16, 1, 6, 5), r = rng(9); for (let i = 0; i < A.n; i++) if (r() < 0.3) A.add(i, i, -20); return A; }],
    ['singular: equations without stiffness, at the bottom and at the top of the tree', () => { const A = grid(16, 16, 1, 6, 6), dead = new Set([3, 700, A.n - 1, A.n - 60]); for (let j = 0; j < A.n; j++) for (let p = A.colPtr[j]; p < A.colPtr[j + 1]; p++) if (dead.has(j) || dead.has(A.rowIdx[p])) A.val[p] = 0; return A; }],
    ['two separate parts', () => { const a = grid(12, 12, 1, 6, 7), n = a.n, cp = new Int32Array(2 * n + 1), ri = new Int32Array(2 * a.nnz), val = new Float64Array(2 * a.nnz); cp.set(a.colPtr); ri.set(a.rowIdx); val.set(a.val); for (let j = 0; j <= n; j++) cp[n + j] = a.nnz + a.colPtr[j]; for (let p = 0; p < a.nnz; p++) { ri[a.nnz + p] = n + a.rowIdx[p]; val[a.nnz + p] = 2 * a.val[p]; } return new SymCSC(2 * n, cp, ri, val); }],
    ['one dense block', () => { const n = 400, A = buildPattern(n, [Int32Array.from({ length: n }, (_, i) => i)]), r = rng(4); for (let i = 0; i < n; i++) for (let j = i; j < n; j++) A.add(i, j, i === j ? n : r()); return A; }],
  ];
  it('gives exactly the factor, pivots, inertia and solution of one core, for any number of cores', async () => {
    const { team, host, stop } = await nodeTeam(7);
    for (const [name, make] of cases) {
      const A = make(), b = Float64Array.from({ length: A.n }, (_, i) => Math.sin(i)), f1 = factorWasm(A), ref = snap(f1, b);
      f1.dispose!();
      for (const p of [2, 3, 7]) for (let twice = 0; twice < 2; twice++) {
        const f = await factorParallel(team, A, p), got = snap(f, b);
        f.dispose!();
        expect(same(got.D, ref.D), `${name}, ${p} cores: pivots`).toBe(true); expect(same(got.x, ref.x), `${name}, ${p} cores: solution`).toBe(true);
        expect(got.z).toEqual(ref.z); expect(got.neg).toBe(ref.neg);
      }
      const old = factorLDL(A), ts = factorSupernodalTS(A);
      expect(ref.neg, name).toBe(old.negativePivots); expect(ts.negativePivots, name).toBe(old.negativePivots);
      if (old.zeroPivots.length < 50) { expect(ref.z, name).toEqual(old.zeroPivots); expect(ts.zeroPivots, name).toEqual(old.zeroPivots); }
    }
    expect(host.running()).toBe(6);
    await stop(); expect(host.running()).toBe(0);
  });
  it('new values with the same pattern reuse the structure the helpers already have', async () => {
    const { team, stop } = await nodeTeam(3), A = grid(20, 20, 1, 6), B = A.like(), b = new Float64Array(A.n).fill(1);
    (await factorParallel(team, A, 3)).dispose!();
    for (let i = 0; i < A.val.length; i++) B.val[i] = A.val[i] * 1.5;
    const got = snap(await factorParallel(team, B, 3), b), ref = snap(factorWasm(B), b);
    expect(same(got.D, ref.D) && same(got.x, ref.x)).toBe(true);
    await stop();
  });
  it('the shares together hold every front, entry and pivot exactly once', () => {
    const A = grid(25, 25, 1, 6), F = fronts(A);
    for (const p of [2, 5, 12]) {
      const plan = planFactor(F, p);
      expect(plan.src.reduce((s, x) => s + x.length, 0)).toBe(A.nnz);
      expect(new Set(plan.src.flatMap(x => [...x])).size).toBe(A.nnz);
      expect(plan.pieces.flatMap(q => [...q.diagCols]).sort((a, b) => a - b)).toEqual(Array.from({ length: A.n }, (_, i) => i));
    }
  });
  it('a factor moved out of the kernel solves in TypeScript, and many right-hand sides give the numbers of one', () => {
    const A = grid(14, 14, 2, 6, 3), f = factorWasm(A), bs = Array.from({ length: 11 }, (_, k) => Float64Array.from({ length: A.n }, (_, i) => Math.cos(i * (k + 1))));
    const one = bs.map(b => f.solve(b)), many = f.solveMany!(bs);
    many.forEach((x, i) => expect(same(x, one[i])).toBe(true));
    factorWasm(grid(5, 5, 1, 6)).dispose!();                                     // takes the kernel's memory
    const moved = f.solve(bs[0]); let d = 0, m = 0; for (let i = 0; i < A.n; i++) { d = Math.max(d, Math.abs(moved[i] - one[0][i])); m = Math.max(m, Math.abs(one[0][i])); }
    expect(d / m).toBeLessThan(1e-13);
    expect(typeof solveFronts).toBe('function');
  });
  it('the room for update matrices is given out without overlap and joined again when free', () => {
    const r = rng(3), pool = new FreeList(), used: [number, number][] = [];
    for (let k = 0; k < 3000; k++) {
      if (used.length && r() < 0.5) { const [[at, len]] = used.splice(Math.floor(r() * used.length), 1); pool.give(at, len); }
      else { const len = 1 + Math.floor(r() * 50), at = pool.take(len); for (const [a, l] of used) expect(at + len <= a || a + l <= at).toBe(true); used.push([at, len]); }
    }
    for (const [a, l] of used) pool.give(a, l);
    const top = pool.top; expect(pool.take(top)).toBe(0); expect(pool.top).toBe(top);
    expect(trapezoid(NB + 1, 100)).toBe(100 * NB + 100 - NB);
  });
});

/** Two-bay frame with a shell floor and several load cases and combinations. */
function frame(sets: number, braces: 'tension' | 'truss' | null = null, bays = 4, stories = 4): FEModel {
  const els: ElementPart[] = [], sups: SupportPart[] = [], col = secRect(0.3, 0.3), P = (i: number, k: number) => v(6 * i, 0, 3.5 * k);
  for (let i = 0; i <= bays; i++) { sups.push(support(P(i, 0), 'fixed')); for (let k = 0; k < stories; k++) { els.push(beam(P(i, k), P(i, k + 1), steel, col)); if (i < bays) els.push(beam(P(i, k + 1), P(i + 1, k + 1), steel, col, { id: 'b' })); if (braces && i < bays) els.push(beam(P(i, k), P(i + 1, k + 1), steel, secCircle(0.02), { type: braces }), beam(P(i + 1, k), P(i, k + 1), steel, secCircle(0.02), { type: braces })); } }
  const loads: any[] = [];
  for (let s = 0; s < sets; s++) loads.push(lineLoad(v(0, 0, -1000 * (s + 1)), undefined, { ids: ['b'], lc: `L${s}` } as any), pointLoad(P(0, stories), v(20000 * (s % 3 - 1), 3000 * s, 0), undefined, `L${s}` as any));
  return buildModel(els, sups, loads, 1e-6);
}
describe('independent load sets on several cores', () => {
  const kinds: [string, () => FEModel, AnalysisOptions][] = [
    ['static with tension-only braces', () => frame(7, 'tension'), { kind: 'static' }],
    ['second-order', () => frame(6), { kind: 'second-order' }],
    ['nonlinear', () => frame(5, null, 2, 2), { kind: 'nonlinear', steps: 3 }],
  ];
  for (const [name, make, options] of kinds) it(`${name}: exactly the results of one core, in the same order`, async () => {
    const m = make(), one = runAnalysis(m, options), { team, host, stop } = await nodeTeam(4);
    expect(m.cases.length).toBeGreaterThan(4);
    team.limits.parts = 0;                                                          // share even this small model
    const many = await team.run(analysisSteps(m, options));
    expect(many.stats.cores).toBeGreaterThan(1); expect(difference(one, many)).toBe('');
    expect(host.leased).toBe(0);
    await stop();
  });
  it('fails with the error of the first load set that has none, as on one core', async () => {
    const m = frame(6), big: AnalysisOptions = { kind: 'second-order' };
    m.loads.forEach(l => { if (l.t === 'line' && l.lc >= 2) { l.w1 = l.w1.map(x => x * 1e6 * l.lc); l.w2 = l.w2.map(x => x * 1e6 * l.lc); } });
    const { team, host, stop } = await nodeTeam(4); team.limits.parts = 0;
    let one = ''; try { runAnalysis(m, big); } catch (e) { one = (e as Error).message; }
    expect(one).toMatch(/L2/);
    await expect(team.run(analysisSteps(m, big))).rejects.toThrow(one);
    expect(host.leased).toBe(0);
    // The team is still usable.
    expect(difference(runAnalysis(frame(5), big), await team.run(analysisSteps(frame(5), big)))).toBe('');
    await stop();
  });
});

describe('every benchmark through the parallel path', () => {
  it('all analyses share everything they can and give exactly the results of one core', async () => {
    const { team, stop } = await nodeTeam(3);
    team.limits.parts = 0; team.limits.factor = 0; team.limits.force = true;
    let shared = 0, count = 0; const seen = new Set<string>();
    for (const def of BENCHMARKS) {
      const built = BUILDERS[def.builder](def.params);
      const job: FEJob = built.plastic ? { type: 'solid-plastic', model: built.model, options: built.plastic } : { type: 'analysis', model: built.model, options: built.options };
      const one = executeJob(job) as any, many = await team.run(jobSteps(job)) as any;
      seen.add(built.options.kind); count++; if (many.stats.cores > 1) shared++;
      expect(difference(one, many), def.id).toBe('');
      const r = runBenchmark(def, many); expect(r.error, def.id).toBeUndefined(); expect(r.pass, def.id).toBe(true);
    }
    expect(count).toBe(BENCHMARKS.length); expect(shared).toBeGreaterThan(20); expect(seen.size).toBeGreaterThan(5);
    await stop();
  }, 170000);
});

const SQUARE = definePart('test-square', (c: { add: number; die?: number; bad?: number }) => (x: number): number => { if (x === c.bad) throw new Error(`item ${x} is bad`); return x * x + c.add; });
describe('helpers that fail, and cancelling', () => {
  const slow = (x: number) => { const t = performance.now(); while (performance.now() - t < 5); return x * x + 1; };
  function* all(n: number): Steps<number[]> { return yield* runParts(SQUARE, { add: 1 }, Array.from({ length: n }, (_, i) => i), slow, { each: 100 }); }
  it('a helper that stops is noticed: the work is finished here, with a note, and the next analysis starts new helpers', async () => {
    const { team, host, stop } = await nodeTeam(3), A = grid(40, 40, 1, 6), b = new Float64Array(A.n).fill(1), ref = snap(factorWasm(A), b);
    team.limits.factor = 0; team.limits.force = true;
    const start = host.start;
    host.start = f => { const p = start(f), w = host.workers[host.workers.length - 1]; setTimeout(() => void w.terminate(), 1); return p; };
    const f = await team.run(factorStep(A));
    const { coreUse } = await import('../src/fe/parallel');
    expect(coreUse.note).toMatch(/done on one core/);
    expect(same(f.solve(b), ref.x)).toBe(true); expect(host.leased).toBe(0);
    host.start = start;
    const g = await team.run(factorStep(A));
    expect(same(g.solve(b), ref.x)).toBe(true); expect(coreUse.most).toBe(3); expect(coreUse.note).toBe('');
    await stop();
  });
  it('parts are finished here when a helper stops', async () => {
    const { team, host, stop } = await nodeTeam(3), start = host.start;
    host.start = f => { const p = start(f), w = host.workers[host.workers.length - 1]; setTimeout(() => void w.terminate(), 1); return p; };
    expect(await team.run(all(12))).toEqual(runSerial(all(12))); expect(host.leased).toBe(0);
    await stop();
  });
  it('a helper that cannot start does not stop the analysis', async () => {
    const { team, host, stop } = await nodeTeam(3);
    host.start = () => { throw new Error('no more workers'); };
    expect(await team.run(all(8))).toEqual(runSerial(all(8))); expect(host.leased).toBe(0);
    await stop();
  });
  it('no core free: everything is done here', async () => {
    const { team, host, stop } = await nodeTeam(1);
    expect(await team.run(all(8))).toEqual(runSerial(all(8))); expect(host.workers.length).toBe(0);
    await stop();
  });
  it('small work starts no helper', async () => {
    const { team, host, stop } = await nodeTeam(8);
    await team.run(analysisSteps(frame(6), { kind: 'second-order' })); expect(host.workers.length).toBe(0);
    await stop();
  });
  it('stopping the team in the middle leaves no helper running', async () => {
    const { team, host } = await nodeTeam(4), A = grid(60, 60, 1, 6);
    void factorParallel(team, A, 4).catch(() => undefined);
    await new Promise(r => setTimeout(r, 20));
    team.stop(); await new Promise(r => setTimeout(r, 300));
    expect(host.running()).toBe(0);
  });
});

describe('repeated assembly', () => {
  it('gives the same matrix with remembered places as with looking up, also with a rigid floor', async () => {
    const { FESystem } = await import('../src/fe/system'), m = building(2, 2, 2);
    const master = m.nodes.length / 3 - 1, z = m.nodes[3 * master + 2], slaves: number[] = [];
    for (let n = 0; n < master; n++) if (Math.abs(m.nodes[3 * n + 2] - z) < 1e-9) slaves.push(n);
    expect(slaves.length).toBe(8);
    m.diaphragms = [{ id: 'floor', master, slaves } as any];
    const s = new FESystem(m), first = s.assembleK(), second = s.assembleK();
    expect(s.terms.size).toBeGreaterThan(0); expect(same(second.val, first.val)).toBe(true);
    const free = building(2, 2, 2), t = new FESystem(free); expect(same(t.assembleK().val, t.assembleK().val)).toBe(true);
  });
});
/** Space frame of nx x ny bays and nz stories. */
function building(nx: number, ny: number, nz: number): FEModel {
  const els: ElementPart[] = [], sups: SupportPart[] = [], s = secRect(0.3, 0.4), P = (i: number, j: number, k: number) => v(5 * i, 5 * j, 3 * k);
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) { sups.push(support(P(i, j, 0), 'fixed')); for (let k = 0; k < nz; k++) { els.push(beam(P(i, j, k), P(i, j, k + 1), steel, s)); if (i < nx) els.push(beam(P(i, j, k + 1), P(i + 1, j, k + 1), steel, s)); if (j < ny) els.push(beam(P(i, j, k + 1), P(i, j + 1, k + 1), steel, s)); } }
  return buildModel(els, sups, [lineLoad(v(0, 0, -1000))], 1e-6);
}

describe('the pattern kept from one model to the next', () => {
  it('gives exactly the results of a fresh start, also when supports, releases of stiffness or the merge of nodes change in between', async () => {
    const { FESystem } = await import('../src/fe/system');
    const run = (m: FEModel) => runAnalysis(m, { kind: 'static' });
    const variants: (() => FEModel)[] = [
      () => frame(2), () => { const m = frame(2); m.sections.forEach(s => { s.Iy *= 2; }); return m; },
      () => { const m = frame(2); m.supports[1].fix[4] = false; return m; }, () => frame(2, 'truss'), () => frame(2, null, 4, 5), () => frame(2),
    ];
    const first = variants.map(f => run(f()));
    // In the other order, so that other patterns are kept when each of them comes.
    for (let i = variants.length - 1; i >= 0; i--) { expect(difference(first[i], run(variants[i]())), `variant ${i}`).toBe(''); expect(difference(first[i], run(variants[i]())), `variant ${i} again`).toBe(''); }
    const a = new FESystem(frame(2)), b = new FESystem(variants[1]());
    expect(b.pattern.rowIdx).toBe(a.pattern.rowIdx);
    expect(new FESystem(variants[2]()).pattern.rowIdx).not.toBe(a.pattern.rowIdx);
  });
});
