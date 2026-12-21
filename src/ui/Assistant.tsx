import { For, JSX, Match, Show, Switch, createEffect, createSignal, onCleanup, onMount } from 'solid-js';
import { toast } from './store';
import type { ImageBlock, Usage } from '../ai/client';
import { MODELS, forgetKey, loadKey, loadModel, saveKey, saveModel } from '../ai/key';
import { Markdown } from './Markdown';
import { shown, draft, setDraft, pending, setPending, busy, status, sendMessage, sendBasic, rebuildWith, currentBasic, stop, newChat, undoTurn, setScroller, restoreChat, Shown } from '../ai/session';
import { nanoState, nanoProgress, nanoError, checkNano, downloadNano, readForm, correctForm } from '../ai/nano';
import { describeForm, SUPPORT_LABEL, KIND_LABEL } from '../ai/basic/describe';
import { createStore, produce } from 'solid-js/store';
import type { StructureForm, PointLoad } from '../ai/basic/form';
import { Sparkle } from './AiIcon';

const MAX_SIDE = 1568, TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
/** Read an image file and scale it down in the browser so its longest side is at most 1568 px. */
async function readImage(file: File): Promise<{ block: ImageBlock; url: string }> {
  if (!TYPES.includes(file.type)) throw new Error('Only PNG, JPEG, WebP and GIF images can be attached.');
  const bitmap = await createImageBitmap(file), k = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  let type = file.type, url: string;
  if (k === 1 && file.size < 3_500_000) url = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error('The image could not be read.')); r.readAsDataURL(file); });
  else {
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bitmap.width * k)); c.height = Math.max(1, Math.round(bitmap.height * k));
    c.getContext('2d')!.drawImage(bitmap, 0, 0, c.width, c.height);
    type = file.type === 'image/png' ? 'image/png' : 'image/jpeg'; url = c.toDataURL(type, 0.9);
  }
  bitmap.close?.();
  return { url, block: { type: 'image', source: { type: 'base64', media_type: type, data: url.slice(url.indexOf(',') + 1) } } };
}

export const PRIVACY_TEXT = "Your messages and images go straight from your browser to Anthropic. Nodal has no server and stores nothing. Don't send confidential material.";

export const NANO_TEXT = {
  what: 'Gemini Nano is the small model built into desktop Chrome. It is free, needs no key, and nothing you type or attach leaves your computer.',
  download: 'Chrome downloads it once, about 4 GB, and keeps it for every site that uses it. It needs 22 GB of free disk space. Expect it to be slower than Claude: a few seconds per answer with a good graphics card, longer on a computer without one.',
  missing: 'Gemini Nano is not available in this browser.',
  needs: ['desktop Chrome 148 or later (Windows 10 or 11, macOS 13 or later, Linux, or a Chromebook Plus)', '22 GB of free disk space', 'a graphics card with more than 4 GB of memory, or 16 GB of RAM'],
  scope: 'It builds simple 2D models only: beams, trusses and plane frames. It shows what it read and assumed in a table, and you can type a change to fix anything. For anything else, choose Claude.',
};
type Engine = 'claude' | 'nano';
const readEngine = (): Engine => { try { return localStorage.getItem('nodal.ai.engine') === 'nano' ? 'nano' : 'claude'; } catch { return 'claude'; } };

