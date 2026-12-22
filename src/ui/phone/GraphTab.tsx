/**
 * The graph on a phone. The canvas is for looking and arranging: tap a component and its settings open under it.
 * Wires are not dragged between small dots; an input lists what can feed it, an output lists what can take it.
 */
import { createEffect, createMemo, createSignal, For, JSX, on, onCleanup, onMount, Show } from 'solid-js';
import { addNode, connect, copySelection, deleteSelection, engine, insertFragment, freeSpot, nodeById, paste, portsOf, project, registry, runTick, selection, setSelection, setUi, toast, ui, undo, unwrap } from '../store';
import { Canvas, canvasCenter, CATEGORY_COLORS, fittingPort, Found, layouts, Link, searchAll } from '../Canvas';
import { COMPONENT_TABS, groupOf, tabOf } from '../Ribbon';
import { Inspector } from '../Inspector';
import { Icon, Thumb } from '../Icon';
import { UiIcon } from '../UiIcon';
import { setWiring, tab, wiring, setTab } from '../phoneMode';
import { typesCompatible, wouldCycle, formatValue } from '../../core/graph';
import { TYPE_COLORS } from '../../core/types';
import type { ComponentDef, NodeData } from '../../core/types';
import { Popup } from './Sheet';
import { InputRow, isInput, markSeen, seen } from './values';

/** The first sentence of a description; the rest is in the component's settings. */
const first = (t: string) => { const i = t.search(/\.(\s|$)/); return i < 0 ? t : t.slice(0, i + 1); };
const nameOf = (n: NodeData) => n.label ?? registry.get(n.type)?.name ?? n.type;
/** Bring a component into the part of the canvas that the settings under it leave free. */
export function reveal(id: string): void {
  const n = nodeById(id), l = layouts().get(id), el = document.querySelector('.ph-graph .canvas'); if (!n || !l || !el) return;
  const r = el.getBoundingClientRect(), z = ui.zoom, free = r.height > r.width ? r.height * 0.5 : r.height, x = ui.panX + n.x * z, y = ui.panY + n.y * z, w = l.w * z, h = l.h * z;
  const dx = x < 14 ? 14 - x : x + w > r.width - 14 ? Math.max(14 - x, r.width - 14 - x - w) : 0, dy = y < 20 ? 20 - y : y + h > free - 12 ? Math.max(20 - y, free - 12 - y - h) : 0;
  if (dx || dy) setUi({ panX: ui.panX + dx, panY: ui.panY + dy });
}

export function GraphTab(p: { turned: boolean }): JSX.Element {
  const [adding, setAdding] = createSignal<null | { link?: Link }>(null);
  const node = createMemo(() => (selection().length === 1 ? project.graph.nodes.find(n => n.id === selection()[0]) : undefined));
  createEffect(on(selection, s => { if (s.length === 1 && tab() === 'graph') { markSeen('graph'); requestAnimationFrame(() => reveal(s[0])); } }));
  createEffect(on(tab, t => { if (t !== 'graph') { setAdding(null); setWiring(null); } else setUi('pick', null); }));
  const add = () => setAdding({});
  onMount(() => { window.addEventListener('nodal:palette', add); onCleanup(() => window.removeEventListener('nodal:palette', add)); });
  return <div class="ph-graph" classList={{ turned: p.turned }}>
    <Canvas />
    <Show when={!project.graph.nodes.length}><div class="ph-empty over"><p>Nothing here yet.</p><button class="ph-btn primary" onClick={() => setTab('new')}>Start a model</button><button class="ph-btn" onClick={add}>Add a component</button></div></Show>
    <Show when={project.graph.nodes.length && !seen().graph}><p class="ph-hint">Tap a component to open it. Pinch to zoom.</p></Show>
    <div class="ph-graph-keys"><button class="ph-round" aria-label="Show the whole graph" onClick={() => window.dispatchEvent(new CustomEvent('nodal:fit', { detail: { all: true } }))}><UiIcon name="fit" size={22} /></button><button class="ph-round big" aria-label="Add a component" onClick={add}><UiIcon name="plus" size={26} /></button></div>
    <Show when={node() && !adding() && !wiring() && tab() === 'graph'}>{(() => <Popup over label="Component settings" onClose={() => setSelection([])} title={<><Icon id={node()!.type} nick={registry.get(node()!.type)?.nick} color={CATEGORY_COLORS[registry.get(node()!.type)?.category ?? '']} size={24} /><span>{nameOf(node()!)}</span></>}
      head={<div class="ph-acts"><button onClick={() => { copySelection(); paste(); }}><UiIcon name="copy" size={20} />Duplicate</button><button class="danger" onClick={() => { const n = nameOf(node()!); deleteSelection(); toast(`Deleted ${n}.`, 5000, { label: 'Undo', run: () => { toast(''); undo(); } }); }}><UiIcon name="trash" size={20} />Delete</button></div>}>
      <Show when={isInput(node()!)}><div class="ph-inputs"><For each={[node()!]}>{n => <InputRow n={n} />}</For></div></Show>
      <div class="ph-old"><Inspector /></div></Popup>)()}</Show>
    <Show when={wiring()}>{w => <ConnectList w={w()} onNew={link => { setWiring(null); setAdding({ link }); }} />}</Show>
    <Show when={adding()}>{a => <AddList link={a().link} onClose={() => setAdding(null)} />}</Show>
  </div>;
}

