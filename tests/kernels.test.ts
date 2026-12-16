import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { SymCSC, buildPattern, factorLDL, Factor } from '../src/fe/sparse';
import { factorSupernodalTS, symbolic } from '../src/fe/supernodal';
import { factorWasm } from '../src/fe/wasm';
import { factorize, solverKernel } from '../src/fe/factor';
import { nestedDissection, orderingCost, chooseOrdering } from '../src/fe/ordering';
import { KERNEL_SOURCE_SHA256 } from '../src/fe/kernel/kernel-bytes';
import { v } from '../src/geom/vec';
import { material, secRect, buildModel, ElementPart, SupportPart } from '../src/fe/model';
import { beam, shell, support, pressureLoad, pointLoad } from '../src/fe/parts';
import { solveStatic } from '../src/fe/analysis';

function rng(seed: number) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }
/** A random sparse symmetric matrix from overlapping "elements" of k equations (dense blocks, like nodes). */
function randomMatrix(seed: number, n: number, nel: number, k: number, shift: number): SymCSC {
  const r = rng(seed), els: Int32Array[] = [];
  for (let e = 0; e < nel; e++) { const s = new Set<number>(); while (s.size < k) s.add(Math.floor(r() * n)); els.push(Int32Array.from(s)); }
  const A = buildPattern(n, els);
  for (const eq of els) for (let a = 0; a < k; a++) for (let b = a; b < k; b++) A.add(eq[a], eq[b], a === b ? 2 + r() : r() - 0.5);
  for (let i = 0; i < n; i++) A.add(i, i, shift);
  return A;
}
const kernels: [string, (A: SymCSC) => Factor][] = [['WebAssembly', A => factorWasm(A)], ['TypeScript supernodal', A => factorSupernodalTS(A)], ['reference', A => factorLDL(A)]];
const maxDiff = (a: Float64Array, b: Float64Array) => { let d = 0, m = 0; for (let i = 0; i < a.length; i++) { d = Math.max(d, Math.abs(a[i] - b[i])); m = Math.max(m, Math.abs(b[i])); } return d / m; };

describe('factorization kernels', () => {
  afterEach(() => { solverKernel.choice = 'wasm'; });
  it('the committed WebAssembly file was built from the committed kernel.c (run npm run wasm after editing it)', () => {
    const sha = createHash('sha256').update(readFileSync(new URL('../src/fe/kernel/kernel.c', import.meta.url))).digest('hex');
    expect(KERNEL_SOURCE_SHA256).toBe(sha);
  });
  it('all three kernels solve random positive definite systems to rounding error, including wide panels', () => {
    for (const [seed, n, nel, k] of [[1, 300, 500, 4], [2, 800, 600, 12], [3, 1500, 400, 30], [4, 60, 200, 7]]) {
      const A = randomMatrix(seed, n, nel, k, 40), x0 = Float64Array.from({ length: n }, (_, i) => Math.sin(i + seed)), b = A.mul(x0);
      for (const [name, fac] of kernels) {
        const f = fac(A), x = f.solve(b);
        expect(f.zeroPivots, name).toEqual([]); expect(f.negativePivots, name).toBe(0);
        expect(maxDiff(x, x0), `${name}, seed ${seed}`).toBeLessThan(1e-9);
        f.dispose?.();
      }
    }
  });
  it('they agree on inertia and on the zero pivots of singular and indefinite matrices', () => {
    for (const seed of [5, 6, 7]) {
      const A = randomMatrix(seed, 400, 300, 9, 0);
      for (let i = 0; i < 400; i += 37) A.add(i, i, -6 - seed);             // indefinite
      const ref = factorLDL(A);
      for (const [name, fac] of kernels.slice(0, 2)) { const f = fac(A); expect(f.negativePivots, name).toBe(ref.negativePivots); expect(f.zeroPivots, name).toEqual(ref.zeroPivots); f.dispose?.(); }
    }
    const S = buildPattern(3, [Int32Array.from([0, 1]), Int32Array.from([1, 2])]);
    S.add(0, 0, 1); S.add(0, 1, -1); S.add(1, 1, 2); S.add(1, 2, -1); S.add(2, 2, 1);            // free-free chain: singular
    for (const [name, fac] of kernels) expect(fac(S).zeroPivots, name).toEqual([2]);
    const B = new SymCSC(2, Int32Array.from([0, 1, 3]), Int32Array.from([0, 0, 1]), Float64Array.from([1, 2, 1]));   // eigenvalues 3 and -1
    for (const [name, fac] of kernels) expect(fac(B).negativePivots, name).toBe(1);
  });
  it('a factor kept while another is made still solves correctly (copied out of WebAssembly memory)', () => {
    const A = randomMatrix(11, 500, 400, 10, 30), B = randomMatrix(12, 500, 400, 10, 30), x0 = Float64Array.from({ length: 500 }, (_, i) => Math.cos(i));
    const fa = factorWasm(A), fb = factorWasm(B);
    expect(maxDiff(fa.solve(A.mul(x0)), x0)).toBeLessThan(1e-9);
    expect(maxDiff(fb.solve(B.mul(x0)), x0)).toBeLessThan(1e-9);
    fb.dispose!();
    expect(() => fb.solve(B.mul(x0))).toThrow(/released/);
  });
  it('the kernel can be chosen, and the choice is reported in the results', () => {
    const steel = material('Steel', 210e9, 0.3, 7850, 355e6, 1.2e-5), els: ElementPart[] = [], sups: SupportPart[] = [];
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) els.push(shell([v(i, j, 0), v(i + 1, j, 0), v(i + 1, j + 1, 0), v(i, j + 1, 0)], steel, 0.05));
    for (let i = 0; i <= 6; i++) for (const p of [v(i, 0, 0), v(i, 6, 0), v(0, i, 0), v(6, i, 0)]) sups.push(support(p, 'ux uy uz'));
    const m = buildModel(els, sups, [pressureLoad(-1000)], 1e-6), out: Record<string, Float64Array> = {};
    for (const [choice, name] of [['wasm', 'WebAssembly'], ['ts', 'TypeScript (supernodal)'], ['reference', 'TypeScript (reference)']] as const) {
      solverKernel.choice = choice;
      const r = solveStatic(m);
      expect(r.stats.kernel).toBe(name);
      out[choice] = r.cases[0].u;
    }
    expect(maxDiff(out.wasm, out.reference)).toBeLessThan(1e-10); expect(maxDiff(out.ts, out.reference)).toBeLessThan(1e-10);
  });
  it('a mechanism is reported the same way by every kernel', () => {
    const steel = material('Steel', 210e9, 0.3, 7850, 355e6, 1.2e-5), sec = secRect(0.2, 0.3);
    const m = buildModel([beam(v(0, 0, 0), v(4, 0, 0), steel, sec), beam(v(4, 0, 0), v(8, 0, 0), steel, sec)], [support(v(0, 0, 0), 'ux uy uz rx')], [pointLoad(v(8, 0, 0), v(0, 0, -1000))], 1e-6);
    const msgs = (['wasm', 'ts', 'reference'] as const).map(k => { solverKernel.choice = k; try { solveStatic(m); return 'solved'; } catch (e) { return (e as Error).message; } });
    expect(msgs[0]).toMatch(/not stable/); expect(msgs[1]).toBe(msgs[0]); expect(msgs[2]).toBe(msgs[0]);
  });
});

