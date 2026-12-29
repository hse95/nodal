/**
 * The first-run tour: a small steel building is put together step by step, solved and animated, then the assistant
 * builds a frame from one sentence, and a short guide explains how to use Claude with an API key.
 *
 * Every step shows the parts of one example (quick-frame), so the tour cannot drift from a model that is tested.
 */
import { relay } from '../ai/relay';
import { For, JSX, Show, createEffect, createMemo, createSignal, on, onCleanup } from 'solid-js';
import { EXAMPLES } from '../examples';
import type { ProjectFile } from '../core/types';
import { emptyProject } from '../core/graph';
import { project, mutate, openProject, setSide, setUi, ui } from './store';
import { askAssistant } from './assistantMode';
import { checkNano, correctForm, nanoProgress, nanoState, readForm } from '../ai/nano';
import { outside, readChange, readRequest } from '../ai/basic/reader';
import { busy, sendBasic, setDraft, shown } from '../ai/session';
import { loadKey } from '../ai/key';

interface Step { title: string; text: string; tip?: string; keys: string[]; spot?: string }
const STEPS: Step[] = [
  { title: 'Welcome to Nodal', text: 'You will put a small steel building together, solve it, watch it sway, and let the assistant build one for you. It takes about two minutes.', keys: [] },
  { title: 'Geometry from sliders', text: 'Frame Grid makes the lines of a building from a few numbers. Components are joined by wires, and data flows from left to right.', tip: 'Drag the Stories slider and watch the building grow.', keys: ['ns', 'h', 'grid'], spot: '[data-node="ex_ns"]' },
  { title: 'Columns and beams', text: 'A Beam component and a cross-section turn lines into steel members. All components are in the ribbon at the top: click one, or drag it onto the canvas.', tip: 'Rest the pointer on a column of the ribbon. It opens and shows the full names.', keys: ['sc', 'sb', 'col', 'beam'], spot: '.rb-body' },
  { title: 'Supports and loads', text: 'The columns are fixed at the ground. The floors carry a load on the beams, and the wind pushes on the columns.', tip: 'Drag the Floor load or the Wind slider.', keys: ['sup', 'q', 'neg', 'vq', 'lq', 'w', 'vw', 'lw'], spot: '[data-node="ex_q"]' },
  { title: 'Solve and see the forces', text: 'Assemble Model joins everything, Linear Static solves it in your browser, and Result View draws the bending moments. The panel adds up the vertical reactions: they balance the floor load.', tip: 'Change the diagram in the bar above the 3D view, or click a member to read its forces.', keys: ['model', 'static', 'view', 'react', 'xyz', 'sum'], spot: '.v-results' },
  { title: 'Watch it move', text: 'Modal Analysis finds how the building likes to sway. This is its first mode, much enlarged, with its period in the notes.', tip: 'Press the play button to stop or start the motion, and add stories: a taller building sways more slowly.', keys: ['mat', 'modal', 'sway'], spot: '.v-results button[aria-label="Animate"]' },
  { title: 'Let the assistant build one', text: '', keys: [], spot: '.side' },
  { title: 'For harder and more reliable work: Claude', text: 'Gemini Nano is small. It handles simple 2D beams, trusses and frames, and it can misread a request. Claude builds almost anything in Nodal, reads sketches and photos better, and checks its own model.', keys: [], spot: '.as-settings' },
  { title: 'That is the tour', text: 'Open a finished model to see what else Nodal does, or start with your own. The tour is always in the Help menu.', keys: [] },
];
const AI = 6, KEY = 7, LAST = STEPS.length - 1;
const ASK = 'Two-bay, two-story frame, 6 m bays, 3.5 m stories, 20 kN/m on the beams.';
const NEXT = [['five-story', 'Five-story building in an earthquake'], ['damper-frame', 'Frame with dampers'], ['hl93-girder', 'Bridge under a truck'], ['corbel-solid', 'Solid concrete corbel']];

