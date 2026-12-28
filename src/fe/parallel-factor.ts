/**
 * One factorization on several cores without shared memory.
 *
 * Work is divided along the elimination tree (the fronts of fronts.ts):
 *
 *  - Lower down, whole subtrees go to one worker each ("subtree parallelism"). They need nothing from outside, and
 *    only their last update matrix goes on.
 *  - Near the top there are fewer fronts than workers, and they hold much of the work: about half of it for a plate
 *    or shell and most of it for a solid. There every front is divided into block columns of NB columns, dealt out in
 *    turn to the workers whose subtrees lie below it. The owner of block column k factors it and sends it to the
 *    others, and everybody subtracts it from the block columns they own. The owner of block column k + 1 brings that
 *    one up to date first and sends it on before the rest, so that the others do not wait (look-ahead).
 *
 * This is the scheme of the distributed-memory multifrontal codes: P. R. Amestoy, I. S. Duff, J.-Y. L'Excellent and
 * J. Koster, "A fully asynchronous multifrontal solver using distributed dynamic scheduling", SIAM J. Matrix Anal. Appl.
 * 23(1), 2001; proportional mapping: A. Pothen and C. Sun, "A mapping algorithm for parallel sparse Cholesky factorization",
 * SIAM J. Sci. Comput. 14(5), 1993.
 *
 * Every entry receives the same operations in the same order as on one core (see kernel.c), so the factor, the pivots,
 * the zero pivots and the inertia are the same to the last bit for any number of workers.
 */
import type { SymCSC, FactorOptions, Factor } from './sparse';
import { Fronts, FreeList, NB, blockStart, fronts, planWork, trapezoid } from './fronts';
import { Exports, ensureMemory, kernelExports, loadFronts, residentFactor } from './wasm';
import type { Team } from './team';

/** A front near the top, divided into block columns: pivot blocks 0 .. np-1, then update blocks. Block J belongs to worker group[J % group.length]. */
interface TopFront { s: number; c: number; m: number; col: number; group: number[]; parent: number; kids: { h: number; m: number; rel: Int32Array }[] }
/** What one worker needs to know of the structure (plain data: it is sent to it once per sparsity pattern). */
export interface Piece {
  me: number;
  /** Its subtrees, as fronts numbered 0 .. nf-1 in the order of work. */
  nf: number; c: Int32Array; m: Int32Array; col: Int32Array; x: Int32Array; stored: number; cb: Int32Array; work: number;
  a0: Int32Array; apos: Int32Array; kid0: Int32Array; kids: Int32Array; rel0: Int32Array; rel: Int32Array;
  /** Fronts near the top that it takes part in, children before parents. */
  top: TopFront[];
  /** Update matrices of its subtrees that go on to a front near the top: place in the work array, and that front. */
  out: { h: number; m: number; at: number }[];
  /** Matrix entries of its pivot blocks in top fronts: for each such block the number of entries, and their places. */
  topCount: Int32Array; topPos: Int32Array;
  /** Equations whose original diagonal it needs. */
  diagCols: Int32Array;
}
export interface Plan {
  p: number; pieces: Piece[];
  /** Per worker: index in the matrix values of its entries, and of its diagonals. */
  src: Int32Array[]; dsrc: Int32Array[];
  /** Per worker: where the pivot parts of its subtrees go in the whole factor, as runs [from, to, length]. */
  runs: Float64Array[];
  /** Predicted time over the time on one core. */
  ratio: number; seconds: number;
}

const LEAF_RATE = 9e9, TOP_RATE = 12e9, LATENCY = 2e-4, COPY_RATE = 2.5e9;            // flop/s, seconds per block column, bytes/s
/** Predicted seconds of a factorization on one core. */
export const serialSeconds = (F: Fronts): number => { let t = 0; for (let s = 0; s < F.nf; s++) t += F.flops[s] / (F.c[s] + F.m[s] > 300 ? TOP_RATE : LEAF_RATE); return t + F.nf * 2e-6; };

