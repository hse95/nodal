/** The form of a plane structure (src/ai/basic/form.ts) as fields to fill in. Used by the assistant and, on phones, by New. */
import { For, JSX, Match, Show, Switch } from 'solid-js';
import type { PointLoad, StructureForm } from '../ai/basic/form';
import { KIND_LABEL, SUPPORT_LABEL } from '../ai/basic/describe';

/** Sizes a structure of a newly chosen kind needs, where the form has none yet. */
export function defaultsFor(f: StructureForm, us = false): void {
  if (f.kind === 'frame') { f.bays ||= 1; f.stories ||= 1; f.bay_width_m ||= us ? 20 : 6; f.story_height_m ||= us ? 12 : 3.5; }
  if (f.kind === 'truss') { f.length_m ||= us ? 40 : 12; f.depth_m ||= f.length_m / 8; f.panels ||= 6; }
  if (f.kind === 'continuous_beam') { if (f.spans < 2) f.spans = 2; f.span_m ||= f.length_m || (us ? 20 : 6); }
  if (f.kind === 'simple_beam' || f.kind === 'cantilever') f.length_m ||= f.span_m || (us ? 20 : 6);
}

/** The form's fields, for editing the values of the model built last. */
export function FormCard(p: { form: StructureForm; ed: (fn: (f: StructureForm) => void) => void; fixedKind?: boolean; /** The numbers are feet and kips. */ us?: boolean }): JSX.Element {
  const ed = p.ed, U = (x: string) => (p.us ? ({ m: 'ft', kN: 'kip', 'kN/m': 'kip/ft' } as Record<string, string>)[x] ?? x : x);
  const num = (label: string, unit: string, get: () => number, put: (f: StructureForm, v: number) => void, int = false) =>
    <label class="ff">{label}<span><input type="number" inputmode={int ? 'numeric' : 'decimal'} step={int ? 1 : 'any'} min="0" value={get()} aria-label={label}
      onChange={e => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) ed(f => put(f, int ? Math.round(v) : v)); }} /><em>{U(unit)}</em></span></label>;
  const loads = (dir: PointLoad['direction'], posLabel: string) => <div class="ff-loads">
    <For each={p.form.point_loads.map((l, k) => ({ l, k })).filter(x => x.l.direction === dir)}>{x => <div class="ff-load">
      {num(dir === 'down' ? 'Point load' : 'Sideways load', 'kN', () => x.l.value_kN, (f, v) => { f.point_loads[x.k].value_kN = v; })}
      {num(posLabel, 'm', () => x.l.position_m, (f, v) => { f.point_loads[x.k].position_m = v; })}
      <button class="link" aria-label="Remove this load" onClick={() => ed(f => { f.point_loads.splice(x.k, 1); })}>×</button>
    </div>}</For>
    <button class="link" onClick={() => ed(f => { f.point_loads.push({ value_kN: p.us ? 2 : 10, position_m: dir === 'down' ? (f.kind === 'cantilever' ? f.length_m : f.length_m / 2) : f.stories * f.story_height_m, direction: dir }); })}>+ {dir === 'down' ? 'point load' : 'sideways load'}</button>
  </div>;
  const kind = () => p.form.kind;
  return <div class="as-form" aria-label="The values of the model">
    <Show when={!p.fixedKind}><label class="ff">Structure<select aria-label="Structure" onChange={e => ed(f => { f.kind = e.currentTarget.value as StructureForm['kind']; defaultsFor(f, p.us); if (f.kind === 'cantilever') f.supports = 'fixed_free'; if (f.kind === 'simple_beam' && !['pin_roller', 'pinned_pinned', 'fixed_fixed', 'fixed_pinned', 'pinned_fixed'].includes(f.supports)) f.supports = 'pin_roller'; if (f.kind === 'frame' && f.supports !== 'pinned_bases') f.supports = 'fixed_bases'; })}>
      <For each={['simple_beam', 'cantilever', 'continuous_beam', 'frame', 'truss'] as const}>{v => <option value={v} selected={kind() === v}>{KIND_LABEL[v]}</option>}</For></select></label></Show>
    <Switch>
      <Match when={kind() === 'simple_beam' || kind() === 'cantilever'}>
        {num('Length', 'm', () => p.form.length_m, (f, v) => { f.length_m = v; })}
        <Show when={kind() === 'simple_beam'}><label class="ff">Supports<select aria-label="Supports" onChange={e => ed(f => { f.supports = e.currentTarget.value as StructureForm['supports']; })}>
          <For each={['pin_roller', 'pinned_pinned', 'fixed_fixed', 'fixed_pinned', 'pinned_fixed'] as const}>{v => <option value={v} selected={p.form.supports === v}>{SUPPORT_LABEL[v]}</option>}</For></select></label></Show>
        {num('Uniform load', 'kN/m', () => p.form.uniform_load_kN_per_m, (f, v) => { f.uniform_load_kN_per_m = v; })}
        {loads('down', kind() === 'cantilever' ? 'from the fixed end' : 'from the left end')}
      </Match>
      <Match when={kind() === 'continuous_beam'}>
        {num('Spans', '', () => p.form.spans, (f, v) => { f.spans = v; }, true)}
        {num('Each span', 'm', () => p.form.span_m, (f, v) => { f.span_m = v; })}
        {num('Uniform load', 'kN/m', () => p.form.uniform_load_kN_per_m, (f, v) => { f.uniform_load_kN_per_m = v; })}
      </Match>
      <Match when={kind() === 'frame'}>
        {num('Bays', '', () => p.form.bays, (f, v) => { f.bays = v; }, true)}
        {num('Stories', '', () => p.form.stories, (f, v) => { f.stories = v; }, true)}
        {num('Bay width', 'm', () => p.form.bay_width_m, (f, v) => { f.bay_width_m = v; })}
        {num('Story height', 'm', () => p.form.story_height_m, (f, v) => { f.story_height_m = v; })}
        <label class="ff">Bases<select aria-label="Bases" onChange={e => ed(f => { f.supports = e.currentTarget.value as StructureForm['supports']; })}>
          <option value="fixed_bases" selected={p.form.supports !== 'pinned_bases'}>Fixed</option><option value="pinned_bases" selected={p.form.supports === 'pinned_bases'}>Pinned</option></select></label>
        {num('Load on every beam', 'kN/m', () => p.form.uniform_load_kN_per_m, (f, v) => { f.uniform_load_kN_per_m = v; })}
        {loads('sideways', 'at height')}
      </Match>
      <Match when={kind() === 'truss'}>
        {num('Span', 'm', () => p.form.length_m, (f, v) => { f.length_m = v; })}
        {num('Depth', 'm', () => p.form.depth_m, (f, v) => { f.depth_m = v; })}
        {num('Panels', '', () => p.form.panels, (f, v) => { f.panels = v; }, true)}
      </Match>
    </Switch>
  </div>;
}
