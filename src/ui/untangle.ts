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

/** Separate overlapping components of `p` (only those in `only`, if given). Returns how many moves it took. */
export function untangle(p: ProjectFile, only?: ReadonlySet<string>): number {
  const ns = p.graph.nodes.filter(n => !only || only.has(n.id));
  const size = new Map(ns.map(n => [n.id, footprint(n, p)]));
  const W = (n: NodeData) => size.get(n.id)!.w, H = (n: NodeData) => size.get(n.id)!.h;
  let moves = 0;
  for (let iter = 0; iter < 5000; iter++) {
    const order = [...ns].sort((a, b) => a.x - b.x || a.y - b.y);
    let pair: [NodeData, NodeData] | null = null;
    search: for (let i = 0; i < order.length; i++) for (let j = i + 1; j < order.length; j++) {
      const a = order[i], b = order[j];
      if (b.x >= a.x + W(a) + GAP_X) break;             // sorted by x: nothing further right can touch a
      if (a.y < b.y + H(b) + GAP_Y && b.y < a.y + H(a) + GAP_Y) { pair = [a, b]; break search; }
    }
    if (!pair) return moves;
    const [a, b] = pair;                                  // a.x <= b.x
    const needX = a.x + W(a) + GAP_X - b.x;
    const [top, low] = a.y <= b.y ? [a, b] : [b, a];
    const needY = top.y + H(top) + GAP_Y - low.y;
    if (Math.abs(a.x - b.x) >= 1 && needX <= needY) {
      const from = b.x;
      for (const n of ns) if (n !== a && n.x >= from - 0.5) n.x += needX;
    } else {
      const from = low.y, x0 = low.x, x1 = low.x + W(low);
      for (const n of ns) if (n !== top && n.y >= from - 0.5 && n.x < x1 && n.x + W(n) > x0) n.y += needY;
    }
    moves++;
  }
  return moves;
}
