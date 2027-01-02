/**
 * Drawings of connections and foundations: to-scale figures made of lines, circles and words, in points with y upward. The same
 * figure is shown on the canvas (as SVG, src/ui/Figure.tsx) and printed in the calculation report (src/io/report.ts).
 */
export type Ink = 'ink' | 'muted' | 'line' | 'thin' | 'steel' | 'plate' | 'concrete' | 'soil' | 'bolt' | 'weld' | 'force' | 'press' | 'pressline' | 'bar' | 'crit' | 'paper';
/** Colors for print; on the screen the classes fig-… of styles.css follow the theme. */
export const INKS: Record<Ink, [number, number, number]> = { ink: [0.12, 0.14, 0.18], muted: [0.4, 0.43, 0.48], line: [0.25, 0.3, 0.38], thin: [0.55, 0.59, 0.65], steel: [0.8, 0.85, 0.91], plate: [0.66, 0.76, 0.88], concrete: [0.9, 0.9, 0.88], soil: [0.72, 0.6, 0.44], bolt: [0.18, 0.24, 0.34], weld: [0.76, 0.3, 0.1], force: [0.78, 0.22, 0.17], press: [0.86, 0.91, 0.98], pressline: [0.16, 0.42, 0.78], bar: [0.16, 0.42, 0.78], crit: [0.1, 0.52, 0.36], paper: [1, 1, 1] };
export type Pt = [number, number];
export type Mark = { t: 'path'; p: Pt[]; fill?: Ink; stroke?: Ink; w?: number; dash?: number[]; close?: boolean } | { t: 'circle'; c: Pt; r: number; fill?: Ink; stroke?: Ink; w?: number } | { t: 'text'; c: Pt; s: string; size?: number; bold?: boolean; align?: 'left' | 'center' | 'right'; ink?: Ink; /** White behind the words. */ clear?: boolean };
export interface Figure { k: 'figure'; title: string; w: number; h: number; marks: Mark[]; caption: string; summary: string }

