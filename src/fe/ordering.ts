/**
 * Fill-reducing node orderings. All work on the node graph (a node's six DOFs stay together), which is
 * small enough for exact degrees and quick trials.
 *
 *  - Minimum degree (sparse.ts): best for small and irregular models.
 *  - Nested dissection: the graph is split by a small set of separator nodes into two parts with no edges
 *    between them; each part is ordered first (recursively), the separator last. Separators come from
 *    breadth-first level structures started at a pseudo-peripheral node (A. George, "Nested dissection of
 *    a regular finite element mesh", SIAM J. Numer. Anal. 10(2), 1973; A. George and J. W. H. Liu, Computer
 *    Solution of Large Sparse Positive Definite Systems, 1981, ch. 8). Parts of fewer than LEAF nodes are
 *    ordered by minimum degree. On large 3D frames and plates this cuts the work of the factorization a
 *    great deal.
 *  - Reverse Cuthill–McKee: kept as a candidate for long, thin models.
 *  - Nodes inside members first: a node with at most two neighbors adds no fill when it is eliminated at once. Where a model has
 *    many of them (members divided into elements), they come first and the rest, now as small as the undivided model, is ordered
 *    by the methods above.
 *
 * `chooseOrdering` tries the candidates and keeps the one with the least predicted work (the sum of the
 * squared column counts of the factor, which tracks the operation count). Minimum degree is tried only up to
 * MD_LIMIT nodes: above that it becomes slow (2.5 s for the 8,619-node 3D frame of `npm run bench`, against
 * 32 ms for nested dissection, which also gave less work on every large model measured).
 */
import { minDegreeOrder, rcmOrder } from './sparse';

const LEAF = 120, MD_LIMIT = 3000;

/** Work of the factorization under an ordering, from the node-level elimination tree: Σ (column count)². */
export function orderingCost(n: number, adj: number[][], perm: Int32Array): { fill: number; work: number } {
  const inv = new Int32Array(n);
  for (let k = 0; k < n; k++) inv[perm[k]] = k;
  const parent = new Int32Array(n).fill(-1), flag = new Int32Array(n).fill(-1), cnt = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    flag[k] = k;
    for (const nb of adj[perm[k]]) {
      let i = inv[nb];
      if (i >= k) continue;
      for (; flag[i] !== k; i = parent[i]) { if (parent[i] === -1) parent[i] = k; cnt[i]++; flag[i] = k; }
    }
  }
  let fill = 0, work = 0;
  for (let k = 0; k < n; k++) { fill += cnt[k]; work += (cnt[k] + 1) * (cnt[k] + 1); }
  return { fill, work };
}

export function nestedDissection(n: number, adj: number[][]): Int32Array {
  const order: number[] = [], owner = new Int32Array(n), seen = new Int32Array(n);
  let stamp = 0, nextId = 0;
  /** Breadth-first level structure from `start` over the nodes owned by `id`. */
  const bfs = (start: number, id: number): number[][] => {
    const s = ++stamp, out: number[][] = [[start]];
    seen[start] = s;
    for (;;) {
      const next: number[] = [];
      for (const x of out[out.length - 1]) for (const y of adj[x]) if (owner[y] === id && seen[y] !== s) { seen[y] = s; next.push(y); }
      if (!next.length) return out;
      out.push(next);
    }
  };
  const leaf = (nodes: number[]) => {
    if (nodes.length <= 2) { order.push(...nodes); return; }
    const local = new Map<number, number>(); nodes.forEach((x, i) => local.set(x, i));
    const sub = nodes.map(x => { const l: number[] = []; for (const y of adj[x]) { const j = local.get(y); if (j !== undefined) l.push(j); } return l; });
    const p = minDegreeOrder(nodes.length, sub);
    for (let k = 0; k < p.length; k++) order.push(nodes[p[k]]);
  };
  // Depth first with an explicit stack; a separator is pushed under its two parts so it comes out after them.
  const stack: { nodes: number[]; sep?: boolean }[] = [{ nodes: Array.from({ length: n }, (_, i) => i) }];
  while (stack.length) {
    const { nodes, sep } = stack.pop()!;
    if (sep) { order.push(...nodes); continue; }
    if (nodes.length <= LEAF) { leaf(nodes); continue; }
    const id = ++nextId;
    for (const x of nodes) owner[x] = id;
    // Connected components are ordered separately.
    const comps: { nodes: number[]; id: number }[] = [];
    for (const x of nodes) if (owner[x] === id) {
      const comp = bfs(x, id).flat(), cid = ++nextId;
      for (const y of comp) owner[y] = cid;
      comps.push({ nodes: comp, id: cid });
    }
    if (comps.length > 1) { for (let c = comps.length - 1; c >= 0; c--) stack.push({ nodes: comps[c].nodes }); continue; }
    const cid = comps[0].id;
    // Pseudo-peripheral start: restart from a low-degree node of the last level while the structure gets deeper.
    let lv = bfs(nodes[0], cid);
    for (let t = 0; t < 4; t++) {
      const last = lv[lv.length - 1];
      let cand = last[0];
      for (const x of last) if (adj[x].length < adj[cand].length) cand = x;
      const lv2 = bfs(cand, cid);
      if (lv2.length <= lv.length) break;
      lv = lv2;
    }
    if (lv.length < 3) { leaf(nodes); continue; }
    // Separator: the smallest level that leaves at least a quarter of the nodes on each side.
    const total = nodes.length;
    let before = lv[0].length, best = -1, bestSize = Infinity, half = -1;
    for (let k = 1; k < lv.length - 1; k++) {
      const after = total - before - lv[k].length;
      if (before >= 0.25 * total && after >= 0.25 * total && lv[k].length < bestSize) { best = k; bestSize = lv[k].length; }
      if (half < 0 && before + lv[k].length >= total / 2) half = k;
      before += lv[k].length;
    }
    if (best < 0) best = half > 0 ? half : lv.length >> 1;
    const A: number[] = [], B: number[] = [], S: number[] = [];
    for (let k = 0; k < lv.length; k++) { if (k < best) A.push(...lv[k]); else if (k > best) B.push(...lv[k]); }
    // A level node with no neighbor on the far side separates nothing: it joins the near part.
    const bid = ++nextId;
    for (const x of B) owner[x] = bid;
    for (const x of lv[best]) { if (adj[x].some(y => owner[y] === bid)) S.push(x); else A.push(x); }
    stack.push({ nodes: S, sep: true }, { nodes: B }, { nodes: A });
  }
  return Int32Array.from(order);
}

