/**
 * The ribbon: every component as an icon, grouped under one tab per category,
 * plus tabs for templates, examples and the verification models. Click an icon
 * to add the component in the middle of the canvas, or drag it to where it
 * should go. The ribbon can be collapsed to its row of tabs.
 */
import { Sparkle, AI_TOOLTIP } from './AiIcon';
import { createEffect, createMemo, createSignal, For, JSX, onCleanup, onMount, Show } from 'solid-js';
import { ui, setUi, setSide, registry, addNode, clusterLibrary, insertCluster } from './store';
import { CATEGORY_COLORS, dragToCanvas, insertTemplate, canvasCenter, searchComponents } from './Canvas';
import { Icon, Thumb } from './Icon';
import { UiIcon } from './UiIcon';
import { ALL_TEMPLATES } from '../templates';
import { EXAMPLES } from '../examples';
import { BENCHMARKS } from '../verify/load';
import type { ComponentDef } from '../core/types';

const TOOLS = new Set(['Form-Finding', 'Optimization', 'Script', 'Environment']);
const DATA = new Set(['Lists', 'Trees']);
/** Structural components are spread over five tabs in the order of the work: the model, its loads, the analysis, the results, and the design checks. */
const STRUCTURE_TABS: [RegExp, string][] = [
  [/^bridge\./, 'Bridges'], [/^fe\.(load|masssource|addloads|vehicle|tendon$)/, 'Loads'],
  [/^fe\.(check|design|rebar|rc|composite)/, 'Design'], [/^fe\.(view|res|capacity|story|nlplot|benchmark|tendon\.)/, 'Results'],
  [/^fe\.(assemble|static|second|buckling|modal|nonlinear|pushover|spectrum|history|influence|sizing|nlstatic|nlhistory|nlmotion|moving|stage|staged|direct|modifiers|stab\.|solid\.plastic$)/, 'Analysis'],
];
export const tabOf = (d: ComponentDef): string => (TOOLS.has(d.category) ? 'Tools' : DATA.has(d.category) ? 'Data' : d.category === 'Structure' || d.category === 'Stability' ? STRUCTURE_TABS.find(([re]) => re.test(d.id))?.[1] ?? 'Structure' : d.category);
export const COMPONENT_TABS = ['Params', 'Math', 'Data', 'Vector', 'Curve', 'Surface', 'Mesh', 'Transform', 'Display', 'Structure', 'Loads', 'Analysis', 'Results', 'Design', 'Connections', 'Foundations', 'Bridges', 'Tools'];
/** The color of a tab: the five structural tabs share the color of the structural components. */
const tabColor = (t: string): string => CATEGORY_COLORS[t] ?? (t === 'Data' ? CATEGORY_COLORS.Lists : ['Loads', 'Analysis', 'Results', 'Design', 'Bridges'].includes(t) ? CATEGORY_COLORS.Structure : CATEGORY_COLORS.Script);
/** Tabs that start a new family; a line is drawn before them. */
const FAMILY = new Set(['Structure', 'Tools']);
const EXTRA_TABS = ['Templates', 'Examples', 'Verification'];

