/**
 * Putting Nodal on the Home Screen. Browsers on iPhones have no install button for pages, so the steps are shown in
 * words for the browser in use; on Android the browser's own install dialog is opened.
 */
import { createSignal, For, JSX, Show } from 'solid-js';
import { standalone } from '../phoneMode';
import { UiIcon } from '../UiIcon';

interface InstallEvent extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }
const [offer, setOffer] = createSignal<InstallEvent | null>(null);
if (typeof window !== 'undefined') { window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); setOffer(e as InstallEvent); }); window.addEventListener('appinstalled', () => setOffer(null)); }

export interface Steps { where: string; steps: string[] }
/** The steps for a browser, from its user agent. Steps checked against Apple's guide for iOS 27 in December 2026. */
export function installSteps(ua: string, touchMac = false): Steps {
  const ios = /iPhone|iPod|iPad/.test(ua) || touchMac, last = ['Tap Add to Home Screen', 'Leave Open as Web App on, and tap Add'];
  // Links opened inside another app (LinkedIn, Instagram, …) have no way to the Home Screen.
  if (/LinkedInApp|FBAN|FBAV|Instagram|Twitter|Line\/|MicroMessenger|GSA\//.test(ua)) return { where: 'This page is open inside another app', steps: [ios ? 'Open the menu of this app and choose Open in Safari' : 'Open the menu of this app and choose Open in browser', 'Then come back here, to More'] };
  if (ios) {
    if (/CriOS|FxiOS|EdgiOS/.test(ua)) return { where: /CriOS/.test(ua) ? 'In Chrome' : /FxiOS/.test(ua) ? 'In Firefox' : 'In Edge', steps: ['Tap the Share button', ...last] };
    const v = Number(/Version\/(\d+)/.exec(ua)?.[1] ?? 0);
    if (v >= 27) return { where: 'In Safari', steps: ['Tap the menu button (three lines) beside the address, then Share', 'Tap View More', ...last] };
    if (v === 26) return { where: 'In Safari', steps: ['Tap ••• beside the address, then Share', ...last] };
    return { where: 'In Safari', steps: ['Tap the Share button (a square with an arrow)', 'Scroll down the list', ...last] };
  }
  return { where: 'In your browser', steps: ['Open the browser menu', 'Tap Install app, or Add to Home screen'] };
}
export const installed = standalone;
export function InstallCard(p: { onClose?: () => void }): JSX.Element {
  const s = installSteps(navigator.userAgent, navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return <section class="ph-install" aria-label="Add Nodal to the Home Screen">
    <img src="./icon-192.png" alt="" width="52" height="52" />
    <div class="ph-install-t"><h3>Put Nodal on your Home Screen</h3><p>It opens full screen, like an app, and works without a connection.</p></div>
    <Show when={p.onClose}><button class="ph-x" aria-label="Not now" onClick={p.onClose}><UiIcon name="close" size={20} /></button></Show>
    <Show when={!offer()} fallback={<button class="ph-btn primary" onClick={() => { const e = offer()!; void e.prompt(); void e.userChoice.then(() => setOffer(null)); }}>Install</button>}>
      <div class="ph-steps"><b>{s.where}</b><ol><For each={s.steps}>{t => <li>{t}</li>}</For></ol></div></Show>
  </section>;
}
