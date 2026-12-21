/**
 * Model text is untrusted. It is split into plain tokens here and drawn with text nodes only, so
 * nothing the model writes can become markup. Supported: paragraphs, bullet and numbered lists,
 * headings, **bold**, *italic* or _italic_, ~~strike~~, `code`, fenced code blocks, pipe tables,
 * and mathematics in TeX: $…$ or \(…\) inline, $$…$$ or \[…\] on their own lines.
 * Links stay plain text. This module has no DOM, so it can be tested on its own.
 */
export type Span =
  | { t: 'text' | 'code'; s: string }
  /** `d`: display mathematics (on a line of its own) rather than inline. */
  | { t: 'math'; s: string; d?: true }
  /** `s` is the plain text inside; `c` holds the parts only when they carry more formatting (code, math, nested emphasis). */
  | { t: 'bold' | 'italic' | 'strike'; s: string; c?: Span[] };
export type Align = 'left' | 'center' | 'right' | null;
export type MdBlock =
  | { k: 'p' | 'li' | 'h' | 'pre'; spans: Span[] }
  /** `n` is the number the model wrote. */
  | { k: 'oli'; spans: Span[]; n: number }
  /** One display formula: `spans` is a single math span. */
  | { k: 'math'; spans: Span[] }
  | { k: 'hr'; spans: Span[] }
  /** `head` and every row have one cell per column; a cell is a list of spans. */
  | { k: 'table'; spans: Span[]; align: Align[]; head: Span[][]; rows: Span[][][] };

// Code and mathematics are cut out first and stand in the text as a placeholder, so that * or _
// inside them is never read as emphasis. Private-use characters in the model's own text are replaced.
const OPEN = '\uE000', CLOSE = '\uE001', HOLE = /\uE000(\d+)\uE001/g, PRIVATE = /[\uE000\uE001]/g;
const ESCAPABLE = '\\`*_{}[]()#+-.!|$~<>';
const space = (c: string | undefined) => c === undefined || /\s/.test(c);
const word = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

type Atom = Span & { t: 'text' | 'code' | 'math' };
/** Pass 1: code spans, mathematics and backslash escapes become atoms; the rest stays text with placeholders. */
function cut(text: string): { s: string; atoms: Atom[] } {
  const atoms: Atom[] = [];
  let s = '', i = 0;
  const hole = (a: Atom) => { s += OPEN + atoms.length + CLOSE; atoms.push(a); };
  const missing = new Set<string>();                                     // closing marks not found again: keeps long replies fast
  const find = (mark: string, from: number) => { if (missing.has(mark)) return -1; const at = text.indexOf(mark, from); if (at < 0) missing.add(mark); return at; };
  while (i < text.length) {
    const c = text[i], n = text[i + 1];
    if (c === '\\' && (n === '(' || n === '[')) {
      const end = find(n === '(' ? '\\)' : '\\]', i + 2);
      if (end > i + 2 && text.slice(i + 2, end).trim()) { hole(n === '(' ? { t: 'math', s: text.slice(i + 2, end).trim() } : { t: 'math', s: text.slice(i + 2, end).trim(), d: true }); i = end + 2; continue; }
    }
    if (c === '\\' && n !== undefined && ESCAPABLE.includes(n)) { hole({ t: 'text', s: n }); i += 2; continue; }
    if (c === '`') {
      let run = 1; while (text[i + run] === '`') run++;
      const fence = '`'.repeat(run);
      let end = find(fence, i + run);
      while (end >= 0 && text[end + run] === '`') { let e = end; while (text[e] === '`') e++; end = find(fence, e); }
      if (end >= 0) {
        let body = text.slice(i + run, end);
        if (body.length > 2 && body.startsWith(' ') && body.endsWith(' ') && body.trim()) body = body.slice(1, -1);
        hole({ t: 'code', s: body }); i = end + run; continue;
      }
      s += fence; i += run; continue;
    }
    if (c === '$' && n === '$') {
      const end = find('$$', i + 2);
      if (end > i + 2 && text.slice(i + 2, end).trim()) { hole({ t: 'math', s: text.slice(i + 2, end).trim(), d: true }); i = end + 2; continue; }
      s += '$$'; i += 2; continue;
    }
    if (c === '$') {
      // Pandoc's rule, so that prices are not read as mathematics: no space after the opening $,
      // none before the closing $, and the closing $ not followed by a digit.
      let end = i + 1; while (end < text.length && !(text[end] === '$' && text[end - 1] !== '\\')) end++;
      if (end < text.length && end > i + 1 && !space(n) && !space(text[end - 1]) && !/\d/.test(text[end + 1] ?? '')) { hole({ t: 'math', s: text.slice(i + 1, end) }); i = end + 1; continue; }
      s += '$'; i++; continue;
    }
    s += c; i++;
  }
  return { s, atoms };
}

