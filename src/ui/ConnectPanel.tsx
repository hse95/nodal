/** Nodal Connect in the assistant panel: how to connect Claude, whether it is connected, and what it did. */
import { For, JSX, Match, Show, Switch, createSignal, onMount } from 'solid-js';
import { apps, disconnect, paused, setPaused, start, state, undoWork, work } from '../ai/connect';
import { claudeLink, readLink, relay } from '../ai/relay';
import { toast } from './store';

const names = () => { const n = [...new Set(apps().map(a => a.name))]; return n.length ? n.join(' and ') : 'Claude'; };
const it = () => names().replace(/^An app/, 'the app');
export function ConnectCard(): JSX.Element {
  const [linked, setLinked] = createSignal(!!readLink()?.on);
  onMount(() => { if (linked()) start(); });
  window.addEventListener('storage', () => setLinked(!!readLink()?.on));
  const copy = async () => { try { await navigator.clipboard.writeText(relay() + '/mcp'); toast('Address copied.'); } catch { toast(relay() + '/mcp', 10_000); } };
  const end = async () => { await disconnect(); setLinked(false); toast('Disconnected. To remove Nodal from Claude too, open Connectors in Claude\'s settings.', 7000); };
  return <div class="as-nano as-connect">
    <Show when={linked() && (state() !== 'on' || apps().length > 0)} fallback={<>
      <p>Use the Claude you already have. No API key and nothing to install; it works with a free Claude account too and counts toward the limits of your plan.</p>
      <ol><li>Click the button. Claude opens with everything filled in. Confirm with <b>Add</b> (after <b>Continue</b>, if it asks), then click <b>Connect</b>.</li><li>Click <b>Allow</b> on the Nodal page that opens. You do this once.</li><li>Keep this tab open and ask Claude, for example: <i>“In Nodal, build a portal frame 8 m wide and 4 m high with fixed bases and 15 kN sideways at the eave.”</i> You can attach a sketch there.</li></ol>
      <a class="as-go" href={claudeLink()} target="_blank" rel="noopener">Connect to Claude</a>
      <details><summary>If it does not work</summary><p>A free Claude account can have one connector of this kind: remove another one first. In an account of a company or school, an owner has to add Nodal for everyone. If Claude opens without the form, click <b>Add</b> and then <b>Add custom connector</b> there, and paste this address:</p><div class="row"><code>{relay()}/mcp</code><button onClick={() => void copy()}>Copy</button></div></details>
      <details><summary>Other apps</summary><p>Any app that takes MCP servers by address can connect, such as Claude Code, with the address above. ChatGPT allows this on some of its plans only.</p></details>
      <p class="muted">What Claude asks and what Nodal answers (the model and its results) pass through a relay at Cloudflare, which stores no models. Nothing is sent before you click Allow. Don't use it for confidential work.</p>
    </>}>
      <p class="as-state" data-state={paused() ? 'paused' : state()}><i /><Switch>
        <Match when={paused()}><b>Paused.</b> {names()} cannot change anything.</Match>
        <Match when={state() === 'on'}><b>{names()} is connected.</b></Match>
        <Match when={state() === 'lost'}><b>No connection.</b> Trying again…</Match>
        <Match when={true}><b>Connecting…</b></Match></Switch></p>
      <p class="muted">Keep this tab open and talk to {it()}, on this computer or on your phone. Put the two windows side by side to watch it build.</p>
      <div class="row"><button onClick={() => setPaused(!paused())}>{paused() ? 'Resume' : 'Pause'}</button><button onClick={() => void end()}>Disconnect</button><a href="https://claude.ai/new" target="_blank" rel="noopener">Open Claude</a></div>
    </Show>
  </div>;
}

/** What the connected app did, one block for each stretch of work, the newest at the end. */
export function ConnectWork(): JSX.Element {
  const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return <For each={work}>{(w, i) => { const ok = () => w.actions.filter(a => a.ok).length, bad = () => w.actions.length - ok(); return <div class="as-msg as-work">
    <p><b>{w.app}</b> <span class="muted">{time(w.at)}{w.busy ? ', working…' : ''}</span></p>
    <Show when={w.actions.length}><details class="as-actions" open={w.busy}><summary>{ok()} action{ok() === 1 ? '' : 's'}{bad() ? `, ${bad()} rejected` : ''}</summary><For each={w.actions}>{a => <div classList={{ bad: !a.ok }}>{a.line}</div>}</For></details></Show>
    <Show when={w.undoTo !== undefined && w.actions.some(a => a.ok)}><button class="as-undo" disabled={w.busy} onClick={() => undoWork(i())}>Undo these changes</button></Show>
    <Show when={w.undone}><p class="muted">Changes undone.</p></Show>
  </div>; }}</For>;
}
