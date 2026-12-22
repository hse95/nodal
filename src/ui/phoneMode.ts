/**
 * Phones get their own interface (src/ui/phone/), not a squeezed desktop. This file says whether it is in use and
 * holds the few signals the shared parts (canvas, 3D view, inspector) and the phone interface both need.
 * A phone is a touch screen that is small in one direction; tablets and desktop windows of any size keep the desktop
 * interface. "?phone=1" and "?phone=0" in the address choose by hand, for testing and screenshots.
 */
import type { StructureForm } from '../ai/basic/form';
import { createSignal } from 'solid-js';

const QUERY = '(pointer: coarse) and (max-width: 640px), (pointer: coarse) and (max-height: 500px)';
const params = typeof location === 'undefined' ? new URLSearchParams() : new URLSearchParams(location.search);
const forced = params.get('phone'), media = typeof matchMedia === 'undefined' ? null : matchMedia(QUERY);
const now = () => !params.has('embed') && (forced === '1' || (forced !== '0' && !!media?.matches));
const [phone, setPhone] = createSignal(now());
media?.addEventListener?.('change', () => {
  // A keyboard that opens makes the window short, and some phones report odd sizes while they turn: once a phone, always a phone.
  if (!phone()) setPhone(now());
});
export { phone };

/** Opened from the Home Screen (no browser around it). */
export const standalone = (): boolean => typeof matchMedia !== 'undefined' && (matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true);

export type PhoneTab = 'model' | 'graph' | 'new' | 'assistant' | 'more';
const [tab, setTabValue] = createSignal<PhoneTab>('model');
export { tab };
export const setTab = (t: PhoneTab): void => { setTabValue(t); };

/** A port that is waiting to be wired, chosen in the inspector; the phone interface answers with a list of what fits. */
export interface Wiring { node: string; port: number; out: boolean }
export const [wiring, setWiring] = createSignal<Wiring | null>(null);
/** The form (kind, sizes, supports, loads) behind the model that was built last, and its components, so that it can be changed again. */
export const [lastForm, setLastForm] = createSignal<{ form: StructureForm; ids: string[] } | null>(null);
