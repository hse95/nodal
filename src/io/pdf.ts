/**
 * A very small PDF writer: pages of text, lines and filled rectangles in the built-in Helvetica fonts.
 * It is enough for reports made of headings, paragraphs and tables, and needs no library.
 */
export interface PdfText { size?: number; bold?: boolean; color?: [number, number, number]; align?: 'left' | 'right' | 'center' }
// Characters outside the built-in font's Latin-1 range are written with the closest plain equivalent.
const PLAIN: Record<string, string> = { '≤': '<=', '≥': '>=', '≈': '~', '→': '->', '−': '-', '–': '-', '—': '-', '’': "'", '‘': "'", '“': '"', '”': '"', '…': '...', 'δ': 'delta', 'σ': 'sigma', 'π': 'pi', 'λ': 'lambda', 'φ': 'phi', 'ω': 'omega', 'θ': 'theta', 'ν': 'nu', 'ρ': 'rho', 'ε': 'eps', 'α': 'alpha', 'β': 'beta', 'Σ': 'Sum', 'Δ': 'Delta', '√': 'sqrt', '∞': 'inf', '⁴': '^4', '⁰': '^0', '′': "'", '·': '·', '×': '×', '²': '²', '³': '³', '°': '°', '±': '±', 'µ': 'µ' };
export function latin(text: string): string { let out = ''; for (const ch of String(text)) { const c = PLAIN[ch] ?? ch; for (const x of c) out += x.charCodeAt(0) <= 255 ? x : '?'; } return out; }
const esc = (s: string) => latin(s).replace(/([\\()])/g, '\\$1');
// Widths of the Helvetica glyphs from space to tilde (thousandths of the font size); others are close to 556.
const W = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
/** Punctuation that the built-in fonts do have (WinAnsi codes above 127). */
const WIN: Record<string, [number, number]> = { '–': [150, 556], '—': [151, 1000], '’': [146, 222], '‘': [145, 222], '“': [147, 333], '”': [148, 333], '…': [133, 1000], '•': [149, 350], '·': [183, 278], '°': [176, 400], '×': [215, 584], '±': [177, 584], '÷': [247, 584], '′': [39, 191] };
/** Greek letters and signs, written with the built-in Symbol font: code and width. */
const SYM: Record<string, [number, number]> = { 'α': [97, 631], 'β': [98, 549], 'γ': [103, 411], 'δ': [100, 494], 'ε': [101, 439], 'ζ': [122, 494], 'η': [104, 603], 'θ': [113, 521], 'κ': [107, 549], 'λ': [108, 549], 'μ': [109, 576], 'ν': [110, 521], 'ξ': [120, 493], 'π': [112, 549], 'ρ': [114, 549], 'σ': [115, 603], 'τ': [116, 439], 'φ': [102, 521], 'χ': [99, 549], 'ψ': [121, 686], 'ω': [119, 686], 'Γ': [71, 603], 'Δ': [68, 612], 'Σ': [83, 592], 'Φ': [70, 763], 'Ψ': [89, 795], 'Ω': [87, 768], '≤': [163, 549], '≥': [179, 549], '≈': [187, 549], '≠': [185, 549], '−': [45, 549], '√': [214, 549], '∞': [165, 713], '→': [174, 987] };
const SUPER: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁻': '-' };

/** Marks for subscripts and superscripts inside a string (private-use characters, never typed). */
const SUB = '\uE001', SUP = '\uE002', END = '\uE003', NB = '\uE004';
const GREEK: Record<string, string> = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Sigma: 'Σ', Phi: 'Φ', Omega: 'Ω', le: '≤', ge: '≥', approx: '≈', ne: '≠', infty: '∞', cdot: '·', times: '×', pm: '±', sin: 'sin', cos: 'cos', tan: 'tan', min: 'min', max: 'max' };
/** A small part of TeX, enough for engineering formulas on one line: Greek, sub- and superscripts, fractions, roots. */
export function texLine(tex: string): string {
  let s = tex.replace(/~/g, ' ');
  const group = (t: string) => (/^[\w.αβγδεθλνπρστφωΩΔ′]*$/.test(t.replace(/[_^]\{[^{}]*\}/g, '')) ? t : `(${t})`);
  s = s.replace(/\\([a-zA-Z]+)/g, (m, w) => GREEK[w] ?? m);
  for (let i = 0; i < 6; i++) s = s.replace(/([_^])\{([^{}]*)\}/g, (_m, k, t) => (k === '_' ? SUB : SUP) + t + END).replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, (_m, x, y) => `${group(x)}/${group(y)}`).replace(/\\sqrt\{([^{}]*)\}/g, (_m, x) => `√${/^\w+$/.test(x) ? x : `(${x})`}`).replace(/\\(?:text|mathrm|operatorname)\{([^{}]*)\}/g, '$1');
  return s.replace(/([_^])(.)/g, (_m, k, c) => (k === '_' ? SUB : SUP) + c + END).replace(/\\(?:left|right)/g, '').replace(/\\[,;!: ]/g, NB).replace(/\\([a-zA-Z]+)/g, '$1').replace(/[{}]/g, '').replace(/ /g, NB).replace(/-/g, '−').replace(/'/g, '′');
}
/** Text in which anything between dollar signs is a formula. */
export const withMath = (s: string): string => s.replace(/\$([^$\n]+)\$/g, (_m, t) => texLine(t));

