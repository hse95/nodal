import { For, JSX, Show, createEffect, createSignal, onCleanup, onMount } from 'solid-js';
import { FormCard } from './FormCard';
import { phone, setTab } from './phoneMode';
import { readRequest, readChange, outside } from '../ai/basic/reader';
import { toast } from './store';
import type { ImageBlock, Usage } from '../ai/client';
import './attached.css';
import { FileReading, startImport, startOptions } from './importModel';
import { formatOf, IMPORT_TYPES, refusal } from '../io/import/kinds';
import { pdfInfo, pdfNote, pdfSize } from '../ai/pdf-info';
import { fileBlock, inert, modelFacts, TEXT_LIMIT } from '../ai/file-text';
import { project } from './store';
import { MODELS, forgetKey, loadKey, loadModel, saveKey, saveModel } from '../ai/key';
import { Markdown } from './Markdown';
import { shown, draft, setDraft, pending, setPending, busy, status, pendingFiles, setPendingFiles, PendingFile, sendMessage, sendBasic, rebuildWith, currentBasic, stop, newChat, undoTurn, setScroller, restoreChat, Shown } from '../ai/session';
import { describeForm } from '../ai/basic/describe';
import { createStore, produce } from 'solid-js/store';
import type { StructureForm } from '../ai/basic/form';
import { Sparkle } from './AiIcon';
import { assistantAsk } from './assistantMode';
import { ConnectCard, ConnectWork } from './ConnectPanel';
import { readLink, relay } from '../ai/relay';

const MAX_SIDE = 1568, TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name), fileSize = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
const dataUrl = (f: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error(`${f.name} could not be read.`)); r.readAsDataURL(f); });
/** A PDF for the next message. */
async function readPdf(f: File): Promise<PendingFile> {
  pdfSize(f.size); const { pages } = await pdfInfo(await f.arrayBuffer()), url = await dataUrl(new File([f], f.name, { type: 'application/pdf' }));
  return { name: f.name, size: f.size, kind: 'PDF', note: pdfNote(pages), document: { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: url.slice(url.indexOf(',') + 1) }, title: inert(f.name).slice(0, 120) } };
}
/** A model file for the next message: read here; the message carries what Nodal found in it. Of CSV and text files it also carries the text. */
async function readModelFile(f: File): Promise<PendingFile> {
  const kind = formatOf(f.name)!, q = new FileReading(f.name); let facts = '', note = '', open = false, why = '';
  try { const raw = await q.open(f), c = await q.convert(startOptions(raw)); if (kind !== 'CSV' || c.stats.members) { facts = modelFacts(c, raw, project.units); open = true; note = c.stats.members ? `${c.stats.members.toLocaleString('en-US')} members` : c.mesh ? `${c.mesh.closed ? 'closed' : 'open'} surface` : c.stats.plates ? `${c.stats.plates} surfaces` : ''; if (!raw.unit.known) note += ', unit not stated'; } }
  catch (e) { if (kind !== 'CSV' || !f.size) { q.close(); throw e; } why = `Nodal cannot import this file as a model: ${inert((e as Error).message)}`; }
  let text = facts; if (kind === 'CSV') { const t = await f.text(); if (/\u0000/.test(t.slice(0, 2000))) { q.close(); throw new Error(`${f.name} is not a text file.`); } text = [facts || why, `The text of the file${t.length > TEXT_LIMIT ? ` (the first ${TEXT_LIMIT.toLocaleString('en-US')} of ${t.length.toLocaleString('en-US')} characters)` : ''}:`, inert(t.slice(0, TEXT_LIMIT))].filter(Boolean).join('\n'); note = [note, 'text is sent'].filter(Boolean).join(', '); }
  if (!open) q.close();
  return { name: f.name, size: f.size, kind: kind === 'CSV' && /\.txt$/i.test(f.name) ? 'Text' : kind, note, text: fileBlock(f.name, kind === 'CSV' ? 'table or text' : `${kind} model`, text), ...(open ? { model: { name: f.name, raw: q.raw!, options: () => startOptions(q.raw), convert: o => q.convert(o), close: () => q.close() } } : {}) };
}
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

export const PRIVACY_TEXT = "Your messages, images and PDFs go straight from your browser to Anthropic. Of a model file (DXF, IFC, STL, OBJ, 3DM) only the facts that Nodal reads in it are sent. Nodal stores nothing. Don't send confidential material.";