export default function Assistant(): JSX.Element {
  const saved = loadKey();
  const [key, setKey] = createSignal(saved.key), [remember, setRemember] = createSignal(saved.remembered), [model, setModel] = createSignal(loadModel());
  const [engine, setEngineValue] = createSignal<Engine>(readEngine());
  const [settings, setSettings] = createSignal(engine() === 'claude' && !saved.key), [over, setOver] = createSignal(false);
  const setEngine = (e: Engine) => { setEngineValue(e); try { localStorage.setItem('nodal.ai.engine', e); } catch { /* storage unavailable */ } if (e === 'nano') void checkNano(); };
  if (engine() === 'nano') void checkNano();
  const running = () => engine() === 'nano' ? 'Gemini Nano, on this computer' : `${MODELS.find(m => m.id === model())?.name ?? model()}, from Anthropic`;
  const ready = () => engine() === 'nano' ? nanoState() === 'available' : !!key();
  // The conversation itself lives in src/ai/session.ts, so hiding this panel neither clears it nor stops a turn.
  let list!: HTMLDivElement, input!: HTMLTextAreaElement;
  const scroll = () => requestAnimationFrame(() => { if (list) list.scrollTop = list.scrollHeight; });
  onMount(() => { setScroller(scroll); if (shown.length) scroll(); void restoreChat(); });
  onCleanup(() => setScroller(null));
  const applyKey = (k: string, r: boolean) => { setKey(k.trim()); setRemember(r); saveKey(k, r); };

  const attach = async (files: Iterable<File>) => {
    for (const f of files) {
      if (pending().length >= 4) { toast('At most four images per message.'); break; }
      try { const img = await readImage(f); setPending(p => [...p, img]); } catch (e) { toast((e as Error).message); }
    }
  };
  const startNewChat = () => { newChat(); input?.focus(); };
  const [justSent, setJustSent] = createSignal(false);
  const send = async () => {
    setJustSent(true); setTimeout(() => setJustSent(false), 500);   // a double click on Send must not land on Stop
    if (engine() === 'nano') { if (nanoState() !== 'available') { setSettings(false); void checkNano(); return; } await sendBasic((t, imgs, sig) => readForm(t, imgs, sig), (f, t, sig) => correctForm(f, t, sig)); return; }
    if (await sendMessage(key(), model()) === 'no-key') setSettings(true);
  };
  const usageLine = (u: Usage) => `${(u.input + u.cacheRead + u.cacheWrite).toLocaleString()} tokens in${u.cacheRead ? ` (${u.cacheRead.toLocaleString()} from cache)` : ''}, ${u.output.toLocaleString()} out`;

  return <div class="assistant" classList={{ over: over() }}
    onDragOver={e => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); setOver(true); } }} onDragLeave={() => setOver(false)}
    onDrop={e => { e.preventDefault(); setOver(false); if (e.dataTransfer?.files.length) void attach(e.dataTransfer.files); }}>
    <div class="as-head">
      <span class="as-running" title={`Answers come from ${running()}`}><Sparkle size={14} /><span>{running().split(',')[0]}</span></span>
      <span class="grow" />
      <button class="link" onClick={startNewChat} title="Start a new conversation">New chat</button>
      <button class="link" classList={{ on: settings() }} onClick={() => setSettings(!settings())} aria-expanded={settings()}>Settings</button>
    </div>
    <Show when={settings()}>
      <div class="as-settings" aria-label="AI Assistant settings">
        <label>AI model<select onChange={e => setEngine(e.currentTarget.value as Engine)} aria-label="AI model">
          <option value="claude" selected={engine() === 'claude'}>Claude (your API key)</option>
          <option value="nano" selected={engine() === 'nano'}>Gemini Nano (free, local)</option>
        </select></label>
        <Show when={engine() === 'nano'}><NanoCard useClaude={() => setEngine('claude')} /></Show>
        <Show when={engine() === 'claude'}>
        <label>Anthropic API key<input type="password" autocomplete="off" spellcheck={false} placeholder="sk-ant-…" value={key()} onInput={e => applyKey(e.currentTarget.value, remember())} aria-label="Anthropic API key" /></label>
        <label>Model<select onChange={e => { setModel(e.currentTarget.value); saveModel(e.currentTarget.value); }} aria-label="Model"><For each={MODELS}>{m => <option value={m.id} selected={model() === m.id}>{m.name} ({m.note})</option>}</For></select></label>
        <label class="check"><input type="checkbox" checked={remember()} onChange={e => applyKey(key(), e.currentTarget.checked)} /> Remember key on this device</label>
        <div class="row"><button onClick={() => { forgetKey(); setKey(''); setRemember(false); }}>Forget key</button><a href="https://console.anthropic.com" target="_blank" rel="noopener noreferrer">Get a key at console.anthropic.com</a></div>
        <p class="muted">Your messages, images and the current model are sent to Anthropic using your own API key. Usage is billed to your Anthropic account. Without a key, Nodal never contacts Anthropic. {remember() ? 'The key is stored in this browser until you press Forget key.' : 'The key is kept only until you close this tab.'}</p>
        <p class="muted as-privacy">{PRIVACY_TEXT}</p>
        </Show>
      </div>
    </Show>

    <div class="as-list" ref={list} aria-live="polite">
      <Show when={engine() === 'nano' && nanoState() !== 'available' && !settings()}><NanoCard useClaude={() => { setEngine('claude'); if (!key()) setSettings(true); }} /></Show>
      <Show when={!shown.length}>
        <div class="as-empty">
          <h3>What should it build?</h3>
          <p>Describe a structure, or paste a sketch or a photo of a problem. The assistant builds it from ordinary components that you can then edit.</p>
          <p class="muted">Try one of these:</p>
          <For each={engine() === 'nano' ? ['Simply supported beam, 6 m span, 20 kN/m uniform load.', 'Cantilever, 3 m, 10 kN at the free end.', 'Two-bay, two-story frame, 6 m bays, 3.5 m stories, 20 kN/m on the beams.'] : ['Simply supported steel beam, 6 m span, 20 kN/m uniform load. Show moment and deflection.', 'Cantilever, 3 m, 10 kN at the tip.', 'Portal frame 8 m wide and 4 m high, fixed bases, 15 kN sideways at the eave.']}>{t => <button class="as-hint" onClick={() => { setDraft(t); input.focus(); }}>{t}</button>}</For>
          <p class="muted">Every result comes from Nodal's solver, not from the AI.</p>
        </div>
      </Show>
      <For each={shown}>{(m, i) => <div class="as-msg" classList={{ user: m.role === 'user' }}>
        <Show when={m.images.length}><div class="as-imgs"><For each={m.images}>{u => <img src={u} alt="Attached image" />}</For></div></Show>
        <Show when={m.imagesDropped}><p class="muted">{m.imagesDropped === 1 ? 'An image was attached here; it was not kept when the conversation was stored.' : `${m.imagesDropped} images were attached here; they were not kept when the conversation was stored.`}</p></Show>
        <Show when={m.role === 'user'} fallback={<Markdown text={m.text} />}><Show when={m.text}><p class="as-user">{m.text}</p></Show></Show>
        <Show when={m.form && m.built}><Assumptions i={i()} m={m} /></Show>
        <Show when={m.actions.length}>
          <details class="as-actions"><summary>{m.actions.filter(a => a.ok).length} action{m.actions.filter(a => a.ok).length === 1 ? '' : 's'}{m.actions.some(a => !a.ok) ? `, ${m.actions.filter(a => !a.ok).length} corrected` : ''}: {m.actions.filter(a => a.ok).slice(0, 3).map(a => a.line).join(', ')}{m.actions.length > 3 ? ' …' : ''}</summary>
            <For each={m.actions}>{a => <div classList={{ bad: !a.ok }}>{a.line}</div>}</For></details>
        </Show>
        <Show when={m.busy && !m.text && !m.actions.length}><p class="muted">Thinking…</p></Show>
        <Show when={m.error}><p class="as-error" role="alert">{m.error}<Show when={m.link}> <a href={m.link!.href} target="_blank" rel="noopener noreferrer">{m.link!.label}</a></Show></p></Show>
        <Show when={m.note}><p class="muted">{m.note}</p></Show>
        <Show when={m.undoTo !== undefined}><button class="as-undo" disabled={busy()} onClick={() => undoTurn(i())}>Undo AI changes</button></Show>
        <Show when={m.undone}><p class="muted">Changes undone.</p></Show>
        <Show when={m.usage && !m.busy && (m.usage.input || m.usage.output)}><p class="as-usage">{usageLine(m.usage!)}</p></Show>
      </div>}</For>
      <Show when={status()}><p class="muted pad">{status()}</p></Show>
    </div>
    <Show when={pending().length}><div class="as-imgs pending"><For each={pending()}>{(p, i) => <span><img src={p.url} alt="Image to send" /><button aria-label="Remove image" onClick={() => setPending(l => l.filter((_, j) => j !== i()))}>×</button></span>}</For></div></Show>
    <div class="as-input">
      <textarea ref={input} rows={2} placeholder={engine() === 'nano' ? (!ready() ? 'Gemini Nano is not ready yet (see above)' : currentBasic() >= 0 ? 'Type a change, or describe a new structure…' : 'Describe a beam, frame or truss, or paste a sketch…') : key() ? 'Describe a model, or paste an image…' : 'Enter an API key in Settings to start'} value={draft()} aria-label="Message to the AI Assistant"
        onInput={e => setDraft(e.currentTarget.value)}
        onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); void send(); } }}
        onPaste={e => { const files = [...(e.clipboardData?.files ?? [])].filter(f => f.type.startsWith('image/')); if (files.length) { e.preventDefault(); void attach(files); } }} />
      <div class="row">
        <label class="as-attach" title="Attach an image (or paste or drop one)"><input type="file" accept={TYPES.join(',')} multiple hidden onChange={e => { if (e.currentTarget.files) void attach(e.currentTarget.files); e.currentTarget.value = ''; }} /><svg viewBox="0 0 24 24" class="ico" aria-hidden="true"><path d="M4.5 6.5h15v11h-15zM4.5 15l4.5-4 3.5 3 2.5-2 4.5 4" /><circle cx="15.5" cy="10" r="1.2" /></svg><span class="sr">Attach image</span></label>
        <span class="grow" />
        <Show when={busy()} fallback={<button class="primary" disabled={!draft().trim() && !pending().length} onClick={() => void send()}>Send</button>}><button class="stop" disabled={justSent()} onClick={stop}>Stop</button></Show>
      </div>
    </div>
    <p class="as-foot">AI can make mistakes. Check the model and results before you use them.</p>
    <Show when={over()}><div class="as-drop">Drop an image to attach it</div></Show>
  </div>;
}


