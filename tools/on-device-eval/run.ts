/**
 * The on-device experiment, run in a browser tab on a page of the Nodal site (so Nodal's saved Anthropic key is
 * at hand). It asks Chrome's built-in model (Gemini Nano, through the Prompt API) and Claude Sonnet 5.5 to fill
 * the same form for the same requests and sketches, several times each, and scores every answer.
 *
 * Progress and results are kept in window.__eval (never the key). Bundle: npm run eval:bundle (writes tools/on-device-eval/eval.bundle.js)
 */
import { CASES, Case, CORRECTION_CASES } from '../../src/ai/basic/cases';
import { FORM_SCHEMA, FORM_INSTRUCTIONS, FORM_INSTRUCTIONS_V1, parseForm, score, C, all, Expect } from '../../src/ai/basic/form';
import { toSI, refineForm } from '../../src/ai/basic/refine';
import { completeForm } from '../../src/ai/basic/form';
import { correctionPrompt, finishCorrection } from '../../src/ai/basic/correct';
import { readSketch } from '../../src/ai/basic/sketch';
import { sketchChecks } from './checks';

declare const LanguageModel: any;
const IMG = 'https://raw.githubusercontent.com/hse95/nodal/main/docs/demo/';
const CLAUDE_MODEL = 'claude-sonnet-5-5';
type Model = 'nano' | 'claude';
interface Run { model: Model; case: string; rep: number; ms: number; answer: string; valid: boolean; correct: boolean; passed: number; total: number; failed: string[]; error?: string; tokens?: { in: number; out: number } }
interface State { status: string; done: number; total: number; runs: Run[]; summary?: unknown }
const W = window as unknown as { __eval: State; __evalStart: (o?: { reps?: number; models?: Model[]; only?: string[]; held?: boolean; v1?: boolean }) => void; __corrStart: (o?: { reps?: number; only?: string[] }) => void;
  __sketchStart: (o: SketchOptions) => void; __instructions?: string; __readFirst?: string; __sketchPrompts?: Partial<Record<'look' | 'beam' | 'frame' | 'truss', string>> };
const redact = (s: string) => s.replace(/sk-ant-[A-Za-z0-9_-]+/g, 'sk-ant-…');

