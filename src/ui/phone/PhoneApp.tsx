/**
 * Nodal on a phone: one thing at a time, with the five parts in a bar at the thumb. The project, the solver, the
 * canvas, the 3D view and the assistant are the same as on the desktop; only the way they are arranged and touched
 * is different. Loaded only on phones.
 */
import { createEffect, createSignal, For, JSX, lazy, onCleanup, onMount, Show, Suspense } from 'solid-js';
import './phone.css';
import { cancelSolver } from '../workers';
import { engine, project, redo, runTick, solvingNode, toastAction, ui, undo } from '../store';
import { Sparkle } from '../AiIcon';
import { UiIcon, UiName } from '../UiIcon';
import { PhoneTab, setTab, tab } from '../phoneMode';
import { ComparePanel } from '../ComparePanel';
import { ModelTab } from './ModelTab';
import { GraphTab } from './GraphTab';
import { NewTab } from './NewTab';
import { MoreTab, shareModel } from './MoreTab';
import { InstallCard, installed } from './install';
import { markSeen, seen } from './values';
import { setForm } from '../quick';

const Assistant = lazy(() => import('../Assistant'));
export interface Actions { openFile: () => void; importGeometry: () => void; exportAs: (kind: string) => void; setTheme: (t: 'light' | 'dark') => void; version: string }
const TABS: [PhoneTab, string, UiName | null][] = [['model', 'Model', 'box'], ['graph', 'Graph', 'graph'], ['new', 'New', 'plus'], ['assistant', 'Assistant', null], ['more', 'More', 'more']];