/** Which group of its tab a component is shown in (first match wins). */
const GROUP_RULES: [RegExp, string][] = [
  [/^bridge\./, 'Load rating'], [/^param\.(slider|toggle|valuelist|panel|graph|color|note|file)$/, 'Input'], [/^param\./, 'Data'],
  [/^math\.(add|sub|mul|div|neg|abs|sqrt|pow|mod|exp|ln|log10|round|clamp)$/, 'Arithmetic'], [/^math\.(sin|cos|tan|asin|acos|atan|atan2|deg|rad|pi)$/, 'Trigonometry'],
  [/^math\.(min|max|sum|avg|bounds|range|series|random|domain|dedomain|remap)$/, 'Numbers and ranges'], [/^math\.expr$/, 'Formula'], [/^math\./, 'Logic'],
  [/^list\.(split|cullnth|dedupe|repeat|jitter|insert|replace|set)$/, 'More list tools'], [/^list\./, 'Lists'], [/^tree\.(entwine|clean|item|split|relative)$/, 'Select and combine'], [/^tree\./, 'Data trees'],
  [/^vec\./, 'Points and vectors'], [/^plane\./, 'Planes'], [/^grid\./, 'Grids'],
  [/^crv\.(line|linesdl|polyline|arc|arc3|circle|rectangle|polygon|interp|nurbs)$/, 'Create'], [/^crv\.(divide|dividelength|eval|ends|closest|length|curvature|cps|ccx)$/, 'Analyze'], [/^crv\./, 'Edit'],
  [/^srf\.(panel|diagrid|spacetruss)/, 'Panels and grids'], [/^srf\./, 'Surfaces'], [/^solid\./, 'Solids'],
  [/^mesh\.(union|difference|intersection)$/, 'Booleans'], [/^mesh\.(subdivide|smooth|weld)$/, 'Refine'], [/^mesh\./, 'Meshes'],
  [/^xform\.array/, 'Arrays'], [/^xform\.(twist|taper|bend)$/, 'Deform'], [/^xform\./, 'Move and shape'], [/^disp\./, 'Display'],
  [/^fe\.(material|sec(?!ond))/, 'Materials and sections'], [/^fe\.fiber/, 'Fiber sections'], [/^fe\.link/, 'Links and devices'], [/^fe\.gen/, 'Generators'], [/^fe\.design/, 'Whole structure'], [/^fe\.rebar/, 'Reinforcement'], [/^fe\.(check|composite)/, 'Code checks'], [/^fe\.rc\./, 'Any concrete section'], [/^fe\.(beam|truss|cable|release|offset|shell|spring|mass|hinge)$/, 'Elements'], [/^fe\.creep/, 'Materials and sections'], [/^fe\.solid\.plastic$/, 'Nonlinear'], [/^fe\.solid/, 'Solid elements'], [/^fe\.(support|diaphragm)/, 'Supports'],
  [/^fe\.(load\.(seismic|wind|site|specscale|asce7|notional))/, 'Loads by code'], [/^fe\.(vehicle|tendon)$/, 'Bridge loads'], [/^fe\.(load|masssource|addloads)/, 'Loads'], [/^fe\.(creep|stage)/, 'Construction stages'],
  [/^fe\.stab\./, 'Buckling'], [/^fe\.(moving|influence)/, 'Moving loads'], [/^fe\.(spectrum|history|nlhistory|nlmotion|modal)$/, 'Dynamics'], [/^fe\.(nonlinear|nlstatic|pushover)$/, 'Nonlinear'], [/^fe\.(assemble|static|second|buckling|sizing|direct|modifiers)$/, 'Analysis'], [/^fe\.(view|res|capacity|story|nlplot|tendon)/, 'Results'], [/^fe\.benchmark/, 'Verification'],
  [/^conn\.(bolts|welds)/, 'Groups'], [/^conn\.(base|anchors)/, 'Column base'], [/^conn\./, 'Joints'], [/^found\.(footing|supports)/, 'Footings'], [/^found\.(springs|capacity)/, 'Soil'], [/^found\./, 'Slabs and walls'],
  [/^ff\./, 'Form-finding'], [/^env\./, 'Sun'], [/^opt\./, 'Optimization'], [/^(script|cluster)/, 'Script and clusters'],
];
export const groupOf = (id: string): string => GROUP_RULES.find(([re]) => re.test(id))?.[1] ?? 'Other';

/**
 * Names in the ribbon. When the window is wide enough every icon has its name next to it; with less room only the
 * components used most (listed here for the full Structure tab, else the first of each group) keep their names,
 * then only the ones every model needs, and last none. The ribbon itself never moves: resting the pointer on a group
 * whose names are not all shown (or moving to it with the keyboard) opens a panel below it with every full name.
 */
type Names = 'all' | 'main' | 'few' | 'none';
const MAIN: Record<string, string[]> = {
  'Materials and sections': ['fe.material', 'fe.sec.i', 'fe.sec.precast'], Elements: ['fe.beam', 'fe.truss', 'fe.shell'], Supports: ['fe.support', 'fe.support.spring', 'fe.support.disp'],
  Loads: ['fe.load.point', 'fe.load.line', 'fe.load.gravity'], Analysis: ['fe.assemble', 'fe.static', 'fe.modal'], Results: ['fe.view', 'fe.res.forces', 'fe.res.react'], Generators: [], 'Code checks': [], Verification: [],
  Input: ['param.slider', 'param.panel', 'param.toggle'], 'Solid elements': ['fe.solid.mesh'],
};
const FEW = new Set(['Elements', 'Supports', 'Loads', 'Analysis', 'Input', 'Create', 'Points and vectors', 'Arithmetic', 'Lists', 'Surfaces', 'Meshes']);
const SHORT: Record<string, string> = { 'fe.solid.mesh': 'Mesh Solid', 'fe.rc.section': 'Reinforced Section', 'fe.rc.cracked': 'Cracked Section', 'fe.sec.rect': 'Rectangle', 'fe.sec.rhs': 'Hollow Rectangle', 'fe.sec.circle': 'Circle', 'fe.sec.i': 'I Section', 'fe.sec.tee': 'Tee', 'fe.sec.doubletee': 'Double Tee', 'fe.sec.precast': 'Precast Girder', 'fe.support.disp': 'Moved Support', 'fe.res.forces': 'Member Forces', 'math.dedomain': 'Split Domain', 'math.domain': 'Domain', 'math.ln': 'Natural Log' };
const shortName = (d: ComponentDef): string => SHORT[d.id] ?? d.name.replace(/ (Section|Analysis)$/, '');

