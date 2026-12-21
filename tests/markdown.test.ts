import { describe, it, expect } from 'vitest';
import { inline, parseMarkdown, MdBlock, Span } from '../src/ai/markdown';

const table = (b: MdBlock) => { if (b.k !== 'table') throw new Error('not a table: ' + b.k); return b; };
const text = (s: string): Span => ({ t: 'text', s });
/** Every span, nested ones included, of every block and table cell. */
function allSpans(blocks: MdBlock[]): Span[] {
  const out: Span[] = [], walk = (ss: Span[]) => { for (const s of ss) { out.push(s); if ('c' in s && s.c) walk(s.c); } };
  for (const b of blocks) { walk(b.spans); if (b.k === 'table') { b.head.forEach(walk); b.rows.forEach(r => r.forEach(walk)); } }
  return out;
}

describe('tables', () => {
  it('reads header, alignment and rows', () => {
    const t = table(parseMarkdown('| Quantity | Value | Unit |\n|:---|---:|:-:|\n| Moment | 90 | kN·m |\n| Shear | 60 | kN |')[0]);
    expect(t.align).toEqual(['left', 'right', 'center']);
    expect(t.head).toEqual([[text('Quantity')], [text('Value')], [text('Unit')]]);
    expect(t.rows).toEqual([[[text('Moment')], [text('90')], [text('kN·m')]], [[text('Shear')], [text('60')], [text('kN')]]]);
    expect(table(parseMarkdown('a | b\n--- | ---\n1 | 2')[0]).align).toEqual([null, null]);   // outer pipes are optional
  });
  it('formats cells: bold, code and math', () => {
    const t = table(parseMarkdown('| Item | Formula |\n|---|---|\n| **Max moment** | $\\frac{wL^2}{8}$ |\n| `fe.beam` | *n/a* |')[0]);
    expect(t.rows[0]).toEqual([[{ t: 'bold', s: 'Max moment' }], [{ t: 'math', s: '\\frac{wL^2}{8}' }]]);
    expect(t.rows[1]).toEqual([[{ t: 'code', s: 'fe.beam' }], [{ t: 'italic', s: 'n/a' }]]);
  });
  it('keeps escaped pipes in a cell and pads ragged rows', () => {
    const t = table(parseMarkdown('| a | b | c |\n|---|---|---|\n| x \\| y | 2 |\n| 1 | 2 | 3 | 4 |')[0]);
    expect(t.rows[0]).toEqual([[text('x | y')], [text('2')], []]);
    expect(t.rows[1].length).toBe(3);                                                     // extra cells are dropped
  });
  it('starts a table right after a paragraph and ends it at a blank line or a line without pipes', () => {
    const b = parseMarkdown('The results:\n| Case | Value |\n|---|---|\n| A | 1 |\nThat is all.\n\n| B | 2 |');
    expect(b.map(x => x.k)).toEqual(['p', 'table', 'p', 'p']);
    expect(b[0].spans).toEqual([text('The results:')]);
    expect(table(b[1]).rows.length).toBe(1);
  });
  it('a line with pipes but no separator row is not a table', () => {
    expect(parseMarkdown('Use a | b to join them.').map(x => x.k)).toEqual(['p']);
    expect(parseMarkdown('| a | b |\n| c | d |').map(x => x.k)).toEqual(['p']);
    expect(parseMarkdown('| a | b |\n|---|').map(x => x.k)).toEqual(['p']);               // column counts differ
    expect(parseMarkdown('Heading\n---').map(x => x.k)).toEqual(['p', 'hr']);
  });
});

describe('math', () => {
  it('inline: $…$ and \\(…\\)', () => {
    expect(inline('moment $M = \\frac{wL^2}{8}$ at midspan')).toEqual([text('moment '), { t: 'math', s: 'M = \\frac{wL^2}{8}' }, text(' at midspan')]);
    expect(inline('stress \\( \\sigma = M/S \\) here')).toEqual([text('stress '), { t: 'math', s: '\\sigma = M/S' }, text(' here')]);
  });
  it('display: $$…$$ and \\[…\\] on one line or across lines', () => {
    expect(parseMarkdown('Hand check:\n$$\\delta = \\frac{5wL^4}{384EI}$$\nOK.')).toEqual([
      { k: 'p', spans: [text('Hand check:')] }, { k: 'math', spans: [{ t: 'math', s: '\\delta = \\frac{5wL^4}{384EI}', d: true }] }, { k: 'p', spans: [text('OK.')] }]);
    expect(parseMarkdown('$$\nM = \\frac{wL^2}{8}\n  = 90\n$$')).toEqual([{ k: 'math', spans: [{ t: 'math', s: 'M = \\frac{wL^2}{8}\n  = 90', d: true }] }]);
    expect(parseMarkdown('$$M = 1\n+ 2$$')[0]).toEqual({ k: 'math', spans: [{ t: 'math', s: 'M = 1\n+ 2', d: true }] });
    expect(parseMarkdown('\\[ x^2 \\]')).toEqual([{ k: 'math', spans: [{ t: 'math', s: 'x^2', d: true }] }]);
    expect(parseMarkdown('\\[\na + b\n\\]')).toEqual([{ k: 'math', spans: [{ t: 'math', s: 'a + b', d: true }] }]);
    expect(inline('so $$x=1$$ here')).toEqual([text('so '), { t: 'math', s: 'x=1', d: true }, text(' here')]);
  });
  it('an unclosed display formula stays text (for example while a reply streams in)', () => {
    expect(parseMarkdown('$$\nM = 9').map(b => b.k)).toEqual(['p']);
    expect(allSpans(parseMarkdown('$$\nM = 9')).some(s => s.t === 'math')).toBe(false);
  });
  it('prices are not mathematics', () => {
    expect(inline('It costs $5 and $10.')).toEqual([text('It costs $5 and $10.')]);
    expect(inline('from $5 to $ 10')).toEqual([text('from $5 to $ 10')]);
    expect(inline('$x$5')).toEqual([text('$x$5')]);
    expect(inline('save \\$5, then $x$')).toEqual([text('save $5, then '), { t: 'math', s: 'x' }]);
    expect(inline('a $5 fee, and $k$')).toEqual([text('a $5 fee, and '), { t: 'math', s: 'k' }]);
  });
  it('math inside code stays code, and * or _ inside math is not emphasis', () => {
    expect(inline('use `$x$` here')).toEqual([text('use '), { t: 'code', s: '$x$' }, text(' here')]);
    expect(inline('$a*b*c$ and $x_1 + y_2$')).toEqual([{ t: 'math', s: 'a*b*c' }, text(' and '), { t: 'math', s: 'x_1 + y_2' }]);
    expect(parseMarkdown('```\n$$x$$\n```')).toEqual([{ k: 'pre', spans: [{ t: 'code', s: '$$x$$' }] }]);
  });
});