type Engine = 'connect' | 'claude' | 'reader';
/** Claude through Nodal Connect needs a computer: a phone puts the Nodal tab to sleep as soon as Claude is opened. */
const canConnect = () => !!relay() && !phone();
const readEngine = (): Engine => {
  let e = ''; try { e = localStorage.getItem('nodal.ai.engine') ?? ''; } catch { /* storage unavailable */ }
  // On a phone the free choice is the reader, which needs neither a key nor a network.
  if (phone()) return e === 'claude' || (!e && loadKey().key) ? 'claude' : 'reader';
  if (canConnect() && (e === 'connect' || readLink()?.on || (e !== 'claude' && !loadKey().key))) return e === 'claude' ? 'claude' : 'connect';
  return 'claude';
};

/** The ways to use an AI in Nodal, side by side. */
const WAYS: { id: Engine; name: string; text: string; show: () => boolean }[] = [
  { id: 'connect', name: 'Connect to Claude', text: 'Free with any Claude account. You talk in Claude; it builds here. No key.', show: canConnect },
  { id: 'claude', name: 'Claude with an API key', text: 'The chat is inside Nodal. Anthropic bills you for what you use.', show: () => true },
  { id: 'reader', name: 'Free reader', text: 'No AI, works offline. Reads simple sentences about 2D structures.', show: phone },
];

