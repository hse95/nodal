/**
 * Sizes of components on the canvas. Kept free of the app's state so that tests can lay out every example,
 * template and benchmark in every display mode and check that nothing overlaps.
 */
import type { NodeData, PortSpec, ComponentDef } from '../core/types';

export const HEADER = 24, ROW = 20, PAD = 6, EXPR_TEX = 40;
/** What a component shows on the canvas (View > Components on the canvas). "short" is the compact look of 0.8.0 and earlier. */
export type CompLabels = 'icon-full' | 'icon-short' | 'full' | 'short';
export const COMP_LABELS: [CompLabels, string][] = [['icon-full', 'Icon and full names'], ['icon-short', 'Icon and short names'], ['full', 'Full names'], ['short', 'Short names (compact)']];

/** The icon in the middle of a component: centre, size, and (for a renamed component) the component's own name under it. */
export interface MidIcon { x: number; y: number; size: number; caption?: string; capW: number }
export interface Layout {
  w: number; h: number; ins: PortSpec[]; outs: PortSpec[]; def: ComponentDef | undefined; body: number;
  /** Port labels show full names; a label wider than its share is cut short (the full name is in its tooltip). */
  full: boolean; linMax?: number; loutMax?: number; icon?: MidIcon;
  /** The small icon in front of the name in the header (not when the icon is shown in the middle). */
  hdIcon: boolean;
}
/**
 * Width of a text on the canvas, in canvas units at text size 1. In the browser the canvas sets a measurer that
 * uses the real font (see Canvas.tsx); elsewhere, such as in the tests, an average width per letter stands in.
 */
export type TextKind = 'name' | 'label' | 'caption';
const PER_LETTER: Record<TextKind, number> = { name: 7.4, label: 6.9, caption: 5.7 };
let measurer: ((text: string, kind: TextKind) => number) | null = null;
export function setTextMeasurer(m: ((text: string, kind: TextKind) => number) | null): void { measurer = m; }
export const textWidth = (t: string, kind: TextKind): number => (measurer ? measurer(t, kind) : t.length * PER_LETTER[kind]);

// Labels start 11 units inside each edge (port dot and gap); the header has 9 units of padding on each side,
// and its small icon takes 15 units plus 9 of spacing. The middle icon needs 28 units of room.
const INSET = 11, HD_PAD = 18, HD_ICON = 24, ICON_ROOM = 28, MAX_GROW = 40, SLACK = 6;
/** Width a header needs to show the whole name, with or without the small icon in front of it. */
export const headerNeed = (name: string, withIcon: boolean): number => HD_PAD + (withIcon ? HD_ICON : 0) + textWidth(name, 'name') + SLACK;

/**
 * The size of a component on the canvas and where its parts go: pure, so the layout of every example can be
 * checked in the tests. `mode` is the View > Components on the canvas choice.
 */
export function nodeLayout(n: NodeData, def: ComponentDef | undefined, ins: PortSpec[], outs: PortSpec[], mode: CompLabels): Layout {
  const rows = Math.max(ins.length, outs.length, 1);
  let w = n.w ?? def?.width ?? 150, body = rows * ROW, extra = 0;
  if (def?.widget === 'panel') { body = n.h ?? 110; w = n.w ?? 220; }
  else if (def?.widget === 'note') { body = n.h ?? 54; w = n.w ?? 200; }
  else if (def?.widget === 'graph') extra = 60;
  else if (def?.widget === 'text') extra = n.type === 'math.expr' ? 26 + EXPR_TEX : 26;
  else if (def?.widget === 'optimizer') extra = 58;
  else if (def?.widget === 'compare') extra = 62;
  else if (def?.widget === 'chart') { extra = 140; w = n.w ?? def.width ?? 260; }
  const name = n.label ?? def?.name ?? n.type;
  const plain = !def?.widget, full = plain && mode.endsWith('full'), wantIcon = plain && mode.startsWith('icon');
  // A component with a widget (slider, panel, chart…) is never narrower than its title.
  if (!plain) { if (def?.widget !== 'note') w = Math.max(w, headerNeed(name, true)); return { w, h: HEADER + body + extra + PAD, ins, outs, def, body, full: false, hdIcon: true }; }
  const shortW = Math.max(0, ...ins.map(p => textWidth(p.nick, 'label'))) + Math.max(0, ...outs.map(p => textWidth(p.nick, 'label')));
  const text = (p: PortSpec) => textWidth(full ? p.name : p.nick, 'label');
  const inW = Math.max(0, ...ins.map(text)), outW = Math.max(0, ...outs.map(text));
  if (!n.w) {
    // The compact width (short names, small icon in the header), never narrower than the name in the header.
    // Full names and the middle icon may widen it by at most MAX_GROW, so laid-out graphs keep their gaps.
    const base = Math.max(w, 2 * INSET + shortW + 34, headerNeed(name, true));
    w = mode === 'short' ? base : Math.min(Math.max(base, 2 * INSET + inW + outW + (wantIcon ? ICON_ROOM : 10), headerNeed(name, !wantIcon)), base + MAX_GROW);
  }
  const out: Layout = { w, h: HEADER + body + extra + PAD, ins, outs, def, body, full, hdIcon: !wantIcon };
  // If both sides of the labels do not fit, the longer side gives way first (the full name stays in its tooltip).
  const avail = w - 2 * INSET - (wantIcon ? ICON_ROOM : 10);
  let lin = inW, lout = outW;
  if (lin + lout > avail) { const half = avail / 2; if (lin <= half) lout = avail - lin; else if (lout <= half) lin = avail - lout; else lin = lout = half; }
  if (lin < inW) out.linMax = Math.max(12, Math.floor(lin));
  if (lout < outW) out.loutMax = Math.max(12, Math.floor(lout));
  if (wantIcon) {
    const left = INSET + lin + 5, right = w - INSET - lout - 5, free = right - left, size = body >= 40 ? 22 : 16;
    if (free >= size) {
      const renamed = !!n.label && !!def && n.label !== def.name;
      const caption = renamed && body >= 40 && free >= 48 ? def!.name : undefined;
      out.icon = { x: (left + right) / 2, y: HEADER + body / 2, size: caption ? 18 : size, caption, capW: Math.floor(free - 2) };
    }
  }
  // No room in the middle: the icon stays in the header (the width above always leaves room for it there).
  out.hdIcon = !out.icon;
  return out;
}
