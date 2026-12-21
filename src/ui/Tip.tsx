import { createSignal, JSX, onCleanup, onMount, Show } from 'solid-js';

/**
 * One tooltip for the whole interface. An element with data-tip="Name|What it does" shows it after a short wait,
 * and at once when the pointer moves on to the next one, so a row of icons can be read quickly.
 */
export function TipLayer(): JSX.Element {
  const [tip, setTip] = createSignal<null | { x: number; y: number; above: boolean; name: string; text: string }>(null);
  let timer = 0, current: Element | null = null, warm = 0;
  const hide = () => { clearTimeout(timer); if (tip()) warm = Date.now(); current = null; setTip(null); };
  const show = (el: Element) => {
    if (!el.isConnected) return;
    const [name, text = ''] = (el.getAttribute('data-tip') ?? '').split('|'), r = el.getBoundingClientRect(), above = r.bottom + 90 > window.innerHeight;
    setTip({ x: Math.max(8, Math.min(r.left, window.innerWidth - 268)), y: above ? r.top - 7 : r.bottom + 7, above, name, text });
  };
  const over = (e: Event) => {
    if ((e as PointerEvent).pointerType === 'touch') return;
    const el = (e.target as Element | null)?.closest?.('[data-tip]') ?? null;
    if (el === current) return;
    hide(); if (!el) return;
    current = el; const wait = Date.now() - warm < 400 ? 0 : 320;
    timer = window.setTimeout(() => show(el), wait);
  };
  // Also for the keyboard: a focused control explains itself.
  const focus = (e: FocusEvent) => { const el = (e.target as Element | null)?.closest?.('[data-tip]') ?? null; hide(); if (el?.matches(':focus-visible')) { current = el; timer = window.setTimeout(() => show(el), 320); } };
  onMount(() => { document.addEventListener('pointerover', over); document.addEventListener('focusin', focus); document.addEventListener('pointerdown', hide, true); window.addEventListener('blur', hide); });
  onCleanup(() => { document.removeEventListener('pointerover', over); document.removeEventListener('focusin', focus); document.removeEventListener('pointerdown', hide, true); window.removeEventListener('blur', hide); });
  return <Show when={tip()}>{t => <div class="rb-tip" role="tooltip" style={{ left: t().x + 'px', top: t().y + 'px', transform: t().above ? 'translateY(-100%)' : undefined }}><b>{t().name}</b><Show when={t().text}><span>{t().text}</span></Show></div>}</Show>;
}