export default function Assistant(): JSX.Element {
  const saved = loadKey();
  const [key, setKey] = createSignal(saved.key), [remember, setRemember] = createSignal(saved.remembered), [model, setModel] = createSignal(loadModel());
  const [engine, setEngineValue] = createSignal<Engine>(readEngine());
  const [settings, setSettings] = createSignal((engine() === 'claude' && !saved.key) || (engine() === 'connect' && !readLink()?.on)), [over, setOver] = createSignal(false);
  const setEngine = (e: Engine) => { setEngineValue(e); try { localStorage.setItem('nodal.ai.engine', e); } catch { /* storage unavailable */ } };
  // The tour shows the assistant with a given engine; the user's own choice in storage stays as it is.
  createEffect(() => { const a = assistantAsk(); if (a) { setEngineValue(a.engine); setSettings(a.settings); } });
  const running = () => engine() === 'connect' ? 'Claude, connected with your Claude account' : engine() === 'reader' ? 'Free reader, no AI' : `${MODELS.find(m => m.id === model())?.name ?? model()}, from Anthropic`;
  // The conversation itself lives in src/ai/session.ts, so hiding this panel neither clears it nor stops a turn.
  let list!: HTMLDivElement, input!: HTMLTextAreaElement;
  const scroll = () => requestAnimationFrame(() => { if (list) list.scrollTop = list.scrollHeight; });
  onMount(() => { setScroller(scroll); if (shown.length) scroll(); void restoreChat(); });
  onCleanup(() => setScroller(null));
  const applyKey = (k: string, r: boolean) => { setKey(k.trim()); setRemember(r); saveKey(k, r); };

  const [reading, setReading] = createSignal<string[]>([]);
  /** Claude can read a file in this panel: it needs the API key. */
  const withKey = () => engine() === 'claude' && !!key();
  const attach = async (files: Iterable<File>) => {
    for (const f of files) {
      // Some systems call a drawing an image (image/vnd.dxf, image/vnd.dwg): the name decides first.
      if (!formatOf(f.name) && f.type.startsWith('image/') && !/vnd\.|dwg|dxf/.test(f.type) && !/\.dwg$/i.test(f.name)) {
        if (engine() === 'connect') { toast('Attach pictures and PDFs in Claude, where you are talking to it.', 6000); continue; }
        if (pending().length >= 4) { toast('At most four images per message.'); break; }
        try { const img = await readImage(f); setPending(p => [...p, img]); } catch (e) { toast((e as Error).message); }
        continue;
      }
      if (isPdf(f) && !withKey()) { toast(engine() === 'connect' ? 'Attach the PDF in Claude, where you are talking to it.' : `Reading a PDF needs Claude, with your own API key in Settings.${relay() ? ` ${phone() ? 'On a computer, you' : 'You'} can also connect your Claude account for free and attach the PDF there.` : ''}`, 9000); continue; }
      const no = isPdf(f) ? '' : refusal(f.name, f.size, phone()); if (no) { toast(`${f.name}: ${no}`, 9000); continue; }
      // Without a key nobody is there to talk about the file: the import window takes it.
      if (!withKey()) { startImport(f); return; }
      if (pendingFiles().length + reading().length >= 5) { toast('At most five files per message.'); break; }
      setReading(l => [...l, f.name]);
      try {
        const p = isPdf(f) ? await readPdf(f) : await readModelFile(f);
        if (p.document && pendingFiles().reduce((s, q) => s + (q.document ? q.size : 0), p.size) > 30e6) throw new Error('At most 30 MB of PDFs per message.');
        setPendingFiles(l => { l.filter(q => q.name === p.name).forEach(q => q.model?.close()); return [...l.filter(q => q.name !== p.name), p]; });
      } catch (e) { toast(`${f.name}: ${(e as Error).message}`, 9000); } finally { setReading(l => { const i = l.indexOf(f.name); return l.filter((_, j) => j !== i); }); }
    }
  };
  const dropFile = (i: number) => { const q = pendingFiles()[i]; q?.model?.close(); setPendingFiles(l => l.filter((_, j) => j !== i)); };
  const startNewChat = () => { newChat(); if (!phone()) input?.focus(); };
  const [justSent, setJustSent] = createSignal(false);
  const send = async () => {
    if (reading().length) { toast('Still reading the file…'); return; }
    setJustSent(true); setTimeout(() => setJustSent(false), 500);   // a double click on Send must not land on Stop
    if (engine() === 'reader') {
      if (pendingFiles().length) { toast('The attached files need Claude. Choose it in Settings, or remove them.', 6000); return; }
      if (pending().length) { toast('Reading a sketch or photo needs Claude. Choose it in Settings, or describe the structure in words.', 6000); return; }
      input?.blur();
      await sendBasic(async t => readRequest(t), async (f, t) => readChange(f, t), { reading: 'Reading your request…', changing: 'Changing the model…', outside }); return;
    }
    if (await sendMessage(key(), model()) === 'no-key') setSettings(true);
  };
  const usageLine = (u: Usage) => `${(u.input + u.cacheRead + u.cacheWrite).toLocaleString()} tokens in${u.cacheRead ? ` (${u.cacheRead.toLocaleString()} from cache)` : ''}, ${u.output.toLocaleString()} out`;

  return <div class="assistant" classList={{ over: over() }}
    onDragOver={e => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); setOver(true); } }} onDragLeave={() => setOver(false)}
    onDrop={e => { e.preventDefault(); setOver(false); if (e.dataTransfer?.files.length) void attach([...e.dataTransfer.files]); }}>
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
        <Show when={engine() === 'reader'}><p class="muted">Rules inside Nodal read simple sentences about 2D beams, cantilevers, continuous beams, trusses and frames. Nothing leaves your phone and it works offline. For sketches, photos, 3D models or anything else, choose Claude.</p></Show>
        <Show when={engine() === 'claude'}>
        <label>Anthropic API key<input type="password" autocomplete="off" spellcheck={false} placeholder="sk-ant-…" value={key()} onInput={e => applyKey(e.currentTarget.value, remember())} aria-label="Anthropic API key" /></label>
        <label>Model<select onChange={e => { setModel(e.currentTarget.value); saveModel(e.currentTarget.value); }} aria-label="Model"><For each={MODELS}>{m => <option value={m.id} selected={model() === m.id}>{m.name} ({m.note})</option>}</For></select></label>
        <label class="check"><input type="checkbox" checked={remember()} onChange={e => applyKey(key(), e.currentTarget.checked)} /> Remember key on this device</label>
        <div class="row"><button onClick={() => { forgetKey(); setKey(''); setRemember(false); }}>Forget key</button><a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener noreferrer">Get a key in the Claude Console</a></div>
        <p class="muted">Your messages, images, PDFs and the current model are sent to Anthropic using your own API key. Usage is billed to your Anthropic account. Without a key, Nodal never contacts Anthropic. {remember() ? 'The key is stored in this browser until you press Forget key.' : 'The key is kept only until you close this tab.'}</p>
        <p class="muted as-privacy">{PRIVACY_TEXT}</p>
        </Show>
      </div>
    </Show>

    <div class="as-list" ref={list} aria-live="polite">
      <Show when={engine() === 'connect'}><Show when={!settings()}><ConnectCard /></Show><ConnectWork /></Show>
      <Show when={!shown.length && engine() !== 'connect'}>
        <div class="as-empty">
          <h3>What should it build?</h3>
          <Show when={engine() !== 'reader'} fallback={<p>Describe a beam, truss or frame in a sentence. To send a photo of a sketch, <button class="link" onClick={() => { setEngine('claude'); setSettings(true); }}>switch to Claude</button>.</p>}><p>Describe a structure, or {phone() ? 'take a photo of a sketch or a problem' : 'paste a sketch or a photo of a problem'}. You can also attach a PDF, a drawing (DXF) or a model (IFC, STL, OBJ, 3DM, CSV). The assistant builds it from ordinary components that you can then edit.</p></Show>
          <Show when={!settings()}><Show when={phone() && relay()}><p class="muted as-oncomputer">On a computer, you can also connect your Claude account for free.</p></Show></Show>
          <p class="muted">Try one of these:</p>
          <For each={engine() !== 'claude' ? ['Simply supported beam, 6 m span, 20 kN/m uniform load.', 'Cantilever, 3 m, 10 kN at the free end.', 'Two-bay, two-story frame, 6 m bays, 3.5 m stories, 20 kN/m on the beams.'] : ['Simply supported steel beam, 6 m span, 20 kN/m uniform load. Show moment and deflection.', 'Cantilever, 3 m, 10 kN at the tip.', 'Portal frame 8 m wide and 4 m high, fixed bases, 15 kN sideways at the eave.']}>{t => <button class="as-hint" onClick={() => { setDraft(t); input.focus(); }}>{t}</button>}</For>
          <p class="muted">Every result comes from Nodal's solver{engine() === 'reader' ? '.' : ', not from the AI.'}</p>
        </div>
      </Show>
      <For each={engine() === 'connect' ? [] : shown}>{(m, i) => <div class="as-msg" classList={{ user: m.role === 'user' }}>
        <Show when={m.images.length}><div class="as-imgs"><For each={m.images}>{u => <img src={u} alt="Attached image" />}</For></div></Show>
        <Show when={m.imagesDropped}><p class="muted">{m.imagesDropped === 1 ? 'An image was attached here; it was not kept when the conversation was stored.' : `${m.imagesDropped} images were attached here; they were not kept when the conversation was stored.`}</p></Show>
        <Show when={m.files?.length}><div class="as-files sent"><For each={m.files}>{f => <div><span class="as-kind">{f.kind}</span><span><b>{f.name}</b><small>{f.note}</small></span></div>}</For></div></Show>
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
    <Show when={pendingFiles().length + reading().length}><div class="as-files">
      <For each={pendingFiles()}>{(f, i) => <div><span class="as-kind">{f.kind}</span><span><b>{f.name}</b><small>{[fileSize(f.size), f.note].filter(Boolean).join(' · ')}</small></span><button aria-label={`Remove ${f.name}`} onClick={() => dropFile(i())}>×</button></div>}</For>
      <For each={reading()}>{n => <div role="status"><span class="as-kind">…</span><span><b>{n}</b><small>Reading the file</small></span></div>}</For>
      <Show when={pendingFiles().some(f => f.document)}><p>PDFs are sent to Anthropic, and again with each later step of this chat, mostly at the lower cached rate. Anthropic bills you for them.</p></Show>
      <Show when={pendingFiles().some(f => f.text)}><details onToggle={e => { if (e.currentTarget.open) e.currentTarget.scrollIntoView({ block: 'start' }); }}><summary>Model files stay in your browser. Anthropic gets this text:</summary><pre>{pendingFiles().map(f => f.text ?? '').filter(Boolean).join('\n\n')}</pre></details></Show>
    </div></Show>
    <div class="as-input">
      <textarea ref={input} rows={2} placeholder={engine() === 'reader' ? (currentBasic() >= 0 ? 'Type a change, or a new structure…' : '6 m beam, 20 kN/m…') : key() ? 'Describe a model, or attach a file…' : 'Enter an API key in Settings to start'} value={draft()} aria-label="Message to the AI Assistant"
        onInput={e => setDraft(e.currentTarget.value)}
        onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); void send(); } }}
        onPaste={e => { const files = [...(e.clipboardData?.files ?? [])].filter(f => f.type.startsWith('image/') || isPdf(f) || !!formatOf(f.name)); if (files.length) { e.preventDefault(); void attach(files); } }} />
      <div class="row">
        <label class="as-attach" title={engine() === 'reader' || !key() ? 'Import a model file, or attach a picture' : 'Attach a picture, a PDF or a model file (or paste or drop it)'}><input type="file" accept={phone() ? undefined : [...TYPES, '.pdf', IMPORT_TYPES].join(',')} multiple hidden onChange={e => { const l = [...(e.currentTarget.files ?? [])]; e.currentTarget.value = ''; void attach(l); }} /><svg viewBox="0 0 24 24" class="ico" aria-hidden="true"><path d="m8 12.5 6.2-6.2a3 3 0 0 1 4.2 4.2l-7.8 7.8a4.8 4.8 0 0 1-6.8-6.8L11.5 4" /></svg><span class="sr">Attach files</span></label>
        <span class="grow" />
        <Show when={busy()} fallback={<button class="primary" disabled={(!draft().trim() && !pending().length && !pendingFiles().length) || reading().length > 0} onClick={() => void send()}>Send</button>}><button class="stop" disabled={justSent()} onClick={stop}>Stop</button></Show>
      </div>
    </div>
    </Show>
    <p class="as-foot">{engine() === 'reader' ? 'Check what was read before you use the results.' : 'AI can make mistakes. Check the model and results before you use them.'}</p>
    <Show when={over()}><div class="as-drop">{engine() === 'connect' ? 'Drop a model file to import it. Attach pictures and PDFs in Claude, where you are talking to it' : withKey() ? 'Drop a picture, a PDF or a model file to attach it' : 'Drop a model file to import it, or a picture to attach it'}</div></Show>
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
