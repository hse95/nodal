import { For, JSX, Match, Show, Switch, createEffect, createSignal, onCleanup, onMount } from 'solid-js';
import { FormCard } from './FormCard';
import { phone, setTab } from './phoneMode';
import { readRequest, readChange, outside } from '../ai/basic/reader';
import { toast } from './store';
import type { ImageBlock, Usage } from '../ai/client';
import { MODELS, forgetKey, loadKey, loadModel, saveKey, saveModel } from '../ai/key';
import { Markdown } from './Markdown';
import { shown, draft, setDraft, pending, setPending, busy, status, sendMessage, sendBasic, rebuildWith, currentBasic, stop, newChat, undoTurn, setScroller, restoreChat, Shown } from '../ai/session';
import { nanoState, nanoProgress, nanoError, checkNano, downloadNano, readForm, correctForm } from '../ai/nano';
import { describeForm } from '../ai/basic/describe';
import { createStore, produce } from 'solid-js/store';
import type { StructureForm } from '../ai/basic/form';
import { Sparkle } from './AiIcon';
import { assistantAsk } from './assistantMode';
import { ConnectCard, ConnectWork } from './ConnectPanel';
import { readLink, relay } from '../ai/relay';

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

export const PRIVACY_TEXT = "Your messages and images go straight from your browser to Anthropic. Nodal stores nothing. Don't send confidential material.";

export const NANO_TEXT = {
  what: 'Gemini Nano is the small model built into desktop Chrome. It is free, needs no key, and nothing you type or attach leaves your computer.',
  download: 'Chrome downloads it once, about 4 GB, and keeps it for every site that uses it. It needs 22 GB of free disk space. Expect it to be slower than Claude: a few seconds per answer with a good graphics card, longer on a computer without one.',
  missing: 'Gemini Nano is not available in this browser.',
  needs: ['desktop Chrome 148 or later (Windows 10 or 11, macOS 13 or later, Linux, or a Chromebook Plus)', '22 GB of free disk space', 'a graphics card with more than 4 GB of memory, or 16 GB of RAM'],
  scope: 'It builds simple 2D models only: beams, trusses and plane frames. It shows what it read and assumed in a table, and you can type a change to fix anything. For anything else, choose Claude.',
};
type Engine = 'connect' | 'claude' | 'nano' | 'reader';
/** Claude through Nodal Connect needs a computer: a phone puts the Nodal tab to sleep as soon as Claude is opened. */
const canConnect = () => !!relay() && !phone();
const readEngine = (): Engine => {
  let e = ''; try { e = localStorage.getItem('nodal.ai.engine') ?? ''; } catch { /* storage unavailable */ }
  // No phone browser has a built-in model. There the free choice is the reader, which needs neither a key nor a network.
  if (phone()) return e === 'claude' || (!e && loadKey().key) ? 'claude' : 'reader';
  if (e === 'nano') return 'nano';
  if (canConnect() && (e === 'connect' || readLink()?.on || (!e && !loadKey().key))) return e === 'claude' ? 'claude' : 'connect';
  return 'claude';
};

/** The ways to use an AI in Nodal, side by side. Two of them cost nothing beyond what a person already has. */
const WAYS: { id: Engine; name: string; text: string; show: () => boolean }[] = [
  { id: 'connect', name: 'Connect to Claude', text: 'Free with any Claude account. You talk in Claude; it builds here. No key.', show: canConnect },
  { id: 'claude', name: 'Claude with an API key', text: 'The chat is inside Nodal. Anthropic bills you for what you use.', show: () => true },
  { id: 'nano', name: 'Gemini Nano', text: 'Free, on your computer. Simple 2D beams, trusses and frames only.', show: () => !phone() },
  { id: 'reader', name: 'Free reader', text: 'No AI, works offline. Reads simple sentences about 2D structures.', show: phone },
];

