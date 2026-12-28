/**
 * Helper workers for one analysis: starting them, sending them work, and running an analysis written as steps
 * (parallel.ts) with them.
 *
 * The worker that runs the analysis starts the helpers itself, so ending that worker (Cancel) also ends them. A helper
 * runs `helperMain` (below) and does two kinds of work: a share of a factorization (parallel-factor.ts), for which the
 * helpers also talk to each other over message channels, and independent parts. If a helper fails for any reason, all
 * helpers are stopped and the work is done again here on one core, with a note in the results.
 *
 * The number of cores is limited by leases: `lease(want)` asks how many more cores may be used now, and `giveBack`
 * returns them, so that analyses running side by side do not start more threads than the computer has cores.
 */
import { SymCSC } from './sparse';
import type { Factor, FactorOptions } from './sparse';
import { fronts } from './fronts';
import { factorize, solverKernel, Kernel } from './factor';
import { Step, Steps, PartsStep, preparePart, coreUse } from './parallel';
import { FactorMessage, Mail, Piece, Plan, factorParallel, runShare, scheduleFactor, serialSeconds } from './parallel-factor';
import { factorWasm, forgetLayout, kernelExports, loadWasmKernel, wasmFailure, wasmMemoryBytes, wasmReady } from './wasm';

/** One side of a two-way connection: a Worker, the global scope of a worker, or a MessagePort. */
export interface Port { post(msg: unknown, transfer?: Transferable[]): void; listen(on: (msg: any) => void): void; close?(): void }
/** How to start helpers here. `start` returns the connection to a new helper and calls `failed` if it stops by itself. */
export interface TeamHost {
  start(failed: (message: string) => void): Port; lease(want: number): Promise<number>; giveBack(n: number): void;
  /** Memory that all helpers together may take (bytes). */
  memory: number;
}

type ToHelper =
  | { op: 'peers'; me: number; ports: { to: number; port: MessagePort }[] }
  | { op: 'factor'; run: number; plan: number; piece: Piece | null; n: number; vals: Float64Array; diag: Float64Array; tol: number }
  | { op: 'mail'; run: number; key: string; data: Float64Array }
  | { op: 'common'; run: number; kind: string; common: unknown; kernel: Kernel }
  | { op: 'item'; run: number; index: number; item: unknown };
type FromHelper = { run: number } & (FactorMessage | { op: 'mail'; key: string; data: Float64Array } | { op: 'result'; index: number; value?: unknown; error?: string; bytes: number } | { op: 'fail'; message: string });

const wrapPort = (p: MessagePort): Port => ({ post: (m, t) => p.postMessage(m, t ?? []), listen: on => { p.onmessage = ev => on(ev.data); }, close: () => p.close() });

/** Data that arrive before anyone waits for them, and the other way round. */
class Mailbox {
  private box = new Map<string, Float64Array>(); private waiting = new Map<string, (d: Float64Array) => void>();
  put(key: string, d: Float64Array): void { const w = this.waiting.get(key); if (w) { this.waiting.delete(key); w(d); } else this.box.set(key, d); }
  poll(key: string): Float64Array | undefined { const d = this.box.get(key); if (d) this.box.delete(key); return d; }
  take(key: string): Promise<Float64Array> { const d = this.box.get(key); if (d) { this.box.delete(key); return Promise.resolve(d); } return new Promise(r => { this.waiting.set(key, r); }); }
}

/** Let messages that have arrived be handled before going on. */
const breathe = (): Promise<void> => new Promise(r => {
  const im = (globalThis as { setImmediate?: (f: () => void) => void }).setImmediate;
  if (im) { im(r); return; }
  bell ??= new MessageChannel(); bell.port1.onmessage = () => r(); bell.port2.postMessage(0);
});
let bell: MessageChannel | null = null;
const ms = () => performance.now();

export class HelperFailure extends Error {}
/** A helper that has grown beyond this many bytes is ended after use, because the memory of WebAssembly cannot shrink. */
const KEEP_BYTES = 96e6;

let planIds = 0;
const planId = new WeakMap<Plan, number>();

export class Team {
  private helpers: { port: Port; plans: number[] }[] = [];
  private runs = 0;
  private listeners = new Map<number, (from: number, msg: FromHelper) => void>();
  /** Medium-sized factorizations seen before there were helpers. */
  private medium = 0;
  private failure: ((e: Error) => void) | null = null;
  /** Work below these times (seconds of factorization, milliseconds of parts) is not shared; `force` shares whatever can be, for tests. */
  readonly limits = { factor: 0.08, parts: 150, force: false };
  constructor(readonly host: TeamHost) {}

