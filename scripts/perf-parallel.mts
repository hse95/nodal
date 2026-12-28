// Factorization on several cores, measured: npx tsx scripts/perf-parallel.mts [cores, e.g. 1,2,4,8] [--large] [--virtual]
//
// Prints, for matrices like those of shells, building frames and solids, the time on one core, the time with helper
// threads (worker_threads, the same code as in the browser), and whether the results are the same to the last bit.
// --virtual  estimates the time for more cores than the computer has: all shares run one after the other in one thread,
//            each is timed in processor time, and a clock per worker is moved on, with 0.06 ms per message. This leaves out
//            that cores share memory bandwidth, so it is an upper bound.
// In the browser, open the app with ?bench=cores instead (src/ui/bench.ts): that measures whole analyses.
import { readFileSync } from 'node:fs';
import { nodeTeam } from '../tests/node-team';
import { factorParallel, planFactor, runShare } from '../src/fe/parallel-factor';
import { Exports, factorWasm, loadWasmKernel } from '../src/fe/wasm';
import { fronts, Fronts } from '../src/fe/fronts';
import { chooseOrdering } from '../src/fe/ordering';
import { SymCSC } from '../src/fe/sparse';

/** Matrix of a grid of nodes with nd equations each; `full`: every node is joined to all 26 neighbors, else to 6. */
function grid(kx: number, ky: number, kz: number, nd: number, full: boolean): SymCSC {
  const n = kx * ky * kz, adj: number[][] = Array.from({ length: n }, () => []);
  for (let k = 0; k < kz; k++) for (let j = 0; j < ky; j++) for (let i = 0; i < kx; i++) for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
    if (Math.abs(a) + Math.abs(b) + Math.abs(c) > (full ? 3 : 1) || (!a && !b && !c)) continue;
    if (i + a >= 0 && j + b >= 0 && k + c >= 0 && i + a < kx && j + b < ky && k + c < kz) adj[(k * ky + j) * kx + i].push(((k + c) * ky + j + b) * kx + i + a);
  }
  const { perm } = chooseOrdering(n, adj), inv = new Int32Array(n); for (let k = 0; k < n; k++) inv[perm[k]] = k;
  const colPtr = new Int32Array(n * nd + 1), rows: number[] = [], val: number[] = [];
  for (let q = 0; q < n; q++) {
    const before = adj[perm[q]].map(a => inv[a]).filter(a => a < q).sort((a, b) => a - b);
    for (let d = 0; d < nd; d++) {
      for (const a of before) for (let e = 0; e < nd; e++) { rows.push(a * nd + e); val.push(-(1 + ((a * 7 + q) % 5) / 10) / (1 + Math.abs(d - e))); }
      for (let e = 0; e <= d; e++) { rows.push(q * nd + e); val.push(e === d ? 27 * nd : 0.5); }
      colPtr[q * nd + d + 1] = rows.length;
    }
  }
  return new SymCSC(n * nd, colPtr, Int32Array.from(rows), Float64Array.from(val));
}
const same = (a: Float64Array, b: Float64Array): boolean => { for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false; return true; };
const cpu = (): number => { const u = (process as unknown as { threadCpuUsage(): { user: number; system: number } }).threadCpuUsage(); return (u.user + u.system) / 1000; };

