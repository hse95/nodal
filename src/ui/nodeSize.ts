/**
 * Sizes of components on the canvas. Kept free of the app's state so that tests can lay out every example,
 * template and benchmark in every display mode and check that nothing overlaps.
 */
import type { NodeData, PortSpec, ComponentDef } from '../core/types';
import { portLabel } from './portLabels';

export const HEADER = 24, ROW = 20, PAD = 6, EXPR_TEX = 40;
/** What a component shows on the canvas (View > Components on the canvas). "short" is the compact look of 0.8.0 and earlier. */
export type CompLabels = 'icon-full' | 'icon-short' | 'full' | 'short';
export const COMP_LABELS: [CompLabels, string][] = [['icon-full', 'Icon and full names'], ['icon-short', 'Icon and short names'], ['full', 'Full names'], ['short', 'Short names (compact)']];

/** The icon in the middle of a component: centre, size, and (for a renamed component) the component's own name under it. */
export interface MidIcon { x: number; y: number; size: number; caption?: string; capW: number }
export interface Layout {
  w: number; h: number; ins: PortSpec[]; outs: PortSpec[]; def: ComponentDef | undefined; body: number;
  /** Port labels show full names; a label wider than its share is cut short (the full name is in its tooltip). */
  full: boolean; /** No label beside the ports. */ bare?: boolean; linMax?: number; loutMax?: number; icon?: MidIcon;
  /** The small icon in front of the name in the header (not when the icon is shown in the middle). */
  hdIcon: boolean;
}
/**
 * Width of a text on the canvas, in canvas units at text size 1. In the browser the canvas sets a measurer that
 * uses the real font (see Canvas.tsx); elsewhere, such as in the tests, an average width per letter stands in.
 */
export type TextKind = 'name' | 'label' | 'caption';
const PER_LETTER: Record<TextKind, number> = { name: 7.4, label: 7.2, caption: 6.2 };
let measurer: ((text: string, kind: TextKind) => number) | null = null;
export function setTextMeasurer(m: ((text: string, kind: TextKind) => number) | null): void { measurer = m; }
export const textWidth = (t: string, kind: TextKind): number => (measurer ? measurer(t, kind) : t.length * PER_LETTER[kind]);

// Labels start 11 units inside each edge (port dot and gap); the header has 9 units of padding on each side,
// and its small icon takes 15 units plus 9 of spacing. The middle icon needs 28 units of room.
const INSET = 11, HD_PAD = 18, HD_ICON = 24, ICON_ROOM = 28, MAX_GROW = 40, SLACK = 6;
const BARE = new Set(['slider', 'toggle', 'valuelist', 'color', 'panel']);
/** Room for the label and the value of the input in row `i`: up to the output label beside it and the icon in the middle. */
export function inputRoom(l: Layout, type: string, i: number): number {
  const out = l.outs[i], o = out && !l.bare ? Math.min(l.loutMax ?? 1e9, textWidth(l.full ? portLabel(type, out) : out.nick, 'label')) + 8 : 0, y = HEADER + i * ROW + ROW / 2;
  const right = l.icon && Math.abs(y - l.icon.y) < ROW / 2 + l.icon.size / 2 + (l.icon.caption ? 6 : 0) ? l.icon.x - Math.max(l.icon.size, l.icon.caption ? textWidth(l.icon.caption, 'caption') : 0) / 2 - 4 : l.w - INSET - o;
  return Math.floor(right - INSET);
}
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
  // Its ports have full names too, except where one output stands beside a slider or a list: the dot says enough there.
  if (!plain) { if (def?.widget !== 'note') w = Math.max(w, headerNeed(name, true)); return { w, h: HEADER + body + extra + PAD, ins, outs, def, body, full: mode.endsWith('full'), bare: BARE.has(def!.widget!) && ins.length <= 1 && outs.length <= 1, hdIcon: true }; }
  const shortW = Math.max(0, ...ins.map(p => textWidth(p.nick, 'label'))) + Math.max(0, ...outs.map(p => textWidth(p.nick, 'label')));
  const text = (p: PortSpec) => textWidth(full ? portLabel(n.type, p) : p.nick, 'label');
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
    const renamed = !!n.label && !!def && n.label !== def.name, cap = renamed ? textWidth(def!.name, 'caption') + 4 : 0;
    // A side with at least two rows fewer than the other leaves a free corner: the icon goes there, larger, and out of
    // the way of the values beside the labels. Otherwise it stands in the middle between the labels.
    const few = Math.min(ins.length, outs.length), spare = rows - few, right = outs.length < ins.length;
    const wide = Math.max(0, ...(right ? ins : outs).slice(few).map(text)), room = w - 2 * INSET - Math.min(wide, right ? lin : lout) - 8;
    if (spare >= 2 && few > 0 && room >= 26) {
      const size = Math.min(30, room, spare * ROW - 8 - (cap && cap <= room ? 12 : 0)), caption = cap && cap <= room ? def!.name : undefined, half = Math.max(size, caption ? cap : 0) / 2;
      out.icon = { x: right ? w - INSET - half + 2 : INSET + half - 2, y: HEADER + few * ROW + spare * ROW / 2, size, caption, capW: caption ? Math.min(cap, Math.floor(room)) : 0 };
    } else {
      const left = INSET + lin + 5, end = w - INSET - lout - 5, free = end - left, size = body >= 40 ? 22 : 16;
      if (free >= size) {
        const caption = cap && body >= 40 && free >= cap ? def!.name : undefined;   // whole or not at all
        out.icon = { x: (left + end) / 2, y: HEADER + body / 2, size: caption ? 18 : size, caption, capW: caption ? Math.min(cap, Math.floor(free)) : 0 };
      }
    }
  }
  // No room in the middle: the icon stays in the header (the width above always leaves room for it there).
  out.hdIcon = !out.icon;
  return out;
}