const plans = new WeakMap<Fronts, Map<number, Plan>>();
/** The division of the work over p workers (kept with the pattern). */
export function planFactor(F: Fronts, p: number): Plan {
  let m = plans.get(F); if (!m) plans.set(F, m = new Map());
  let q = m.get(p); if (!q) m.set(p, q = makePlan(F, p));
  return q;
}

function makePlan(F: Fronts, p: number): Plan {
  const { nf } = F, rate = (s: number) => (F.c[s] + F.m[s] > 300 ? TOP_RATE : LEAF_RATE), cost = new Float64Array(nf), tree = new Float64Array(nf);
  let total = 0;
  for (let s = 0; s < nf; s++) { cost[s] = F.flops[s] / rate(s) + 2e-6; tree[s] += cost[s]; total += cost[s]; if (F.parent[s] >= 0) tree[F.parent[s]] += tree[s]; }
  // Split the largest subtree into its children until none holds more than a small share of the work.
  const isTop = new Uint8Array(nf), open: number[] = [];
  const push = (s: number) => { open.push(s); let i = open.length - 1; while (i > 0) { const q = (i - 1) >> 1; if (tree[open[q]] >= tree[open[i]]) break; [open[q], open[i]] = [open[i], open[q]]; i = q; } };
  const pop = (): number => { const r = open[0], l = open.pop()!; if (open.length) { open[0] = l; let i = 0; for (;;) { let k = i; for (const j of [2 * i + 1, 2 * i + 2]) if (j < open.length && tree[open[j]] > tree[open[k]]) k = j; if (k === i) break; [open[k], open[i]] = [open[i], open[k]]; i = k; } } return r; };
  for (let s = 0; s < nf; s++) if (F.parent[s] < 0) push(s);
  while (open.length && tree[open[0]] > Math.max(total / (5 * p), 2e-3)) { const s = pop(); isTop[s] = 1; for (let k = F.kid0[s]; k < F.kid0[s + 1]; k++) push(F.kids[k]); }
  // Deal the subtrees out in the order of work, so that neighbors in the tree go to the same or the next worker.
  const isRoot = new Uint8Array(nf); let leafTotal = 0;
  for (const s of open) { isRoot[s] = 1; leafTotal += tree[s]; }
  const owner = new Int32Array(nf).fill(-1), load = new Float64Array(p), lo = new Int32Array(nf).fill(p), hi = new Int32Array(nf).fill(-1);
  let done = 0;
  for (let q = 0; q < nf; q++) {
    const s = F.seq[q];
    if (isRoot[s]) { const w = Math.min(p - 1, Math.floor((done + tree[s] / 2) / leafTotal * p)); owner[s] = w; load[w] += tree[s]; done += tree[s]; lo[s] = hi[s] = w; }
    if (F.parent[s] >= 0 && (isRoot[s] || isTop[s])) { const h = F.parent[s]; lo[h] = Math.min(lo[h], lo[s]); hi[h] = Math.max(hi[h], hi[s]); }
    if (isTop[s] && hi[s] < 0) { lo[s] = 0; hi[s] = p - 1; if (F.parent[s] >= 0) { const h = F.parent[s]; lo[h] = 0; hi[h] = p - 1; } }     // a large front without children
  }
  for (let q = nf - 1; q >= 0; q--) { const s = F.seq[q]; if (owner[s] < 0 && !isTop[s]) owner[s] = owner[F.parent[s]]; }
  // Groups of the top fronts, and the predicted finishing time of every worker.
  const time = Float64Array.from(load), group = new Map<number, number[]>(), first = new Float64Array(nf);
  for (let q = 0; q < nf; q++) {
    const s = F.seq[q]; if (!isTop[s]) continue;
    const all = Array.from({ length: hi[s] - lo[s] + 1 }, (_, i) => lo[s] + i).sort((a, b) => time[a] - time[b] || a - b);
    const g = all.slice(0, Math.max(1, Math.min(all.length, Math.floor(cost[s] / 1.5e-3)))).sort((a, b) => a - b);
    let ready = 0; for (const w of g) ready = Math.max(ready, time[w]);
    for (let k = F.kid0[s]; k < F.kid0[s + 1]; k++) ready = Math.max(ready, first[F.kids[k]]);
    const blocks = Math.ceil(F.c[s] / NB), nr = F.c[s] + F.m[s];
    const t = g.length === 1 ? cost[s] : cost[s] / g.length * 1.05 + blocks * LATENCY + 8 * trapezoid(F.c[s], nr) * (g.length - 1) / g.length / COPY_RATE;
    for (const w of g) time[w] = ready + t;
    first[s] = ready + t; group.set(s, g);
  }
  let end = 0; for (const t of time) end = Math.max(end, t);
  const seconds = end + 8 * F.stored * (p - 1) / p / COPY_RATE + 2e-3;
  const pieces: Piece[] = [], src: Int32Array[] = [], dsrc: Int32Array[] = [], runs: Float64Array[] = [];
  const holders = (h: number): number[] => (isTop[h] ? group.get(h)! : [owner[h]]);
  const cBlocks = (c: number) => Math.ceil(c / NB);
  for (let me = 0; me < p; me++) {
    const mine: number[] = []; for (let q = 0; q < nf; q++) { const s = F.seq[q]; if (!isTop[s] && owner[s] === me) mine.push(s); }
    const local = new Map<number, number>(); mine.forEach((s, i) => local.set(s, i));
    const n = mine.length, c = new Int32Array(n), m = new Int32Array(n), col = new Int32Array(n), x = new Int32Array(n), a0 = new Int32Array(n + 1), kid0 = new Int32Array(n + 1), rel0 = new Int32Array(n + 1);
    let stored = 0; const run: number[] = [], kids: number[] = [], out: Piece['out'] = [], work = planWork(F, mine);
    mine.forEach((s, i) => {
      c[i] = F.c[s]; m[i] = F.m[s]; col[i] = F.col[s]; x[i] = stored;
      let len = trapezoid(F.c[s], F.c[s] + F.m[s]); len += len & 1;
      const r = run.length; if (r && run[r - 2] + run[r - 1] === F.x[s]) run[r - 1] += len; else run.push(stored, F.x[s], len);
      stored += len;
      a0[i + 1] = a0[i] + F.a0[s + 1] - F.a0[s]; rel0[i + 1] = rel0[i] + F.m[s];
      for (let k = F.kid0[s]; k < F.kid0[s + 1]; k++) kids.push(local.get(F.kids[k])!);
      kid0[i + 1] = kids.length;
      if (F.parent[s] >= 0 && isTop[F.parent[s]]) out.push({ h: s, m: F.m[s], at: work.cb[s] });
    });
    const apos = new Int32Array(a0[n]), rel = new Int32Array(rel0[n]), from: number[] = [], topPos: number[] = [], topCount: number[] = [], diagCols: number[] = [], diagSrc: number[] = [], top: TopFront[] = [];
    const asrc = new Int32Array(a0[n]);
    mine.forEach((s, i) => { apos.set(F.apos.subarray(F.a0[s], F.a0[s + 1]), a0[i]); asrc.set(F.asrc.subarray(F.a0[s], F.a0[s + 1]), a0[i]); rel.set(F.rel.subarray(F.rel0[s], F.rel0[s + 1]), rel0[i]); for (let j = 0; j < F.c[s]; j++) { diagCols.push(F.col[s] + j); diagSrc.push(F.dsrc[F.col[s] + j]); } });
    for (let q = 0; q < nf; q++) {
      const s = F.seq[q]; if (!isTop[s]) continue;
      const g = group.get(s)!;
      const kin: TopFront['kids'] = [];
      for (let k = F.kid0[s]; k < F.kid0[s + 1]; k++) { const h = F.kids[k]; kin.push({ h, m: F.m[h], rel: F.rel.slice(F.rel0[h], F.rel0[h + 1]) }); }
      const iHold = kin.some(k => holders(k.h).includes(me));
      if (!g.includes(me) && !iHold) continue;
      top.push({ s, c: F.c[s], m: F.m[s], col: F.col[s], group: g, parent: F.parent[s], kids: kin });
      if (!g.includes(me)) continue;
      const nr = F.c[s] + F.m[s], np = cBlocks(F.c[s]);
      const byBlock: { pos: number[]; src: number[] }[] = Array.from({ length: np }, () => ({ pos: [], src: [] })), starts = Array.from({ length: np + 1 }, (_, b) => blockStart(b, nr));
      let b = 0;                                           // the entries are listed column by column
      for (let e = F.a0[s]; e < F.a0[s + 1]; e++) { while (F.apos[e] >= starts[b + 1] && b + 1 < np) b++; while (F.apos[e] < starts[b]) b--; byBlock[b].pos.push(F.apos[e] - starts[b]); byBlock[b].src.push(F.asrc[e]); }
      for (let J = 0; J < np; J++) if (g[J % g.length] === me) {
        topCount.push(byBlock[J].pos.length); for (const t of byBlock[J].pos) topPos.push(t); for (const t of byBlock[J].src) from.push(t);
        for (let j = J * NB; j < Math.min(F.c[s], (J + 1) * NB); j++) { diagCols.push(F.col[s] + j); diagSrc.push(F.dsrc[F.col[s] + j]); }
      }
    }
    const all = new Int32Array(asrc.length + from.length); all.set(asrc); all.set(from, asrc.length);
    src.push(all); dsrc.push(Int32Array.from(diagSrc)); runs.push(Float64Array.from(run));
    pieces.push({ me, nf: n, c, m, col, x, stored, cb: Int32Array.from(mine, s => work.cb[s]), work: work.work, a0, apos, kid0, kids: Int32Array.from(kids), rel0, rel, top, out, topCount: Int32Array.from(topCount), topPos: Int32Array.from(topPos), diagCols: Int32Array.from(diagCols) });
  }
  return { p, pieces, src, dsrc, runs, seconds, ratio: seconds / total };
}