export default function Assistant(): JSX.Element {
  const saved = loadKey();
  const [key, setKey] = createSignal(saved.key), [remember, setRemember] = createSignal(saved.remembered), [model, setModel] = createSignal(loadModel());
  const [engine, setEngineValue] = createSignal<Engine>(readEngine());
  const [settings, setSettings] = createSignal((engine() === 'claude' && !saved.key) || (engine() === 'connect' && !readLink()?.on)), [over, setOver] = createSignal(false);
  const setEngine = (e: Engine) => { setEngineValue(e); try { localStorage.setItem('nodal.ai.engine', e); } catch { /* storage unavailable */ } if (e === 'nano') void checkNano(); };
  if (engine() === 'nano') void checkNano();
  // The tour shows the assistant with a given engine; the user's own choice in storage stays as it is.
  createEffect(() => { const a = assistantAsk(); if (a) { setEngineValue(a.engine); setSettings(a.settings); if (a.engine === 'nano') void checkNano(); } });
  const running = () => engine() === 'connect' ? 'Claude, connected with your Claude account' : engine() === 'reader' ? 'Free reader, no AI' : engine() === 'nano' ? 'Gemini Nano, on this computer' : `${MODELS.find(m => m.id === model())?.name ?? model()}, from Anthropic`;
  const ready = () => engine() === 'reader' ? true : engine() === 'nano' ? nanoState() === 'available' : !!key();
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
  const startNewChat = () => { newChat(); if (!phone()) input?.focus(); };
  const [justSent, setJustSent] = createSignal(false);
  const send = async () => {
    setJustSent(true); setTimeout(() => setJustSent(false), 500);   // a double click on Send must not land on Stop
    if (engine() === 'reader') {
      if (pending().length) { toast('Reading a sketch or photo needs Claude. Choose it in Settings, or describe the structure in words.', 6000); return; }
      input?.blur();
      await sendBasic(async t => readRequest(t), async (f, t) => readChange(f, t), { reading: 'Reading your request…', changing: 'Changing the model…', outside }); return;
    }
    if (engine() === 'nano') { if (nanoState() !== 'available') { setSettings(false); void checkNano(); return; } await sendBasic((t, imgs, sig) => readForm(t, imgs, sig), (f, t, sig) => correctForm(f, t, sig)); return; }
    if (await sendMessage(key(), model()) === 'no-key') setSettings(true);
  };
  const usageLine = (u: Usage) => `${(u.input + u.cacheRead + u.cacheWrite).toLocaleString()} tokens in${u.cacheRead ? ` (${u.cacheRead.toLocaleString()} from cache)` : ''}, ${u.output.toLocaleString()} out`;

  return <div class="assistant" classList={{ over: over() }}
    onDragOver={e => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); setOver(true); } }} onDragLeave={() => setOver(false)}
    onDrop={e => { e.preventDefault(); setOver(false); if (e.dataTransfer?.files.length && engine() !== 'connect') void attach(e.dataTransfer.files); }}>
    <div class="as-head">
      <span class="as-running" title={`Answers come from ${running()}`}><Sparkle size={14} /><span>{running().split(',')[0]}</span></span>
      <span class="grow" />
      <Show when={engine() !== 'connect'}><button class="link" onClick={startNewChat} title="Start a new conversation">New chat</button></Show>
      <button class="link" classList={{ on: settings() }} onClick={() => setSettings(!settings())} aria-expanded={settings()}>Settings</button>
    </div>
    <Show when={settings()}>
      <div class="as-settings" aria-label="AI Assistant settings">
        <div class="as-ways" role="radiogroup" aria-label="AI model"><For each={WAYS.filter(w => w.show())}>{w => <button role="radio" data-engine={w.id} aria-checked={engine() === w.id} classList={{ on: engine() === w.id }} onClick={() => setEngine(w.id)}><b>{w.name}</b><span>{w.text}</span></button>}</For></div>
        <Show when={phone() && relay()}><p class="muted as-oncomputer">On a computer, you can also connect your Claude account for free.</p></Show>
        <Show when={engine() === 'connect'}><ConnectCard /></Show>
        <Show when={engine() === 'nano'}><NanoCard useClaude={() => setEngine('claude')} /></Show>
        <Show when={engine() === 'reader'}><p class="muted">Rules inside Nodal read simple sentences about 2D beams, cantilevers, continuous beams, trusses and frames. Nothing leaves your phone and it works offline. For sketches, photos, 3D models or anything else, choose Claude.</p></Show>
        <Show when={engine() === 'claude'}>
        <label>Anthropic API key<input type="password" autocomplete="off" spellcheck={false} placeholder="sk-ant-…" value={key()} onInput={e => applyKey(e.currentTarget.value, remember())} aria-label="Anthropic API key" /></label>
        <label>Model<select onChange={e => { setModel(e.currentTarget.value); saveModel(e.currentTarget.value); }} aria-label="Model"><For each={MODELS}>{m => <option value={m.id} selected={model() === m.id}>{m.name} ({m.note})</option>}</For></select></label>
        <label class="check"><input type="checkbox" checked={remember()} onChange={e => applyKey(key(), e.currentTarget.checked)} /> Remember key on this device</label>
        <div class="row"><button onClick={() => { forgetKey(); setKey(''); setRemember(false); }}>Forget key</button><a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener noreferrer">Get a key in the Claude Console</a></div>
        <p class="muted">Your messages, images and the current model are sent to Anthropic using your own API key. Usage is billed to your Anthropic account. Without a key, Nodal never contacts Anthropic. {remember() ? 'The key is stored in this browser until you press Forget key.' : 'The key is kept only until you close this tab.'}</p>
        <p class="muted as-privacy">{PRIVACY_TEXT}</p>
        </Show>
      </div>
    </Show>

    <div class="as-list" ref={list} aria-live="polite">
      <Show when={engine() === 'nano' && nanoState() !== 'available' && !settings()}><NanoCard useClaude={() => { setEngine('claude'); if (!key()) setSettings(true); }} /></Show>
      <Show when={engine() === 'connect'}><Show when={!settings()}><ConnectCard /></Show><ConnectWork /></Show>
      <Show when={!shown.length && engine() !== 'connect'}>
        <div class="as-empty">
          <h3>What should it build?</h3>
          <Show when={engine() !== 'reader'} fallback={<p>Describe a beam, truss or frame in a sentence. To send a photo of a sketch, <button class="link" onClick={() => { setEngine('claude'); setSettings(true); }}>switch to Claude</button>.</p>}><p>Describe a structure, or {phone() ? 'take a photo of a sketch or a problem' : 'paste a sketch or a photo of a problem'}. The assistant builds it from ordinary components that you can then edit.</p></Show>
          <Show when={!settings()}><Show when={phone() && relay()}><p class="muted as-oncomputer">On a computer, you can also connect your Claude account for free.</p></Show></Show>
          <p class="muted">Try one of these:</p>
          <For each={engine() !== 'claude' ? ['Simply supported beam, 6 m span, 20 kN/m uniform load.', 'Cantilever, 3 m, 10 kN at the free end.', 'Two-bay, two-story frame, 6 m bays, 3.5 m stories, 20 kN/m on the beams.'] : ['Simply supported steel beam, 6 m span, 20 kN/m uniform load. Show moment and deflection.', 'Cantilever, 3 m, 10 kN at the tip.', 'Portal frame 8 m wide and 4 m high, fixed bases, 15 kN sideways at the eave.']}>{t => <button class="as-hint" onClick={() => { setDraft(t); input.focus(); }}>{t}</button>}</For>
          <p class="muted">Every result comes from Nodal's solver{engine() === 'reader' ? '.' : ', not from the AI.'}</p>
        </div>
      </Show>
      <For each={engine() === 'connect' ? [] : shown}>{(m, i) => <div class="as-msg" classList={{ user: m.role === 'user' }}>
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
        <Show when={phone() && !m.busy && (m.built || m.undoTo !== undefined) && !m.undone}><button class="as-see" onClick={() => { input?.blur(); setTab('model'); }}>Show the model</button></Show>
        <Show when={m.undoTo !== undefined}><button class="as-undo" disabled={busy()} onClick={() => undoTurn(i())}>{engine() === 'reader' ? 'Undo' : 'Undo AI changes'}</button></Show>
        <Show when={m.undone}><p class="muted">Changes undone.</p></Show>
        <Show when={m.usage && !m.busy && (m.usage.input || m.usage.output)}><p class="as-usage">{usageLine(m.usage!)}</p></Show>
      </div>}</For>
      <Show when={status()}><p class="muted pad">{status()}</p></Show>
    </div>
    <Show when={engine() !== 'connect'}>
    <Show when={pending().length}><div class="as-imgs pending"><For each={pending()}>{(p, i) => <span><img src={p.url} alt="Image to send" /><button aria-label="Remove image" onClick={() => setPending(l => l.filter((_, j) => j !== i()))}>×</button></span>}</For></div></Show>
    <div class="as-input">
      <textarea ref={input} rows={2} placeholder={engine() === 'reader' ? (currentBasic() >= 0 ? 'Type a change, or a new structure…' : '6 m beam, 20 kN/m…') : engine() === 'nano' ? (!ready() ? 'Gemini Nano is not ready yet (see above)' : currentBasic() >= 0 ? 'Type a change, or describe a new structure…' : 'Describe a beam, frame or truss, or paste a sketch…') : key() ? 'Describe a model, or paste an image…' : 'Enter an API key in Settings to start'} value={draft()} aria-label="Message to the AI Assistant"
        onInput={e => setDraft(e.currentTarget.value)}
        onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); void send(); } }}
        onPaste={e => { const files = [...(e.clipboardData?.files ?? [])].filter(f => f.type.startsWith('image/')); if (files.length) { e.preventDefault(); void attach(files); } }} />
      <div class="row">
        <label class="as-attach" classList={{ off: engine() === 'reader' }} title="Attach an image (or paste or drop one)"><input type="file" accept={TYPES.join(',')} multiple hidden onChange={e => { if (e.currentTarget.files) void attach(e.currentTarget.files); e.currentTarget.value = ''; }} /><svg viewBox="0 0 24 24" class="ico" aria-hidden="true"><path d="M4.5 6.5h15v11h-15zM4.5 15l4.5-4 3.5 3 2.5-2 4.5 4" /><circle cx="15.5" cy="10" r="1.2" /></svg><span class="sr">Attach image</span></label>
        <span class="grow" />
        <Show when={busy()} fallback={<button class="primary" disabled={!draft().trim() && !pending().length} onClick={() => void send()}>Send</button>}><button class="stop" disabled={justSent()} onClick={stop}>Stop</button></Show>
      </div>
    </div>
    </Show>
    <p class="as-foot">{engine() === 'reader' ? 'Check what was read before you use the results.' : 'AI can make mistakes. Check the model and results before you use them.'}</p>
    <Show when={over()}><div class="as-drop">{engine() === 'connect' ? 'Attach images in Claude, where you are talking to it' : 'Drop an image to attach it'}</div></Show>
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
      <table class="as-table" aria-label="What was read and what was assumed"><tbody>
        <For each={describeForm(p.m.form!)}>{r => <tr classList={{ assumed: !!r.assumed }}><th scope="row">{r.label}</th><td>{r.value}<Show when={r.assumed}> <span class="as-tag">assumed</span></Show></td></tr>}</For>
      </tbody></table>
      <Show when={latest() && !p.m.undone}><p class="as-hint">Type a change below, such as "the right support is a roller", or <button class="link" disabled={busy()} onClick={open}>edit the values</button>.</p></Show>
    </Show>
  </div>;
}
