/**
 * Gemini Nano, the model built into desktop Chrome (the Prompt API). Free, no key, runs on the user's computer;
 * nothing is sent anywhere. It is small, so it does not drive Nodal's tools: it fills one short form
 * (src/ai/basic/form.ts) that the user checks before Nodal builds the model (src/ai/basic/build.ts).
 *
 * Chrome downloads the model once (about 4 GB) the first time a site asks for it, and only after a click.
 */
import { createSignal } from 'solid-js';
import { FORM_INSTRUCTIONS, FORM_SCHEMA, parseForm, StructureForm } from './basic/form';
import { toSI, refineForm } from './basic/refine';

declare const LanguageModel: any;
export type NanoState = 'checking' | 'unsupported' | 'unavailable' | 'downloadable' | 'downloading' | 'available' | 'error';
export const [nanoState, setNanoState] = createSignal<NanoState>('checking');
/** Download progress, 0 to 1. */
export const [nanoProgress, setNanoProgress] = createSignal(0);
export const [nanoError, setNanoError] = createSignal('');

const OPTIONS = { expectedInputs: [{ type: 'text', languages: ['en'] }, { type: 'image' }], expectedOutputs: [{ type: 'text', languages: ['en'] }] };
const has = () => typeof LanguageModel !== 'undefined' && typeof LanguageModel?.availability === 'function';
let base: any = null, creating: Promise<any> | null = null;

/** Ask Chrome whether the model can run here, and whether it is downloaded. */
export async function checkNano(): Promise<NanoState> {
  if (!has()) { setNanoState('unsupported'); return 'unsupported'; }
  try {
    const a = String(await LanguageModel.availability(OPTIONS));
    const s: NanoState = a === 'available' || a === 'downloadable' || a === 'downloading' ? a : 'unavailable';
    if (!(s === 'downloadable' && nanoState() === 'downloading')) setNanoState(s);
    return s;
  } catch (e) { setNanoError(String((e as Error)?.message ?? e)); setNanoState('error'); return 'error'; }
}

/** The session with the instructions; creating it downloads the model if needed (call it from a click). */
function baseSession(): Promise<any> {
  if (base) return Promise.resolve(base);
  creating ??= LanguageModel.create({
    ...OPTIONS, initialPrompts: [{ role: 'system', content: FORM_INSTRUCTIONS }],
    monitor(m: any) { m.addEventListener('downloadprogress', (e: any) => { setNanoProgress(Number(e.loaded) || 0); if (nanoState() !== 'available') setNanoState('downloading'); }); },
  }).then((s: any) => { base = s; setNanoState('available'); setNanoProgress(1); return s; })
    .catch((e: unknown) => { creating = null; setNanoError(String((e as Error)?.message ?? e)); void checkNano(); throw e; });
  return creating!;
}
/** Start the one-time download (from the button). */
export function downloadNano(): void {
  setNanoError(''); setNanoState('downloading'); setNanoProgress(0);
  void baseSession().catch(() => undefined);
}

/** Fill every field the model left out, so the form is always complete. */
export function completeForm(f: Partial<StructureForm>): StructureForm {
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
  return {
    kind: f.kind ?? 'not_supported', length_m: n(f.length_m), spans: Math.round(n(f.spans)), span_m: n(f.span_m), bays: Math.round(n(f.bays)), stories: Math.round(n(f.stories)),
    bay_width_m: n(f.bay_width_m), story_height_m: n(f.story_height_m), truss_type: f.truss_type ?? 'none', panels: Math.round(n(f.panels)), depth_m: n(f.depth_m),
    supports: f.supports ?? 'other', material: f.material ?? 'unspecified', uniform_load_kN_per_m: n(f.uniform_load_kN_per_m),
    point_loads: (Array.isArray(f.point_loads) ? f.point_loads : []).filter(p => p && typeof p === 'object').map(p => ({ value_kN: n(p.value_kN), position_m: n(p.position_m), direction: p.direction === 'sideways' ? 'sideways' : 'down' })),
  };
}

/** Ask Gemini Nano to fill the form for a request and any attached images. */
export async function readForm(text: string, images: Blob[], signal?: AbortSignal): Promise<StructureForm> {
  const s = await (await baseSession()).clone();
  try {
    const request = toSI(text) || 'Build the model in this hand sketch.';
    const content = [{ type: 'text', value: request }, ...images.map(b => ({ type: 'image', value: b }))];
    const raw = await s.prompt([{ role: 'user', content }], { responseConstraint: FORM_SCHEMA, signal });
    const form = parseForm(String(raw));
    if (!form) throw new Error('Gemini Nano did not return a form. Try again, or describe the structure in other words.');
    return refineForm(completeForm(form), request);
  } finally { s.destroy?.(); }
}
