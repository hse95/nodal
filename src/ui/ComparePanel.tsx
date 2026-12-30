/** The panel of a Compare Designs component: what to vary, what to measure, and the designs as a plot and a table. */
import { For, Index, JSX, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import { project, mutate, runTick, engine, nodeById, portsOf, registry, unwrap, download, ui } from './store';
import { newId } from '../core/graph';
import type { NodeData } from '../core/types';
import * as cmp from '../core/compare';
import type { CompareState, Measure, Row } from '../core/compare';
import { applied, compareOpen, comparing, live, problem, progress, runCompare, setCompareOpen, stopCompare, useDesign } from './compare';

const nameOf = (n: NodeData | undefined) => n?.label ?? (n ? registry.get(n.type)?.name ?? n.type : 'Input');
/** "Bay width [m]" is Bay width with the unit m. */
const split = (label: string) => { const m = /^(.*?)\s*\[(.+)\]\s*$/.exec(label); return m ? { name: m[1], unit: m[2] } : { name: label, unit: '' }; };
const COLORS = ['var(--cmp1)', 'var(--cmp2)', 'var(--cmp3)'];

export function ComparePanel(): JSX.Element { return <Show when={compareOpen() && nodeById(compareOpen()!)?.type === 'opt.compare' ? compareOpen() : null} keyed>{id => <Panel id={id} />}</Show>; }

function Panel(props: { id: string }): JSX.Element {
  const node = () => nodeById(props.id)!, c = createMemo<CompareState>(() => cmp.compareState(node()));
  const running = () => comparing() === props.id, rows = createMemo(() => (running() ? live() : c().rows)), shown = createMemo<CompareState>(() => ({ ...c(), rows: rows() }));
  const [setup, setSetup] = createSignal(!c().rows.length), [off, setOff] = createSignal<ReadonlySet<number>>(new Set()), [hover, setHover] = createSignal<Row | null>(null);
  const stale = createMemo(() => { runTick(); return !running() && !!c().rows.length && c().key !== cmp.modelKey(unwrap(project), props.id); });
  const plan = createMemo(() => { try { const d = cmp.designsOf(project, c()); return { runs: d.designs.length, why: '' }; } catch (e) { return { runs: 0, why: (e as Error).message }; } });
  const why = () => { c(); project.graph.wires.length; return plan().why || problem(props.id); };
  const best = createMemo(() => cmp.best(shown())), passing = createMemo(() => rows().filter(r => cmp.passes(r, c())).length);
  const vars = () => c().vary.map(v => nodeById(v.id)), many = () => c().systems.length > 1;
  const isApplied = (r: Row) => { const a = applied(); return !!a && a.id === props.id && a.s === r.s && a.x.every((x, k) => x === r.x[k] && x === valueOf(vars()[k])); };
  const start = () => { setSetup(false); setOff(new Set<number>()); void runCompare(props.id); };
  const goal = () => c().measures[c().goal];
  const words = (r: Row) => [...(many() ? [c().systems[r.s]] : []), ...r.x.map((x, k) => { const u = split(nameOf(vars()[k])).unit; return cmp.valueText(vars()[k], x) + (u ? ' ' + u : ''); })].join(', ');
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement).closest?.('input, select, textarea')) setCompareOpen(null); };
  onMount(() => window.addEventListener('keydown', onKey)); onCleanup(() => window.removeEventListener('keydown', onKey));

  return <section class="cmp" aria-label="Compare designs" data-running={running()}>
    <header class="cmp-hd"><h2>{nameOf(node())}</h2>
      <Show when={running()} fallback={<Show when={rows().length}><span class="muted">{rows().length.toLocaleString('en-US')} designs, {passing().toLocaleString('en-US')} meet every limit</span></Show>}><span class="muted" role="status">{progress().done} of {progress().total} combinations</span></Show>
      <span class="spacer" />
      <Show when={running()} fallback={<button class="primary" disabled={!!why() || comparing() !== null} title={why() ?? ''} onClick={start}>{rows().length ? 'Run again' : 'Run'}{plan().runs ? ` (${(plan().runs * c().systems.length).toLocaleString('en-US')} designs)` : ''}</button>}><button onClick={stopCompare}>Stop</button></Show>
      <button class="icon-btn" aria-label="Close and show the canvas" data-tip="Back to the canvas" onClick={() => setCompareOpen(null)}>✕</button></header>
    <Show when={running()}><div class="cmp-bar"><i style={{ width: `${100 * progress().done / Math.max(1, progress().total)}%` }} /></div></Show>
    <div class="cmp-body">
      <Show when={stale()}><p class="cmp-note" role="status">The model changed after this comparison. Run it again to update the designs.</p></Show>
      <details class="cmp-setup" open={setup()} onToggle={e => setSetup(e.currentTarget.open)}><summary>Set up<Show when={!setup()}><span class="muted">{c().vary.map((v, k) => `${split(nameOf(vars()[k])).name} ${v.values || '(all)'}`).join('; ')}</span></Show></summary><Setup id={props.id} c={c()} why={why()} /></details>
      <Show when={rows().length || running()}>
        <p class="cmp-best" classList={{ busy: running() }}><Show when={best()} fallback={running() ? <span><b>Solving…</b><br /><span class="muted">No design meets every limit so far.</span></span> : <span><b>No design meets every limit.</b><br /><span class="muted">{hint(c())}</span></span>}>{b => <><span><b>{running() ? 'Best so far' : 'Best'}: {words(b())}</b><br /><span class="muted">{c().measures.map((m, k) => `${m.name} ${cmp.show(b().m[k])}${m.unit ? ' ' + m.unit : ''}`).join(', ')}</span></span><Show when={!running()}><button onClick={() => useDesign(props.id, b())} disabled={isApplied(b())}>{isApplied(b()) ? 'In the model' : 'Use this design'}</button></Show></>}</Show></p>
        <Show when={many()}><div class="cmp-legend" role="group" aria-label="Systems shown"><For each={c().systems}>{(s, i) => <button aria-pressed={!off().has(i())} classList={{ off: off().has(i()) }} title="Show or hide this system" onClick={() => setOff(o => { const n = new Set(o); if (!n.delete(i())) n.add(i()); return n.size === c().systems.length ? new Set<number>() : n; })}><i style={{ background: COLORS[i()] ?? 'var(--muted)' }} />{s}</button>}</For></div></Show>
        <Plot c={shown()} off={off()} vars={vars()} hover={hover()} setHover={setHover} use={r => useDesign(props.id, r)} isApplied={isApplied} words={words} best={running() ? null : best()} total={progress().total} />
        <Show when={!running()}><Table c={shown()} off={off()} vars={vars()} hover={hover()} setHover={setHover} use={r => useDesign(props.id, r)} isApplied={isApplied} csv={() => download((project.name || 'designs').replace(/[^\p{L}\d ._-]+/gu, '') + ' designs.csv', cmp.toCSV(unwrap(project), c()), 'text/csv')} /></Show>
      </Show>
      <Show when={!rows().length && !running() && !setup()}><p class="muted">Press Run to solve {goal()?.name ? 'every combination' : 'the designs'}.</p></Show>
    </div>
  </section>;
}
const valueOf = (n: NodeData | undefined): number => (!n ? NaN : n.type === 'param.toggle' ? Number(!!n.state.value) : n.type === 'param.valuelist' ? n.state.index : n.state.value);
/** The limit that most designs break, in words. */
function hint(c: CompareState): string { const b = cmp.broken(c), k = b.indexOf(Math.max(...b)); return b[k] ? `${c.measures[k].name} ${cmp.limitText(c.measures[k])} is broken by ${b[k]} of ${c.rows.length}.` : ''; }

