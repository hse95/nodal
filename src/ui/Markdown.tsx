/**
 * The assistant's replies. Model text is untrusted: src/ai/markdown.ts splits it into plain tokens and
 * every element here is built from those tokens with JSX and text nodes, never from HTML. Formulas are
 * drawn by KaTeX's `render`, which builds DOM nodes itself, with links, classes, styles and other
 * "trusted" commands switched off and sizes and macro expansion capped.
 */
import { For, JSX, Show, createEffect, createMemo, createSignal } from 'solid-js';
import { Align, MdBlock, Span, parseMarkdown } from '../ai/markdown';
import { katex, loadKatex, texToPlain } from './Tex';
import './markdown.css';

const KATEX_OPTIONS = { throwOnError: false, trust: false, strict: 'ignore', maxSize: 20, maxExpand: 200, output: 'htmlAndMathml', errorColor: 'var(--bad)' };

/**
 * A formula. Until KaTeX has loaded, or if the formula cannot be drawn, its TeX is shown as plain text.
 * `big` keeps fractions at full size, for formulas in table cells.
 */
function Formula(props: { tex: string; display?: boolean; big?: boolean }): JSX.Element {
  loadKatex();
  let el!: HTMLSpanElement;
  const [plain, setPlain] = createSignal(true);
  createEffect(() => {
    const k = katex(), tex = props.tex;
    if (k) {
      try { k.render(props.big && !props.display ? '\\displaystyle ' + tex : tex, el, { ...KATEX_OPTIONS, displayMode: !!props.display }); setPlain(false); return; } catch { /* shown as text below */ }
    }
    el.textContent = texToPlain(tex); setPlain(true);
  });
  return <span ref={el} class="md-math" classList={{ display: !!props.display, plain: plain() }} />;
}

function Spans(props: { spans: Span[]; big?: boolean }): JSX.Element {
  return <For each={props.spans}>{s => {
    const inner = () => ('c' in s && s.c ? <Spans spans={s.c} big={props.big} /> : s.s);
    switch (s.t) {
      case 'bold': return <b>{inner()}</b>;
      case 'italic': return <em>{inner()}</em>;
      case 'strike': return <s>{inner()}</s>;
      case 'code': return <code>{s.s}</code>;
      case 'math': return <Formula tex={s.s} display={s.d} big={props.big} />;
      default: return <>{s.s}</>;
    }
  }}</For>;
}

/** Letters a cell shows, not counting formulas (which never wrap). */
const textLength = (spans: Span[]): number => spans.reduce((n, s) => n + (s.t === 'math' ? 0 : 'c' in s && s.c ? textLength(s.c) : s.s.length), 0);
/** Short cells (numbers, units, names) stay on one line, and the table scrolls if it must; long text wraps. */
const cellClass = (a: Align | undefined, c: Span[]) => [a ? 'a-' + a : '', textLength(c) > 28 ? 'wrap' : ''].filter(Boolean).join(' ') || undefined;
function Table(props: { b: Extract<MdBlock, { k: 'table' }> }): JSX.Element {
  const cell = (tag: 'th' | 'td') => (c: Span[], j: () => number) => tag === 'th'
    ? <th class={cellClass(props.b.align[j()], c)}><Spans spans={c} big /></th>
    : <td class={cellClass(props.b.align[j()], c)}><Spans spans={c} big /></td>;
  return <div class="md-table"><table>
    <thead><tr><For each={props.b.head}>{cell('th')}</For></tr></thead>
    <Show when={props.b.rows.length}><tbody><For each={props.b.rows}>{r => <tr><For each={r}>{cell('td')}</For></tr>}</For></tbody></Show>
  </table></div>;
}

function Block(props: { b: MdBlock }): JSX.Element {
  const b = props.b;
  switch (b.k) {
    case 'pre': return <pre>{b.spans[0].s}</pre>;
    case 'li': return <div class="li"><span>•</span><div><Spans spans={b.spans} /></div></div>;
    case 'oli': return <div class="li ol"><span>{b.n}.</span><div><Spans spans={b.spans} /></div></div>;
    case 'h': return <p class="md-h"><b><Spans spans={b.spans} /></b></p>;
    case 'math': return <div class="md-display"><Formula tex={b.spans[0].s} display /></div>;
    case 'hr': return <hr class="md-hr" />;
    case 'table': return <Table b={b} />;
    default: return <p><Spans spans={b.spans} /></p>;
  }
}

/** Model text drawn with text nodes only: nothing in it can become markup. */
export function Markdown(props: { text: string }): JSX.Element {
  // While a reply streams in, only its last block changes: blocks equal to the previous ones are reused
  // so their elements (and typeset formulas) are kept instead of being drawn again.
  let seen = new Map<string, MdBlock>();
  const blocks = createMemo(() => {
    const next = new Map<string, MdBlock>();
    const out = parseMarkdown(props.text).map((b, i) => { const key = i + ':' + JSON.stringify(b), kept = seen.get(key) ?? b; next.set(key, kept); return kept; });
    seen = next;
    return out;
  });
  return <div class="md"><For each={blocks()}>{b => <Block b={b} />}</For></div>;
}