  get size(): number { return this.helpers.length; }
  /** Stop all helpers. */
  stop(): void { for (const h of this.helpers) h.port.close?.(); this.helpers = []; this.listeners.clear(); }
  private failed(message: string): void { const f = this.failure; this.stop(); f?.(new HelperFailure(message)); }
  private start(): Port { try { return this.host.start(m => this.failed(m)); } catch (e) { throw new HelperFailure(`a helper could not be started (${(e as Error).message})`); } }
  /** Have at least n helpers, each connected with all the others. */
  private grow(n: number): void {
    while (this.helpers.length < n) {
      const me = this.helpers.length + 1, port = this.start();
      port.listen((msg: FromHelper) => { if (msg.op === 'fail') this.failed(msg.message); else this.listeners.get(msg.run)?.(me, msg); });
      const ports: { to: number; port: MessagePort }[] = [];
      for (let j = 1; j < me; j++) { const c = new MessageChannel(); ports.push({ to: j, port: c.port1 }); this.helpers[j - 1].port.post({ op: 'peers', me: j, ports: [{ to: me, port: c.port2 }] } satisfies ToHelper, [c.port2]); }
      port.post({ op: 'peers', me, ports } satisfies ToHelper, ports.map(q => q.port));
      this.helpers.push({ port, plans: [] });
    }
  }
  /** Reject as soon as a helper fails. */
  private guard<T>(p: Promise<T>): Promise<T> { return new Promise((resolve, reject) => { this.failure = reject; p.then(resolve, reject); }); }

  /** Start helpers ahead of the first large step, while the model is being set up. */
  prepare(n: number): void { try { this.grow(n); } catch { /* the step itself will say so */ } }
  /** Used by factorParallel. */
  startFactor(p: number, on: (from: number, msg: FactorMessage) => void) {
    this.grow(p - 1);
    const run = ++this.runs, box = new Mailbox();
    let over = false;
    this.listeners.set(run, (from, msg) => { if (msg.op === 'mail') box.put(msg.key, msg.data); else on(from, msg as FactorMessage); });
    const mail: Mail = { send: (to, key, data) => this.helpers[to - 1]?.port.post({ op: 'mail', run, key, data } satisfies ToHelper, [data.buffer]), receive: async key => { const d = await box.take(key); if (over) throw new HelperFailure('stopped'); return d; }, poll: key => box.poll(key), breathe: async () => { await breathe(); if (over) throw new HelperFailure('stopped'); } };
    return {
      mail, guard: <T>(q: Promise<T>) => this.guard(q),
      begin: (w: number, plan: Plan, n: number, vals: Float64Array, diag: Float64Array, tol: number) => {
        let id = planId.get(plan); if (!id) planId.set(plan, id = ++planIds);
        const h = this.helpers[w - 1], known = h.plans.includes(id);
        if (!known) h.plans = [id];                               // a helper keeps the structure of its last plan
        h.port.post({ op: 'factor', run, plan: id, piece: known ? null : plan.pieces[w], n, vals, diag, tol } satisfies ToHelper, [vals.buffer, diag.buffer]);
      },
      end: () => { over = true; this.listeners.delete(run); this.failure = null; },
    };
  }

  /** One matrix: on several cores if that is expected to be faster. */
  async factor(A: SymCSC, opt: FactorOptions): Promise<Factor> {
    if (solverKernel.choice !== 'wasm' || !wasmReady()) return factorize(A, opt);
    const F = fronts(A), alone = serialSeconds(F);
    if (alone < this.limits.factor) return factorize(A, opt);
    // Starting helpers takes about a tenth of a second. For a matrix of this size that pays off only when more of them follow.
    if (!this.helpers.length && alone < 3 * this.limits.factor && this.medium++ === 0) return factorize(A, opt);
    const got = await this.host.lease(MAX_CORES - 1);
    let p = 1;
    try {
      let best = alone * 0.9;
      for (const q of [2, 3, 4, 6, 8, 12, got + 1]) { if (q > got + 1) continue; const t = scheduleFactor(F, q).seconds; if (t < best * 0.97) { best = t; p = q; } }
      if (this.limits.force) p = got + 1;
      if (got + 1 > p) this.host.giveBack(got + 1 - p);
      if (p === 1) return factorize(A, opt);
      const f = await factorParallel(this, A, p, opt);
      coreUse.most = Math.max(coreUse.most, p);
      if (F.stored * 8 / p > KEEP_BYTES) this.stop();
      return f;
    } catch (e) {
      if (p === 1) throw e;
      this.stop(); forgetLayout();
      coreUse.note = `The factorization was done on one core: ${(e as Error).message}`;
      return factorize(A, opt);
    } finally { if (p > 1) this.host.giveBack(p - 1); }
  }