/** Gemini Nano: what it is, whether this browser has it, and the one-time download. */
function NanoCard(p: { useClaude: () => void }): JSX.Element {
  return <div class="as-nano">
    <p>{NANO_TEXT.what}</p>
    <Switch>
      <Match when={nanoState() === 'checking'}><p class="muted">Checking this browser…</p></Match>
      <Match when={nanoState() === 'unsupported' || nanoState() === 'unavailable'}>
        <p class="as-warn">{NANO_TEXT.missing}</p>
        <div>It needs:<ul><For each={NANO_TEXT.needs}>{t => <li>{t}</li>}</For></ul></div>
        <button onClick={() => p.useClaude()}>Use Claude instead</button>
      </Match>
      <Match when={nanoState() === 'downloadable'}>
        <p>{NANO_TEXT.download}</p>
        <Show when={nanoError()}><p class="as-warn">The last attempt failed: {nanoError()}</p></Show>
        <button class="primary" onClick={() => downloadNano()}>Download Gemini Nano (about 4 GB)</button>
      </Match>
      <Match when={nanoState() === 'downloading'}>
        <p>Downloading Gemini Nano… {Math.round(nanoProgress() * 100)}%</p>
        <progress max="1" value={nanoProgress()} aria-label="Download progress" />
        <p class="muted">You can keep working. The download goes on in the background.</p>
      </Match>
      <Match when={nanoState() === 'available'}><p><b>Ready on this computer.</b></p></Match>
      <Match when={nanoState() === 'error'}><p class="as-warn">Chrome could not start Gemini Nano: {nanoError()}</p><button onClick={() => downloadNano()}>Try again</button></Match>
    </Switch>
    <p class="muted">{NANO_TEXT.scope}</p>
  </div>;
}