/** What a port can be wired to: every fitting port of the other components, the same type of data first. */
function ConnectList(p: { w: { node: string; port: number; out: boolean }; onNew: (l: Link) => void }): JSX.Element {
  const proj = () => unwrap(project), n = () => nodeById(p.w.node), port = createMemo(() => { const m = n(); if (!m) return null; const io = portsOf(m, proj()); return (p.w.out ? io.outputs : io.inputs)[p.w.port] ?? null; });
  const list = createMemo(() => {
    runTick(); void project.graph.wires.length; const me = port(), g = proj().graph; if (!me) return [];
    const out: { n: NodeData; i: number; name: string; type: string; sample: string; exact: boolean; far: number }[] = [], x0 = n()!.x;
    for (const m of project.graph.nodes) {
      if (m.id === p.w.node || (p.w.out ? wouldCycle(g, p.w.node, m.id) : wouldCycle(g, m.id, p.w.node))) continue;
      const io = portsOf(m, proj());
      (p.w.out ? io.inputs : io.outputs).forEach((q, i) => {
        const ok = p.w.out ? typesCompatible(me.type, q.type) : typesCompatible(q.type, me.type); if (!ok) return;
        if (g.wires.some(w => (p.w.out ? w.from === p.w.node && w.out === p.w.port && w.to === m.id && w.inp === i : w.from === m.id && w.out === i && w.to === p.w.node && w.inp === p.w.port))) return;
        const t = p.w.out ? null : engine.outputs(m.id)[i], s = t?.dataCount ? (t.dataCount > 1 ? `${t.dataCount} items` : formatValue(t.first())) : '';
        out.push({ n: m, i, name: q.name, type: q.type, sample: s.length > 26 ? s.slice(0, 25) + '…' : s, exact: q.type === me.type, far: Math.abs(m.x - x0) });
      });
    }
    return out.sort((a, b) => Number(b.exact) - Number(a.exact) || a.far - b.far);
  });
  const pick = (c: { n: NodeData; i: number }) => {
    const many = (p.w.out ? portsOf(c.n, proj()).inputs[c.i] : port())?.access === 'list';
    if (p.w.out ? connect(p.w.node, p.w.port, c.n.id, c.i, many) : connect(c.n.id, c.i, p.w.node, p.w.port, many)) setWiring(null);
  };
  const row = (c: ReturnType<typeof list>[number]) => <button class="ph-item" onClick={() => pick(c)}><Icon id={c.n.type} color={CATEGORY_COLORS[registry.get(c.n.type)?.category ?? '']} size={24} /><span class="ph-item-t">{nameOf(c.n)}<small><i class="ph-dot" style={{ background: TYPE_COLORS[c.type as 'number'] }} />{c.name}{c.sample ? `: ${c.sample}` : ''}</small></span></button>;
  return <Popup tall label="Connect" title={<span class="ph-two">Connect {port()?.name}<small>{p.w.out ? 'Output' : 'Input'} of {n() ? nameOf(n()!) : ''}</small></span>} onClose={() => setWiring(null)}>
    <button class="ph-item new" onClick={() => p.onNew({ node: p.w.node, port: p.w.port, out: p.w.out, type: port()!.type })}><UiIcon name="plus" size={24} /><span class="ph-item-t">A new component<small>{p.w.out ? 'Pick one that takes this data' : 'Pick one that gives this data'}</small></span><UiIcon name="next" size={16} /></button>
    <Show when={list().some(c => c.exact)}><h3 class="ph-h">Best match</h3><div class="ph-list"><For each={list().filter(c => c.exact)}>{row}</For></div></Show>
    <Show when={list().some(c => !c.exact)}><h3 class="ph-h">Also possible</h3><div class="ph-list"><For each={list().filter(c => !c.exact)}>{row}</For></div></Show>
    <Show when={!list().length}><p class="ph-none">No other component in this model {p.w.out ? 'takes' : 'gives'} this kind of data.</p></Show>
  </Popup>;
}

