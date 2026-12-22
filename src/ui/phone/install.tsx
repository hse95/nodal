/**
 * Putting Nodal on the Home Screen. Browsers on iPhones have no install button for pages, so the steps are shown in
 * words for the browser in use; on Android the browser's own install dialog is opened.
 */
import { createSignal, For, JSX, Show } from 'solid-js';
import { standalone } from '../phoneMode';
import { UiIcon } from '../UiIcon';
import { installSteps } from './steps';

interface InstallEvent extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }
const [offer, setOffer] = createSignal<InstallEvent | null>(null);
if (typeof window !== 'undefined') { window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); setOffer(e as InstallEvent); }); window.addEventListener('appinstalled', () => setOffer(null)); }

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