/** What was read and assumed for a model built in the basic mode, what a follow-up changed, and an editor for the values. */
function Assumptions(p: { i: number; m: Shown }): JSX.Element {
  const [editing, setEditing] = createSignal(false);
  const [draftForm, setDraftForm] = createStore<{ f: StructureForm | null }>({ f: null });
  const latest = () => currentBasic() === p.i;
  createEffect(() => { if (!latest()) setEditing(false); });           // a later change makes these values stale
  const open = () => { setDraftForm('f', JSON.parse(JSON.stringify(p.m.form))); setEditing(true); };
  const rebuild = async () => { const f = draftForm.f; setEditing(false); if (f) await rebuildWith(JSON.parse(JSON.stringify(f))); };
  return <div class="as-assume">
    <Show when={p.m.changed?.length}><p class="as-changed"><b>Changed:</b> {p.m.changed!.join('; ')}</p></Show>
    <Show when={!editing()} fallback={<>
      <FormCard form={draftForm.f!} ed={fn => setDraftForm('f', produce(f => { if (f) fn(f); }))} />
      <div class="row"><button class="primary" disabled={busy() || !latest()} onClick={() => void rebuild()}>Rebuild</button><button class="link" onClick={() => setEditing(false)}>Cancel</button></div>
    </>}>
      <table class="as-table" aria-label="What Gemini Nano read and what was assumed"><tbody>
        <For each={describeForm(p.m.form!)}>{r => <tr classList={{ assumed: !!r.assumed }}><th scope="row">{r.label}</th><td>{r.value}<Show when={r.assumed}> <span class="as-tag">assumed</span></Show></td></tr>}</For>
      </tbody></table>
      <Show when={latest() && !p.m.undone}><p class="as-hint">Type a change below, such as "the right support is a roller", or <button class="link" disabled={busy()} onClick={open}>edit the values</button>.</p></Show>
    </Show>
  </div>;
}

