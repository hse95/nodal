/** The 3D view with the project's inputs and results in a sheet under it (beside it when the phone is turned). */
import { createEffect, createMemo, createSignal, For, JSX, on, onCleanup, onMount, Show } from 'solid-js';
import { engine, openTick, project, runTick, setUi, ui, setSelection } from '../store';
import { DIAGRAMS, resultControls, viewInfo, viewPad, viewportApi, viewShown, ViewName, Viewport } from '../Viewport';
import { ChartBody, PanelBody } from '../Canvas';
import { Inspector } from '../Inspector';
import { registry } from '../store';
import { contourNames } from '../scene';
import { UiIcon, UiName } from '../UiIcon';
import { setTab } from '../phoneMode';
import { Detent, Popup, restHeights, Sheet } from './Sheet';
import { CaseNumbers, InputRow, isInput } from './values';
import { canRevise, revise } from '../quick';
import type { FEResult } from '../../fe/system';

export function ModelTab(p: { turned: boolean }): JSX.Element {
  const [at, setAt] = createSignal<Detent>('half'), [pane, setPane] = createSignal<'inputs' | 'results'>('inputs'), [h, setH] = createSignal(restHeights(700).half);
  createEffect(on(openTick, () => { setPane('inputs'); if (at() === 'full') setAt('half'); }, { defer: true }));
  const show = (x: 'inputs' | 'results') => { setPane(x); if (at() === 'low') { setAt('half'); } };
  /** The picture ends where the sheet begins; a full sheet covers it without squeezing it. */
  const below = () => (p.turned ? 0 : Math.min(h(), restHeights(viewBox?.parentElement?.clientHeight ?? 700).half) - 14);
  let viewBox: HTMLDivElement | undefined, caption!: HTMLDivElement;
  const lines = createMemo(() => viewInfo().map(l => l.replace(/ \([^()]*\)$/, '')));
  const measure = () => { const cap = caption?.offsetHeight ?? 24; viewBox?.style.setProperty('--cap', cap + 'px'); viewPad.top = 54; viewPad.bottom = cap + (p.turned ? 10 : 24); };
  createEffect(() => { lines(); void p.turned; queueMicrotask(measure); });
  onMount(() => { const ro = new ResizeObserver(measure); ro.observe(caption); onCleanup(() => ro.disconnect()); });
  const head = <div class="ph-seg" role="tablist"><button role="tab" aria-selected={pane() === 'inputs'} classList={{ on: pane() === 'inputs' }} onClick={() => show('inputs')}>Inputs</button><button role="tab" aria-selected={pane() === 'results'} classList={{ on: pane() === 'results' }} onClick={() => show('results')}>Results</button></div>;
  const body = <Show when={pane() === 'inputs'} fallback={<Results />}><Inputs /></Show>;
  return <div class="ph-model" classList={{ turned: p.turned }}>
    <div class="ph-view" ref={viewBox} style={{ bottom: below() + 'px' }}>
      <Viewport />
      <div class="ph-views"><div class="ph-seg small" role="group" aria-label="Direction of view"><For each={['perspective', 'top', 'front', 'right'] as ViewName[]}>{n => <button classList={{ on: viewShown() === n }} aria-pressed={viewShown() === n} onClick={() => viewportApi.setView?.(n)}>{n === 'perspective' ? '3D' : n[0].toUpperCase() + n.slice(1)}</button>}</For></div>
        <button class="ph-round" aria-label="Fit the model to the view" onClick={() => viewportApi.fit?.()}><UiIcon name="fit" size={22} /></button></div>
      <div class="ph-caption" ref={caption} aria-live="off"><For each={lines()}>{l => <div>{l}</div>}</For></div>
    </div>
    <Show when={!p.turned} fallback={<section class="ph-side" aria-label="Inputs and results"><div class="ph-sheet-head">{head}</div><div class="ph-sheet-body">{body}</div></section>}>
      <Sheet at={at()} onAt={setAt} onHeight={setH} label="Inputs and results" head={head}>{body}</Sheet></Show>
    <Show when={ui.pick}><Popup over title={`${ui.pick!.kind === 'node' ? 'Node' : ui.pick!.kind === 'beam' ? 'Member' : 'Shell element'} ${ui.pick!.index + 1}`} label="Picked in the 3D view" onClose={() => setUi('pick', null)}><div class="ph-old"><Inspector /></div></Popup></Show>
  </div>;
}

function Inputs(): JSX.Element {
  const rows = createMemo(() => project.graph.nodes.filter(isInput).slice().sort((a, b) => (Math.abs(a.x - b.x) < 40 ? a.y - b.y : a.x - b.x)));
  return <div class="ph-inputs">
    <Show when={project.graph.nodes.length} fallback={<div class="ph-empty"><p>This project is empty.</p><button class="ph-btn primary" onClick={() => setTab('new')}>Start a model</button></div>}>
      <For each={rows()} fallback={<Show when={!canRevise()}><div class="ph-empty"><p>This model has no sliders. Its values are in the components: open Graph and tap one.</p><button class="ph-btn" onClick={() => setTab('graph')}>Open Graph</button></div></Show>}>{n => <InputRow n={n} />}</For>
      <Show when={canRevise()}><button class="ph-btn" onClick={() => void revise()}><UiIcon name="edit" size={20} />Change sizes, supports and loads</button></Show>
    </Show></div>;
}

