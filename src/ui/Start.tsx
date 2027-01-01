/**
 * The start screen: what a visitor wants to work out, in one click, with a short form for the usual structures. It opens when
 * there is no saved work, with File → New project, and with the logo. The tour is offered here and never starts by itself.
 */
import { createSignal, For, JSX, onCleanup, onMount, Show } from 'solid-js';
import { createStore, produce } from 'solid-js/store';
import { newProject, openProject, preferredUnits, project, rememberUnits, setSelection, setSide, setUi, toast, ui, undo, unwrap } from './store';
import { insertTemplate } from './Canvas';
import { FormCard } from './FormCard';
import { Thumb } from './Icon';
import { Sparkle } from './AiIcon';
import { UiIcon } from './UiIcon';
import { buildQuick, QuickKind, setUnits, START, START_US, units } from './quick';
import { KIND_LABEL } from '../ai/basic/describe';
import { TEMPLATES } from '../templates';
import type { StructureForm } from '../ai/basic/form';
import { startTour } from './Tour';

const KINDS: [QuickKind, string, string][] = [['simple_beam', 'beam-simple', 'Beam'], ['cantilever', 'beam-cantilever', 'Cantilever'], ['continuous_beam', 'beam-continuous', 'Continuous beam'], ['frame', 'frame-portal', 'Frame'], ['truss', 'truss-plane', 'Truss']];
const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
/** The tour counts as offered once this screen was seen. */
const seen = () => { try { localStorage.setItem('nodal.tourDone', '1'); } catch { /* storage unavailable */ } };
/** Members as they are drawn by a template or example, in an empty project; undo brings the old one back. */
function into(what: () => void): void { const had = project.graph.nodes.length > 0; openProject(newProject(), had); what(); if (had) toast('Opened in place of your model.', 8000, { label: 'Undo', run: () => { toast(''); undo(); undo(); } }); }

export function StartScreen(p: { example: (id: string) => void; openFile: () => void; importModel: () => void }): JSX.Element {
  const [s, setS] = createStore<{ f: StructureForm | null }>({ f: null }), [here, setHere] = createSignal(preferredUnits());
  setUnits(preferredUnits());
  const us = () => here() === 'US', close = () => { seen(); setUi('dialog', null); };
  const choose = (u: 'SI' | 'US') => { setHere(u); setUnits(u); rememberUnits(u); if (s.f) setS('f', copy((u === 'US' ? START_US : START)[s.f.kind as QuickKind])); };
  const build = () => { if (!buildQuick(copy(unwrap(s).f!))) return; close(); setSelection([]); show(); setSide('inspector'); };
  /** A model needs the 3D view; a cross-section alone has nothing to show there, so its calculation gets the room. */
  const show = (only?: 'canvas') => { if (only) setUi('layout', only); else if (ui.layout === 'canvas') setUi('layout', 'split'); window.setTimeout(() => window.dispatchEvent(new CustomEvent('nodal:fit', { detail: only ? { all: true } : undefined })), 80); };
  const calc = (id: string) => { close(); into(() => insertTemplate(TEMPLATES.find(t => t.id === id)!)); setSelection([]); show('canvas'); };
  let box!: HTMLDivElement;
  onMount(() => { box.focus(); const key = (e: KeyboardEvent) => { if (e.key === 'Enter' && s.f && (e.target as HTMLElement).tagName !== 'BUTTON') { (document.activeElement as HTMLElement | null)?.blur(); build(); } }; window.addEventListener('keydown', key); onCleanup(() => window.removeEventListener('keydown', key)); });
  const Seg = () => <div class="switch-row" role="group" aria-label="Units"><For each={['SI', 'US'] as const}>{u => <button aria-pressed={here() === u} classList={{ on: here() === u }} onClick={() => choose(u)}>{u === 'SI' ? 'Metric' : 'US units'}</button>}</For></div>;
  return <div class="backdrop startup" onPointerDown={e => { if (e.target === e.currentTarget) close(); }}>
    <div class="dialog st" role="dialog" aria-modal="true" aria-label="Start" tabindex={-1} ref={box}>
      <Show when={!s.f} fallback={<>
        <div class="st-head"><button class="link st-back" onClick={() => setS('f', null)}><UiIcon name="back" size={16} />All</button><h2>{KIND_LABEL[s.f!.kind]}</h2><Seg /></div>
        <FormCard fixedKind us={us()} form={s.f!} ed={fn => setS('f', produce(f => { if (f) fn(f); }))} />
        <Show when={s.f!.kind !== 'truss'}><div class="as-form"><label class="ff">Material<select aria-label="Material" value={s.f!.material === 'unspecified' ? 'steel' : s.f!.material} onChange={e => { const v = e.currentTarget.value as StructureForm['material']; setS('f', 'material' as never, v as never); }}><option value="steel">Steel</option><option value="concrete">Concrete</option><option value="timber">Timber</option></select></label></div></Show>
        <div class="st-foot"><span class="muted">{s.f!.kind === 'truss' ? 'Loads act at the lower joints. Every value can be changed afterwards.' : `Members start as ${us() ? '12 × 6 in' : '300 × 150 mm'} I-sections. Every value can be changed afterwards.`}</span><button class="primary" onClick={build}>Show the results</button></div>
      </>}>
        <div class="st-head"><h2>What do you want to work out?</h2><Seg /></div>
        <p class="st-lead">Forces, moments, deflections and code checks, calculated in your browser. Free, no account.</p>
        <div class="st-tiles"><For each={KINDS}>{([k, thumb, name]) => <button onClick={() => setS('f', copy((us() ? START_US : START)[k]))}><Thumb id={thumb} color="#d4504c" /><b>{name}</b></button>}</For></div>
        <div class="st-tiles wide">
          <button onClick={() => calc('concrete-beam')}><Thumb id="concrete-beam" color="#d4504c" /><b>Concrete beam</b><small>Bending, shear and deflection by ACI 318</small></button>
          <button onClick={() => calc('concrete-tee')}><Thumb id="concrete-tee" color="#d4504c" /><b>Concrete section</b><small>Strength from the bars, step by step</small></button>
          <button onClick={() => { close(); p.example('steel-frame'); show(); }}><Thumb id="steel-frame" color="#2f6fd6" /><b>Steel frame design</b><small>{us() ? 'A metric example: members by AISC 360' : 'An example: every member by AISC 360'}</small></button>
          <button onClick={() => { seen(); setUi('dialog', 'bridge'); }}><Thumb id="bridge-rating" color="#2f6fd6" /><b>Bridge rating <em>beta</em></b><small>From the section in the plans</small></button>
        </div>
        <div class="st-links">
          <button onClick={() => setUi('dialog', 'examples')}>Examples</button><a class="btn" href="./learn/">Worked problems</a><button onClick={() => { close(); p.openFile(); }}>Open a file</button><button title="Import a model: IFC, DXF, STL, OBJ, 3DM or tables in CSV" onClick={() => { seen(); p.importModel(); }}>Import</button>
          <button onClick={() => { close(); if (project.graph.nodes.length) openProject(newProject(), true); setSide('assistant'); }}><Sparkle size={14} />Ask an AI</button>
          <button onClick={() => { close(); startTour(); }}>Tour</button><span class="grow" />
          <button class="quiet" onClick={() => { close(); if (project.graph.nodes.length) openProject(newProject(), true); else if (project.units !== here()) openProject(newProject()); }}>Empty canvas</button>
        </div>
      </Show>
    </div></div>;
}