/** Width of the paper, chosen so that the words stay readable on a phone. */
export const PAPER = 360;
/** Rough width of a text in points, for laying things out. */
export const textW = (s: string, size = 9): number => s.length * size * 0.52;
/** One view: world coordinates to paper. */
export class View {
  constructor(readonly d: Draw, readonly k: number, readonly ox: number, readonly oy: number) {}
  p(x: number, y: number): Pt { return [this.ox + x * this.k, this.oy + y * this.k]; }
  poly(p: Pt[], o: Partial<Extract<Mark, { t: 'path' }>> = {}): this { this.d.marks.push({ t: 'path', p: p.map(q => this.p(...q)), close: true, ...o }); return this; }
  line(p: Pt[], o: Partial<Extract<Mark, { t: 'path' }>> = {}): this { this.d.marks.push({ t: 'path', p: p.map(q => this.p(...q)), stroke: 'line', w: 0.9, ...o }); return this; }
  rect(x0: number, y0: number, x1: number, y1: number, o: Partial<Extract<Mark, { t: 'path' }>> = {}): this { return this.poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], o); }
  /** Radius in world units, never smaller than `min` points. */
  circle(x: number, y: number, r: number, o: { fill?: Ink; stroke?: Ink; w?: number; min?: number } = {}): this { this.d.marks.push({ t: 'circle', c: this.p(x, y), r: Math.max(o.min ?? 0, r * this.k), fill: o.fill, stroke: o.stroke, w: o.w }); return this; }
  /** Words at a point, moved by dx, dy points. */
  text(x: number, y: number, s: string, o: Partial<Extract<Mark, { t: 'text' }>> & { dx?: number; dy?: number } = {}): this { const q = this.p(x, y); this.d.text(q[0] + (o.dx ?? 0), q[1] + (o.dy ?? 0), s, o); return this; }
  /** Horizontal dimension between x0 and x1, `off` points from the world height y (negative: below). */
  dimX(x0: number, x1: number, y: number, off: number, s: string): this { const a = this.p(x0, y), b = this.p(x1, y); this.d.dim([a[0], a[1] + off], [b[0], b[1] + off], s, off < 0 ? -1 : 1, Math.abs(off)); return this; }
  dimY(y0: number, y1: number, x: number, off: number, s: string): this { const a = this.p(x, y0), b = this.p(x, y1); this.d.dimV([a[0] + off, a[1]], [b[0] + off, b[1]], s, off < 0 ? -1 : 1, Math.abs(off)); return this; }
  /** A note with a thin line to the thing it names. */
  note(x: number, y: number, dx: number, dy: number, s: string): this { const a = this.p(x, y), b: Pt = [a[0] + dx, a[1] + dy], side = dx < 0 ? -1 : 1, lines = s.split('\n'); this.d.marks.push({ t: 'path', p: [a, b, [b[0] + 5 * side, b[1]]], stroke: 'thin', w: 0.6 }, { t: 'circle', c: a, r: 1.2, fill: 'thin' }); lines.forEach((t, i) => this.d.text(b[0] + 7 * side, b[1] - 3 - i * 10.5 + (lines.length - 1) * 5.2, t, { align: side < 0 ? 'right' : 'left', size: 8.5 })); return this; }
  /** An arrow of `len` points that ends at (x, y), or starts there with `from`. Direction as an angle from the x axis. */
  arrow(x: number, y: number, ang: number, len: number, o: { ink?: Ink; w?: number; from?: boolean } = {}): this { const q = this.p(x, y), c = Math.cos(ang), s = Math.sin(ang), tip: Pt = o.from ? [q[0] + c * len, q[1] + s * len] : q, tail: Pt = o.from ? q : [q[0] - c * len, q[1] - s * len]; this.d.arrow(tail, tip, o.ink ?? 'force', o.w ?? 1.3); return this; }
}
export class Draw {
  readonly marks: Mark[] = []; h = 0;
  constructor(readonly w = PAPER) {}
  /** A view of the world box [x0, x1] x [y0, y1] with its lower left corner at paper (px, py), fitted into pw x ph. */
  view(x0: number, x1: number, y0: number, y1: number, px: number, py: number, pw: number, ph: number, k?: number): View { const s = k ?? Math.min(pw / (x1 - x0), ph / (y1 - y0)); return new View(this, s, px + (pw - (x1 - x0) * s) / 2 - x0 * s, py + (ph - (y1 - y0) * s) / 2 - y0 * s); }
  text(x: number, y: number, s: string, o: Partial<Extract<Mark, { t: 'text' }>> = {}): void { this.marks.push({ t: 'text', c: [x, y], s, size: o.size ?? 9, ...(o.bold ? { bold: true } : {}), align: o.align ?? 'left', ink: o.ink ?? 'ink', ...(o.clear ? { clear: true } : {}) }); }
  title(x: number, y: number, s: string): void { this.text(x, y, s, { bold: true, size: 9.5, align: 'center' }); }
  arrow(a: Pt, b: Pt, ink: Ink, w = 1.1): void {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 1) return; const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], h = Math.min(4 + 1.6 * w, 0.6 * L), q = h * 0.36;
    this.marks.push({ t: 'path', p: [a, [b[0] - u[0] * h * 0.8, b[1] - u[1] * h * 0.8]], stroke: ink, w }, { t: 'path', p: [b, [b[0] - u[0] * h - u[1] * q, b[1] - u[1] * h + u[0] * q], [b[0] - u[0] * h + u[1] * q, b[1] - u[1] * h - u[0] * q]], fill: ink, close: true });
  }
  private tick(x: number, y: number): void { this.marks.push({ t: 'path', p: [[x - 2.4, y - 2.4], [x + 2.4, y + 2.4]], stroke: 'muted', w: 0.9 }); }
  /** Horizontal dimension line with its text above it, and when it is too short below it (or beside it, for a dimension above the drawing). `ext`: length of the extension lines back to the drawing. */
  dim(a: Pt, b: Pt, s: string, side: 1 | -1, ext = 0): void {
    const [l, r] = a[0] <= b[0] ? [a, b] : [b, a], W = textW(s, 8.5), fits = r[0] - l[0] > W + 6;
    for (const q of [l, r]) this.marks.push({ t: 'path', p: [[q[0], q[1] - side * Math.max(0, ext - 3)], [q[0], q[1] + side * 3]], stroke: 'thin', w: 0.45 });
    this.marks.push({ t: 'path', p: [l, fits || side < 0 ? r : [r[0] + 4, r[1]]], stroke: 'muted', w: 0.6 }); this.tick(...l); this.tick(...r);
    if (fits) this.text((l[0] + r[0]) / 2, l[1] + 2.6, s, { size: 8.5, align: 'center', ink: 'muted' }); else if (side < 0) this.text((l[0] + r[0]) / 2, l[1] - 10.5, s, { size: 8.5, align: 'center', ink: 'muted' }); else this.text(r[0] + 6, r[1] - 3, s, { size: 8.5, ink: 'muted' });
  }
  dimV(a: Pt, b: Pt, s: string, side: 1 | -1, ext = 0): void {
    const [l, t] = a[1] <= b[1] ? [a, b] : [b, a]; for (const q of [l, t]) this.marks.push({ t: 'path', p: [[q[0] - side * Math.max(0, ext - 3), q[1]], [q[0] + side * 3, q[1]]], stroke: 'thin', w: 0.45 });
    this.marks.push({ t: 'path', p: [l, t], stroke: 'muted', w: 0.6 }); this.tick(...l); this.tick(...t); this.text(l[0] + side * 4.5, (l[1] + t[1]) / 2 - 3, s, { size: 8.5, align: side < 0 ? 'right' : 'left', ink: 'muted' });
  }
  /** Ground line with short strokes under it. */
  ground(x0: number, x1: number, y: number): void { this.marks.push({ t: 'path', p: [[x0, y], [x1, y]], stroke: 'soil', w: 1 }); for (let x = x0 + 4; x < x1; x += 8) this.marks.push({ t: 'path', p: [[x, y], [x - 4, y - 4.5]], stroke: 'soil', w: 0.6 }); }
  /** Two closing angle strokes of a break line. */
  done(title: string, caption: string): Figure { return { k: 'figure', title, w: this.w, h: this.h, marks: this.marks, caption, summary: `Drawing: ${title}` }; }
}
/** Steel I-section in elevation of its cross-section, centered at (cx, cy), as an outline. */
export function iOutline(d: number, b: number, tw: number, tf: number, cx = 0, cy = 0, turned = false): Pt[] {
  const p: Pt[] = [[-b / 2, -d / 2], [b / 2, -d / 2], [b / 2, -d / 2 + tf], [tw / 2, -d / 2 + tf], [tw / 2, d / 2 - tf], [b / 2, d / 2 - tf], [b / 2, d / 2], [-b / 2, d / 2], [-b / 2, d / 2 - tf], [-tw / 2, d / 2 - tf], [-tw / 2, -d / 2 + tf], [-b / 2, -d / 2 + tf]];
  return p.map(([x, y]) => (turned ? [cx + y, cy + x] : [cx + x, cy + y]));
}