const COMMON = ['param.slider', 'vec.point', 'crv.line', 'crv.polyline', 'crv.divide', 'fe.material', 'fe.sec.i', 'fe.sec.tube', 'fe.beam', 'fe.truss', 'fe.support', 'fe.load.point', 'fe.load.line', 'fe.load.gravity', 'fe.assemble', 'fe.static', 'fe.view', 'fe.res.react', 'param.panel'];
function AddList(p: { link?: Link; onClose: () => void }): JSX.Element {
  const [q, setQ] = createSignal(''), [cat, setCat] = createSignal('Common');
  const found = createMemo<Found[]>(() => (q().trim() || p.link ? searchAll(q().trim(), p.link, 40) : []));
  const groups = createMemo(() => { if (cat() === 'Common') return [['', COMMON.map(id => registry.get(id)!).filter(Boolean)]] as [string, ComponentDef[]][]; const m = new Map<string, ComponentDef[]>(); for (const d of registry.all()) if (tabOf(d) === cat() && d.id !== 'cluster') { const g = groupOf(d.id), l = m.get(g); if (l) l.push(d); else m.set(g, [d]); } return [...m.entries()]; });
  /** Beside what it will be wired to, or beside the selected component, or in the middle of the view. */
  const spot = (d?: ComponentDef) => { const near = nodeById(p.link?.node ?? selection()[0] ?? ''), l = near && layouts().get(near.id); if (!near || !l) return canvasCenter(); const left = p.link && !p.link.out; let y = near.y; const x = left ? near.x - (d?.width ?? 150) - 60 : near.x + l.w + 60; while (project.graph.nodes.some(n => Math.abs(n.x - x) < 120 && Math.abs(n.y - y) < 60)) y += 70; return { x, y }; };
  const add = (f: Found) => {
    if (f.kind === 'template') { const at = freeSpot(); insertFragment(f.t.build().project.graph, at.x, at.y); setSelection([]); window.dispatchEvent(new CustomEvent('nodal:fit')); p.onClose(); return; }
    const at = spot(f.kind === 'component' ? f.d : undefined); let id: string;
    if (f.kind === 'quick') { const def = registry.get(f.type); id = addNode(f.type, at.x, at.y, { ...f.init, state: { ...JSON.parse(JSON.stringify(def?.state ?? {})), ...f.init.state } }); }
    else id = addNode(f.d.id, at.x, at.y);
    if (p.link) { const io = portsOf(nodeById(id)!, unwrap(project)), i = fittingPort(p.link.out ? io.inputs : io.outputs, p.link); if (i >= 0) { if (p.link.out) connect(p.link.node, p.link.port, id, i); else connect(id, i, p.link.node, p.link.port, true); } }
    p.onClose(); setSelection([id]);
  };
  const row = (d: ComponentDef) => <button class="ph-item" onClick={() => add({ kind: 'component', d })}><Icon id={d.id} nick={d.nick} color={CATEGORY_COLORS[d.category]} size={28} /><span class="ph-item-t">{d.name}<small>{first(d.desc)}</small></span></button>;
  return <Popup tall label="Add a component" title="Add a component" onClose={p.onClose} head={<div class="ph-search"><label><UiIcon name="search" size={20} /><input type="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck={false} placeholder="Name, or a number for a slider" aria-label="Search components" value={q()} onInput={e => setQ(e.currentTarget.value)} /></label></div>}>
    <Show when={!q().trim() && !p.link}><div class="ph-chips cats"><For each={['Common', 'Structure', ...COMPONENT_TABS.filter(c => c !== 'Structure')]}>{c => <button classList={{ on: cat() === c }} aria-pressed={cat() === c} onClick={() => setCat(c)}>{c}</button>}</For></div>
      <For each={groups()}>{([g, l]) => <><Show when={g}><h3 class="ph-h">{g}</h3></Show><div class="ph-list"><For each={l}>{row}</For></div></>}</For></Show>
    <Show when={q().trim() || p.link}><div class="ph-list"><For each={found()} fallback={<p class="ph-none">Nothing matches.</p>}>{f => (f.kind === 'component' ? row(f.d)
      : f.kind === 'quick' ? <button class="ph-item" onClick={() => add(f)}><Icon id={f.type} color={CATEGORY_COLORS.Params} size={28} /><span class="ph-item-t">{f.title}<small>{f.hint}</small></span></button>
      : <button class="ph-item" onClick={() => add(f)}><Thumb id={f.t.id} color="#d4504c" /><span class="ph-item-t">{f.t.title}<small>{f.t.summary}</small></span></button>)}</For></div></Show>
  </Popup>;
}