/** Sizes a structure of a newly chosen kind needs, where the form has none yet. */
function defaultsFor(f: StructureForm): void {
  if (f.kind === 'frame') { f.bays ||= 1; f.stories ||= 1; f.bay_width_m ||= 6; f.story_height_m ||= 3.5; }
  if (f.kind === 'truss') { f.length_m ||= 12; f.depth_m ||= f.length_m / 8; f.panels ||= 6; }
  if (f.kind === 'continuous_beam') { if (f.spans < 2) f.spans = 2; f.span_m ||= f.length_m || 6; }
  if (f.kind === 'simple_beam' || f.kind === 'cantilever') f.length_m ||= f.span_m || 6;
}

/** The form's fields, for editing the values of the model built last. */
function FormCard(p: { form: StructureForm; ed: (fn: (f: StructureForm) => void) => void }): JSX.Element {
  const ed = p.ed;
  const num = (label: string, unit: string, get: () => number, put: (f: StructureForm, v: number) => void, int = false) =>
    <label class="ff">{label}<span><input type="number" step={int ? 1 : 'any'} min="0" value={get()} aria-label={label}
      onChange={e => { const v = Number(e.currentTarget.value); if (Number.isFinite(v)) ed(f => put(f, int ? Math.round(v) : v)); }} /><em>{unit}</em></span></label>;
  const loads = (dir: PointLoad['direction'], posLabel: string) => <div class="ff-loads">
    <For each={p.form.point_loads.map((l, k) => ({ l, k })).filter(x => x.l.direction === dir)}>{x => <div class="ff-load">
      {num(dir === 'down' ? 'Point load' : 'Sideways load', 'kN', () => x.l.value_kN, (f, v) => { f.point_loads[x.k].value_kN = v; })}
      {num(posLabel, 'm', () => x.l.position_m, (f, v) => { f.point_loads[x.k].position_m = v; })}
      <button class="link" aria-label="Remove this load" onClick={() => ed(f => { f.point_loads.splice(x.k, 1); })}>×</button>
    </div>}</For>
    <button class="link" onClick={() => ed(f => { f.point_loads.push({ value_kN: 10, position_m: dir === 'down' ? (f.kind === 'cantilever' ? f.length_m : f.length_m / 2) : f.stories * f.story_height_m, direction: dir }); })}>+ {dir === 'down' ? 'point load' : 'sideways load'}</button>
  </div>;
  const kind = () => p.form.kind;
  return <div class="as-form" aria-label="The values of the model">
    <label class="ff">Structure<select aria-label="Structure" onChange={e => ed(f => { f.kind = e.currentTarget.value as StructureForm['kind']; defaultsFor(f); if (f.kind === 'cantilever') f.supports = 'fixed_free'; if (f.kind === 'simple_beam' && !['pin_roller', 'pinned_pinned', 'fixed_fixed', 'fixed_pinned', 'pinned_fixed'].includes(f.supports)) f.supports = 'pin_roller'; if (f.kind === 'frame' && f.supports !== 'pinned_bases') f.supports = 'fixed_bases'; })}>
      <For each={['simple_beam', 'cantilever', 'continuous_beam', 'frame', 'truss'] as const}>{v => <option value={v} selected={kind() === v}>{KIND_LABEL[v]}</option>}</For></select></label>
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