// ---- setting it up ----------------------------------------------------------------------
function Setup(props: { id: string; c: CompareState; why: string | null }): JSX.Element {
  const edit = (fn: (s: Record<string, any>) => void) => mutate(p => { const n = p.graph.nodes.find(q => q.id === props.id); if (n) fn(n.state); });
  const inputs = createMemo(() => project.graph.nodes.filter(n => cmp.VARIABLE.has(n.type))), free = () => inputs().filter(n => !props.c.vary.some(v => v.id === n.id));
  const outputs = createMemo(() => { runTick(); return project.graph.nodes.filter(n => n.id !== props.id && !cmp.VARIABLE.has(n.type) && !n.type.startsWith('param.')).map(n => ({ n, outs: portsOf(n, unwrap(project)).outputs.map((o, i) => ({ o, i })).filter(({ o, i }) => o.type === 'number' || o.type === 'integer' || (o.type === 'any' && typeof engine.outputs(n.id)[i]?.first() === 'number')) })).filter(x => x.outs.length).sort((a, b) => nameOf(a.n).localeCompare(nameOf(b.n))); });
  const source = (s: number, m: number) => { const inp = cmp.portOf(props.c, s, m), w = project.graph.wires.find(q => q.to === props.id && q.inp === inp); return w ? `${w.from}|${w.out}` : ''; };
  const setMeasure = (k: number, ch: Partial<Measure>) => edit(s => { s.measures = props.c.measures.map((m, i) => (i === k ? { ...m, ...ch } : { ...m })); });
  const pick = (s: number, m: number, v: string) => { const [from, out] = v.split('|'); mutate(p => cmp.setSource(p, props.id, s, m, v ? { from, out: Number(out) } : null, newId('w'))); };
  const plain = () => props.c.measures.map(m => ({ ...m }));
  const now = (key: string) => { runTick(); const [id, o] = key.split('|'), v = key ? engine.outputs(id)[Number(o)]?.allItems() ?? [] : []; const x = v.map(Number).filter(Number.isFinite); return x.length ? `now ${cmp.show(x.length > 1 ? Math.max(...x) : x[0])}${x.length > 1 ? ` (largest of ${x.length})` : ''}` : ''; };
  return <div class="cmp-form">
    <fieldset><legend>Vary</legend>
      <For each={props.c.vary.map((_, i) => i)}>{k => { const v = () => props.c.vary[k], n = () => nodeById(v()?.id ?? ''); return <Show when={v()}><div class="cmp-row"><span class="cmp-name">{nameOf(n())}</span>
        <Show when={n()?.type === 'param.toggle'} fallback={<input type="text" aria-label={`Values of ${nameOf(n())}`} value={v().values} placeholder={n()?.type === 'param.valuelist' ? 'all of the list' : '6, 8, 10 or 6 to 12 step 2'} onChange={e => { const t = e.currentTarget.value; edit(s => { s.vary = props.c.vary.map((q, i) => (i === k ? { ...q, values: t } : { ...q })); }); }} />}><span class="muted cmp-grow">yes and no</span></Show>
        <button class="icon-btn" aria-label={`Do not vary ${nameOf(n())}`} onClick={() => edit(s => { s.vary = props.c.vary.filter((_, i) => i !== k).map(q => ({ ...q })); s.rows = []; s.key = ''; })}>✕</button></div></Show>; }}</For>
      <Show when={free().length && props.c.vary.length < cmp.MAX_VARY}><select class="cmp-add" aria-label="Add an input to vary" onChange={e => { const n = nodeById(e.currentTarget.value); e.currentTarget.value = ''; if (n) edit(s => { s.vary = [...props.c.vary.map(q => ({ ...q })), { id: n.id, values: cmp.suggestValues(n) }]; s.rows = []; s.key = ''; }); }}><option value="">Add an input…</option><For each={free()}>{n => <option value={n.id}>{nameOf(n)}</option>}</For></select></Show>
      <Show when={!inputs().length}><p class="muted">Add a slider or a list to the canvas for what should change, such as a span.</p></Show></fieldset>
    <fieldset><legend>Measure</legend>
      <Index each={props.c.measures}>{(m, k) => <div class="cmp-row cmp-measure">
        <input type="text" class="cmp-grow" aria-label="Name of the measure" value={m().name} onChange={e => setMeasure(k, { name: e.currentTarget.value.trim() || 'Measure' })} />
        <input type="text" class="cmp-unit" aria-label={`Unit of ${m().name}`} placeholder="unit" value={m().unit ?? ''} onChange={e => setMeasure(k, { unit: e.currentTarget.value.trim() })} />
        <select aria-label={`Limit of ${m().name}`} value={m().limit ?? ''} onChange={e => setMeasure(k, { limit: e.currentTarget.value as Measure['limit'] })}><option value="">no limit</option><option value="max">at most</option><option value="min">at least</option></select>
        <Show when={m().limit}><input type="number" step="any" aria-label={`Limit value of ${m().name}`} value={m().value ?? ''} onChange={e => setMeasure(k, { value: e.currentTarget.value === '' ? undefined : Number(e.currentTarget.value) })} /></Show>
        <button class="icon-btn" aria-label={`Remove ${m().name}`} disabled={props.c.measures.length < 2} onClick={() => mutate(p => cmp.reshape(p, props.id, { measures: plain().filter((_, i) => i !== k) }, props.c.measures.map((_, i) => (i === k ? -1 : i > k ? i - 1 : i))))}>✕</button></div>}</Index>
      <div class="cmp-row"><Show when={props.c.measures.length < cmp.MAX_MEASURES}><button class="link" onClick={() => mutate(p => cmp.reshape(p, props.id, { measures: [...plain(), { name: `Measure ${props.c.measures.length + 1}`, limit: '' }] }))}>Add a measure</button></Show><span class="cmp-grow" />
        <label class="cmp-goal">Best is the <select aria-label="Lowest or highest" value={props.c.maximize ? 'max' : 'min'} onChange={e => { const v = e.currentTarget.value === 'max'; edit(s => { s.maximize = v; }); }}><option value="min">lowest</option><option value="max">highest</option></select>
          <select aria-label="Goal" value={String(props.c.goal)} onChange={e => { const v = Number(e.currentTarget.value); edit(s => { s.goal = v; }); }}><For each={props.c.measures}>{(m, i) => <option value={String(i())} selected={i() === props.c.goal}>{m.name}</option>}</For></select></label></div></fieldset>
    <fieldset><legend>{props.c.systems.length > 1 ? 'Systems, and where to read them' : 'Where to read them'}</legend>
      <Index each={props.c.systems}>{(name, s) => <div class="cmp-sys">
        <Show when={props.c.systems.length > 1}><div class="cmp-row"><i class="dot" style={{ background: COLORS[s] ?? 'var(--muted)' }} /><input type="text" class="cmp-grow" aria-label="Name of the system" value={name()} onChange={e => { const t = e.currentTarget.value.trim(); edit(st => { st.systems = props.c.systems.map((q, i) => (i === s ? t || `System ${s + 1}` : q)); }); }} />
          <button class="icon-btn" aria-label={`Remove ${name()}`} onClick={() => mutate(p => cmp.reshape(p, props.id, { systems: props.c.systems.filter((_, i) => i !== s) }, undefined, props.c.systems.map((_, i) => (i === s ? -1 : i > s ? i - 1 : i))))}>✕</button></div></Show>
        <Index each={props.c.measures}>{(m, k) => <label class="cmp-row"><span class="cmp-name">{m().name}</span>
          <select class="cmp-grow" value={source(s, k)} onChange={e => pick(s, k, e.currentTarget.value)}><option value="">Choose a result…</option><For each={outputs()}>{x => <optgroup label={nameOf(x.n)}><For each={x.outs}>{({ o, i }) => <option value={`${x.n.id}|${i}`} selected={source(s, k) === `${x.n.id}|${i}`}>{nameOf(x.n)}: {o.name}</option>}</For></optgroup>}</For></select><small class="muted">{now(source(s, k))}</small></label>}</Index></div>}</Index>
      <Show when={props.c.systems.length < cmp.MAX_SYSTEMS}><button class="link" onClick={() => mutate(p => cmp.reshape(p, props.id, { systems: [...props.c.systems.map((q, i) => q || `System ${i + 1}`), `System ${props.c.systems.length + 1}`] }))}>Add another system</button></Show></fieldset>
    <Show when={props.why}><p class="cmp-note">{props.why}</p></Show>
  </div>;
}

