/**
 * The first-run tour: a small steel building is put together step by step, solved and animated, then the assistant
 * builds one from a sentence. The visitor chooses which AI does it, and the tour then goes through the setup of that
 * one, click by click, and notices by itself when a step is done.
 *
 * Every step shows the parts of one example (quick-frame), so the tour cannot drift from a model that is tested.
 */
import { relay } from '../ai/relay';
import { For, JSX, Show, createEffect, createMemo, createSignal, on, onCleanup } from 'solid-js';
import { EXAMPLES } from '../examples';
import type { ProjectFile } from '../core/types';
import { emptyProject } from '../core/graph';
import { aside, bringBack, mutate, openProject, project, putAside, setSide, setUi, toast, ui, undo } from './store';
import { askAssistant } from './assistantMode';
import { checkNano, correctForm, nanoProgress, nanoState, readForm } from '../ai/nano';
import { outside, readChange, readRequest } from '../ai/basic/reader';
import { busy, sendBasic, setDraft, shown } from '../ai/session';
import { loadKey } from '../ai/key';
import { claudeLink, readLink } from '../ai/relay';
import { work } from '../ai/connect';
import { Beside, connected, copyText } from './ConnectPanel';

type Way = 'connect' | 'claude' | 'nano';
type Id = 'welcome' | 'grid' | 'members' | 'loads' | 'solve' | 'move' | 'choose' | 'setup' | 'beside' | 'try' | 'end';
interface Step { id: Id; title: string; text: string; tip?: string; keys: string[]; spot?: string }
const STEPS: Step[] = [
  { id: 'welcome', title: 'Welcome to Nodal', text: '', keys: [] },
  { id: 'grid', title: 'Geometry from sliders', text: 'Each box on the canvas is a component. It takes values in on its left side and gives results out on its right side, and wires carry them from one to the next. Here, two sliders set the numbers and Frame Grid makes the lines of a building from them.', tip: 'Drag the Stories slider and watch the building grow.', keys: ['ns', 'h', 'grid'], spot: '[data-node="ex_ns"]' },
  { id: 'members', title: 'Columns and beams', text: 'A Beam component and a cross-section turn lines into steel members. All components are in the ribbon at the top: click one, or drag it onto the canvas.', tip: 'Rest the pointer on a group of the ribbon. A panel below it shows the full names.', keys: ['sc', 'sb', 'col', 'beam'], spot: '.rb-body' },
  { id: 'loads', title: 'Supports and loads', text: 'The columns are fixed at the ground. The floors carry a load on the beams, and the wind pushes on the columns.', tip: 'Drag the Floor load or the Wind slider.', keys: ['sup', 'q', 'neg', 'vq', 'lq', 'w', 'vw', 'lw'], spot: '[data-node="ex_q"]' },
  { id: 'solve', title: 'Solve and see the forces', text: 'Assemble Model joins everything, Linear Static solves it in your browser, and Result View draws the bending moments. There is no button to press: every change is solved again at once. The panel adds up the vertical reactions: they balance the floor load.', tip: 'Change the diagram in the bar above the 3D view, or click a member to read its forces.', keys: ['model', 'static', 'view', 'react', 'xyz', 'sum'], spot: '.v-results' },
  { id: 'move', title: 'Watch it move', text: 'Modal Analysis finds how the building likes to sway. This is its first mode, much enlarged, with its period in the notes.', tip: 'Press the play button to stop or start the motion, and add stories: a taller building sways more slowly.', keys: ['mat', 'modal', 'sway'], spot: '.v-results button[aria-label="Animate"]' },
  { id: 'choose', title: 'Let an AI build for you', text: 'You can also describe a structure in a sentence, and an AI puts the components together for you. Choose how. You can change it later in the AI Assistant.', keys: [] },
  { id: 'setup', title: '', text: '', keys: [], spot: '.as-settings' },
  { id: 'beside', title: 'Put Claude beside Nodal', text: 'You talk to Claude on its side and watch the model grow on the other. Choose how to place it:', keys: [] },
  { id: 'try', title: 'Ask for your first model', text: '', keys: [] },
  { id: 'end', title: 'That is the tour', text: '', keys: [] },
];
const at = (id: Id) => STEPS.findIndex(s => s.id === id);
const AI = at('choose'), LAST = at('end');
const ASK = 'Two-bay, two-story frame, 6 m bays, 3.5 m stories, 20 kN/m on the beams.';
const WAYS: { id: Way; name: string; badge?: string; text: string; show: () => boolean }[] = [
  { id: 'connect', name: 'Connect to Claude', badge: 'Recommended', text: 'Free with any Claude account. You ask in Claude, and it builds here. Handles almost anything, also sketches and photos.', show: () => !!relay() },
  { id: 'claude', name: 'Claude with an API key', text: 'The same Claude, with the chat inside Nodal. Anthropic bills you for what you use.', show: () => true },
  { id: 'nano', name: 'Gemini Nano', text: 'Free and private: it runs in Chrome on your computer. Only simple 2D beams, trusses and frames, and it can misread a request.', show: () => true },
];
const SETUP: Record<Way, string> = { connect: 'Connect Claude in three clicks', claude: 'Get your API key', nano: 'Get Gemini Nano ready' };
const NEXT = [['five-story', 'Five-story building in an earthquake'], ['damper-frame', 'Frame with dampers'], ['hl93-girder', 'Bridge under a truck'], ['corbel-solid', 'Solid concrete corbel']];