// ---- one worker's share ------------------------------------------------------------------------------------
/** Sending to and receiving from the other workers. Keys are strings; data are arrays of doubles. */
export interface Mail { send(to: number, key: string, data: Float64Array): void; receive(key: string): Promise<Float64Array> }
export interface ShareResult { zeroPivots: number[]; negativePivots: number }
/** What a worker does with finished pivot blocks and pivots. The first worker keeps them; the others send them to it. */
interface Keep {
  /** Address of pivot block J of top front s if the caller has a place for it, else 0 (it is then taken from the work space and `block` is called). */
  place(s: number, J: number): number;
  block(s: number, J: number, values: Float64Array): void;
}

/**
 * Do the share of one worker. `base`: first free byte of the kernel's memory; `x`: address of the factor and the
 * places in it for the subtrees (by default they are stored one after the other in the free memory).
 */
export async function runShare(k: Exports, piece: Piece, base: number, vals: Float64Array, diag: Float64Array, tol: number, mail: Mail, keep: Keep, D: Float64Array, into: { X: number; x: Int32Array } | null, leaves?: (X: Float64Array) => void): Promise<ShareResult> {
  const { me, nf } = piece, n = D.length, align = (b: number) => Math.ceil(b / 16) * 16;
  // Fixed part of the memory, then a heap for block columns.
  let off = align(base); const at: Record<string, number> = {}, take = (name: string, bytes: number) => { at[name] = off; off = align(off + bytes); };
  for (const a of ['c', 'm', 'col', 'x', 'cb', 'a0', 'kid0', 'kids', 'rel0', 'rel', 'apos'] as const) take(a, 4 * piece[a].length);
  let maxKid = 0, maxBlocks = 1; for (const t of piece.top) { maxBlocks = Math.max(maxBlocks, Math.ceil(t.c / NB) + Math.ceil(t.m / NB)); for (const q of t.kids) maxKid = Math.max(maxKid, q.m); }
  take('seq', 4 * nf); take('zp', 4 * Math.max(1, n)); take('counts', 8); take('D', 8 * n); take('diag0', 8 * n); take('relTop', 4 * maxKid); take('at', 4 * maxBlocks); take('one', 8 * NB);
  take('vals', 8 * piece.apos.length); if (!into) take('X', 8 * piece.stored);
  take('CB', 8 * piece.work);
  ensureMemory(k, off);
  const heapAt = off, pool = new FreeList();
  const alloc = (len: number): number => { const q = heapAt + 8 * pool.take(len + (len & 1)); ensureMemory(k, heapAt + 8 * pool.top); return q; };
  const free = (addr: number, len: number) => pool.give((addr - heapAt) / 8, len + (len & 1));
  const F8 = (addr: number, len: number) => new Float64Array(k.memory.buffer, addr, len), I4 = (addr: number, len: number) => new Int32Array(k.memory.buffer, addr, len);
  for (const a of ['c', 'm', 'col', 'x', 'cb', 'a0', 'kid0', 'kids', 'rel0', 'rel', 'apos'] as const) I4(at[a], piece[a].length).set(a === 'x' && into ? into.x : piece[a]);
  { const q = I4(at.seq, nf); for (let i = 0; i < nf; i++) q[i] = i; }
  const nLeaf = piece.apos.length;
  F8(at.vals, nLeaf).set(vals.subarray(0, nLeaf));
  { const q = F8(at.diag0, n); piece.diagCols.forEach((c, i) => { q[c] = diag[i]; }); }
  I4(at.counts, 2).fill(0);
  // The subtrees.
  if (nf) k.factor_fronts(0, nf, at.seq, at.c, at.m, at.col, at.x, at.cb, at.a0, at.apos, at.vals, at.kid0, at.kids, at.rel0, at.rel, into ? into.X : at.X, at.CB, at.D, at.diag0, tol, at.zp, at.counts);
  if (leaves && !into) leaves(F8(at.X, piece.stored).slice());
  { const Dk = F8(at.D, n); for (let i = 0; i < nf; i++) for (let j = piece.col[i]; j < piece.col[i] + piece.c[i]; j++) D[j] = Dk[j]; }

  const tops = new Map(piece.top.map(t => [t.s, t]));
  const owner = (t: TopFront, J: number) => t.group[J % t.group.length];
  /** Which workers own a block of t that block b of its child touches. */
  const targets = (t: TopFront, kid: TopFront['kids'][0], b: number): number[] => {
    const np = Math.ceil(t.c / NB), g = t.group.length, out: number[] = []; let last = -1;
    for (let j = b * NB; j < Math.min(kid.m, (b + 1) * NB); j++) { const q = kid.rel[j], J = q < t.c ? Math.floor(q / NB) : np + Math.floor((q - t.c) / NB); if (J !== last) { last = J; const w = t.group[J % g]; if (!out.includes(w)) out.push(w); } }
    return out;
  };
  /** Update blocks held here for the parent: address (0 when nobody here needs it any more). */
  const held = new Map<string, { addr: number; len: number; heap: boolean }>();
  const handOn = (h: number, m: number, b: number, addr: number, heap: boolean, parent: TopFront) => {
    const len = (m - b * NB) * Math.min(NB, m - b * NB), kid = parent.kids.find(q => q.h === h)!;
    let here = false;
    for (const w of targets(parent, kid, b)) { if (w === me) here = true; else mail.send(w, `u${h}.${b}`, F8(addr, len).slice()); }
    if (here) held.set(`${h}.${b}`, { addr, len, heap }); else if (heap) free(addr, len);
  };
  for (const o of piece.out) { const parent = [...tops.values()].find(t => t.kids.some(q => q.h === o.h))!; for (let b = 0; b * NB < o.m; b++) handOn(o.h, o.m, b, at.CB + 8 * (o.at + blockStart(b, o.m)), false, parent); }

  // The fronts near the top.
  let iv = nLeaf, ip = 0, ic = 0;
  for (const t of piece.top) {
    if (!t.group.includes(me)) continue;
    const { s, c, m } = t, nr = c + m, np = Math.ceil(c / NB), nb = np + Math.ceil(m / NB);
    const row0 = (J: number) => (J < np ? J * NB : c + (J - np) * NB), width = (J: number) => (J < np ? Math.min(NB, c - J * NB) : Math.min(NB, m - (J - np) * NB)), len = (J: number) => (nr - row0(J)) * width(J);
    const addr = new Map<number, number>(), own: number[] = [];
    // Room for the blocks owned here, with the matrix entries in them.
    const placed = new Set<number>();
    for (let J = 0; J < nb; J++) if (owner(t, J) === me) {
      own.push(J);
      let q = J < np ? keep.place(s, J) : 0;
      if (q) placed.add(J); else q = alloc(len(J));
      addr.set(J, q);
      const P = F8(q, len(J)); P.fill(0);
      if (J < np) { const cnt = piece.topCount[ic++]; for (let e = 0; e < cnt; e++) P[piece.topPos[ip++]] += vals[iv++]; }
    }
    // The children, in their order.
    for (const kid of t.kids) {
      if (!kid.m) continue;
      let ready = false;
      for (let b = 0; b * NB < kid.m; b++) {
        if (!targets(t, kid, b).includes(me)) continue;
        const L = (kid.m - b * NB) * Math.min(NB, kid.m - b * NB), key = `${kid.h}.${b}`, mine = held.get(key);
        let q: number;
        if (mine) q = mine.addr;
        else { const data = await mail.receive('u' + key); q = alloc(L); F8(q, L).set(data); }
        if (!ready) { I4(at.relTop, kid.m).set(kid.rel); const tab = I4(at.at, nb); for (let J = 0; J < nb; J++) tab[J] = addr.get(J) ?? 0; ready = true; }
        k.extend_add(q, b, kid.m, at.relTop, 0, 0, c, nr, at.at);
        if (mine) { held.delete(key); if (mine.heap) free(mine.addr, mine.len); } else free(q, L);
      }
    }
    // Elimination, block column by block column.
    /** The others who still have blocks after K. */
    const after = (K: number) => t.group.filter((w, i) => w !== me && i + t.group.length * Math.floor((nb - 1 - i) / t.group.length) > K);
    const factorBlock = (K: number) => {
      const j0 = t.col + K * NB, w = width(K);
      k.factor_block(addr.get(K)!, nr - K * NB, w, at.D + 8 * j0, at.diag0 + 8 * j0, j0, tol, at.zp, at.counts);
      const d = F8(at.D + 8 * j0, w); D.set(d, j0);
      const others = after(K);
      if (others.length) { const msg = new Float64Array(w + len(K)); msg.set(d); msg.set(F8(addr.get(K)!, len(K)), w); others.forEach((o, i) => mail.send(o, `p${s}.${K}`, i === others.length - 1 ? msg : msg.slice())); }
    };
    if (owner(t, 0) === me) factorBlock(0);
    for (let K = 0; K < np; K++) {
      const mineK = owner(t, K) === me, w = width(K);
      let L: number, Dk: number, tmp = 0;
      if (mineK) { L = addr.get(K)!; Dk = at.D + 8 * (t.col + K * NB); }
      else {
        if (!own.some(J => J > K)) break;                                       // nothing left to do here
        const data = await mail.receive(`p${s}.${K}`);
        tmp = alloc(data.length); F8(tmp, data.length).set(data);
        // D first, then the block column; both on 16 bytes.
        Dk = at.one; F8(Dk, w).set(data.subarray(0, w)); L = tmp; F8(L, data.length - w).set(data.subarray(w));
      }
      const update = (J: number) => k.update_block(addr.get(J)!, nr - row0(J), width(J), L + 8 * (row0(J) - K * NB) * w, w, Dk);
      const next = K + 1 < np && owner(t, K + 1) === me;
      if (next) { update(K + 1); factorBlock(K + 1); }
      for (const J of own) if (J > K && !(next && J === K + 1)) update(J);
      if (tmp) free(tmp, w + len(K));
      if (mineK && !placed.has(K)) { keep.block(s, K, F8(L, len(K)).slice()); free(L, len(K)); }
    }
    if (t.parent >= 0) { const parent = tops.get(t.parent)!; for (const J of own) if (J >= np) handOn(s, m, J - np, addr.get(J)!, true, parent); }
  }
  const counts = I4(at.counts, 2);
  return { zeroPivots: Array.from(I4(at.zp, counts[0])), negativePivots: counts[1] };
}

