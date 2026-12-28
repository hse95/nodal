/**
 * Several processor cores for one analysis.
 *
 * An analysis runs in a Web Worker and is ordinary synchronous code. The few places where it can use more cores are
 * written as *steps*: the analysis is a generator function (`function*`) that hands such a piece of work out with
 * `yield*` and gets the result back. There are two kinds of step:
 *
 *   const f = yield* factorStep(K)                              factor one large matrix
 *   const r = yield* runParts('kind', common, items, here)      do independent parts (load sets, records, ...)
 *
 * The same generator then runs in two ways, with the same numbers to the last bit:
 *
 *   runSerial(steps)          everything here and now (Node, tests, small models, one core, no worker available);
 *   runParallel(steps, team)  the steps that are large enough are shared with helper workers (team.ts).
 *
 * To make an analysis of independent parts parallel:
 *
 *   // 1. at module level: how a helper prepares once from `common` (plain data), and then does one item
 *   export const HISTORY = definePart('history', (c: { model: FEModel; opt: Options }) => { const s = setUp(c.model); return (rec: number[][]) => solveOne(s, rec); });
 *   // 2. in the analysis: the worker that runs it already has everything prepared, and does its share with `here`
 *   function* solveAll(model, opt, records): Steps<Result> { const s = setUp(model); return finish(yield* runParts(HISTORY, { model, opt }, records, rec => solveOne(s, rec))); }
 *   // 3. an ordinary synchronous function for tests, scripts and other callers
 *   export const solve = (model, opt, records) => runSerial(solveAll(model, opt, records));
 *
 * and run the generator from `jobSteps` in client.ts. An item must depend only on `common` and on itself, and its
 * result must be plain data (numbers, strings, arrays, typed arrays). If an item throws an Error, the analysis fails with
 * the error of the first such item, as it does without helpers.
 *
 * No shared memory is used (it needs response headers that GitHub Pages cannot send): data is copied to and from the
 * helpers, so only large parts are worth sharing. The decision is made from the time measured for the first item, or
 * from `each` when the caller has an estimate.
 */
import type { SymCSC, Factor, FactorOptions } from './sparse';
import { factorize } from './factor';

/** Cores used so far by the analysis that runs in this worker, for the statistics, and a note if a helper failed. */
export const coreUse = { most: 1, note: '' };

export interface FactorStep { step: 'factor'; A: SymCSC; opt: FactorOptions }
export interface PartsStep { step: 'parts'; kind: string; common: unknown; items: unknown[]; here: (item: any, index: number) => unknown; each?: number; bytes?: number }
export type Step = FactorStep | PartsStep;
/** An analysis that can hand out steps; it returns T. */
export type Steps<T> = Generator<Step, T, any>;

/** Solve for several right-hand sides, together where the kernel can. */
export const solveAll = (f: Factor, bs: Float64Array[]): Float64Array[] => (f.solveMany ? f.solveMany(bs) : bs.map(b => f.solve(b)));

/** Factor a matrix, on several cores when it is large. */
export function* factorStep(A: SymCSC, opt: FactorOptions = {}): Steps<Factor> { return yield { step: 'factor', A, opt }; }

type Prepare = (common: any) => (item: any, index: number) => unknown;
const parts = new Map<string, Prepare>();
/** Register how helpers do the parts of one kind. Returns the kind, with its types, for runParts. */
export function definePart<C, I, R>(kind: string, prepare: (common: C) => (item: I, index: number) => R): PartKind<C, I, R> {
  parts.set(kind, prepare as Prepare);
  return kind as PartKind<C, I, R>;
}
export type PartKind<C, I, R> = string & { __part?: [C, I, R] };
export function preparePart(kind: string, common: unknown): (item: unknown, index: number) => unknown {
  const p = parts.get(kind);
  if (!p) throw new Error(`Unknown kind of parallel part "${kind}"`);
  return p(common);
}
/**
 * Do independent items and return their results in the order of the items. `here` does one item in the calling worker,
 * with what it has already prepared; helpers prepare from `common`. `each`: expected milliseconds per item, if known;
 * `bytes`: memory that a helper needs, if it is large (it limits the number of helpers).
 */
export function* runParts<C, I, R>(kind: PartKind<C, I, R>, common: C, items: I[], here: (item: I, index: number) => R, est: { each?: number; bytes?: number } = {}): Steps<R[]> {
  if (items.length < 2) return items.map(here);
  return (yield { step: 'parts', kind, common, items, here, ...est }) as R[];
}

/** Run an analysis on this thread only. */
export function runSerial<T>(steps: Steps<T>): T {
  let r = steps.next();
  while (!r.done) {
    let value: unknown, error: unknown, failed = false;
    try { value = r.value.step === 'factor' ? factorize(r.value.A, r.value.opt) : r.value.items.map(r.value.here); } catch (e) { failed = true; error = e; }
    r = failed ? steps.throw(error) : steps.next(value);
  }
  return r.value;
}