/** The example with only the parts of the steps so far. */
function partial(step: number): ProjectFile {
  const ex = EXAMPLES.find(e => e.id === 'quick-frame')!.build().project, keep = new Set(STEPS.slice(0, step + 1).flatMap(s => s.keys).map(k => 'ex_' + k));
  const nodes = ex.graph.nodes.filter(n => keep.has(n.id));
  // One Result View draws at a time: the moments first, then the motion.
  for (const n of nodes) { if (n.id === 'ex_view') n.preview = step < at('move'); if (n.id === 'ex_sway') n.preview = step >= at('move'); }
  return { ...ex, name: 'My first building', graph: { nodes, wires: ex.graph.wires.filter(w => keep.has(w.from) && keep.has(w.to)), groups: [] } };
}
export function startTour(): void { putAside(); setUi({ tour: 0, dialog: null }); openProject({ ...emptyProject('My first building') }); }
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
    if (to >= AI && from < AI) openProject({ ...emptyProject('Built by an AI') });
    if (to >= AI) show(to);
  };
  // ---- the AI part ----
  const [way, setWay] = createSignal<Way>(relay() ? 'connect' : 'nano'), [clicked, setClicked] = createSignal(false);
  /** The panel at the side shows what the card talks about. While Claude is being connected the card has it all, so the panel says nothing. */
  function show(to: number) {
    setSide(way() === 'connect' && to < at('try') ? 'inspector' : 'assistant'); askAssistant({ engine: way(), settings: STEPS[to].id === 'setup' || (STEPS[to].id === 'choose' && way() !== 'connect') });
    if (way() === 'nano') void checkNano();
    if (STEPS[to].id === 'try' && way() !== 'connect' && !busy()) setDraft(ASK);
  }
  const choose = (w: Way) => { setWay(w); try { localStorage.setItem('nodal.ai.engine', w); } catch { /* storage unavailable */ } show(step()); };
  /** The steps of this visitor: only a connected Claude has a place beside Nodal. */
  const path = createMemo(() => STEPS.map((_, i) => i).filter(i => STEPS[i].id !== 'beside' || way() === 'connect'));
  const move = (by: 1 | -1) => go(path()[path().indexOf(step()) + by]);
  const is = (id: Id, w?: Way) => s()?.id === id && (!w || way() === w);
  const allowed = () => connected() || (clicked() && !!readLink()?.on), key = () => { void draftTick(); return !!loadKey().key; };
  const [draftTick, setDraftTick] = createSignal(0);              // the key and the link live in storage, so look now and then
  onCleanup((t => () => clearInterval(t))(window.setInterval(() => setDraftTick(n => n + 1), 700)));
  const byClaude = createMemo(() => { const w = [...work].reverse().find(x => x.actions.some(a => a.ok) && !x.undone); return w ? (w.busy ? 'busy' : 'done') : ''; });
  // Follow the highlighted part of the window: it may move, open or appear a little later.
  createEffect(on(step, () => {
    const find = () => { const el = s().spot && !(is('setup', 'connect')) ? document.querySelector<HTMLElement>(s().spot!) : null, r = el?.getBoundingClientRect(); setRect(r && r.width > 0 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null); };
    find(); const t = window.setInterval(find, 120); onCleanup(() => clearInterval(t));
  }));
  const built = createMemo(() => shown.some(m => m.built)), nano = () => nanoState() === 'available';
  const ask = () => { setDraft(ASK); void (nano() ? sendBasic((t, imgs, sig) => readForm(t, imgs, sig), (f, t, sig) => correctForm(f, t, sig)) : sendBasic(async t => readRequest(t), async (f, t) => readChange(f, t), { reading: 'Reading the request…', changing: 'Changing the model…', outside })); };
  /** Whether the thing to do in this step is done; the button to go on says so. */
  const ready = () => is('setup') ? (way() === 'connect' ? connected() : way() === 'claude' ? key() : nano()) : is('try') ? (way() === 'connect' ? !!byClaude() : way() === 'claude' ? project.graph.nodes.length > 0 : built()) : true;
  const leave = () => { const empty = !project.graph.nodes.length; clear(); endTour(); if (bringBack()) toast('Your model is back.', 9000, empty ? undefined : { label: 'Show the tour\'s model', run: () => { toast(''); undo(); } }); else if (empty) p.open('quick-frame'); };

  return <>
    <Show when={fresh()}><style>{fresh()}</style></Show>
    <Show when={rect()}>{r => <div class="tour-spot" style={{ left: r().x - 5 + 'px', top: r().y - 5 + 'px', width: r().w + 10 + 'px', height: r().h + 10 + 'px' }} aria-hidden="true" />}</Show>
    <div class="tour" role="dialog" aria-label="Tour">
      <div class="tour-dots" aria-label={`Step ${path().indexOf(step()) + 1} of ${path().length}`}><For each={path()}>{i => <i classList={{ on: i === step(), done: i < step() }} />}</For></div>
      <h3>{is('setup') ? SETUP[way()] : s().title}</h3>
      <Show when={s().text}><p>{s().text}</p></Show>
      <Show when={is('welcome')}>
        <p>Nodal builds structures from parts that you join together, solves them, and shows how they carry their loads.</p>
        <ul class="tour-list"><li><b>Left: the canvas.</b> You put the parts together here.</li><li><b>Middle: the 3D view.</b> The structure and its results appear here.</li><li><b>Right: the side panel.</b> The settings of a part, and the AI Assistant.</li></ul>
        <p>This tour builds a small steel building with you, then helps you set up an AI that builds for you. You need no experience, and nothing you do here can break anything. About three minutes.{aside() ? ' Your open model is kept and comes back at the end.' : ''}</p>
      </Show>

      <Show when={is('choose')}><div class="tour-ways" role="radiogroup" aria-label="Which AI"><For each={WAYS.filter(w => w.show())}>{w => <button role="radio" data-way={w.id} aria-checked={way() === w.id} classList={{ on: way() === w.id }} onClick={() => choose(w.id)}><b>{w.name}<Show when={w.badge}><em>{w.badge}</em></Show></b><span>{w.text}</span></button>}</For></div></Show>

      <Show when={is('setup', 'connect')}>
        <p>You do this once. You need a Claude account; a free one is enough. <a href="https://claude.ai/login" target="_blank" rel="noopener">Make one</a> first if you have none.</p>
        <ol class="tour-do">
          <li classList={{ done: clicked() || allowed() }}><p>Click this button. Claude opens in a new tab with a form that is already filled in.</p><a class="tour-go" href={claudeLink()} target="_blank" rel="noopener" onClick={() => setClicked(true)}>Connect to Claude</a></li>
          <li classList={{ done: allowed() }}><p>In that tab, click <b>Add</b>. If Claude shows <b>Continue</b>, click that first. Then click <b>Connect</b>.</p></li>
          <li classList={{ done: allowed() }}><p>A Nodal page asks for your permission. Click <b>Allow</b>, then come back to this tab.</p></li>
        </ol>
        <Show when={connected()} fallback={<p class="tour-wait" role="status"><i />{allowed() ? 'Allowed. Waiting for Claude to finish…' : clicked() ? 'Waiting for you to click Allow. This card notices it by itself.' : 'Not connected yet.'}</p>}><p class="tour-tip" role="status"><b>Claude is connected.</b> Click Next.</p></Show>
        <details><summary>Something else happens</summary><ul class="tour-list"><li><b>Claude opens without a form:</b> click <b>Add</b> and then <b>Add custom connector</b> there, and paste this address: <button class="link" onClick={() => void copyText(relay() + '/mcp', 'Address copied.')}>copy the address</button></li><li><b>Claude does not let you add it:</b> a free account can have one connector of this kind, so remove another one first. In an account of a company or school, an owner has to add Nodal.</li></ul></details>
      </Show>

      <Show when={is('setup', 'claude')}>
        <p>An API key is a password that lets Nodal use Claude on your account at Anthropic. You pay Anthropic for what you use.</p>
        <ol class="tour-list">
          <li>Sign in or make an account in the <a href="https://platform.claude.com/" target="_blank" rel="noopener noreferrer">Claude Console</a>. This is separate from a Claude chat subscription.</li>
          <li>Open <b>Billing</b> there and add a small credit. Requests fail without it.</li>
          <li>Open <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener noreferrer">API keys</a>, click <b>Create key</b>, and copy it. It is shown only once.</li>
          <li>Paste it into <b>Anthropic API key</b> in the panel on the right.</li>
        </ol>
        <p class="tour-tip"><Show when={key()} fallback={<>Your key stays in this browser. It goes only to Anthropic. Treat it like a password.</>}><b>A key is saved here.</b> Click Next.</Show></p>
      </Show>

      <Show when={is('setup', 'nano')}>
        <p>Gemini Nano is Google's small model inside desktop Chrome. It needs no account and no key, and nothing leaves your computer.</p>
        <Show when={nanoState() === 'checking'}><p class="tour-wait"><i />Looking for it in this browser…</p></Show>
        <Show when={nanoState() === 'available'}><p class="tour-tip"><b>It is ready.</b> Click Next.</p></Show>
        <Show when={nanoState() === 'downloadable'}><p>Chrome has to download it once, about 4 GB. Click <b>Download Gemini Nano</b> in the panel on the right.</p></Show>
        <Show when={nanoState() === 'downloading'}><p class="tour-wait" role="status"><i />Chrome is downloading it: {Math.round(nanoProgress() * 100)}%. You can go on with the tour in the meantime.</p></Show>
        <Show when={nanoState() === 'unsupported' || nanoState() === 'unavailable' || nanoState() === 'error'}><p>This browser does not have it. It needs a recent desktop Chrome and a computer with enough memory. Click <b>Back</b> to choose another way, or go on and see an example without AI.</p></Show>
      </Show>

      <Show when={is('beside')}><Beside /></Show>

      <Show when={is('try')}>
        <p class="tour-ask">“{way() === 'connect' ? 'In Nodal, build a ' + ASK[0].toLowerCase() + ASK.slice(1) : ASK}”</p>
      </Show>
      <Show when={is('try', 'connect')}>
        <ol class="tour-do">
          <li><p>Copy the sentence.</p><button onClick={() => void copyText('In Nodal, build a ' + ASK[0].toLowerCase() + ASK.slice(1), 'Copied. Paste it into Claude.')}>Copy</button></li>
          <li classList={{ done: !!byClaude() }}><p>Paste it into <a href="https://claude.ai/new" target="_blank" rel="noopener">Claude</a> and send it. When Claude asks whether it may use Nodal, choose <b>Always allow</b>, or it will ask for each step.</p></li>
          <li classList={{ done: byClaude() === 'done' }}><p>Watch the parts appear here. Keep this tab open.</p></li>
        </ol>
        <Show when={byClaude()} fallback={<p class="tour-wait" role="status"><i />{connected() ? 'Waiting for Claude…' : 'Claude is not connected yet. Click Back to connect it.'}</p>}>
          <p class="tour-tip" role="status">{byClaude() === 'busy' ? <><b>Claude is building.</b> The panel on the right lists every step.</> : <><b>Claude built your frame.</b> The panel on the right lists what it did and can undo it. Ask for a change next, such as “make it three stories”.</>}</p>
        </Show>
      </Show>
      <Show when={is('try', 'claude')}>
        <p>The sentence is already in the box at the bottom right. Click <b>Send</b> there and watch the parts appear. {key() ? '' : 'You need a key for this: click Back to add it.'}</p>
        <Show when={project.graph.nodes.length}><p class="tour-tip"><b>Your model is on the canvas.</b> Type a change next, such as “make it three stories”.</p></Show>
      </Show>
      <Show when={is('try', 'nano')}>
        <Show when={!built()} fallback={<p class="tour-tip"><b>Your frame is on the canvas.</b> The table in the panel shows what was read and what was assumed. Type a change below it, such as “three stories”.</p>}>
          <button class="primary" disabled={busy() || nanoState() === 'checking'} onClick={ask}>{busy() ? 'Building…' : nano() ? 'Send this to Gemini Nano' : 'Show the example without AI'}</button>
          <Show when={!nano() && nanoState() !== 'checking'}><p class="muted">Simple rules in Nodal read this sentence, not an AI model.</p></Show>
        </Show>
      </Show>
      <Show when={step() === LAST}><p>{aside() ? 'The model you had open before the tour is safe. Click Back to my model to continue with it. The Examples tab of the ribbon has finished models to look at.' : 'Open a finished model to see what else Nodal does, or start with your own.'} The tour is always in the Help menu.</p></Show>
      <Show when={step() === LAST && !aside()}><div class="tour-next"><For each={NEXT}>{([id, name]) => <button onClick={() => { endTour(); p.open(id); }}>{name}</button>}</For></div></Show>
      <Show when={s().tip}><p class="tour-tip"><b>Try it:</b> {s().tip}</p></Show>
      <div class="row"><button class="link" onClick={() => is('choose') ? go(LAST) : leave()}>{step() === LAST ? 'Close' : is('choose') ? 'Not now' : 'Skip the tour'}</button><span class="grow" />
        <Show when={step() > 0}><button onClick={() => move(-1)}>Back</button></Show>
        <Show when={step() < LAST} fallback={<button class="primary" onClick={leave}>{aside() ? 'Back to my model' : 'Start modeling'}</button>}><button classList={{ primary: ready() }} onClick={() => move(1)}>{step() === 0 ? 'Start' : ready() ? 'Next' : 'Skip this step'}</button></Show></div>
    </div>
  </>;
}