/** Eliminate the nodes with at most two neighbors one after another; `rest` is what remains, with the edges that the elimination adds. */
function insideFirst(n: number, adj: number[][]): { first: number[]; rest: number[]; adj: number[][] } {
  const near = adj.map(a => new Set(a)), first: number[] = [], gone = new Uint8Array(n), queue: number[] = [];
  for (let i = 0; i < n; i++) if (near[i].size <= 2) queue.push(i);
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q]; if (gone[i]) continue;
    gone[i] = 1; first.push(i); const ends = [...near[i]];
    for (const x of ends) near[x].delete(i);
    if (ends.length === 2) { near[ends[0]].add(ends[1]); near[ends[1]].add(ends[0]); }
    for (const x of ends) if (!gone[x] && near[x].size <= 2) queue.push(x);
  }
  const rest: number[] = [], at = new Int32Array(n).fill(-1); for (let i = 0; i < n; i++) if (!gone[i]) { at[i] = rest.length; rest.push(i); }
  return { first, rest, adj: rest.map(i => Array.from(near[i], x => at[x])) };
}

/** For measurements and tests: use one ordering only ('' = choose). */
export const orderingOptions = { force: '' as '' | 'md' | 'nd' | 'rcm' };

/** The fill-reducing node ordering used by the solver: the candidate with the least predicted work. */
export function chooseOrdering(n: number, adj: number[][]): { perm: Int32Array; name: string } {
  const f = orderingOptions.force;
  if (f === 'md' || n <= 2) return { perm: minDegreeOrder(n, adj), name: 'minimum degree' };
  if (f === 'rcm') return { perm: rcmOrder(n, adj), name: 'reverse Cuthill-McKee' };
  if (f === 'nd') return { perm: nestedDissection(n, adj), name: 'nested dissection' };
  const cands: { perm: Int32Array; name: string }[] = [];
  if (n <= MD_LIMIT) cands.push({ perm: minDegreeOrder(n, adj), name: 'minimum degree' });
  cands.push({ perm: rcmOrder(n, adj), name: 'reverse Cuthill-McKee' });
  if (n > 2 * LEAF) cands.push({ perm: nestedDissection(n, adj), name: 'nested dissection' });
  if (n > 2 * LEAF) {
    const r = insideFirst(n, adj);
    if (r.first.length > 0.1 * n && r.rest.length) { const c = chooseOrdering(r.rest.length, r.adj); cands.push({ perm: Int32Array.from([...r.first, ...Array.from(c.perm, k => r.rest[k])]), name: `nodes inside members first, then ${c.name}` }); }
  }
  let best = cands[0], bestWork = Infinity;
  for (const c of cands) { const w = orderingCost(n, adj, c.perm).work; if (w < bestWork) { bestWork = w; best = c; } }
  return best;
}