async function image(name: string): Promise<{ blob: Blob; b64: string }> {
  const res = await fetch(name.includes('/') ? 'https://raw.githubusercontent.com/hse95/nodal/experiment/on-device-ai/' + name : IMG + name + '.png');
  if (!res.ok) throw new Error(`image ${name}: ${res.status}`);
  const bmp = await createImageBitmap(await res.blob()), k = Math.min(1, 1200 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  const blob: Blob = await new Promise(r => c.toBlob(b => r(b!), 'image/jpeg', 0.9));
  const url = c.toDataURL('image/jpeg', 0.9);
  return { blob, b64: url.slice(url.indexOf(',') + 1) };
}

/** Gemini Nano as the app asks it: with refine = true, units converted first and phrases applied after (as in nano.ts). */
async function nano(base: any, c: Case, img: { blob: Blob } | undefined, refine: boolean): Promise<{ answer: string }> {
  const s = await base.clone();
  try {
    const text = refine ? toSI(c.text) : c.text;
    const content = img ? [{ type: 'text', value: text }, { type: 'image', value: img.blob }] : [{ type: 'text', value: text }];
    const raw = String(await s.prompt([{ role: 'user', content }], { responseConstraint: FORM_SCHEMA }));
    if (!refine) return { answer: raw };
    const f = parseForm(raw);
    return { answer: f ? JSON.stringify(refineForm(completeForm(f), text)) : raw };
  } finally { s.destroy(); }
}

async function claude(key: string, c: Case, img: { b64: string } | undefined, instructions: string): Promise<{ answer: string; tokens: { in: number; out: number } }> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({
      // This model does not accept a forced tool choice, so it is told to call the one tool; a JSON reply in text counts too.
      model: CLAUDE_MODEL, max_tokens: 1024, system: instructions + '\nAnswer by calling the structure_form tool exactly once.',
      tools: [{ name: 'structure_form', description: 'The form describing the structure.', input_schema: FORM_SCHEMA }],
      messages: [{ role: 'user', content: img ? [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: img.b64 } }, { type: 'text', text: c.text }] : c.text }],
    }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${res.status} ${redact(String(j?.error?.message ?? '')).slice(0, 200)}`);
  const tool = (j.content ?? []).find((b: any) => b.type === 'tool_use');
  const text = (j.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
  return { answer: tool ? JSON.stringify(tool.input) : text, tokens: { in: j.usage?.input_tokens ?? 0, out: j.usage?.output_tokens ?? 0 } };
}

function summarize(runs: Run[]) {
  const by = (m: Model) => runs.filter(r => r.model === m);
  const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? Math.round(s[s.length >> 1]) : 0; };
  const out: Record<string, unknown> = {};
  for (const m of ['nano', 'claude'] as Model[]) {
    const r = by(m); if (!r.length) continue;
    const perCase: Record<string, string> = {};
    for (const c of CASES) { const rc = r.filter(x => x.case === c.id); if (rc.length) perCase[c.id] = `${rc.filter(x => x.correct).length}/${rc.length}`; }
    out[m] = {
      runs: r.length, correct: r.filter(x => x.correct).length, valid: r.filter(x => x.valid).length, errors: r.filter(x => x.error).length,
      checksPassed: `${r.reduce((s, x) => s + x.passed, 0)}/${r.reduce((s, x) => s + x.total, 0)}`,
      medianMs: med(r.map(x => x.ms)), slowestMs: Math.round(Math.max(...r.map(x => x.ms))),
      tokensIn: r.reduce((s, x) => s + (x.tokens?.in ?? 0), 0), tokensOut: r.reduce((s, x) => s + (x.tokens?.out ?? 0), 0),
      perCase,
    };
  }
  return out;
}

function panel(): HTMLElement {
  let p = document.getElementById('eval-panel');
  if (!p) {
    p = document.createElement('div'); p.id = 'eval-panel';
    Object.assign(p.style, { position: 'fixed', right: '16px', top: '16px', zIndex: '99999', width: '420px', maxHeight: '80vh', overflow: 'auto', background: '#fff', color: '#111', font: '12px/1.4 system-ui', padding: '12px', border: '1px solid #ccc', borderRadius: '10px', boxShadow: '0 4px 20px rgba(0,0,0,.15)', whiteSpace: 'pre-wrap' });
    document.body.appendChild(p);
  }
  return p;
}

W.__evalStart = (o = {}) => {
  const reps = o.reps ?? 3, models = o.models ?? ['nano', 'claude'], cases = CASES.filter(c => (!o.only || o.only.includes(c.id)) && (o.held === undefined || !!c.held === o.held));
  const INSTR = o.v1 ? FORM_INSTRUCTIONS_V1 : FORM_INSTRUCTIONS;
  const state: State = W.__eval = { status: 'starting', done: 0, total: cases.length * reps * models.length, runs: [] };
  const show = () => { panel().textContent = `On-device experiment: ${state.status}\n${state.done} of ${state.total} answers\n\n` + (state.summary ? JSON.stringify(state.summary, null, 1) : ''); };
  void (async () => {
    try {
      const images: Record<string, { blob: Blob; b64: string }> = {};
      for (const c of cases) if (c.image && !images[c.image]) images[c.image] = await image(c.image);
      for (const m of models) {
        let base: any = null, key = '';
        if (m === 'nano') {
          state.status = 'starting Gemini Nano'; show();
          base = await LanguageModel.create({ initialPrompts: [{ role: 'system', content: INSTR }], expectedInputs: [{ type: 'text', languages: ['en'] }, { type: 'image' }], expectedOutputs: [{ type: 'text', languages: ['en'] }] });
        } else {
          key = localStorage.getItem('nodal.ai.key') ?? sessionStorage.getItem('nodal.ai.key') ?? '';
          if (!key) { state.status = 'no Anthropic key saved in Nodal: Claude skipped'; show(); continue; }
        }
        for (let rep = 1; rep <= reps; rep++) for (const c of cases) {
          state.status = `${m === 'nano' ? 'Gemini Nano' : 'Claude Sonnet 5.5'}: ${c.id} (run ${rep})`; show();
          const t0 = performance.now(), img = c.image ? images[c.image] : undefined;
          let run: Run;
          try {
            const r = m === 'nano' ? await nano(base, c, img, !o.v1) : await claude(key, c, img, INSTR);
            const form = parseForm(r.answer), s = score(form, c.expect);
            run = { model: m, case: c.id, rep, ms: performance.now() - t0, answer: r.answer.slice(0, 1500), valid: s.valid, correct: s.correct, passed: s.passed, total: s.total, failed: s.failed.map(f => `${f.field}: got ${JSON.stringify(f.got)}, want ${f.want}`), tokens: 'tokens' in r ? (r as any).tokens : undefined };
          } catch (e) {
            run = { model: m, case: c.id, rep, ms: performance.now() - t0, answer: '', valid: false, correct: false, passed: 0, total: 1, failed: ['error'], error: redact(String((e as Error)?.message ?? e)).slice(0, 300) };
          }
          state.runs.push(run); state.done++; state.summary = summarize(state.runs); show();
        }
        base?.destroy?.();
      }
      state.status = 'done';
    } catch (e) { state.status = 'failed: ' + redact(String((e as Error)?.message ?? e)); }
    state.summary = summarize(state.runs); show();
  })();
};

/**
 * Follow-up corrections with Gemini Nano: the current form and a message, as in the app (nano.ts correctForm).
 * Each answer is scored twice: the model's own answer ("raw") and after the code guards ("final").
 */
W.__corrStart = (o = {}) => {
  const reps = o.reps ?? 3, cases = CORRECTION_CASES.filter(c => !o.only || o.only.includes(c.id));
  const state: State = W.__eval = { status: 'starting', done: 0, total: cases.length * reps, runs: [] };
  const show = () => { panel().textContent = `Corrections: ${state.status}\n${state.done} of ${state.total}\n\n` + (state.summary ? JSON.stringify(state.summary, null, 1) : ''); };
  void (async () => {
    try {
      const base = await LanguageModel.create({ initialPrompts: [{ role: 'system', content: FORM_INSTRUCTIONS }], expectedInputs: [{ type: 'text', languages: ['en'] }, { type: 'image' }], expectedOutputs: [{ type: 'text', languages: ['en'] }] });
      for (let rep = 1; rep <= reps; rep++) for (const c of cases) {
        state.status = `${c.id} (run ${rep})`; show();
        const t0 = performance.now(); let run: Run;
        try {
          const s = await base.clone();
          let raw = '';
          try { raw = String(await s.prompt([{ role: 'user', content: [{ type: 'text', value: correctionPrompt(c.base, toSI(c.text)) }] }], { responseConstraint: FORM_SCHEMA })); } finally { s.destroy(); }
          const rawForm = parseForm(raw), rs = score(rawForm ? completeForm(rawForm) : null, c.expect);
          const fin = finishCorrection(c.base, raw, c.text), fs = score(fin, c.expect);
          run = { model: 'nano', case: c.id, rep, ms: performance.now() - t0, answer: JSON.stringify(fin).slice(0, 1500), valid: fs.valid, correct: fs.correct, passed: fs.passed, total: fs.total,
            failed: fs.failed.map(f => `${f.field}: got ${JSON.stringify(f.got)}, want ${f.want}`), error: rs.correct ? undefined : 'raw: ' + rs.failed.map(f => `${f.field}: got ${JSON.stringify(f.got)}`).join('; ').slice(0, 400) };
          (run as any).rawCorrect = rs.correct;
        } catch (e) {
          run = { model: 'nano', case: c.id, rep, ms: performance.now() - t0, answer: '', valid: false, correct: false, passed: 0, total: 1, failed: ['error'], error: redact(String((e as Error)?.message ?? e)).slice(0, 300) };
        }
        state.runs.push(run); state.done++;
        const rawOk = state.runs.filter(r => (r as any).rawCorrect).length;
        state.summary = { ...(summarize(state.runs) as object), rawCorrect: rawOk }; show();
      }
      base.destroy?.(); state.status = 'done';
    } catch (e) { state.status = 'failed: ' + redact(String((e as Error)?.message ?? e)); }
    show();
  })();
};

// ---- random hand-drawn sketches (tools/sketches/random-sketches.mjs) ------------------------------------------
interface SketchCase { id: string; image: string; kind: string; truth: StructureFormT; note?: string }
type StructureFormT = import('../../src/ai/basic/form').StructureForm;
interface SketchOptions {
  /** Where cases.json and the images are, e.g. a raw.githubusercontent.com folder URL ending in "/". */
  base: string; reps?: number; only?: string[];
  /** Use window.__instructions instead of the app's instructions (to try other wording without a new bundle). */
  alt?: boolean;
  /** Two steps: first ask the model to list what it reads in the sketch (window.__readFirst is the question), then fill the form with that list. */
  twoStep?: boolean;
  /** Read the sketch with the two short questions of src/ai/basic/sketch.ts (window.__sketchPrompts may replace their wording). */
  read?: boolean;
  /** With read: ask both questions in one session (the image is sent once). */
  oneSession?: boolean;
  /** Options for LanguageModel.create, such as { topK, temperature } (to see whether Chrome takes them on the web). */
  sampling?: Record<string, number>;
}
W.__sketchStart = (o) => {
  const reps = o.reps ?? 1;
  const state: State = W.__eval = { status: 'starting', done: 0, total: 0, runs: [] };
  const show = () => { panel().textContent = `Sketches: ${state.status}\n${state.done} of ${state.total}\n\n` + (state.summary ? JSON.stringify(state.summary, null, 1) : ''); };
  void (async () => {
    try {
      const all0 = await (await fetch(o.base + 'cases.json')).json() as SketchCase[];
      const cases = all0.filter(c => !o.only || o.only.includes(c.id));
      state.total = cases.length * reps;
      const instructions = o.alt && W.__instructions ? W.__instructions : FORM_INSTRUCTIONS;
      const base = await LanguageModel.create({ initialPrompts: [{ role: 'system', content: instructions }], expectedInputs: [{ type: 'text', languages: ['en'] }, { type: 'image' }], expectedOutputs: [{ type: 'text', languages: ['en'] }] });
      const reader = o.twoStep ? await LanguageModel.create({ expectedInputs: [{ type: 'text', languages: ['en'] }, { type: 'image' }], expectedOutputs: [{ type: 'text', languages: ['en'] }] }) : null;
      // A new session for each run of the cases: answers from clones of one session repeat each other exactly.
      const make = () => LanguageModel.create({ expectedInputs: [{ type: 'text', languages: ['en'] }, { type: 'image' }], expectedOutputs: [{ type: 'text', languages: ['en'] }], ...(o.sampling ?? {}) });
      let plain = o.read ? await make() : null;
      const images = new Map<string, Blob>();
      for (let rep = 1; rep <= reps; rep++) for (const c of cases) {
        if (o.read && rep > 1 && c === cases[0]) { plain?.destroy?.(); plain = await make(); }
        state.status = `${c.id} (run ${rep})`; show();
        const t0 = performance.now(); let run: Run;
        try {
          if (!images.has(c.image)) images.set(c.image, await (await fetch(o.base + c.image)).blob());
          const blob = images.get(c.image)!;
          if (o.read) {
            // oneSession: both questions in one session, so the image is read once (the second question has no image).
            const one = o.oneSession ? await plain.clone() : null; let first = true;
            const ask = async (prompt: string, schema: object) => {
              if (one) { const content = first ? [{ type: 'text', value: prompt }, { type: 'image', value: blob }] : [{ type: 'text', value: prompt }]; first = false; return String(await one.prompt([{ role: 'user', content }], { responseConstraint: schema })); }
              const s = await plain.clone();
              try { return String(await s.prompt([{ role: 'user', content: [{ type: 'text', value: prompt }, { type: 'image', value: blob }] }], { responseConstraint: schema })); } finally { s.destroy(); }
            };
            const got = await readSketch(ask, W.__sketchPrompts).finally(() => one?.destroy());
            const sc = score(got?.form ?? null, sketchChecks(c.truth));
            run = { model: 'nano', case: c.id, rep, ms: performance.now() - t0, answer: JSON.stringify(got?.form ?? null).slice(0, 1200), valid: sc.valid, correct: sc.correct, passed: sc.passed, total: sc.total,
              failed: sc.failed.map(x => `${x.field}: got ${JSON.stringify(x.got)}, want ${x.want}`) };
            Object.assign(run, { rawCorrect: sc.correct, kind: c.truth.kind, look: got?.look, numbers: got?.numbers });
            state.runs.push(run); state.done++;
            state.summary = { correct: state.runs.filter(r => r.correct).length, of: state.done, medianMs: Math.round([...state.runs].map(r => r.ms).sort((a, b) => a - b)[Math.floor(state.runs.length / 2)]) }; show();
            continue;
          }
          let request = 'Build the model in this hand sketch.';
          if (reader) {
            const r = await reader.clone();
            try { request += '\nWhat the sketch shows, read first: ' + String(await r.prompt([{ role: 'user', content: [{ type: 'text', value: W.__readFirst ?? 'List every number and label written on this sketch and what each one labels, the symbol drawn at each support, and the arrows.' }, { type: 'image', value: blob }] }])).slice(0, 1500); } finally { r.destroy(); }
          }
          const s = await base.clone();
          let raw = '';
          try { raw = String(await s.prompt([{ role: 'user', content: [{ type: 'text', value: request }, { type: 'image', value: blob }] }], { responseConstraint: FORM_SCHEMA })); } finally { s.destroy(); }
          const f = parseForm(raw), fin = f ? refineForm(completeForm(f), request) : null, sc = score(fin, sketchChecks(c.truth));
          const rs = score(f ? completeForm(f) : null, sketchChecks(c.truth));
          run = { model: 'nano', case: c.id, rep, ms: performance.now() - t0, answer: JSON.stringify(fin).slice(0, 1200), valid: sc.valid, correct: sc.correct, passed: sc.passed, total: sc.total,
            failed: sc.failed.map(x => `${x.field}: got ${JSON.stringify(x.got)}, want ${x.want}`) };
          (run as any).rawCorrect = rs.correct; (run as any).kind = c.truth.kind;
          if (reader) (run as any).read = request.slice(0, 600);
        } catch (e) {
          run = { model: 'nano', case: c.id, rep, ms: performance.now() - t0, answer: '', valid: false, correct: false, passed: 0, total: 1, failed: ['error'], error: redact(String((e as Error)?.message ?? e)).slice(0, 300) };
        }
        state.runs.push(run); state.done++;
        state.summary = { correct: state.runs.filter(r => r.correct).length, of: state.done, medianMs: Math.round([...state.runs].map(r => r.ms).sort((a, b) => a - b)[Math.floor(state.runs.length / 2)]) }; show();
      }
      base.destroy?.(); reader?.destroy?.(); plain?.destroy?.(); state.status = 'done';
    } catch (e) { state.status = 'failed: ' + redact(String((e as Error)?.message ?? e)); }
    show();
  })();
};

