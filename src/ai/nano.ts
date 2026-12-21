/**
 * Gemini Nano, the model built into desktop Chrome (the Prompt API). Free, no key, runs on the user's computer;
 * nothing is sent anywhere. It is small, so it does not drive Nodal's tools: it fills one short form
 * (src/ai/basic/form.ts) that the user checks before Nodal builds the model (src/ai/basic/build.ts).
 *
 * Chrome downloads the model once (about 4 GB) the first time a site asks for it, and only after a click.
 */
import { createSignal } from 'solid-js';
import { FORM_INSTRUCTIONS, FORM_SCHEMA, parseForm, completeForm, StructureForm } from './basic/form';
import { correctionPrompt, finishCorrection } from './basic/correct';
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

export { completeForm };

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

/** Ask Gemini Nano to change the current form as the user asks (a follow-up message). */
export async function correctForm(current: StructureForm, text: string, signal?: AbortSignal): Promise<StructureForm> {
  const s = await (await baseSession()).clone();
  try {
    const raw = await s.prompt([{ role: 'user', content: [{ type: 'text', value: correctionPrompt(current, toSI(text)) }] }], { responseConstraint: FORM_SCHEMA, signal });
    const form = finishCorrection(current, String(raw), text);
    if (!form) throw new Error('Gemini Nano did not return a form. Try again, or say the change in other words.');
    return form;
  } finally { s.destroy?.(); }
}