/** Pass 2: emphasis on the text with placeholders. Nesting deeper than a few levels is left as text. */
function emphasis(s: string, atoms: Atom[], depth = 0): Span[] {
  if (depth > 6) return merge(expand(s, atoms));
  const out: Span[] = [], none = new Map<string, number>();   // per delimiter: no closer after this position
  let buf = '', i = 0;
  const flush = () => { if (buf) { out.push(...expand(buf, atoms)); buf = ''; } };
  while (i < s.length) {
    const m = delimiter(s, i);
    if (m) {
      const end = i >= (none.get(m.d) ?? Infinity) ? -1 : closer(s, i + m.d.length, m);
      if (end < 0) none.set(m.d, Math.min(i, none.get(m.d) ?? Infinity));
      if (end > 0) {
        flush();
        const c = emphasis(s.slice(i + m.d.length, end), atoms, depth + 1);
        out.push(c.length === 1 && c[0].t === 'text' ? { t: m.t, s: c[0].s } : { t: m.t, s: plain(c), c });
        i = end + m.d.length; continue;
      }
      buf += m.d; i += m.d.length; continue;
    }
    buf += s[i]; i++;
  }
  flush();
  return merge(out);
}
type Delim = { d: string; t: 'bold' | 'italic' | 'strike' };
const DELIMS: Delim[] = [{ d: '**', t: 'bold' }, { d: '__', t: 'bold' }, { d: '~~', t: 'strike' }, { d: '*', t: 'italic' }, { d: '_', t: 'italic' }];
function delimiter(s: string, i: number): Delim | null {
  for (const m of DELIMS) {
    if (!s.startsWith(m.d, i)) continue;
    const after = s[i + m.d.length];
    if (space(after)) return null;
    if (m.d.length === 1 && after === m.d) continue;                    // "**" handled above; "***" is left alone
    if (m.d[0] === '_' && word(s[i - 1])) return null;                  // snake_case is not emphasis
    return m;
  }
  return null;
}
function closer(s: string, from: number, m: Delim): number {
  for (let j = from + 1; j <= s.length - m.d.length; j++) {
    if (!s.startsWith(m.d, j) || space(s[j - 1])) continue;
    if (m.d.length === 1 && (s[j + 1] === m.d || s[j - 1] === m.d)) { j++; continue; }   // part of "**": not a single-star closer
    if (m.d[0] === '_' && word(s[j + m.d.length])) continue;
    return j;
  }
  return -1;
}
/** Text with placeholders back to text, code and math spans. */
function expand(s: string, atoms: Atom[]): Span[] {
  const out: Span[] = [];
  let last = 0;
  for (const m of s.matchAll(HOLE)) {
    if (m.index! > last) out.push({ t: 'text', s: s.slice(last, m.index) });
    out.push({ ...atoms[Number(m[1])] });
    last = m.index! + m[0].length;
  }
  if (last < s.length) out.push({ t: 'text', s: s.slice(last) });
  return out;
}
function merge(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const sp of spans) {
    const prev = out[out.length - 1];
    if (sp.t === 'text' && prev?.t === 'text') out[out.length - 1] = { t: 'text', s: prev.s + sp.s };
    else if (sp.t !== 'text' || sp.s) out.push(sp);
  }
  return out;
}
const plain = (spans: Span[]): string => spans.map(sp => ('c' in sp && sp.c ? plain(sp.c) : sp.s)).join('');

/** One line (or paragraph) of model text as spans. */
export function inline(text: string): Span[] {
  const { s, atoms } = cut(text.replace(PRIVATE, '\uFFFD'));
  return emphasis(s, atoms);
}