// ---- the plot ---------------------------------------------------------------------------
/** Round steps for an axis. */
export function ticks(lo: number, hi: number, want: number): number[] {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / Math.max(1, want), pow = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(f => f * pow).find(s => s >= raw * 0.999)!, out: number[] = [];
  for (let i = Math.ceil(lo / step - 1e-9); i * step <= hi + step * 1e-9; i++) out.push(Number((i * step).toPrecision(12)));
  return out;
}
interface Shared { c: CompareState; off: ReadonlySet<number>; vars: (NodeData | undefined)[]; hover: Row | null; setHover: (r: Row | null) => void; use: (r: Row) => void; isApplied: (r: Row) => boolean }
const T = 14, B = 44, L = 56, R = 16;
function Plot(props: Shared & { words: (r: Row) => string; best: Row | null; total: number }): JSX.Element {
  let box!: HTMLDivElement; const [w, setW] = createSignal(560), [h, setH] = createSignal(320);
  onMount(() => { const o = new ResizeObserver(() => { const r = box.getBoundingClientRect(); if (r.width > 40) { setW(Math.round(r.width)); setH(Math.round(Math.min(460, Math.max(240, r.width * 0.56)))); } }); o.observe(box); onCleanup(() => o.disconnect()); });
  // The axes: "x0" is the first input that varies, "m1" the second measure.
  const [ax, setAx] = createSignal('x0'), [ay, setAy] = createSignal('');
  const yk = () => { const k = Number(ay().slice(1)); return ay() && k < props.c.measures.length ? k : props.c.goal; };
  const xIsInput = () => ax()[0] === 'x' && Number(ax().slice(1)) < props.c.vary.length, xk = () => { const k = Number(ax().slice(1)); return xIsInput() ? k : ax()[0] === 'm' ? Math.min(k, props.c.measures.length - 1) : 0; };
  const rowsIn = createMemo(() => props.c.rows.filter(r => !props.off.has(r.s) && r.m[yk()] !== null && (xIsInput() || r.m[xk()] !== null)));
  const xv = (r: Row) => (xIsInput() ? r.x[xk()] : r.m[xk()]!), yv = (r: Row) => r.m[yk()]!;
  const list = () => xIsInput() && props.vars[xk()]?.type !== 'param.slider';
  const xvals = createMemo(() => { try { const v = props.c.vary[xk()], n = props.vars[xk()]; return xIsInput() && v && n ? [...cmp.parseValues(v.values, n)].sort((a, b) => a - b) : []; } catch { return []; } });
  const lim = (k: number) => { const m = props.c.measures[k]; return m?.limit && m.value !== undefined && Number.isFinite(m.value) ? m.value : null; };
  /** The scale of a measure: from zero, and far enough to show the passing designs and the limit; the worst designs may lie beyond it. */
  const range = (k: number, vals: number[]): [number, number] => {
    const l = lim(k), s = [...vals].sort((a, b) => a - b), q = s[Math.floor(0.98 * (s.length - 1))] ?? 1, top = Math.max(l !== null ? Math.min(Math.max(q, l * 1.15), l * 4) : s[s.length - 1] ?? 1, l ?? -Infinity), lo = Math.min(0, s[0] ?? 0);
    return [lo, top > lo ? top + 0.06 * (top - lo) : lo + 1];
  };
  const yr = createMemo(() => range(yk(), rowsIn().map(yv))), xr = createMemo<[number, number]>(() => {
    if (!xIsInput()) return range(xk(), rowsIn().map(xv));
    if (list()) { const n = Math.max(1, xvals().length); return [-0.5, n - 0.5]; }
    const v = xvals(), a = v[0] ?? 0, b = v[v.length - 1] ?? 1, gap = v.length > 1 ? Math.min(...v.slice(1).map((x, i) => x - v[i])) : Math.abs(a) || 1; return [a - gap / 2, b + gap / 2];
  });
  const px = (x: number) => { const p = list() ? xvals().indexOf(x) : x, [a, b] = xr(); return L + (w() - L - R) * (p - a) / (b - a); }, py = (y: number) => { const [a, b] = yr(); return h() - B - (h() - T - B) * (Math.min(y, b) - a) / (b - a); };
  const systems = () => props.c.systems.map((_, s) => s).filter(s => !props.off.has(s));
  /** Systems stand side by side at the same input value, so that their dots do not cover each other. */
  const slot = createMemo(() => { const v = xvals(); if (!xIsInput() || v.length < 1) return 0; const g = v.length > 1 ? Math.min(...v.slice(1).map((x, i) => Math.abs(px(x) - px(v[i])))) : 120; return Math.min(30, 0.7 * g / Math.max(1, systems().length)); });
  const cx = (r: Row) => Math.min(w() - R, px(xv(r))) + (xIsInput() ? (systems().indexOf(r.s) - (systems().length - 1) / 2) * slot() : 0), cy = (r: Row) => py(yv(r));
  const color = (s: number) => (props.c.systems.length === 1 ? COLORS[0] : COLORS[s] ?? 'var(--muted)');
  const dots = createMemo(() => rowsIn().map(r => ({ r, x: cx(r), y: cy(r), ok: cmp.passes(r, props.c) })).sort((a, b) => Number(a.ok) - Number(b.ok)));
  const lines = createMemo(() => (xIsInput() && yk() === props.c.goal ? systems().map(s => ({ s, p: cmp.bestBy({ ...props.c, rows: rowsIn().filter(r => r.s === s) }, xk()).filter(b => b.s === s && b.row).map(b => `${cx(b.row!).toFixed(1)},${cy(b.row!).toFixed(1)}`) })).filter(l => l.p.length > 1) : []));
  const label = (key: string) => { const k = Number(key.slice(1)); if (key[0] === 'x') return nameOf(props.vars[k]); const m = props.c.measures[k]; return m ? m.name + (m.unit ? ` [${m.unit}]` : '') : ''; };
  const near = (e: PointerEvent | MouseEvent) => { const b = box.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; let at: Row | null = null, d = 18; for (const q of dots()) { const e2 = Math.hypot(q.x - x, q.y - y) - (q.ok ? 2 : 0); if (e2 < d) { d = e2; at = q.r; } } return at; };
  const tip = () => { const r = props.hover; return r && rowsIn().includes(r) ? { r, x: cx(r), y: cy(r) } : null; };
  const yticks = () => (!rowsIn().length ? [] : ticks(yr()[0], yr()[1], Math.max(3, h() / 62))), xticks = () => (xIsInput() ? xvals() : ticks(xr()[0], xr()[1], w() / 90)), bestAt = () => (props.best && rowsIn().includes(props.best) ? { x: cx(props.best), y: cy(props.best) } : null);
  return <figure class="cmp-plot">
    <div class="cmp-axis"><label><select aria-label="Vertical axis" value={`m${yk()}`} onChange={e => setAy(e.currentTarget.value)}><For each={props.c.measures}>{(_, i) => <option value={`m${i()}`} selected={i() === yk()}>{label(`m${i()}`)}</option>}</For></select></label><span class="muted">against</span>
      <label><select aria-label="Horizontal axis" value={ax()} onChange={e => setAx(e.currentTarget.value)}><For each={props.c.vary}>{(_, i) => <option value={`x${i()}`}>{label(`x${i()}`)}</option>}</For><For each={props.c.measures}>{(_, i) => <option value={`m${i()}`}>{label(`m${i()}`)}</option>}</For></select></label>
      <span class="spacer" /><span class="cmp-key"><i class="full" />meets every limit</span><span class="cmp-key"><i class="open" />does not</span></div>
    <div class="cmp-svg" ref={box} style={{ height: h() + 'px' }}>
      <svg width={w()} height={h()} role="img" aria-label={`${label(`m${yk()}`)} of ${props.c.rows.length} designs. The table below has the values.`} onPointerMove={e => props.setHover(near(e))} onPointerLeave={() => props.setHover(null)} onClick={e => { const r = near(e); if (r) { props.setHover(r); props.use(r); } }} style={{ cursor: tip() ? 'pointer' : 'default' }}>
        <For each={yticks()}>{t => <><line class="g" x1={L} x2={w() - R} y1={py(t)} y2={py(t)} /><text class="t" x={L - 8} y={py(t) + 4} text-anchor="end">{cmp.show(t).replace('–', '')}</text></>}</For>
        <For each={xticks()}>{t => <text class="t" x={px(t)} y={h() - B + 18} text-anchor="middle">{xIsInput() ? cmp.valueText(props.vars[xk()], t) : cmp.show(t)}</text>}</For>
        <line class="a" x1={L} x2={w() - R} y1={h() - B} y2={h() - B} />
        <text class="l" x={(L + w() - R) / 2} y={h() - 6} text-anchor="middle">{xIsInput() ? label(ax()) : label(ax())}</text>
        <Show when={lim(yk()) !== null}><line class="lim" x1={L} x2={w() - R} y1={py(lim(yk())!)} y2={py(lim(yk())!)} /><text class="t" x={w() - R} y={py(lim(yk())!) - 5} text-anchor="end">limit {cmp.show(lim(yk()))}</text></Show>
        <Show when={!xIsInput() && lim(xk()) !== null}><line class="lim" x1={px(lim(xk())!)} x2={px(lim(xk())!)} y1={T} y2={h() - B} /><text class="t" x={px(lim(xk())!) + 5} y={T + 8}>limit {cmp.show(lim(xk()))}</text></Show>
        <For each={dots()}>{d => <circle class="d" classList={{ no: !d.ok }} cx={d.x} cy={d.y} r={d.ok ? 4.5 : 3.5} style={{ '--c': color(d.r.s) }} />}</For>
        <For each={lines()}>{l => <polyline class="b" points={l.p.join(' ')} style={{ '--c': color(l.s) }} />}</For>
        <Show when={bestAt()}>{b => <><circle class="best" cx={b().x} cy={b().y} r={9} /><text class="bl" x={b().x + (b().x > w() - 80 ? -14 : 14)} y={b().y + 18} text-anchor={b().x > w() - 80 ? 'end' : 'start'}>Best</text></>}</Show>
        <Index each={dots().filter(d => props.isApplied(d.r))}>{d => <circle class="used" cx={d().x} cy={d().y} r={7} />}</Index>
        <Show when={tip()}>{t => <circle class="hov" cx={t().x} cy={t().y} r={7} />}</Show>
      </svg>
      <Show when={tip()}>{t => <div class="cmp-tip" style={{ left: Math.min(Math.max(8, t().x - 90), w() - 200) + 'px', ...(t().y > h() / 2 ? { bottom: h() - t().y + 14 + 'px' } : { top: t().y + 14 + 'px' }) }}><b>{props.words(t().r)}</b>
        <For each={props.c.measures}>{(m, k) => <div classList={{ bad: !cmp.meets(t().r.m[k()], m) }}><span>{m.name}</span><span>{cmp.show(t().r.m[k()])} {m.unit}{cmp.meets(t().r.m[k()], m) ? '' : ` (limit ${cmp.show(m.value)})`}</span></div>}</For></div>}</Show>
    </div>
  </figure>;
}