/** How a verification model is opened from the ribbon: as its single component, or built from ordinary components. */
export const [benchAsComponents, setBenchAsComponents] = createSignal(false);

export function Ribbon(props: { onExample: (id: string) => void; onAllExamples: () => void; onVerify: () => void; onBenchmark: (id: string, asComponents: boolean) => void }): JSX.Element {
  const [q, setQ] = createSignal('');
  const [tip, setTip] = createSignal<null | { x: number; y: number; title: string; text: string }>(null);
  let tipTimer = 0;
  const hover = (e: PointerEvent, title: string, text: string) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect(), show = () => setTip({ x: Math.min(r.left, window.innerWidth - 300), y: (body?.getBoundingClientRect() ?? r).bottom + 6, title, text });   // under the whole ribbon, so it never covers the icons next to it
    clearTimeout(tipTimer);
    if (tip()) show(); else tipTimer = window.setTimeout(show, 350);
  };
  const leave = () => { clearTimeout(tipTimer); setTip(null); };
  const tab = () => ui.ribbonTab;
  const select = (t: string) => { setQ(''); setUi({ ribbonTab: t, ribbon: true }); remember(true); };
  const remember = (open: boolean) => { try { localStorage.setItem('nodal.ribbon', open ? '1' : '0'); } catch { /* storage unavailable */ } };
  const groups = createMemo(() => {
    const m = new Map<string, ComponentDef[]>();
    for (const d of registry.all()) { if (d.id === 'cluster' || tabOf(d) !== tab()) continue; const g = groupOf(d.id), l = m.get(g); if (l) l.push(d); else m.set(g, [d]); }
    return [...m.entries()];
  });
  // Names are shown for as many components as fit: try the fullest form first and step down while the row overflows.
  let body: HTMLDivElement | undefined;
  const [names, setNames] = createSignal<Names>('all'), [allNamed, setAllNamed] = createSignal<Set<string>>(new Set());
  const settle = () => { open(null); setAllNamed(new Set<string>());
    const fits = () => !body || body.scrollWidth <= body.clientWidth + 1;
    for (const n of ['all', 'main', 'few', 'none'] as Names[]) { setNames(n); if (fits()) break; }
    // Room that is left completes whole groups, the ones with the fewest missing names first, so that few single icons stay behind.
    if (names() !== 'all' && fits()) for (const [g] of [...groups()].map(x => [x[0], x[1].length - named(x[0], x[1]).size] as const).filter(x => x[1]).sort((a, b) => a[1] - b[1])) { const was = allNamed(); setAllNamed(new Set([...was, g])); if (!fits()) setAllNamed(was); }
  };
  // ---- the panel with the full names of one group
  const [openGroup, setOpenGroup] = createSignal<string | null>(null), [at, setAt] = createSignal<string | null>(null), [spot, setSpot] = createSignal({ x: 0, y: 0 });
  let hoverTimer = 0, panel: HTMLDivElement | undefined;
  const place = () => {
    const el = [...(body?.querySelectorAll<HTMLElement>('.rb-group') ?? [])].find(e => e.dataset.group === openGroup());
    if (!el || !body || !panel) return;
    setSpot({ x: Math.max(8, Math.min(el.getBoundingClientRect().left, window.innerWidth - panel.offsetWidth - 8)), y: body.getBoundingClientRect().bottom });
  };
  const open = (g: string | null) => { clearTimeout(hoverTimer); if (g === openGroup()) return; if (g) leave(); setOpenGroup(g); if (g) place(); else setAt(null); };
  /** A group has a panel only if the ribbon does not show all of its names already. */
  const hasPanel = (g: string): boolean => { const l = groups().find(x => x[0] === g)?.[1]; return !!l && l.length > named(g, l).size; };
  /** The pointer is over a group. The first panel waits a moment; with one open, the next follows sooner. */
  const over = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    const el = e.target as HTMLElement, g = el.closest<HTMLElement>('.rb-group')?.dataset.group ?? null;
    setAt(el.closest<HTMLElement>('.rb-btn')?.dataset.id ?? null);
    if (g === openGroup() && g) { clearTimeout(hoverTimer); waiting = null; return; }
    if (g === waiting && g) return;
    clearTimeout(hoverTimer); waiting = g;
    if (g) hoverTimer = window.setTimeout(() => { waiting = null; open(hasPanel(g) ? g : null); }, openGroup() ? 130 : 280);
  };
  let waiting: string | null = null;
  const out = () => { clearTimeout(hoverTimer); waiting = null; hoverTimer = window.setTimeout(() => open(null), 220); };
  onCleanup(() => clearTimeout(hoverTimer));
  createEffect(() => { tab(); void ui.textScale; void ui.ribbon; void q(); groups(); queueMicrotask(settle); });   // after this update, so that each step is drawn before it is measured
  onMount(() => { let w = 0; const ro = new ResizeObserver(e => { const now = Math.round(e[0].contentRect.width); if (now !== w) { w = now; settle(); } }); ro.observe(strip); onCleanup(() => ro.disconnect()); });
  let strip!: HTMLDivElement;
  const named = (g: string, defs: ComponentDef[]): Set<string> => {
    const n = names();
    if (n === 'all' || allNamed().has(g)) return new Set(defs.map(d => d.id));
    if (n === 'none' || (n === 'few' && !FEW.has(g))) return new Set();
    return new Set(MAIN[g] ?? defs.slice(0, 3).map(d => d.id));
  };
  // One fixed order (the components used most first), the same in the ribbon and in the panel.
  const ordered = (g: string, defs: ComponentDef[]): ComponentDef[] => { const main = (MAIN[g] ?? []).map(id => defs.find(d => d.id === id)!).filter(d => d); return names() === 'main' || names() === 'few' ? [...main, ...defs.filter(d => !main.includes(d))] : defs; };
  const add = (d: ComponentDef) => { const c = canvasCenter(); addNode(d.id, c.x, c.y); };
  const Btn = (p: { d: ComponentDef; wide?: boolean; name?: boolean; full?: boolean; quiet?: boolean }) => <button class="rb-btn" data-id={p.d.id} classList={{ wide: p.wide, named: p.name, at: p.full && at() === p.d.id }} aria-label={p.d.name} tabIndex={p.full ? -1 : undefined}
    onPointerEnter={e => { if (!p.quiet) hover(e, p.d.name, p.d.desc); }} onPointerLeave={leave}
    onPointerDown={e => { leave(); open(null); dragToCanvas(e, p.d.name, (x, y) => addNode(p.d.id, x - 20, y - 12), () => add(p.d)); }}
    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); add(p.d); } }}>
    <Icon id={p.d.id} nick={p.d.nick} color={CATEGORY_COLORS[p.d.category]} size={p.name ? 19 : 21} /><Show when={p.wide || p.name}><span>{p.wide || p.full ? p.d.name : shortName(p.d)}</span></Show></button>;
  const found = createMemo(() => (q() ? searchComponents(q(), 24) : []));
  const foundTemplates = createMemo(() => { const f = q().toLowerCase(); return f ? ALL_TEMPLATES.filter(t => (t.title + ' ' + t.summary).toLowerCase().includes(f)) : []; });
  const scrollX = (e: WheelEvent) => { const el = e.currentTarget as HTMLElement; if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollWidth > el.clientWidth) { el.scrollLeft += e.deltaY; e.preventDefault(); } };
  const TemplateCard = (p: { t: typeof ALL_TEMPLATES[number] }) => <button class="rb-card" aria-label={p.t.title}
    onPointerEnter={e => hover(e, p.t.title, p.t.summary + ' Click to add it, or drag it onto the canvas.')} onPointerLeave={leave}
    onPointerDown={e => { leave(); dragToCanvas(e, p.t.title, (x, y) => insertTemplate(p.t, { x, y }), () => insertTemplate(p.t), p.t.id); }}
    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); insertTemplate(p.t); } }}><Thumb id={p.t.id} color="#d4504c" /><span>{p.t.title}</span></button>;
  return <div class="ribbon" classList={{ closed: !ui.ribbon }} aria-label="Components, templates and examples">
    <div class="rb-tabs" ref={strip}>
      <div class="rb-strip" role="tablist"><For each={COMPONENT_TABS}>{t => <><Show when={FAMILY.has(t)}><i class="rb-sep" /></Show><button role="tab" aria-selected={ui.ribbon && tab() === t && !q()} classList={{ on: ui.ribbon && tab() === t && !q() }} style={{ '--ic': tabColor(t) }} onClick={() => select(t)}>{t}</button></>}</For>
      <i class="rb-sep" />
      <For each={EXTRA_TABS}>{t => <button role="tab" class="extra" aria-selected={ui.ribbon && tab() === t && !q()} classList={{ on: ui.ribbon && tab() === t && !q() }} onClick={() => select(t)}>{t}</button>}</For>
      <button class="extra rb-bridge" data-tip="Bridge Rating|Find a bridge in the public record and rate it." onClick={() => setUi('dialog', 'bridge')}>Bridge Rating</button></div>
      <span class="grow" />
      <button class="rb-ai" classList={{ on: ui.side === 'assistant' }} data-tip={`AI Assistant|${AI_TOOLTIP.replace('AI Assistant: d', 'D')}`} aria-label="AI Assistant" aria-pressed={ui.side === 'assistant'} onClick={() => setSide(ui.side === 'assistant' ? 'inspector' : 'assistant')}><Sparkle size={18} /><span class="rb-ai-label">AI Assistant</span><span class="rb-ai-short">AI</span></button>
      <label class="rb-find"><UiIcon name="search" /><input class="rb-search" type="search" placeholder="Search" title="Search components" value={q()} aria-label="Search components" onInput={e => { setQ(e.currentTarget.value); if (!ui.ribbon) setUi('ribbon', true); }} onKeyDown={e => { if (e.key === 'Escape') { setQ(''); e.currentTarget.blur(); } else if (e.key === 'Enter' && found()[0]) { add(found()[0]); setQ(''); } }} /></label>
      <button class="rb-toggle" data-tip={ui.ribbon ? 'Hide the ribbon' : 'Show the ribbon'} aria-label={ui.ribbon ? 'Hide the ribbon' : 'Show the ribbon'} aria-expanded={ui.ribbon} onClick={() => { const open = !ui.ribbon; setUi('ribbon', open); remember(open); }}><UiIcon name={ui.ribbon ? 'up' : 'down'} size={16} /></button>
    </div>
    <Show when={ui.ribbon}>
      <div class="rb-body" ref={el => { body = el; }} onWheel={scrollX} onPointerMove={over} onPointerLeave={out} onScroll={() => open(null)} onFocusOut={e => { if (!body?.contains(e.relatedTarget as Node)) out(); }}>
       <div class="rb-line">
        <Show when={!q()} fallback={<div class="rb-group"><div class="rb-row"><For each={found()}>{d => <Btn d={d} wide />}</For><For each={foundTemplates()}>{t => <TemplateCard t={t} />}</For>
          <Show when={!found().length && !foundTemplates().length}><span class="rb-none">Nothing matches “{q()}”.</span></Show></div><div class="rb-label">Search results: click to add, or drag onto the canvas</div></div>}>
          <Show when={COMPONENT_TABS.includes(tab())}>
            <For each={groups()}>{([name, defs]) => {
              const set = createMemo(() => named(name, defs)), part = () => set().size < defs.length;
              return <div class="rb-group" classList={{ open: openGroup() === name }} data-group={name} onFocusIn={e => { const el = e.target as HTMLElement; if (el.matches(':focus-visible')) { setAt(el.dataset.id ?? null); open(hasPanel(name) ? name : null); } }}>
                <div class="rb-icons"><For each={ordered(name, defs)}>{d => <Btn d={d} name={set().has(d.id)} quiet={part()} />}</For></div>
                <div class="rb-label" title={name}>{name}</div></div>; }}</For>
            <Show when={tab() === 'Tools' && clusterLibrary().length}><div class="rb-group"><div class="rb-icons"><For each={clusterLibrary()}>{c => <button class="rb-btn" aria-label={c.name} onPointerEnter={e => hover(e, c.name, 'A cluster you saved.')} onPointerLeave={leave} onClick={() => { const p = canvasCenter(); insertCluster(c, p.x, p.y); }}><Icon id="cluster" color={CATEGORY_COLORS.Script} /></button>}</For></div><div class="rb-label">My clusters</div></div></Show>
          </Show>
          <Show when={tab() === 'Templates'}>
            <For each={['Complete models', 'Building blocks'] as const}>{g => <div class="rb-group"><div class="rb-row"><For each={ALL_TEMPLATES.filter(t => t.group === g)}>{t => <TemplateCard t={t} />}</For></div><div class="rb-label">{g}: drag onto the canvas, or click</div></div>}</For>
          </Show>
          <Show when={tab() === 'Examples'}>
            <div class="rb-group"><div class="rb-row"><For each={EXAMPLES.filter(e => !e.id.startsWith('bench-'))}>{e => <button class="rb-card" aria-label={e.title} onPointerEnter={ev => hover(ev, e.title, e.summary + ' Opens as a new project.')} onPointerLeave={leave} onClick={() => { leave(); props.onExample(e.id); }}><Thumb id={e.id} color="#2f6fd6" /><span>{e.title.replace(/^Quick start: a/, 'A')}</span></button>}</For>
              <button class="rb-card more" onClick={props.onAllExamples}><span>All examples, with descriptions…</span></button></div><div class="rb-label">Examples open as a new project</div></div>
          </Show>
          <Show when={tab() === 'Verification'}>
            <div class="rb-group"><div class="rb-col">
              <button class="primary" onClick={props.onVerify}>Run all checks…</button><button title="Laboratory tests, Nodal and OpenSees on the same plots" onClick={() => setUi('dialog', 'experiments')}>Compared with experiments…</button>
              <div class="seg" role="group" aria-label="How a verification model opens"><button classList={{ on: !benchAsComponents() }} aria-pressed={!benchAsComponents()} title="Open the model as one Verification Model component" onClick={() => setBenchAsComponents(false)}>One component</button><button classList={{ on: benchAsComponents() }} aria-pressed={benchAsComponents()} title="Open the model built from ordinary components (points, lines, sections, supports, loads, analysis), so that it can be studied and changed" onClick={() => setBenchAsComponents(true)}>As components</button></div>
            </div><div class="rb-label">Open as</div></div>
            <div class="rb-group"><div class="rb-chips"><For each={BENCHMARKS}>{b => <button class="rb-card small" aria-label={`${b.id} ${b.title}`} onPointerEnter={e => hover(e, `${b.id} ${b.title}`, b.description ?? '')} onPointerLeave={leave} onClick={() => { leave(); props.onBenchmark(b.id, benchAsComponents()); }}><Thumb id={'b:' + b.builder} color="#3fae6b" /><span><b>{b.id}</b> {b.title}</span></button>}</For></div><div class="rb-label">{BENCHMARKS.length} verification models with known answers</div></div>
          </Show>
        </Show>
       </div>
      </div>
    </Show>
    {/* The panel repeats buttons of the ribbon with their names, so screen readers and the Tab key pass it over. */}
    <Show when={openGroup()} keyed>{g => { const defs = groups().find(x => x[0] === g)?.[1] ?? [], cols = Math.max(1, Math.ceil(defs.length / 6)), about = () => defs.find(d => d.id === at());
      return <div class="rb-panel" aria-hidden="true" ref={el => { panel = el; queueMicrotask(place); }} style={{ left: spot().x + 'px', top: spot().y + 'px' }}
        onPointerEnter={() => { clearTimeout(hoverTimer); waiting = null; }} onPointerLeave={out} onPointerMove={e => setAt((e.target as HTMLElement).closest<HTMLElement>('.rb-btn')?.dataset.id ?? null)}>
        <div class="rb-names" style={{ 'grid-template-rows': `repeat(${Math.ceil(defs.length / cols)}, auto)` }}><For each={ordered(g, defs)}>{d => <Btn d={d} name full quiet />}</For></div>
        <p class="rb-about"><Show when={about()} fallback="Click a component to add it, or drag it onto the canvas.">{d => <><b>{d().name}.</b> {d().desc}</>}</Show></p>
      </div>; }}</Show>
    <Show when={tip()}>{t => <div class="rb-tip" style={{ left: t().x + 'px', top: t().y + 'px' }}><b>{t().title}</b><span>{t().text}</span></div>}</Show>
  </div>;
}