// ---- Tables ----
/** Splits a table row at the pipes that are not escaped; an escaped pipe stands for itself. */
function cells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i++; }
    else if (s[i] === '|') { out.push(cur.trim()); cur = ''; }
    else cur += s[i];
  }
  out.push(cur.trim());
  return out;
}
const hasPipe = (line: string) => /(^|[^\\])\|/.test(line);
function separator(line: string): Align[] | null {
  if (!hasPipe(line)) return null;
  const parts = cells(line);
  if (!parts.every(p => /^:?-+:?$/.test(p))) return null;
  return parts.map(p => (p.startsWith(':') && p.endsWith(':') ? 'center' : p.endsWith(':') ? 'right' : p.startsWith(':') ? 'left' : null));
}

// ---- Blocks ----
const FENCE = /^\s*(```|~~~)/;
/** Where a display formula that opens on line `i` ends: its TeX and the index of its last line, or null. */
function displayMath(lines: string[], i: number): { tex: string; end: number } | null {
  const first = lines[i].trim();
  const open = first.startsWith('$$') ? '$$' : first.startsWith('\\[') ? '\\[' : null;
  if (!open) return null;
  const close = open === '$$' ? '$$' : '\\]', rest = first.slice(2);
  const same = rest.indexOf(close);
  if (same >= 0) {                                                       // $$ … $$ on one line: only if nothing follows
    if (rest.slice(same + 2).trim() || !rest.slice(0, same).trim()) return null;
    return { tex: rest.slice(0, same).trim(), end: i };
  }
  const body = [rest];
  for (let j = i + 1; j < lines.length; j++) {
    if (FENCE.test(lines[j])) return null;
    const at = lines[j].indexOf(close);
    if (at >= 0) {
      if (lines[j].slice(at + 2).trim()) return null;
      body.push(lines[j].slice(0, at));
      const tex = body.join('\n').trim();
      return tex ? { tex, end: j } : null;
    }
    body.push(lines[j]);
  }
  return null;
}

export function parseMarkdown(text: string): MdBlock[] {
  const blocks: MdBlock[] = [], lines = text.replace(/\r/g, '').split('\n');
  let para: string[] = [], code: string[] | null = null;
  const flush = () => { if (para.length) { blocks.push({ k: 'p', spans: inline(para.join(' ')) }); para = []; } };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE.test(line)) { if (code) { blocks.push({ k: 'pre', spans: [{ t: 'code', s: code.join('\n') }] }); code = null; } else { flush(); code = []; } continue; }
    if (code) { code.push(line); continue; }
    const dm = displayMath(lines, i);
    if (dm) { flush(); blocks.push({ k: 'math', spans: [{ t: 'math', s: dm.tex, d: true }] }); i = dm.end; continue; }
    const align = hasPipe(line) && i + 1 < lines.length ? separator(lines[i + 1]) : null;
    if (align && cells(line).length === align.length) {
      flush();
      const n = align.length, row = (l: string) => { const c = cells(l).slice(0, n); while (c.length < n) c.push(''); return c.map(inline); };
      const head = row(line), rows: Span[][][] = [];
      for (i += 2; i < lines.length && lines[i].trim() && hasPipe(lines[i]) && !FENCE.test(lines[i]); i++) rows.push(row(lines[i]));
      i--;
      blocks.push({ k: 'table', spans: [], align, head, rows });
      continue;
    }
    const li = /^\s*[-*+•]\s+(.*)$/.exec(line), oli = /^\s*(\d+)[.)]\s+(.*)$/.exec(line), h = /^\s*#{1,6}\s+(.*)$/.exec(line);
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); blocks.push({ k: 'hr', spans: [] }); }
    else if (li) { flush(); blocks.push({ k: 'li', spans: inline(li[1]) }); }
    else if (oli) { flush(); blocks.push({ k: 'oli', spans: inline(oli[2]), n: Number(oli[1]) }); }
    else if (h) { flush(); blocks.push({ k: 'h', spans: inline(h[1].replace(/\s+#+\s*$/, '')) }); }
    else if (!line.trim()) flush();
    else para.push(line.trim());
  }
  if (code) blocks.push({ k: 'pre', spans: [{ t: 'code', s: code.join('\n') }] });
  flush();
  return blocks;
}