/** The example with only the parts of the steps so far. */
function partial(step: number): ProjectFile {
  const ex = EXAMPLES.find(e => e.id === 'quick-frame')!.build().project, keep = new Set(STEPS.slice(0, step + 1).flatMap(s => s.keys).map(k => 'ex_' + k));
  const nodes = ex.graph.nodes.filter(n => keep.has(n.id));
  // One Result View draws at a time: the moments first, then the motion.
  for (const n of nodes) { if (n.id === 'ex_view') n.preview = step < 5; if (n.id === 'ex_sway') n.preview = step >= 5; }
  return { ...ex, name: 'My first building', graph: { nodes, wires: ex.graph.wires.filter(w => keep.has(w.from) && keep.has(w.to)), groups: [] } };
}
export function startTour(): void { setUi({ tour: 0, dialog: null }); openProject({ ...emptyProject('My first building') }); }
export function endTour(): void { try { localStorage.setItem('nodal.tourDone', '1'); } catch { /* storage unavailable */ } setUi('tour', -1); askAssistant(null); }

export function Tour(p: { open: (id: string) => void }): JSX.Element {
  const step = () => ui.tour, s = () => STEPS[Math.max(0, step())];
  const [rect, setRect] = createSignal<null | { x: number; y: number; w: number; h: number }>(null);
  const [fresh, setFresh] = createSignal('');                       // style rules that let the new components appear one after the other
  let timers: number[] = [];
  const clear = () => { timers.forEach(clearTimeout); timers = []; };
  onCleanup(clear);
  const go = (to: number) => {
    clear();
    const from = step(); setUi('tour', to);
    if (to >= 1 && to < AI && to !== from) {
      openProject(partial(to));
      if (to > from) setFresh(STEPS[to].keys.map((k, i) => `.node[data-node="ex_${k}"]{animation:tour-pop .4s ${(0.15 + i * 0.11).toFixed(2)}s both cubic-bezier(.2,1.3,.4,1)}`).join('')); else setFresh('');
      // The first step moves its own slider once, so that it is clear what a slider does.
      if (to === 1 && to > from && !matchMedia('(prefers-reduced-motion: reduce)').matches) [1, 2, 3].forEach((n, i) => timers.push(window.setTimeout(() => { if (ui.tour === 1) mutate(q => { const x = q.graph.nodes.find(z => z.id === 'ex_ns'); if (x) x.state.value = n; }); }, 700 + 520 * i)));
      // Show the components of this step, above the card.
      timers.push(window.setTimeout(() => window.dispatchEvent(new CustomEvent('nodal:fit', { detail: { all: true, ids: STEPS[to].keys.map(k => 'ex_' + k), below: 250 } })), 60));
      if (from >= AI) setSide('inspector');
    }
    if (to === AI) { if (from < AI) openProject({ ...emptyProject('Built by the assistant') }); setSide('assistant'); askAssistant({ engine: 'nano', settings: false }); void checkNano(); if (!busy()) setDraft(ASK); }
    if (to === KEY) { setSide('assistant'); askAssistant({ engine: relay() ? 'connect' : 'claude', settings: true }); }
  };
  // Follow the highlighted part of the window: it may move, open or appear a little later.
  createEffect(on(step, () => {
    const find = () => { const el = s().spot ? document.querySelector<HTMLElement>(s().spot!) : null, r = el?.getBoundingClientRect(); setRect(r && r.width > 0 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null); };
    find(); const t = window.setInterval(find, 120); onCleanup(() => clearInterval(t));
  }));
  const built = createMemo(() => step() === AI && shown.some(m => m.built)), nano = () => nanoState() === 'available';
  const ask = () => { setDraft(ASK); void (nano() ? sendBasic((t, imgs, sig) => readForm(t, imgs, sig), (f, t, sig) => correctForm(f, t, sig)) : sendBasic(async t => readRequest(t), async (f, t) => readChange(f, t), { reading: 'Reading the request…', changing: 'Changing the model…', outside })); };
  const leave = () => { const empty = !project.graph.nodes.length; clear(); endTour(); if (empty) p.open('quick-frame'); };

  return <>
    <Show when={fresh()}><style>{fresh()}</style></Show>
    <Show when={rect()}>{r => <div class="tour-spot" style={{ left: r().x - 5 + 'px', top: r().y - 5 + 'px', width: r().w + 10 + 'px', height: r().h + 10 + 'px' }} aria-hidden="true" />}</Show>
    <div class="tour" role="dialog" aria-label="Tour">
      <div class="tour-dots" aria-label={`Step ${step() + 1} of ${STEPS.length}`}><For each={STEPS}>{(_, i) => <i classList={{ on: i() === step(), done: i() < step() }} />}</For></div>
      <h3>{s().title}</h3>
      <Show when={s().text}><p>{s().text}</p></Show>
      <Show when={step() === AI}>
        <p>Describe a structure in a sentence and the assistant builds it from ordinary components, which you can then change. This step uses <b>Gemini Nano</b>, Google's small model inside desktop Chrome: free, no key, and nothing leaves your computer.</p>
        <Show when={nanoState() === 'downloadable'}><p>Chrome has to download it once, about 4 GB. To get it, click <b>Download Gemini Nano</b> in the panel on the right. You can also see the example first without it.</p></Show>
        <Show when={nanoState() === 'downloading'}><p>Chrome is downloading it: {Math.round(nanoProgress() * 100)}%. You can go on with the tour in the meantime.</p></Show>
        <Show when={nanoState() === 'unsupported' || nanoState() === 'unavailable' || nanoState() === 'error'}><p>This browser does not have it. It needs a recent desktop Chrome and a computer with enough memory. You can still see the example.</p></Show>
        <p class="tour-ask">“{ASK}”</p>
        <Show when={!built()} fallback={<p class="tour-tip"><b>Your frame is on the canvas.</b> The table in the panel shows what was read and what was assumed. Type a change below it, such as “three stories”.</p>}>
          <button class="primary" disabled={busy() || nanoState() === 'checking'} onClick={ask}>{busy() ? 'Building…' : nano() ? 'Send this to Gemini Nano' : 'Show the example without AI'}</button>
          <Show when={!nano() && nanoState() !== 'checking'}><p class="muted">Simple rules in Nodal read this sentence, not an AI model.</p></Show>
        </Show>
      </Show>
      <Show when={step() === KEY && relay()}>
        <p><b>Connect to Claude</b> is the easy way. It is free with any Claude account, also without a paid plan, and needs no key. Click <b>Connect to Claude</b> in the panel on the right, then <b>Add</b> and <b>Connect</b> in Claude and <b>Allow</b> in Nodal. From then on you ask Claude, and it builds here.</p>
        <p>To have the chat inside Nodal instead, choose <b>Claude with an API key</b> there. Anthropic then bills you for what you use.</p>
      </Show>
      <Show when={step() === KEY && !relay()}>
        <p>It needs an API key from Anthropic, and Anthropic bills you for what you use.</p>
        <ol class="tour-list">
          <li>Sign in or make an account in the <a href="https://platform.claude.com/" target="_blank" rel="noopener noreferrer">Claude Console</a>. This is separate from a Claude chat subscription.</li>
          <li>Open <b>Billing</b> there and add a small credit. Requests fail without it.</li>
          <li>Open <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener noreferrer">API keys</a>, click <b>Create key</b>, and copy it. It is shown only once.</li>
          <li>Paste it into <b>Anthropic API key</b> in the panel on the right.</li>
        </ol>
        <p class="tour-tip"><Show when={loadKey().key} fallback={<>Your key stays in this browser. It goes only to Anthropic. Treat it like a password.</>}><b>A key is already saved here.</b> You can use Claude right away.</Show></p>
      </Show>
      <Show when={step() === LAST}><div class="tour-next"><For each={NEXT}>{([id, name]) => <button onClick={() => { endTour(); p.open(id); }}>{name}</button>}</For></div></Show>
      <Show when={s().tip}><p class="tour-tip"><b>Try it:</b> {s().tip}</p></Show>
      <div class="row"><button class="link" onClick={leave}>{step() === LAST ? 'Close' : 'Skip the tour'}</button><span class="grow" />
        <Show when={step() > 0}><button onClick={() => go(step() - 1)}>Back</button></Show>
        <Show when={step() < LAST} fallback={<button class="primary" onClick={leave}>Start modeling</button>}><button classList={{ primary: step() !== AI || built() }} onClick={() => go(step() + 1)}>{step() === 0 ? 'Start' : 'Next'}</button></Show></div>
    </div>
  </>;
}