export default function PhoneApp(p: { a: Actions; dialogs: JSX.Element }): JSX.Element {
  let root!: HTMLDivElement;
  const turnedNow = () => window.innerWidth > window.innerHeight && window.innerHeight < 520;
  const [turned, setTurned] = createSignal(turnedNow()), [typing, setTyping] = createSignal(false);
  onMount(() => {
    document.documentElement.classList.add('is-phone');
    const vv = window.visualViewport;
    // The keyboard of an iPhone slides over the page instead of making it smaller. While it is up, the app takes the
    // size and place of what is left to see, so that the field being typed in stays above it.
    // iPhones also report a smaller window then, so "is the keyboard up" is judged against the height before typing.
    let full = vv?.height ?? window.innerHeight;
    const field = () => { const e = document.activeElement as HTMLInputElement | null; return e?.matches('textarea, input:not([type=range]):not([type=checkbox]):not([type=file]):not([type=color])') ? e : null; };
    const fit = () => {
      const f = field(), h = vv?.height ?? window.innerHeight, open = !!vv && !!f && full - h > 120;
      if (!f) { full = h; setTurned(turnedNow()); }
      root.style.height = open ? h + 'px' : ''; root.style.top = open ? vv!.offsetTop + 'px' : '';
      if (typing() && !open) window.scrollTo(0, 0);
      const opened = open && !typing(); setTyping(open);
      if (opened && !f!.closest('.as-input')) setTimeout(() => f!.scrollIntoView({ block: 'center' }), 60);
    };
    const after = () => setTimeout(fit, 0), round = () => { field()?.blur(); after(); };
    const stop = (e: Event) => e.preventDefault();                                 // no zooming of the page itself: the canvas and the 3D view zoom
    // Dragging the graph, the picture or a panel is ours alone: without this, a quick drag also starts the browser's own
    // scrolling glide, which swallows the next tap. Small wobbles of a tap are left to the browser.
    let x0 = 0, y0 = 0;
    const first = (e: TouchEvent) => { const t = e.touches[0]; if (t && e.touches.length === 1) { x0 = t.clientX; y0 = t.clientY; } };
    const drag = (e: TouchEvent) => { const t = e.touches[0]; if (e.cancelable && t && (e.touches.length > 1 || Math.hypot(t.clientX - x0, t.clientY - y0) > 8) && (e.target as HTMLElement).closest?.('.canvas, .viewport, .ph-sheet-head, .ph-popup-head')) e.preventDefault(); };
    document.addEventListener('touchstart', first, { passive: true }); document.addEventListener('touchmove', drag, { passive: false });
    vv?.addEventListener('resize', fit); vv?.addEventListener('scroll', fit); window.addEventListener('resize', fit); document.addEventListener('focusout', after); window.addEventListener('orientationchange', round); document.addEventListener('gesturestart', stop, { passive: false });
    onCleanup(() => { vv?.removeEventListener('resize', fit); vv?.removeEventListener('scroll', fit); window.removeEventListener('resize', fit); document.removeEventListener('focusout', after); window.removeEventListener('orientationchange', round); document.removeEventListener('gesturestart', stop); document.removeEventListener('touchstart', first); document.removeEventListener('touchmove', drag); document.documentElement.classList.remove('is-phone'); });
    // Ask the browser not to clear the saved work when space runs low.
    void navigator.storage?.persist?.().catch(() => undefined);
  });
  createEffect(() => { const dark = ui.theme === 'dark'; document.querySelectorAll('meta[name="theme-color"]').forEach(m => m.setAttribute('content', dark ? '#191d23' : '#fbfaf8')); });
  const wrong = () => { runTick(); return project.graph.nodes.filter(n => engine.status(n.id).state === 'error').length; };
  const go = (t: PhoneTab) => { (document.activeElement as HTMLElement | null)?.blur?.(); if (t === 'new' && tab() === 'new') setForm(null); if (tab() === t) document.querySelector('.ph-page')?.scrollTo({ top: 0, behavior: 'smooth' }); setTab(t); };
  return <div class="phone" ref={root} classList={{ turned: turned(), typing: typing() }} style={{ '--ts': String(ui.textScale * 1.22), '--pt': String(ui.textScale) }}>
    <Show when={tab() === 'model' || tab() === 'graph'}><header class="ph-top">
      <button class="ph-title" onClick={() => go('more')} aria-label={`Project ${project.name}. Open its settings.`}><b>{project.name || 'Untitled'}</b>
        <Show when={solvingNode()} fallback={<Show when={wrong()}><small class="bad">{wrong()} {wrong() === 1 ? 'problem' : 'problems'}</small></Show>}><small>Solving…</small></Show></button>
      <Show when={solvingNode()}><button class="ph-key text" onClick={() => { cancelSolver(); engine.cancel(); }}>Stop</button></Show>
      <button class="ph-key" aria-label="Undo" onClick={undo}><UiIcon name="undo" size={24} /></button><button class="ph-key" aria-label="Redo" onClick={redo}><UiIcon name="redo" size={24} /></button><button class="ph-key" aria-label="Share" onClick={() => void shareModel()}><UiIcon name="share" size={24} /></button>
    </header></Show>
    <main class="ph-main">
      <section class="ph-pane" classList={{ on: tab() === 'model' }} aria-hidden={tab() !== 'model'}><ModelTab turned={turned()} />
        <Show when={tab() === 'model' && !installed() && !seen().install && !typing() && ui.toast === '' && !ui.dialog && !ui.pick}><LaterCard /></Show></section>
      <section class="ph-pane" classList={{ on: tab() === 'graph' }} aria-hidden={tab() !== 'graph'}><GraphTab turned={turned()} /></section>
      <Show when={tab() === 'new'}><section class="ph-pane on scroll"><NewTab /></section></Show>
      <Show when={tab() === 'more'}><section class="ph-pane on scroll"><MoreTab a={p.a} /></section></Show>
      <Show when={tab() === 'assistant'}><section class="ph-pane on ph-ai"><Suspense fallback={<p class="muted pad">Loading…</p>}><Assistant /></Suspense></section></Show>
    </main>
    <nav class="ph-tabs" aria-label="Parts of Nodal"><For each={TABS}>{([t, name, icon]) => <button classList={{ on: tab() === t }} aria-current={tab() === t ? 'page' : undefined} onClick={() => go(t)}><Show when={icon} fallback={<Sparkle size={26} />}><UiIcon name={icon!} size={26} /></Show><span>{name}</span><Show when={t === 'graph' && wrong()}><i class="ph-badge">{wrong()}</i></Show></button>}</For></nav>
    <Show when={ui.toast}><div class="toast ph-toast" role="alert"><span>{ui.toast}</span><Show when={toastAction()}>{a => <button class="toast-act" onClick={() => a().run()}>{a().label}</button>}</Show></div></Show>
    <ComparePanel />
    {p.dialogs}
  </div>;
}

/** The Home Screen steps, offered once, after there has been something to see for a while. */
function LaterCard(): JSX.Element {
  const [ready, setReady] = createSignal(false);
  const t = setTimeout(() => setReady(true), 45_000); onCleanup(() => clearTimeout(t));
  return <Show when={ready()}><div class="ph-later"><InstallCard onClose={() => markSeen('install')} /></div></Show>;
}