// ---- the table --------------------------------------------------------------------------
const MOST = 200;
function Table(props: Shared & { csv: () => void }): JSX.Element {
  const [all, setAll] = createSignal(false), sorted = createMemo(() => cmp.ranked(props.c).filter(r => !props.off.has(r.s))), list = createMemo(() => sorted().filter(r => all() || cmp.passes(r, props.c)).slice(0, MOST));
  const failed = () => sorted().length - sorted().filter(r => cmp.passes(r, props.c)).length;
  return <div class="cmp-table"><div class="cmp-row"><b>Designs, best first</b><span class="cmp-grow" /><Show when={failed()}><label class="check"><input type="checkbox" checked={all()} onChange={e => setAll(e.currentTarget.checked)} />Show the {failed()} that fail</label></Show><button onClick={props.csv}>Save as CSV</button></div>
    <div class="cmp-scroll"><table class="grid"><thead><tr><th aria-label="Meets every limit" /><Show when={props.c.systems.length > 1}><th>System</th></Show><For each={props.vars}>{n => <th>{nameOf(n)}</th>}</For><For each={props.c.measures}>{m => <th>{m.name}{m.unit ? ` [${m.unit}]` : ''}<Show when={cmp.limitText(m)}><br /><span class="muted">{cmp.limitText(m)}</span></Show></th>}</For></tr></thead>
      <tbody><For each={list()}>{r => <tr tabIndex={0} aria-label="Use this design" classList={{ on: props.hover === r, used: props.isApplied(r) }} title={r.e ?? 'Click to put this design in the model'} onPointerEnter={() => props.setHover(r)} onPointerLeave={() => props.setHover(null)} onClick={() => props.use(r)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); props.use(r); } }}>
        <td>{cmp.passes(r, props.c) ? '✓' : '✕'}</td><Show when={props.c.systems.length > 1}><td><i class="dot" style={{ background: COLORS[r.s] ?? 'var(--muted)' }} />{props.c.systems[r.s]}</td></Show><For each={r.x}>{(x, k) => <td>{cmp.valueText(props.vars[k()], x)}</td>}</For><For each={r.m}>{(v, k) => <td classList={{ bad: !cmp.meets(v, props.c.measures[k()]) }}>{v === null ? 'not solved' : cmp.show(v)}</td>}</For></tr>}</For></tbody></table></div>
    <Show when={!list().length}><p class="muted">No design meets every limit.</p></Show><Show when={list().length === MOST}><p class="muted">The first {MOST} are listed. The CSV file has all of them.</p></Show></div>;
}