/** Names of the messages of one factorization between the workers. */
export type FactorMessage =
  | { op: 'x'; data: Float64Array }                                   // a helper's subtrees: their part of the factor
  | { op: 'block'; s: number; J: number; data: Float64Array }          // a finished pivot block of a top front
  | { op: 'pivots'; D: Float64Array; zeroPivots: number[]; negativePivots: number };

/**
 * Factor A with p workers: this one and p − 1 helpers of the team. The factor ends up in this worker's kernel memory, as
 * after a factorization on one core. Throws if a helper fails (the caller then does the work alone).
 */
export async function factorParallel(team: Team, A: SymCSC, p: number, opt: FactorOptions = {}): Promise<Factor> {
  const k = kernelExports();
  if (!k) throw new Error('The WebAssembly kernel is not loaded');
  const F = fronts(A), plan = planFactor(F, p), tol = opt.tol ?? 1e-12, lay = loadFronts(k, F), X = lay.at.X;
  const pick = (i: Int32Array) => { const v = new Float64Array(i.length), a = A.val; for (let q = 0; q < i.length; q++) v[q] = i[q] >= 0 ? a[i[q]] : 0; return v; };
  const place = (s: number, J: number) => X + 8 * (F.x[s] + blockStart(J, F.c[s] + F.m[s])), put = (addr: number, data: Float64Array) => new Float64Array(k.memory.buffer, addr, data.length).set(data);
  const D = new Float64Array(F.n), zeroPivots: number[] = [];
  let negativePivots = 0, waiting = p - 1, finished: () => void = () => undefined;
  const all = new Promise<void>(r => { finished = r; if (!waiting) r(); });
  const run = team.startFactor(p, (from, msg) => {
    if (msg.op === 'x') { const r = plan.runs[from]; for (let i = 0; i < r.length; i += 3) put(X + 8 * r[i + 1], msg.data.subarray(r[i], r[i] + r[i + 2])); }
    else if (msg.op === 'block') put(place(msg.s, msg.J), msg.data);
    else { const c = plan.pieces[from].diagCols; for (let i = 0; i < c.length; i++) D[c[i]] = msg.D[i]; for (const z of msg.zeroPivots) zeroPivots.push(z); negativePivots += msg.negativePivots; if (--waiting === 0) finished(); }
  });
  try {
    for (let w = 1; w < p; w++) run.begin(w, plan, F.n, pick(plan.src[w]), pick(plan.dsrc[w]), tol);
    const own = plan.pieces[0], x = new Int32Array(own.nf);
    // Places of the own subtrees in the whole factor.
    { const r = plan.runs[0]; let i = 0; for (let e = 0; e < own.nf; e++) { while (own.x[e] >= r[i] + r[i + 2]) i += 3; x[e] = r[i + 1] + own.x[e] - r[i]; } }
    const mine = await run.guard(runShare(k, own, lay.at.vals, pick(plan.src[0]), pick(plan.dsrc[0]), tol, run.mail, { place, block: () => undefined }, D, { X, x }));
    zeroPivots.push(...mine.zeroPivots); negativePivots += mine.negativePivots;
    await run.guard(all);
  } finally { run.end(); }
  // The pivots of this worker's columns were written to D by runShare; the helpers' arrived in their last messages.
  put(lay.at.D, D);
  return residentFactor(k, F, lay, zeroPivots.sort((a, b) => a - b), negativePivots, 'WebAssembly');
}