interface Run { font: 'F' | 'S'; bytes: string; w: number; dy: number; k: number }
/** Text split into runs of one font, one size and one height above the line. Widths are in thousandths of the size. */
function runs(text: string, bold: boolean): Run[] {
  const out: Run[] = [], stack: [number, number][] = []; let dy = 0, k = 1;
  const put = (font: 'F' | 'S', code: number, w: number) => { const c = String.fromCharCode(code), b = c === '\\' || c === '(' || c === ')' ? '\\' + c : c, l = out[out.length - 1], ww = w * k * (bold && font === 'F' ? 1.06 : 1); if (l && l.font === font && l.dy === dy && l.k === k) { l.bytes += b; l.w += ww; } else out.push({ font, bytes: b, w: ww, dy, k }); };
  for (const ch of String(text)) {
    if (ch === SUB || ch === SUP) { stack.push([dy, k]); dy += (ch === SUB ? -0.16 : 0.34) * k; k *= 0.72; } else if (ch === END) [dy, k] = stack.pop() ?? [0, 1];
    else if (ch === NB) put('F', 32, 278);
    else if (SUPER[ch]) { const was: [number, number] = [dy, k]; dy += 0.34 * k; k *= 0.72; put('F', SUPER[ch].charCodeAt(0), 556); [dy, k] = was; }
    else if (WIN[ch]) put('F', ...WIN[ch]); else if (SYM[ch]) put('S', ...SYM[ch]);
    else for (const x of latin(ch)) { const c = x.charCodeAt(0); put('F', c, W[c - 32] ?? 556); }
  }
  return out;
}
export function textWidth(text: string, size: number, bold = false): number { return runs(text, bold).reduce((s, r) => s + r.w, 0) * size / 1000; }
export type RGB = [number, number, number];