  /** Independent parts: on several cores if they take long enough. */
  async parts(step: PartsStep, spent: number): Promise<unknown[]> {
    const { items, here } = step, n = items.length, out = new Array<unknown>(n);
    let next = 0, each = step.each ?? 0;
    if (!each) { const t = ms(); out[0] = here(items[0], 0); next = 1; each = ms() - t; }
    const left = n - next, serial = left * each;
    const alone = () => { for (; next < n; next++) out[next] = here(items[next], next); return out; };
    if (left < 2 || serial < this.limits.parts) return alone();
    // A helper first prepares what this worker already has, which takes about as long as it took here.
    const gain = (h: number) => serial - Math.max(serial / (h + 1), Math.min(spent, serial) + each * Math.max(1, Math.floor((left - 1) / (h + 1))));
    const got = await this.host.lease(Math.min(MAX_CORES - 1, left - 1, step.bytes ? Math.floor(this.host.memory / step.bytes) : MAX_CORES));
    if (got < 1 || this.limits.parts > 0 && gain(got) < 0.1 * serial) { this.host.giveBack(got); return alone(); }
    const h = got, errors = new Map<number, Error>(), busy = new Map<number, Set<number>>();
    let stopAt = n, wake: () => void = () => undefined, large = false;
    const run = ++this.runs;
    try {
      this.grow(h);
      const give = (w: number) => { const mine = busy.get(w)!; while (mine.size < 2 && next < stopAt) { const i = next++; mine.add(i); this.helpers[w - 1].port.post({ op: 'item', run, index: i, item: items[i] } satisfies ToHelper); } };
      this.listeners.set(run, (from, msg) => {
        if (msg.op !== 'result') return;
        busy.get(from)!.delete(msg.index); large ||= msg.bytes > KEEP_BYTES;
        if (msg.error !== undefined) { errors.set(msg.index, new Error(msg.error)); stopAt = Math.min(stopAt, msg.index); } else out[msg.index] = msg.value;
        give(from); wake();
      });
      // The first items stay here; each helper gets one item, then a second one so that it does not wait for the next.
      const first = next++;
      for (let w = 1; w <= h; w++) { busy.set(w, new Set()); this.helpers[w - 1].port.post({ op: 'common', run, kind: step.kind, common: step.common, kernel: solverKernel.choice } satisfies ToHelper); }
      const one = (w: number) => { if (next < stopAt) { const i = next++; busy.get(w)!.add(i); this.helpers[w - 1].port.post({ op: 'item', run, index: i, item: items[i] } satisfies ToHelper); } };
      for (let w = 1; w <= h; w++) one(w);
      const work = async () => {
        const mine = (i: number) => { try { out[i] = here(items[i], i); } catch (e) { errors.set(i, e as Error); stopAt = Math.min(stopAt, i); } };
        mine(first);
        for (;;) {
          await breathe();
          if (next < stopAt) { mine(next++); continue; }
          let waiting = false; for (const s of busy.values()) for (const i of s) if (i < stopAt) waiting = true;
          if (!waiting) return;
          await new Promise<void>(r => { wake = r; });
        }
      };
      for (let w = 1; w <= h; w++) give(w);
      await this.guard(work());
      coreUse.most = Math.max(coreUse.most, h + 1);
    } catch (e) {
      // Something went wrong with the helpers, not with an item: do here what they had not finished.
      this.stop();
      coreUse.note = `The parts of this analysis were done on one core: ${(e as Error).message}`;
      errors.clear();
      for (let i = 0; i < n; i++) if (out[i] === undefined) out[i] = here(items[i], i);
      return out;
    } finally { this.listeners.delete(run); this.failure = null; if (large) this.stop(); this.host.giveBack(h); }
    if (errors.size) throw errors.get(Math.min(...errors.keys()))!;
    return out;
  }