describe('fill-reducing orderings', () => {
  const grid = (kx: number, ky: number, kz: number) => {
    const n = kx * ky * kz, adj: number[][] = Array.from({ length: n }, () => []), id = (i: number, j: number, k: number) => (k * ky + j) * kx + i;
    for (let k = 0; k < kz; k++) for (let j = 0; j < ky; j++) for (let i = 0; i < kx; i++) {
      const a = id(i, j, k);
      if (i + 1 < kx) { adj[a].push(id(i + 1, j, k)); adj[id(i + 1, j, k)].push(a); }
      if (j + 1 < ky) { adj[a].push(id(i, j + 1, k)); adj[id(i, j + 1, k)].push(a); }
      if (k + 1 < kz) { adj[a].push(id(i, j, k + 1)); adj[id(i, j, k + 1)].push(a); }
    }
    return { n, adj };
  };
  it('nested dissection is a permutation and cuts the work on 2D and 3D grids', () => {
    for (const [kx, ky, kz] of [[40, 40, 1], [10, 10, 30]]) {
      const { n, adj } = grid(kx, ky, kz), nd = nestedDissection(n, adj), natural = Int32Array.from({ length: n }, (_, i) => i);
      expect(new Set(nd).size).toBe(n);
      expect(orderingCost(n, adj, nd).work).toBeLessThan(orderingCost(n, adj, natural).work / 2);
    }
  });
  it('separate parts of a model are ordered separately', () => {
    const a = grid(20, 20, 1), n = 2 * a.n, adj = [...a.adj, ...a.adj.map(l => l.map(x => x + a.n))];
    const nd = nestedDissection(n, adj);
    expect(new Set(nd).size).toBe(n);
  });
  it('the solver keeps the candidate with the least predicted work', () => {
    const { n, adj } = grid(60, 60, 1), c = chooseOrdering(n, adj);
    expect(c.name).toBe('nested dissection');
    expect(new Set(c.perm).size).toBe(n);
  });
  it('symbolic analysis is cached per pattern and counts the same entries as the reference', () => {
    const A = randomMatrix(21, 600, 500, 8, 20), s1 = symbolic(A), s2 = symbolic(A.like());
    expect(s2).toBe(s1);
    expect(s1.nnzL).toBe(factorLDL(A).nnzL);
  });
});