export class Pdf {
  readonly width: number; readonly height: number; readonly margin = 48;
  private pages: string[] = [];
  private cur = '';
  y = 0;
  constructor(paper: 'A4' | 'Letter' = 'A4') { [this.width, this.height] = paper === 'Letter' ? [612, 792] : [595.28, 841.89]; this.addPage(); }
  addPage(): void { if (this.cur) this.pages.push(this.cur); this.cur = ''; this.y = this.height - this.margin; }
  /** Start a new page if fewer than `need` points are left. */
  room(need: number): void { if (this.y - need < this.margin) this.addPage(); }
  text(x: number, y: number, s: string, o: PdfText = {}): void {
    const size = o.size ?? 10, c = o.color ?? [0.12, 0.14, 0.18], rs = runs(s, !!o.bold), w = rs.reduce((q, r) => q + r.w, 0) * size / 1000;
    let tx = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x;
    for (const r of rs) {
      this.cur += `BT /${r.font === 'S' ? 'F3' : o.bold ? 'F2' : 'F1'} ${+(size * r.k).toFixed(2)} Tf ${c[0]} ${c[1]} ${c[2]} rg ${tx.toFixed(2)} ${(y + r.dy * size).toFixed(2)} Td (${r.bytes}) Tj ET\n`;
      tx += r.w * size / 1000;
    }
  }
  /** A line through points; `fill` closes and fills it. */
  path(pts: [number, number][], o: { stroke?: RGB; fill?: RGB; w?: number; dash?: number[] } = {}): void {
    if (pts.length < 2) return;
    this.cur += 'q 1 j 1 J ' + (o.fill ? `${o.fill.join(' ')} rg ` : '') + (o.stroke ? `${o.stroke.join(' ')} RG ${o.w ?? 0.8} w ` : '') + (o.dash ? `[${o.dash.join(' ')}] 0 d ` : '') + pts.map((p, i) => `${p[0].toFixed(2)} ${p[1].toFixed(2)} ${i ? 'l' : 'm'}`).join(' ') + (o.fill ? (o.stroke ? ' b' : ' f') : ' S') + ' Q\n';
  }
  circle(x: number, y: number, r: number, o: { stroke?: RGB; fill?: RGB; w?: number } = {}): void { this.path(Array.from({ length: 17 }, (_, i) => [x + r * Math.cos(i * Math.PI / 8), y + r * Math.sin(i * Math.PI / 8)] as [number, number]), o); }
  line(x1: number, y1: number, x2: number, y2: number, gray = 0.75, w = 0.5): void { this.cur += `${gray} G ${w} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S\n`; }
  rect(x: number, y: number, w: number, h: number, color: [number, number, number]): void { this.cur += `${color[0]} ${color[1]} ${color[2]} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f\n`; }
  /** Wrap text to a width; returns the lines. */
  wrap(s: string, width: number, size: number, bold = false): string[] {
    const out: string[] = []; let line = '';
    for (const word of String(s).split(/[ \t\r\n]+/)) { const next = line ? line + ' ' + word : word; if (line && textWidth(next, size, bold) > width) { out.push(line); line = word; } else line = next; }
    if (line) out.push(line); return out.flatMap(l => { if (l.includes(' ') || textWidth(l, size, bold) <= width || /[\uE001-\uE004]/.test(l)) return [l]; const parts: string[] = []; let p = ''; for (const ch of l) { if (p && textWidth(p + ch, size, bold) > width) { parts.push(p); p = ''; } p += ch; } return p ? [...parts, p] : parts; });
  }
  /** A paragraph at the current position; moves `y` down. */
  paragraph(s: string, o: PdfText & { width?: number; gap?: number } = {}): void {
    const size = o.size ?? 10, lines = this.wrap(s, o.width ?? this.width - 2 * this.margin, size, o.bold);
    for (const l of lines) { this.room(size * 1.4); this.text(this.margin, this.y - size, l, o); this.y -= size * 1.4; }
    this.y -= o.gap ?? 4;
  }
  /** A table with a header row; column widths are fractions of the text width. */
  table(head: string[], rows: string[][], widths: number[], o: { size?: number; align?: ('left' | 'right')[]; mark?: (row: string[]) => [number, number, number] | null } = {}): void {
    const size = o.size ?? 8.5, full = this.width - 2 * this.margin, xs: number[] = []; let x = this.margin; for (const w of widths) { xs.push(x); x += w * full; }
    const draw = (cells: string[], bold: boolean, color?: [number, number, number] | null) => {
      const wrapped = cells.map((c, i) => this.wrap(c, widths[i] * full - 6, size, bold)), h = Math.max(1, ...wrapped.map(w => w.length)) * size * 1.3 + 4;
      if (this.y - h < this.margin) { this.addPage(); if (!bold) draw(head, true); }
      if (bold) this.rect(this.margin, this.y - h, full, h, [0.93, 0.94, 0.96]);
      wrapped.forEach((ls, i) => ls.forEach((l, k) => { const right = o.align?.[i] === 'right'; this.text(right ? xs[i] + widths[i] * full - 3 : xs[i] + 3, this.y - size - 1 - k * size * 1.3, l, { size, bold, align: right ? 'right' : 'left', color: i === cells.length - 1 && color ? color : undefined }); }));
      this.y -= h; this.line(this.margin, this.y, this.margin + full, this.y, 0.86, 0.4);
    };
    this.room(4 * size * 1.3 + 12);                 // a header is never left alone at the foot of a page
    draw(head, true);
    for (const r of rows) draw(r, false, o.mark?.(r));
    this.y -= 8;
  }
  /** The finished document as bytes. */
  build(info: { title: string; author?: string }): Uint8Array {
    const pages = [...this.pages, this.cur], objs: string[] = [], n = pages.length;
    const pageIds = pages.map((_, i) => 6 + 2 * i);
    objs[1] = `<< /Type /Catalog /Pages 2 0 R >>`;
    objs[2] = `<< /Type /Pages /Kids [${pageIds.map(i => `${i} 0 R`).join(' ')}] /Count ${n} >>`;
    objs[3] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`;
    objs[4] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`;
    objs[5] = `<< /Type /Font /Subtype /Type1 /BaseFont /Symbol >>`;
    pages.forEach((content, i) => {
      const footer = `BT /F1 8 Tf 0.45 0.48 0.53 rg ${this.margin} 28 Td (${esc(info.title)}) Tj ET\nBT /F1 8 Tf 0.45 0.48 0.53 rg ${(this.width - this.margin - 50).toFixed(2)} 28 Td (Page ${i + 1} of ${n}) Tj ET\n`, body = content + footer;
      objs[6 + 2 * i] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.width} ${this.height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${7 + 2 * i} 0 R >>`;
      objs[7 + 2 * i] = `<< /Length ${body.length} >>\nstream\n${body}endstream`;
    });
    const infoId = 6 + 2 * n; objs[infoId] = `<< /Title (${esc(info.title)}) /Author (${esc(info.author ?? 'Nodal')}) /Creator (Nodal) >>`;
    let out = '%PDF-1.4\n%âãÏÓ\n'; const offsets: number[] = [];
    for (let i = 1; i < objs.length; i++) { offsets[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
    const xref = out.length; out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
    for (let i = 1; i < objs.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    out += `trailer\n<< /Size ${objs.length} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const bytes = new Uint8Array(out.length); for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 255; return bytes;
  }
}
