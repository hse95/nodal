/**
 * Moving components apart so that none overlaps another. Used on every graph Nodal lays out itself (examples,
 * templates, benchmarks opened as components) and by Edit > Spread out overlapping components.
 *
 * Each component counts with its largest size over the display modes of View > Components on the canvas, so
 * a graph that is clear in one mode is clear in all of them. Two overlapping components are separated along
 * the direction that needs the smaller move: to the right (with everything to the right of them, so columns
 * stay aligned) or downwards (with everything below in the same column).
 */
import { registry, portsOf } from '../core/graph';
import type { NodeData, ProjectFile } from '../core/types';
import { nodeLayout, COMP_LABELS } from './nodeSize';

const GAP_X = 18, GAP_Y = 14;

/** The largest width and height of a component over all display modes. */
export function footprint(n: NodeData, p: ProjectFile): { w: number; h: number } {
  const def = registry.get(n.type), { inputs, outputs } = portsOf(n, p);
  let w = 0, h = 0;
  for (const [mode] of COMP_LABELS) { const l = nodeLayout(n, def, inputs, outputs, mode); w = Math.max(w, l.w); h = Math.max(h, l.h); }
  return { w, h };
}

interface Box { x: number; y: number; w: number; h: number; ids: string[] }

/** Move boxes apart until none is closer to another than the gaps. Returns how many moves it took. */
function separate(bs: Box[], gapX: number, gapY: number): number {
  let moves = 0;
  for (let iter = 0; iter < 5000; iter++) {
    const order = [...bs].sort((a, b) => a.x - b.x || a.y - b.y);
    let pair: [Box, Box] | null = null;
    search: for (let i = 0; i < order.length; i++) for (let j = i + 1; j < order.length; j++) {
      const a = order[i], b = order[j];
      if (b.x >= a.x + a.w + gapX) break;             // sorted by x: nothing further right can touch a
      if (a.y < b.y + b.h + gapY && b.y < a.y + a.h + gapY) { pair = [a, b]; break search; }
    }
    if (!pair) return moves;
    const [a, b] = pair;                                // a.x <= b.x
    const needX = a.x + a.w + gapX - b.x;
    const [top, low] = a.y <= b.y ? [a, b] : [b, a];
    const needY = top.y + top.h + gapY - low.y;
    if (Math.abs(a.x - b.x) >= 1 && needX <= needY) {
      const from = b.x;
      for (const n of bs) if (n !== a && n.x >= from - 0.5) n.x += needX;
    } else {
      const from = low.y, x0 = low.x, x1 = low.x + low.w;
      for (const n of bs) if (n !== top && n.y >= from - 0.5 && n.x < x1 && n.x + n.w > x0) n.y += needY;
    }
    moves++;
  }
  return moves;
}

/** Separate overlapping components of `p` (only those in `only`, if given). Returns how many moves it took. */
export function untangle(p: ProjectFile, only?: ReadonlySet<string>): number {
  const ns = p.graph.nodes.filter(n => !only || only.has(n.id));
  const bs = ns.map(n => ({ x: n.x, y: n.y, ...footprint(n, p), ids: [n.id] }));
  const moves = separate(bs, GAP_X, GAP_Y);
  ns.forEach((n, i) => { n.x = bs[i].x; n.y = bs[i].y; });
  return moves;
}

/** The frame drawn around a group, outside its components (the title sits in the top margin). */
export const FRAME = { side: 14, top: 30 };

/**
 * For graphs that Nodal lays out itself: untangle the components, then move whole groups apart, so that no two
 * group frames cross and no other component stands inside a frame. Each group moves as one piece.
 */
export function tidy(p: ProjectFile): void {
  untangle(p);
  const at = new Map(p.graph.nodes.map(n => [n.id, n])), done = new Set<string>(), blocks: Box[] = [];
  const add = (ids: string[], side: number, top: number) => {
    const q = ids.map(id => ({ n: at.get(id)!, ...footprint(at.get(id)!, p) }));
    const x = Math.min(...q.map(b => b.n.x)) - side, y = Math.min(...q.map(b => b.n.y)) - top;
    blocks.push({ x, y, w: Math.max(...q.map(b => b.n.x + b.w)) + side - x, h: Math.max(...q.map(b => b.n.y + b.h)) + side - y, ids });
    for (const id of ids) done.add(id);
  };
  // Groups that share components stay together.
  const sets: Set<string>[] = [];
  for (const g of p.graph.groups) {
    let cur = new Set(g.nodes.filter(id => at.has(id)));
    for (let i = sets.length - 1; i >= 0; i--) if ([...cur].some(id => sets[i].has(id))) { cur = new Set([...cur, ...sets[i]]); sets.splice(i, 1); }
    if (cur.size) sets.push(cur);
  }
  for (const q of sets) add([...q], FRAME.side, FRAME.top);
  for (const n of p.graph.nodes) if (!done.has(n.id)) add([n.id], 0, 0);
  const from = blocks.map(b => [b.x, b.y]);
  separate(blocks, 12, 12);
  blocks.forEach((b, i) => { for (const id of b.ids) { const n = at.get(id)!; n.x += b.x - from[i][0]; n.y += b.y - from[i][1]; } });
}
