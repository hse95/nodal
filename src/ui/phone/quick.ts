/** Quick models: a form for the five plane structures, built with the same code as the assistant's basic mode. */
import { createSignal } from 'solid-js';
import { openProject, project, toast, undo } from '../store';
import { buildFromForm } from '../../ai/basic/build';
import { completeForm, StructureForm } from '../../ai/basic/form';
import { KIND_LABEL } from '../../ai/basic/describe';
import { setTab } from '../phoneMode';
import type { ProjectFile } from '../../core/types';

export type QuickKind = Exclude<StructureForm['kind'], 'not_supported'>;
/** What the form starts with: sizes and loads that give a sensible picture at once. */
export const START: Record<QuickKind, StructureForm> = {
  simple_beam: completeForm({ kind: 'simple_beam', length_m: 6, supports: 'pin_roller', uniform_load_kN_per_m: 20 }),
  cantilever: completeForm({ kind: 'cantilever', length_m: 3, supports: 'fixed_free', point_loads: [{ value_kN: 10, position_m: 3, direction: 'down' }] }),
  continuous_beam: completeForm({ kind: 'continuous_beam', spans: 3, span_m: 5, uniform_load_kN_per_m: 20 }),
  frame: completeForm({ kind: 'frame', bays: 2, stories: 2, bay_width_m: 6, story_height_m: 3.5, supports: 'fixed_bases', uniform_load_kN_per_m: 20, point_loads: [{ value_kN: 15, position_m: 7, direction: 'sideways' }] }),
  truss: completeForm({ kind: 'truss', length_m: 12, depth_m: 1.5, panels: 6, supports: 'pin_roller' }),
};
export const [form, setForm] = createSignal<StructureForm | null>(null);
/** The form behind the model on the screen, so that its numbers can be changed again. */
const [built, setBuilt] = createSignal<{ form: StructureForm; first: string } | null>(null);
const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
/** Only for models without sliders of their own (frames, beams with point loads), and only while they are open. */
export const canRevise = (): boolean => { const b = built(); return !!b && project.graph.nodes.some(n => n.id === b.first) && !project.graph.nodes.some(n => n.type === 'param.slider'); };
export const revise = (): void => { const b = built(); if (b) { setForm(copy(b.form)); setTab('new'); } };

/** Open a project in place of the current one; undo brings the old one back. */
export function openInstead(p: ProjectFile, what: string): void {
  const had = project.graph.nodes.length > 0;
  openProject(p, had); setTab('model');
  toast(what, 5000, had ? { label: 'Undo', run: () => { toast(''); undo(); } } : null);
}
export function buildQuick(f: StructureForm): boolean {
  const b = buildFromForm(copy(f));
  if ('error' in b) { toast(b.error, 6000); return false; }
  b.project.name = KIND_LABEL[f.kind]; b.project.description = '';
  setBuilt({ form: copy(f), first: b.project.graph.nodes[0]?.id ?? '' });
  openInstead(b.project, b.notBuilt.length ? `Built, except ${b.notBuilt.join('; ')}.` : `${KIND_LABEL[f.kind]} built and solved.`);
  setForm(null);
  return true;
}