describe('emphasis', () => {
  it('italic with * or _, but not inside snake_case words or around spaces', () => {
    expect(inline('an *assumed* value')).toEqual([text('an '), { t: 'italic', s: 'assumed' }, text(' value')]);
    expect(inline('an _assumed_ value')).toEqual([text('an '), { t: 'italic', s: 'assumed' }, text(' value')]);
    expect(inline('call max_displacement_value now')).toEqual([text('call max_displacement_value now')]);
    expect(inline('2 * 3 * 4')).toEqual([text('2 * 3 * 4')]);
    expect(inline('\\*not italic\\*')).toEqual([text('*not italic*')]);
  });
  it('bold, strike and nesting', () => {
    expect(inline('**bold** and ~~old~~')).toEqual([{ t: 'bold', s: 'bold' }, text(' and '), { t: 'strike', s: 'old' }]);
    expect(inline('**M = $90$ kN·m**')).toEqual([{ t: 'bold', s: 'M = 90 kN·m', c: [text('M = '), { t: 'math', s: '90' }, text(' kN·m')] }]);
    expect(inline('*a **b** c*')).toEqual([{ t: 'italic', s: 'a b c', c: [text('a '), { t: 'bold', s: 'b' }, text(' c')] }]);
    expect(inline('**unclosed')).toEqual([text('**unclosed')]);
  });
  it('numbered lists keep their numbers', () => {
    expect(parseMarkdown('1. one\n2) two')).toEqual([{ k: 'oli', n: 1, spans: [text('one')] }, { k: 'oli', n: 2, spans: [text('two')] }]);
  });
});

describe('model text stays text', () => {
  it('HTML, scripts and links come out as plain text spans', () => {
    const src = [
      '<script>window.__pwned=1</script> <img src=x onerror="alert(1)">',
      '[click](javascript:alert(1)) <a href="javascript:alert(1)">x</a>',
      '| <b>cell</b> | <img src=x onerror=alert(2)> |', '|---|---|', '| <script>x()</script> | **<i>y</i>** |',
      '$\\href{javascript:alert(1)}{x}$ and $<img src=x>$',
      '<iframe src="https://example.com"></iframe>',
    ].join('\n');
    const blocks = parseMarkdown(src), spans = allSpans(blocks);
    expect(blocks.map(b => b.k)).toEqual(['p', 'table', 'p']);
    expect(spans.map(s => s.t).every(t => ['text', 'bold', 'italic', 'strike', 'code', 'math'].includes(t))).toBe(true);
    const all = spans.map(s => s.s).join('\n');
    for (const bit of ['<script>window.__pwned=1</script>', '<img src=x onerror="alert(1)">', '<b>cell</b>', '<img src=x onerror=alert(2)>', '<script>x()</script>', '<i>y</i>', '[click](javascript:alert(1))', '<iframe src="https://example.com"></iframe>']) expect(all).toContain(bit);
    // TeX is kept as data for KaTeX, which is told not to trust it (no \href links).
    expect(spans).toContainEqual({ t: 'math', s: '\\href{javascript:alert(1)}{x}' });
    // No span carries anything but its kind and its text.
    for (const s of spans) for (const k of Object.keys(s)) expect(['t', 's', 'c', 'd']).toContain(k);
  });
  it('long replies full of unclosed marks still parse quickly', () => {
    const t0 = performance.now();
    for (const unit of ['*a ', '_a ', '**a ', '~~a ', '`a ', '``a ', '\\(a ', '$$a ', '$a ', '*_~']) expect(parseMarkdown(unit.repeat(8000)).length).toBe(1);
    expect(performance.now() - t0).toBeLessThan(1500);
  });
  it('private-use placeholder characters in model text cannot pull in other tokens', () => {
    expect(inline('a \uE0000\uE001 $x$')).toEqual([text('a \uFFFD0\uFFFD '), { t: 'math', s: 'x' }]);
  });
});