const SHOW: [string, UiName, string][] = [['deformed', 'deformed', 'Deformed'], ['loads', 'loads', 'Loads'], ['reactions', 'reactions', 'Reactions'], ['values', 'values', 'Values'], ['sections', 'sections', 'Sections'], ['nodes', 'nodes', 'Node numbers'], ['animate', 'play', 'Animate']];
function Results(): JSX.Element {
  const { views, active, res, loose, set, addView } = resultControls();
  const ci = () => Math.min(active()?.state.caseIndex ?? 0, Math.max(0, (res()?.cases.length ?? 1) - 1));
  const stepped = (r: FEResult) => r.kind === 'history' || r.kind === 'pushover' || r.kind === 'staged';
  /** Panels and charts that the model fills are its own readouts. */
  const readouts = createMemo(() => { runTick(); return project.graph.nodes.filter(n => (registry.get(n.type)?.widget === 'panel' && project.graph.wires.some(w => w.to === n.id)) || (registry.get(n.type)?.widget === 'chart' && engine.outputs(n.id)[0]?.dataCount)); });
  const failed = createMemo(() => { runTick(); return project.graph.nodes.map(n => ({ n, s: engine.status(n.id) })).filter(x => x.s.state === 'error').slice(0, 5); });
  return <div class="ph-results">
    <For each={failed()}>{x => <button class="ph-problem" onClick={() => { setTab('graph'); setSelection([x.n.id]); }}><b>{x.n.label ?? registry.get(x.n.type)?.name}</b><span>{x.s.messages[0]}</span></button>}</For>
    <Show when={!active() && loose()}><button class="ph-btn primary" onClick={addView}>Show diagrams and results</button></Show>
    <Show when={active() && res()} fallback={<Show when={!loose() && !readouts().length}><div class="ph-empty"><p>No results yet. A model needs supports, a load and an analysis.</p></div></Show>}>{r => <>
      <Show when={views().length > 1}><label class="ph-row line"><span>Result view</span><select value={active()!.id} onChange={e => setSelection([e.currentTarget.value])}><For each={views()}>{n => <option value={n.id}>{n.label ?? 'Result View'}</option>}</For></select></label></Show>
      <Show when={stepped(r())}><div class="ph-row slider"><div class="ph-row-top"><label>{r().kind === 'history' ? 'Time' : r().kind === 'staged' ? 'Stage' : 'Pushover step'}</label><b>{r().kind === 'history' || r().kind === 'staged' ? r().cases[ci()]?.name : `${ci()} of ${r().cases.length - 1}`}</b></div>
        <input type="range" min="0" max={r().cases.length - 1} step="1" value={ci()} aria-label={r().kind === 'history' ? 'Time history frame' : r().kind === 'staged' ? 'Construction stage' : 'Pushover step'} style={{ '--p': (r().cases.length > 1 ? ci() / (r().cases.length - 1) * 100 : 0) + '%' }} onInput={e => set('caseIndex', Number(e.currentTarget.value))} /></div></Show>
      <Show when={r().modes.length}><label class="ph-row line"><span>Mode</span><select value={active()!.state.mode} aria-label="Mode" onChange={e => set('mode', Number(e.currentTarget.value))}><For each={r().modes}>{(m, i) => <option value={i()}>{m.label}</option>}</For></select></label></Show>
      <Show when={!r().modes.length && !stepped(r()) && r().cases.length > 1}><label class="ph-row line"><span>Load case</span><select value={active()!.state.caseIndex} aria-label="Load case" onChange={e => set('caseIndex', Number(e.currentTarget.value))}><For each={r().cases}>{(c, i) => <option value={i()} selected={i() === active()!.state.caseIndex}>{c.name}</option>}</For></select></label></Show>
      <Show when={r().model.beams.length && !r().modes.length}><div class="ph-group"><h3>Diagram</h3><div class="ph-chips" ref={el => queueMicrotask(() => { const on = el.querySelector<HTMLElement>('.on'); if (on) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2; })}><For each={DIAGRAMS}>{([k, name]) => <button classList={{ on: active()!.state.diagram === k }} aria-pressed={active()!.state.diagram === k} onClick={() => set('diagram', k)}>{k === 'none' ? 'None' : name}</button>}</For></div></div></Show>
      <Show when={r().model.shells.length || r().model.solids?.length}><label class="ph-row line"><span>Colors</span><select value={active()!.state.contour} aria-label="Shell contour" onChange={e => set('contour', e.currentTarget.value)}><option value="none">Nothing</option><For each={contourNames(r().model, r())}>{([k, name]) => <option value={k} selected={active()!.state.contour === k}>{name}</option>}</For></select></label></Show>
      <div class="ph-group"><h3>Show</h3><div class="ph-chips wrap"><For each={SHOW}>{([k, icon, name]) => <button classList={{ on: !!active()!.state[k] }} aria-pressed={!!active()!.state[k]} onClick={() => set(k, !active()!.state[k])}><UiIcon name={k === 'animate' && active()!.state[k] ? 'pause' : icon} size={18} />{name}</button>}</For></div></div>
      <Show when={!r().modes.length}><CaseNumbers r={r()} ci={ci()} /></Show>
      <Show when={r().modes.length}><div class="ph-card"><h3>Modes</h3><table class="ph-table"><tbody><For each={r().modes.slice(0, 12)}>{(m, i) => <tr classList={{ on: active()!.state.mode === i() }} onClick={() => set('mode', i())}><td class="left">{m.label}</td></tr>}</For></tbody></table></div></Show>
    </>}</Show>
    <For each={readouts()}>{n => <div class="ph-card readout"><h3>{n.label ?? registry.get(n.type)?.name}</h3><Show when={registry.get(n.type)?.widget === 'panel'} fallback={<div class="ph-chart"><ChartBody n={n} top={0} /></div>}><PanelBody n={n} /></Show></div>}</For>
  </div>;
}