  /** Run an analysis; the numbers are the same as with runSerial. */
  async run<T>(steps: Steps<T>): Promise<T> {
    const t0 = ms(); coreUse.most = 1; coreUse.note = '';
    let r = steps.next();
    while (!r.done) {
      const s: Step = r.value;
      let value: unknown, error: unknown, bad = false;
      try { value = s.step === 'factor' ? await this.factor(s.A, s.opt) : await this.parts(s, ms() - t0); } catch (e) { bad = true; error = e; }
      r = bad ? steps.throw(error) : steps.next(value);
    }
    return r.value;
  }
}
/** Most cores one analysis uses. */
export const MAX_CORES = 16;

/** Browsers first run WebAssembly in a quickly compiled, slow form. Some work at the start makes them compile the fast one before it is needed. */
function warmUp(): void {
  const n = 240, colPtr = Int32Array.from({ length: n + 1 }, (_, j) => j * (j + 1) / 2), rowIdx = new Int32Array(n * (n + 1) / 2), val = new Float64Array(rowIdx.length);
  for (let j = 0, p = 0; j < n; j++) for (let i = 0; i <= j; i++, p++) { rowIdx[p] = i; val[p] = i === j ? n : 0.5; }
  const A = new SymCSC(n, colPtr, rowIdx, val);
  for (let k = 0; k < 8; k++) factorWasm(A).dispose?.();
  forgetLayout();
}
// ---- the helper's side ------------------------------------------------------------------------------------------
/** What a helper worker runs. `owner` is the connection to the worker that started it. */
export function helperMain(owner: Port): (msg: ToHelper) => void {
  const ready = loadWasmKernel().then(ok => { if (ok) warmUp(); return ok; }), peers = new Map<number, Port>(), boxes = new Map<number, Mailbox>(), pieces = new Map<number, Piece>();
  let part: { run: number; f: Promise<(item: unknown, index: number) => unknown> } | null = null, queue: Promise<void> = Promise.resolve();
  const box = (run: number) => { let b = boxes.get(run); if (!b) boxes.set(run, b = new Mailbox()); return b; };
  const fail = (e: unknown) => owner.post({ run: 0, op: 'fail', message: (e as Error)?.message || String(e) } satisfies FromHelper);
  const share = async (msg: ToHelper & { op: 'factor' }) => {
    await ready;
    const k = kernelExports();
    if (!k) throw new Error(`a helper could not load the WebAssembly kernel (${wasmFailure()})`);
    forgetLayout();
    if (msg.piece) { pieces.clear(); pieces.set(msg.plan, msg.piece); }
    const piece = pieces.get(msg.plan)!, D = new Float64Array(msg.n), { run } = msg, inbox = box(run);
    const post = (m: FactorMessage | { op: 'mail'; key: string; data: Float64Array }, data: Float64Array) => owner.post({ run, ...m } as FromHelper, [data.buffer]);
    const mail: Mail = {
      send: (to, key, data) => { if (to === 0) post({ op: 'mail', key, data }, data); else peers.get(to)!.post({ op: 'mail', run, key, data } satisfies ToHelper, [data.buffer]); },
      receive: key => inbox.take(key), poll: key => inbox.poll(key), breathe,
    };
    const r = await runShare(k, piece, (k.__heap_base.value as number) || 65536, msg.vals, msg.diag, msg.tol, mail, { place: () => 0, block: (s, J, data) => post({ op: 'block', s, J, data }, data) }, D, null, data => post({ op: 'x', data }, data));
    const mine = Float64Array.from(piece.diagCols, c => D[c]);
    post({ op: 'pivots', D: mine, ...r }, mine);
    boxes.delete(run);
  };
  return msg => {
    if (msg.op === 'peers') for (const q of msg.ports) { const p = wrapPort(q.port); peers.set(q.to, p); p.listen((m: ToHelper & { op: 'mail' }) => box(m.run).put(m.key, m.data)); }
    else if (msg.op === 'mail') box(msg.run).put(msg.key, msg.data);
    else if (msg.op === 'factor') queue = queue.then(() => share(msg)).catch(fail);
    else if (msg.op === 'common') {
      const f = ready.then(() => { solverKernel.choice = msg.kernel; return preparePart(msg.kind, msg.common); });
      f.catch(() => undefined); part = { run: msg.run, f };
    } else if (msg.op === 'item') {
      const p = part!, { run, index } = msg;
      queue = queue.then(async () => {
        let value: unknown, error: string | undefined;
        try { value = (await p.f)(msg.item, index); } catch (e) { error = (e as Error).message || String(e); }
        owner.post({ run, op: 'result', index, value, error, bytes: wasmMemoryBytes() } satisfies FromHelper);
      }).catch(fail);
    }
  };
}
