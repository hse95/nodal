/**
 * Panels that slide over the bottom of a phone screen. `Sheet` stays (the sliders under the 3D view) and rests at
 * three heights: just its header, about half, or almost full. `Popup` comes and goes (lists, a component's settings):
 * pull it down or tap Done to close it.
 */
import { createSignal, JSX, onCleanup, onMount, Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import { UiIcon } from '../UiIcon';

export type Detent = 'low' | 'half' | 'full';
/** Follow a finger on a sheet's header. `move` gets the distance down; `end` the distance and the speed in px/ms. */
function pull(e: PointerEvent, move: (dy: number) => void, end: (dy: number, v: number, moved: boolean) => void): void {
  if ((e.target as HTMLElement).closest('input, select, textarea')) return;
  const y0 = e.clientY; let last = y0, t = e.timeStamp, v = 0, moved = false;
  const mv = (ev: PointerEvent) => { const dy = ev.clientY - y0; if (!moved && Math.abs(dy) < 6) return; moved = true; const dt = Math.max(1, ev.timeStamp - t); v = 0.6 * v + 0.4 * (ev.clientY - last) / dt; last = ev.clientY; t = ev.timeStamp; move(dy); };
  const up = (ev: PointerEvent) => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); end(ev.type === 'pointercancel' ? 0 : ev.clientY - y0, v, moved); };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
}

/** The heights a sheet rests at, for a parent of height `H`. */
export const restHeights = (H: number): Record<Detent, number> => ({ low: 64, half: Math.round(Math.min(H * 0.47, 420)), full: Math.max(200, H - 60) });

export function Sheet(p: { at: Detent; onAt: (d: Detent) => void; onHeight: (px: number) => void; head: JSX.Element; label: string; children: JSX.Element }): JSX.Element {
  let el!: HTMLElement;
  const [H, setH] = createSignal(600), [dragged, setDragged] = createSignal<number | null>(null);
  onMount(() => { const ro = new ResizeObserver(() => { setH(el.parentElement!.clientHeight); p.onHeight(restHeights(el.parentElement!.clientHeight)[p.at]); }); ro.observe(el.parentElement!); onCleanup(() => ro.disconnect()); });
  const height = () => dragged() ?? restHeights(H())[p.at];
  const go = (d: Detent) => { setDragged(null); p.onAt(d); p.onHeight(restHeights(H())[d]); };
  const down = (e: PointerEvent) => {
    const h0 = height(), rest = restHeights(H()), order: Detent[] = ['low', 'half', 'full'];
    pull(e, dy => setDragged(Math.min(rest.full, Math.max(rest.low, h0 - dy))), (dy, v, moved) => {
      if (!moved) return;                                                        // a tap: the buttons in the header handle it
      const h = h0 - dy - v * 140;                                                // where a flick would carry it
      go(order.reduce((a, b) => (Math.abs(rest[b] - h) < Math.abs(rest[a] - h) ? b : a)));
    });
  };
  return <section class="ph-sheet" ref={el} classList={{ dragging: dragged() !== null, low: p.at === 'low' }} style={{ height: height() + 'px' }} aria-label={p.label}>
    <div class="ph-sheet-head" onPointerDown={down}>
      <button class="ph-grab" aria-label={p.at === 'low' ? 'Open the panel' : p.at === 'half' ? 'Make the panel taller' : 'Make the panel lower'} onClick={() => go(p.at === 'low' ? 'half' : p.at === 'half' ? 'full' : 'half')}><i /></button>
      {p.head}
    </div>
    <div class="ph-sheet-body">{p.children}</div>
  </section>;
}

export function Popup(p: { title: JSX.Element; label: string; onClose: () => void; tall?: boolean; over?: boolean; head?: JSX.Element; children: JSX.Element }): JSX.Element {
  let el!: HTMLElement;
  const [dy, setDy] = createSignal(0), [drag, setDrag] = createSignal(false), [big, setBig] = createSignal(false);
  /** Slides out first. Taking the panel away under the finger that still ends its touch makes the browser drop the next tap. */
  const away = () => { setDy(el.offsetHeight); setTimeout(() => p.onClose(), 200); };
  const down = (e: PointerEvent) => pull(e, d => { setDrag(true); setDy(Math.max(p.over && !big() ? -40 : 0, d)); }, (d, v, moved) => {
    setDrag(false);
    if (moved && (d > el.offsetHeight * 0.35 || v > 0.6)) { if (big()) { setBig(false); setDy(0); } else away(); } else { if (moved && d < -30 && p.over) setBig(true); setDy(0); }
  });
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') p.onClose(); };
  onMount(() => { window.addEventListener('keydown', key); onCleanup(() => window.removeEventListener('keydown', key)); });
  const body = () => <>
    <Show when={!p.over}><div class="ph-back" onClick={p.onClose} /></Show>
    <section class="ph-popup" ref={el} classList={{ tall: p.tall || big(), over: p.over, dragging: drag() }} style={dy() ? { transform: `translateY(${dy()}px)` } : undefined} role="dialog" aria-modal={!p.over} aria-label={p.label}>
      <div class="ph-popup-head" onPointerDown={down}><i class="ph-bar" /><div class="ph-popup-title">{p.title}</div><button class="ph-done" aria-label="Close" onClick={p.onClose}><UiIcon name="close" size={22} /></button></div>
      {p.head}
      <div class="ph-popup-body">{p.children}</div>
    </section>
  </>;
  // A list to choose from covers the whole screen, tabs included; settings that belong to the picture leave the tabs free.
  return p.over ? body() : <Portal mount={document.querySelector('.phone') ?? document.body}>{body()}</Portal>;
}
