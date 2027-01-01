/**
 * Quick models: a form for the five plane structures, built with the same code as the assistant's basic mode. Used by the
 * start screen and, on phones, by New. In a US project the numbers of the form are feet and kips.
 */
import { createSignal } from 'solid-js';
import { openProject, preferredUnits, project, toast, undo } from './store';
import { buildFromForm } from '../ai/basic/build';
import type { StructureForm } from '../ai/basic/form';
import { QuickKind, START, START_US } from '../ai/basic/start';
import { KIND_LABEL } from '../ai/basic/describe';
import { lastForm, phone, setLastForm, setTab } from './phoneMode';
import { formInUS } from '../templates/units';
import type { ProjectFile } from '../core/types';

export { START, START_US };
export type { QuickKind };
/** The units of the numbers in the form. */
export const [units, setUnits] = createSignal<'SI' | 'US'>(preferredUnits());
export const [form, setForm] = createSignal<StructureForm | null>(null);
const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
/** Whether the model on the screen was built from a form, here or by the reader, and so can be changed in the form. */
export const canRevise = (): boolean => { const b = lastForm(); return !!b && project.graph.nodes.some(n => n.id === b.ids[0]); };
/** Back to the form, with the values that its sliders have now. */
export async function revise(): Promise<void> { const b = lastForm(); if (!b) return; setUnits(project.units); const { fromSliders } = await import('../ai/session'); setForm(fromSliders(copy(b.form), b.ids)); setTab('new'); }

/** Open a project in place of the current one; undo brings the old one back. */
export function openInstead(p: ProjectFile, what: string): void {
  const had = project.graph.nodes.length > 0;
  openProject(p, had); setTab('model');
  toast(what, 5000, had ? { label: 'Undo', run: () => { toast(''); undo(); } } : null);
}
export function buildQuick(f: StructureForm): boolean {
  const b = buildFromForm(copy(f));
  if ('error' in b) { toast(units() === 'US' ? b.error.replace(/\bkN\/m\b/g, 'kip/ft').replace(/\bkN\b/g, 'kip').replace(/\bm\b/g, 'ft') : b.error, 6000); return false; }
  if (units() === 'US') b.project = formInUS(b.project, new Set(b.given));
  b.project.name = KIND_LABEL[f.kind]; b.project.description = '';
  setLastForm({ form: copy(f), ids: b.project.graph.nodes.map(n => n.id) });
  const had = project.graph.nodes.length > 0; openInstead(b.project, b.notBuilt.length ? `Built, except ${b.notBuilt.join('; ')}.` : phone() || had ? 'Built and solved.' : '');
  setForm(null);
  return true;
}
