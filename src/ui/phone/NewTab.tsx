/** Starting something: a structure from a few numbers, a finished example, or a block added to the open model. */
import { createMemo, For, JSX, Show } from 'solid-js';
import { createStore, produce, reconcile } from 'solid-js/store';
import { createEffect } from 'solid-js';
import { insertFragment, freeSpot, newProject, rememberUnits, project, setSelection, setUi, toast, undo, unwrap } from '../store';
import { EXAMPLES } from '../../examples';
import { ALL_TEMPLATES } from '../../templates';
import { templateGraph } from '../../templates/units';
import { KIND_LABEL } from '../../ai/basic/describe';
import type { StructureForm } from '../../ai/basic/form';
import { FormCard } from '../FormCard';
import { Thumb } from '../Icon';
import { Sparkle } from '../AiIcon';
import { UiIcon } from '../UiIcon';
import { setTab } from '../phoneMode';
import { startImport } from '../importModel';
import { buildQuick, form, openInstead, QuickKind, setForm, setUnits, START, START_US, units } from '../quick';

const KINDS: [QuickKind, string, string][] = [['simple_beam', 'beam-simple', 'Beam'], ['cantilever', 'beam-cantilever', 'Cantilever'], ['continuous_beam', 'beam-continuous', 'Continuous beam'], ['frame', 'frame-portal', 'Frame'], ['truss', 'truss-plane', 'Truss']];

const us = () => units() === 'US';
export function NewTab(): JSX.Element {
  const examples = createMemo(() => EXAMPLES.filter(e => !e.id.startsWith('bench-')));
  const open = (id: string) => { const e = EXAMPLES.find(x => x.id === id)!; openInstead(e.build().project, 'Opened.'); };
  const add = (id: string) => {
    const t = ALL_TEMPLATES.find(x => x.id === id)!, at = freeSpot(), g = templateGraph(t, project.units); insertFragment(g, at.x, at.y); setSelection([]);
    setTab(g.nodes.some(n => n.type === 'fe.assemble') ? 'model' : 'graph'); /* a connection or a section alone has nothing in 3D */ window.dispatchEvent(new CustomEvent('nodal:fit', { detail: { all: true } }));
    toast('Added to the model.', 5000, { label: 'Undo', run: () => { toast(''); undo(); } });
  };
  return <Show when={!form()} fallback={<QuickForm />}>
    <div class="ph-page">
      <h2>New</h2>
      <h3 class="ph-h">From a few numbers</h3>
      <div class="ph-seg" role="group" aria-label="Units"><For each={['SI', 'US'] as const}>{u => <button classList={{ on: units() === u }} aria-pressed={units() === u} onClick={() => { setUnits(u); rememberUnits(u); }}>{u === 'SI' ? 'Metric' : 'US units'}</button>}</For></div>
      <div class="ph-tiles"><For each={KINDS}>{([k, thumb, name]) => <button onClick={() => setForm(JSON.parse(JSON.stringify((us() ? START_US : START)[k])))}><Thumb id={thumb} color="#d4504c" /><span>{name}</span></button>}</For>
        <button onClick={() => setTab('assistant')}><Sparkle size={30} /><span>In words or a photo</span></button></div>
      <h3 class="ph-h">From a file</h3>
      <div class="ph-list"><button class="ph-item" onClick={() => startImport()}><UiIcon name="folder" size={26} /><span class="ph-item-t">Import a model<small>IFC, DXF, STL, OBJ, 3DM or tables in CSV. Read on this phone, not uploaded.</small></span></button></div>
      <h3 class="ph-h">A real bridge</h3>
      <div class="ph-list"><button class="ph-item" onClick={() => setUi('dialog', 'bridge')}><Thumb id="double-tee" color="#2f6fd6" /><span class="ph-item-t">Bridge Rating<small>In beta. Give the section of a slab or girder bridge, rate it, and drive a truck across.</small></span></button></div>
      <h3 class="ph-h">Examples</h3>
      <div class="ph-list"><For each={examples()}>{e => <button class="ph-item" onClick={() => open(e.id)}><Thumb id={e.id} color="#2f6fd6" /><span class="ph-item-t">{e.title}<small>{e.summary}</small></span></button>}</For></div>
      <h3 class="ph-h">Add to the open model</h3>
      <div class="ph-list"><For each={ALL_TEMPLATES}>{t => <button class="ph-item" onClick={() => add(t.id)}><Thumb id={t.id} color="#d4504c" /><span class="ph-item-t">{t.title}<small>{t.summary}</small></span><UiIcon name="plus" size={18} /></button>}</For></div>
      <div class="ph-list"><button class="ph-item" onClick={() => { openInstead(newProject(), 'Empty project.'); setTab('graph'); }}><UiIcon name="page" size={26} /><span class="ph-item-t">Empty graph<small>Build it yourself from components</small></span></button></div>
    </div>
  </Show>;
}

function QuickForm(): JSX.Element {
  const [s, setS] = createStore<{ f: StructureForm }>({ f: JSON.parse(JSON.stringify(form()!)) });
  createEffect(() => { const f = form(); if (f) setS('f', reconcile(JSON.parse(JSON.stringify(f)))); });
  return <div class="ph-page ph-form">
    <button class="ph-backto" onClick={() => setForm(null)}><UiIcon name="back" size={20} />New</button>
    <h2>{KIND_LABEL[s.f.kind]}</h2>
    <FormCard fixedKind us={us()} form={s.f} ed={fn => setS('f', produce(f => fn(f)))} />
    <label class="ph-row line"><span>Material</span><select aria-label="Material" value={s.f.material === 'unspecified' ? 'steel' : s.f.material} disabled={s.f.kind === 'truss'} onChange={e => { const v = e.currentTarget.value as StructureForm['material']; setS('f', 'material', v); }}><option value="steel">Steel S355</option><option value="concrete">Concrete C30/37</option><option value="timber">Timber GL24h</option></select></label>
    <button class="ph-btn primary wide" onClick={() => { (document.activeElement as HTMLElement | null)?.blur(); buildQuick(unwrap(s).f); }}>Build and solve</button>
    <p class="muted">Sizes in {us() ? 'ft, loads in kips' : 'm, loads in kN'}. <Show when={s.f.kind === 'truss'} fallback={<>Members get {us() ? 'a 12 × 6 in' : 'a 300 × 150 mm'} I-section, which you can change in Graph.</>}>The truss has verticals and diagonals and a load at every bottom node; the sliders change them afterwards.</Show>{project.graph.nodes.length ? ' This opens in place of the current model; undo brings it back.' : ''}</p>
  </div>;
}