/** One factorization in virtual time: milliseconds until the first worker holds the whole factor. */
async function virtual(A: SymCSC, F: Fronts, p: number, kernels: Exports[]): Promise<number> {
  const plan = planFactor(F, p), clock = new Float64Array(p), since = new Float64Array(p), arrival = new Map<string, number>(), box = new Map<string, Float64Array>(), parts: { at: number; data: Float64Array }[] = [];
  const parked: ({ key: string; go: () => void } | null)[] = new Array(p).fill(null);
  const pick = (i: Int32Array) => Float64Array.from(i, q => (q >= 0 ? A.val[q] : 0)), now = (w: number) => clock[w] + cpu() - since[w];
  let ended = 0; const next = () => new Promise(r => setImmediate(r));
  for (let w = 0; w < p; w++) {
    const vals = pick(plan.src[w]), diag = pick(plan.dsrc[w]); since[w] = cpu();
    const toFirst = (data: Float64Array) => { if (w) parts.push({ at: now(w) + 0.06, data }); };
    const wait = (key: string, take: () => void) => new Promise<void>(r => { clock[w] = now(w); parked[w] = { key, go: () => { take(); since[w] = cpu(); r(); } }; });
    runShare(kernels[w], plan.pieces[w], kernels[w].__heap_base.value as number, vals, diag, 1e-12, {
      send: (to, key, data) => { arrival.set(to + key, now(w) + 0.06); box.set(to + key, data); },
      receive: async key => { const q = w + key; let d!: Float64Array; await wait(q, () => { d = box.get(q)!; box.delete(q); clock[w] = Math.max(clock[w], arrival.get(q)!) + 0.02; }); return d; },
      poll: key => { const q = w + key, d = box.get(q); if (!d || arrival.get(q)! > now(w)) return undefined; box.delete(q); return d; },
      breathe: () => wait('', () => { clock[w] += 0.02; }),
    }, { place: () => 0, block: (_s, _J, data) => toFirst(data) }, new Float64Array(A.n), null, toFirst).then(() => { clock[w] = now(w); ended++; }, e => { throw e; });
    await next();
  }
  // Always go on with the worker that is furthest behind, so that nobody sees a message from its future.
  while (ended < p) {
    let who = -1, t = Infinity;
    for (let w = 0; w < p; w++) { const q = parked[w]; if (!q || (q.key && !box.has(q.key))) continue; const at = q.key ? Math.max(clock[w], arrival.get(q.key)!) : clock[w]; if (at < t) { t = at; who = w; } }
    const q = parked[who]!; parked[who] = null; q.go(); await next();
  }
  let end = clock[0]; const into = new Float64Array(1 << 20);
  for (const m of parts.sort((a, b) => a.at - b.at)) { const t = cpu(); for (let o = 0; o < m.data.length; o += into.length) into.set(m.data.subarray(o, o + into.length)); end = Math.max(end, m.at) + cpu() - t; }
  return end;
}

if (!(await loadWasmKernel())) throw new Error('The WebAssembly kernel did not load');
const args = process.argv.slice(2), cores = (args.find(a => /^\d/.test(a)) ?? '1,2').split(',').map(Number).filter(p => p > 1), isVirtual = args.includes('--virtual');
const models: [string, () => SymCSC][] = [['shell 60 x 60', () => grid(60, 60, 1, 6, true)], ['shell 90 x 90', () => grid(90, 90, 1, 6, true)], ['frame 13 x 13 x 50', () => grid(13, 13, 50, 6, false)], ['solid 20 x 20 x 20', () => grid(20, 20, 20, 3, true)]];
if (args.includes('--large')) models.push(['shell 180 x 180', () => grid(180, 180, 1, 6, true)], ['solid 26 x 26 x 26', () => grid(26, 26, 26, 3, true)]);
const bytes = readFileSync(new URL('../src/fe/kernel/kernel.wasm', import.meta.url));
console.log(isVirtual ? 'Estimated with one thread (see the top of this file)' : 'Measured');
for (const [name, make] of models) {
  const A = make(), F = fronts(A), b = Float64Array.from({ length: A.n }, (_, i) => Math.sin(i)), repeats = F.totalFlops > 2e10 ? 2 : 4;
  let one = Infinity, D!: Float64Array, x!: Float64Array;
  for (let r = 0; r <= repeats; r++) { const t = isVirtual ? cpu() : performance.now(), f = factorWasm(A), e = (isVirtual ? cpu() : performance.now()) - t; if (r) one = Math.min(one, e); D = f.D; x = f.solve(b); f.dispose!(); }
  let line = `${name.padEnd(20)} ${String(A.n).padStart(7)} equations, ${(F.totalFlops / 1e9).toFixed(1).padStart(6)} Gflop, 1 core ${one.toFixed(0).padStart(6)} ms`;
  for (const p of cores) {
    let best = Infinity, ok = true;
    if (isVirtual) { const ks: Exports[] = []; for (let w = 0; w < p; w++) ks.push((await WebAssembly.instantiate(bytes) as unknown as { instance: WebAssembly.Instance }).instance.exports as unknown as Exports); for (let r = 0; r <= repeats; r++) { const e = await virtual(A, F, p, ks); if (r) best = Math.min(best, e); } } else {
      const { team, stop } = await nodeTeam(p);
      for (let r = 0; r <= repeats; r++) { const t = performance.now(), f = await factorParallel(team, A, p), e = performance.now() - t; if (r) best = Math.min(best, e); ok &&= same(f.D, D) && same(f.solve(b), x); f.dispose!(); }
      await stop();
    }
    line += ` | ${p}: ${best.toFixed(0)} ms (${(one / best).toFixed(2)})${ok ? '' : ' DIFFERENT RESULT'}`;
  }
  console.log(line);
}
